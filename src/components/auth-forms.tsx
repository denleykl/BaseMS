"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { apiFetch } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { reloadTo as go } from "@/lib/navigation";
import { formText, useAction } from "./client";
import { Button, LinkButton, Notice, TextField } from "./ui";

// Forms here use method="post" so that a submit before hydration cannot put a password in the URL.
const PASSWORD_HINT = "At least 10 characters. A short sentence works well.";
const withNext = (path: string, next: string) => (next === "/app" ? path : `${path}?next=${encodeURIComponent(next)}`);

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="text-3xl">{title}</h1>
      {children ? <p className="mt-2 text-muted">{children}</p> : null}
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  return message ? <Notice tone="bad" role="alert">{message}</Notice> : null;
}

function DevMailboxHint({ show }: { show: boolean }) {
  return show ? (
    <p className="mt-6 text-sm text-muted">
      Running locally: emails are captured in the <a className="font-medium text-ink underline underline-offset-3" href="/dev#mailbox">dev mailbox</a>.
    </p>
  ) : null;
}

function GoogleButton({ next }: { next: string }) {
  const action = useAction();
  return (
    <div className="mb-6 grid gap-3">
      <Button tone="secondary" pending={action.pending} onClick={() => void action.run(() => authClient.signInWithGoogle(next), { refresh: false })}>
        Continue with Google
      </Button>
      <FormError message={action.error} />
      <p className="text-center text-sm text-muted">or use your email</p>
    </div>
  );
}

function CheckInbox({ email, next, dev }: { email: string; next: string; dev: boolean }) {
  const action = useAction();
  const [sent, setSent] = useState(false);
  return (
    <>
      <Heading title="Check your inbox">
        We sent a link to <strong className="text-ink">{email}</strong>. Open it to verify your address. It works for one hour.
      </Heading>
      <FormError message={action.error} />
      <Button
        tone="secondary"
        pending={action.pending}
        disabled={sent}
        onClick={() => void action.run(() => authClient.resendVerification(email, next), { refresh: false, onSuccess: () => setSent(true) })}
      >
        {sent ? "Sent again" : "Send it again"}
      </Button>
      <DevMailboxHint show={dev} />
    </>
  );
}

export function SignInForm({ next, google, dev, lockedEmail }: { next: string; google: boolean; dev: boolean; lockedEmail?: string }) {
  const action = useAction();
  const [email, setEmail] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const address = formText(form, "email");
    setEmail(address);
    setUnverified(false);
    void action.run(
      async () => {
        try {
          await authClient.signIn({ email: address, password: String(form.get("password") ?? "") });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "EMAIL_NOT_VERIFIED") {
            setUnverified(true);
            await authClient.resendVerification(address, next);
            return false;
          }
          throw error;
        }
        return true;
      },
      { refresh: false, onSuccess: (signedIn) => { if (signedIn) go(next); } },
    );
  }

  if (unverified && email && !action.pending) return <CheckInbox email={email} next={next} dev={dev} />;
  return (
    <>
      {lockedEmail ? null : <Heading title="Sign in" />}
      {google ? <GoogleButton next={next} /> : null}
      <form method="post" onSubmit={submit} className="grid gap-5">
        <TextField id="email" label="Email" type="email" autoComplete="email" required defaultValue={lockedEmail} error={action.fields.email} />
        <TextField id="password" label="Password" type="password" autoComplete="current-password" required error={action.fields.password} />
        <FormError message={action.error} />
        <Button type="submit" pending={action.pending}>Sign in</Button>
      </form>
      <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-muted">
        <Link className="underline underline-offset-3" href="/forgot-password">Forgot your password?</Link>
        {lockedEmail ? null : <Link className="underline underline-offset-3" href={withNext("/sign-up", next)}>Create an account</Link>}
      </p>
      {dev ? (
        <p className="mt-6 text-sm text-muted">
          Running locally: sign in as a seeded user from the <a className="font-medium text-ink underline underline-offset-3" href="/dev">dev workbench</a>.
        </p>
      ) : null}
    </>
  );
}

export function SignUpForm({ next, google, dev, lockedEmail }: { next: string; google: boolean; dev: boolean; lockedEmail?: string }) {
  const action = useAction();
  const [sentTo, setSentTo] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = lockedEmail ?? formText(form, "email");
    void action.run(
      async () => {
        await authClient.signUp({ name: formText(form, "name"), email, password: String(form.get("password") ?? ""), callbackURL: next });
        return (await authClient.getSession()) !== null;
      },
      { refresh: false, onSuccess: (signedIn) => (signedIn ? go(next) : setSentTo(email)) },
    );
  }

  if (sentTo) return <CheckInbox email={sentTo} next={next} dev={dev} />;
  return (
    <>
      {lockedEmail ? null : <Heading title="Create your account" />}
      {google ? <GoogleButton next={next} /> : null}
      <form method="post" onSubmit={submit} className="grid gap-5">
        <TextField id="name" label="Your name" autoComplete="name" required maxLength={80} error={action.fields.name} />
        <TextField id="email" label="Email" type="email" autoComplete="email" required defaultValue={lockedEmail} readOnly={lockedEmail !== undefined} error={action.fields.email} hint={lockedEmail ? "Your invitation was sent to this address." : undefined} />
        <TextField id="password" label="Password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint={PASSWORD_HINT} error={action.fields.password} />
        <FormError message={action.error} />
        <Button type="submit" pending={action.pending}>Create account</Button>
      </form>
      {lockedEmail ? null : (
        <p className="mt-6 text-muted">
          Already have an account? <Link className="underline underline-offset-3" href={withNext("/sign-in", next)}>Sign in</Link>
        </p>
      )}
    </>
  );
}

export function ForgotPasswordForm({ dev }: { dev: boolean }) {
  const action = useAction();
  const [sentTo, setSentTo] = useState<string | null>(null);
  if (sentTo)
    return (
      <>
        <Heading title="Check your inbox">
          If <strong className="text-ink">{sentTo}</strong> has an account, a reset link is on its way. It works for one hour.
        </Heading>
        <DevMailboxHint show={dev} />
      </>
    );
  return (
    <>
      <Heading title="Reset your password">Enter your email and we will send you a link.</Heading>
      <form method="post"
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const email = formText(new FormData(event.currentTarget), "email");
          void action.run(() => authClient.requestPasswordReset(email), { refresh: false, onSuccess: () => setSentTo(email) });
        }}
      >
        <TextField id="email" label="Email" type="email" autoComplete="email" required error={action.fields.email} />
        <FormError message={action.error} />
        <Button type="submit" pending={action.pending}>Send reset link</Button>
      </form>
      <p className="mt-6"><Link className="text-muted underline underline-offset-3" href="/sign-in">Back to sign in</Link></p>
    </>
  );
}

export function ResetPasswordForm({ token }: { token: string | null }) {
  const action = useAction();
  const [done, setDone] = useState(false);
  if (!token)
    return (
      <>
        <Heading title="This link is incomplete">Open the link from the email again, or ask for a new one.</Heading>
        <LinkButton href="/forgot-password">Send a new link</LinkButton>
      </>
    );
  if (done)
    return (
      <>
        <Heading title="Password changed">Every device was signed out. Sign in with your new password.</Heading>
        <LinkButton href="/sign-in">Sign in</LinkButton>
      </>
    );
  return (
    <>
      <Heading title="Choose a new password" />
      <form method="post"
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const password = String(new FormData(event.currentTarget).get("password") ?? "");
          void action.run(() => authClient.resetPassword(token, password), { refresh: false, onSuccess: () => setDone(true) });
        }}
      >
        <TextField id="password" label="New password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint={PASSWORD_HINT} error={action.fields.newPassword} />
        <FormError message={action.error} />
        <Button type="submit" pending={action.pending}>Change password</Button>
      </form>
    </>
  );
}

/** Verifies on a click, not on load, so a mail scanner opening the link cannot use it up. */
export function VerifyEmailPanel({ token, next }: { token: string | null; next: string }) {
  const action = useAction();
  if (!token)
    return (
      <>
        <Heading title="Verify your email">Open the link in the email we sent you. If it has expired, sign in and we will send another.</Heading>
        <LinkButton href="/sign-in">Sign in</LinkButton>
      </>
    );
  return (
    <>
      <Heading title="Verify your email">One click confirms your address and signs you in.</Heading>
      <div className="grid justify-items-start gap-5">
        <FormError message={action.error} />
        {action.error ? (
          <LinkButton href="/sign-in">Sign in for a new link</LinkButton>
        ) : (
          <Button pending={action.pending} onClick={() => void action.run(() => authClient.verifyEmail(token), { refresh: false, onSuccess: () => go(next) })}>
            Verify and continue
          </Button>
        )}
      </div>
    </>
  );
}

export function AcceptInvitation({ token, workspaceName, email, role, signedInAs, dev }: { token: string; workspaceName: string; email: string; role: string; signedInAs: string | null; dev: boolean }) {
  const action = useAction();
  const here = `/invite/${token}`;
  const [mode, setMode] = useState<"sign-up" | "sign-in">("sign-up");
  const intro = (
    <div className="mb-8">
      <h1 className="text-3xl">Join {workspaceName}</h1>
      <p className="mt-2 text-muted">You were invited as {role.toLowerCase()}, at <strong className="text-ink">{email}</strong>.</p>
    </div>
  );
  if (signedInAs === email)
    return (
      <>
        {intro}
        <div className="grid justify-items-start gap-5">
          <FormError message={action.error} />
          <Button pending={action.pending} onClick={() => void action.run(() => apiFetch("/api/invitations/accept", { method: "POST", body: { token } }), { refresh: false, onSuccess: () => go("/app") })}>
            Join workspace
          </Button>
        </div>
      </>
    );
  if (signedInAs)
    return (
      <>
        {intro}
        <Notice tone="warn">You are signed in as {signedInAs}. Sign out, then open this link again with the invited address.</Notice>
        <div className="mt-5"><Button tone="secondary" onClick={() => void action.run(() => authClient.signOut(), { refresh: false, onSuccess: () => go(here) })} pending={action.pending}>Sign out</Button></div>
      </>
    );
  return (
    <>
      {intro}
      <div className="mb-8 flex gap-2" role="group" aria-label="Do you have an account?">
        <Button small tone={mode === "sign-up" ? "primary" : "secondary"} aria-pressed={mode === "sign-up"} onClick={() => setMode("sign-up")}>I am new here</Button>
        <Button small tone={mode === "sign-in" ? "primary" : "secondary"} aria-pressed={mode === "sign-in"} onClick={() => setMode("sign-in")}>I have an account</Button>
      </div>
      {mode === "sign-up" ? <SignUpForm next={here} google={false} dev={dev} lockedEmail={email} /> : <SignInForm next={here} google={false} dev={dev} lockedEmail={email} />}
    </>
  );
}

export function OnboardingForm({ hasWorkspaces }: { hasWorkspaces: boolean }) {
  const action = useAction();
  return (
    <>
      <Heading title={hasWorkspaces ? "Create another workspace" : "Create your workspace"}>
        A workspace holds one team and its data. Nothing is shared between workspaces.
      </Heading>
      <form method="post"
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const slug = formText(form, "slug");
          void action.run(
            () => apiFetch("/api/workspaces", { method: "POST", body: { name: formText(form, "name"), ...(slug ? { slug } : {}) } }),
            { refresh: false, onSuccess: () => go("/app") },
          );
        }}
      >
        <TextField id="name" label="Workspace name" required minLength={2} maxLength={80} autoComplete="organization" error={action.fields.name} />
        <TextField id="slug" label="Address (optional)" placeholder="acme-supplies" maxLength={48} error={action.fields.slug} hint="Lowercase letters, numbers, and hyphens. We pick one from the name if you leave this empty." />
        <FormError message={action.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={action.pending}>Create workspace</Button>
          {hasWorkspaces ? <LinkButton tone="quiet" href="/app">Cancel</LinkButton> : null}
        </div>
      </form>
    </>
  );
}
