"use client";

import Link from "next/link";
import { useState } from "react";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { VAULT_NAV_ITEMS } from "./navigation";

export interface DesktopSidebarProps {
  activeId?: string;
  onLockVault: () => void;
  locking?: boolean;
}

export function DesktopSidebar({
  activeId = "overview",
  onLockVault,
  locking = false,
}: DesktopSidebarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <>
      {/* Tablet compact 68px icon rail (768px-1023px) */}
      <aside
        aria-label="Tablet navigation rail"
        className="hidden md:flex lg:hidden fixed top-0 bottom-0 left-0 z-30 h-[100dvh] w-[68px] bg-surface border-r border-border py-lg flex-col items-center justify-between overflow-y-auto"
      >
        <div className="flex flex-col items-center gap-lg">
          <Link
            href="/"
            prefetch={false}
            aria-label="Go to VAULT overview"
            className="w-11 h-11 rounded bg-surface-raised border border-border font-headline text-label-md text-on-surface flex items-center justify-center hover:bg-surface-hover hover:border-strong-accent/50 transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2"
          >
            V.
          </Link>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Expand navigation drawer"
            className="w-11 h-11 rounded text-text-secondary hover:bg-surface-hover hover:text-on-surface flex items-center justify-center transition-colors duration-state-change"
          >
            <MaterialIcon name="menu" size={20} />
          </button>

          <nav aria-label="Compact navigation" className="flex flex-col gap-sm">
            {VAULT_NAV_ITEMS.map((item) => {
              const isActive = item.id === activeId;
              if (!item.enabled) {
                return (
                  <span
                    key={item.id}
                    title={`${item.label} (${item.phaseHint})`}
                    aria-disabled="true"
                    className="w-11 h-11 rounded text-text-muted flex items-center justify-center cursor-not-allowed opacity-60"
                  >
                    <MaterialIcon name={item.icon} size={20} />
                  </span>
                );
              }

              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch={false}
                  aria-label={item.label}
                  aria-current={isActive ? "page" : undefined}
                  className={
                    isActive
                      ? "w-11 h-11 rounded bg-surface-raised border border-border text-strong-accent flex items-center justify-center"
                      : "w-11 h-11 rounded text-text-secondary hover:bg-surface-hover hover:text-on-surface flex items-center justify-center transition-colors duration-state-change"
                  }
                >
                  <MaterialIcon name={item.icon} size={20} />
                </Link>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={onLockVault}
          disabled={locking}
          aria-label="Lock VAULT"
          title="Lock VAULT"
          className="w-11 h-11 rounded text-strong-accent hover:bg-surface-hover flex items-center justify-center transition-colors duration-state-change"
        >
          <MaterialIcon name="shield_lock" size={18} />
        </button>
      </aside>

      {/* Tablet slide-over drawer */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 hidden md:flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation drawer"
        >
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-background/80"
          />
          <aside className="relative z-10 w-sidebar h-[100dvh] bg-surface border-r border-border flex flex-col justify-between p-lg overflow-y-auto">
            <SidebarContent
              activeId={activeId}
              onLockVault={onLockVault}
              locking={locking}
              onCloseDrawer={() => setDrawerOpen(false)}
            />
          </aside>
        </div>
      ) : null}

      {/* Desktop fixed 240px sidebar (>= 1024px) */}
      <aside className="hidden lg:flex fixed top-0 bottom-0 left-0 z-30 w-sidebar h-[100dvh] bg-surface border-r border-border flex-col justify-between p-lg overflow-y-auto">
        <SidebarContent
          activeId={activeId}
          onLockVault={onLockVault}
          locking={locking}
        />
      </aside>
    </>
  );
}

function SidebarContent({
  activeId,
  onLockVault,
  locking,
  onCloseDrawer,
}: {
  activeId: string;
  onLockVault: () => void;
  locking: boolean;
  onCloseDrawer?: () => void;
}) {
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-xl">
        <div className="px-sm pt-xs flex items-start justify-between gap-sm">
          <Link
            href="/"
            prefetch={false}
            onClick={onCloseDrawer}
            aria-label="Go to VAULT overview"
            className="flex-1 flex flex-col gap-xs rounded p-xs -m-xs hover:bg-surface-hover transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2 min-h-[44px] justify-center"
          >
            <div className="flex items-center justify-between gap-sm">
              <span className="font-headline text-headline-md text-on-surface tracking-tight">
                VAULT
              </span>
              <span className="w-2 h-2 rounded-full bg-primary shrink-0" aria-hidden="true" />
            </div>
            <span className="font-label text-label-xs uppercase text-text-secondary">
              PERSONAL FINANCE SYSTEM
            </span>
          </Link>
          {onCloseDrawer ? (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="Close menu"
              className="w-11 h-11 shrink-0 rounded inline-flex items-center justify-center text-text-secondary hover:text-on-surface"
            >
              <MaterialIcon name="close" size={18} />
            </button>
          ) : null}
        </div>

        <nav aria-label="Primary navigation" className="flex flex-col gap-xs">
          {VAULT_NAV_ITEMS.map((item) => {
            const isActive = item.id === activeId;
            if (!item.enabled) {
              return (
                <div
                  key={item.id}
                  aria-disabled="true"
                  title={`${item.label} unlocks in ${item.phaseHint}`}
                  className="flex items-center justify-between px-md py-sm rounded text-text-muted cursor-not-allowed select-none"
                >
                  <span className="flex items-center gap-md">
                    <MaterialIcon name={item.icon} size={18} />
                    <span className="font-body text-body-md">{item.label}</span>
                  </span>
                  {item.phaseHint ? (
                    <span className="font-label text-label-xs uppercase text-text-muted">
                      {item.phaseHint}
                    </span>
                  ) : null}
                </div>
              );
            }

            return (
              <Link
                key={item.id}
                href={item.href}
                prefetch={false}
                onClick={onCloseDrawer}
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive
                    ? "flex items-center gap-md px-md py-sm rounded bg-surface-raised text-strong-accent border border-border"
                    : "flex items-center gap-md px-md py-sm rounded text-text-secondary hover:bg-surface-hover hover:text-on-surface transition-colors duration-state-change"
                }
              >
                <MaterialIcon name={item.icon} size={18} />
                <span className="font-body text-body-md font-medium">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="shrink-0 border-t border-border pt-md px-sm flex flex-col gap-md">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-sm text-text-secondary">
            <MaterialIcon name="shield_lock" size={16} className="text-strong-accent" />
            <span className="font-label text-label-xs uppercase">PRIVATE MODE</span>
          </span>
          <span className="font-label text-label-xs uppercase text-strong-accent">ON</span>
        </div>

        <button
          type="button"
          onClick={onLockVault}
          disabled={locking}
          className="w-full flex items-center justify-between px-md py-sm rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change min-h-[44px]"
        >
          <span className="font-label text-label-md">
            {locking ? "Locking..." : "Lock VAULT"}
          </span>
          <MaterialIcon name="logout" size={16} />
        </button>
      </div>
    </>
  );
}
