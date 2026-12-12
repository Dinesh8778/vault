import ExcelJS from "exceljs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { parseExcelUploadRequest } from "@/lib/api/excel-upload";
import { ServiceError } from "@/services/errors";
import {
  buildVaultExcelWorkbook,
  formatIstDateDdMmYyyy,
} from "@/services/excel-export.service";
import {
  analyzeExcelImportRows,
  assertValidXlsxUpload,
  autoDetectColumnMapping,
  commitExcelImport,
  parseFlexibleExcelDate,
  parseFlexibleInrToPaise,
  type ExcelCatalogAccount,
  type ExcelCatalogCategory,
  type ExcelCatalogPerson,
} from "@/services/excel-import.service";

describe("Excel upload size limit", () => {
  it("accepts exactly 4 MB and rejects an extra byte during workbook validation", () => {
    const buffer = Buffer.alloc(4_000_001);
    buffer.set([0x50, 0x4b, 0x03, 0x04]);
    expect(() => assertValidXlsxUpload("test.xlsx", buffer.subarray(0, 4_000_000))).not.toThrow();
    expect(() => assertValidXlsxUpload("test.xlsx", buffer)).toThrow(/4 MB or less/);
  });

  it.each(["inspect", "commit"] as const)("rejects oversized multipart files before %s", async (mode) => {
    const body = new FormData();
    body.append("file", new File([new Uint8Array(4_000_001)], "test.xlsx"));
    const request = new Request("http://localhost/api/excel/import/" + mode, { method: "POST", body });
    const result = await parseExcelUploadRequest(request, mode);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      expect(await result.response.json()).toMatchObject({
        error: { code: "FILE_TOO_LARGE", message: expect.stringContaining("4 MB or less") },
      });
    }
  });
});

const ACCOUNTS: ExcelCatalogAccount[] = [
  { id: "acc-sbi", name: "SBI", slug: "sbi", isActive: true },
  { id: "acc-cash", name: "Cash", slug: "cash", isActive: true },
  { id: "acc-phonepe", name: "PhonePe Wallet", slug: "phonepe-wallet", isActive: true },
  { id: "acc-arch", name: "Old Card", slug: "old-card", isActive: false },
];

const CATEGORIES: ExcelCatalogCategory[] = [
  { id: "cat-food", name: "Food", slug: "food", kind: "EXPENSE", parentId: null, isActive: true },
  { id: "sub-bev", name: "Beverages", slug: "food-beverages", kind: "EXPENSE", parentId: "cat-food", isActive: true },
  { id: "cat-laundry", name: "Laundry", slug: "laundry", kind: "EXPENSE", parentId: null, isActive: true },
  { id: "sub-machine", name: "Commercial Washing Machine", slug: "laundry-commercial-washing-machine", kind: "EXPENSE", parentId: "cat-laundry", isActive: true },
  { id: "cat-allowance", name: "Allowance", slug: "allowance", kind: "INCOME", parentId: null, isActive: true },
  { id: "cat-arch", name: "Old Cat", slug: "old-cat", kind: "EXPENSE", parentId: null, isActive: false },
];

const PEOPLE: ExcelCatalogPerson[] = [
  { id: "p-jp", name: "JP", isActive: true },
  { id: "p-naveen", name: "Naveen", isActive: true },
];

async function makeXlsxBuffer(
  headers: string[],
  rows: unknown[][],
  sheetName = "Transactions"
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Excel Export & Import Suite", () => {
  it("1. builds a valid multi-sheet .xlsx workbook with DD-MM-YYYY dates, 2-decimal INR amounts, IDs, and no secrets", async () => {
    const buf = await buildVaultExcelWorkbook({
      transactions: [
        {
          id: "tx-123",
          type: "EXPENSE",
          occurredAt: "2026-12-12T06:30:00.000Z",
          accountId: "acc-phonepe",
          accountName: "PhonePe Wallet",
          toAccountId: null,
          toAccountName: null,
          amountPaise: 30000,
          mySharePaise: 0,
          othersSharePaise: 30000,
          isShared: true,
          settlementStatus: "PENDING",
          settledTotalPaise: 0,
          remainingTotalPaise: 30000,
          shares: [
            {
              id: "sh-1",
              personId: "p-jp",
              personName: "JP",
              amountPaise: 15000,
              settledPaise: 0,
              remainingPaise: 15000,
              status: "PENDING",
            },
          ],
          categoryId: "cat-laundry",
          categoryName: "Laundry",
          subcategoryId: "sub-machine",
          subcategoryName: "Commercial Washing Machine",
          note: "=1+1 dangerous note",
          place: "Hostel",
          fromPlace: null,
          toPlace: null,
          tripId: null,
          tripName: null,
          paidByPersonId: null,
          paidByPersonName: null,
          extra: null,
          createdAt: "2026-12-12T06:30:00.000Z",
          updatedAt: "2026-12-12T06:30:00.000Z",
        },
      ],
      settlements: [
        {
          id: "settle-456",
          occurredAt: new Date("2026-12-12T06:30:00.000Z"),
          personName: "JP",
          direction: "RECEIVED",
          amountPaise: 15000,
          paymentMethod: "Cash",
          accountName: "Cash",
          note: "Laundry repaid",
        },
      ],
      accounts: [
        {
          id: "acc-phonepe",
          name: "PhonePe Wallet",
          type: "WALLET",
          subtitle: "Daily UPI",
          openingBalancePaise: 100000,
          balancePaise: 70000,
          countsAsSpendable: true,
          isActive: true,
          sortOrder: 3,
        },
      ],
      categories: [
        {
          id: "cat-laundry",
          name: "Laundry",
          kind: "EXPENSE",
          parentName: null,
          isActive: true,
          sortOrder: 10,
        },
      ],
      people: [
        {
          id: "p-jp",
          name: "JP",
          phone: null,
          notes: "Friend",
          isActive: true,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(() => assertValidXlsxUpload("vault-export.xlsx", buf)).not.toThrow();

    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(readWb.worksheets.map((w) => w.name)).toEqual([
      "Transactions",
      "Settlements",
      "Accounts",
      "Categories",
      "People",
    ]);

    const txRow = readWb.getWorksheet("Transactions")!.getRow(2);
    expect(txRow.getCell(1).value).toBe("12-12-2026"); // DD-MM-YYYY
    expect(txRow.getCell(2).value).toBe("Expense");
    expect(txRow.getCell(3).value).toBe("₹300.00");
    expect(txRow.getCell(7).value).toBe("'=1+1 dangerous note"); // sanitized
    expect(txRow.getCell(15).value).toBe("tx-123"); // ID preserved

    const settleRow = readWb.getWorksheet("Settlements")!.getRow(2);
    expect(settleRow.getCell(5).value).toBe("Cash");
    expect(settleRow.getCell(8).value).toBe("settle-456");

    const textDump = buf.toString("utf8");
    expect(textDump).not.toContain("VAULT_SESSION_SECRET");
    expect(textDump).not.toContain("passwordHash");
  });

  it("2. parses Excel numeric dates, DD-MM-YYYY, YYYY-MM-DD, and rejects invalid dates", () => {
    const serialDate = parseFlexibleExcelDate(46000); // ~Dec 2025
    expect(serialDate).toBeInstanceOf(Date);

    const dmyDate = parseFlexibleExcelDate("12-12-2026");
    expect(dmyDate).toBeInstanceOf(Date);
    expect(formatIstDateDdMmYyyy(dmyDate!)).toBe("12-12-2026");

    const isoDate = parseFlexibleExcelDate("2026-03-22");
    expect(isoDate).toBeInstanceOf(Date);
    expect(formatIstDateDdMmYyyy(isoDate!)).toBe("22-03-2026");

    expect(parseFlexibleExcelDate("not-a-date")).toBeNull();
    expect(parseFlexibleExcelDate(9999999)).toBeNull();
  });

  it("3. parses INR strings (₹1,250.50, 1250.50, numeric) into integer paise without float error", () => {
    expect(parseFlexibleInrToPaise("₹1,250.50")).toBe(125050n);
    expect(parseFlexibleInrToPaise("1250.50")).toBe(125050n);
    expect(parseFlexibleInrToPaise(257.42)).toBe(25742n);
    expect(parseFlexibleInrToPaise("0")).toBeNull();
    expect(parseFlexibleInrToPaise("-50.00")).toBeNull();
    expect(parseFlexibleInrToPaise("12.345")).toBeNull();
  });

  it("4. auto-detects common column names and supports manual column mapping overrides", () => {
    const detected = autoDetectColumnMapping([
      "Transaction Date",
      "Type",
      "Amount",
      "Wallet",
      "Category",
      "Subcategory",
      "Remarks",
      "Paid By",
      "Person",
    ]);

    expect(detected.date).toBe("Transaction Date");
    expect(detected.amount).toBe("Amount");
    expect(detected.account).toBe("Wallet");
    expect(detected.note).toBe("Remarks");
    expect(detected.paidBy).toBe("Paid By");
    expect(detected.people).toBe("Person");
  });

  it("5 & 6 & 9. detects duplicates, rejects invalid rows & Settlement-as-Income, and prevents silent catalog creation", () => {
    const headers = [
      "Date",
      "Type",
      "Amount",
      "Account",
      "Category",
      "Subcategory",
      "Note",
    ];
    const mapping = autoDetectColumnMapping(headers);
    const inspected = analyzeExcelImportRows({
      fileName: "test.xlsx",
      sheetName: "Transactions",
      headers,
      mapping,
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      people: PEOPLE,
      existingTransactions: [
        {
          id: "existing-1",
          type: "EXPENSE",
          occurredAt: parseFlexibleExcelDate("10-12-2026")!,
          amountPaise: 5000n,
          accountId: "acc-phonepe",
          note: "Coffee",
          sourceFile: null,
          sourceSheet: null,
          sourceRow: null,
        },
      ],
      rawRows: [
        // Row 2: Valid Food -> Beverages
        {
          rowNumber: 2,
          cells: {
            Date: "12-12-2026",
            Type: "Expense",
            Amount: "₹45.00",
            Account: "PhonePe Wallet",
            Category: "Food",
            Subcategory: "Beverages",
            Note: "Tea",
          },
        },
        // Row 3: Duplicate of existing-1
        {
          rowNumber: 3,
          cells: {
            Date: "10-12-2026",
            Type: "Expense",
            Amount: "50.00",
            Account: "PhonePe Wallet",
            Category: "Food",
            Subcategory: "",
            Note: "Coffee",
          },
        },
        // Row 4: Invalid Settlement type (excluded from income/transactions)
        {
          rowNumber: 4,
          cells: {
            Date: "12-12-2026",
            Type: "Settlement",
            Amount: "100",
            Account: "Cash",
            Category: "Allowance",
            Subcategory: "",
            Note: "Friend repaid",
          },
        },
        // Row 5: Missing account & missing category (must not silently create)
        {
          rowNumber: 5,
          cells: {
            Date: "12-12-2026",
            Type: "Expense",
            Amount: "200",
            Account: "Unknown Bank",
            Category: "NonExistentCat",
            Subcategory: "",
            Note: "Bad row",
          },
        },
      ],
    });

    expect(inspected.summary.validCount).toBe(1);
    expect(inspected.summary.duplicateCount).toBe(1);
    expect(inspected.summary.invalidCount).toBe(2);
    expect(inspected.previewRows[1].status).toBe("DUPLICATE");
    expect(inspected.previewRows[2].errors[0]).toMatch(/Settlements/i);
    expect(inspected.previewRows[3].errors.join(" ")).toContain("Unknown Bank");
    expect(inspected.previewRows[3].errors.join(" ")).toContain("NonExistentCat");
  });

  it("8. imports 'I paid for someone else' shared expenses with ₹0 myShare and flags unmapped people for review", () => {
    const headers = [
      "Date",
      "Type",
      "Amount",
      "Account",
      "Category",
      "Subcategory",
      "Paid By",
      "People involved",
      "Note",
    ];
    const mapping = autoDetectColumnMapping(headers);
    const inspected = analyzeExcelImportRows({
      fileName: "shared.xlsx",
      sheetName: "Transactions",
      headers,
      mapping,
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      people: PEOPLE,
      existingTransactions: [],
      rawRows: [
        {
          rowNumber: 2,
          cells: {
            Date: "12-12-2026",
            Type: "Expense",
            Amount: "300",
            Account: "PhonePe Wallet",
            Category: "Laundry",
            Subcategory: "Commercial Washing Machine",
            "Paid By": "I paid for someone else",
            "People involved": "JP, Naveen",
            Note: "Hostel laundry",
          },
        },
        {
          rowNumber: 3,
          cells: {
            Date: "12-12-2026",
            Type: "Expense",
            Amount: "100",
            Account: "Cash",
            Category: "Food",
            Subcategory: "",
            "Paid By": "I paid for someone else",
            "People involved": "UnknownFriend",
            Note: "Lunch",
          },
        },
      ],
    });

    expect(inspected.summary.validCount).toBe(2);
    expect(inspected.summary.reviewCount).toBe(1);
    const cleanShared = inspected.previewRows[0];
    expect(cleanShared.parsed.isShared).toBe(true);
    expect(cleanShared.parsed.mySharePaise).toBe("0");
    expect(cleanShared.parsed.shares).toEqual([
      { personId: "p-jp", personName: "JP", amountPaise: "15000" },
      { personId: "p-naveen", personName: "Naveen", amountPaise: "15000" },
    ]);

    const reviewShared = inspected.previewRows[1];
    expect(reviewShared.reviewRequired).toBe(true);
    expect(reviewShared.parsed.isShared).toBe(false);
  });

  it("7 & 10. enforces file validation, aborts on invalid unless valid_only is chosen, and commits inside one atomic prisma.$transaction", async () => {
    expect(() =>
      assertValidXlsxUpload("bad.csv", Buffer.from("a,b,c"))
    ).toThrow(/\.xlsx/i);
    expect(() =>
      assertValidXlsxUpload("forged.xlsx", Buffer.from("not-a-zip"))
    ).toThrow(/not a valid \.xlsx/i);

    const buf = await makeXlsxBuffer(
      ["Date", "Type", "Amount", "Account", "Category", "Note"],
      [
        ["12-12-2026", "Expense", "150", "Cash", "Food", "Valid row"],
        ["bad-date", "Expense", "-10", "Cash", "Food", "Invalid row"],
      ]
    );

    vi.spyOn(prisma.account, "findMany").mockResolvedValue(ACCOUNTS as never);
    vi.spyOn(prisma.category, "findMany").mockResolvedValue(CATEGORIES as never);
    vi.spyOn(prisma.person, "findMany").mockResolvedValue(PEOPLE as never);
    vi.spyOn(prisma.transaction, "findMany").mockResolvedValue([] as never);

    // Abort when invalidAction === "abort" (zero DB transaction started)
    const txSpy = vi.spyOn(prisma, "$transaction");
    await expect(
      commitExcelImport({
        fileName: "upload.xlsx",
        buffer: buf,
        duplicateAction: "skip",
        invalidAction: "abort",
      })
    ).rejects.toThrow(ServiceError);
    expect(txSpy).not.toHaveBeenCalled();

    // Import valid rows only inside prisma.$transaction
    const createdTxs: unknown[] = [];
    txSpy.mockImplementationOnce((async (cb: (tx: unknown) => Promise<unknown>) => {
      const txMock = {
        importBatch: {
          create: async () => ({ id: "batch-1" }),
        },
        transaction: {
          findUnique: async () => null,
          create: async (args: { data: unknown }) => {
            createdTxs.push(args.data);
            return { id: "tx-imported-1" };
          },
        },
        transactionShare: { createMany: async () => ({ count: 0 }) },
        importReviewItem: { create: async () => ({ id: "rev-1" }) },
      };
      return cb(txMock);
    }) as never);

    const summary = await commitExcelImport({
      fileName: "upload.xlsx",
      buffer: buf,
      duplicateAction: "skip",
      invalidAction: "valid_only",
    });

    expect(summary.importedCount).toBe(1);
    expect(summary.invalidCount).toBe(1);
    expect(summary.skippedCount).toBe(1);
    expect(createdTxs).toHaveLength(1);

    // Failed transaction propagates error (PostgreSQL rolls back batch)
    txSpy.mockRejectedValueOnce(new Error("Simulated DB constraint failure"));
    await expect(
      commitExcelImport({
        fileName: "upload.xlsx",
        buffer: buf,
        duplicateAction: "skip",
        invalidAction: "valid_only",
      })
    ).rejects.toThrow(/Simulated DB constraint failure/);
  });
});
