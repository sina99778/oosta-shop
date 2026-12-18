import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import {
  blocksAutomaticPurchase,
  fetchCatalog,
  supplierEndpoints,
  type SupplierId,
} from "./catalog";
import type { SupplierAdapter, SupplierRegistry } from "./fulfillment";
import { readVariant, supplierDeliveryType } from "./variant";
import { reservedWallet, walletAllowance } from "./wallet-budget";

type LiveSupplier = "canboso" | "canboso2" | "ventebot";
const missing = () => ({ state: "NOT_FOUND" as const });
const money = z
  .union([z.string().regex(/^\d{1,12}(\.\d{1,6})?$/), z.number().finite().nonnegative()])
  .transform((v) => new Prisma.Decimal(v))
  .refine((v) => v.isFinite() && v.gte(0) && v.decimalPlaces() <= 6);
const text = z.string().min(1).max(10000);
async function request(supplier: LiveSupplier, path: string, body?: unknown, reference?: string) {
  const config = supplierEndpoints[supplier];
  const key = process.env[config.env]?.trim();
  if (!key) throw new Error("Supplier unavailable");
  const origin = new URL(config.url).origin;
  const response = await fetch(origin + path, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      [config.header]: key,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(reference ? { "Idempotency-Key": reference } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Supplier unavailable");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Supplier unavailable");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 512000) {
      await reader.cancel();
      throw new Error("Supplier unavailable");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
export function parseCanbosoBalance(raw: unknown) {
  return z
    .object({
      success: z.literal(true),
      walletCurrency: z.literal("USD").optional(),
      currency: z.literal("USD").optional(),
      balance: money,
    })
    .refine((v) => v.walletCurrency === "USD" || v.currency === "USD", {
      message: 'Expected walletCurrency or currency to be "USD"',
    })
    .parse(raw).balance;
}
async function balance(supplier: LiveSupplier) {
  const raw = await request(
    supplier,
    supplier === "ventebot" ? "/api/reseller/me" : "/api/v2/telegram-buyer/balance",
  );
  return supplier === "ventebot"
    ? z.object({ success: z.literal(true), wallet_balance: money }).parse(raw).wallet_balance
    : parseCanbosoBalance(raw);
}
async function currentOffer(
  supplier: LiveSupplier,
  externalId: string,
  variantWarrantyKind?: "NONE" | "WARRANTED",
) {
  const offer = (await fetchCatalog(supplier)).offers.find((o) => o.externalId === externalId);
  if (
    !offer ||
    offer.currency !== "USD" ||
    (offer.stock ?? 0) < 1 ||
    offer.onRequest ||
    blocksAutomaticPurchase(offer, variantWarrantyKind)
  )
    throw new Error("Offer unavailable");
  return offer;
}
async function currentPrice(supplier: LiveSupplier, externalId: string, catalogCost: string) {
  if (supplier !== "ventebot")
    return { cost: new Prisma.Decimal(catalogCost), wallet: await balance(supplier) };
  const data = z
    .object({
      success: z.literal(true),
      quote: z.object({
        product_id: z.number().int().positive().safe(),
        quantity: z.literal(1),
        total: money.refine((v) => v.gt(0)),
        delivery_type: z.literal("stock"),
        stock: z.number().int().positive(),
      }),
      wallet_balance: money,
    })
    .parse(await request(supplier, "/api/reseller/quote", { product_id: externalId, quantity: 1 }));
  if (String(data.quote.product_id) !== externalId) throw new Error("Quote identity mismatch");
  return { cost: data.quote.total, wallet: data.wallet_balance };
}
function credential(line: string, type: "ACCOUNT" | "LICENSE" | "GIFTCARD") {
  if (type === "LICENSE") return { type, licenseKey: text.parse(line) };
  if (type === "GIFTCARD") return { type, giftCardCode: text.parse(line) };
  // VenteBot also delivers "email-------password" (a run of dashes). Checked first: the
  // password may itself contain ":" or "|".
  const dashed = /^([^\s:|]+@[^\s:|]+?)-{3,}(\S.*)$/.exec(line.trim());
  if (dashed)
    return { type, accountEmail: text.parse(dashed[1]), accountPassword: text.parse(dashed[2]) };
  const separator = line.includes("|") ? "|" : ":";
  const at = line.indexOf(separator);
  if (at <= 0) throw new Error("Unsupported account delivery");
  const rest = line.slice(at + 1).split(separator === "|" ? "|" : "\n");
  return {
    type,
    accountEmail: text.parse(line.slice(0, at).trim()),
    accountPassword: text.parse(rest[0]),
    ...(rest.length > 1 ? { deliveryInstructions: rest.slice(1).join("\n") } : {}),
  };
}
async function jobFor(reference: string, supplier: string, externalId: string) {
  const job = await prisma.supplierFulfillment.findUnique({
    where: { reference },
    include: {
      order: {
        include: {
          items: { include: { product: { select: { type: true } }, plan: { select: { variant: true } } } },
        },
      },
    },
  });
  if (!job || job.supplier !== supplier || job.externalId !== externalId)
    throw new Error("Purchase unavailable");
  // Combined checkout links each supplier job to its own line; legacy single-line orders have no link.
  const item = job.orderItemId
    ? job.order.items.find((entry) => entry.id === job.orderItemId)
    : job.order.items.length === 1
      ? job.order.items[0]
      : undefined;
  if (!item || item.quantity !== 1) throw new Error("Purchase unavailable");
  return { ...job, item };
}
async function retain(reference: string, raw: unknown, offerDescription?: string) {
  const desc = offerDescription?.trim();
  await prisma.supplierFulfillment.update({
    where: { reference },
    data: {
      result: {
        upstreamResponse: raw,
        ...(desc ? { offerDescription: desc } : {}),
      } as Prisma.InputJsonValue,
    },
  });
}
function isPlaceholderValue(value: string): boolean {
  return !/[\p{L}\p{N}]/u.test(value) || /^(?:none|n\/a|na|null|nil|no)$/i.test(value);
}

export function venteResult(
  raw: unknown,
  input: { reference: string; externalId: string },
  type: "ACCOUNT" | "LICENSE" | "GIFTCARD",
  offerDescription?: string | null,
) {
  const order = z
    .object({
      id: z.number().int().positive().safe(),
      product_id: z.number().int().positive().safe(),
      quantity: z.literal(1),
      delivery_type: z.literal("stock"),
      idempotency_key: z.literal(input.reference),
      customer_reference: z.literal(input.reference),
      amount_usd: money.refine((v) => v.gt(0)),
      status: z.enum(["COMPLETED", "PAID_PENDING_DELIVERY"]),
      items: z.array(z.object({ account_data: text })).max(1),
    })
    .parse(raw);
  if (String(order.product_id) !== input.externalId) throw new Error("Purchase identity mismatch");
  const paid = {
    ...input,
    quantity: 1,
    currency: "USD",
    amount: order.amount_usd.toString(),
    supplierOrderId: String(order.id),
  };
  if (order.status === "PAID_PENDING_DELIVERY") return { state: "PENDING", ...paid };
  if (order.items.length !== 1) throw new Error("Delivery unavailable");
  const cred = credential(order.items[0].account_data, type);
  const notes = mergeDeliveryNotes(
    "deliveryInstructions" in cred ? cred.deliveryInstructions : undefined,
    offerDescription,
  );
  return {
    state: "COMPLETE",
    ...paid,
    credential: notes ? { ...cred, deliveryInstructions: notes } : cred,
  };
}
function formatCanbosoVerifyNote(verifyRaw: string | null | undefined): string | null {
  const trimmed = verifyRaw?.trim();
  if (!trimmed) return null;
  if (z.email().safeParse(trimmed).success) return "ایمیل بازیابی: " + trimmed;
  const compact = trimmed.replace(/[\s-]+/g, "");
  if (/^[A-Z2-7]{16,64}=*$/i.test(compact)) {
    return [
      "کلید تأیید دومرحله‌ای (2FA): " + trimmed,
      "راهنمای ورود و دریافت کد یک‌بارمصرف (OTP):",
      "۱. با ایمیل و رمز عبور تحویل‌شده وارد حساب شوید.",
      "۲. هنگام درخواست کد تأیید (OTP)، وارد سایت 2fa.page شوید یا کلید بالا را در برنامهٔ Authenticator ثبت کنید.",
      "۳. کلید 2FA بالا را وارد کرده و کد ۶ رقمی نمایش‌داده‌شده را برای تکمیل ورود وارد کنید.",
    ].join("\n");
  }
  if (isPlaceholderValue(trimmed)) return null;
  return "اطلاعات تکمیلی: " + trimmed;
}

export function sanitizeOfferDeliveryDescription(description: string | null | undefined): string | null {
  const trimmed = description?.trim();
  if (!trimmed) return null;
  const cleaned = trimmed
    .split(/\r?\n/)
    .map((line) => line.replace(/\s*access the bot now:\s*https?:\/\/t\.me\/\w*bot\s*$/i, ""))
    .filter(
      (line) =>
        !/click\s+support|support\s*·.*(?:in\s+the\s+bot|send\s+the\s+order\s+code)|in\s+the\s+bot|@(?:premikeybot|shop_cron\w+|\w*bot)\b|https?:\/\/t\.me\/\w*bot\b|enter\s+quantity\s+to\s+buy|^\s*(?:💰\s*price|📦\s*stock|📊\s*sold)\s*:/i.test(
          line,
        ),
    )
    .join("\n")
    .trim();
  return cleaned || null;
}

function mergeDeliveryNotes(
  baseNotes: string | null | undefined,
  offerDescription: string | null | undefined,
): string | undefined {
  const base = baseNotes?.trim() || null;
  const cleanDesc = sanitizeOfferDeliveryDescription(offerDescription);
  const combinedText = [base, cleanDesc].filter(Boolean).join("\n");
  const isApi = /(?:^|[-_\s])api(?:$|[-_\s])|vibi\.top|deepseek|openrouter/i.test(combinedText);
  const apiGuideNote =
    isApi && !combinedText.includes("/p/api-guide")
      ? "راهنمای کامل استفاده از API در اوستا: https://oostaai.store/fa/p/api-guide"
      : null;
  const merged = [
    base,
    cleanDesc && (!base || !base.includes(cleanDesc)) ? "راهنمای محصول:\n" + cleanDesc : null,
    apiGuideNote,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 10000);
  return merged || undefined;
}

export function canbosoResult(
  raw: unknown,
  input: { reference: string; externalId: string },
  offerDescription?: string | null,
  type: "ACCOUNT" | "LICENSE" = "ACCOUNT",
) {
  const data = z
    .object({
      success: z.literal(true),
      order: z.object({
        orderCode: text,
        productId: z.literal(input.externalId),
        productType: z.literal("account"),
        status: z.literal("completed"),
        quantity: z.literal(1),
        finalQuantity: z.literal(1),
        bonusQuantity: z.literal(0),
      }),
      payment: z.object({ currency: z.literal("USD"), amount: money.refine((v) => v.gt(0)) }),
      delivery: z.object({
        accounts: z
          .array(
            z.object({
              user: text,
              password: z.string().max(10000),
              verifyEmail: z.string().max(1000).nullish(),
              expiryText: z.string().max(1000).nullish(),
              otherInfo: z.string().max(6000).nullish(),
            }),
          )
          .length(1),
      }),
    })
    .parse(raw);
  const account = data.delivery.accounts[0];
  const verifyNote = formatCanbosoVerifyNote(account.verifyEmail);
  const expiryText = account.expiryText?.trim() || null;
  const otherInfo = account.otherInfo?.trim() || null;
  const baseNotes = [
    verifyNote,
    expiryText ? "انقضا: " + expiryText : null,
    otherInfo,
  ]
    .filter(Boolean)
    .join("\n");
  const notes = mergeDeliveryNotes(baseNotes, offerDescription);
  if (type === "LICENSE") {
    const userTrimmed = account.user.trim();
    const passTrimmed = account.password.trim();
    const licenseKey =
      passTrimmed && !isPlaceholderValue(passTrimmed) ? `${userTrimmed} | ${passTrimmed}` : userTrimmed;
    return {
      state: "COMPLETE",
      ...input,
      quantity: 1,
      currency: "USD",
      amount: data.payment.amount.toString(),
      supplierOrderId: data.order.orderCode,
      credential: {
        type: "LICENSE",
        licenseKey,
        ...(notes ? { deliveryInstructions: notes } : {}),
      },
    };
  }
  let accountEmail = account.user;
  let accountPassword = account.password;
  // Some CapCut deliveries put the entire email|password record in user.
  if (accountPassword === "") {
    const parts = accountEmail.split("|");
    if (
      parts.length !== 2 ||
      !z.email().safeParse(parts[0]).success ||
      !parts[1].trim() ||
      /[\r\n]/.test(parts[1])
    )
      throw new Error("Invalid packed supplier account");
    [accountEmail, accountPassword] = parts;
  } else if (
    isPlaceholderValue(accountPassword.trim()) &&
    !z.email().safeParse(accountEmail.trim()).success
  ) {
    accountPassword = "";
  }
  return {
    state: "COMPLETE",
    ...input,
    quantity: 1,
    currency: "USD",
    amount: data.payment.amount.toString(),
    supplierOrderId: data.order.orderCode,
    credential: {
      type: "ACCOUNT",
      accountEmail,
      accountPassword,
      ...(notes ? { deliveryInstructions: notes } : {}),
    },
  };
}
function canbosoSlotCredential(
  orderCode: string,
  customerEmail: string,
  offerDescription?: string,
) {
  return {
    type: "ACCOUNT" as const,
    accountEmail: customerEmail,
    accountPassword: "",
    deliveryInstructions: mergeDeliveryNotes(
      `سفارش دعوت‌نامهٔ شما برای ایمیل ${customerEmail} تکمیل شد (کد پیگیری: ${orderCode}). در صورت ندیدن دعوت‌نامه، پوشهٔ Spam را هم بررسی کنید.`,
      offerDescription,
    ),
  };
}
export function canbosoSlotResult(
  raw: unknown,
  input: { reference: string; externalId: string },
  customerEmail: string,
  offerDescription?: string,
) {
  const data = z
    .object({
      success: z.literal(true),
      order: z.object({
        orderCode: text,
        productId: z.literal(input.externalId),
        productType: z.literal("slot"),
        status: z.enum(["completed", "paid", "pending", "processing"]),
        quantity: z.literal(1),
      }),
      payment: z.object({ currency: z.literal("USD"), amount: money.refine((v) => v.gt(0)) }),
    })
    .parse(raw);
  const paid = {
    ...input,
    quantity: 1 as const,
    currency: "USD" as const,
    amount: data.payment.amount.toString(),
    supplierOrderId: data.order.orderCode,
  };
  if (data.order.status !== "completed") return { state: "PENDING" as const, ...paid };
  return {
    state: "COMPLETE" as const,
    ...paid,
    credential: canbosoSlotCredential(data.order.orderCode, customerEmail, offerDescription),
  };
}
export function walletAdapter(supplier: LiveSupplier, autoLiveWallet = false): SupplierAdapter {
  const emailInvite = supplier === "canboso" || supplier === "canboso2";
  return {
    capabilities: {
      priceCeiling: false,
      walletExposure: true,
      autoLiveWallet,
      idempotency: true,
      lookup: true,
      ...(emailInvite ? { emailInvite: true } : {}),
    },
    async walletBalance() {
      return { amount: (await balance(supplier)).toString(), currency: "USD" };
    },
    async quote(input) {
      const offer = await currentOffer(supplier, input.externalId, input.variantWarrantyKind);
      const validCanbosoType =
        input.productType === "ACCOUNT" ||
        input.productType === "LICENSE" ||
        (emailInvite && offer.requiresCustomerEmail === true);
      if (input.currency !== "USD" || (supplier !== "ventebot" && !validCanbosoType))
        throw new Error("Unsupported product");
      if (offer.fingerprint !== input.fingerprint) throw new Error("Offer changed");
      const { wallet, cost } = await currentPrice(supplier, input.externalId, offer.cost);
      if (
        cost.lte(0) ||
        cost.gt(input.maximumCost) ||
        (!input.estimateWithoutWallet &&
          (wallet.lt(cost) ||
            (!autoLiveWallet && wallet.gt(await walletAllowance(supplier, input.currency)))))
      )
        throw new Error("Wallet unavailable");
      // Local customer price validity, not an upstream price lock.
      return {
        quoteId: randomUUID(),
        externalId: input.externalId,
        quantity: 1,
        currency: "USD",
        cost: cost.toString(),
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      };
    },
    async purchase(input) {
      const identity = { reference: input.reference, externalId: input.externalId };
      let type: "ACCOUNT" | "LICENSE" | "GIFTCARD";
      let inviteEmail: string | null = null;
      let offerDescription: string | undefined;
      try {
        const job = await jobFor(input.reference, supplier, input.externalId);
        if (
          job.state !== "SENDING" ||
          job.currency !== input.currency ||
          !job.maximumCost.eq(input.maximumCost) ||
          job.quoteId !== input.quoteId
        )
          throw new Error("Purchase unavailable");
        type = supplierDeliveryType(supplier, job.item.product.type, job.item.plan.variant);
        inviteEmail = job.customerEmail?.trim() || null;
        const offer = await currentOffer(
          supplier,
          input.externalId,
          readVariant(job.item.plan.variant)?.warranty.kind,
        );
        offerDescription = offer.description;
        if (inviteEmail && (!emailInvite || !offer.requiresCustomerEmail))
          throw new Error("Unsupported product");
        if (!inviteEmail && supplier !== "ventebot" && type !== "ACCOUNT" && type !== "LICENSE")
          throw new Error("Unsupported product");
        const limit = await reservedWallet(job);
        const { wallet, cost } = await currentPrice(supplier, input.externalId, offer.cost);
        if (
          offer.fingerprint !== job.fingerprint ||
          cost.gt(job.maximumCost) ||
          wallet.gt(limit) ||
          wallet.lt(cost) ||
          job.expiresAt.getTime() <= Date.now()
        )
          throw new Error("Purchase unavailable");
      } catch {
        // No purchase endpoint has been called; returning the reservation is safe.
        return { state: "NO_CHARGE", ...identity };
      }
      try {
        if (supplier === "ventebot") {
          const response = await request(supplier, "/api/reseller/orders", {
            product_id: input.externalId,
            quantity: 1,
            idempotency_key: input.reference,
            customer_reference: input.reference,
          });
          await retain(input.reference, response, offerDescription);
          const raw = z.object({ success: z.literal(true), order: z.unknown() }).parse(response);
          return venteResult(raw.order, identity, type, offerDescription);
        }
        const raw = await request(
          supplier,
          "/api/v2/telegram-buyer/purchase",
          {
            key: process.env[supplierEndpoints[supplier].env]!.trim(),
            product_id: input.externalId,
            quantity: 1,
            ...(inviteEmail ? { customer_email: inviteEmail } : {}),
          },
          input.reference,
        );
        await retain(input.reference, raw, offerDescription);
        return inviteEmail
          ? canbosoSlotResult(raw, identity, inviteEmail, offerDescription)
          : canbosoResult(
              raw,
              identity,
              offerDescription,
              type === "LICENSE" ? "LICENSE" : "ACCOUNT",
            );
      } catch {
        return missing();
      } // No new reference or vendor fallback after an ambiguous debit.
    },
    async lookup(input) {
      try {
        const job = await jobFor(input.reference, supplier, input.externalId);
        if (supplier !== "ventebot") {
          const inviteEmail = job.customerEmail?.trim() || null;
          // Recover a retained response without replaying the purchase; lost responses require manual review.
          const saved = z
            .object({
              upstreamResponse: z.unknown(),
              offerDescription: z.string().max(4000).optional(),
            })
            .safeParse(job.result);
          if (inviteEmail) {
            const parsed = saved.success
              ? canbosoSlotResult(
                  saved.data.upstreamResponse,
                  { reference: input.reference, externalId: input.externalId },
                  inviteEmail,
                  saved.data.offerDescription,
                )
              : null;
            if (parsed?.state === "COMPLETE") return parsed;
            const orderCode = job.supplierOrderId || parsed?.supplierOrderId || null;
            if (!orderCode) return parsed ?? missing();
            const history = z
              .object({
                orders: z.array(
                  z.object({
                    orderCode: text,
                    status: z.enum(["completed", "paid", "pending", "processing"]),
                    payment: z
                      .object({
                        currency: z.literal("USD"),
                        amount: money.refine((v) => v.gt(0)),
                      })
                      .optional(),
                  }),
                ),
              })
              .parse(
                await request(
                  supplier,
                  "/api/v2/telegram-buyer/orders?orderCode=" + encodeURIComponent(orderCode),
                ),
              );
            const row = history.orders.find((o) => o.orderCode === orderCode);
            if (!row) return parsed ?? missing();
            const amount =
              row.payment?.amount.toString() ?? parsed?.amount ?? job.chargedCost?.toString();
            if (!amount) return parsed ?? missing();
            const base = {
              reference: input.reference,
              externalId: input.externalId,
              quantity: 1 as const,
              currency: "USD" as const,
              amount,
              supplierOrderId: row.orderCode,
            };
            if (row.status !== "completed") return { state: "PENDING" as const, ...base };
            return {
              state: "COMPLETE" as const,
              ...base,
              credential: canbosoSlotCredential(
                row.orderCode,
                inviteEmail,
                saved.success ? saved.data.offerDescription : undefined,
              ),
            };
          }
          const deliveryType =
            supplierDeliveryType(supplier, job.item.product.type, job.item.plan.variant) === "LICENSE"
              ? ("LICENSE" as const)
              : ("ACCOUNT" as const);
          return saved.success
            ? canbosoResult(
                saved.data.upstreamResponse,
                {
                  reference: input.reference,
                  externalId: input.externalId,
                },
                saved.data.offerDescription,
                deliveryType,
              )
            : missing();
        }
        const data = z
          .object({
            success: z.literal(true),
            results: z
              .array(
                z.object({
                  idempotency_key: z.literal(input.reference),
                  customer_reference: z.literal(input.reference),
                  request_status: z.string(),
                  order: z.unknown().nullable(),
                }),
              )
              .max(1),
          })
          .parse(
            await request(
              supplier,
              "/api/reseller/orders/lookup?idempotency_key=" + encodeURIComponent(input.reference),
            ),
          );
        if (data.results.length !== 1) return missing();
        const row = data.results[0];
        if (row.request_status === "failed_no_charge" && row.order === null)
          return { state: "NO_CHARGE", reference: input.reference, externalId: input.externalId };
        if (row.request_status !== "completed") return missing();
        const savedDesc = z
          .object({ offerDescription: z.string().max(4000).optional() })
          .safeParse(job.result);
        return venteResult(
          row.order,
          { reference: input.reference, externalId: input.externalId },
          supplierDeliveryType(supplier, job.item.product.type, job.item.plan.variant),
          savedDesc.success ? savedDesc.data.offerDescription : undefined,
        );
      } catch {
        return missing();
      }
    },
  };
}
export function liveSupplierRegistry(): SupplierRegistry {
  const registry = new Map<SupplierId, SupplierAdapter>();
  if (process.env.OOSTA_SUPPLIER_WALLET_PURCHASES !== "true") return registry;
  for (const supplier of ["canboso", "canboso2", "ventebot"] as const) {
    if (process.env[supplierEndpoints[supplier].env]?.trim())
      registry.set(supplier, walletAdapter(supplier, true));
  }
  return registry;
}
