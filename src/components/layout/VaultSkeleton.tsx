export function VaultSkeleton({ page }: { page: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={`Loading ${page}`} className="flex flex-col gap-xl">
      <div className="h-8 w-44 rounded bg-surface-raised motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-lg">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-surface border border-border rounded-lg p-lg space-y-3">
            <div className="h-3 w-1/3 bg-surface-raised rounded" />
            <div className="h-6 w-2/3 bg-surface-raised rounded motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      <div className="bg-surface border border-border rounded-lg px-lg divide-y divide-border">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex justify-between gap-lg py-lg motion-safe:animate-pulse">
            <div className="h-4 w-2/5 rounded bg-surface-raised" />
            <div className="h-4 w-1/5 rounded bg-surface-raised" />
          </div>
        ))}
      </div>
    </div>
  );
}
