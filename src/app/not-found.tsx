import { LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-xl content-center px-6">
      <h1 className="text-3xl">This page is not here</h1>
      <p className="mt-2 text-muted">The address may be wrong, or it belongs to a workspace you are not in.</p>
      <div className="mt-6"><LinkButton href="/app">Go to your workspace</LinkButton></div>
    </main>
  );
}
