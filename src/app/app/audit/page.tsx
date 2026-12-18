import type { Metadata } from "next";
import { z } from "zod";
import { Button, buttonClass, controlClass, DateText, EmptyState, LinkButton, NoAccess, PageHeader, Pagination } from "@/components/ui";
import type { JsonObject } from "@/lib/json";
import { actionLabel, sentence } from "@/lib/format";
import { pageSchema } from "@/lib/pagination";
import { getApp } from "@/server/app";
import type { SearchParams } from "@/server/auth-page";
import { auditFilterSchema } from "@/server/http/audit-query";
import { requirePage } from "@/server/page-context";
import { hrefWith, pageQuery, roleOf, workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Audit log" };
const querySchema = z.object({
  page: pageSchema.shape.page,
  action: z.string().max(80).optional(),
  actorUserId: z.string().max(64).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const show = (value: unknown) => (value === undefined ? "Not set" : value === null ? "None" : typeof value === "string" ? value : JSON.stringify(value));

function Changes({ before, after }: { before: JsonObject | null; after: JsonObject | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (keys.length === 0) return <p className="text-muted">No field values were recorded.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm [&_td]:border-t [&_td]:border-line [&_td]:py-1.5 [&_td]:pr-5 [&_td]:align-top [&_th]:py-1.5 [&_th]:pr-5 [&_th]:font-medium [&_th]:text-muted">
        <thead><tr><th>Field</th>{before ? <th>Before</th> : null}{after ? <th>After</th> : null}</tr></thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <td className="font-medium">{key}</td>
              {before ? <td className="font-mono text-[13px] break-all text-bad">{show(before[key])}</td> : null}
              {after ? <td className="font-mono text-[13px] break-all text-good">{show(after[key])}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const { ctx, allowed } = await requirePage("audit:read");
  if (!allowed) return <NoAccess title="Audit log" role={roleOf(ctx)} needs="an admin" />;
  const { services } = await getApp();
  const { page, ...filter } = await pageQuery(searchParams, querySchema);
  const pageSize = 20;
  const [result, actions, members, entitlements, settings] = await Promise.all([
    services.audit.list(ctx, auditFilterSchema.parse(filter), { page, pageSize }),
    services.audit.listActions(ctx),
    services.members.list(ctx),
    services.entitlements.load(ctx),
    workspaceSettings(ctx),
  ]);
  const retention = entitlements.plan.auditRetentionDays;
  const canExport = can(ctx, "audit:export") && entitlements.features.csvImportExport;
  const filtered = Object.values(filter).some(Boolean);
  return (
    <>
      <PageHeader
        title="Audit log"
        description={`Every change, who made it, and when. Entries cannot be edited. ${retention === null ? "Your plan keeps all history." : `Your plan shows the last ${retention} days.`}`}
        actions={canExport ? <a className={buttonClass("secondary")} download href={hrefWith(`/api/workspaces/${ctx.organizationId}/audit-logs/export`, filter)}>Export CSV</a> : undefined}
      />
      <form className="mb-5 flex flex-wrap items-end gap-3" role="search">
        <label className="grid gap-1 text-sm font-medium">Action
          <select name="action" defaultValue={filter.action ?? ""} className={`${controlClass} w-auto! text-base font-normal`}>
            <option value="">Any action</option>
            {actions.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">Person
          <select name="actorUserId" defaultValue={filter.actorUserId ?? ""} className={`${controlClass} w-auto! text-base font-normal`}>
            <option value="">Anyone</option>
            {members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">From<input type="date" name="from" defaultValue={filter.from} className={`${controlClass} w-auto! text-base font-normal`} /></label>
        <label className="grid gap-1 text-sm font-medium">To<input type="date" name="to" defaultValue={filter.to} className={`${controlClass} w-auto! text-base font-normal`} /></label>
        <Button type="submit" tone="secondary">Apply</Button>
        {filtered ? <LinkButton tone="quiet" href="/app/audit">Clear filters</LinkButton> : null}
      </form>
      {result.items.length === 0 ? (
        <EmptyState title={filtered ? "No entries match" : "No entries yet"}>{filtered ? "Widen the dates or choose another action." : "Changes in this workspace are recorded here."}</EmptyState>
      ) : (
        <div className="divide-y divide-line rounded-lg border border-line bg-surface">
          {result.items.map((row) => (
            <details key={row.id} className="group">
              <summary className="flex list-none flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 hover:bg-brand/5 [&::-webkit-details-marker]:hidden">
                <svg aria-hidden viewBox="0 0 12 12" className="size-3 self-center text-muted transition-transform group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 3 7.5 6 4.5 9" /></svg>
                <span className="font-medium">{actionLabel(row.action)}</span>
                <span className="text-muted">{row.actorLabel}</span>
                <span className="ml-auto text-sm text-muted"><DateText value={row.createdAt} timeZone={settings.timezone} time /></span>
              </summary>
              <div className="grid gap-3 border-t border-line bg-ground/60 px-4 py-4 sm:px-11">
                <Changes before={row.beforeJson} after={row.afterJson} />
                <p className="text-sm break-all text-muted">
                  {sentence(row.targetType.replace(/([a-z])([A-Z])/g, "$1 $2"))}{row.targetId ? <> <code className="font-mono">{row.targetId}</code></> : null}
                  {row.requestId ? <>, request <code className="font-mono">{row.requestId}</code></> : null}
                  {row.ipAddress ? `, from ${row.ipAddress}` : ""}
                </p>
              </div>
            </details>
          ))}
        </div>
      )}
      <Pagination page={page} total={result.total} totalPages={Math.max(1, Math.ceil(result.total / pageSize))} href={(target) => hrefWith("/app/audit", { ...filter, page: target })} />
    </>
  );
}
