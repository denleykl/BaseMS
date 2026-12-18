import type { Metadata } from "next";
import { ApiKeysView } from "@/components/pages/api-keys-view";
import { NoAccess } from "@/components/ui";
import { getApp } from "@/server/app";
import { requirePage } from "@/server/page-context";
import { roleOf, workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "API keys" };

export default async function ApiKeysPage() {
  const { ctx, allowed } = await requirePage("apikeys:read");
  if (!allowed) return <NoAccess title="API keys" role={roleOf(ctx)} needs="an admin" />;
  const { services } = await getApp();
  const [keys, entitlements, settings] = await Promise.all([
    services.apiKeys.list(ctx),
    services.entitlements.load(ctx),
    workspaceSettings(ctx),
  ]);
  return (
    <ApiKeysView
      key={ctx.organizationId}
      organizationId={ctx.organizationId}
      timeZone={settings.timezone}
      keys={keys}
      canManage={can(ctx, "apikeys:manage")}
      enabled={entitlements.features.apiAccess}
    />
  );
}
