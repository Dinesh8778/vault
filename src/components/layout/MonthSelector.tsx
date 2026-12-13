"use client";

import { useRef } from "react";
import { MaterialIcon } from "@/components/ui/MaterialIcon";

export interface MonthSelectorProps {
  month?: string;
  label: string;
  onMonthChange?: (nextMonth: string) => void;
  variant: "desktop" | "mobile";
}

export function MonthSelector({
  month,
  label,
  onMonthChange,
  variant,
}: MonthSelectorProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const isDesktop = variant === "desktop";
  const baseClass = isDesktop
    ? "relative inline-flex items-center gap-sm bg-surface border border-border rounded px-md h-[44px] text-body-sm text-on-surface whitespace-nowrap box-border"
    : "relative inline-flex items-center gap-xs bg-surface-raised border border-border rounded px-sm h-[44px] text-body-sm text-on-surface whitespace-nowrap box-border";

  function openPicker() {
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
      } catch {
        // Fallback: native input click/focus handles browsers that disallow showPicker.
      }
    }
  }

  if (!onMonthChange || !month) {
    return (
      <div className={baseClass}>
        {isDesktop && (
          <MaterialIcon
            name="calendar_month"
            size={16}
            className="text-text-secondary shrink-0 pointer-events-none"
          />
        )}
        <span className="font-label text-label-md whitespace-nowrap pointer-events-none">
          {label}
        </span>
      </div>
    );
  }

  return (
    <label
      className={`${baseClass} hover:bg-surface-hover transition-colors duration-state-change cursor-pointer select-none focus-within:outline focus-within:outline-2 focus-within:outline-strong-accent focus-within:outline-offset-2`}
    >
      {isDesktop && (
        <MaterialIcon
          name="calendar_month"
          size={16}
          className="text-text-secondary shrink-0 pointer-events-none"
        />
      )}
      <span className="font-label text-label-md whitespace-nowrap pointer-events-none">
        {label}
      </span>
      <MaterialIcon
        name="expand_more"
        size={16}
        className="text-text-secondary shrink-0 pointer-events-none"
      />
      <input
        ref={inputRef}
        type="month"
        value={month}
        aria-label="Filter by month"
        onChange={(e) => {
          if (e.target.value) onMonthChange(e.target.value);
        }}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPicker();
          }
        }}
        className="vault-month-input absolute inset-0 z-10 w-full h-full min-h-[44px] m-0 p-0 border-0 opacity-0 cursor-pointer"
      />
    </label>
  );
}
