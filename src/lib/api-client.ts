/** Browser-side fetch for our own cookie-authenticated routes. */
export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly fields: Readonly<Record<string, string>>,
    readonly payload: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null; // Not our JSON: a proxy error page, for example. Callers fall back to the status.
  }
}

function fieldErrors(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  return Object.fromEntries(
    (details as Array<{ path?: unknown; message?: unknown }>).flatMap(({ path, message }) =>
      typeof path === "string" && typeof message === "string" ? [[path.split(".")[0] ?? path, message]] : [],
    ),
  );
}

export async function apiFetch<T = unknown>(
  path: string,
  options: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      credentials: "same-origin",
      ...(options.body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiClientError("No connection. Check your network and try again.", "NETWORK_ERROR", 0, {}, null);
  }
  const payload = parse(await response.text());
  if (response.ok) return payload as T;
  const error = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
  throw new ApiClientError(
    error?.message ?? `That did not work (${response.status}). Try again.`,
    error?.code ?? "HTTP_ERROR",
    response.status,
    fieldErrors(error?.details),
    payload,
  );
}
