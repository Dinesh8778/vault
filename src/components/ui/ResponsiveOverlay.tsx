"use client";

import { useEffect, type ReactNode } from "react";
import { MaterialIcon } from "./MaterialIcon";

export interface ResponsiveOverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

/**
 * Stitch responsive dialog pattern:
 * - Mobile (< md): Bottom sheet anchored to bottom edge
 * - Desktop (>= md): Clean right-aligned drawer with 1px hairline border
 */
export function ResponsiveOverlay({
  open,
  onClose,
  title,
  subtitle,
  children,
}: ResponsiveOverlayProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label={`Close ${title}`}
        onClick={onClose}
        className="fixed inset-0 bg-background/80"
      />

      <div className="relative z-10 w-full md:w-[460px] md:max-w-[92vw] max-h-[92vh] md:max-h-screen md:h-full overflow-y-auto bg-surface border-t md:border-t-0 md:border-l border-border rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-lg">
        <div
          className="w-10 h-1 bg-border rounded-full mx-auto shrink-0 md:hidden"
          aria-hidden="true"
        />

        <div className="flex items-start justify-between gap-md border-b border-border pb-md">
          <div className="flex flex-col gap-xs min-w-0 flex-1">
            <h2 className="font-headline text-headline-md text-on-surface">{title}</h2>
            {subtitle ? (
              <p className="font-body text-body-sm text-text-secondary">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="w-[44px] h-[44px] shrink-0 -mr-xs inline-flex items-center justify-center rounded text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
          >
            <MaterialIcon name="close" size={20} />
          </button>
        </div>

        <div className="flex-1 flex flex-col gap-lg">{children}</div>
      </div>
    </div>
  );
}
