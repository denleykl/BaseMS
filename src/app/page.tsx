import { headers } from "next/headers";
import Link from "next/link";
import { PermissionExplorer, type CapabilityGroup } from "@/components/permission-explorer";
import { LinkButton } from "@/components/ui";
import { MEMBER_ROLES } from "@/domain/types";
import { getApp } from "@/server/app";
import { devConsoleAllowed } from "@/server/dev/guard";
import { roleCan, type Permission } from "@/server/tenancy/permissions";

const GROUPS: Array<{ name: string; items: Array<[Permission, string]> }> = [
  {
    name: "Records",
    items: [["records:read", "See records"], ["records:create", "Add records"], ["records:update", "Edit records"], ["records:delete", "Archive records"], ["records:restore", "Restore records"], ["records:import", "Import CSV"], ["records:export", "Export CSV"]],
  },
  {
    name: "Team",
    items: [["members:read", "See the team"], ["members:invite", "Invite people"], ["members:update_role", "Change roles"], ["members:remove", "Remove people"], ["ownership:transfer", "Transfer ownership"]],
  },
  {
    name: "Workspace",
    items: [["settings:read", "See settings"], ["settings:update", "Change settings"], ["workspace:update", "Rename the workspace"], ["workspace:archive", "Archive the workspace"], ["billing:read", "See billing"], ["billing:manage", "Change the plan"]],
  },
  {
    name: "Integrations and audit",
    items: [["apikeys:read", "See API keys"], ["apikeys:manage", "Create and revoke keys"], ["webhooks:read", "See webhooks"], ["webhooks:manage", "Manage webhooks"], ["audit:read", "Read the audit log"], ["audit:export", "Export the audit log"]],
  },
];

const INCLUDED: Array<[string, string]> = [
  ["Separate workspaces", "Each request proves membership in the database before it reads a row. Another team's data is a 404."],
  ["Accounts and invitations", "Email sign-in, verification, password reset, optional Google, and invitations that expire in 72 hours."],
  ["Plans and limits", "Four plans with member, record, key, and webhook limits. Signed payment events change the plan."],
  ["API keys and webhooks", "Scoped keys for mobile apps and integrations, safe retries, and signed outbound events."],
  ["A trail of every change", "Who did what, when, and from which request. Entries cannot be edited or deleted."],
  ["Runs with nothing installed", "No database or keys needed to start. Add PostgreSQL when you are ready to keep data."],
];

export default async function HomePage() {
  const app = await getApp();
  const signedIn = (await app.auth.getSession(await headers())) !== null;
  const groups: CapabilityGroup[] = GROUPS.map((group) => ({
    name: group.name,
    items: group.items.map(([key, label]) => ({ key, label, roles: MEMBER_ROLES.filter((role) => roleCan(role, key)) })),
  }));
  return (
    <>
      <div className="rail bg-brand text-on-brand">
        <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-5">
          <span className="text-xl font-semibold tracking-tight">{app.env.APP_NAME}</span>
          <Link href={signedIn ? "/app" : "/sign-in"} className="rounded-md px-3 py-2 font-medium hover:bg-on-brand/12">
            {signedIn ? "Open workspace" : "Sign in"}
          </Link>
        </header>
        <div className="mx-auto grid max-w-6xl gap-x-14 gap-y-10 px-6 pt-10 pb-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:pt-16 lg:pb-24">
          <div>
            <h1 className="text-[clamp(2.5rem,6vw,4rem)] leading-[1.02]">One app, many teams, and a wall between each.</h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed">
              The parts every B2B product needs before its first feature: workspaces, roles, billing limits, API keys, and an audit trail. Clone it and build yours on top.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href={signedIn ? "/app" : "/sign-up"} className="inline-flex min-h-11 items-center rounded-md bg-on-brand px-5 font-semibold text-brand hover:opacity-90">
                {signedIn ? "Open your workspace" : "Create an account"}
              </Link>
              {devConsoleAllowed(app.env) ? (
                <a href="/dev" className="inline-flex min-h-11 items-center rounded-md border border-on-brand/60 px-5 font-medium hover:border-on-brand">Try the demo users</a>
              ) : null}
            </div>
          </div>
          <PermissionExplorer groups={groups} />
        </div>
      </div>
      <main className="mx-auto max-w-6xl px-6 py-16 lg:py-24">
        <h2 className="max-w-xl text-3xl">What is already built</h2>
        <dl className="mt-10 grid gap-x-14 gap-y-9 md:grid-cols-2">
          {INCLUDED.map(([name, text]) => (
            <div key={name}>
              <dt className="text-lg font-semibold">{name}</dt>
              <dd className="mt-1 max-w-md text-muted">{text}</dd>
            </div>
          ))}
        </dl>
        {signedIn ? null : (
          <div className="mt-14"><LinkButton href="/sign-up">Create an account</LinkButton></div>
        )}
      </main>
    </>
  );
}
