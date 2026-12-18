"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { apiFetch } from "@/lib/api-client";
import { useAction, useToast } from "../client";
import { Button, cx, DateText, EmptyState, LinkButton, Notice, PageHeader, Panel } from "../ui";

interface Item {
  id: string;
  title: string;
  body: string;
  linkPath: string | null;
  read: boolean;
  createdAt: Date | string;
}

export function NotificationsView({ organizationId, timeZone, unreadOnly, unreadCount, items, children }: { organizationId: string; timeZone: string; unreadOnly: boolean; unreadCount: number; items: Item[]; children: ReactNode }) {
  const base = `/api/workspaces/${organizationId}/notifications`;
  const action = useAction();
  const toast = useToast();
  return (
    <>
      <PageHeader
        title="Notifications"
        actions={unreadCount > 0 ? <Button tone="secondary" pending={action.pending} onClick={() => void action.run(() => apiFetch(`${base}/read-all`, { method: "POST" }), { onSuccess: () => toast("All marked as read") })}>Mark all as read</Button> : undefined}
      />
      <div className="mb-4 flex gap-2">
        <LinkButton small tone={unreadOnly ? "secondary" : "primary"} aria-current={unreadOnly ? undefined : "page"} href="/app/notifications">All</LinkButton>
        <LinkButton small tone={unreadOnly ? "primary" : "secondary"} aria-current={unreadOnly ? "page" : undefined} href="/app/notifications?unread=1">Unread ({unreadCount})</LinkButton>
      </div>
      {action.error ? <div className="mb-4"><Notice tone="bad" role="alert">{action.error}</Notice></div> : null}
      {items.length === 0 ? (
        <EmptyState title={unreadOnly ? "You are up to date" : "No notifications yet"}>We tell you here when your role changes, someone joins, a payment arrives, or a webhook fails.</EmptyState>
      ) : (
        <Panel>
          <ul className="divide-y divide-line">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3.5">
                <span aria-hidden className={cx("mt-2 size-2 shrink-0 rounded-full", item.read ? "bg-transparent" : "bg-brand")} />
                <div className="min-w-0 flex-1 basis-56">
                  <p className={item.read ? "" : "font-semibold"}>{item.read ? null : <span className="sr-only">Unread: </span>}{item.title}</p>
                  <p className="text-muted">{item.body}</p>
                  <p className="mt-0.5 text-sm text-muted"><DateText value={item.createdAt} timeZone={timeZone} time /></p>
                </div>
                <span className="flex gap-1">
                  {item.linkPath ? <Link className="rounded-md px-2.5 py-1 text-sm font-medium underline underline-offset-3" href={item.linkPath}>Open</Link> : null}
                  {item.read ? null : <Button small tone="quiet" disabled={action.pending} onClick={() => void action.run(() => apiFetch(`${base}/${item.id}/read`, { method: "PATCH" }))}>Mark as read</Button>}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {children}
    </>
  );
}
