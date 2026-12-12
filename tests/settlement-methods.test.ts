import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as settlementsPost } from "@/app/api/settlements/route";
import { createSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/services/errors";
import { createSettlement } from "@/services/settlements.service";
import {
  isCashSettlementAccount,
  isUpiCapableAccount,
  validateSettlementAccountForMethod,
  type SettlementAccountTarget,
} from "@/services/shared";

const ACC_SBI: SettlementAccountTarget = {
  id: "acc-sbi",
  name: "SBI",
  slug: "sbi",
  type: "BANK",
  isActive: true,
};
const ACC_PHONEPE: SettlementAccountTarget = {
  id: "acc-phonepe",
  name: "PhonePe Wallet",
  slug: "phonepe-wallet",
  type: "WALLET",
  isActive: true,
};
const ACC_CASH: SettlementAccountTarget = {
  id: "acc-cash",
  name: "Cash",
  slug: "cash",
  type: "CASH",
  isActive: true,
};
const ACC_AIRTEL_ACTIVE: SettlementAccountTarget = {
  id: "acc-airtel",
  name: "Airtel Account",
  slug: "airtel-account",
  type: "TELECOM",
  isActive: true,
};
const ACC_AIRTEL_ARCHIVED: SettlementAccountTarget = {
  id: "acc-airtel-archived",
  name: "Airtel Account",
  slug: "airtel-account",
  type: "TELECOM",
  isActive: false,
};
const ACC_SBI_ARCHIVED: SettlementAccountTarget = {
  id: "acc-sbi-archived",
  name: "SBI Old",
  slug: "sbi-old",
  type: "BANK",
  isActive: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Settlement Payment Method Account Filtering & Validation", () => {
  it("1. Cash payment allows only Cash account (SBI, PhonePe Wallet, and Airtel are excluded)", () => {
    const all = [ACC_SBI, ACC_CASH, ACC_PHONEPE, ACC_AIRTEL_ACTIVE];
    const cashMatches = all.filter((a) => a.isActive && isCashSettlementAccount(a));

    expect(cashMatches.map((a) => a.slug)).toEqual(["cash"]);
    expect(isCashSettlementAccount(ACC_SBI)).toBe(false);
    expect(isCashSettlementAccount(ACC_PHONEPE)).toBe(false);
    expect(() =>
      validateSettlementAccountForMethod({ account: ACC_CASH, paymentMethod: "CASH" })
    ).not.toThrow();
  });

  it("2. UPI payment allows only active SBI and PhonePe Wallet (Cash, Airtel, and archived accounts excluded)", () => {
    const all = [
      ACC_SBI,
      ACC_CASH,
      ACC_PHONEPE,
      ACC_AIRTEL_ACTIVE,
      ACC_AIRTEL_ARCHIVED,
      ACC_SBI_ARCHIVED,
    ];
    const upiAllowed = all.filter((a) => isUpiCapableAccount(a));

    expect(upiAllowed.map((a) => a.slug)).toEqual(["sbi", "phonepe-wallet"]);
    expect(isUpiCapableAccount(ACC_CASH)).toBe(false);
    expect(isUpiCapableAccount(ACC_AIRTEL_ACTIVE)).toBe(false);
    expect(isUpiCapableAccount(ACC_AIRTEL_ARCHIVED)).toBe(false);
    expect(isUpiCapableAccount(ACC_SBI_ARCHIVED)).toBe(false);
  });

  it("3. validateSettlementAccountForMethod enforces strict Cash and UPI rules for both directions", () => {
    expect(() =>
      validateSettlementAccountForMethod({ account: ACC_SBI, paymentMethod: "CASH" })
    ).toThrowError(ServiceError);

    expect(() =>
      validateSettlementAccountForMethod({ account: ACC_PHONEPE, paymentMethod: "CASH" })
    ).toThrowError(ServiceError);

    expect(() =>
      validateSettlementAccountForMethod({ account: ACC_CASH, paymentMethod: "UPI" })
    ).toThrowError(ServiceError);

    expect(() =>
      validateSettlementAccountForMethod({
        account: ACC_SBI_ARCHIVED,
        paymentMethod: "UPI",
      })
    ).toThrowError(ServiceError);

    expect(() =>
      validateSettlementAccountForMethod({
        account: ACC_AIRTEL_ACTIVE,
        paymentMethod: "UPI",
      })
    ).toThrowError(ServiceError);
  });

  it("4. Server createSettlement and POST /api/settlements reject invalid Cash+SBI, Cash+PhonePe, UPI+Cash, and UPI+archived combinations", async () => {
    const mockTxWithAccount = (account: SettlementAccountTarget | null) => ({
      person: {
        findUnique: vi.fn().mockResolvedValue({ id: "person-1", name: "JP" }),
      },
      account: {
        findUnique: vi.fn().mockResolvedValue(account),
      },
      transactionShare: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const spy = vi.spyOn(prisma, "$transaction");

    // Cash + SBI -> 400 CASH_ACCOUNT_REQUIRED
    spy.mockImplementationOnce(async (cb) => cb(mockTxWithAccount(ACC_SBI) as never));
    await expect(
      createSettlement({
        personId: "person-1",
        direction: "RECEIVED",
        accountId: ACC_SBI.id,
        paymentMethod: "CASH",
        scope: "ALL",
        amountPaise: 5000n,
        occurredAt: new Date("2026-12-12T12:00:00Z"),
        note: null,
      })
    ).rejects.toMatchObject({ status: 400, code: "CASH_ACCOUNT_REQUIRED" });

    // Cash + PhonePe Wallet -> 400 CASH_ACCOUNT_REQUIRED (also on PAID direction)
    spy.mockImplementationOnce(async (cb) =>
      cb(mockTxWithAccount(ACC_PHONEPE) as never)
    );
    await expect(
      createSettlement({
        personId: "person-1",
        direction: "PAID",
        accountId: ACC_PHONEPE.id,
        paymentMethod: "CASH",
        scope: "ALL",
        amountPaise: 5000n,
        occurredAt: new Date("2026-12-12T12:00:00Z"),
        note: null,
      })
    ).rejects.toMatchObject({ status: 400, code: "CASH_ACCOUNT_REQUIRED" });

    // UPI + Cash -> 400 UPI_ACCOUNT_REQUIRED (via POST /api/settlements route handler)
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";
    try {
      const { token } = await createSessionToken({
        name: "Dinesh",
        initials: "DK",
        secret: process.env.VAULT_SESSION_SECRET,
        ttlSeconds: 600,
      });

      spy.mockImplementationOnce(async (cb) => cb(mockTxWithAccount(ACC_CASH) as never));
      const upiCashReq = new Request("http://localhost:3000/api/settlements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `vault_session=${token}`,
        },
        body: JSON.stringify({
          personId: "person-1",
          direction: "RECEIVED",
          accountId: ACC_CASH.id,
          paymentMethod: "UPI",
          amountRupees: "50.00",
          occurredAt: "2026-12-12",
        }),
      });
      const upiCashRes = await settlementsPost(upiCashReq);
      expect(upiCashRes.status).toBe(400);
      const upiCashJson = (await upiCashRes.json()) as {
        error?: { code?: string };
      };
      expect(upiCashJson.error?.code).toBe("UPI_ACCOUNT_REQUIRED");

      // UPI + archived account -> 400 ACCOUNT_INACTIVE
      spy.mockImplementationOnce(async (cb) =>
        cb(mockTxWithAccount(ACC_SBI_ARCHIVED) as never)
      );
      const upiArchivedReq = new Request("http://localhost:3000/api/settlements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `vault_session=${token}`,
        },
        body: JSON.stringify({
          personId: "person-1",
          direction: "PAID",
          accountId: ACC_SBI_ARCHIVED.id,
          paymentMethod: "UPI",
          amountRupees: "50.00",
          occurredAt: "2026-12-12",
        }),
      });
      const upiArchivedRes = await settlementsPost(upiArchivedReq);
      expect(upiArchivedRes.status).toBe(400);
      const upiArchivedJson = (await upiArchivedRes.json()) as {
        error?: { code?: string };
      };
      expect(upiArchivedJson.error?.code).toBe("ACCOUNT_INACTIVE");
    } finally {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    }
  });
});
