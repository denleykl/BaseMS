import type { PlanTier } from "./types";

export const FEATURES = ["csvImportExport", "outboundWebhooks", "apiAccess", "customBranding"] as const;
export type Feature = (typeof FEATURES)[number];
export const QUOTAS = ["maxMembers", "maxActiveRecords", "maxApiKeys", "maxWebhookEndpoints"] as const;
export type Quota = (typeof QUOTAS)[number];

export interface Plan {
  tier: PlanTier;
  label: string;
  /** Minor units per 30-day period. null = priced by agreement. */
  priceMinor: number | null;
  /** null = unlimited */
  quotas: Record<Quota, number | null>;
  auditRetentionDays: number | null;
  features: Record<Feature, boolean>;
}

export const PLAN_CURRENCY = "KES";
export const BILLING_PERIOD_DAYS = 30;

export const PLANS: Readonly<Record<PlanTier, Plan>> = {
  FREE: {
    tier: "FREE",
    label: "Free",
    priceMinor: 0,
    quotas: { maxMembers: 3, maxActiveRecords: 50, maxApiKeys: 0, maxWebhookEndpoints: 0 },
    auditRetentionDays: 7,
    features: { csvImportExport: false, outboundWebhooks: false, apiAccess: false, customBranding: false },
  },
  STARTER: {
    tier: "STARTER",
    label: "Starter",
    priceMinor: 250_000,
    quotas: { maxMembers: 10, maxActiveRecords: 1_000, maxApiKeys: 3, maxWebhookEndpoints: 1 },
    auditRetentionDays: 30,
    features: { csvImportExport: true, outboundWebhooks: true, apiAccess: true, customBranding: false },
  },
  PRO: {
    tier: "PRO",
    label: "Pro",
    priceMinor: 950_000,
    quotas: { maxMembers: 50, maxActiveRecords: 25_000, maxApiKeys: 20, maxWebhookEndpoints: 10 },
    auditRetentionDays: 365,
    features: { csvImportExport: true, outboundWebhooks: true, apiAccess: true, customBranding: true },
  },
  ENTERPRISE: {
    tier: "ENTERPRISE",
    label: "Enterprise",
    priceMinor: null,
    quotas: { maxMembers: null, maxActiveRecords: null, maxApiKeys: null, maxWebhookEndpoints: null },
    auditRetentionDays: null,
    features: { csvImportExport: true, outboundWebhooks: true, apiAccess: true, customBranding: true },
  },
};

export const FEATURE_LABELS: Readonly<Record<Feature, string>> = {
  csvImportExport: "CSV import and export",
  outboundWebhooks: "Outbound webhooks",
  apiAccess: "API access",
  customBranding: "Custom branding",
};

export const QUOTA_LABELS: Readonly<Record<Quota, string>> = {
  maxMembers: "Team members",
  maxActiveRecords: "Active records",
  maxApiKeys: "API keys",
  maxWebhookEndpoints: "Webhook endpoints",
};
