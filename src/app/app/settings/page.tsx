import type { Metadata } from "next";
import { SettingsView } from "@/components/pages/settings-view";
import { getApp } from "@/server/app";
import { requireActiveWorkspace } from "@/server/page-context";
import { workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await requireActiveWorkspace();
  const { services } = await getApp();
  const [settings, entitlements] = await Promise.all([workspaceSettings(ctx), services.entitlements.snapshot(ctx)]);
  return (
    <SettingsView
      key={`${settings.organizationId}:${new Date(settings.updatedAt).getTime()}`}
      settings={settings}
      features={entitlements.features}
      timeZones={Intl.supportedValuesOf("timeZone")}
      currencies={Intl.supportedValuesOf("currency")}
      canEdit={can(ctx, "settings:update")}
      canArchive={can(ctx, "workspace:archive")}
    />
  );
}
