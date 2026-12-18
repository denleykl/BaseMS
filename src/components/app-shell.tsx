"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api-client";
import { reloadTo } from "@/lib/navigation";
import { authClient } from "@/lib/auth-client";
import type { MemberRole } from "@/domain/types";
import { useToast } from "./client";
import { cx } from "./ui";

export interface ShellProps {
  workspace: { id: string; name: string; slug: string };
  workspaces: Array<{ id: string; name: string; role: MemberRole; brandColor: string }>;
  role: MemberRole;
  user: { name: string; email: string };
  unread: number;
  nav: Array<{ href: string; label: string }>;
  showDevLink: boolean;
  children: ReactNode;
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4.5 6 7.5 9 4.5" />
    </svg>
  );
}

const menuPanel = "absolute z-30 mt-1 rounded-lg border border-line bg-surface p-1.5 text-ink shadow-xl";
const menuItem = "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-ink/6";

function WorkspaceSwitcher({ workspace, workspaces, role }: Pick<ShellProps, "workspace" | "workspaces" | "role">) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const router = useRouter();
  const toast = useToast();

  async function choose(id: string) {
    if (id === workspace.id) return setOpen(false);
    setBusy(true);
    try {
      await apiFetch("/api/workspaces/switch", { method: "POST", body: { organizationId: id } });
      setOpen(false);
      router.push("/app");
      router.refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not switch workspace.", "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Workspace: ${workspace.name}. Switch workspace`}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left hover:bg-on-brand/12"
      >
        <span className="min-w-0">
          <span className="block truncate text-lg leading-tight font-semibold">{workspace.name}</span>
          <span data-testid="role-badge" className="mt-1 inline-block rounded-sm bg-on-brand/18 px-1.5 text-[13px]">
            {role.charAt(0) + role.slice(1).toLowerCase()}
          </span>
        </span>
        <Chevron />
      </button>
      {open ? (
        <div className={cx(menuPanel, "inset-x-0")}>
          {workspaces.map((item) => (
            <button key={item.id} type="button" disabled={busy} onClick={() => void choose(item.id)} className={menuItem} aria-current={item.id === workspace.id || undefined}>
              <span aria-hidden className="size-4 shrink-0 rounded-sm" style={{ background: item.brandColor }} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span className="text-sm text-muted">{item.role.charAt(0) + item.role.slice(1).toLowerCase()}</span>
            </button>
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <Link href="/onboarding" className={menuItem}>Create a workspace</Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function UserMenu({ user, showDevLink }: Pick<ShellProps, "user" | "showDevLink">) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const toast = useToast();
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex min-h-10 items-center gap-2 rounded-md px-2.5 hover:bg-ink/6">
        <span className="max-w-40 truncate font-medium">{user.name}</span>
        <Chevron />
      </button>
      {open ? (
        <div className={cx(menuPanel, "right-0 w-64")}>
          <p className="truncate px-2.5 pt-1.5 pb-2 text-sm text-muted">{user.email}</p>
          <Link href="/app/security" className={menuItem} onClick={() => setOpen(false)}>Password and sessions</Link>
          {showDevLink ? <a href="/dev" className={menuItem}>Dev workbench</a> : null}
          <button
            type="button"
            className={menuItem}
            onClick={() => {
              authClient.signOut().then(
                () => reloadTo("/sign-in"),
                (error: unknown) => toast(error instanceof Error ? error.message : "Could not sign out.", "bad"),
              );
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell(props: ShellProps) {
  const { nav, unread, workspace, children } = props;
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const toast = useToast();

  useEffect(() => {
    // Keeps an active session from expiring; pages cannot set cookies while rendering.
    authClient.getSession().catch((error: unknown) => {
      if (error instanceof Error && error.name !== "ApiClientError") toast(error.message, "bad");
    });
  }, [toast]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const isActive = (href: string) => (href === "/app" ? pathname === href : pathname.startsWith(href));

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2">
        Skip to content
      </a>
      {menuOpen ? <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} className="fixed inset-0 z-30 bg-ink/45 lg:hidden" /> : null}
      {/* The rail is the workspace's own colour: which tenant you are in is never in doubt. */}
      <aside
        id="app-menu"
        className={cx(
          "rail wall fixed inset-y-0 left-0 z-40 flex w-68 flex-col gap-4 overflow-y-auto bg-brand p-3 text-on-brand lg:sticky lg:top-0 lg:z-20 lg:h-dvh lg:w-auto",
          menuOpen ? "" : "max-lg:hidden",
        )}
      >
        <WorkspaceSwitcher {...props} />
        <nav aria-label="Workspace" className="grid gap-0.5">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              aria-current={isActive(item.href) ? "page" : undefined}
              className={cx("rounded-md px-3 py-2", isActive(item.href) ? "bg-surface font-semibold text-ink" : "hover:bg-on-brand/12")}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex min-h-14 items-center gap-2 border-b border-line bg-ground px-4 lg:px-8">
          <button type="button" aria-expanded={menuOpen} aria-controls="app-menu" onClick={() => setMenuOpen(true)} className="-ml-2 grid size-10 place-items-center rounded-md hover:bg-ink/6 lg:hidden">
            <span className="sr-only">Open menu</span>
            <svg aria-hidden viewBox="0 0 18 18" className="size-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 5h14M2 9h14M2 13h14" /></svg>
          </button>
          <span className="min-w-0 flex-1 truncate font-semibold lg:invisible">{workspace.name}</span>
          <Link href="/app/notifications" className="relative grid size-10 place-items-center rounded-md hover:bg-ink/6">
            <span className="sr-only">{unread === 0 ? "Notifications" : `Notifications, ${unread} unread`}</span>
            <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5.5 1.5 5.5h-13S5 12 5 8ZM8.2 16.5a2 2 0 0 0 3.6 0" />
            </svg>
            {unread > 0 ? (
              <span aria-hidden data-testid="unread-count" className="absolute top-0.5 right-0.5 grid min-w-4.5 place-items-center rounded-full bg-bad px-1 text-[11px] leading-4.5 font-semibold text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </Link>
          <UserMenu {...props} />
        </header>
        <main id="main" className="mx-auto max-w-6xl px-4 py-7 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
