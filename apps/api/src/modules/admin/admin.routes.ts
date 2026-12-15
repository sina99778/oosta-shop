import { supplierAdminRouter } from "../suppliers/suppliers.routes";
// Admin routes — all require a valid JWT AND the ADMIN role.

import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../utils/httpError";
import { issuePrivateBluInvoice } from "../orders/blu-invoice";
import { readBluPollStatus } from "../orders/blu-poll-status";
import {
  deliverPendingOrder,
  refundPendingOrder,
  refundTrackingSchema,
} from "../orders/paid-pending-admin";
import { authenticate, requireRole } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { uploadProductImage } from "../../middleware/upload";
import * as schemas from "./admin.schemas";
import * as ctrl from "./admin.controller";
import { adminUsersRouter } from "./admin-users.routes";
import { invoicesAdminRouter } from "../invoices/invoices.routes";
import { discountCodesAdminRouter } from "../orders/discount-codes";
import { snapppayAdminRouter } from "../payments/snapppay-admin";
import { adminOrderActionsRouter, adminRefundsRouter } from "../orders/admin-order-actions";
import { resellerAdminRouter } from "../reseller/reseller.routes";
import { ticketAttachmentParamsSchema } from "../tickets/tickets.schemas";
import { getVisitStats } from "../analytics/analytics.service";
import { linkSchema, listLinks, saveLink } from "./seo-links";
import { getSeoOverview, changeSchema, logSeoChange } from "./seo-overview";

export const adminRouter = Router();

adminRouter.use(authenticate, requireRole("ADMIN"));
adminRouter.use("/users", adminUsersRouter);
adminRouter.use("/invoices", invoicesAdminRouter);
adminRouter.use("/resellers", resellerAdminRouter);
adminRouter.use("/discount-codes", discountCodesAdminRouter);
adminRouter.use("/orders", snapppayAdminRouter);
adminRouter.use("/orders", adminOrderActionsRouter);
adminRouter.use("/refunds", adminRefundsRouter);
adminRouter.use("/suppliers", supplierAdminRouter);
adminRouter.get("/blu/status", async (_req, res) => {
  res.json(await readBluPollStatus());
});
adminRouter.post("/blu/qa-invoice", validate({ body: z.object({}).strict() }), async (req, res) => {
  const address = req.socket.remoteAddress;
  if (address !== "127.0.0.1" && address !== "::1" && address !== "::ffff:127.0.0.1") {
    throw new AppError(404, "NOT_FOUND", "Route not found");
  }
  res.json({ invoice: await issuePrivateBluInvoice() });
});

// Dashboard
adminRouter.get("/stats", ctrl.stats);
adminRouter.use("/seo/links",(_req,res,next)=>{res.setHeader("Cache-Control","private, no-store");next();});
adminRouter.get("/seo/links",async (_req,res)=>{res.json({links:await listLinks()});});
adminRouter.post("/seo/links",validate({body:linkSchema}),async(req,res)=>{
  res.status(201).json(await saveLink(req.user!.id,req.body));
});
adminRouter.get("/seo/overview", async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await getSeoOverview());
});
adminRouter.post("/seo/changes", validate({body:changeSchema}), async (req,res)=>{
  res.setHeader("Cache-Control", "private, no-store");
  await logSeoChange(req.user!.id,req.body);
  res.status(201).json({saved:true});
});
adminRouter.get("/queues", ctrl.queues);
adminRouter.get(
  "/audit-logs",
  validate({ query: schemas.auditLogsQuerySchema }),
  ctrl.listAuditLogs,
);
adminRouter.get("/visits", async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ stats: await getVisitStats() });
});

// API keys (programmatic admin access)
adminRouter.get("/api-keys", ctrl.listApiKeys);
adminRouter.post("/api-keys", validate({ body: schemas.createApiKeySchema }), ctrl.createApiKey);
adminRouter.delete("/api-keys/:id", validate({ params: schemas.idParamSchema }), ctrl.deleteApiKey);

// AI SEO assistant
adminRouter.get("/ai/status", ctrl.aiStatus);
adminRouter.post("/seo/generate", validate({ body: schemas.seoGenerateSchema }), ctrl.generateSeo);

// Categories
adminRouter.get("/categories", ctrl.listCategories);
adminRouter.post(
  "/categories",
  validate({ body: schemas.createCategorySchema }),
  ctrl.createCategory,
);
adminRouter.patch(
  "/categories/:id",
  validate({ params: schemas.idParamSchema, body: schemas.updateCategorySchema }),
  ctrl.updateCategory,
);
adminRouter.delete(
  "/categories/:id",
  validate({ params: schemas.idParamSchema }),
  ctrl.deleteCategory,
);

// Products
adminRouter.get("/products", ctrl.listProducts);
adminRouter.post("/products", validate({ body: schemas.createProductSchema }), ctrl.createProduct);
adminRouter.get("/products/:id", validate({ params: schemas.idParamSchema }), ctrl.getProduct);
adminRouter.patch(
  "/products/:id",
  validate({ params: schemas.idParamSchema, body: schemas.updateProductSchema }),
  ctrl.updateProduct,
);
adminRouter.delete(
  "/products/:id",
  validate({ params: schemas.idParamSchema }),
  ctrl.deleteProduct,
);
// Primary product image (multipart field "image"): upload/replace + remove
adminRouter.post(
  "/products/:id/image",
  validate({ params: schemas.idParamSchema }),
  uploadProductImage,
  ctrl.setProductImage,
);
adminRouter.delete(
  "/products/:id/image",
  validate({ params: schemas.idParamSchema }),
  ctrl.removeProductImage,
);
// Gallery images (multipart field "image"): add one + remove by image id
adminRouter.post(
  "/products/:id/images",
  validate({ params: schemas.idParamSchema }),
  uploadProductImage,
  ctrl.addGalleryImage,
);
adminRouter.delete(
  "/product-images/:imageId",
  validate({ params: schemas.imageIdParamSchema }),
  ctrl.removeGalleryImage,
);

// Plans
adminRouter.post(
  "/products/:productId/plans",
  validate({ params: schemas.productIdParamSchema, body: schemas.createPlanSchema }),
  ctrl.createPlan,
);
adminRouter.patch(
  "/plans/:id",
  validate({ params: schemas.idParamSchema, body: schemas.updatePlanSchema }),
  ctrl.updatePlan,
);
adminRouter.delete("/plans/:id", validate({ params: schemas.idParamSchema }), ctrl.deletePlan);

// Inventory
adminRouter.post(
  "/inventory/bulk",
  validate({ body: schemas.bulkInventorySchema }),
  ctrl.bulkInventory,
);
adminRouter.get(
  "/inventory",
  validate({ query: schemas.inventoryQuerySchema }),
  ctrl.listInventory,
);

// Orders overview
adminRouter.get("/orders", validate({ query: schemas.ordersQuerySchema }), ctrl.listOrders);
adminRouter.get("/orders/:id", validate({ params: schemas.idParamSchema }), ctrl.getOrder);
adminRouter.get(
  "/orders/:id/delivery-codes",
  validate({ params: schemas.idParamSchema }),
  ctrl.getOrderDeliveryCodes,
);

// Paid internal orders that could not be delivered automatically (session only).
const sessionOnly: import("express").RequestHandler = (req, _res, next) => {
  if (req.authMethod === "api-key")
    throw new AppError(403, "FORBIDDEN", "Administrator session required");
  next();
};
adminRouter.post(
  "/orders/:id/deliver-pending",
  sessionOnly,
  validate({ params: schemas.idParamSchema, body: z.object({}).strict() }),
  async (req, res) => res.json(await deliverPendingOrder(String(req.params.id), req.user!.id)),
);
adminRouter.post(
  "/orders/:id/refund-pending",
  sessionOnly,
  validate({ params: schemas.idParamSchema, body: refundTrackingSchema }),
  async (req, res) =>
    res.json(await refundPendingOrder(String(req.params.id), req.user!.id, req.body.tracking)),
);

// Card-to-card receipts (review queue + permanent history)
adminRouter.get("/receipts", validate({ query: schemas.receiptsQuerySchema }), ctrl.listReceipts);
adminRouter.get(
  "/receipts/:id/image",
  validate({ params: schemas.idParamSchema }),
  ctrl.getReceiptImage,
);
adminRouter.post(
  "/receipts/:id/approve",
  validate({ params: schemas.idParamSchema, body: schemas.reviewReceiptSchema }),
  ctrl.approveReceipt,
);
adminRouter.post(
  "/receipts/:id/reject",
  validate({ params: schemas.idParamSchema, body: schemas.reviewReceiptSchema }),
  ctrl.rejectReceipt,
);

// Customer reviews moderation
adminRouter.get("/reviews", validate({ query: schemas.reviewsQuerySchema }), ctrl.listReviews);
adminRouter.post(
  "/reviews/:id/approve",
  validate({ params: schemas.idParamSchema }),
  ctrl.approveReview,
);
adminRouter.post(
  "/reviews/:id/reject",
  validate({ params: schemas.idParamSchema }),
  ctrl.rejectReview,
);
adminRouter.delete("/reviews/:id", validate({ params: schemas.idParamSchema }), ctrl.deleteReview);

// Support tickets
adminRouter.get("/tickets", validate({ query: schemas.ticketsQuerySchema }), ctrl.listTickets);
adminRouter.get("/tickets/:id", validate({ params: schemas.idParamSchema }), ctrl.getTicket);
adminRouter.get(
  "/tickets/:id/messages/:messageId/attachment",
  validate({ params: ticketAttachmentParamsSchema }),
  ctrl.getTicketAttachment,
);
adminRouter.post(
  "/tickets/:id/messages",
  validate({ params: schemas.idParamSchema, body: schemas.ticketReplySchema }),
  ctrl.replyTicket,
);
adminRouter.post(
  "/tickets/:id/status",
  validate({ params: schemas.idParamSchema, body: schemas.ticketStatusSchema }),
  ctrl.setTicketStatus,
);
