export interface VaultNavItem {
  id: string;
  label: string;
  mobileLabel?: string;
  href: string;
  icon: string;
  enabled: boolean;
  phaseHint?: string;
}

export const VAULT_NAV_ITEMS: ReadonlyArray<VaultNavItem> = [
  {
    id: "overview",
    label: "Overview",
    mobileLabel: "Home",
    href: "/",
    icon: "dashboard",
    enabled: true,
  },
  {
    id: "transactions",
    label: "Transactions",
    mobileLabel: "Ledger",
    href: "/transactions",
    icon: "receipt_long",
    enabled: true,
  },
  {
    id: "accounts",
    label: "Accounts",
    href: "/accounts",
    icon: "account_balance",
    enabled: true,
  },
  {
    id: "settlements",
    label: "Settlements",
    mobileLabel: "Settle",
    href: "#settlements",
    icon: "handshake",
    enabled: false,
    phaseHint: "Phase 2",
  },
  {
    id: "trips",
    label: "Trips & Events",
    href: "#trips",
    icon: "commute",
    enabled: false,
    phaseHint: "Phase 2",
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    icon: "tune",
    enabled: true,
  },
];
