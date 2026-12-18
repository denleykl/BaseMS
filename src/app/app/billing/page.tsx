import type { Metadata } from "next";
import { PlanPicker } from "@/components/pages/plan-picker";
import { Badge, DateText, EmptyState, Meter, NoAccess, PageHeader, Panel, Section, StatusBadge, TableFrame } from "@/components/ui";
import { PLAN_CURRENCY, PLANS } from "@/domain/plans";
import { PLAN_TIERS } from "@/domain/types";
import { formatMinor } from "@/lib/money";
import { sentence } from "@/lib/format";
import { getApp } from "@/server/app";
import { requirePage } from "@/server/page-context";
import { roleOf, workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Billing" };

export default async function BillingPage() {
  const { ctx, allowed } = await requirePage("billing:read");
  if (!allowed) return <NoAccess title="Billing" role={roleOf(ctx)} needs="an admin" />;
  const { services, env } = await getApp();
  const [plan, events, settings] = await Promise.all([
    services.entitlements.snapshot(ctx),
    services.billing.listEvents(ctx),
    workspaceSettings(ctx),
  ]);
  const lapsed = plan.subscribedTier !== plan.planTier;
  return (
    <>
      <PageHeader title="Billing" />
      <Section title={`${plan.planLabel} plan`} description={plan.priceMinor === null ? "Priced by agreement" : plan.priceMinor === 0 ? "No charge" : `${formatMinor(plan.priceMinor, PLAN_CURRENCY)} every 30 days`} actions={<StatusBadge status={plan.status} />}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel className="grid content-start gap-5 p-5">
            {plan.quotas.map((quota) => <Meter key={quota.key} label={quota.label} used={quota.used} limit={quota.limit} />)}
          </Panel>
          <Panel className="p-5">
            <ul className="grid gap-3">
              {plan.features.map((feature) => (
                <li key={feature.key} className="flex items-center justify-between gap-4">
                  {feature.label}
                  {feature.enabled ? <Badge tone="good">On</Badge> : <Badge>{feature.optedOut && feature.inPlan ? "Turned off" : "Not in plan"}</Badge>}
                </li>
              ))}
              <li className="flex items-center justify-between gap-4">
                Audit history
                <span className="text-muted">{plan.auditRetentionDays === null ? "Unlimited" : `${plan.auditRetentionDays} days`}</span>
              </li>
              {plan.currentPeriodEnd ? (
                <li className="flex items-center justify-between gap-4">
                  {plan.status === "CANCELLED" ? "Ends" : "Renews"}
                  <span className="text-muted"><DateText value={plan.currentPeriodEnd} timeZone={settings.timezone} /></span>
                </li>
              ) : null}
            </ul>
            {lapsed ? <p className="mt-4 text-sm text-warn">The {sentence(plan.subscribedTier)} subscription lapsed, so Free limits apply until a payment arrives.</p> : null}
          </Panel>
        </div>
      </Section>
      <Section title="Plans" description={env.BILLING_MANUAL_PLAN_CHANGES ? "Switching here takes effect without a payment. This is a development setting." : "Your plan changes when a payment is received."}>
        <PlanPicker
          organizationId={ctx.organizationId}
          current={plan.subscribedTier}
          canChange={can(ctx, "billing:manage") && env.BILLING_MANUAL_PLAN_CHANGES}
          plans={PLAN_TIERS.map((tier) => ({
            tier,
            label: PLANS[tier].label,
            price: PLANS[tier].priceMinor === null ? "By agreement" : PLANS[tier].priceMinor === 0 ? "Free" : formatMinor(PLANS[tier].priceMinor, PLAN_CURRENCY),
            quotas: PLANS[tier].quotas,
            auditRetentionDays: PLANS[tier].auditRetentionDays,
          }))}
        />
      </Section>
      <Section title="Payment events" description="Every event a payment provider sent, including ones that changed nothing.">
        {events.length === 0 ? (
          <EmptyState title="No payments yet">Events appear here as soon as your payment service sends them.</EmptyState>
        ) : (
          <TableFrame label="Payment events">
            <thead><tr><th>When</th><th>Event</th><th>Provider</th><th className="text-right!">Amount</th><th>Result</th></tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td className="text-muted"><DateText value={event.createdAt} timeZone={settings.timezone} time /></td>
                  <td>{sentence(event.eventType.replaceAll(".", " "))}</td>
                  <td className="text-muted">{event.provider}</td>
                  <td className="text-right whitespace-nowrap">{event.amountLabel}</td>
                  <td><StatusBadge status={event.status} />{event.statusReason ? <span className="mt-1 block max-w-64 text-sm whitespace-normal text-muted">{event.statusReason}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        )}
      </Section>
    </>
  );
}
