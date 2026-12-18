// HTTP handlers for admin endpoints. Auth + ADMIN role are enforced by the router.

import type { Request, Response } from "express";
import * as admin from "./admin.service";
import { AppError } from "../../utils/httpError";
import { auditActorFromReq } from "../../lib/audit";
import { getAttachment, sendAttachment } from "../tickets/tickets.service";
import type {
  AuditLogsQuery,
  BulkInventoryInput,
  CreateApiKeyInput,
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

// Categories
export async function listCategories(_req: Request, res: Response): Promise<void> {
  res.json({ categories: await admin.listCategories() });
}
export async function createCategory(req: Request, res: Response): Promise<void> {
  res.status(201).json({ category: await admin.createCategory(req.body as CreateCategoryInput) });
}
export async function updateCategory(req: Request, res: Response): Promise<void> {
  res.json({
    category: await admin.updateCategory(String(req.params.id), req.body as UpdateCategoryInput),
  });
}
export async function deleteCategory(req: Request, res: Response): Promise<void> {
  res.json(await admin.deleteCategory(String(req.params.id)));
}

// Products
export async function listProducts(_req: Request, res: Response): Promise<void> {
  res.json({ products: await admin.listProducts() });
}
export async function createProduct(req: Request, res: Response): Promise<void> {
  res.status(201).json({ product: await admin.createProduct(req.body as CreateProductInput) });
}
export async function getProduct(req: Request, res: Response): Promise<void> {
  res.json({ product: await admin.getProduct(String(req.params.id)) });
}
export async function updateProduct(req: Request, res: Response): Promise<void> {
  res.json({
    product: await admin.updateProduct(String(req.params.id), req.body as UpdateProductInput),
  });
}
export async function deleteProduct(req: Request, res: Response): Promise<void> {
  res.json(await admin.deleteProduct(String(req.params.id)));
}
export async function setProductImage(req: Request, res: Response): Promise<void> {
  const file = req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype } : undefined;
  res.json(await admin.setProductImage(String(req.params.id), file));
}
export async function removeProductImage(req: Request, res: Response): Promise<void> {
  res.json(await admin.removeProductImage(String(req.params.id)));
}
export async function addGalleryImage(req: Request, res: Response): Promise<void> {
  const file = req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype } : undefined;
  res.status(201).json(await admin.addGalleryImage(String(req.params.id), file));
}
export async function removeGalleryImage(req: Request, res: Response): Promise<void> {
  res.json(await admin.removeGalleryImage(String(req.params.imageId)));
}

// Reviews moderation
export async function listReviews(_req: Request, res: Response): Promise<void> {
  res.json(await admin.listReviews(res.locals.query as ReviewsQuery));
}
export async function approveReview(req: Request, res: Response): Promise<void> {
  res.json({ review: await admin.setReviewStatus(String(req.params.id), "APPROVED") });
}
export async function rejectReview(req: Request, res: Response): Promise<void> {
  res.json({ review: await admin.setReviewStatus(String(req.params.id), "REJECTED") });
}
export async function deleteReview(req: Request, res: Response): Promise<void> {
  res.json(await admin.deleteReview(String(req.params.id)));
}

// Support tickets
export async function listTickets(_req: Request, res: Response): Promise<void> {
  res.json(await admin.listTickets(res.locals.query as TicketsQuery));
}
export async function getTicket(req: Request, res: Response): Promise<void> {
  res.json({ ticket: await admin.getTicket(String(req.params.id)) });
}
export async function getTicketAttachment(req: Request, res: Response): Promise<void> {
  const file = await getAttachment(
    { admin: true },
    String(req.params.id),
    String(req.params.messageId),
  );
  sendAttachment(res, file);
}
export async function replyTicket(req: Request, res: Response): Promise<void> {
  res.json({
    ticket: await admin.replyTicket(
      String(req.params.id),
      req.user!.id,
      req.body as TicketReplyInput,
    ),
  });
}
export async function setTicketStatus(req: Request, res: Response): Promise<void> {
  res.json({
    ticket: await admin.setTicketStatus(String(req.params.id), req.body as TicketStatusInput),
  });
}

// API keys
export async function listApiKeys(req: Request, res: Response): Promise<void> {
  res.json(await admin.listApiKeys(req.user!.id));
}
export async function createApiKey(req: Request, res: Response): Promise<void> {
  res
    .status(201)
    .json(await admin.createApiKey(req.user!.id, (req.body as CreateApiKeyInput).name));
}
export async function deleteApiKey(req: Request, res: Response): Promise<void> {
  res.json(await admin.deleteApiKey(req.user!.id, String(req.params.id)));
}

// AI SEO assistant
export function aiStatus(_req: Request, res: Response): void {
  res.json(admin.aiStatus());
}
export async function generateSeo(req: Request, res: Response): Promise<void> {
  res.json(await admin.generateProductSeo(req.body as SeoGenerateInput));
}

// Sales dashboard & queues
export async function stats(_req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await admin.getStats());
}
export async function queues(_req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await admin.getAdminQueues());
}
export async function listAuditLogs(_req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await admin.listAuditLogs(res.locals.query as AuditLogsQuery));
}

// Plans
export async function createPlan(req: Request, res: Response): Promise<void> {
  res.status(201).json({
    plan: await admin.createPlan(
      String(req.params.productId),
      req.body as CreatePlanInput,
      auditActorFromReq(req),
    ),
  });
}
export async function updatePlan(req: Request, res: Response): Promise<void> {
  res.json({
    plan: await admin.updatePlan(
      String(req.params.id),
      req.body as UpdatePlanInput,
      auditActorFromReq(req),
    ),
  });
}
export async function deletePlan(req: Request, res: Response): Promise<void> {
  res.json(await admin.deletePlan(String(req.params.id), auditActorFromReq(req)));
}

// Inventory
export async function bulkInventory(req: Request, res: Response): Promise<void> {
  res.status(201).json(await admin.bulkImportInventory(req.body as BulkInventoryInput));
}
export async function listInventory(_req: Request, res: Response): Promise<void> {
  res.json(await admin.listInventory(res.locals.query as InventoryQuery));
}

// Orders overview
export async function listOrders(_req: Request, res: Response): Promise<void> {
  res.json(await admin.listOrders(res.locals.query as OrdersQuery));
}
export async function getOrder(req: Request, res: Response): Promise<void> {
  res.json({ order: await admin.getOrder(String(req.params.id)) });
}
export async function getOrderDeliveryCodes(req: Request, res: Response): Promise<void> {
  if (req.authMethod === "api-key") {
    throw new AppError(403, "FORBIDDEN", "An administrator session is required");
  }
  res.json({ items: await admin.getOrderDeliveryCodes(String(req.params.id)) });
}

// Card-to-card receipts
export async function listReceipts(_req: Request, res: Response): Promise<void> {
  res.json(await admin.listReceipts(res.locals.query as ReceiptsQuery));
}
export async function getReceiptImage(req: Request, res: Response): Promise<void> {
  const { data, mimeType } = await admin.getReceiptImage(String(req.params.id));
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Cache-Control", "private, no-store");
  if (mimeType === "application/pdf") {
    res.setHeader("Content-Disposition", 'attachment; filename="receipt.pdf"');
    res.setHeader("Content-Security-Policy", "sandbox");
  }
  res.send(data);
}
export async function approveReceipt(req: Request, res: Response): Promise<void> {
  res.json({
    receipt: await admin.approveReceipt(
      String(req.params.id),
      req.body as ReviewReceiptInput,
      false,
      req.authMethod === "api-key" ? undefined : req.user?.id,
      auditActorFromReq(req),
    ),
  });
}
export async function rejectReceipt(req: Request, res: Response): Promise<void> {
  res.json({
    receipt: await admin.rejectReceipt(
      String(req.params.id),
      req.body as ReviewReceiptInput,
      req.authMethod === "api-key" ? undefined : req.user?.id,
      auditActorFromReq(req),
    ),
  });
}
