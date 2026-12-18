import type { Metadata } from "next";
import { SecurityView } from "@/components/pages/security-view";
import { describeDevice } from "@/lib/format";
import { getApp } from "@/server/app";
import { requireActiveWorkspace, requireSession } from "@/server/page-context";
import { workspaceSettings } from "@/server/page-helpers";

export const metadata: Metadata = { title: "Security" };

export default async function SecurityPage() {
  const session = await requireSession();
  const ctx = await requireActiveWorkspace();
  const app = await getApp();
  const [sessions, account, settings] = await Promise.all([
    app.store.sessions.listActiveForUser(session.user.id, app.now()),
    app.store.accounts.findCredential(session.user.id),
    workspaceSettings(ctx),
  ]);
  return (
    <SecurityView
      timeZone={settings.timezone}
      hasPassword={account?.password != null}
      sessions={sessions.map((row) => ({
        id: row.id,
        current: row.id === session.session.id,
        device: describeDevice(row.userAgent),
        ipAddress: row.ipAddress,
        createdAt: row.createdAt,
      }))}
    />
  );
}
