import { Router } from "express";
import rateLimit from "express-rate-limit";
import type { z } from "zod";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { uploadTicketImage } from "../../middleware/upload";
import {
  createTicketSchema,
  guestTicketSchema,
  ticketAttachmentParamsSchema,
  ticketMessageSchema,
  ticketParamsSchema,
} from "./tickets.schemas";
import {
  addMyMessage,
  createTicket,
  getMyAttachment,
  getMyTicket,
  listMyTickets,
} from "./tickets.controller";
import { createGuestCaptcha } from "./guest-captcha";
import { createGuestTicket } from "./tickets.service";

export function createGuestTicketsRouter(makeAnswer?: () => string) {
  const router = Router();
  const captcha = createGuestCaptcha(makeAnswer);
  const limit = (max: number) =>
    rateLimit({
      windowMs: 15 * 60_000,
      limit: max,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: { code: "RATE_LIMITED", message: "Try again later." } },
    });
  router.get("/guest/captcha", limit(20), async (req, res) => {
    res.json(await captcha.issue(req.ip ?? ""));
  });
  router.post("/guest", limit(8), validate({ body: guestTicketSchema }), async (req, res) => {
    const input: z.infer<typeof guestTicketSchema> = req.body;
    captcha.consume(input.challengeId, input.answer, req.ip ?? "");
    const { created, ticket } = await createGuestTicket(input);
    res.status(created ? 201 : 200).json(ticket);
  });
  return router;
}

export const ticketsRouter = Router();
const ticketWrites = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 12,
  keyGenerator: (req) => req.user!.id,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: { code: "RATE_LIMITED", message: "Too many support requests. Try again later." },
  },
});

ticketsRouter.use(authenticate);
ticketsRouter.post(
  "/",
  ticketWrites,
  uploadTicketImage,
  validate({ body: createTicketSchema }),
  createTicket,
);
ticketsRouter.get("/", listMyTickets);
ticketsRouter.get("/:id", validate({ params: ticketParamsSchema }), getMyTicket);
ticketsRouter.get(
  "/:id/messages/:messageId/attachment",
  validate({ params: ticketAttachmentParamsSchema }),
  getMyAttachment,
);
ticketsRouter.post(
  "/:id/messages",
  ticketWrites,
  uploadTicketImage,
  validate({ params: ticketParamsSchema, body: ticketMessageSchema }),
  addMyMessage,
);
