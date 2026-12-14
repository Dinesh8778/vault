import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeQuickAddSplitPreview,
  resolveQuickAddSharedPayload,
} from "@/components/transactions/quickAddHelpers";
import { TRANSACTION_TYPES } from "@/lib/constants";
import { createTransactionSchema } from "@/lib/validation/transactions";
import {
  computeAccountBalanceBreakdown,
  computeLedgerTotals,
  type BalanceAccountRecord,
  type BalanceTransactionRecord,
} from "@/services/balance";
import { ServiceError } from "@/services/errors";
import { buildValidatedSharedShares } from "@/services/shared";

const PEOPLE = [
  { id: "p-jp", name: "JP" },
  { id: "p-naveen", name: "Naveen" },
  { id: "p-alex", name: "Alex" },
  { id: "p-sam", name: "Sam" },
  { id: "p-ravi", name: "Ravi" },
];

const PHONEPE: BalanceAccountRecord = {
  id: "acc-phonepe",
  openingBalancePaise: 100000n, // ₹1,000.00
};

const SBI: BalanceAccountRecord = {
  id: "acc-sbi",
  openingBalancePaise: 500000n, // ₹5,000.00
};

describe("Quick Add modal structure, split controls, and all 3 tabs", () => {
  it("keeps strictly 3 Quick Add tabs, exposes 'I paid' shared toggle & controls, and pins header/footer for scrolling", () => {
    expect(TRANSACTION_TYPES).toEqual(["EXPENSE", "INCOME", "TRANSFER"]);

    const overlaySource = fs.readFileSync(
      path.resolve("src/components/ui/ResponsiveOverlay.tsx"),
      "utf8"
    );
    expect(overlaySource).toContain("overflow-hidden");
    expect(overlaySource).toContain("scrollableBody");
    expect(overlaySource).toContain("overscroll-contain");

    const formSource = fs.readFileSync(
      path.resolve("src/components/transactions/TransactionFormSheet.tsx"),
      "utf8"
    );
    expect(formSource).toContain('aria-label="Shared expense / split with people"');
    expect(formSource).toContain("Shared expense / split with people");
    expect(formSource).toContain("PEOPLE INVOLVED");
    expect(formSource).toContain("WHO OWES ME?");
    expect(formSource).toContain("My share (₹)");
    expect(formSource).toContain('data-testid="quick-add-scroll-body"');
    expect(formSource).toContain('data-testid="quick-add-sticky-footer"');
    expect(formSource).not.toMatch(/Laundry\s*Split/i);
    expect(formSource).not.toMatch(/Someone else paid/i);
  });

  it("Expense ('I paid' with shared toggle OFF) creates a personal expense with zero shares", () => {
    const preview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: false,
      splitMode: "EQUAL",
      amountRupees: "300",
      selectedParticipantIds: ["p-jp"],
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: {},
    });
    expect(preview).toBeNull();

    const sharedPayload = resolveQuickAddSharedPayload({
      type: "EXPENSE",
      preserveExternalPayer: false,
      existingPaidByPersonId: null,
      paidForOthers: false,
      iPaidShared: false,
      splitMode: "EQUAL",
      selectedParticipantIds: ["p-jp"],
      customMyShareRupees: "",
      customSharesRupees: {},
    });
    expect(sharedPayload).toEqual({ isShared: false, paidByPersonId: null });

    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-14",
      accountId: PHONEPE.id,
      amountRupees: "300",
      categoryId: "cat-food",
      note: "Dinner",
      place: "Canteen",
      ...sharedPayload,
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-1",
        type: "EXPENSE",
        amountPaise: parsed.amountPaise,
        mySharePaise: null,
        isShared: false,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(70000n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(30000n);
  });

  it("Expense ('I paid' with shared toggle ON, Equal split) splits among user + selected people and counts only user's share as personal expense", () => {
    const preview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "EQUAL",
      amountRupees: "300",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: {},
    });

    expect(preview).not.toBeNull();
    expect(preview?.includeSelf).toBe(true);
    expect(preview?.isBalanced).toBe(true);
    expect(preview?.totalPaise).toBe(30000n);
    expect(preview?.mySharePaise).toBe(10000n); // ₹100.00
    expect(preview?.othersSharePaise).toBe(20000n); // ₹200.00
    expect(preview?.friendShares).toEqual([
      { personId: "p-jp", name: "JP", amountPaise: 10000n },
      { personId: "p-naveen", name: "Naveen", amountPaise: 10000n },
    ]);

    // Remainder distribution across 6 people (me + 5 others) for ₹1,544.50
    const oddPreview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "EQUAL",
      amountRupees: "1544.50",
      selectedParticipantIds: PEOPLE.map((p) => p.id),
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: {},
    });
    expect(oddPreview?.mySharePaise).toBe(25742n);
    expect(oddPreview?.othersSharePaise).toBe(128708n);
    expect(
      (oddPreview?.mySharePaise ?? 0n) + (oddPreview?.othersSharePaise ?? 0n)
    ).toBe(154450n);

    const sharedPayload = resolveQuickAddSharedPayload({
      type: "EXPENSE",
      preserveExternalPayer: false,
      existingPaidByPersonId: null,
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "EQUAL",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      customMyShareRupees: "",
      customSharesRupees: {},
    });

    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-14",
      accountId: PHONEPE.id,
      amountRupees: "300",
      categoryId: "cat-food",
      ...sharedPayload,
    });
    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: parsed.paidByPersonId,
      splitMode: parsed.splitMode,
      includeSelf: parsed.includeSelf,
      participantIds: parsed.participantIds,
    });
    expect(built.mySharePaise).toBe(10000n);
    expect(built.othersSharePaise).toBe(20000n);

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-shared-self",
        type: "EXPENSE",
        amountPaise: parsed.amountPaise,
        mySharePaise: built.mySharePaise,
        isShared: true,
        accountId: PHONEPE.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];
    // Account decreases by full ₹300; personal expense increases by ₹100 only.
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(70000n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(10000n);
  });

  it("Expense ('I paid' with shared toggle ON, Custom split) validates exact sums and supports auto-remainder myShare", () => {
    const autoMySharePreview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "CUSTOM",
      amountRupees: "500",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: { "p-jp": "175", "p-naveen": "125" },
    });
    expect(autoMySharePreview?.mySharePaise).toBe(20000n);
    expect(autoMySharePreview?.othersSharePaise).toBe(30000n);
    expect(autoMySharePreview?.isBalanced).toBe(true);

    const mismatchedPreview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "CUSTOM",
      amountRupees: "500",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      people: PEOPLE,
      customMyShareRupees: "200",
      customSharesRupees: { "p-jp": "175", "p-naveen": "124.99" },
    });
    expect(mismatchedPreview?.isBalanced).toBe(false);

    const overAllocatedPreview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "CUSTOM",
      amountRupees: "500",
      selectedParticipantIds: ["p-jp"],
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: { "p-jp": "600" },
    });
    expect(overAllocatedPreview?.mySharePaise).toBe(-10000n);
    expect(overAllocatedPreview?.isBalanced).toBe(false);

    const payload = resolveQuickAddSharedPayload({
      type: "EXPENSE",
      preserveExternalPayer: false,
      existingPaidByPersonId: null,
      paidForOthers: false,
      iPaidShared: true,
      splitMode: "CUSTOM",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      customMyShareRupees: "200",
      customSharesRupees: { "p-jp": "175", "p-naveen": "125" },
    });
    const parsed = createTransactionSchema.parse({
      type: "EXPENSE",
      occurredAt: "2026-12-14",
      accountId: PHONEPE.id,
      amountRupees: "500",
      categoryId: "cat-food",
      ...payload,
    });
    const built = buildValidatedSharedShares({
      totalAmountPaise: parsed.amountPaise,
      paidByPersonId: parsed.paidByPersonId,
      splitMode: parsed.splitMode,
      includeSelf: parsed.includeSelf,
      mySharePaise: parsed.mySharePaise,
      customShares: parsed.shares,
    });
    expect(built.mySharePaise).toBe(20000n);
    expect(built.othersSharePaise).toBe(30000n);

    expect(() =>
      buildValidatedSharedShares({
        totalAmountPaise: 50000n,
        paidByPersonId: null,
        splitMode: "CUSTOM",
        includeSelf: true,
        mySharePaise: 20000n,
        customShares: [
          { personId: "p-jp", amountPaise: 17500n },
          { personId: "p-naveen", amountPaise: 12499n },
        ],
      })
    ).toThrowError(ServiceError);
  });

  it("Expense ('I paid for someone else') keeps myShare = ₹0 and splits only among selected people", () => {
    const preview = computeQuickAddSplitPreview({
      type: "EXPENSE",
      paidForOthers: true,
      iPaidShared: false,
      splitMode: "EQUAL",
      amountRupees: "300",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      people: PEOPLE,
      customMyShareRupees: "",
      customSharesRupees: {},
    });

    expect(preview?.includeSelf).toBe(false);
    expect(preview?.mySharePaise).toBe(0n);
    expect(preview?.othersSharePaise).toBe(30000n);
    expect(preview?.friendShares).toEqual([
      { personId: "p-jp", name: "JP", amountPaise: 15000n },
      { personId: "p-naveen", name: "Naveen", amountPaise: 15000n },
    ]);

    const sharedPayload = resolveQuickAddSharedPayload({
      type: "EXPENSE",
      preserveExternalPayer: false,
      existingPaidByPersonId: null,
      paidForOthers: true,
      iPaidShared: true,
      splitMode: "EQUAL",
      selectedParticipantIds: ["p-jp", "p-naveen"],
      customMyShareRupees: "100",
      customSharesRupees: {},
    });
    expect(sharedPayload).toMatchObject({
      isShared: true,
      includeSelf: false,
      splitMode: "EQUAL",
    });
  });

  it("Income tab produces non-shared income entry and updates account & income totals", () => {
    const sharedPayload = resolveQuickAddSharedPayload({
      type: "INCOME",
      preserveExternalPayer: false,
      existingPaidByPersonId: null,
      paidForOthers: true,
      iPaidShared: true,
      splitMode: "EQUAL",
      selectedParticipantIds: ["p-jp"],
      customMyShareRupees: "",
      customSharesRupees: {},
    });
    expect(sharedPayload).toEqual({ isShared: false, paidByPersonId: null });

    const parsed = createTransactionSchema.parse({
      type: "INCOME",
      occurredAt: "2026-12-14",
      accountId: SBI.id,
      amountRupees: "2500",
      categoryId: "cat-allowance",
      subcategoryId: "sub-monthly-allowance",
      note: "Monthly allowance",
      place: "Home",
      ...sharedPayload,
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-inc",
        type: "INCOME",
        amountPaise: parsed.amountPaise,
        mySharePaise: null,
        isShared: false,
        accountId: SBI.id,
        toAccountId: null,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];
    expect(computeAccountBalanceBreakdown(SBI, txs, []).balancePaise).toBe(750000n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(250000n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(0n);
  });

  it("Transfer tab rejects same source/destination account and moves balance without counting as income or expense", () => {
    expect(() =>
      createTransactionSchema.parse({
        type: "TRANSFER",
        occurredAt: "2026-12-14",
        accountId: SBI.id,
        toAccountId: SBI.id,
        amountRupees: "1000",
      })
    ).toThrow();

    const parsed = createTransactionSchema.parse({
      type: "TRANSFER",
      occurredAt: "2026-12-14",
      accountId: SBI.id,
      toAccountId: PHONEPE.id,
      amountRupees: "1000",
      note: "Top up PhonePe",
    });

    const txs: BalanceTransactionRecord[] = [
      {
        id: "tx-xfer",
        type: "TRANSFER",
        amountPaise: parsed.amountPaise,
        mySharePaise: null,
        isShared: false,
        accountId: SBI.id,
        toAccountId: PHONEPE.id,
        paidByPersonId: null,
        occurredAt: parsed.occurredAt,
        isDeleted: false,
      },
    ];

    expect(computeAccountBalanceBreakdown(SBI, txs, []).balancePaise).toBe(400000n);
    expect(computeAccountBalanceBreakdown(PHONEPE, txs, []).balancePaise).toBe(200000n);
    expect(computeLedgerTotals(txs).totalIncomePaise).toBe(0n);
    expect(computeLedgerTotals(txs).totalExpensePaise).toBe(0n);
  });
});
