"use client";

import type { PlanTier } from "@/domain/types";
import { apiFetch } from "@/lib/api-client";
import { formatCount } from "@/lib/format";
import { ConfirmButton } from "../client";
import { Badge, TableFrame } from "../ui";

interface PlanRow {
  tier: PlanTier;
  label: string;
  price: string;
  quotas: Record<"maxMembers" | "maxActiveRecords" | "maxApiKeys" | "maxWebhookEndpoints", number | null>;
  auditRetentionDays: number | null;
}
const limit = (value: number | null) => (value === null ? "Unlimited" : value === 0 ? "None" : formatCount(value));

export function PlanPicker({ organizationId, plans, current, canChange }: { organizationId: string; plans: PlanRow[]; current: PlanTier; canChange: boolean }) {
  return (
    <TableFrame label="Plans">
      <thead>
        <tr><th>Plan</th><th>Every 30 days</th><th>Members</th><th>Records</th><th>API keys</th><th>Webhooks</th><th>Audit history</th><th><span className="sr-only">Choose</span></th></tr>
      </thead>
      <tbody>
        {plans.map((plan) => (
          <tr key={plan.tier} className={plan.tier === current ? "bg-brand/6" : undefined}>
            <td className="font-semibold">{plan.label}</td>
            <td>{plan.price}</td>
            <td>{limit(plan.quotas.maxMembers)}</td>
            <td>{limit(plan.quotas.maxActiveRecords)}</td>
            <td>{limit(plan.quotas.maxApiKeys)}</td>
            <td>{limit(plan.quotas.maxWebhookEndpoints)}</td>
            <td>{plan.auditRetentionDays === null ? "Unlimited" : `${plan.auditRetentionDays} days`}</td>
            <td className="text-right">
              {plan.tier === current ? (
                <Badge tone="good">Current</Badge>
              ) : canChange ? (
                <ConfirmButton
                  label={`Switch to ${plan.label}`}
                  title={`Switch to ${plan.label}?`}
                  body="Limits change right away. Nothing is deleted if you are over a new limit, but you cannot add more until you are under it."
                  confirmLabel={`Switch to ${plan.label}`}
                  confirmTone="primary"
                  done={`Switched to ${plan.label}`}
                  onConfirm={() => apiFetch(`/api/workspaces/${organizationId}/billing/plan`, { method: "PATCH", body: { planTier: plan.tier } })}
                />
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}
