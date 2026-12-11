"use client";

import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";

export interface DesktopTopBarProps {
  month?: string;
  monthLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  onQuickAdd?: () => void;
  ownerInitials: string;
  onLockVault: () => void;
  locking?: boolean;
}

export function DesktopTopBar({
  month,
  monthLabel,
  onMonthChange,
  onQuickAdd,
  ownerInitials,
  onLockVault,
  locking = false,
}: DesktopTopBarProps) {
  return (
    <header className="hidden md:flex h-[64px] border-b border-border bg-background px-xl items-center justify-between gap-lg sticky top-0 z-20">
      <div className="flex items-center gap-md">
        {onMonthChange && month ? (
          <label className="relative inline-flex items-center gap-sm bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface hover:bg-surface-raised transition-colors duration-state-change cursor-pointer min-h-[44px]">
            <MaterialIcon name="calendar_month" size={16} className="text-text-secondary" />
            <span className="font-label text-label-md">{monthLabel}</span>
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
          <div className="inline-flex items-center gap-sm bg-surface border border-border rounded px-md py-sm text-body-sm text-on-surface min-h-[44px]">
            <MaterialIcon name="calendar_month" size={16} className="text-text-secondary" />
            <span className="font-label text-label-md">{monthLabel}</span>
          </div>
        )}

        <Badge variant="info">LEDGER</Badge>
      </div>

      <div className="flex items-center gap-md">
        <button
          type="button"
          onClick={onQuickAdd}
          className="inline-flex items-center gap-xs bg-primary text-on-primary font-body text-label-md font-semibold px-md py-sm rounded hover:bg-primary-dark active:scale-[0.99] transition-colors duration-state-change min-h-[44px]"
        >
          <MaterialIcon name="add" size={18} />
          <span>Quick Add</span>
        </button>

        <div className="flex items-center gap-sm pl-sm border-l border-border">
          <span className="font-label text-label-xs uppercase text-text-secondary hidden lg:inline">
            DARK
          </span>
          <div
            className="w-[34px] h-[34px] rounded bg-surface-raised border border-border flex items-center justify-center text-on-surface font-headline text-label-md"
            title="Owner profile"
          >
            {ownerInitials}
          </div>
          <button
            type="button"
            onClick={onLockVault}
            disabled={locking}
            aria-label="Lock VAULT"
            title="Lock VAULT"
            className="w-[44px] h-[44px] rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover flex items-center justify-center transition-colors duration-state-change"
          >
            <MaterialIcon name="lock" size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
