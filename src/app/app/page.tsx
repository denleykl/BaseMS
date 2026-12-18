import type { Metadata } from "next";
import Link from "next/link";
import { DateText, EmptyState, LinkButton, Meter, PageHeader, Panel, Section } from "@/components/ui";
import { actionPhrase, formatCount } from "@/lib/format";
import { getApp } from "@/server/app";
import { requireActiveWorkspace } from "@/server/page-context";
import { workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage() {
  const ctx = await requireActiveWorkspace();
  const { services } = await getApp();
  const canAudit = can(ctx, "audit:read");
  const [settings, stats, entitlements, members, activity] = await Promise.all([
    workspaceSettings(ctx),
    services.records.stats(ctx),
    services.entitlements.snapshot(ctx),
    services.members.list(ctx),
    canAudit ? services.audit.list(ctx, {}, { page: 1, pageSize: 6 }) : null,
  ]);
  const figures = [
    { label: "Active records", value: stats.ACTIVE, href: "/app/records?status=ACTIVE" },
    { label: "Drafts", value: stats.DRAFT, href: "/app/records?status=DRAFT" },
    { label: "Archived", value: stats.ARCHIVED, href: "/app/records?archived=only" },
    { label: "People", value: members.length, href: "/app/team" },
  ];
  return (
    <>
      <PageHeader
        title={settings.displayName}
        description={`${entitlements.planLabel} plan`}
        actions={
          <>
            {can(ctx, "members:invite") ? <LinkButton tone="secondary" href="/app/team?invite=1">Invite someone</LinkButton> : null}
            {can(ctx, "records:create") ? <LinkButton href="/app/records?new=1">Add a record</LinkButton> : null}
          </>
        }
      />
      <dl className="mb-10 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-4">
        {figures.map((figure) => (
          <Link key={figure.label} href={figure.href} className="flex flex-col-reverse justify-end bg-surface px-5 py-4 hover:bg-brand/5">
            <dt className="text-muted">{figure.label}</dt>
            <dd className="text-[34px] leading-tight font-semibold tracking-tight">{formatCount(figure.value)}</dd>
          </Link>
        ))}
      </dl>
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="Recent activity" actions={canAudit ? <Link href="/app/audit" className="underline underline-offset-3">Open the audit log</Link> : undefined}>
          {activity === null ? (
            <EmptyState title="Activity is visible to admins">Owners and admins can see who changed what. Your own work is under Records.</EmptyState>
          ) : activity.items.length === 0 ? (
            <EmptyState title="Nothing in this period yet">Changes to records, people, and settings appear here as they happen.</EmptyState>
          ) : (
            <Panel>
              <ul className="divide-y divide-line">
                {activity.items.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3">
                    <span><strong className="font-semibold">{row.actorLabel}</strong> {actionPhrase(row.action)}</span>
                    <span className="text-sm text-muted"><DateText value={row.createdAt} timeZone={settings.timezone} time /></span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </Section>
        <Section title="Plan usage" actions={can(ctx, "billing:read") ? <Link href="/app/billing" className="underline underline-offset-3">See plans</Link> : undefined}>
          <Panel className="grid gap-5 p-5">
            {entitlements.quotas.map((quota) => <Meter key={quota.key} label={quota.label} used={quota.used} limit={quota.limit} />)}
          </Panel>
        </Section>
      </div>
    </>
  );
}
