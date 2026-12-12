import { Router, type NextFunction, type Request, type Response } from "express";
import { auditActorFromReq } from "../../lib/audit";
import { authenticate } from "../../middleware/auth";
import { uploadReceiptImage } from "../../middleware/upload";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { publicFxRates } from "../suppliers/fx.service";
import {
  adminInvoicesQuerySchema,
  completeInvoiceSchema,
  createInvoiceSchema,
  invoiceCodeParamsSchema,
  invoiceIdParamsSchema,
  invoiceReceiptParamsSchema,
  payInvoiceSchema,
  reviewInvoiceReceiptSchema,
  uploadInvoiceReceiptSchema,
  type AdminInvoicesQuery,
  type CreateInvoiceInput,
  type PayInvoiceInput,
} from "./invoices.schemas";
import * as invoices from "./invoices.service";

function optionalAuthenticate(req: Request, res: Response, next: NextFunction): void {
  const hasAuthHeader = Boolean(req.headers.authorization || req.headers["x-api-key"]);
  const hasCookie = Boolean(req.headers.cookie);
  if (!hasAuthHeader && !hasCookie) {
    next();
    return;
  }
  void authenticate(req, res, (err) => {
    if (err instanceof AppError && err.statusCode === 401) {
      next();
      return;
    }
    next(err);
  });
}

function invoiceAuthFromReq(req: Request, bodyToken?: string) {
  const queryToken = typeof req.query.t === "string" ? req.query.t.trim() : undefined;
  return {
    token: bodyToken || queryToken || undefined,
    userId: req.user?.id,
    isAdmin: req.user?.role === "ADMIN",
  };
}

export const currencyPaymentRouter = Router();

currencyPaymentRouter.get("/currency-payment/rates", async (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(await publicFxRates());
});

export const invoicesRouter = Router();

invoicesRouter.get("/my", authenticate, async (req, res) => {
  res.json({ invoices: await invoices.listUserInvoices(req.user!.id) });
});

invoicesRouter.get(
  "/:code",
  optionalAuthenticate,
  validate({ params: invoiceCodeParamsSchema }),
  async (req, res) => {
    res.json(
      await invoices.getCustomerInvoice(
        String(req.params.code),
        invoiceAuthFromReq(req),
      ),
    );
  },
);

invoicesRouter.post(
  "/:code/pay",
  optionalAuthenticate,
  validate({ params: invoiceCodeParamsSchema, body: payInvoiceSchema }),
  async (req, res) => {
    const body = req.body as PayInvoiceInput;
    res.json(
      await invoices.startInvoicePayment(
        String(req.params.code),
        invoiceAuthFromReq(req, body.token),
        body,
      ),
    );
  },
);

invoicesRouter.post(
  "/:code/receipt",
  optionalAuthenticate,
  validate({ params: invoiceCodeParamsSchema }),
  uploadReceiptImage,
  validate({ body: uploadInvoiceReceiptSchema }),
  async (req, res) => {
    const reference = typeof req.body?.reference === "string" ? req.body.reference : undefined;
    const token = typeof req.body?.token === "string" ? req.body.token : undefined;
    const result = await invoices.uploadInvoiceReceipt(
      String(req.params.code),
      invoiceAuthFromReq(req, token),
      req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype } : undefined,
      reference,
    );
    res.status(201).json(result);
  },
);

export const invoicesAdminRouter = Router();

invoicesAdminRouter.get(
  "/",
  validate({ query: adminInvoicesQuerySchema }),
  async (_req, res) => {
    res.json(await invoices.listAdminInvoices(res.locals.query as AdminInvoicesQuery));
  },
);

invoicesAdminRouter.post(
  "/",
  validate({ body: createInvoiceSchema }),
  async (req, res) => {
    const invoice = await invoices.createCustomInvoice(
      req.body as CreateInvoiceInput,
      auditActorFromReq(req),
    );
    res.status(201).json({ invoice });
  },
);

invoicesAdminRouter.get(
  "/:id",
  validate({ params: invoiceIdParamsSchema }),
  async (req, res) => {
    res.json({ invoice: await invoices.getAdminInvoice(String(req.params.id)) });
  },
);

invoicesAdminRouter.post(
  "/:id/complete",
  validate({ params: invoiceIdParamsSchema, body: completeInvoiceSchema }),
  async (req, res) => {
    const note =
      typeof req.body?.fulfillmentNote === "string" ? req.body.fulfillmentNote : null;
    res.json({
      invoice: await invoices.completeCustomInvoice(
        String(req.params.id),
        note,
        auditActorFromReq(req),
      ),
    });
  },
);

invoicesAdminRouter.post(
  "/:id/cancel",
  validate({ params: invoiceIdParamsSchema }),
  async (req, res) => {
    res.json({
      invoice: await invoices.cancelCustomInvoice(
        String(req.params.id),
        auditActorFromReq(req),
      ),
    });
  },
);

invoicesAdminRouter.get(
  "/:id/receipts/:receiptId/image",
  validate({ params: invoiceReceiptParamsSchema }),
  async (req, res) => {
    const { data, mimeType } = await invoices.getInvoiceReceiptImage(
      String(req.params.id),
      String(req.params.receiptId),
    );
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    if (mimeType === "application/pdf") {
      res.setHeader("Content-Disposition", 'attachment; filename="invoice-receipt.pdf"');
      res.setHeader("Content-Security-Policy", "sandbox");
    }
    res.send(data);
  },
);

invoicesAdminRouter.post(
  "/:id/receipts/:receiptId/approve",
  validate({ params: invoiceReceiptParamsSchema, body: reviewInvoiceReceiptSchema }),
  async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note : null;
    res.json({
      invoice: await invoices.approveInvoiceReceipt(
        String(req.params.id),
        String(req.params.receiptId),
        note,
        auditActorFromReq(req),
      ),
    });
  },
);

invoicesAdminRouter.post(
  "/:id/receipts/:receiptId/reject",
  validate({ params: invoiceReceiptParamsSchema, body: reviewInvoiceReceiptSchema }),
  async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note : null;
    res.json({
      invoice: await invoices.rejectInvoiceReceipt(
        String(req.params.id),
        String(req.params.receiptId),
        note,
        auditActorFromReq(req),
      ),
    });
  },
);
