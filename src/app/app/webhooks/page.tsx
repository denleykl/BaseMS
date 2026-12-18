import type { Metadata } from "next";
import { WebhooksView } from "@/components/pages/webhooks-view";
import { NoAccess } from "@/components/ui";
import { getApp } from "@/server/app";
import { devConsoleAllowed } from "@/server/dev/guard";
import { requirePage } from "@/server/page-context";
import { roleOf, workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Webhooks" };

export default async function WebhooksPage() {
  const { ctx, allowed } = await requirePage("webhooks:read");
  if (!allowed) return <NoAccess title="Webhooks" role={roleOf(ctx)} needs="an admin" />;
  const { services, env } = await getApp();
  const [endpoints, deliveries, entitlements, settings] = await Promise.all([
    services.webhooks.list(ctx),
    services.outbox.listDeliveries(ctx),
    services.entitlements.load(ctx),
    workspaceSettings(ctx),
  ]);
  return (
    <WebhooksView
      key={ctx.organizationId}
      organizationId={ctx.organizationId}
      timeZone={settings.timezone}
      endpoints={endpoints}
      deliveries={deliveries}
      canManage={can(ctx, "webhooks:manage")}
      enabled={entitlements.features.outboundWebhooks}
      dev={devConsoleAllowed(env)}
    />
  );
}
