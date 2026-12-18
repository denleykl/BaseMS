export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse">
      <div className="h-8 w-56 rounded bg-ink/10" />
      <div className="mt-3 h-4 w-80 max-w-full rounded bg-ink/10" />
      <div className="mt-8 overflow-hidden rounded-lg border border-line bg-surface">
        {Array.from({ length: 7 }, (_, index) => (
          <div key={index} className="flex gap-6 border-t border-line px-4 py-4 first:border-t-0">
            <div className="h-4 w-20 rounded bg-ink/10" />
            <div className="h-4 flex-1 rounded bg-ink/10" />
            <div className="h-4 w-16 rounded bg-ink/10" />
          </div>
        ))}
      </div>
    </div>
  );
}
