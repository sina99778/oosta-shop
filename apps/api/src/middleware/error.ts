// Centralized error handling: a 404 handler for unmatched routes and a single
// error handler that renders AppError, ZodError, and Prisma errors as consistent JSON.

import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { MulterError } from "multer";
import { AppError } from "../utils/httpError";
import { env } from "../config/env";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, "NOT_FOUND", `Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "Something went wrong";
  let details: unknown;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Validation failed";
    details = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  } else if (
    err instanceof MulterError ||
    // Multer forwards busboy parse failures (malformed part headers, truncated forms)
    // with a storageErrors list; they are client mistakes, not server faults.
    (err instanceof Error && Array.isArray((err as { storageErrors?: unknown }).storageErrors))
  ) {
    statusCode = 400;
    code = "UPLOAD_ERROR";
    message =
      err instanceof MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "File is too large (max 5 MB)"
        : "File upload failed";
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      statusCode = 409;
      code = "CONFLICT";
      message = "A record with this value already exists";
    } else if (err.code === "P2025") {
      statusCode = 404;
      code = "NOT_FOUND";
      message = "Record not found";
    } else if (err.code === "P2034") {
      // Serialization failure or deadlock: retryable, and logged below for monitoring.
      statusCode = 409;
      code = "TRANSACTION_CONFLICT";
      message = "The request conflicted with another update. Please retry.";
      console.error(err);
    } else if (err.code === "P2024" || err.code === "P2028") {
      // Connection pool exhausted or interactive transaction timed out.
      statusCode = 503;
      code = "SERVICE_UNAVAILABLE";
      message = "The service is temporarily busy. Please retry shortly.";
    } else {
      statusCode = 400;
      code = "DATABASE_ERROR";
      message = "Database request error";
    }
  } else if (err instanceof Error && err.message) {
    const parserError = err as Error & { status?: number; type?: string };
    if ([400, 413, 415].includes(parserError.status ?? 0)) {
      statusCode = parserError.status!;
      code = "INVALID_REQUEST_BODY";
      message = "Request body is invalid, too large, or uses an unsupported encoding";
    } else {
      message = err.message;
    }
  }

  if (statusCode >= 500) {
    console.error(err);
    // Never leak raw internal error text to clients in production; the full
    // error is in the server logs above.
    if (env.isProduction) message = "Something went wrong";
  }

  const error: Record<string, unknown> = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  if (!env.isProduction && statusCode >= 500 && err instanceof Error) {
    error.stack = err.stack;
  }

  res.status(statusCode).json({ error });
}
