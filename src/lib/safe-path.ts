/** Accepts only same-site paths, so `?next=` cannot become an open redirect. */
export function safeNextPath(value: string | null | undefined, fallback = "/app"): string {
  if (!value || !value.startsWith("/") || /^\/[/\\]/.test(value) || /[\u0000-\u001f\\]/.test(value)) return fallback;
  const url = new URL(value, "http://internal.invalid");
  return url.origin === "http://internal.invalid" ? `${url.pathname}${url.search}${url.hash}` : fallback;
}
