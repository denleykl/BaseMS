"use client";

import { useState, type CSSProperties } from "react";
import type { Feature } from "@/domain/plans";
import { apiFetch } from "@/lib/api-client";
import { reloadTo } from "@/lib/navigation";
import { brandStyle } from "@/lib/brand";
import { formText, useAction, useToast } from "../client";
import { Button, controlClass, Field, Notice, PageHeader, Panel, Section, TextField } from "../ui";

export function SettingsView({ settings, features, timeZones, currencies, canEdit, canArchive }: {
  settings: { organizationId: string; slug: string; displayName: string; brandColor: string; timezone: string; currency: string; taxIdLabel: string | null };
  features: Array<{ key: Feature; label: string; enabled: boolean; inPlan: boolean; optedOut: boolean }>;
  timeZones: string[];
  currencies: string[];
  canEdit: boolean;
  canArchive: boolean;
}) {
  const path = `/api/workspaces/${settings.organizationId}`;
  const save = useAction();
  const flags = useAction();
  const archive = useAction();
  const toast = useToast();
  const [color, setColor] = useState(settings.brandColor);
  const [confirmSlug, setConfirmSlug] = useState("");
  const canBrand = features.some((feature) => feature.key === "customBranding" && feature.enabled);
  return (
    <>
      <PageHeader title="Settings" description={canEdit ? undefined : "Only owners and admins can change these."} />
      <Section title="Workspace">
        <Panel className="p-5">
          <form method="post"
            className="grid max-w-2xl gap-5 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const next = {
                displayName: formText(form, "displayName"),
                timezone: formText(form, "timezone"),
                currency: formText(form, "currency"),
                taxIdLabel: formText(form, "taxIdLabel") || null,
                ...(canBrand ? { brandColor: color } : {}),
              };
              void save.run(() => apiFetch(`${path}/settings`, { method: "PATCH", body: next }), { onSuccess: () => toast("Settings saved") });
            }}
          >
            <TextField id="displayName" label="Name" required minLength={2} maxLength={80} defaultValue={settings.displayName} disabled={!canEdit} error={save.fields.displayName} />
            <TextField id="slug" label="Address" value={settings.slug} readOnly disabled hint="Set when the workspace was created." />
            <Field label="Time zone" htmlFor="timezone" error={save.fields.timezone} hint="Dates in this workspace use it.">
              <select id="timezone" name="timezone" defaultValue={settings.timezone} disabled={!canEdit} className={controlClass}>
                {[...new Set([settings.timezone, ...timeZones])].map((zone) => <option key={zone}>{zone}</option>)}
              </select>
            </Field>
            <Field label="Currency" htmlFor="currency" error={save.fields.currency}>
              <select id="currency" name="currency" defaultValue={settings.currency} disabled={!canEdit} className={controlClass}>
                {[...new Set([settings.currency, ...currencies])].map((code) => <option key={code}>{code}</option>)}
              </select>
            </Field>
            <TextField id="taxIdLabel" label="Tax ID label (optional)" maxLength={40} defaultValue={settings.taxIdLabel ?? ""} placeholder="KRA PIN" disabled={!canEdit} hint="What to call a customer's tax number on documents." error={save.fields.taxIdLabel} />
            <Field label="Workspace colour" htmlFor="brandColor" error={save.fields.brandColor} hint={canBrand ? "Fills the menu, so people can tell workspaces apart." : "Custom branding is not part of this plan."}>
              <div className="flex gap-2">
                <input type="color" id="brandColor" value={color} disabled={!canEdit || !canBrand} onChange={(event) => setColor(event.target.value.toUpperCase())} className="h-10 w-14 rounded-md border border-line-strong bg-surface p-1 disabled:opacity-50" />
                <span style={brandStyle(color) as CSSProperties} className="flex flex-1 items-center rounded-md bg-brand px-3 font-medium text-on-brand">{color}</span>
              </div>
            </Field>
            {save.error ? <div className="sm:col-span-2"><Notice tone="bad" role="alert">{save.error}</Notice></div> : null}
            {canEdit ? <div className="sm:col-span-2"><Button type="submit" pending={save.pending}>Save settings</Button></div> : null}
          </form>
        </Panel>
      </Section>
      <Section title="Features" description="Turn off what this workspace does not need. Features outside your plan need an upgrade.">
        {flags.error ? <div className="mb-3"><Notice tone="bad" role="alert">{flags.error}</Notice></div> : null}
        <Panel>
          <ul className="divide-y divide-line">
            {features.map((feature) => (
              <li key={feature.key}>
                <label className="flex items-center justify-between gap-4 px-5 py-3.5">
                  <span>{feature.label}{feature.inPlan ? null : <span className="block text-sm text-muted">Not in your plan</span>}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="size-5 accent-brand"
                    checked={feature.enabled}
                    disabled={!canEdit || !feature.inPlan || flags.pending}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      void flags.run(() => apiFetch(`${path}/settings`, { method: "PATCH", body: { featureFlags: { [feature.key]: enabled } } }), {
                        onSuccess: () => toast(`${feature.label} turned ${enabled ? "on" : "off"}`),
                      });
                    }}
                  />
                </label>
              </li>
            ))}
          </ul>
        </Panel>
      </Section>
      {canArchive ? (
        <Section title="Archive this workspace">
          <Panel className="border-bad/50 p-5">
            <p className="max-w-2xl">Everyone loses access right away, and API keys and webhooks stop. The data is kept, but there is no button to bring the workspace back.</p>
            <form method="post"
              className="mt-4 flex max-w-xl flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void archive.run(() => apiFetch(`${path}/archive`, { method: "POST", body: { confirmSlug } }), { refresh: false, onSuccess: () => reloadTo("/app") });
              }}
            >
              <div className="grow basis-56"><TextField id="confirmSlug" label={`Type ${settings.slug} to confirm`} autoComplete="off" value={confirmSlug} onChange={(event) => setConfirmSlug(event.target.value)} /></div>
              <Button type="submit" tone="danger" disabled={confirmSlug !== settings.slug} pending={archive.pending}>Archive workspace</Button>
            </form>
            {archive.error ? <div className="mt-3"><Notice tone="bad" role="alert">{archive.error}</Notice></div> : null}
          </Panel>
        </Section>
      ) : null}
    </>
  );
}
