import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { brandStyle } from "@/lib/brand";
import { getApp } from "@/server/app";
import { devConsoleAllowed } from "@/server/dev/guard";
import { requireActiveWorkspace, requireSession } from "@/server/page-context";
import { can } from "@/server/tenancy/context";
import type { Permission } from "@/server/tenancy/permissions";

const NAV: Array<{ href: string; label: string; permission?: Permission }> = [
  { href: "/app", label: "Overview" },
  { href: "/app/records", label: "Records", permission: "records:read" },
  { href: "/app/team", label: "Team", permission: "members:read" },
  { href: "/app/billing", label: "Billing", permission: "billing:read" },
  { href: "/app/api-keys", label: "API keys", permission: "apikeys:read" },
  { href: "/app/webhooks", label: "Webhooks", permission: "webhooks:read" },
  { href: "/app/notifications", label: "Notifications" },
  { href: "/app/audit", label: "Audit log", permission: "audit:read" },
  { href: "/app/settings", label: "Settings", permission: "settings:read" },
  { href: "/app/security", label: "Security" },
];

/** Layouts do not protect pages in the App Router, so every page below checks access again. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const ctx = await requireActiveWorkspace();
  const app = await getApp();
  const [workspaces, unread] = await Promise.all([
    app.services.workspaces.listForUser(session.user.id),
    app.services.notifications.countUnread(ctx),
  ]);
  const current = workspaces.find((workspace) => workspace.id === ctx.organizationId);
  const role = ctx.actor.type === "user" ? ctx.actor.role : "VIEWER";
  return (
    <div style={brandStyle(current?.brandColor ?? "#1F5F4A") as React.CSSProperties}>
      <AppShell
        workspace={{ id: ctx.organizationId, name: current?.name ?? ctx.organization.name, slug: ctx.organization.slug }}
        workspaces={workspaces.map(({ id, name, role: memberRole, brandColor }) => ({ id, name, role: memberRole, brandColor }))}
        role={role}
        user={{ name: session.user.name, email: session.user.email }}
        unread={unread}
        nav={NAV.filter((item) => !item.permission || can(ctx, item.permission)).map(({ href, label }) => ({ href, label }))}
        showDevLink={devConsoleAllowed(app.env)}
      >
        {children}
      </AppShell>
    </div>
  );
}
