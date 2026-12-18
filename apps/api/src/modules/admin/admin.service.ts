import { supportPreview } from "../../lib/support-preview";
import { readVariant, readMappings, variantKey } from "../suppliers/variant";
import { sourceStates, verifyMappings } from "../suppliers/suppliers.service";
// Admin business logic: catalog CRUD (with safe delete guards), type-validated bulk
// inventory import, inventory listing, and an orders overview.

import { Prisma } from "@prisma/client";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { SYSTEM_ACTOR, writeAuditLog, type AuditActor } from "../../lib/audit";
import { isSafeRasterMime } from "../../middleware/upload";
import { deliverOrderInTransaction, lowStockWarning } from "../orders/orders.service";
import { confirmSupplierCardPayment } from "../suppliers/card-checkout";
import { confirmManualSupplierPayment, readManualSupplier } from "../suppliers/manual-payment";
import { queueOrderEmail } from "../../lib/mailer";
import { addOrderNotification } from "../orders/order-notifications";
import { releaseOrderDiscountRedemptions } from "../orders/discount-codes";
import { requireManualAdmin } from "../suppliers/manual-admin";
import { notifyAdmin, notifyPaidSupplierOrder } from "../../bot";
import { recordStorefrontStep } from "../analytics/analytics.service";
import {
  messageOmit,
  serializeMessage,
  serializeOrderSummary,
  ticketWriteError,
} from "../tickets/tickets.service";
import { lockOrder } from "../../lib/orderLock";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { readBluInvoice } from "../orders/blu-invoice";
import { bluManualNotePrefix, isBluManualCandidate, matchesBluReceipt } from "../orders/blu-events";
import { generateSeo, isAiEnabled } from "../../lib/gemini";
import { generateApiKey } from "../../lib/apiKey";
import type {
  AuditLogsQuery,
  BulkInventoryInput,
  CreateCategoryInput,
  CreatePlanInput,
  CreateProductInput,
  InventoryQuery,
  OrdersQuery,
  ReceiptsQuery,
  ReviewReceiptInput,
  ReviewsQuery,
  SeoGenerateInput,
  TicketReplyInput,
  TicketStatusInput,
  TicketsQuery,
  UpdateCategoryInput,
  UpdatePlanInput,
  UpdateProductInput,
} from "./admin.schemas";

function specsOf(value: Prisma.JsonValue | null): Array<{ label: string; value: string }> {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    const r = row as { label?: unknown; value?: unknown };
    return { label: String(r?.label ?? ""), value: String(r?.value ?? "") };
  });
}

async function ensureCategory(id: string): Promise<void> {
  const found = await prisma.category.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw new AppError(404, "NOT_FOUND", "Category not found");
}
async function ensureCategoryRef(id: string): Promise<void> {
  const found = await prisma.category.findUnique({ where: { id }, select: { id: true } });
  if (!found)
    throw new AppError(400, "VALIDATION_ERROR", "categoryId does not reference a category");
}
async function ensureProduct(id: string): Promise<void> {
  const found = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw new AppError(404, "NOT_FOUND", "Product not found");
}

// ---------------- Categories ----------------
export async function listCategories() {
  const cats = await prisma.category.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    productCount: c._count.products,
    createdAt: c.createdAt,
  }));
}
export async function createCategory(input: CreateCategoryInput) {
  const created = await prisma.category.create({ data: input });
  invalidateCatalogCache();
  return created;
}
export async function updateCategory(id: string, input: UpdateCategoryInput) {
  await ensureCategory(id);
  const updated = await prisma.category.update({ where: { id }, data: input });
  invalidateCatalogCache();
  return updated;
}
export async function deleteCategory(id: string) {
  await ensureCategory(id);
  const products = await prisma.product.count({ where: { categoryId: id } });
  if (products > 0) {
    throw new AppError(409, "CONFLICT", "Category has products; move or delete them first");
  }
  await prisma.category.delete({ where: { id } });
  invalidateCatalogCache();
  return { id };
}

// ---------------- Products ----------------
async function internalStockByPlan(productId?: string) {
  const rows = await prisma.inventoryItem.groupBy({
    by: ["planId", "status"],
    where: { productId, plan: { source: "INTERNAL" } },
    _count: { _all: true },
  });
  const counts = new Map<string, { available: number; reserved: number; sold: number }>();
  for (const row of rows) {
    if (!row.planId) continue;
    const current = counts.get(row.planId) ?? { available: 0, reserved: 0, sold: 0 };
    const key =
      row.status === "AVAILABLE" ? "available" : row.status === "RESERVED" ? "reserved" : "sold";
    current[key] = row._count._all;
    counts.set(row.planId, current);
  }
  return counts;
}

export async function listProducts() {
  const [products, byPlan] = await Promise.all([
    prisma.product.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        category: true,
        plans: { select: { id: true, source: true, isActive: true } },
        _count: { select: { inventory: true } },
      },
      omit: { imageData: true },
    }),
    internalStockByPlan(),
  ]);
  return products.map((p) => {
    const inventory = { available: 0, reserved: 0, sold: 0, paused: 0 };
    const sources = { internal: 0, supplier: 0 };
    for (const plan of p.plans) {
      if (plan.isActive) sources[plan.source === "INTERNAL" ? "internal" : "supplier"]++;
      const stock = byPlan.get(plan.id);
      if (!stock) continue;
      inventory[plan.isActive ? "available" : "paused"] += stock.available;
      inventory.reserved += stock.reserved;
      inventory.sold += stock.sold;
    }
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      type: p.type,
      isActive: p.isActive,
      isFeatured: p.isFeatured,
      sortOrder: p.sortOrder,
      image: p.image,
      hasImage: p.imageMimeType != null,
      category: { id: p.category.id, name: p.category.name, slug: p.category.slug },
      planCount: p.plans.length,
      inventoryCount: p._count.inventory,
      inventory,
      sources,
      createdAt: p.createdAt,
    };
  });
}
export async function createProduct(input: CreateProductInput) {
  await ensureCategoryRef(input.categoryId);
  const created = await prisma.product.create({
    data: {
      name: input.name,
      slug: input.slug,
      shortDescription: input.shortDescription ?? null,
      description: input.description,
      specs: (input.specs ?? undefined) as Prisma.InputJsonValue | undefined,
      isFeatured: input.isFeatured ?? false,
      sortOrder: input.sortOrder ?? 0,
      metaTitle: input.metaTitle ?? null,
      metaDescription: input.metaDescription ?? null,
      image: input.image ?? null,
      type: input.type,
      categoryId: input.categoryId,
      isActive: input.isActive ?? true,
    },
  });
  invalidateCatalogCache();
  return created;
}
export async function getProduct(id: string) {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: true,
      plans: { orderBy: { price: "asc" } },
      images: { orderBy: { sortOrder: "asc" }, select: { id: true } },
    },
    omit: { imageData: true },
  });
  if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");
  const [stock, supplier] = await Promise.all([
    internalStockByPlan(id),
    sourceStates(product.plans),
  ]);
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    shortDescription: product.shortDescription,
    description: product.description,
    specs: specsOf(product.specs),
    isFeatured: product.isFeatured,
    sortOrder: product.sortOrder,
    metaTitle: product.metaTitle,
    metaDescription: product.metaDescription,
    image: product.image,
    hasImage: product.imageMimeType != null,
    galleryImageIds: product.images.map((img) => img.id),
    type: product.type,
    isActive: product.isActive,
    category: { id: product.category.id, name: product.category.name, slug: product.category.slug },
    plans: product.plans.map((pl) => {
      const inventory = stock.get(pl.id) ?? { available: 0, reserved: 0, sold: 0 };
      const state = supplier.get(pl.id);
      const supplierAvailability =
        pl.source !== "SUPPLIER"
          ? null
          : state?.availableStock
            ? { kind: "confirmed" as const, count: state.availableStock }
            : { kind: state?.inStock ? ("onRequest" as const) : ("unconfirmed" as const) };
      return {
        id: pl.id,
        label: pl.label,
        durationDays: pl.durationDays,
        source: pl.source,
        variant: readVariant(pl.variant),
        supplierMappings: readMappings(pl.supplierMappings),
        price: Number(pl.price),
        salePrice: pl.salePrice != null ? Number(pl.salePrice) : null,
        currency: pl.currency,
        isActive: pl.isActive,
        sortOrder: pl.sortOrder,
        activationTerms: pl.activationTerms,
        availableStock: inventory.available,
        inventory,
        supplierAvailability,
      };
    }),
    createdAt: product.createdAt,
  };
}
export async function updateProduct(id: string, input: UpdateProductInput) {
  await ensureProduct(id);
  if (input.categoryId) await ensureCategoryRef(input.categoryId);
  const data: Prisma.ProductUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.slug !== undefined) data.slug = input.slug;
  if (input.shortDescription !== undefined) data.shortDescription = input.shortDescription;
  if (input.description !== undefined) data.description = input.description;
  if (input.specs !== undefined) data.specs = input.specs as Prisma.InputJsonValue;
  if (input.isFeatured !== undefined) data.isFeatured = input.isFeatured;
  if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
  if (input.metaTitle !== undefined) data.metaTitle = input.metaTitle;
  if (input.metaDescription !== undefined) data.metaDescription = input.metaDescription;
  if (input.image !== undefined) data.image = input.image;
  if (input.type !== undefined) data.type = input.type;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.categoryId !== undefined) data.category = { connect: { id: input.categoryId } };
  const updated = await prisma.product.update({ where: { id }, data });
  invalidateCatalogCache();
  return updated;
}
// Reorders the public listing: listed ids get sortOrder N..1 (first = top) and
// every other product resets to 0 (falls behind, newest first) — one transaction,
// so a bad id or mid-write failure never leaves the listing half-reordered.
export async function reorderProducts(ids: string[]) {
  const found = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  if (found.length !== ids.length) {
    throw new AppError(404, "NOT_FOUND", "One or more product ids do not exist");
  }
  await prisma.$transaction([
    prisma.product.updateMany({ where: { id: { notIn: ids } }, data: { sortOrder: 0 } }),
    ...ids.map((id, i) =>
      prisma.product.update({ where: { id }, data: { sortOrder: ids.length - i } }),
    ),
  ]);
  invalidateCatalogCache();
  return { ok: true, ordered: ids.length };
}

export async function deleteProduct(id: string) {
  await ensureProduct(id);
  const orderItems = await prisma.orderItem.count({ where: { productId: id } });
  if (orderItems > 0) {
    throw new AppError(409, "CONFLICT", "Product has orders; deactivate it instead of deleting");
  }
  await prisma.product.delete({ where: { id } }); // cascades plans + inventory
  invalidateCatalogCache();
  return { id };
}

export async function setProductImage(
  id: string,
  file: { buffer: Buffer; mimetype: string } | undefined,
) {
  if (!file) throw new AppError(400, "NO_FILE", "An image file is required");
  if (!isSafeRasterMime(file.mimetype)) {
    throw new AppError(400, "BAD_FILE_TYPE", "Product image must be an image (JPG/PNG/WebP)");
  }
  await ensureProduct(id);
  await prisma.product.update({
    where: { id },
    data: { imageData: new Uint8Array(file.buffer), imageMimeType: file.mimetype },
  });
  invalidateCatalogCache();
  return { ok: true, hasImage: true };
}

export async function removeProductImage(id: string) {
  await ensureProduct(id);
  await prisma.product.update({
    where: { id },
    data: { imageData: null, imageMimeType: null },
  });
  invalidateCatalogCache();
  return { ok: true, hasImage: false };
}

// ---------------- Plans ----------------
// Price, sale price, currency, activity and terms: what a buyer pays and sees.
function planAuditView(plan: {
  productId: string;
  label: string;
  durationDays: number | null;
  price: Prisma.Decimal;
  salePrice: Prisma.Decimal | null;
  currency: string;
  isActive: boolean;
  sortOrder: number;
  source: string;
  supplierInquiryOnly: boolean;
}): Prisma.InputJsonObject {
  return {
    productId: plan.productId,
    label: plan.label,
    durationDays: plan.durationDays,
    price: plan.price.toString(),
    salePrice: plan.salePrice?.toString() ?? null,
    currency: plan.currency,
    isActive: plan.isActive,
    sortOrder: plan.sortOrder,
    source: plan.source,
    supplierInquiryOnly: plan.supplierInquiryOnly,
  };
}

export async function createPlan(
  productId: string,
  input: CreatePlanInput,
  actor: AuditActor = SYSTEM_ACTOR,
) {
  await ensureProduct(productId);
  const source = input.source ?? "INTERNAL";
  const variant = input.variant ?? null;
  if (source === "SUPPLIER" && !variant)
    throw new AppError(400, "VARIANT_REQUIRED", "Supplier plans need structured attributes");
  if (source === "INTERNAL" && variant && variant.delivery !== "AUTOMATIC")
    throw new AppError(400, "INTERNAL_DELIVERY", "Internal inventory uses automatic delivery");
  if (source === "INTERNAL" && input.supplierMappings?.length)
    throw new AppError(400, "MAPPING_SOURCE", "Supplier mappings require a supplier plan");
  const mappings =
    variant && source === "SUPPLIER"
      ? await verifyMappings(input.supplierMappings ?? [], variant, input.durationDays ?? null)
      : [];
  const created = await prisma.$transaction(async (tx) => {
    const plan = await tx.productPlan.create({
    data: {
      productId,
      label: input.label,
      durationDays: input.durationDays ?? null,
      price: input.price,
      salePrice: input.salePrice ?? null,
      currency: input.currency ?? "IRR",
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 0,
      activationTerms: input.activationTerms ?? null,
      source,
      variant: variant ?? Prisma.DbNull,
      supplierMappings: mappings,
    },
    });
    await writeAuditLog(tx, {
      actor,
      action: "product.plan.create",
      entityType: "ProductPlan",
      entityId: plan.id,
      after: planAuditView(plan),
    });
    return plan;
  });
  invalidateCatalogCache();
  return created;
}
export async function updatePlan(
  id: string,
  input: UpdatePlanInput,
  actor: AuditActor = SYSTEM_ACTOR,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM product_plans WHERE id=${id} FOR UPDATE`;
    const current = await tx.productPlan.findUnique({ where: { id } });
    if (!current) throw new AppError(404, "NOT_FOUND", "Plan not found");
    const variant = input.variant === undefined ? readVariant(current.variant) : input.variant;
    const source = input.source ?? current.source;
    const duration = input.durationDays === undefined ? current.durationDays : input.durationDays;
    const previous = readVariant(current.variant);
    const semanticChange =
      source !== current.source ||
      duration !== current.durationDays ||
      (variant ? variantKey(variant, duration) : null) !==
        (previous ? variantKey(previous, current.durationDays) : null);
    if (semanticChange && input.supplierMappings?.length)
      throw new AppError(
        409,
        "REVIEW_AFTER_VARIANT_CHANGE",
        "Save the new terms before reviewing supplier mappings",
      );
    if (semanticChange) {
      const count =
        (await tx.inventoryItem.count({ where: { planId: id } })) +
        (await tx.orderItem.count({ where: { planId: id } }));
      if (count)
        throw new AppError(
          409,
          "PLAN_IN_USE",
          "Create a new variant; existing stock or orders keep their original terms",
        );
    }
    if (source === "SUPPLIER" && !variant)
      throw new AppError(400, "VARIANT_REQUIRED", "Supplier plans need structured attributes");
    if (source === "INTERNAL" && variant && variant.delivery !== "AUTOMATIC")
      throw new AppError(400, "INTERNAL_DELIVERY", "Internal inventory uses automatic delivery");
    if (source === "INTERNAL" && input.supplierMappings?.length)
      throw new AppError(400, "MAPPING_SOURCE", "Supplier mappings require a supplier plan");
    const data: Prisma.ProductPlanUpdateInput = {};
    if (input.label !== undefined) data.label = input.label;
    if (input.price !== undefined) data.price = input.price;
    if (input.salePrice !== undefined) data.salePrice = input.salePrice;
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
    if (input.activationTerms !== undefined) data.activationTerms = input.activationTerms;
    if (input.durationDays !== undefined) data.durationDays = input.durationDays;
    if (input.source !== undefined) data.source = input.source;
    if (input.variant !== undefined) data.variant = variant ?? Prisma.DbNull;
    if (input.supplierMappings !== undefined)
      data.supplierMappings =
        variant && source === "SUPPLIER"
          ? await verifyMappings(input.supplierMappings, variant, duration)
          : [];
    // A semantic edit invalidates prior mappings rather than silently reapproving them.
    else if (semanticChange) data.supplierMappings = [];
    const updated = await tx.productPlan.update({ where: { id }, data });
    const before = planAuditView(current);
    const after = planAuditView(updated);
    // Mapping-only syncs leave buyer-facing terms unchanged and are not audited.
    if (JSON.stringify(before) !== JSON.stringify(after))
      await writeAuditLog(tx, {
        actor,
        action: "product.plan.update",
        entityType: "ProductPlan",
        entityId: id,
        before,
        after,
      });
    invalidateCatalogCache();
    return updated;
  });
}
export async function deletePlan(id: string, actor: AuditActor = SYSTEM_ACTOR) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM product_plans WHERE id=${id} FOR UPDATE`;
    if (!rows.length) throw new AppError(404, "NOT_FOUND", "Plan not found");
    const current = await tx.productPlan.findUniqueOrThrow({ where: { id } });
    const [orderItems, inventory] = await Promise.all([
      tx.orderItem.count({ where: { planId: id } }),
      tx.inventoryItem.count({ where: { planId: id } }),
    ]);
    if (orderItems > 0 || inventory > 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Plan has inventory or orders; deactivate it instead of deleting",
      );
    }
    await tx.productPlan.delete({ where: { id } });
    await writeAuditLog(tx, {
      actor,
      action: "product.plan.delete",
      entityType: "ProductPlan",
      entityId: id,
      before: planAuditView(current),
    });
    invalidateCatalogCache();
    return { id };
  });
}

// ---------------- Inventory ----------------
export async function bulkImportInventory(input: BulkInventoryInput) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM product_plans WHERE id=${input.planId} FOR UPDATE`;
    const plan = await tx.productPlan.findUnique({
      where: { id: input.planId },
      include: { product: { omit: { imageData: true } } },
    });
    if (!plan) throw new AppError(404, "NOT_FOUND", "Plan not found");
    if (plan.source !== "INTERNAL")
      throw new AppError(409, "EXTERNAL_PLAN", "Supplier plans cannot receive internal inventory");
    const type = plan.product.type;

    const data: Prisma.InventoryItemCreateManyInput[] = input.items.map((item, idx) => {
      const base = { productId: plan.productId, planId: plan.id, type };
      if (type === "ACCOUNT") {
        if (!item.accountEmail || !item.accountPassword) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            `Item ${idx + 1}: accountEmail and accountPassword are required for ACCOUNT products`,
          );
        }
        return { ...base, accountEmail: item.accountEmail, accountPassword: item.accountPassword };
      }
      if (type === "LICENSE") {
        if (!item.licenseKey) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            `Item ${idx + 1}: licenseKey is required for LICENSE products`,
          );
        }
        return { ...base, licenseKey: item.licenseKey };
      }
      if (!item.giftCardCode) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          `Item ${idx + 1}: giftCardCode is required for GIFTCARD products`,
        );
      }
      return { ...base, giftCardCode: item.giftCardCode };
    });

    const result = await tx.inventoryItem.createMany({ data });
    invalidateCatalogCache();
    return { created: result.count };
  });
}

export async function listInventory(query: InventoryQuery) {
  const where: Prisma.InventoryItemWhereInput = {};
  if (query.productId) where.productId = query.productId;
  if (query.planId) where.planId = query.planId;
  if (query.status) where.status = query.status;

  const [total, items] = await Promise.all([
    prisma.inventoryItem.count({ where }),
    prisma.inventoryItem.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        product: { select: { id: true, name: true } },
        plan: { select: { id: true, label: true } },
      },
    }),
  ]);

  return {
    items: items.map((it) => ({
      id: it.id,
      type: it.type,
      status: it.status,
      product: it.product,
      plan: it.plan,
      accountEmail: it.accountEmail,
      accountPassword: it.accountPassword,
      licenseKey: it.licenseKey,
      giftCardCode: it.giftCardCode,
      soldAt: it.soldAt,
      createdAt: it.createdAt,
    })),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

// ---------------- Orders overview ----------------
export async function listOrders(query: OrdersQuery) {
  const where: Prisma.OrderWhereInput = {};
  if (query.status) where.paymentStatus = query.status;
  if (query.provider) where.paymentProvider = query.provider;
  if (query.q) {
    where.OR = [
      { id: query.q.length === 8 ? { endsWith: query.q } : query.q },
      { paymentRefId: { equals: query.q, mode: "insensitive" } },
      { paymentAuthority: { equals: query.q, mode: "insensitive" } },
    ];
  }
  if (query.customer) {
    where.user = {
      OR: [
        { email: { contains: query.customer, mode: "insensitive" } },
        { phone: { contains: query.customer } },
        { name: { contains: query.customer, mode: "insensitive" } },
      ],
    };
  }

  const [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        _count: { select: { items: true } },
      },
    }),
  ]);

  return {
    items: orders.map((o) => ({
      id: o.id,
      totalAmount: Number(o.totalAmount),
      currency: o.currency,
      paymentStatus: o.paymentStatus,
      paymentProvider: o.paymentProvider,
      user: o.user,
      itemCount: o._count.items,
      createdAt: o.createdAt,
      paidAt: o.paidAt,
    })),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getOrder(id: string) {
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      items: {
        include: {
          product: { select: { id: true, name: true } },
          plan: { select: { id: true, label: true } },
          fulfilledItems: {
            select: { id: true, status: true, soldAt: true },
            orderBy: [{ soldAt: "asc" }, { id: "asc" }],
          },
        },
      },
      refunds: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
  const refundActors = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: order.refunds.map((row) => row.actorId).filter((v): v is string => !!v) } },
        select: { id: true, name: true },
      })
    ).map((row) => [row.id, row.name]),
  );
  const metadata =
    order.paymentMetadata && typeof order.paymentMetadata === "object" && !Array.isArray(order.paymentMetadata)
      ? (order.paymentMetadata as Prisma.JsonObject)
      : {};
  const adminCancel =
    metadata.adminCancel && typeof metadata.adminCancel === "object" && !Array.isArray(metadata.adminCancel)
      ? (metadata.adminCancel as Prisma.JsonObject)
      : null;
  return {
    adminNote: order.adminNote,
    adminCancelReason: typeof adminCancel?.reason === "string" ? adminCancel.reason : null,
    cartExpiresAt: typeof metadata.cartExpiresAt === "string" ? metadata.cartExpiresAt : null,
    id: order.id,
    totalAmount: Number(order.totalAmount),
    currency: order.currency,
    paymentStatus: order.paymentStatus,
    paymentProvider: order.paymentProvider,
    paymentAuthority: order.paymentAuthority,
    paymentRefId: order.paymentRefId,
    user: order.user,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    refunds: order.refunds.map((row) => ({
      id: row.id,
      amountIrr: Number(row.amountIrr),
      destination: row.destination,
      reference: row.reference,
      reason: row.reason,
      itemIds: row.itemIds,
      createdAt: row.createdAt,
      actor: row.actorId ? { id: row.actorId, name: refundActors.get(row.actorId) ?? null } : null,
    })),
    items: order.items.map((it) => ({
      id: it.id,
      product: { id: it.product.id, name: it.product.name },
      plan: { id: it.plan.id, label: it.plan.label },
      quantity: it.quantity,
      unitPrice: Number(it.unitPrice),
      lineTotal: Number(it.lineTotal),
      refundedAmount: Number(it.refundedAmount),
      fulfilledCount: it.fulfilledItems.filter((item) => item.status === "SOLD").length,
      reservedCount: it.fulfilledItems.filter((item) => item.status === "RESERVED").length,
      // Unit ids only (no credentials) so an admin can pick a defective unit to replace.
      units: it.fulfilledItems
        .filter((item) => item.status === "SOLD")
        .map((item) => ({ id: item.id, status: item.status, soldAt: item.soldAt })),
    })),
  };
}

export async function getOrderDeliveryCodes(id: string) {
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      paymentStatus: true,
      items: {
        select: {
          id: true,
          fulfilledItems: {
            where: { status: "SOLD" },
            orderBy: { id: "asc" },
            select: { id: true, licenseKey: true, giftCardCode: true, deliveryInstructions: true },
          },
        },
      },
    },
  });
  if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
  if (order.paymentStatus !== "PAID") {
    throw new AppError(409, "ORDER_NOT_PAID", "Delivery codes are available after payment");
  }
  return order.items.map(({ id, fulfilledItems }) => ({
    id,
    codes: fulfilledItems.filter(
      (item) => item.licenseKey || item.giftCardCode || item.deliveryInstructions,
    ),
  }));
}

// ---------------- Card-to-card receipts ----------------
// Receipts are never deleted; this is the review queue + permanent history.

const receiptUserSelect = { id: true, name: true, email: true, phone: true } as const;
const receiptOrderInclude = {
  user: { select: receiptUserSelect },
  bluBankClaim: { select: { trackingDigest: true, reviewRequired: true, transactionDigest: true } },
} satisfies Prisma.OrderInclude;

type ReceiptWithOrder = Prisma.ReceiptGetPayload<{
  include: {
    order: {
      include: typeof receiptOrderInclude;
    };
  };
}>;

function serializeReceipt(r: ReceiptWithOrder) {
  const bankInvoice = readBluInvoice(r.order.paymentMetadata);
  const stockInvoice = bankInvoice?.stockHeld || bankInvoice?.supplierCheckout;
  const claim = r.order.bluBankClaim;
  return {
    id: r.id,
    status: r.status,
    reference: r.reference,
    reviewerNote: r.reviewerNote,
    mimeType: r.mimeType,
    createdAt: r.createdAt,
    reviewedAt: r.reviewedAt,
    bankEvidence: stockInvoice
      ? bankInvoice?.supplierCheckout && isBluManualCandidate(claim)
        ? "manual"
        : claim?.reviewRequired
        ? "review"
        : matchesBluReceipt(r.reference, claim)
          ? "matched"
          : "waiting"
      : null,
    order: {
      id: r.order.id,
      totalAmount: Number(r.order.totalAmount),
      currency: r.order.currency,
      paymentStatus: r.order.paymentStatus,
      paymentProvider: r.order.paymentProvider,
      createdAt: r.order.createdAt,
      user: {
        id: r.order.user.id,
        name: r.order.user.name,
        email: r.order.user.email,
        phone: r.order.user.phone,
      },
    },
  };
}

export async function listReceipts(query: ReceiptsQuery) {
  const scope = { orderId: query.orderId };
  const where: Prisma.ReceiptWhereInput = { ...scope };
  if (query.status) where.status = query.status;

  const [total, pending, receipts] = await Promise.all([
    prisma.receipt.count({ where }),
    prisma.receipt.count({ where: { ...scope, status: "PENDING" } }),
    prisma.receipt.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { order: { include: receiptOrderInclude } },
    }),
  ]);

  return {
    items: receipts.map(serializeReceipt),
    pendingCount: pending,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

// Raw image bytes for streaming back to the admin (web preview / bot photo).
export async function getReceiptImage(id: string) {
  const receipt = await prisma.receipt.findUnique({
    where: { id },
    select: { imageData: true, mimeType: true },
  });
  if (!receipt) throw new AppError(404, "NOT_FOUND", "Receipt not found");
  return { data: Buffer.from(receipt.imageData), mimeType: receipt.mimeType };
}

async function loadReceiptForReview(id: string) {
  const receipt = await prisma.receipt.findUnique({
    where: { id },
    include: { order: { include: receiptOrderInclude } },
  });
  if (!receipt) throw new AppError(404, "NOT_FOUND", "Receipt not found");
  return receipt;
}

// Approve: deliver the order (atomic inventory claim) and mark the receipt APPROVED.
// If delivery fails (e.g. out of stock) the receipt stays PENDING so it can be retried.
export async function approveReceipt(
  id: string,
  input: ReviewReceiptInput,
  automatic = false,
  adminId?: string,
  actor?: AuditActor,
) {
  const auditActor: AuditActor =
    actor ?? (!automatic && adminId ? { actorId: adminId, actorType: "ADMIN" } : SYSTEM_ACTOR);
  const initial = await loadReceiptForReview(id);
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, initial.orderId);
    const receipt = await tx.receipt.findUniqueOrThrow({ where: { id }, include: { order: true } });
    if (receipt.order.paymentProvider !== "CARD_TO_CARD") {
      throw new AppError(400, "NOT_CARD_TO_CARD", "This receipt is not for a card-to-card order");
    }
    if (receipt.status !== "PENDING") {
      throw new AppError(409, "ALREADY_REVIEWED", "This receipt was already reviewed");
    }
    if (receipt.order.paymentStatus === "PAID") {
      throw new AppError(409, "ALREADY_PAID", "This order is already paid and delivered");
    }
    const invoice = readBluInvoice(receipt.order.paymentMetadata);
    let manualBankReview = false;
    if (readManualSupplier(receipt.order.paymentMetadata)) {
      if (automatic)
        throw new AppError(409, "SUPPLIER_MANUAL_APPROVAL_REQUIRED", "Manual approval required");
      await requireManualAdmin(tx, adminId ?? "");
      await confirmManualSupplierPayment(tx, receipt);
    } else if (invoice?.supplierCheckout) {
      manualBankReview = await confirmSupplierCardPayment(tx, receipt, automatic, {
        adminId,
        confirmed: input.confirmBankCredit,
        note: input.note,
      });
    } else {
      if (invoice?.stockHeld || automatic) {
        const claim = await tx.bluBankObservation.findUnique({
          where: { matchedOrderId: receipt.orderId },
        });
        if (!matchesBluReceipt(receipt.reference, claim)) {
          throw new AppError(
            409,
            "BLU_MATCH_REQUIRED",
            "This receipt requires a matching Blu deposit before approval",
          );
        }
        if (automatic) {
          const profile = await tx.user.findUnique({
            where: { id: receipt.order.userId },
            select: { role: true },
          });
          const items = await tx.orderItem.findMany({
            where: { orderId: receipt.orderId },
            include: { plan: true, fulfilledItems: true },
          });
          const privatePilot =
            invoice?.privateStockQa &&
            invoice.qaCampaign === env.BLU_QA_INVOICE_CAMPAIGN?.toLowerCase() &&
            receipt.order.userId === env.BLU_INVOICE_QA_USER_ID;
          const ordinaryStock =
            env.BLU_STOCK_CHECKOUT_ENABLED && !invoice?.qaCampaign && !invoice?.privateStockQa;
          if (
            !env.BLU_AUTO_APPROVE_ENABLED ||
            !invoice?.stockHeld ||
            (!privatePilot && !ordinaryStock) ||
            receipt.order.paymentStatus !== "PENDING_REVIEW" ||
            receipt.order.paidAt ||
            profile?.role !== "USER" ||
            invoice.iban !== env.BLU_INVOICE_IBAN ||
            invoice.number !== env.BLU_INVOICE_CARD_NUMBER ||
            receipt.order.bluInvoiceKey !== invoice.iban + ":" + invoice.amountIrr ||
            !["IRR", "IRT"].includes(receipt.order.currency) ||
            !receipt.order.totalAmount
              .mul(receipt.order.currency === "IRT" ? 10 : 1)
              .eq(invoice.amountIrr) ||
            !receipt.order.totalAmount.add(invoice.discount).eq(invoice.baseAmount) ||
            !claim ||
            claim.invoiceKey !== receipt.order.bluInvoiceKey ||
            claim.occurredAt < receipt.order.createdAt ||
            claim.occurredAt.getTime() >= Date.parse(invoice.expiresAt) ||
            Date.now() >= Date.parse(invoice.expiresAt) + 86400000 ||
            !items.length ||
            (items.length !== 1 &&
              (privatePilot ||
                (receipt.order.paymentMetadata as Prisma.JsonObject).cartStockHeld !== true)) ||
            items.some(
              ({ quantity, plan, planId, productId, fulfilledItems }) =>
                quantity !== 1 ||
                plan.source !== "INTERNAL" ||
                fulfilledItems.length !== 1 ||
                fulfilledItems[0].status !== "RESERVED" ||
                fulfilledItems[0].planId !== planId ||
                fulfilledItems[0].productId !== productId,
            )
          )
            throw new AppError(409, "BLU_AUTO_NOT_ELIGIBLE", "This receipt requires manual review");
        }
      }
      await deliverOrderInTransaction(tx, receipt.orderId, `card:${receipt.id}`);
    }
    await tx.receipt.update({
      where: { id },
      data: {
        status: "APPROVED",
        reviewedAt: new Date(),
        reviewerNote: automatic
          ? invoice?.supplierCheckout
            ? "Automatic Blu approval: signed deposit and receipt matched; supplier fulfillment queued."
            : "Automatic Blu approval: signed deposit and receipt matched; reserved stock delivered."
          : manualBankReview
            ? bluManualNotePrefix + adminId + " · " + input.note
            : (input.note ?? null),
      },
    });
    // The note, image and bank reference stay on the receipt, not in the audit log.
    await writeAuditLog(tx, {
      actor: auditActor,
      action: "receipt.approve",
      entityType: "Receipt",
      entityId: id,
      before: { status: receipt.status, orderStatus: receipt.order.paymentStatus },
      after: { status: "APPROVED", orderId: receipt.orderId, automatic, manualBankReview },
    });
  });
  invalidateCatalogCache();
  const manualMeta = readManualSupplier(initial.order.paymentMetadata);
  const bluMeta = readBluInvoice(initial.order.paymentMetadata);
  void recordStorefrontStep("payment_succeeded", "").catch(() => {});
  if (manualMeta) {
    void notifyPaidSupplierOrder(initial.orderId);
  }
  if ((!manualMeta && !bluMeta?.supplierCheckout) || manualMeta?.combinedCart || bluMeta?.combinedCart)
    void lowStockWarning(initial.orderId)
      .then((warning) => (warning ? notifyAdmin(warning) : undefined))
      .catch(() => {});
  return serializeReceipt(await loadReceiptForReview(id));
}

// A disclosed credential must never re-enter available stock, even after refund.
export async function rejectReceipt(
  id: string,
  input: ReviewReceiptInput,
  adminId?: string,
  actor?: AuditActor,
) {
  const auditActor: AuditActor =
    actor ?? (adminId ? { actorId: adminId, actorType: "ADMIN" } : SYSTEM_ACTOR);
  const initial = await loadReceiptForReview(id);
  const releasedStock = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, initial.orderId);
    const receipt = await tx.receipt.findUniqueOrThrow({ where: { id }, include: { order: true } });
    if (readManualSupplier(receipt.order.paymentMetadata)) {
      await requireManualAdmin(tx, adminId ?? "");
      if (receipt.status !== "PENDING" || receipt.order.paymentStatus !== "PENDING_REVIEW")
        throw new AppError(409, "ALREADY_REVIEWED", "This receipt cannot be rejected");
      const transitioned = await tx.supplierFulfillment.updateMany({
        where: { orderId: receipt.orderId, state: "AWAITING_PAYMENT" },
        data: { state: "REJECTED" },
      });
      if (transitioned.count < 1)
        throw new AppError(409, "ALREADY_REVIEWED", "Order already reviewed");
      const released = await tx.inventoryItem.updateMany({
        where: { status: "RESERVED", orderItem: { orderId: receipt.orderId } },
        data: { status: "AVAILABLE", orderItemId: null },
      });
      await tx.cartLine.updateMany({
        where: { orderId: receipt.orderId },
        data: { orderId: null },
      });
      await tx.receipt.updateMany({
        where: { orderId: receipt.orderId, status: "PENDING" },
        data: {
          status: "REJECTED",
          reviewedAt: new Date(),
          reviewerNote: input.note ?? null,
        },
      });
      await tx.order.update({
        where: { id: receipt.orderId },
        data: { paymentStatus: "REJECTED" },
      });
      await writeAuditLog(tx, {
        actor: auditActor,
        action: "receipt.reject",
        entityType: "Receipt",
        entityId: id,
        before: { status: receipt.status, orderStatus: receipt.order.paymentStatus },
        after: { status: "REJECTED", orderId: receipt.orderId, orderStatus: "REJECTED" },
      });
      await queueOrderEmail(tx, receipt.orderId, "ORDER_REJECTED", id);
      return released.count > 0;
    }
    if (receipt.status === "REJECTED")
      throw new AppError(409, "ALREADY_REVIEWED", "This receipt was already rejected");
    const undo = receipt.status === "APPROVED" && receipt.order.paymentStatus === "PAID";
    // An approved receipt is only reversible for a delivered card sale. Approved receipts on
    // orders awaiting fulfilment, expired or refunded have their own admin flows; a stale
    // pending receipt can still be rejected without touching the order.
    if (!undo && receipt.status !== "PENDING")
      throw new AppError(409, "ORDER_NOT_REJECTABLE", "This order can no longer be rejected");
    await tx.receipt.update({
      where: { id },
      data: {
        status: "REJECTED",
        reviewedAt: new Date(),
        reviewerNote: input.note ?? null,
      },
    });
    await writeAuditLog(tx, {
      actor: auditActor,
      action: undo ? "receipt.undo_approval" : "receipt.reject",
      entityType: "Receipt",
      entityId: id,
      before: { status: receipt.status, orderStatus: receipt.order.paymentStatus },
      after: {
        status: "REJECTED",
        orderId: receipt.orderId,
        orderStatus: undo ? "REFUNDED" : receipt.order.paymentStatus,
      },
    });
    if (undo) {
      await tx.order.update({
        where: { id: receipt.orderId },
        data: { paymentStatus: "REFUNDED" },
      });
      await releaseOrderDiscountRedemptions(tx, [receipt.orderId]);
      const refundedAt = new Date();
      const lines = await tx.orderItem.findMany({
        where: { orderId: receipt.orderId },
        select: { id: true, lineTotal: true },
      });
      for (const line of lines)
        await tx.orderItem.update({
          where: { id: line.id },
          data: { refundedAmount: line.lineTotal, refundedAt },
        });
      await queueOrderEmail(tx, receipt.orderId, "ORDER_REFUNDED", id);
    } else if (["PENDING", "PENDING_REVIEW", "REJECTED"].includes(receipt.order.paymentStatus)) {
      const pending = await tx.receipt.count({
        where: { orderId: receipt.orderId, status: "PENDING" },
      });
      await tx.order.update({
        where: { id: receipt.orderId },
        data: {
          paymentStatus: pending ? "PENDING_REVIEW" : "REJECTED",
        },
      });
      if (!pending)
        await addOrderNotification(tx, receipt.order.userId, receipt.orderId, "ORDER_REJECTED", id);
    }
    return false;
  });
  if (releasedStock) invalidateCatalogCache();
  return serializeReceipt(await loadReceiptForReview(id));
}

// ---------------- Product gallery images ----------------
export async function addGalleryImage(
  productId: string,
  file: { buffer: Buffer; mimetype: string } | undefined,
) {
  if (!file) throw new AppError(400, "NO_FILE", "An image file is required");
  if (!isSafeRasterMime(file.mimetype)) {
    throw new AppError(400, "BAD_FILE_TYPE", "Gallery image must be an image (JPG/PNG/WebP)");
  }
  await ensureProduct(productId);
  const max = await prisma.productImage.aggregate({
    where: { productId },
    _max: { sortOrder: true },
  });
  const image = await prisma.productImage.create({
    data: {
      productId,
      imageData: new Uint8Array(file.buffer),
      mimeType: file.mimetype,
      sortOrder: (max._max.sortOrder ?? -1) + 1,
    },
  });
  invalidateCatalogCache();
  return { ok: true, id: image.id };
}

export async function removeGalleryImage(imageId: string) {
  await prisma.productImage.delete({ where: { id: imageId } });
  invalidateCatalogCache();
  return { ok: true };
}

// ---------------- Customer reviews moderation ----------------
export async function listReviews(query: ReviewsQuery) {
  const where: Prisma.ReviewWhereInput = {};
  if (query.status) where.status = query.status;

  const [total, pending, reviews] = await Promise.all([
    prisma.review.count({ where }),
    prisma.review.count({ where: { status: "PENDING" } }),
    prisma.review.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        user: { select: { name: true, email: true, phone: true } },
        product: { select: { name: true, slug: true } },
      },
    }),
  ]);

  return {
    items: reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      status: r.status,
      createdAt: r.createdAt,
      user: r.user,
      product: r.product,
    })),
    pendingCount: pending,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function setReviewStatus(id: string, status: "APPROVED" | "REJECTED") {
  await prisma.review.update({ where: { id }, data: { status } });
  invalidateCatalogCache();
  return { ok: true, status };
}

export async function deleteReview(id: string) {
  await prisma.review.delete({ where: { id } });
  invalidateCatalogCache();
  return { ok: true };
}

// ---------------- Support tickets (admin) ----------------
const ticketUserSelect = { id: true, name: true, email: true, phone: true } as const;

export async function listTickets(query: TicketsQuery) {
  const where: Prisma.TicketWhereInput = {};
  if (query.status) where.status = query.status;
  const [total, openCount, tickets] = await Promise.all([
    prisma.ticket.count({ where }),
    prisma.ticket.count({ where: { status: "OPEN" } }),
    prisma.ticket.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { user: { select: ticketUserSelect }, _count: { select: { messages: true } } },
    }),
  ]);
  return {
    items: tickets.map((t) => ({
      id: t.id,
      subject: t.subject,
      status: t.status,
      orderId: t.orderId,
      messageCount: t._count.messages,
      user: t.user,
      guestEmail: t.guestEmail,
      updatedAt: t.updatedAt,
    })),
    openCount,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

const ticketDetailInclude = {
  user: {
    select: { ...ticketUserSelect, createdAt: true, _count: { select: { orders: true } } },
  },
  order: {
    select: {
      id: true,
      createdAt: true,
      totalAmount: true,
      currency: true,
      paymentStatus: true,
    },
  },
  messages: { orderBy: { createdAt: "asc" }, omit: messageOmit },
} satisfies Prisma.TicketInclude;

export async function getTicket(id: string) {
  const ticket = await prisma.ticket.findUnique({
    where: { id },
    include: ticketDetailInclude,
  });
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Ticket not found");
  return serializeAdminTicket(ticket);
}

function serializeAdminTicket(
  ticket: Prisma.TicketGetPayload<{ include: typeof ticketDetailInclude }>,
) {
  const { user } = ticket;
  return {
    id: ticket.id,
    subject: ticket.subject,
    status: ticket.status,
    user: user ? { id: user.id, name: user.name, email: user.email, phone: user.phone } : null,
    guestEmail: ticket.guestEmail,
    customer: user ? { memberSince: user.createdAt, orderCount: user._count.orders } : null,
    order: serializeOrderSummary(ticket.order),
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messages: ticket.messages.map(serializeMessage),
  };
}

export async function replyTicket(
  id: string,
  adminId: string,
  input: TicketReplyInput,
  expected?: { updatedAt: Date; userId: string },
) {
  const ticket = await prisma.ticket
    .update({
      where: expected ? { id, status: "OPEN", ...expected } : { id },
      data: {
        status: "ANSWERED",
        updatedAt: new Date(),
        messages: { create: { authorId: adminId, body: input.body, isStaff: true } },
      },
      include: ticketDetailInclude,
    })
    .catch(ticketWriteError);
  // The customer sees the reply in the site's notifications (and Telegram, if linked).
  if (ticket.user)
    await prisma.userNotification
      .createMany({
        data: [
          {
            userId: ticket.user.id,
            kind: "TICKET_REPLY",
            key: `TICKET_REPLY:v2:${ticket.id}:${ticket.updatedAt.getTime()}`,
            locale: "fa",
            title: "پاسخ تازه از پشتیبانی",
            body: supportPreview(input.body),
            href: `/fa/support/${encodeURIComponent(ticket.id)}`,
          },
        ],
        skipDuplicates: true,
      })
      .catch((error: unknown) => console.error("[tickets] reply notification failed", error));
  return serializeAdminTicket(ticket);
}

export async function setTicketStatus(id: string, input: TicketStatusInput) {
  const ticket = await prisma.ticket
    .update({
      where: { id },
      data: { status: input.status },
      include: ticketDetailInclude,
    })
    .catch(ticketWriteError);
  return serializeAdminTicket(ticket);
}

// ---------------- API keys ----------------
export async function listApiKeys(userId: string) {
  const keys = await prisma.apiKey.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, prefix: true, lastUsedAt: true, createdAt: true },
  });
  return { keys };
}

export async function createApiKey(userId: string, name: string) {
  const { raw, hash, prefix } = generateApiKey();
  const key = await prisma.apiKey.create({ data: { userId, name, prefix, keyHash: hash } });
  // `key` (raw) is returned only here, once.
  return { id: key.id, name: key.name, prefix: key.prefix, key: raw, createdAt: key.createdAt };
}

export async function deleteApiKey(userId: string, id: string) {
  await prisma.apiKey.deleteMany({ where: { id, userId } });
  return { ok: true };
}

// ---------------- AI SEO assistant ----------------
export function aiStatus() {
  return { enabled: isAiEnabled() };
}

export function generateProductSeo(input: SeoGenerateInput) {
  return generateSeo(input);
}

// ---------------- Sales dashboard / analytics ----------------
export async function getAdminQueues() {
  const [receiptsPending, ticketsOpen, topupsPending, invoicesAction, reviewsPending] =
    await Promise.all([
      prisma.order.count({ where: { paymentStatus: "PENDING_REVIEW" } }),
      prisma.ticket.count({ where: { status: "OPEN" } }),
      prisma.walletTopup.count({ where: { status: "PENDING_REVIEW" } }),
      prisma.customInvoice.count({ where: { status: { in: ["PENDING_REVIEW", "PAID"] } } }),
      prisma.review.count({ where: { status: "PENDING" } }),
    ]);
  return {
    receiptsPending,
    ticketsOpen,
    topupsPending,
    invoicesAction,
    reviewsPending,
  };
}

export async function listAuditLogs(query: AuditLogsQuery) {
  const { entityType, action, q, page, pageSize } = query;
  const where: Prisma.AuditLogWhereInput = {
    ...(entityType ? { entityType } : {}),
    ...(action ? { action: { contains: action, mode: "insensitive" } } : {}),
    ...(q
      ? {
          OR: [
            { entityId: { contains: q, mode: "insensitive" } },
            { actorId: { contains: q, mode: "insensitive" } },
            { action: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const actorIds = [...new Set(rows.map((r) => r.actorId).filter((v): v is string => !!v))];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const actorMap = new Map(actors.map((u) => [u.id, u]));

  return {
    items: rows.map((r) => ({
      id: r.id,
      actorId: r.actorId,
      actorType: r.actorType,
      actor: r.actorId ? (actorMap.get(r.actorId) ?? null) : null,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      before: r.before,
      after: r.after,
      ip: r.ip,
      createdAt: r.createdAt,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getStats() {
  const [paidOrders, totalOrders, pendingReview, customers, actionQueues] = await Promise.all([
    prisma.order.count({ where: { paymentStatus: "PAID" } }),
    prisma.order.count(),
    prisma.order.count({ where: { paymentStatus: "PENDING_REVIEW" } }),
    prisma.user.count({ where: { role: "USER" } }),
    getAdminQueues(),
  ]);

  // One pass over paid orders: refunds are summed per paid order (order_items has an
  // orderId index) instead of grouping every order item once per figure.
  const [revenueRow] = await prisma.$queryRaw<
    {
      revenueTotal: number;
      revenue30: number;
      paymentBreakdown: { provider: string; count: number; revenueIrr: number }[];
      salesByDay: { day: string; count: number; revenue: number }[];
    }[]
  >`
    WITH paid AS (
      SELECT o."paidAt",
             COALESCE(o."paymentProvider"::text, 'UNKNOWN') AS provider,
             ((o."totalAmount" - COALESCE(r.refunded, 0))
               * CASE WHEN o.currency = 'IRT' THEN 10 ELSE 1 END) AS net
      FROM orders o
      LEFT JOIN LATERAL (
        SELECT SUM(i."refundedAmount") AS refunded
        FROM order_items i
        WHERE i."orderId" = o.id
      ) r ON TRUE
      WHERE o."paymentStatus" = 'PAID'
    )
    SELECT
      (SELECT COALESCE(SUM(net), 0)::float FROM paid) AS "revenueTotal",
      (SELECT COALESCE(SUM(net), 0)::float FROM paid
        WHERE "paidAt" >= NOW() - INTERVAL '30 days') AS "revenue30",
      (SELECT COALESCE(json_agg(b ORDER BY b."revenueIrr" DESC), '[]'::json) FROM (
        SELECT provider, COUNT(*)::int AS count, COALESCE(SUM(net), 0)::float AS "revenueIrr"
        FROM paid WHERE "paidAt" >= NOW() - INTERVAL '30 days'
        GROUP BY provider
      ) b) AS "paymentBreakdown",
      (SELECT COALESCE(json_agg(d ORDER BY d.day), '[]'::json) FROM (
        SELECT to_char(("paidAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS day,
               COUNT(*)::int AS count,
               COALESCE(SUM(net), 0)::float AS revenue
        FROM paid WHERE "paidAt" >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '13 days'
        GROUP BY 1
      ) d) AS "salesByDay"`;
  const salesByDay = revenueRow?.salesByDay ?? [];

  // Top products by units sold
  const soldRows = await prisma.inventoryItem.groupBy({
    by: ["productId"],
    where: { status: "SOLD" },
    _count: { _all: true },
  });
  const topSold = [...soldRows].sort((a, b) => b._count._all - a._count._all).slice(0, 5);
  const topNames = await prisma.product.findMany({
    where: { id: { in: topSold.map((r) => r.productId) } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(topNames.map((p) => [p.id, p.name]));
  const topProducts = topSold.map((r) => ({
    id: r.productId,
    name: nameMap.get(r.productId) ?? "—",
    unitsSold: r._count._all,
  }));

  // Low-stock active products
  const activeProducts = await prisma.product.findMany({
    where: { isActive: true, plans: { some: { isActive: true, source: "INTERNAL" } } },
    select: { id: true, name: true },
  });
  const availRows = await prisma.inventoryItem.groupBy({
    by: ["productId"],
    where: {
      status: "AVAILABLE",
      productId: { in: activeProducts.map((p) => p.id) },
      plan: { isActive: true, source: "INTERNAL" },
    },
    _count: { _all: true },
  });
  const availMap = new Map(availRows.map((a) => [a.productId, a._count._all]));
  const lowStock = activeProducts
    .map((p) => ({ id: p.id, name: p.name, stock: availMap.get(p.id) ?? 0 }))
    .filter((p) => p.stock <= 5)
    .sort((a, b) => a.stock - b.stock)
    .slice(0, 8);

  const recent = await prisma.order.findMany({
    take: 6,
    orderBy: { createdAt: "desc" },
    include: {
      user: { select: { name: true, email: true, phone: true } },
      _count: { select: { items: true } },
    },
  });

  return {
    currency: "IRR",
    revenueTotal: revenueRow?.revenueTotal ?? 0,
    revenue30: revenueRow?.revenue30 ?? 0,
    paidOrders,
    totalOrders,
    pendingReview,
    customers,
    actionQueues,
    paymentBreakdown30: revenueRow?.paymentBreakdown ?? [],
    salesByDay: salesByDay.map((d) => ({ day: d.day, count: d.count, revenue: d.revenue })),
    topProducts,
    lowStock,
    recentOrders: recent.map((o) => ({
      id: o.id,
      totalAmount: Number(o.totalAmount),
      currency: o.currency,
      paymentStatus: o.paymentStatus,
      itemCount: o._count.items,
      createdAt: o.createdAt,
      user: o.user,
    })),
  };
}
