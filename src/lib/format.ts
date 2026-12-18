export function formatDate(value: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
}

export function formatDateTime(value: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(value));
}

export const formatCount = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export const sentence = (value: string) => {
  const text = value.toLowerCase().replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Reads after a name: "Amina Otieno added a record". New actions fall back to their key. */
const ACTION_PHRASES: Readonly<Record<string, string>> = {
  "org.created": "created the workspace",
  "org.archived": "archived the workspace",
  "settings.updated": "changed settings",
  "record.created": "added a record",
  "record.updated": "edited a record",
  "record.archived": "archived a record",
  "record.restored": "restored a record",
  "records.imported": "imported records",
  "records.exported": "exported records",
  "invitation.created": "invited someone",
  "invitation.resent": "resent an invitation",
  "invitation.revoked": "revoked an invitation",
  "invitation.accepted": "accepted an invitation",
  "member.role_updated": "changed a role",
  "member.removed": "removed a member",
  "member.left": "left the workspace",
  "ownership.transferred": "transferred ownership",
  "apikey.created": "created an API key",
  "apikey.revoked": "revoked an API key",
  "webhook.created": "added a webhook endpoint",
  "webhook.deleted": "deleted a webhook endpoint",
  "webhook.replayed": "replayed a webhook",
  "billing.plan_changed": "changed the plan",
  "billing.subscription_updated": "updated the subscription",
  "audit.exported": "exported the audit log",
};
export const actionPhrase = (action: string) => ACTION_PHRASES[action] ?? action.replace(/[._]/g, " ");
export const actionLabel = (action: string) => {
  const phrase = actionPhrase(action);
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
};

export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  const system = /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iOS" : /Windows/.test(userAgent) ? "Windows" : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : null;
  return system ? `${browser} on ${system}` : browser;
}
