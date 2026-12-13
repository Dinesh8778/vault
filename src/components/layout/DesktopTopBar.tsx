"use client";

import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { MonthSelector } from "./MonthSelector";

export interface DesktopTopBarProps {
  month?: string;
  monthLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  onQuickAdd?: () => void;
  onLockVault: () => void;
  locking?: boolean;
}

export function DesktopTopBar({
  month,
  monthLabel,
  onMonthChange,
  onQuickAdd,
  onLockVault,
  locking = false,
}: DesktopTopBarProps) {
  return (
    <header className="hidden md:flex shrink-0 h-[64px] border-b border-border bg-background px-xl items-center justify-between gap-lg sticky top-0 z-20">
      <div className="flex items-center gap-md">
        <MonthSelector
          month={month}
          label={monthLabel}
          onMonthChange={onMonthChange}
          variant="desktop"
        />

        <Badge variant="info">LEDGER</Badge>
      </div>

      <div className="flex items-center gap-sm shrink-0">
        <button
          type="button"
          onClick={onQuickAdd}
          className="inline-flex items-center justify-center gap-xs bg-primary text-on-primary border border-primary font-body text-label-md font-semibold px-md h-[44px] rounded hover:bg-primary-dark active:scale-[0.99] transition-colors duration-state-change whitespace-nowrap shrink-0 leading-none box-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
        >
          <MaterialIcon name="add" size={18} />
          <span>Quick Add</span>
        </button>

        <ThemeToggle variant="topbar" />

        <button
          type="button"
          onClick={onLockVault}
          disabled={locking}
          aria-label="Lock VAULT"
          title="Lock VAULT"
          className="w-[44px] h-[44px] shrink-0 rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover inline-flex items-center justify-center leading-none box-border transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
        >
          <MaterialIcon name="lock" size={18} />
        </button>
      </div>
    </header>
  );
}
