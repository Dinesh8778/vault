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
}

export function MobileBottomNav({
  activeId = "overview",
  onQuickAdd,
}: MobileBottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);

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
          onClick={onQuickAdd}
          aria-label="Add transaction"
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
    </>
  );
}
