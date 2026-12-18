/**
 * Webhook signing shared by this app, its SDK, and the companion mpesa-daraja-kit service.
 *
 *   X-Webhook-Event-Id:  <unique id>
 *   X-Webhook-Timestamp: <unix seconds>
 *   X-Webhook-Signature: t=<unix seconds>,v1=<hex hmac-sha256 of `${timestamp}.${rawBody}`>
 *
 * Always verify the raw body bytes, before JSON parsing.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_EVENT_ID_HEADER = "X-Webhook-Event-Id";
export const WEBHOOK_TIMESTAMP_HEADER = "X-Webhook-Timestamp";
export const WEBHOOK_SIGNATURE_HEADER = "X-Webhook-Signature";
export const DEFAULT_REPLAY_WINDOW_SECONDS = 300;

export type SignedWebhookHeaders = {
  "X-Webhook-Event-Id": string;
  "X-Webhook-Timestamp": string;
  "X-Webhook-Signature": string;
};

export type WebhookVerificationFailure =
  | "missing_headers"
  | "malformed_signature"
  | "timestamp_mismatch"
  | "timestamp_outside_window"
  | "signature_mismatch";

export type WebhookVerification =
  | { valid: true; eventId: string; timestamp: number }
  | { valid: false; reason: WebhookVerificationFailure };

export interface VerifyWebhookInput {
  rawBody: string;
  headers: Headers | Record<string, string | string[] | undefined>;
  secret: string;
  /** Maximum clock difference in either direction. Default 300. */
  toleranceSeconds?: number;
  /** Unix seconds; override in tests. */
  now?: number;
}

function hmacHex(secret: string, timestamp: number | string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest("hex");
}

export function signWebhook(input: {
  rawBody: string;
  secret: string;
  eventId: string;
  timestamp?: number;
}): SignedWebhookHeaders {
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  return {
    "X-Webhook-Event-Id": input.eventId,
    "X-Webhook-Timestamp": String(timestamp),
    "X-Webhook-Signature": `t=${timestamp},v1=${hmacHex(input.secret, timestamp, input.rawBody)}`,
  };
}

function readHeader(headers: VerifyWebhookInput["headers"], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  const value = match === undefined ? undefined : headers[match];
  return Array.isArray(value) ? value[0] : value;
}

export function verifyWebhookSignature(input: VerifyWebhookInput): WebhookVerification {
  const eventId = readHeader(input.headers, WEBHOOK_EVENT_ID_HEADER);
  const timestampHeader = readHeader(input.headers, WEBHOOK_TIMESTAMP_HEADER);
  const signature = readHeader(input.headers, WEBHOOK_SIGNATURE_HEADER);
  if (!eventId || !timestampHeader || !signature) return { valid: false, reason: "missing_headers" };

  const parts = signature.split(",").map((part) => part.trim());
  const signedAt = parts.find((part) => part.startsWith("t="))?.slice(2);
  // Several v1 values are allowed so a sender can rotate secrets without downtime.
  const candidates = parts
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3))
    .filter((hex) => /^[0-9a-f]{64}$/i.test(hex));
  if (!signedAt || !/^\d{1,12}$/.test(signedAt) || candidates.length === 0)
    return { valid: false, reason: "malformed_signature" };
  if (signedAt !== timestampHeader.trim()) return { valid: false, reason: "timestamp_mismatch" };

  const timestamp = Number(signedAt);
  const now = input.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > (input.toleranceSeconds ?? DEFAULT_REPLAY_WINDOW_SECONDS))
    return { valid: false, reason: "timestamp_outside_window" };

  const expected = Buffer.from(hmacHex(input.secret, signedAt, input.rawBody), "hex");
  const matched = candidates.filter((hex) => timingSafeEqual(Buffer.from(hex, "hex"), expected));
  return matched.length > 0
    ? { valid: true, eventId, timestamp }
    : { valid: false, reason: "signature_mismatch" };
}
