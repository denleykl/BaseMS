"use client";

import { Button, LinkButton } from "./ui";

export function ErrorPanel({ digest, reset }: { digest: string | undefined; reset: () => void }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-6 py-10">
      <h1 className="text-2xl">This page did not load</h1>
      <p className="mt-2 max-w-xl text-muted">
        Your data is safe. Try again, and if it keeps happening send support {digest ? <>the code <code className="font-mono">{digest}</code></> : "the time it happened"}.
      </p>
      <div className="mt-5 flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <LinkButton tone="secondary" href="/">Go to the start page</LinkButton>
      </div>
    </div>
  );
}
