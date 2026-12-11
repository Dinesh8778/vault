"use client";

import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";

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
    <header className="sticky top-0 z-20 bg-background border-b border-border px-lg py-md flex md:hidden items-center justify-between gap-sm">
      <div className="flex items-center gap-sm">
        <span className="font-headline text-headline-md text-on-background tracking-tight">
          VAULT
        </span>
        <Badge variant="info">INR</Badge>
      </div>

      <div className="flex items-center gap-sm">
        {onMonthChange && month ? (
          <label className="relative inline-flex items-center gap-xs bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface min-h-[44px] cursor-pointer">
            <span className="font-label text-label-md">{monthShortLabel}</span>
            <input
              type="month"
              value={month}
              aria-label="Filter by month"
              onChange={(e) => {
                if (e.target.value) onMonthChange(e.target.value);
              }}
              className="absolute inset-0 w-full h-full min-h-[44px] opacity-0 cursor-pointer"
            />
            <MaterialIcon name="expand_more" size={16} className="text-text-secondary" />
          </label>
        ) : (
          <div className="inline-flex items-center gap-xs bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface min-h-[44px]">
            <span className="font-label text-label-md">{monthShortLabel}</span>
          </div>
        )}

        <div className="w-[40px] h-[40px] rounded bg-surface-raised border border-border flex items-center justify-center font-headline text-label-md text-on-surface">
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
