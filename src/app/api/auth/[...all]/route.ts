import { z } from "zod";
import { AppError, errorMessage, NotFoundError } from "@/lib/errors";
import { isJsonObject } from "@/lib/json";
import { AUTH_ROUTES, authPath } from "@/server/auth/provider";
import { enforceLimit, publicRoute, type BaseArgs } from "@/server/http/handler";
import { assertSameOrigin, readRawBody } from "@/server/http/request";

const errorBody = z.object({ code: z.string().optional(), message: z.string().optional() });
const withEmail = z.object({ email: z.string().trim().toLowerCase().max(254) });

/** Better Auth answers { code, message }; the rest of the app promises one envelope. */
async function unwrapError(response: Response): Promise<Response> {
  if (response.status < 400 || !(response.headers.get("content-type") ?? "").includes("json")) return response;
  const parsed = errorBody.safeParse(await response.json().catch((error: unknown) => ({ message: errorMessage(error) })));
  throw new AppError(
    response.status,
    parsed.data?.code ?? "AUTH_FAILED",
    parsed.data?.message ?? "That did not work. Try again.",
  );
}

/** Better Auth also returns the session token in the body. The HttpOnly cookie is the only place it belongs. */
async function withoutTokens(response: Response): Promise<Response> {
  if (!(response.headers.get("content-type") ?? "").includes("json")) return response;
  const body = (await response.json()) as unknown;
  if (isJsonObject(body)) {
    delete body.token;
    if (isJsonObject(body.session)) delete body.session.token;
  }
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status: response.status, headers });
}

async function serve({ app, request, meta }: BaseArgs): Promise<Response> {
  const path = authPath(request);
  const method = request.method === "POST" ? "POST" : "GET";
  if (!(AUTH_ROUTES[method] as readonly string[]).includes(path)) throw new NotFoundError("Auth route");
  if (path !== "/get-session") await enforceLimit(app, "auth", meta.ipAddress ?? "unknown");

  let forwarded: Request = request;
  if (method === "POST") {
    assertSameOrigin(request, app.env);
    const body = await readRawBody(request, 16 * 1024);
    if (body) {
      let json: unknown = null;
      try {
        json = JSON.parse(body);
      } catch {
        throw new AppError(400, "VALIDATION_FAILED", "The body is not valid JSON.");
      }
      const target = withEmail.safeParse(json);
      if (target.success) await enforceLimit(app, "authEmail", target.data.email);
    }
    forwarded = new Request(request.url, { method, headers: request.headers, body: body || "{}" });
  }

  // Read before the change, so we know which session to keep.
  const current = path === "/change-password" ? await app.auth.getSession(request.headers) : null;
  const response = await withoutTokens(await unwrapError(await app.auth.handle(forwarded)));
  if (current) await app.store.sessions.deleteOthersForUser(current.user.id, current.session.id);
  return response;
}

export const GET = publicRoute(serve);
export const POST = publicRoute(serve);
