"use client";

import { useState } from "react";
import type { MemberRole } from "@/domain/types";
import { cx } from "./ui";

export interface CapabilityGroup {
  name: string;
  items: Array<{ key: string; label: string; roles: MemberRole[] }>;
}

const ROLES: Array<{ role: MemberRole; label: string }> = [
  { role: "OWNER", label: "Owner" },
  { role: "ADMIN", label: "Admin" },
  { role: "MEMBER", label: "Member" },
  { role: "VIEWER", label: "Viewer" },
];

/** Reads the same matrix the server enforces, so this cannot drift from the truth. */
export function PermissionExplorer({ groups }: { groups: CapabilityGroup[] }) {
  const [role, setRole] = useState<MemberRole>("MEMBER");
  const all = groups.flatMap((group) => group.items);
  const allowed = all.filter((item) => item.roles.includes(role)).length;
  return (
    <div className="rounded-lg bg-surface p-5 text-ink sm:p-7">
      <fieldset>
        <legend className="mb-3 text-lg font-semibold">What can each role do?</legend>
        <div className="grid grid-cols-4 gap-1 rounded-md bg-ink/8 p-1">
          {ROLES.map((item) => (
            <label key={item.role} className={cx("rounded-sm py-1.5 text-center font-medium has-focus-visible:outline-2 has-focus-visible:outline-info", role === item.role ? "bg-ink text-white" : "hover:bg-ink/8")}>
              <input type="radio" name="role" value={item.role} checked={role === item.role} onChange={() => setRole(item.role)} className="sr-only" />
              {item.label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mt-4 text-muted" aria-live="polite">
        {allowed} of {all.length} permissions
      </p>
      <div className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {groups.map((group) => (
          <div key={group.name}>
            <h3 className="mb-1.5">{group.name}</h3>
            <ul className="grid gap-1">
              {group.items.map((item) => {
                const on = item.roles.includes(role);
                return (
                  <li key={item.key} className={cx("flex items-center gap-2.5 transition-colors", on ? "" : "text-muted/75")}>
                    <span aria-hidden className={cx("grid size-4 shrink-0 place-items-center rounded-sm transition-colors", on ? "bg-brand text-on-brand" : "border border-line-strong/60")}>
                      {on ? <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2.5 6.5 2.3 2.3 4.7-5.2" /></svg> : null}
                    </span>
                    <span>{item.label}<span className="sr-only">{on ? ", allowed" : ", not allowed"}</span></span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
