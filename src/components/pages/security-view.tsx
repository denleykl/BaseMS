"use client";

import { useRef } from "react";
import { apiFetch } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { ConfirmButton, useAction, useToast } from "../client";
import { Badge, Button, DateText, Notice, PageHeader, Panel, Section, TableFrame, TextField } from "../ui";

export function SecurityView({ timeZone, hasPassword, sessions }: { timeZone: string; hasPassword: boolean; sessions: Array<{ id: string; current: boolean; device: string; ipAddress: string | null; createdAt: Date | string }> }) {
  const action = useAction();
  const revoke = useAction();
  const toast = useToast();
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
      <PageHeader title="Security" description="These apply to your account in every workspace." />
      <Section
        title="Where you are signed in"
        actions={sessions.length > 1 ? <ConfirmButton label="Sign out other devices" title="Sign out everywhere else?" body="Only this device stays signed in." confirmLabel="Sign out others" done="Other devices signed out" onConfirm={() => apiFetch("/api/me/sessions", { method: "DELETE" })} /> : undefined}
      >
        {revoke.error ? <div className="mb-3"><Notice tone="bad" role="alert">{revoke.error}</Notice></div> : null}
        <TableFrame label="Sessions">
          <thead><tr><th>Device</th><th>IP address</th><th>Signed in</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {sessions.map((session) => (
              <tr key={session.id}>
                <td className="font-medium">{session.device}</td>
                <td className="text-muted">{session.ipAddress ?? "Unknown"}</td>
                <td className="text-muted"><DateText value={session.createdAt} timeZone={timeZone} time /></td>
                <td className="text-right">
                  {session.current ? <Badge tone="good">This device</Badge> : <Button small tone="quiet" disabled={revoke.pending} onClick={() => void revoke.run(() => apiFetch(`/api/me/sessions/${session.id}`, { method: "DELETE" }), { onSuccess: () => toast("Signed out") })}>Sign out</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </Section>
      <Section title="Password">
        <Panel className="p-5">
          {hasPassword ? (
            <form method="post"
              ref={form}
              className="grid max-w-md gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void action.run(() => authClient.changePassword(String(data.get("currentPassword") ?? ""), String(data.get("newPassword") ?? "")), {
                  onSuccess: () => {
                    form.current?.reset();
                    toast("Password changed. Other devices were signed out.");
                  },
                });
              }}
            >
              <TextField id="currentPassword" label="Current password" type="password" autoComplete="current-password" required error={action.fields.currentPassword} />
              <TextField id="newPassword" label="New password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint="At least 10 characters. Other devices are signed out when you change it." error={action.fields.newPassword} />
              {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
              <div><Button type="submit" pending={action.pending}>Change password</Button></div>
            </form>
          ) : (
            <p className="max-w-xl">You sign in with Google, so there is no password here. To add one, sign out and use “Forgot your password?” with your email.</p>
          )}
        </Panel>
      </Section>
    </>
  );
}
