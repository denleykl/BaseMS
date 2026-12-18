"use client";

import { useState } from "react";
import { WEBHOOK_EVENTS, type WebhookEventType } from "@/domain/types";
import { apiFetch } from "@/lib/api-client";
import { ConfirmButton, formText, Modal, SecretReveal, useAction, useToast } from "../client";
import { Badge, Button, DateText, EmptyState, LinkButton, Notice, PageHeader, Section, StatusBadge, TableFrame, TextField } from "../ui";

interface Endpoint {
  id: string;
  url: string;
  description: string | null;
  subscribedEvents: string[];
}
interface Delivery {
  id: string;
  eventId: string;
  eventType: string;
  endpointId: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date | string;
  lastError: string | null;
  createdAt: Date | string;
}

const EVENT_LABELS: Record<WebhookEventType, string> = {
  "record.created": "A record is added",
  "record.updated": "A record changes",
  "record.archived": "A record is archived",
  "record.restored": "A record is restored",
  "member.joined": "Someone joins",
  "member.removed": "Someone leaves or is removed",
  "subscription.updated": "The plan changes",
};

export function WebhooksView({ organizationId, timeZone, endpoints, deliveries, canManage, enabled, dev }: { organizationId: string; timeZone: string; endpoints: Endpoint[]; deliveries: Delivery[]; canManage: boolean; enabled: boolean; dev: boolean }) {
  const base = `/api/workspaces/${organizationId}`;
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const action = useAction();
  const replay = useAction();
  const toast = useToast();
  const close = () => {
    setCreating(false);
    setSecret(null);
    setUrl("");
    action.reset();
  };
  const addButton = canManage && enabled ? <Button onClick={() => setCreating(true)}>Add endpoint</Button> : undefined;
  return (
    <>
      <PageHeader title="Webhooks" description="We send a signed request to your server when something changes here." actions={addButton} />
      {enabled ? null : <div className="mb-6"><Notice tone="warn">Outbound webhooks are not part of this plan. <LinkButton tone="quiet" small href="/app/billing">See plans</LinkButton></Notice></div>}
      <Section title="Endpoints">
        {endpoints.length === 0 ? (
          <EmptyState title="No endpoints yet" action={addButton}>Add the address of a server that should hear about changes in this workspace.</EmptyState>
        ) : (
          <TableFrame label="Endpoints">
            <thead><tr><th>URL</th><th>Events</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {endpoints.map((endpoint) => (
                <tr key={endpoint.id}>
                  <td className="max-w-md"><span className="font-medium break-all">{endpoint.url}</span>{endpoint.description ? <span className="block text-sm text-muted">{endpoint.description}</span> : null}</td>
                  <td><span className="flex max-w-80 flex-wrap gap-1">{endpoint.subscribedEvents.map((event) => <Badge key={event}>{event}</Badge>)}</span></td>
                  <td className="text-right">{canManage ? <ConfirmButton label="Delete" tone="quiet" title="Delete this endpoint?" body="It stops receiving events right away. Queued deliveries to it are dropped." confirmLabel="Delete endpoint" done="Endpoint deleted" onConfirm={() => apiFetch(`${base}/webhooks/${endpoint.id}`, { method: "DELETE" })} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        )}
      </Section>
      <Section title="Recent deliveries" description="Failed deliveries retry with growing delays. A replay keeps the original event id, so your server can ignore repeats.">
        {replay.error ? <div className="mb-3"><Notice tone="bad" role="alert">{replay.error}</Notice></div> : null}
        {deliveries.length === 0 ? (
          <EmptyState title="Nothing sent yet">Once an endpoint is added, each event shows up here with its result.</EmptyState>
        ) : (
          <TableFrame label="Recent deliveries">
            <thead><tr><th>Created</th><th>Event</th><th>Result</th><th>Attempts</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td className="text-muted"><DateText value={delivery.createdAt} timeZone={timeZone} time /></td>
                  <td><span className="font-medium">{delivery.eventType}</span><code className="block font-mono text-[13px] text-muted">{delivery.eventId}</code></td>
                  <td><StatusBadge status={delivery.status} />{delivery.lastError ? <span className="mt-1 block max-w-64 text-sm whitespace-normal text-muted">{delivery.lastError}</span> : null}</td>
                  <td>{delivery.attempts} of {delivery.maxAttempts}</td>
                  <td className="text-right">
                    {canManage && (delivery.status === "DELIVERED" || delivery.status === "DEAD_LETTER") ? (
                      <Button small tone="quiet" disabled={replay.pending} onClick={() => void replay.run(() => apiFetch(`${base}/outbox/${delivery.id}/replay`, { method: "POST" }), { onSuccess: () => toast("Queued to send again") })}>Replay</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        )}
      </Section>
      <Modal open={creating} onClose={close} title={secret ? "Copy the signing secret now" : "Add an endpoint"}>
        {secret ? (
          <SecretReveal secret={secret} onDone={close}>Use this to check that requests really come from us. It is shown only once.</SecretReveal>
        ) : (
          <form method="post"
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void action.run(
                () => apiFetch<{ signingSecret: string }>(`${base}/webhooks`, { method: "POST", body: { url, description: formText(form, "description") || null, subscribedEvents: form.getAll("events") } }),
                { onSuccess: (result) => setSecret(result.signingSecret) },
              );
            }}
          >
            <TextField id="url" label="URL" type="url" required placeholder="https://example.com/webhooks" value={url} onChange={(event) => setUrl(event.target.value)} error={action.fields.url} />
            {dev ? <div className="-mt-2"><Button small tone="secondary" onClick={() => setUrl(`${window.location.origin}/dev/webhook-sink`)}>Use the local test receiver</Button></div> : null}
            <TextField id="description" label="Description (optional)" maxLength={120} error={action.fields.description} />
            <fieldset className="grid gap-2">
              <legend className="mb-2 font-medium">Send when</legend>
              {WEBHOOK_EVENTS.map((event) => (
                <label key={event} className="flex items-start gap-2.5">
                  <input type="checkbox" name="events" value={event} defaultChecked={event.startsWith("record.")} className="mt-1 size-4 accent-brand" />
                  <span>{EVENT_LABELS[event]} <code className="font-mono text-[13px] text-muted">{event}</code></span>
                </label>
              ))}
              {action.fields.subscribedEvents ? <p className="text-sm text-bad">{action.fields.subscribedEvents}</p> : null}
            </fieldset>
            {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
            <div className="flex justify-end"><Button type="submit" pending={action.pending}>Add endpoint</Button></div>
          </form>
        )}
      </Modal>
    </>
  );
}
