"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiClientError } from "@/lib/api-client";
import { Button, cx, Notice, type ButtonTone } from "./ui";

interface Toast {
  id: number;
  text: string;
  tone: "good" | "bad";
}
const ToastContext = createContext<(text: string, tone?: Toast["tone"]) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((text: string, tone: Toast["tone"] = "good") => {
    nextId.current += 1;
    const id = nextId.current;
    setToasts((current) => [...current.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 5_000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 grid justify-items-end gap-2">
        {toasts.map((toast) => (
          <p key={toast.id} className={cx("max-w-sm rounded-md px-4 py-3 text-white shadow-lg", toast.tone === "bad" ? "bg-bad" : "bg-ink")}>
            {toast.text}
          </p>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export interface ActionState {
  pending: boolean;
  error: string | null;
  fields: Readonly<Record<string, string>>;
}

/** Runs one request at a time, keeps its error, and refreshes server data on success. */
export function useAction() {
  const router = useRouter();
  const [state, setState] = useState<ActionState>({ pending: false, error: null, fields: {} });
  const run = useCallback(
    async <T,>(work: () => Promise<T>, options: { refresh?: boolean; onSuccess?: (result: T) => void } = {}): Promise<void> => {
      setState({ pending: true, error: null, fields: {} });
      try {
        const result = await work();
        setState({ pending: false, error: null, fields: {} });
        if (options.refresh !== false) router.refresh();
        options.onSuccess?.(result);
      } catch (error) {
        setState({
          pending: false,
          error: error instanceof Error ? error.message : "Something went wrong. Try again.",
          fields: error instanceof ApiClientError ? error.fields : {},
        });
      }
    },
    [router],
  );
  const reset = useCallback(() => setState({ pending: false, error: null, fields: {} }), []);
  return useMemo(() => ({ ...state, run, reset }), [state, run, reset]);
}

/** Native <dialog>: focus trap, Escape, and inert background come from the browser. */
export function Modal({
  open,
  onClose,
  title,
  children,
  variant = "modal",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  variant?: "modal" | "drawer" | "wide";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      className={cx(
        "bg-surface text-ink p-0",
        variant === "drawer"
          ? "drawer fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-lg"
          : cx("m-auto w-[calc(100%-2rem)] rounded-lg", variant === "wide" ? "max-w-3xl" : "max-w-lg"),
      )}
    >
      {open ? (
        <div className={cx("flex flex-col", variant === "drawer" ? "h-full" : "max-h-[85dvh]")}>
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3.5">
            <h2 className="text-lg">{title}</h2>
            <button type="button" onClick={onClose} className="-mr-1 rounded-md p-1.5 text-muted hover:bg-ink/6 hover:text-ink">
              <span className="sr-only">Close</span>
              <svg aria-hidden viewBox="0 0 16 16" className="size-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 3l10 10M13 3L3 13" />
              </svg>
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}

/** A button that asks before doing something hard to undo. */
export function ConfirmButton({
  label,
  title,
  body,
  confirmLabel,
  onConfirm,
  done,
  tone = "secondary",
  confirmTone = "danger",
  small = true,
}: {
  label: string;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<unknown>;
  done: string;
  tone?: ButtonTone;
  confirmTone?: ButtonTone;
  small?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const toast = useToast();
  const close = () => {
    setOpen(false);
    action.reset();
  };
  return (
    <>
      <Button tone={tone} small={small} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal open={open} onClose={close} title={title}>
        <div className="text-muted">{body}</div>
        {action.error ? <div className="mt-4"><Notice tone="bad" role="alert">{action.error}</Notice></div> : null}
        <div className="mt-6 flex justify-end gap-2">
          <Button tone="secondary" onClick={close}>Cancel</Button>
          <Button
            tone={confirmTone}
            pending={action.pending}
            onClick={() => void action.run(onConfirm, { onSuccess: () => { close(); toast(done); } })}
          >
            {confirmLabel}
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  return (
    <Button
      tone="secondary"
      onClick={() => {
        navigator.clipboard.writeText(value).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2_000);
          },
          () => toast("Copying is blocked here. Select the text and copy it yourself.", "bad"),
        );
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}

/** Shown exactly once, right after creation. */
export function SecretReveal({ secret, children, onDone }: { secret: string; children: ReactNode; onDone: () => void }) {
  return (
    <div className="grid gap-4">
      <Notice tone="warn">{children}</Notice>
      <div className="flex flex-wrap gap-2">
        <code data-testid="secret" className="min-w-0 flex-1 basis-60 rounded-md bg-ink px-3 py-2.5 font-mono text-sm break-all text-white select-all">{secret}</code>
        <CopyButton value={secret} />
      </div>
      <div className="flex justify-end">
        <Button onClick={onDone}>I have stored it</Button>
      </div>
    </div>
  );
}

export const formText = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
