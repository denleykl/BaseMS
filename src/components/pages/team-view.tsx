"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import type { MemberRole } from "@/domain/types";
import { apiFetch } from "@/lib/api-client";
import { reloadTo } from "@/lib/navigation";
import { sentence } from "@/lib/format";
import { ConfirmButton, formText, Modal, useAction, useToast } from "../client";
import { Badge, Button, controlClass, DateText, EmptyState, Field, Notice, PageHeader, Section, StatusBadge, TableFrame, TextField } from "../ui";

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  joinedAt: Date | string;
}
interface Invitation {
  id: string;
  email: string;
  role: MemberRole;
  status: string;
  expiresAt: Date | string;
}

const ROLE_HELP: Array<[MemberRole, string]> = [
  ["ADMIN", "Manages people, settings, records, and integrations"],
  ["MEMBER", "Adds, edits, and exports records"],
  ["VIEWER", "Reads records, the team list, and settings"],
];

export function TeamView(props: {
  organizationId: string;
  workspaceName: string;
  timeZone: string;
  role: MemberRole;
  selfMemberId: string;
  members: Member[];
  invitations: Invitation[];
  startInvite: boolean;
  allow: Record<"invite" | "updateRole" | "remove" | "transfer", boolean>;
}) {
  const { organizationId, members, invitations, allow, role, selfMemberId, timeZone } = props;
  const base = `/api/workspaces/${organizationId}`;
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const change = useAction();
  const [inviting, setInviting] = useState(props.startInvite);
  const [transferring, setTransferring] = useState(false);
  const others = members.filter((member) => member.id !== selfMemberId);
  const closeInvite = () => {
    setInviting(false);
    if (props.startInvite) router.replace(pathname);
  };
  const editable = (member: Member) => allow.updateRole && (role === "OWNER" || member.role !== "OWNER");

  return (
    <>
      <PageHeader
        title="Team"
        actions={
          <>
            {allow.transfer && others.length > 0 ? <Button tone="secondary" onClick={() => setTransferring(true)}>Transfer ownership</Button> : null}
            {allow.invite ? <Button onClick={() => setInviting(true)}>Invite someone</Button> : null}
          </>
        }
      />
      {change.error ? <div className="mb-4"><Notice tone="bad" role="alert">{change.error}</Notice></div> : null}
      <Section title="Members">
        <TableFrame label="Members">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.id}>
                <td className="font-medium">{member.name}{member.id === selfMemberId ? <span className="ml-2 font-normal text-muted">You</span> : null}</td>
                <td className="text-muted">{member.email}</td>
                <td>
                  {editable(member) ? (
                    <select
                      aria-label={`Role of ${member.name}`}
                      className={`${controlClass} min-h-8! w-auto! py-1!`}
                      value={member.role}
                      disabled={change.pending}
                      onChange={(event) => {
                        const next = event.target.value;
                        void change.run(() => apiFetch(`${base}/members/${member.id}`, { method: "PATCH", body: { role: next } }), {
                          onSuccess: () => toast(`${member.name} is now ${next.toLowerCase()}`),
                        });
                      }}
                    >
                      {(role === "OWNER" ? (["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const) : (["ADMIN", "MEMBER", "VIEWER"] as const)).map((value) => (
                        <option key={value} value={value}>{sentence(value)}</option>
                      ))}
                    </select>
                  ) : (
                    <Badge>{sentence(member.role)}</Badge>
                  )}
                </td>
                <td className="text-muted"><DateText value={member.joinedAt} timeZone={timeZone} /></td>
                <td className="text-right">
                  {member.id === selfMemberId ? (
                    <ConfirmButton
                      label="Leave"
                      tone="quiet"
                      title={`Leave ${props.workspaceName}?`}
                      body="You lose access right away. Someone will have to invite you again."
                      confirmLabel="Leave workspace"
                      done="You left the workspace"
                      onConfirm={async () => {
                        await apiFetch(`${base}/members/${member.id}`, { method: "DELETE" });
                        reloadTo("/app");
                      }}
                    />
                  ) : allow.remove && (role === "OWNER" || member.role !== "OWNER") ? (
                    <ConfirmButton
                      label="Remove"
                      tone="quiet"
                      title={`Remove ${member.name}?`}
                      body={`${member.email} loses access to ${props.workspaceName} right away. Records they added stay.`}
                      confirmLabel="Remove from workspace"
                      done={`${member.name} removed`}
                      onConfirm={() => apiFetch(`${base}/members/${member.id}`, { method: "DELETE" })}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </Section>
      {allow.invite ? (
        <Section title="Pending invitations" description="Each link works once, for the invited email address only.">
          {invitations.length === 0 ? (
            <EmptyState title="No one is waiting" action={<Button tone="secondary" onClick={() => setInviting(true)}>Invite someone</Button>}>People you invite show up here until they accept.</EmptyState>
          ) : (
            <TableFrame label="Pending invitations">
              <thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {invitations.map((invitation) => (
                  <tr key={invitation.id}>
                    <td className="font-medium">{invitation.email}</td>
                    <td>{sentence(invitation.role)}</td>
                    <td><StatusBadge status={invitation.status} /></td>
                    <td className="text-muted"><DateText value={invitation.expiresAt} timeZone={timeZone} time /></td>
                    <td>
                      <span className="flex justify-end gap-1">
                        <Button small tone="quiet" disabled={change.pending} onClick={() => void change.run(() => apiFetch(`${base}/invitations/${invitation.id}/resend`, { method: "POST" }), { onSuccess: () => toast(`New link sent to ${invitation.email}. The old one no longer works.`) })}>
                          Resend
                        </Button>
                        <ConfirmButton label="Revoke" tone="quiet" title={`Revoke the invitation for ${invitation.email}?`} body="The link stops working right away." confirmLabel="Revoke invitation" done="Invitation revoked" onConfirm={() => apiFetch(`${base}/invitations/${invitation.id}`, { method: "DELETE" })} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          )}
        </Section>
      ) : null}
      <Modal open={inviting} onClose={closeInvite} title="Invite someone">
        <InviteForm base={base} onDone={(email) => { closeInvite(); toast(`Invitation sent to ${email}`); }} />
      </Modal>
      <Modal open={transferring} onClose={() => setTransferring(false)} title="Transfer ownership">
        <TransferForm base={base} members={others} onDone={(name) => { setTransferring(false); toast(`${name} is now an owner`); }} />
      </Modal>
    </>
  );
}

function InviteForm({ base, onDone }: { base: string; onDone: (email: string) => void }) {
  const action = useAction();
  return (
    <form method="post"
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const email = formText(form, "email");
        void action.run(() => apiFetch(`${base}/invitations`, { method: "POST", body: { email, role: formText(form, "role") } }), { onSuccess: () => onDone(email) });
      }}
    >
      <TextField id="email" label="Email" type="email" required autoComplete="off" error={action.fields.email} />
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-medium">Role</legend>
        {ROLE_HELP.map(([value, help]) => (
          <label key={value} className="flex gap-3 rounded-md border border-line-strong px-3 py-2.5 has-checked:border-brand has-checked:bg-brand/6">
            <input type="radio" name="role" value={value} defaultChecked={value === "MEMBER"} className="mt-1 accent-brand" />
            <span><span className="font-medium">{sentence(value)}</span><span className="block text-sm text-muted">{help}</span></span>
          </label>
        ))}
      </fieldset>
      {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
      <div className="flex justify-end"><Button type="submit" pending={action.pending}>Send invitation</Button></div>
    </form>
  );
}

function TransferForm({ base, members, onDone }: { base: string; members: Member[]; onDone: (name: string) => void }) {
  const action = useAction();
  return (
    <form method="post"
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const memberId = formText(form, "memberId");
        void action.run(() => apiFetch(`${base}/transfer-ownership`, { method: "POST", body: { memberId, demoteSelf: form.get("demoteSelf") === "on" } }), {
          onSuccess: () => onDone(members.find((member) => member.id === memberId)?.name ?? "They"),
        });
      }}
    >
      <p className="text-muted">Owners control billing, ownership, and archiving. Only another owner can undo this.</p>
      <Field label="New owner" htmlFor="memberId">
        <select id="memberId" name="memberId" required className={controlClass}>
          {members.map((member) => <option key={member.id} value={member.id}>{member.name} ({member.email})</option>)}
        </select>
      </Field>
      <label className="flex items-start gap-3">
        <input type="checkbox" name="demoteSelf" defaultChecked className="mt-1 size-4 accent-brand" />
        <span>Make me an admin afterwards<span className="block text-sm text-muted">Leave this off to keep both of you as owners.</span></span>
      </label>
      {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
      <div className="flex justify-end"><Button type="submit" tone="danger" pending={action.pending}>Transfer ownership</Button></div>
    </form>
  );
}
