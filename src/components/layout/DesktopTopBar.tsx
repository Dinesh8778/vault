"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export interface DesktopTopBarProps {
  month?: string;
  monthLabel: string;
  onMonthChange?: (nextMonth: string) => void;
  onQuickAdd?: () => void;
  onLaundrySplit?: () => void;
  onLockVault: () => void;
  locking?: boolean;
}

export function DesktopTopBar({
  month,
  monthLabel,
  onMonthChange,
  onQuickAdd,
  onLaundrySplit,
  onLockVault,
  locking = false,
}: DesktopTopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutside(event: MouseEvent) {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  return (
    <header className="hidden md:flex shrink-0 h-[64px] border-b border-border bg-background px-xl items-center justify-between gap-lg sticky top-0 z-20">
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

      <div className="flex items-center gap-sm shrink-0">
        <div ref={menuContainerRef} className="relative">
          <button
            type="button"
            onClick={() => {
              if (onLaundrySplit) {
                setMenuOpen((prev) => !prev);
              } else {
                onQuickAdd?.();
              }
            }}
            aria-haspopup={onLaundrySplit ? "menu" : undefined}
            aria-expanded={onLaundrySplit ? menuOpen : undefined}
            className="inline-flex items-center justify-center gap-xs bg-primary text-on-primary border border-primary font-body text-label-md font-semibold px-md h-[44px] rounded hover:bg-primary-dark active:scale-[0.99] transition-colors duration-state-change whitespace-nowrap shrink-0 leading-none box-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
          >
            <MaterialIcon name="add" size={18} />
            <span>Quick Add</span>
            {onLaundrySplit ? (
              <MaterialIcon name="expand_more" size={16} />
            ) : null}
          </button>

          {menuOpen && onLaundrySplit ? (
            <div
              role="menu"
              aria-label="Quick Add menu"
              className="absolute right-0 mt-xs w-64 bg-surface border border-border rounded-lg shadow-lg p-xs flex flex-col gap-xs z-40"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onQuickAdd?.();
                }}
                className="w-full text-left px-md py-sm rounded hover:bg-surface-hover flex items-center gap-sm min-h-[44px] text-on-surface transition-colors duration-state-change"
              >
                <MaterialIcon name="receipt_long" size={18} className="text-text-secondary shrink-0" />
                <span className="flex flex-col">
                  <span className="font-body text-body-sm font-medium">Add Transaction</span>
                  <span className="font-body text-label-xs text-text-secondary">
                    Expense, income or transfer
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onLaundrySplit();
                }}
                className="w-full text-left px-md py-sm rounded hover:bg-surface-hover flex items-center gap-sm min-h-[44px] text-on-surface transition-colors duration-state-change"
              >
                <MaterialIcon
                  name="local_laundry_service"
                  size={18}
                  className="text-strong-accent shrink-0"
                />
                <span className="flex flex-col">
                  <span className="font-body text-body-sm font-medium">Laundry Split</span>
                  <span className="font-body text-label-xs text-text-secondary">
                    Washing machine split with friends
                  </span>
                </span>
              </button>

              <div className="border-t border-border my-xs" />

              <Link
                href="/settlements?filter=laundry"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="w-full px-md py-sm rounded hover:bg-surface-hover flex items-center gap-sm min-h-[44px] text-text-secondary hover:text-on-surface transition-colors duration-state-change"
              >
                <MaterialIcon name="history" size={18} className="shrink-0" />
                <span className="font-body text-body-sm">Laundry History</span>
              </Link>
            </div>
          ) : null}
        </div>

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
