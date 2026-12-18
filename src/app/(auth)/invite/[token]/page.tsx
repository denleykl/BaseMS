import type { Metadata } from "next";
import { headers } from "next/headers";
import { AcceptInvitation } from "@/components/auth-forms";
import { LinkButton } from "@/components/ui";
import { getApp } from "@/server/app";
import { devConsoleAllowed } from "@/server/dev/guard";

export const metadata: Metadata = { title: "Your invitation", referrer: "no-referrer" };

const ENDED = {
  expired: { title: "This invitation has expired", body: "Ask the person who invited you to send it again." },
  revoked: { title: "This invitation was withdrawn", body: "Ask the person who invited you if you expected to join." },
  accepted: { title: "This invitation was already used", body: "If that was you, go straight to your workspace." },
  unknown: { title: "This invitation link does not work", body: "A newer invitation replaces older links. Use the most recent email." },
} as const;

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const app = await getApp();
  const preview = await app.services.invitations.preview(token);
  if (!preview || preview.state !== "valid") {
    const ended = ENDED[preview && preview.state !== "valid" ? preview.state : "unknown"];
    return (
      <>
        <h1 className="text-3xl">{ended.title}</h1>
        <p className="mt-2 mb-6 text-muted">{ended.body}</p>
        <LinkButton href="/app">Go to your workspace</LinkButton>
      </>
    );
  }
  const session = await app.auth.getSession(await headers());
  return (
    <AcceptInvitation
      token={token}
      workspaceName={preview.workspaceName}
      email={preview.email}
      role={preview.role}
      signedInAs={session?.user.email.toLowerCase() ?? null}
      dev={devConsoleAllowed(app.env)}
    />
  );
}
