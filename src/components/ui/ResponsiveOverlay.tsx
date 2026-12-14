"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { MaterialIcon } from "./MaterialIcon";

export interface ResponsiveOverlayProps {
  open: boolean;
  onClose: () => void;
  onBackdropClick?: () => void;
  variant?: "drawer" | "modal";
  scrollableBody?: boolean;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * Stitch responsive dialog pattern:
 * - Mobile (< md): Bottom sheet anchored to bottom edge
 * - Desktop (>= md):
 *   - "drawer": right-aligned drawer with 1px hairline border
 *   - "modal": centered popup modal (~560px max-w, ~85vh max-h)
 */
export function ResponsiveOverlay({
  open,
  onClose,
  onBackdropClick,
  variant = "drawer",
  scrollableBody = true,
  title,
  subtitle,
  children,
}: ResponsiveOverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Lock background scroll while overlay is open
  useEffect(() => {
    if (!open) return;

    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const mainScrollEl = document.querySelector<HTMLElement>(
      '[data-main-scroll="true"]'
    );
    const prevMainOverflow = mainScrollEl ? mainScrollEl.style.overflowY : "";
    if (mainScrollEl) {
      mainScrollEl.style.overflowY = "hidden";
    }

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      if (mainScrollEl) {
        mainScrollEl.style.overflowY = prevMainOverflow;
      }
    };
  }, [open]);

  // Escape handling, focus trapping, and restoring focus on close
  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    function getFocusable(): HTMLElement[] {
      if (!panelRef.current) return [];
      return Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    }

    // Ensure focus starts inside the dialog if nothing inside it is already focused
    const rafId = window.requestAnimationFrame(() => {
      if (
        panelRef.current &&
        !panelRef.current.contains(document.activeElement)
      ) {
        const focusables = getFocusable();
        focusables[0]?.focus();
      }
    });

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }

      if (event.key === "Tab" && panelRef.current) {
        const focusables = getFocusable();
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (!active || !panelRef.current.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }

        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  const isModal = variant === "modal";

  return (
    <div
      className={
        isModal
          ? "fixed inset-0 z-50 flex items-end md:items-center md:justify-center md:p-lg"
          : "fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end"
      }
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${title} backdrop`}
        onClick={onBackdropClick ?? onClose}
        className="fixed inset-0 bg-background/80 backdrop-blur-[1px]"
      />

      <div
        ref={panelRef}
        className={
          isModal
            ? "relative z-10 w-full md:w-full md:max-w-[560px] max-h-[92dvh] md:max-h-[85vh] overflow-hidden bg-surface border-t md:border border-border rounded-t-xl md:rounded-xl flex flex-col shadow-2xl"
            : "relative z-10 w-full md:w-[460px] md:max-w-[92vw] max-h-[92dvh] md:max-h-[100dvh] md:h-full overflow-hidden bg-surface border-t md:border-t-0 md:border-l border-border rounded-t-xl md:rounded-none flex flex-col"
        }
      >
        <div className="shrink-0 px-lg pt-md pb-md md:px-xl md:pt-xl flex flex-col gap-md border-b border-border bg-surface">
          <div
            className="w-10 h-1 bg-border rounded-full mx-auto shrink-0 md:hidden"
            aria-hidden="true"
          />

          <div className="flex items-start justify-between gap-md">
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
        </div>

        {scrollableBody ? (
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-lg py-lg pb-2xl md:p-xl flex flex-col gap-lg">
            {children}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
        )}
      </div>
    </div>
  );
}
