const REDACTED = "[REDACTED]";

const SENSITIVE_KEY =
  /^(?:.*(?:password|passwd|secret|authorization|cookie|api[-_]?key|private[-_]?key|credential).*|.*token(?:hash)?|keyhash|sealed|plaintext|signature|x-webhook-signature)$/i;

/** Keys that look sensitive but hold nothing secret. */
const SAFE_KEYS = new Set(["actorApiKeyId", "apiKeyId", "maxApiKeys", "taxIdLabel"]);

const STRING_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bsk_(live|test)_[A-Za-z0-9_-]+/g, `sk_$1_${REDACTED}`],
  [/\bwhsec_[A-Za-z0-9_-]+/g, `whsec_${REDACTED}`],
  [/(\/(?:invite|reset-password)\/)[^\s"'?#/]+/g, `$1${REDACTED}`],
  [/([?&](?:token|code|secret|key)=)[^\s"'&#]+/gi, `$1${REDACTED}`],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, `$1${REDACTED}@`],
];

export function redactString(value: string): string {
  return STRING_PATTERNS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

export function isSensitiveKey(key: string): boolean {
  return !SAFE_KEYS.has(key) && SENSITIVE_KEY.test(key);
}

/** Deep copy with secrets removed. Used by both the logger and the audit writer. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 8) return "[TRUNCATED]";
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    const code = "code" in value ? (value as { code: unknown }).code : undefined;
    return {
      type: value.name,
      message: redactString(value.message),
      ...(typeof code === "string" ? { code } : {}),
      stack: value.stack ? redactString(value.stack) : undefined,
      ...(value.cause === undefined ? {} : { cause: redact(value.cause, depth + 1) }),
    };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value instanceof Headers) return redact(Object.fromEntries(value.entries()), depth + 1);
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSensitiveKey(key) && item !== null && item !== undefined && typeof item !== "boolean"
        ? REDACTED
        : redact(item, depth + 1),
    ]),
  );
}
