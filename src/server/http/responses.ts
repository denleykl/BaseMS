import { isTransactionConflictError } from "@/db/store.interface";
import { AppError, isAppError } from "@/lib/errors";
import type { Logger } from "@/lib/logger";
import { REQUEST_ID_HEADER } from "./request";

export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, {
    status: init.status ?? 200,
    headers: { "Cache-Control": "no-store", ...init.headers },
  });
}

export const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export function csvDownload(body: string, filename: string): Response {
  return new Response(`\uFEFF${body}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Every error leaves the server in the same envelope. Unexpected errors never leak their message. */
export function errorResponse(error: unknown, requestId: string, logger: Logger): Response {
  let known: AppError;
  if (isAppError(error)) known = error;
  else if (isTransactionConflictError(error))
    known = new AppError(409, "TRANSACTION_CONFLICT", "Someone else changed this at the same time. Try again.");
  else {
    logger.error({ err: error, requestId }, "unhandled error");
    known = new AppError(500, "INTERNAL_ERROR", "Something went wrong on our side. Try again.");
  }
  return json(
    { error: { code: known.code, message: known.message, details: known.details, requestId } },
    { status: known.status, headers: { ...known.headers, [REQUEST_ID_HEADER]: requestId } },
  );
}
