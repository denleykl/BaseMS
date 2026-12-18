import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DevWorkbench } from "@/components/pages/dev-workbench";
import { MEMBER_ROLES } from "@/domain/types";
import { getApp } from "@/server/app";
import { devConsoleAllowed } from "@/server/dev/guard";
import { DEMO_ORGS, DEMO_PASSWORD, demoEmail } from "@/server/seed/demo";

export const metadata: Metadata = { title: "Dev workbench" };

export default async function DevPage() {
  const app = await getApp();
  if (!devConsoleAllowed(app.env)) notFound();
  const seeded = await Promise.all(
    DEMO_ORGS.map(async (org) => ({
      slug: org.slug,
      name: org.name,
      plan: org.plan,
      exists: (await app.store.users.findByEmail(demoEmail(org, "OWNER"))) !== null,
      people: MEMBER_ROLES.map((role) => ({ role, name: org.people[role], email: demoEmail(org, role) })),
    })),
  );
  const outbox = await app.store.outbox.listAllForDevConsole(40);
  return (
    <DevWorkbench
      mode={`${app.env.AUTH_MODE} auth, ${app.env.DATA_DRIVER} store`}
      password={DEMO_PASSWORD}
      orgs={seeded.filter((org) => org.exists)}
      mailbox={app.mailbox.list()}
      outbox={outbox.map((row) => ({
        id: row.id,
        channel: row.channel,
        eventType: row.eventType,
        target: row.channel === "WEBHOOK" ? row.eventId : row.target,
        status: row.status,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        lastError: row.lastError,
        nextAttemptAt: row.nextAttemptAt,
        replayable: row.channel === "WEBHOOK" && (row.status === "DELIVERED" || row.status === "DEAD_LETTER"),
      }))}
      deliveries={app.webhookSink.list()}
      failNext={app.webhookSink.failNext}
      timeZone={app.env.DEFAULT_TIMEZONE}
    />
  );
}
