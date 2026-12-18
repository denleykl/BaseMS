import { z } from "zod";
import { isUniqueConstraintError, type StoreRepositories } from "@/db/store.interface";
import { sha256Hex } from "@/lib/crypto";
import { ConflictError } from "@/lib/errors";
import { canonicalJson, toJsonValue, type JsonValue } from "@/lib/json";
import type { App } from "../container";
import { parseWith } from "./request";

const keySchema = z
  .string()
  .regex(/^[\x21-\x7e]{8,128}$/, "Idempotency-Key must be 8 to 128 printable characters without spaces.");

export interface IdempotentResult {
  status: number;
  body: JsonValue;
  replayed: boolean;
}

/**
 * The key row is inserted first, in the same transaction as the work. A concurrent
 * duplicate waits on the unique index, then replays the committed response; if the first
 * attempt fails, its key rolls back with it and the retry runs normally. Only successful
 * responses are remembered.
 */
export async function withIdempotency(
  app: App,
  input: { key: string | null; scope: string; payload: unknown },
  work: (tx: StoreRepositories) => Promise<{ status: number; body: unknown }>,
): Promise<IdempotentResult> {
  const run = async (tx: StoreRepositories) => {
    const result = await work(tx);
    return { status: result.status, body: toJsonValue(result.body) };
  };
  if (input.key === null) return { ...(await app.store.transaction(run)), replayed: false };

  const key = parseWith(keySchema, input.key);
  const scopeKey = sha256Hex(`${input.scope}\n${key}`);
  const requestHash = sha256Hex(canonicalJson(toJsonValue(input.payload)));
  const replay = async (): Promise<IdempotentResult | null> => {
    const seen = await app.store.idempotency.findByScopeKey(scopeKey);
    if (!seen || seen.expiresAt <= app.now()) return null;
    if (seen.requestHash !== requestHash)
      throw new ConflictError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used with a different payload.");
    return { status: seen.statusCode, body: seen.responseJson, replayed: true };
  };

  const earlier = await replay();
  if (earlier) return earlier;
  try {
    const result = await app.store.transaction(async (tx) => {
      await tx.idempotency.deleteExpired(app.now(), scopeKey);
      await tx.idempotency.insert({
        scopeKey,
        requestHash,
        statusCode: 0,
        responseJson: null,
        expiresAt: new Date(app.now().getTime() + app.env.IDEMPOTENCY_TTL_HOURS * 3_600_000),
      });
      const done = await run(tx);
      await tx.idempotency.complete(scopeKey, done.status, done.body);
      return done;
    });
    return { ...result, replayed: false };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const winner = await replay();
      if (winner) return winner;
    }
    throw error;
  }
}
