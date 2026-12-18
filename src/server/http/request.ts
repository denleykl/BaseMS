import { z } from "zod";
import type { AppEnv } from "@/config/env";
import { randomToken } from "@/lib/crypto";
import { AppError, ForbiddenError, ValidationError } from "@/lib/errors";
import type { RequestMeta } from "../tenancy/context";

export const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function requestId(headers: Headers): string {
  const incoming = headers.get(REQUEST_ID_HEADER);
  return incoming && REQUEST_ID.test(incoming) ? incoming : `req_${randomToken(12)}`;
}

/**
 * Takes the address our own proxy appended, counting from the right. Anything further
 * left was supplied by the client and cannot be trusted.
 */
export function clientIp(headers: Headers, trustedProxyCount: number): string | null {
  if (trustedProxyCount === 0) return null;
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  const address = chain[Math.max(0, chain.length - trustedProxyCount)];
  return address && /^[0-9a-fA-F.:]{3,45}$/.test(address) ? address : null;
}

export function requestMeta(headers: Headers, env: AppEnv): RequestMeta {
  return { requestId: requestId(headers), ipAddress: clientIp(headers, env.TRUSTED_PROXY_COUNT) };
}

/**
 * CSRF defence for cookie-authenticated writes. Browsers always send Origin on a
 * cross-site POST, so a missing Origin is only accepted when Fetch Metadata confirms the
 * request came from our own page.
 */
export function assertSameOrigin(request: Request, env: AppEnv): void {
  const origin = request.headers.get("origin");
  if (origin) {
    const allowed = new Set([env.APP_URL, ...env.TRUSTED_ORIGINS].map((url) => new URL(url).origin));
    if (allowed.has(origin)) return;
    // `next dev` picks another port when 3000 is busy; production never takes this branch.
    if (!env.isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) && new URL(origin).host === request.headers.get("host")) return;
  } else if (request.headers.get("sec-fetch-site") === "same-origin") {
    return;
  }
  throw new ForbiddenError("This request did not come from the app.", "CSRF_REJECTED");
}

async function readLimited(request: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new AppError(413, "PAYLOAD_TOO_LARGE", `The body is limited to ${Math.floor(maxBytes / 1024)} KB.`);
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  if (!request.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

export const readRawBody = (request: Request, maxBytes = 256 * 1024) => readLimited(request, maxBytes);

export function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
  throw new ValidationError(issues[0]?.message ?? "Check the request and try again.", issues);
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>, maxBytes = 128 * 1024): Promise<T> {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? ""))
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Send JSON with Content-Type: application/json.");
  const text = await readLimited(request, maxBytes);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ValidationError("The body is not valid JSON.");
  }
  return parseWith(schema, value);
}

export function readQuery<T>(request: Request, schema: z.ZodType<T>): T {
  const entries = [...new URL(request.url).searchParams].filter(([, value]) => value !== "");
  return parseWith(schema, Object.fromEntries(entries));
}
