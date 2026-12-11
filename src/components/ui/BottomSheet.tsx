"use client";

import { useEffect, type ReactNode } from "react";

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  headerRight?: ReactNode;
  children: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  headerRight,
  children,
}: BottomSheetProps) {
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
      className="fixed inset-0 z-50 flex items-end justify-center md:hidden"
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
      <div className="relative z-10 w-full max-h-[92vh] overflow-y-auto bg-surface border-t border-border rounded-t-xl p-lg pb-2xl flex flex-col gap-md">
        <div className="w-10 h-1 bg-border rounded-full mx-auto shrink-0" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-md text-on-surface">{title}</h2>
          {headerRight}
        </div>
        {children}
      </div>
    </div>
  );
}
