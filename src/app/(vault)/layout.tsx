import type { ReactNode } from "react";
import { VaultShell } from "@/components/layout/VaultShell";
import { getCurrentMonthString } from "@/services/balance";

// Each protected page still verifies its session before reading financial data.
export default function VaultLayout({ children }: { children: ReactNode }) {
  return <VaultShell currentMonth={getCurrentMonthString()}>{children}</VaultShell>;
}
