import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { formatCount, formatDate, formatDateTime } from "@/lib/format";

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

const BUTTON = {
  primary: "bg-brand text-on-brand border-brand hover:brightness-110",
  secondary: "bg-surface text-ink border-line-strong hover:border-ink",
  danger: "bg-bad text-white border-bad hover:brightness-110",
  quiet: "border-transparent text-ink hover:bg-ink/6",
} as const;
export type ButtonTone = keyof typeof BUTTON;

export const buttonClass = (tone: ButtonTone = "primary", small = false) =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-md border font-medium whitespace-nowrap transition-[filter,border-color,background-color] disabled:cursor-not-allowed disabled:opacity-55",
    small ? "min-h-8 px-2.5 text-sm" : "min-h-10 px-4",
    BUTTON[tone],
  );

export function Button({
  tone = "primary",
  small = false,
  pending = false,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: ComponentProps<"button"> & { tone?: ButtonTone; small?: boolean; pending?: boolean }) {
  return (
    <button type={type} disabled={disabled || pending} aria-busy={pending || undefined} className={cx(buttonClass(tone, small), className)} {...rest}>
      {pending ? <span aria-hidden className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" /> : null}
      {children}
    </button>
  );
}

export function LinkButton({ tone = "primary", small, className, ...rest }: ComponentProps<typeof Link> & { tone?: ButtonTone; small?: boolean }) {
  return <Link className={cx(buttonClass(tone, small), className as string | undefined)} {...rest} />;
}

export const controlClass =
  "w-full min-h-10 rounded-md border border-line-strong bg-surface px-3 py-2 text-ink placeholder:text-muted/80 disabled:bg-ground disabled:text-muted aria-invalid:border-bad";

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={htmlFor} className="font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-note`} className="text-sm text-bad">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-note`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  hint,
  error,
  id,
  ...rest
}: ComponentProps<"input"> & { label: string; hint?: ReactNode; error?: string | undefined; id: string }) {
  return (
    <Field label={label} hint={hint} error={error} htmlFor={id}>
      <input id={id} name={id} className={controlClass} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-note` : undefined} {...rest} />
    </Field>
  );
}

const TONES = {
  neutral: "bg-ink/8 text-ink",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-info-soft text-info",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-sm px-1.5 py-0.5 text-[13px] font-medium whitespace-nowrap", TONES[tone])}>{children}</span>;
}

const STATUS_TONE: Readonly<Record<string, Tone>> = {
  ACTIVE: "good", DELIVERED: "good", PROCESSED: "good", active: "good", valid: "good",
  DRAFT: "neutral", ARCHIVED: "neutral", IGNORED: "neutral", revoked: "neutral", unchecked: "neutral",
  PENDING: "info", PROCESSING: "info", TRIALING: "info",
  PAST_DUE: "warn", EXPIRED: "warn", expired: "warn",
  CANCELLED: "bad", DEAD_LETTER: "bad", REJECTED: "bad", invalid: "bad",
};
export function StatusBadge({ status }: { status: string }) {
  const text = status.toLowerCase().replaceAll("_", " ");
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{text.charAt(0).toUpperCase() + text.slice(1)}</Badge>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="max-w-2xl">
        <h1 className="text-[28px] leading-tight">{title}</h1>
        {description ? <p className="mt-1 text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, description, actions, children, id }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="mb-10" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-lg">{title}</h2>
          {description ? <p className="text-sm text-muted">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-lg border border-line bg-surface", className)}>{children}</div>;
}

/** Scrolls sideways on its own, so a wide table never widens the page. */
export function TableFrame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-max border-collapse text-left [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td:first-child]:pl-4 [&_th:first-child]:pl-4 [&_td:last-child]:pr-4 [&_td]:py-2.5 [&_td]:align-middle [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-sm [&_th]:font-medium [&_th]:text-muted">
        {children}
      </table>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong px-6 py-10">
      <p className="text-lg font-semibold">{title}</p>
      <div className="mt-1 max-w-xl text-muted">{children}</div>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", children, role }: { tone?: Tone; children: ReactNode; role?: "alert" | "status" }) {
  return (
    <div role={role} className={cx("rounded-md px-4 py-3", TONES[tone])}>
      {children}
    </div>
  );
}

export function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const ratio = limit === null ? 0 : limit === 0 ? (used > 0 ? 1 : 0) : Math.min(1, used / limit);
  const value = limit === null ? `${formatCount(used)}, no limit` : limit === 0 ? "Not in plan" : `${formatCount(used)} of ${formatCount(limit)}`;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <span>{label}</span>
        <span className="text-sm text-muted">{value}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit ?? used}
        aria-valuenow={used}
        aria-valuetext={value}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink/10"
      >
        <div className={cx("h-full", ratio >= 1 ? "bg-bad" : ratio >= 0.8 ? "bg-[#c98411]" : "bg-brand")} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

export function DateText({ value, timeZone, time = false }: { value: Date | string; timeZone: string; time?: boolean }) {
  return (
    <time dateTime={new Date(value).toISOString()} className="whitespace-nowrap" suppressHydrationWarning>
      {time ? formatDateTime(value, timeZone) : formatDate(value, timeZone)}
    </time>
  );
}

export function Pagination({ page, totalPages, total, href }: { page: number; totalPages: number; total: number; href: (page: number) => string }) {
  if (total === 0) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-4 text-sm text-muted">
      <span>
        Page {page} of {totalPages}, {formatCount(total)} {total === 1 ? "row" : "rows"}
      </span>
      <span className="flex gap-2">
        {page > 1 ? <LinkButton tone="secondary" small href={href(page - 1)}>Previous</LinkButton> : null}
        {page < totalPages ? <LinkButton tone="secondary" small href={href(page + 1)}>Next</LinkButton> : null}
      </span>
    </nav>
  );
}

export function NoAccess({ title, role, needs }: { title: string; role: string; needs: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState title={`Your role does not include ${title.toLowerCase()}`} action={<LinkButton tone="secondary" href="/app">Back to overview</LinkButton>}>
        You are {role === "ADMIN" || role === "OWNER" ? "an" : "a"} {role.toLowerCase()} here. Ask an owner to make you {needs} if you need this page.
      </EmptyState>
    </>
  );
}
