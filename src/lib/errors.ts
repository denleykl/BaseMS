import type { JsonValue } from "./json";

/**
 * Every expected failure is an AppError. The HTTP layer turns it into
 * `{ error: { code, message, details, requestId } }`; anything else becomes a 500
 * whose message is never shown to the caller.
 */
const APP_ERROR = Symbol.for("web-saas-base.AppError");

export class AppError extends Error {
  readonly [APP_ERROR] = true;
  readonly code: string;
  readonly status: number;
  readonly details: JsonValue;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: JsonValue = null,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

/**
 * Use this instead of `instanceof`. Next.js bundles pages and route handlers separately,
 * so a process can hold two copies of this class, and `instanceof` fails between them.
 */
export function isAppError(error: unknown): error is AppError {
  return typeof error === "object" && error !== null && APP_ERROR in error;
}

export class ValidationError extends AppError {
  constructor(message: string, details: JsonValue = null) {
    super(400, "VALIDATION_FAILED", message, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Sign in to continue.", code = "UNAUTHENTICATED") {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Your role does not allow this action.", code = "FORBIDDEN", details: JsonValue = null) {
    super(403, code, message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(what = "Resource") {
    super(404, "NOT_FOUND", `${what} not found.`);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string, details: JsonValue = null) {
    super(409, code, message, details);
  }
}

export class LastOwnerError extends ConflictError {
  constructor() {
    super(
      "LAST_OWNER",
      "A workspace must keep at least one owner. Transfer ownership or promote another owner first.",
    );
  }
}

/** 402: the plan's numeric limit is used up. Upgrading fixes it. */
export class QuotaExceededError extends AppError {
  constructor(quota: string, limit: number, used: number, planTier: string, message: string) {
    super(402, "QUOTA_EXCEEDED", message, { quota, limit, used, planTier });
  }
}

/** 403: the feature is off for this workspace. */
export class FeatureDisabledError extends AppError {
  constructor(feature: string, planTier: string, message: string) {
    super(403, "FEATURE_DISABLED", message, { feature, planTier });
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds: number) {
    super(429, "RATE_LIMITED", "Too many requests. Try again shortly.", { retryAfterSeconds }, {
      "Retry-After": String(retryAfterSeconds),
    });
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
