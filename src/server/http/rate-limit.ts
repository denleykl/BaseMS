/**
 * Sliding-window limiter behind an async interface. The memory driver is per process;
 * for several instances implement `RateLimiter` over Redis (INCR + PEXPIRE on the same
 * two window keys) and pass it to createApp.
 */
export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  auth: { limit: 30, windowMs: 60_000 },
  authEmail: { limit: 20, windowMs: 15 * 60_000 },
  invites: { limit: 30, windowMs: 60 * 60_000 },
  mutations: { limit: 120, windowMs: 60_000 },
  reads: { limit: 600, windowMs: 60_000 },
  apiKey: { limit: 300, windowMs: 60_000 },
  apiKeyFailure: { limit: 30, windowMs: 60_000 },
  inboundWebhook: { limit: 300, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;
export type RateLimitBucket = keyof typeof RATE_LIMITS;

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(bucket: RateLimitBucket, key: string): Promise<RateLimitDecision>;
}

interface WindowState {
  window: number;
  current: number;
  previous: number;
}

export function createMemoryRateLimiter(options: {
  enabled: boolean;
  now?: () => number;
  rules?: Partial<Record<RateLimitBucket, RateLimitRule>>;
}): RateLimiter {
  const states = new Map<string, WindowState>();
  const now = options.now ?? Date.now;
  let calls = 0;

  return {
    consume: async (bucket, key) => {
      const rule = options.rules?.[bucket] ?? RATE_LIMITS[bucket];
      if (!options.enabled) return { allowed: true, limit: rule.limit, remaining: rule.limit, retryAfterSeconds: 0 };
      const at = now();
      calls += 1;
      if (calls % 1_000 === 0)
        for (const [id, state] of states) {
          const windowMs = RATE_LIMITS[id.slice(0, id.indexOf(":")) as RateLimitBucket].windowMs;
          if (state.window < Math.floor(at / windowMs) - 1) states.delete(id);
        }

      const id = `${bucket}:${key}`;
      const window = Math.floor(at / rule.windowMs);
      const state = states.get(id) ?? { window, current: 0, previous: 0 };
      if (state.window !== window) {
        state.previous = state.window === window - 1 ? state.current : 0;
        state.current = 0;
        state.window = window;
      }
      const elapsed = (at % rule.windowMs) / rule.windowMs;
      const used = state.previous * (1 - elapsed) + state.current;
      const allowed = used + 1 <= rule.limit;
      if (allowed) state.current += 1;
      states.set(id, state);
      return {
        allowed,
        limit: rule.limit,
        remaining: Math.max(0, Math.floor(rule.limit - used - (allowed ? 1 : 0))),
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((rule.windowMs - (at % rule.windowMs)) / 1000)),
      };
    },
  };
}
