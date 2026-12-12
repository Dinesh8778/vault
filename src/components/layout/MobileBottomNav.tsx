"use client";

import Link from "next/link";
import { useState } from "react";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { VAULT_NAV_ITEMS } from "./navigation";

export interface MobileBottomNavProps {
  activeId?: string;
  onQuickAdd?: () => void;
  onLaundrySplit?: () => void;
}

export function MobileBottomNav({
  activeId = "overview",
  onQuickAdd,
  onLaundrySplit,
}: MobileBottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const secondaryItems = VAULT_NAV_ITEMS.filter((item) =>
    ["accounts", "settings"].includes(item.id)
  );

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-surface border-t border-border px-sm py-xs flex md:hidden items-center justify-around"
      >
        <Link
          href="/"
          prefetch={false}
          aria-current={activeId === "overview" ? "page" : undefined}
          className={`flex flex-col items-center justify-center min-w-[56px] min-h-[48px] gap-xs ${
            activeId === "overview" ? "text-strong-accent" : "text-text-secondary"
          }`}
        >
          <MaterialIcon name="home" size={20} />
          <span className="font-label text-label-xs">Home</span>
        </Link>

        <Link
          href="/transactions"
          prefetch={false}
          aria-current={activeId === "transactions" ? "page" : undefined}
          className={`flex flex-col items-center justify-center min-w-[56px] min-h-[48px] gap-xs ${
            activeId === "transactions" ? "text-strong-accent" : "text-text-secondary"
          }`}
        >
          <MaterialIcon name="receipt_long" size={20} />
          <span className="font-label text-label-xs">Ledger</span>
        </Link>

        <button
          type="button"
          onClick={() => {
            if (onLaundrySplit) {
              setAddMenuOpen(true);
            } else {
              onQuickAdd?.();
            }
          }}
          aria-label="Add transaction"
          aria-expanded={onLaundrySplit ? addMenuOpen : undefined}
          className="flex flex-col items-center justify-center min-w-[60px] min-h-[48px] px-md rounded bg-primary text-on-primary gap-xs font-semibold hover:bg-primary-dark transition-colors duration-state-change"
        >
          <MaterialIcon name="add" size={22} />
          <span className="font-label text-label-xs">Add</span>
        </button>

        <Link
          href="/settlements"
          prefetch={false}
          aria-current={activeId === "settlements" ? "page" : undefined}
          className={`flex flex-col items-center justify-center min-w-[56px] min-h-[48px] gap-xs ${
            activeId === "settlements" ? "text-strong-accent" : "text-text-secondary"
          }`}
        >
          <MaterialIcon name="handshake" size={20} />
          <span className="font-label text-label-xs">Settle</span>
        </Link>

        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
          className={`flex flex-col items-center justify-center min-w-[56px] min-h-[48px] gap-xs ${
            moreOpen || activeId === "accounts" || activeId === "settings"
              ? "text-strong-accent"
              : "text-text-secondary"
          }`}
        >
          <MaterialIcon name="menu" size={20} />
          <span className="font-label text-label-xs">More</span>
        </button>
      </nav>

      <BottomSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="More"
      >
        <div className="grid grid-cols-2 gap-sm">
          {secondaryItems.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              prefetch={false}
              onClick={() => setMoreOpen(false)}
              className="p-md rounded bg-surface-raised border border-border flex items-center justify-between gap-sm text-on-surface min-h-[48px] hover:bg-surface-hover"
            >
              <span className="flex items-center gap-sm">
                <MaterialIcon
                  name={item.icon}
                  size={18}
                  className={item.id === activeId ? "text-strong-accent" : "text-text-secondary"}
                />
                <span className="font-body text-body-sm">{item.label}</span>
              </span>
              <MaterialIcon
                name="chevron_right"
                size={18}
                className="text-text-secondary"
              />
            </Link>
          ))}
        </div>

        <ThemeToggle variant="row" />
      </BottomSheet>

      <BottomSheet
        open={addMenuOpen}
        onClose={() => setAddMenuOpen(false)}
        title="Quick Add"
      >
        <div className="flex flex-col gap-sm">
          <button
            type="button"
            onClick={() => {
              setAddMenuOpen(false);
              onQuickAdd?.();
            }}
            className="w-full p-md rounded bg-surface-raised border border-border flex items-center justify-between gap-sm text-on-surface min-h-[48px] hover:bg-surface-hover"
          >
            <span className="flex items-center gap-sm">
              <MaterialIcon name="receipt_long" size={20} className="text-text-secondary" />
              <span className="flex flex-col text-left">
                <span className="font-body text-body-md font-medium">Add Transaction</span>
                <span className="font-body text-body-sm text-text-secondary">
                  Expense, income or transfer
                </span>
              </span>
            </span>
            <MaterialIcon name="chevron_right" size={18} className="text-text-secondary" />
          </button>

          <button
            type="button"
            onClick={() => {
              setAddMenuOpen(false);
              onLaundrySplit?.();
            }}
            className="w-full p-md rounded bg-surface-raised border border-border flex items-center justify-between gap-sm text-on-surface min-h-[48px] hover:bg-surface-hover"
          >
            <span className="flex items-center gap-sm">
              <MaterialIcon
                name="local_laundry_service"
                size={20}
                className="text-strong-accent"
              />
              <span className="flex flex-col text-left">
                <span className="font-body text-body-md font-medium">Laundry Split</span>
                <span className="font-body text-body-sm text-text-secondary">
                  Washing machine split with friends
                </span>
              </span>
            </span>
            <MaterialIcon name="chevron_right" size={18} className="text-text-secondary" />
          </button>

          <Link
            href="/settlements?filter=laundry"
            onClick={() => setAddMenuOpen(false)}
            className="w-full p-md rounded bg-surface border border-border flex items-center justify-between gap-sm text-text-secondary hover:text-on-surface min-h-[48px] hover:bg-surface-hover"
          >
            <span className="flex items-center gap-sm">
              <MaterialIcon name="history" size={20} />
              <span className="font-body text-body-sm">View Laundry History</span>
            </span>
            <MaterialIcon name="chevron_right" size={18} />
          </Link>
        </div>
      </BottomSheet>
    </>
  );
}
