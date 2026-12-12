"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export interface MobileTopBarProps {
  month?: string;
  monthShortLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  ownerInitials: string;
  onLockVault: () => void;
  locking?: boolean;
}

export function MobileTopBar({
  month,
  monthShortLabel,
  onMonthChange,
  ownerInitials,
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
          <label className="relative inline-flex items-center gap-xs bg-surface border border-border rounded px-sm py-sm text-body-sm text-on-surface min-h-[44px] cursor-pointer whitespace-nowrap">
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
          <div className="inline-flex items-center gap-xs bg-surface border border-border rounded px-sm py-sm text-body-sm text-on-surface min-h-[44px] whitespace-nowrap">
            <span className="font-label text-label-md whitespace-nowrap">{monthShortLabel}</span>
          </div>
        )}

        <ThemeToggle variant="icon" />

        <div className="w-[36px] h-[36px] shrink-0 rounded bg-surface-raised border border-border flex items-center justify-center font-headline text-label-md text-on-surface">
          {ownerInitials}
        </div>

        <button
          type="button"
          onClick={onLockVault}
          disabled={locking}
          aria-label="Lock VAULT"
          className="w-[44px] h-[44px] rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface flex items-center justify-center"
        >
          <MaterialIcon name="lock" size={18} />
        </button>
      </div>
    </header>
  );
}
