"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export interface MobileTopBarProps {
  month?: string;
  monthShortLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  onLockVault: () => void;
  locking?: boolean;
}

export function MobileTopBar({
  month,
  monthShortLabel,
  onMonthChange,
  onLockVault,
  locking = false,
}: MobileTopBarProps) {
  return (
    <header className="sticky top-0 z-20 bg-background border-b border-border px-md py-md flex md:hidden items-center justify-between gap-xs">
      <div className="flex items-center gap-xs shrink-0">
        <Link
          href="/"
          prefetch={false}
          aria-label="Go to VAULT overview"
          className="inline-flex items-center min-h-[44px] min-w-[44px] px-xs -mx-xs rounded font-headline text-headline-md text-on-background tracking-tight hover:text-strong-accent hover:bg-surface-hover transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
        >
          VAULT
        </Link>
        <Badge variant="info">INR</Badge>
      </div>

      <div className="flex items-center gap-xs shrink-0">
        {onMonthChange && month ? (
          <label className="relative inline-flex items-center gap-xs bg-surface-raised border border-border rounded px-sm h-[44px] text-body-sm text-on-surface cursor-pointer whitespace-nowrap box-border">
            <span className="font-label text-label-md whitespace-nowrap">{monthShortLabel}</span>
            <input
              type="month"
              value={month}
              aria-label="Filter by month"
              onChange={(e) => {
                if (e.target.value) onMonthChange(e.target.value);
              }}
              className="absolute inset-0 w-full h-full min-h-[44px] opacity-0 cursor-pointer"
            />
            <MaterialIcon name="expand_more" size={16} className="text-text-secondary shrink-0" />
          </label>
        ) : (
          <div className="inline-flex items-center gap-xs bg-surface-raised border border-border rounded px-sm h-[44px] text-body-sm text-on-surface whitespace-nowrap box-border">
            <span className="font-label text-label-md whitespace-nowrap">{monthShortLabel}</span>
          </div>
        )}

        <ThemeToggle variant="icon" />

        <button
          type="button"
          onClick={onLockVault}
          disabled={locking}
          aria-label="Lock VAULT"
          className="w-[44px] h-[44px] shrink-0 rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover inline-flex items-center justify-center leading-none box-border transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
        >
          <MaterialIcon name="lock" size={18} />
        </button>
      </div>
    </header>
  );
}
