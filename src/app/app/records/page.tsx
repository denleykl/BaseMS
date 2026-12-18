import type { Metadata } from "next";
import { z } from "zod";
import { RecordsView } from "@/components/pages/records-view";
import { Pagination } from "@/components/ui";
import { pageSchema } from "@/lib/pagination";
import { getApp } from "@/server/app";
import type { SearchParams } from "@/server/auth-page";
import { requireActiveWorkspace } from "@/server/page-context";
import { hrefWith, pageQuery, workspaceSettings } from "@/server/page-helpers";
import { recordFilterSchema, toRecordView } from "@/server/services/record.service";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Records" };
const querySchema = recordFilterSchema.extend({ page: pageSchema.shape.page, new: z.literal("1").optional() });

export default async function RecordsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireActiveWorkspace();
  const { services } = await getApp();
  const { page, new: startNew, ...filter } = await pageQuery(searchParams, querySchema);
  const pageSize = 15;
  const [result, tags, entitlements, settings] = await Promise.all([
    services.records.list(ctx, filter, { page, pageSize }),
    services.records.listTags(ctx),
    services.entitlements.load(ctx),
    workspaceSettings(ctx),
  ]);
  const csv = entitlements.features.csvImportExport;
  return (
    <RecordsView
      key={ctx.organizationId}
      organizationId={ctx.organizationId}
      timeZone={settings.timezone}
      records={result.items.map(toRecordView)}
      total={result.total}
      tags={tags}
      filter={{ search: filter.search ?? "", status: filter.status ?? "", tag: filter.tag ?? "", archived: filter.archived === "only" }}
      startNew={startNew === "1"}
      allow={{
        create: can(ctx, "records:create"),
        update: can(ctx, "records:update"),
        archive: can(ctx, "records:delete"),
        restore: can(ctx, "records:restore"),
        import: can(ctx, "records:import"),
        export: can(ctx, "records:export"),
      }}
      csvEnabled={csv}
    >
      <Pagination
        page={page}
        total={result.total}
        totalPages={Math.max(1, Math.ceil(result.total / pageSize))}
        href={(target) => hrefWith("/app/records", { ...filter, archived: filter.archived === "only" ? "only" : undefined, page: target })}
      />
    </RecordsView>
  );
}
