import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FORM_FILES = [
  "src/components/transactions/TransactionFormSheet.tsx",
  "src/components/accounts/AccountsClient.tsx",
  "src/components/accounts/AccountDetailClient.tsx",
  "src/components/settings/SettingsClient.tsx",
  "src/components/settlements/SettlementFormSheet.tsx",
  "src/components/overview/OverviewClient.tsx",
  "src/components/merge/MergeReviewClient.tsx",
];

describe("Centered modal + mobile bottom sheet presentation for all create/edit forms", () => {
  it("ResponsiveOverlay defaults to modal, portals to document.body, prevents stacking, and uses safe-area bottom spacing", () => {
    const src = fs.readFileSync(
      path.resolve("src/components/ui/ResponsiveOverlay.tsx"),
      "utf8"
    );
    expect(src).toContain('variant = "modal"');
    expect(src).toContain("createPortal");
    expect(src).toContain("document.body");
    expect(src).toContain("vault:overlay-opened");
    expect(src).toContain("safe-area-inset-bottom");
    expect(src).toContain("md:items-center md:justify-center");
    expect(src).toContain("md:max-w-[560px]");
    expect(src).toContain("md:max-h-[85vh]");
  });

  it("no create/edit form uses a desktop side drawer variant", () => {
    for (const relPath of FORM_FILES) {
      const src = fs.readFileSync(path.resolve(relPath), "utf8");
      expect(src).toContain("ResponsiveOverlay");
      expect(src).not.toMatch(/variant\s*=\s*["']drawer["']/);
      expect(src).not.toMatch(/variant\s*=\s*\{[^}]*["']drawer["']/);
      expect(src).toContain("Cancel");
    }
  });
});
