import { Router } from "express";
import { auditActorFromReq } from "../../lib/audit";
import { authenticate, requireRole } from "../../middleware/auth";
import { uploadReceiptImage } from "../../middleware/upload";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import {
  adminUpdateResellerUserSchema,
  createTopupSchema,
  resellerUserParamsSchema,
  reviewTopupSchema,
  topupIdParamsSchema,
  updateResellerConfigSchema,
  uploadTopupReceiptSchema,
  type AdminUpdateResellerUserInput,
  type CreateTopupInput,
  type UpdateResellerConfigInput,
} from "./reseller.schemas";
import * as reseller from "./reseller.service";

export const resellerPublicRouter = Router();

resellerPublicRouter.get("/reseller/program", async (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(await reseller.getPublicProgram());
});

export const resellerRouter = Router();

resellerRouter.use(authenticate, requireRole("USER"), (req, _res, next) => {
  if (req.authMethod === "api-key") {
    next(new AppError(403, "FORBIDDEN", "Customer session required"));
    return;
  }
  next();
});

resellerRouter.get("/me", async (req, res) => {
  res.json(await reseller.getMyResellerSummary(req.user!.id));
});

resellerRouter.post(
  "/topup",
  validate({ body: createTopupSchema }),
  async (req, res) => {
    res.status(201).json(await reseller.startWalletTopup(req.user!.id, req.body as CreateTopupInput));
  },
);

resellerRouter.post(
  "/topup/:id/receipt",
  validate({ params: topupIdParamsSchema }),
  uploadReceiptImage,
  validate({ body: uploadTopupReceiptSchema }),
  async (req, res) => {
    const reference = typeof req.body?.reference === "string" ? req.body.reference : undefined;
    const result = await reseller.uploadTopupReceipt(
      req.user!.id,
      String(req.params.id),
      req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype } : undefined,
      reference,
    );
    res.status(201).json(result);
  },
);

export const resellerAdminRouter = Router();

resellerAdminRouter.get("/", async (_req, res) => {
  res.json(await reseller.listAdminResellers());
});

resellerAdminRouter.patch(
  "/config",
  validate({ body: updateResellerConfigSchema }),
  async (req, res) => {
    res.json({
      config: await reseller.updateResellerConfig(
        req.body as UpdateResellerConfigInput,
        auditActorFromReq(req),
      ),
    });
  },
);

resellerAdminRouter.patch(
  "/users/:userId",
  validate({ params: resellerUserParamsSchema, body: adminUpdateResellerUserSchema }),
  async (req, res) => {
    res.json({
      user: await reseller.adminUpdateResellerUser(
        String(req.params.userId),
        req.body as AdminUpdateResellerUserInput,
        auditActorFromReq(req),
      ),
    });
  },
);

resellerAdminRouter.get(
  "/topups/:id/receipt",
  validate({ params: topupIdParamsSchema }),
  async (req, res) => {
    const { data, mimeType } = await reseller.getTopupReceiptImage(String(req.params.id));
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    if (mimeType === "application/pdf") {
      res.setHeader("Content-Disposition", 'attachment; filename="topup-receipt.pdf"');
      res.setHeader("Content-Security-Policy", "sandbox");
    }
    res.send(data);
  },
);

resellerAdminRouter.post(
  "/topups/:id/approve",
  validate({ params: topupIdParamsSchema, body: reviewTopupSchema }),
  async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note : null;
    res.json({
      topup: await reseller.approveTopupReceipt(
        String(req.params.id),
        note,
        auditActorFromReq(req),
      ),
    });
  },
);

resellerAdminRouter.post(
  "/topups/:id/reject",
  validate({ params: topupIdParamsSchema, body: reviewTopupSchema }),
  async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note : null;
    res.json({
      topup: await reseller.rejectTopupReceipt(
        String(req.params.id),
        note,
        auditActorFromReq(req),
      ),
    });
  },
);
