/**
 * Zero-dependency typed client for /api/v1. Server-side only: an API key in a browser or
 * mobile binary is a leaked key (docs/ANDROID_CLIENT.md). Copy src/client/ into another
 * repo as is, or publish it.
 */
export * from "./webhook-signature";

export type RecordStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface StarterRecord {
  id: string;
  code: string;
  title: string;
  status: RecordStatus;
  summary: string | null;
  /** Whole Kenyan shillings. */
  amountKes: number | null;
  tags: string[];
  metadata: Json;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRecordInput {
  code: string;
  title: string;
  status?: "DRAFT" | "ACTIVE";
  summary?: string | null;
  amountKes?: number | null;
  tags?: string[];
  metadata?: { [key: string]: Json };
}
export type UpdateRecordInput = Partial<Omit<CreateRecordInput, "status">> & { status?: RecordStatus };

export interface Page<T> {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}
export interface ListRecordsQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: RecordStatus;
  tag?: string;
  archived?: "exclude" | "only" | "include";
}
export interface AuditLogEntry {
  id: string;
  action: string;
  actor: { userId: string | null; apiKeyId: string | null; label: string };
  targetType: string;
  targetId: string | null;
  before: Json;
  after: Json;
  requestId: string | null;
  createdAt: string;
}
export interface ListAuditLogsQuery {
  page?: number;
  pageSize?: number;
  action?: string;
  targetType?: string;
  from?: string;
  to?: string;
}
export interface Me {
  organization: { id: string; name: string; slug: string };
  apiKey: { id: string; name: string; scopes: string[] };
}

export interface ErrorEnvelope {
  error: { code: string; message: string; details: Json; requestId: string };
}

/** status 0 means the request never got an answer (network failure or timeout). */
export class SaasBaseApiError extends Error {
  override readonly name = "SaasBaseApiError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Json = null,
    readonly requestId: string | null = null,
    readonly retryAfterSeconds: number | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface SaasBaseClientOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const { error } = value;
  return typeof error === "object" && error !== null && "code" in error && "message" in error;
}

export class SaasBaseClient {
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;

  constructor(options: SaasBaseClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#apiKey = options.apiKey;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  me(): Promise<Me> {
    return this.#request("GET", "/me");
  }

  readonly records = {
    list: (query: ListRecordsQuery = {}): Promise<Page<StarterRecord>> =>
      this.#request("GET", `/records${toQuery({ ...query })}`),
    get: (id: string): Promise<StarterRecord> => this.#request("GET", `/records/${encodeURIComponent(id)}`),
    /**
     * Generate the key once per logical operation and reuse it on every retry. `replayed`
     * is true when the server returned the stored result of an earlier attempt.
     */
    create: async (
      input: CreateRecordInput,
      options: { idempotencyKey?: string } = {},
    ): Promise<{ record: StarterRecord; replayed: boolean }> => {
      const response = await this.#send("POST", "/records", input, options.idempotencyKey);
      return {
        record: (await response.json()) as StarterRecord,
        replayed: response.headers.get("Idempotency-Replayed") === "true",
      };
    },
    update: (id: string, input: UpdateRecordInput): Promise<StarterRecord> =>
      this.#request("PATCH", `/records/${encodeURIComponent(id)}`, input),
    /** Soft delete: resolves to the archived record. */
    archive: (id: string): Promise<StarterRecord> => this.#request("DELETE", `/records/${encodeURIComponent(id)}`),
  };

  readonly auditLogs = {
    list: (query: ListAuditLogsQuery = {}): Promise<Page<AuditLogEntry>> =>
      this.#request("GET", `/audit-logs${toQuery({ ...query })}`),
  };

  async #request<T>(method: string, path: string, body?: object): Promise<T> {
    return (await (await this.#send(method, path, body)).json()) as T;
  }

  async #send(method: string, path: string, body?: object, idempotencyKey?: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/api/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      throw new SaasBaseApiError(0, "NETWORK_ERROR", "The request did not complete", null, null, null, { cause });
    }
    if (response.ok) return response;
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null; // A proxy or load balancer answered with something other than our JSON.
    }
    const envelope = isErrorEnvelope(parsed) ? parsed.error : null;
    const retryAfter = Number(response.headers.get("Retry-After"));
    throw new SaasBaseApiError(
      response.status,
      envelope?.code ?? "HTTP_ERROR",
      envelope?.message ?? `Request failed with status ${response.status}`,
      envelope?.details ?? null,
      envelope?.requestId ?? response.headers.get("x-request-id"),
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    );
  }
}

function toQuery(query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}
