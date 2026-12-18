import type { Metadata } from "next";
import { TeamView } from "@/components/pages/team-view";
import { getApp } from "@/server/app";
import { firstParam, type SearchParams } from "@/server/auth-page";
import { requireActiveWorkspace } from "@/server/page-context";
import { roleOf, workspaceSettings } from "@/server/page-helpers";
import { can } from "@/server/tenancy/context";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireActiveWorkspace();
  const { services } = await getApp();
  const canInvite = can(ctx, "members:invite");
  const [members, invitations, settings, params] = await Promise.all([
    services.members.list(ctx),
    canInvite ? services.invitations.list(ctx) : [],
    workspaceSettings(ctx),
    searchParams,
  ]);
  return (
    <TeamView
      key={ctx.organizationId}
      organizationId={ctx.organizationId}
      workspaceName={settings.displayName}
      timeZone={settings.timezone}
      role={roleOf(ctx)}
      selfMemberId={ctx.actor.type === "user" ? ctx.actor.memberId : ""}
      members={members}
      invitations={invitations}
      startInvite={canInvite && firstParam(params.invite) === "1"}
      allow={{ invite: canInvite, updateRole: can(ctx, "members:update_role"), remove: can(ctx, "members:remove"), transfer: can(ctx, "ownership:transfer") }}
    />
  );
}
