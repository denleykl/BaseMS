"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import type { MemberRole } from "@/domain/types";
import { apiFetch } from "@/lib/api-client";
import { reloadTo } from "@/lib/navigation";
import { authClient } from "@/lib/auth-client";
import { sentence } from "@/lib/format";
import { useAction, useToast } from "../client";
import { Badge, Button, controlClass, DateText, EmptyState, LinkButton, Notice, Section, StatusBadge, TableFrame } from "../ui";

interface Simulation {
  eventId: string;
  status: number;
  replayed: boolean;
  response: unknown;
}
type Variant = "valid" | "tampered" | "underpaid";

/** Turns plain-text links into anchors. The text is ours, but it is still rendered as text. */
function Linkified({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {text.split(/(https?:\/\/\S+)/).map((part, index): ReactNode =>
        /^https?:\/\//.test(part) ? <a key={index} className="font-medium text-info underline underline-offset-3" href={part}>{part}</a> : <Fragment key={index}>{part}</Fragment>,
      )}
    </p>
  );
}

export function DevWorkbench(props: {
  mode: string;
  password: string;
  orgs: Array<{ slug: string; name: string; plan: string; people: Array<{ role: MemberRole; name: string; email: string }> }>;
  mailbox: Array<{ id: string; channel: string; to: string; subject: string; text: string; sentAt: string }>;
  outbox: Array<{ id: string; channel: string; eventType: string; target: string; status: string; attempts: number; maxAttempts: number; lastError: string | null; nextAttemptAt: Date | string; replayable: boolean }>;
  deliveries: Array<{ id: string; receivedAt: string; eventId: string | null; signature: string; reason: string | null; respondedWith: number; body: string }>;
  failNext: number;
  timeZone: string;
}) {
  const { timeZone } = props;
  const router = useRouter();
  const toast = useToast();
  const login = useAction();
  const queue = useAction();
  const billing = useAction();
  const [org, setOrg] = useState(props.orgs.at(-1)?.slug ?? "org-b");
  const [plan, setPlan] = useState("STARTER");
  const [history, setHistory] = useState<Simulation[]>([]);

  const simulate = (variant: Variant, eventId?: string) =>
    void billing.run(
      () => apiFetch<Simulation>("/api/dev/billing", { method: "POST", body: { organizationSlug: org, planTier: plan, variant, ...(eventId ? { eventId } : {}) } }),
      { onSuccess: (result) => setHistory((current) => [result, ...current].slice(0, 6)) },
    );
  const lastGood = history.find((entry) => entry.status === 200 && !entry.replayed);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 lg:px-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px]">Dev workbench</h1>
          <p className="mt-1 text-muted">Running with {props.mode}. This page is a 404 in production.</p>
        </div>
        <div className="flex gap-2">
          <Button tone="secondary" onClick={() => router.refresh()}>Refresh</Button>
          <LinkButton tone="secondary" href="/">Start page</LinkButton>
        </div>
      </header>

      <Section title="Sign in as a demo user" description={<>One click signs you in. Everyone’s password is <code className="font-mono text-ink">{props.password}</code></>}>
        {login.error ? <div className="mb-3"><Notice tone="bad" role="alert">{login.error}</Notice></div> : null}
        {props.orgs.length === 0 ? (
          <EmptyState title="No demo users in this database">Run <code className="font-mono">npm run db:seed</code>, or set SEED_DEMO_DATA=true with the memory store.</EmptyState>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {props.orgs.map((item) => (
              <div key={item.slug} className="rounded-lg border border-line bg-surface p-4">
                <h3 className="mb-3 flex items-center justify-between">{item.name}<Badge>{sentence(item.plan)} plan</Badge></h3>
                <div className="grid grid-cols-2 gap-2">
                  {item.people.map((person) => (
                    <button
                      key={person.email}
                      type="button"
                      disabled={login.pending}
                      onClick={() => void login.run(() => authClient.signIn({ email: person.email, password: props.password }), { refresh: false, onSuccess: () => reloadTo("/app") })}
                      className="rounded-md border border-line-strong px-3 py-2 text-left hover:border-ink disabled:opacity-60"
                    >
                      <span className="block font-medium">{sentence(person.role)}</span>
                      <span className="block truncate text-sm text-muted">{person.email}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        id="mailbox"
        title="Mailbox"
        description="Every email and text the app would have sent."
        actions={props.mailbox.length > 0 ? <Button small tone="secondary" onClick={() => void queue.run(() => apiFetch("/api/dev/mailbox", { method: "DELETE" }))}>Empty mailbox</Button> : undefined}
      >
        {props.mailbox.length === 0 ? (
          <EmptyState title="No messages yet">Sign up, reset a password, or invite someone, then refresh this page.</EmptyState>
        ) : (
          <div className="divide-y divide-line rounded-lg border border-line bg-surface">
            {props.mailbox.map((message, index) => (
              <details key={message.id} open={index === 0}>
                <summary className="flex flex-wrap items-baseline gap-x-4 px-4 py-3">
                  <span className="font-medium">{message.subject}</span>
                  <span className="text-muted">{message.to}</span>
                  <span className="ml-auto text-sm text-muted"><DateText value={message.sentAt} timeZone={timeZone} time /></span>
                </summary>
                <div className="border-t border-line bg-ground/60 px-4 py-4"><Linkified text={message.text} /></div>
              </details>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Outbox"
        description="Emails go out right away. Webhooks wait here for the worker, or for you."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button small tone="secondary" onClick={() => void queue.run(() => apiFetch<{ failNext: number }>("/api/dev/sink", { method: "PATCH", body: { failNext: props.failNext > 0 ? 0 : 3 } }), { onSuccess: ({ failNext }) => toast(failNext ? `The receiver will fail the next ${failNext}` : "The receiver answers normally") })}>
              {props.failNext > 0 ? `Receiver fails next ${props.failNext}: stop` : "Make the receiver fail 3 times"}
            </Button>
            <Button small pending={queue.pending} onClick={() => void queue.run(() => apiFetch<{ claimed: number; delivered: number; retried: number; deadLettered: number }>("/api/dev/outbox/flush", { method: "POST" }), { onSuccess: (r) => toast(r.claimed === 0 ? "Nothing is due" : `${r.delivered} delivered, ${r.retried} to retry, ${r.deadLettered} gave up`) })}>
              Send what is due
            </Button>
          </div>
        }
      >
        {queue.error ? <div className="mb-3"><Notice tone="bad" role="alert">{queue.error}</Notice></div> : null}
        {props.outbox.length === 0 ? (
          <EmptyState title="The outbox is empty">As an Org A admin, add an endpoint under Webhooks that points to the local test receiver, then change a record.</EmptyState>
        ) : (
          <TableFrame label="Outbox">
            <thead><tr><th>Event</th><th>To</th><th>Status</th><th>Attempts</th><th>Next try</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {props.outbox.map((row) => (
                <tr key={row.id}>
                  <td><span className="font-medium">{row.eventType}</span><span className="block text-sm text-muted">{sentence(row.channel)}</span></td>
                  <td className="max-w-64 truncate text-muted">{row.target}</td>
                  <td><StatusBadge status={row.status} />{row.lastError ? <span className="mt-1 block max-w-56 text-sm whitespace-normal text-muted">{row.lastError}</span> : null}</td>
                  <td>{row.attempts} of {row.maxAttempts}</td>
                  <td className="text-muted">{row.status === "PENDING" ? <DateText value={row.nextAttemptAt} timeZone={timeZone} time /> : "None"}</td>
                  <td className="text-right">{row.replayable ? <Button small tone="quiet" disabled={queue.pending} onClick={() => void queue.run(() => apiFetch(`/api/dev/outbox/${row.id}/replay`, { method: "POST" }), { onSuccess: () => toast("Queued to send again") })}>Replay</Button> : null}</td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
        )}
      </Section>

      <Section
        title="Test receiver"
        description={<>Point an endpoint at <code className="font-mono text-ink">/dev/webhook-sink</code>. It checks each signature as a customer should.</>}
        actions={props.deliveries.length > 0 ? <Button small tone="secondary" onClick={() => void queue.run(() => apiFetch("/api/dev/sink", { method: "DELETE" }))}>Clear</Button> : undefined}
      >
        {props.deliveries.length === 0 ? (
          <EmptyState title="Nothing received yet">Deliveries land here after you send what is due.</EmptyState>
        ) : (
          <div className="divide-y divide-line rounded-lg border border-line bg-surface">
            {props.deliveries.map((delivery) => (
              <details key={delivery.id}>
                <summary className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <span>Signature <StatusBadge status={delivery.signature} /></span>
                  <code className="font-mono text-sm break-all text-muted">{delivery.eventId}</code>
                  <span className="ml-auto text-sm text-muted">Answered {delivery.respondedWith}</span>
                </summary>
                <pre className="overflow-x-auto border-t border-line bg-ground/60 px-4 py-4 font-mono text-[13px] whitespace-pre-wrap break-all">{delivery.body}</pre>
              </details>
            ))}
          </div>
        )}
      </Section>

      <Section title="Payment simulator" description="Signs an event the way mpesa-daraja-kit does and posts it to the real billing route.">
        <div className="rounded-lg border border-line bg-surface p-5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-medium">Workspace
              <select className={`${controlClass} w-auto! text-base font-normal`} value={org} onChange={(event) => setOrg(event.target.value)}>
                {props.orgs.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">Pays for
              <select className={`${controlClass} w-auto! text-base font-normal`} value={plan} onChange={(event) => setPlan(event.target.value)}>
                <option value="STARTER">Starter</option>
                <option value="PRO">Pro</option>
              </select>
            </label>
            <Button pending={billing.pending} onClick={() => simulate("valid")}>Send valid payment</Button>
            <Button tone="secondary" disabled={billing.pending || !lastGood} onClick={() => simulate("valid", lastGood?.eventId)}>Send it again</Button>
            <Button tone="secondary" disabled={billing.pending} onClick={() => simulate("tampered")}>Send tampered</Button>
            <Button tone="secondary" disabled={billing.pending} onClick={() => simulate("underpaid")}>Send underpaid</Button>
          </div>
          {billing.error ? <div className="mt-4"><Notice tone="bad" role="alert">{billing.error}</Notice></div> : null}
          {history.length > 0 ? (
            <ol className="mt-5 grid gap-3" aria-label="Results, newest first">
              {history.map((entry, index) => (
                <li key={`${entry.eventId}-${history.length - index}`} className="border-t border-line pt-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge tone={entry.status === 200 ? "good" : "bad"}>{entry.status}</Badge>
                    {entry.replayed ? <Badge tone="info">Duplicate, no effect</Badge> : null}
                    <code className="font-mono text-sm break-all text-muted">{entry.eventId}</code>
                  </p>
                  <pre className="mt-1.5 font-mono text-[13px] whitespace-pre-wrap break-all">{JSON.stringify(entry.response)}</pre>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </Section>
    </div>
  );
}
