// Auth routes: signup + login (rate-limited & validated), the authenticated /me,
// password change, and logout (this browser) / logout-all (every device).

import { Router } from "express";
import type { SendMail } from "../../lib/mailer";
import { env } from "../../config/env";
import { createGuestCaptcha } from "../tickets/guest-captcha";
import {
  authRateLimiter,
  createAuthRateLimiter,
  loginIpRateLimiter,
  loginRateLimiter,
  signupRateLimiter,
} from "../../middleware/rateLimit";
import { validate } from "../../middleware/validate";
import { authenticate, requireRole } from "../../middleware/auth";
import { AppError } from "../../utils/httpError";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  verifyRecoveryEmailRequestSchema,
  verifyRecoveryEmailSchema,
} from "./auth.schemas";
import {
  changePassword,
  confirmRecoveryEmailVerification,
  createForgotPassword,
  createRequestRecoveryEmailVerification,
  inbox,
  login,
  logout,
  logoutAll,
  me,
  resetPassword,
  revokeOtherSessions,
  revokeSession,
  sessions,
  signup,
} from "./auth.controller";
import { z } from "zod";

const sessionParams = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) });

export function createAuthRouter(options?: {
  requireSignupCaptcha?: boolean;
  signupCaptchaAnswer?: () => string;
}) {
  const router = Router();
  const requireCaptcha = options?.requireSignupCaptcha ?? env.NODE_ENV !== "test";
  const signupCaptcha = createGuestCaptcha(options?.signupCaptchaAnswer);

  router.get("/signup/captcha", createAuthRateLimiter(), async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await signupCaptcha.issue(req.ip ?? ""));
  });

  router.post(
    "/signup",
    signupRateLimiter,
    validate({ body: signupSchema }),
    (req, res, next) => {
      const { captchaId, captchaAnswer } = req.body as {
        captchaId?: string;
        captchaAnswer?: string;
      };
      if (requireCaptcha || captchaId !== undefined || captchaAnswer !== undefined) {
        if (!captchaId || !captchaAnswer) {
          next(new AppError(400, "CAPTCHA_INVALID", "Enter the verification code from the image"));
          return;
        }
        signupCaptcha.consume(captchaId, captchaAnswer, req.ip ?? "");
      }
      return signup(req, res).catch(next);
    },
  );
  router.post(
    "/login",
    loginIpRateLimiter,
    loginRateLimiter,
    validate({ body: loginSchema }),
    login,
  );
  router.get("/me", authenticate, me);
  router.get(
    "/session",
    (req, res, next) => {
      void authenticate(req, res, (err) => {
        if (err instanceof AppError && err.statusCode === 401) {
          res.setHeader("Cache-Control", "private, no-store");
          res.json({ user: null });
          return;
        }
        next(err);
      });
    },
    me,
  );
  router.get("/inbox", authenticate, inbox);
  router.post(
    "/change-password",
    authRateLimiter,
    authenticate,
    validate({ body: changePasswordSchema }),
    changePassword,
  );
  router.post("/logout", logout);
  router.post("/logout-all", authenticate, logoutAll);
  router.get("/sessions", authenticate, sessions);
  router.post("/sessions/revoke-others", authRateLimiter, authenticate, revokeOtherSessions);
  router.delete(
    "/sessions/:id",
    authRateLimiter,
    authenticate,
    validate({ params: sessionParams }),
    revokeSession,
  );
  return router;
}

export const authRouter = createAuthRouter();

export function createPasswordResetRouter(send?: SendMail) {
  const router = Router();
  router.post(
    "/forgot-password",
    createAuthRateLimiter(),
    validate({ body: forgotPasswordSchema }),
    createForgotPassword(send),
  );
  router.post(
    "/reset-password",
    createAuthRateLimiter(),
    validate({ body: resetPasswordSchema }),
    resetPassword,
  );
  router.post(
    "/recovery-email/request",
    createAuthRateLimiter(),
    authenticate,
    requireRole("USER"),
    validate({ body: verifyRecoveryEmailRequestSchema }),
    createRequestRecoveryEmailVerification(send),
  );
  router.post(
    "/recovery-email/verify",
    createAuthRateLimiter(),
    authenticate,
    requireRole("USER"),
    validate({ body: verifyRecoveryEmailSchema }),
    confirmRecoveryEmailVerification(send),
  );
  return router;
}
