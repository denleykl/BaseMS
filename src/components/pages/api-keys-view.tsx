"use client";

import { useState } from "react";
import { API_KEY_SCOPES, type ApiKeyScope } from "@/domain/types";
import { apiFetch } from "@/lib/api-client";
import { ConfirmButton, formText, Modal, SecretReveal, useAction } from "../client";
import { Badge, Button, controlClass, DateText, EmptyState, Field, LinkButton, Notice, PageHeader, StatusBadge, TableFrame, TextField } from "../ui";

interface Key {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  status: "active" | "expired" | "revoked";
  expiresAt: Date | string | null;
  lastUsedAt: Date | string | null;
  createdAt: Date | string;
}

const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  "records:read": "Read records",
  "records:write": "Add and edit records",
  "records:delete": "Archive records",
  "billing:read": "Read billing",
  "audit:read": "Read the audit log",
  "members:read": "Read the team list",
};

export function ApiKeysView({ organizationId, timeZone, keys, canManage, enabled }: { organizationId: string; timeZone: string; keys: Key[]; canManage: boolean; enabled: boolean }) {
  const base = `/api/workspaces/${organizationId}/api-keys`;
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const action = useAction();
  const close = () => {
    setCreating(false);
    setSecret(null);
    action.reset();
  };
  const createButton = canManage && enabled ? <Button onClick={() => setCreating(true)}>Create key</Button> : undefined;
  return (
    <>
      <PageHeader title="API keys" description="Keys let your server or mobile backend call this workspace's API. A key only does what its scopes allow." actions={createButton} />
      {enabled ? null : (
        <div className="mb-6"><Notice tone="warn">API access is not part of this plan, so existing keys are refused. <LinkButton tone="quiet" small href="/app/billing">See plans</LinkButton></Notice></div>
      )}
      {keys.length === 0 ? (
        <EmptyState title="No keys yet" action={createButton}>Create one for each app or integration, so you can revoke it without breaking the others.</EmptyState>
      ) : (
        <TableFrame label="API keys">
          <thead><tr><th>Name</th><th>Starts with</th><th>Scopes</th><th>Status</th><th>Last used</th><th>Expires</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id}>
                <td className="font-medium">{key.name}</td>
                <td><code className="font-mono text-sm">{key.keyPrefix}…</code></td>
                <td><span className="flex max-w-64 flex-wrap gap-1">{key.scopes.map((scope) => <Badge key={scope}>{scope}</Badge>)}</span></td>
                <td><StatusBadge status={key.status} /></td>
                <td className="text-muted">{key.lastUsedAt ? <DateText value={key.lastUsedAt} timeZone={timeZone} time /> : "Never"}</td>
                <td className="text-muted">{key.expiresAt ? <DateText value={key.expiresAt} timeZone={timeZone} /> : "Never"}</td>
                <td className="text-right">
                  {canManage && key.status === "active" ? (
                    <ConfirmButton label="Revoke" tone="quiet" title={`Revoke ${key.name}?`} body="Anything using this key stops working right away. You cannot undo this." confirmLabel="Revoke key" done="Key revoked" onConfirm={() => apiFetch(`${base}/${key.id}`, { method: "DELETE" })} />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      )}
      <Modal open={creating} onClose={close} title={secret ? "Copy your key now" : "Create an API key"}>
        {secret ? (
          <SecretReveal secret={secret} onDone={close}>This is the only time the full key is shown. Store it on a server, never inside a mobile app or web page.</SecretReveal>
        ) : (
          <form method="post"
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const days = formText(form, "expiresInDays");
              void action.run(
                () => apiFetch<{ secret: string }>(base, { method: "POST", body: { name: formText(form, "name"), scopes: form.getAll("scopes"), expiresInDays: days ? Number(days) : null } }),
                { onSuccess: (result) => setSecret(result.secret) },
              );
            }}
          >
            <TextField id="name" label="Name" required minLength={2} maxLength={60} placeholder="Android backend" error={action.fields.name} />
            <fieldset>
              <legend className="mb-2 font-medium">Scopes</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {API_KEY_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-start gap-2.5">
                    <input type="checkbox" name="scopes" value={scope} defaultChecked={scope === "records:read"} className="mt-1 size-4 accent-brand" />
                    <span>{SCOPE_LABELS[scope]}<code className="block font-mono text-[13px] text-muted">{scope}</code></span>
                  </label>
                ))}
              </div>
              {action.fields.scopes ? <p className="mt-2 text-sm text-bad">{action.fields.scopes}</p> : null}
            </fieldset>
            <Field label="Expires" htmlFor="expiresInDays">
              <select id="expiresInDays" name="expiresInDays" defaultValue="90" className={controlClass}>
                <option value="30">In 30 days</option>
                <option value="90">In 90 days</option>
                <option value="365">In a year</option>
                <option value="">Never</option>
              </select>
            </Field>
            {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
            <div className="flex justify-end"><Button type="submit" pending={action.pending}>Create key</Button></div>
          </form>
        )}
      </Modal>
    </>
  );
}
