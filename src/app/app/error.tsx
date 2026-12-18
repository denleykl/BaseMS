"use client";

import { ErrorPanel } from "@/components/error-panel";

/** Rendered inside the app shell, so navigation keeps working. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPanel digest={error.digest} reset={reset} />;
}
