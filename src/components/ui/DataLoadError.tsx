"use client";

import { Button } from "./Button";

export function DataLoadError({ page, onRetry }: { page: string; onRetry?: () => void }) {
  return (
    <section role="alert" className="bg-surface border border-border rounded-lg p-xl flex flex-col items-start gap-md">
      <h1 className="font-headline text-headline-md">Could not load {page}</h1>
      <p>The request failed. Retry to load your data. If this continues, check the server logs.</p>
      <Button onClick={onRetry ?? (() => window.location.reload())}>Retry</Button>
    </section>
  );
}
