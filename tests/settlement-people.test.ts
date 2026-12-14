import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as peopleGet, POST as peoplePost } from "@/app/api/people/route";
import { createSessionToken } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { createPersonSchema } from "@/lib/validation/people";
import { ServiceError } from "@/services/errors";
import { createPerson, listPeople } from "@/services/people.service";
import { createSettlement, listSettlementsSummary } from "@/services/settlements.service";
import {
  filterEligibleSettlementPeople,
  type PersonPendingBalance,
} from "@/services/shared";

interface MockPerson {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

it("includes individual incoming and outgoing shares in the settlement summary", async () => {
  const occurredAt = new Date("2026-12-10T12:00:00.000Z");
  const person = { id: "jp", name: "JP" };
  const raw = {
    person,
    personId: person.id,
    amountPaise: 2500n,
    transaction: {
      id: "bill-one",
      amountPaise: 2500n,
      occurredAt,
      paidByPersonId: null,
      note: "Lunch",
      account: null,
      category: null,
      subcategory: null,
    },
    allocations: [],
  };
  vi.spyOn(prisma.transactionShare, "findMany").mockResolvedValue([
    { ...raw, id: "incoming" },
    {
      ...raw,
      id: "outgoing",
      transaction: { ...raw.transaction, id: "bill-two", paidByPersonId: person.id, note: "Bus" },
      allocations: [{
        amountPaise: 2500n,
        settlement: { id: "repayment", occurredAt, amountPaise: 2500n, note: null, account: { name: "Cash" } },
      }],
    },
  ] as never);
  vi.spyOn(prisma.settlement, "findMany").mockResolvedValue([]);

  const summary = await listSettlementsSummary();
  expect(summary.shares).toMatchObject([
    { shareId: "incoming", direction: "RECEIVED", remainingPaise: 2500 },
    { shareId: "outgoing", direction: "PAID", remainingPaise: 0, status: "SETTLED", note: "Bus" },
  ]);
});

async function makeAuthToken(): Promise<{ token: string; restore: () => void }> {
  const prevSecret = process.env.VAULT_SESSION_SECRET;
  process.env.VAULT_SESSION_SECRET =
    prevSecret || "test-session-secret-minimum-32-characters-long-1234";
  const { token } = await createSessionToken({
    name: "Dinesh",
    initials: "DK",
    secret: process.env.VAULT_SESSION_SECRET,
    ttlSeconds: 600,
  });
  return {
    token,
    restore: () => {
      if (prevSecret === undefined) delete process.env.VAULT_SESSION_SECRET;
      else process.env.VAULT_SESSION_SECRET = prevSecret;
    },
  };
}

function mockPeopleStore(initial: MockPerson[] = []) {
  const store: MockPerson[] = [...initial];

  vi.spyOn(prisma.person, "findMany").mockImplementation(((args?: {
    where?: { isActive?: boolean };
  }) => {
    const onlyActive = args?.where?.isActive === true;
    const rows = onlyActive ? store.filter((p) => p.isActive) : [...store];
    return Promise.resolve(rows.sort((a, b) => a.name.localeCompare(b.name)));
  }) as never);

  vi.spyOn(prisma.person, "findFirst").mockImplementation(((args?: {
    where?: { name?: { equals: string; mode?: string } };
  }) => {
    const target = args?.where?.name?.equals?.toLowerCase() ?? "";
    const found = store.find((p) => p.name.toLowerCase() === target) ?? null;
    return Promise.resolve(found);
  }) as never);

  vi.spyOn(prisma.person, "create").mockImplementation(((args: {
    data: { name: string; phone?: string | null; notes?: string | null };
  }) => {
    const now = new Date();
    const created: MockPerson = {
      id: `person-${store.length + 1}`,
      name: args.data.name,
      phone: args.data.phone ?? null,
      notes: args.data.notes ?? null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    store.push(created);
    return Promise.resolve(created);
  }) as never);

  return store;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Settlement people creation & validation", () => {
  it("trims names and rejects empty/whitespace-only names", async () => {
    const emptyParsed = createPersonSchema.safeParse({ name: "   " });
    expect(emptyParsed.success).toBe(false);

    const auth = await makeAuthToken();
    try {
      const req = new Request("http://localhost/api/people", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `vault_session=${auth.token}`,
        },
        body: JSON.stringify({ name: "   ", notes: "test" }),
      });
      const res = await peoplePost(req);
      expect(res.status).toBe(400);
    } finally {
      auth.restore();
    }
  });

  it("creates a person via POST /api/people, lists them in active people, and rejects case-insensitive duplicates", async () => {
    mockPeopleStore();
    const auth = await makeAuthToken();
    try {
      const createReq = new Request("http://localhost/api/people", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `vault_session=${auth.token}`,
        },
        body: JSON.stringify({ name: "  Rahul  ", notes: "Hostel" }),
      });
      const createRes = await peoplePost(createReq);
      expect(createRes.status).toBe(201);
      const createdJson = (await createRes.json()) as {
        person: { id: string; name: string; notes: string | null; isActive: boolean };
      };
      expect(createdJson.person.name).toBe("Rahul");
      expect(createdJson.person.notes).toBe("Hostel");
      expect(createdJson.person.isActive).toBe(true);

      // Appears in active people list (shared across Settings, Expense, Settlement)
      const listRes = await peopleGet(
        new Request("http://localhost/api/people", {
          headers: { cookie: `vault_session=${auth.token}` },
        })
      );
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { people: Array<{ id: string; name: string }> };
      expect(listJson.people.some((p) => p.id === createdJson.person.id)).toBe(true);

      // Case-insensitive duplicate rejected with 409
      const dupReq = new Request("http://localhost/api/people", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `vault_session=${auth.token}`,
        },
        body: JSON.stringify({ name: "rahul" }),
      });
      const dupRes = await peoplePost(dupReq);
      expect(dupRes.status).toBe(409);
    } finally {
      auth.restore();
    }
  });

  it("excludes archived people from active list and blocks recreating them by name", async () => {
    const now = new Date();
    mockPeopleStore([
      {
        id: "person-active",
        name: "JP",
        phone: null,
        notes: null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "person-archived",
        name: "OldFriend",
        phone: null,
        notes: null,
        isActive: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const active = await listPeople();
    expect(active.map((p) => p.name)).toEqual(["JP"]);

    await expect(
      createPerson({ name: "oldfriend", phone: null, notes: null })
    ).rejects.toThrow(ServiceError);

    try {
      await createPerson({ name: "oldfriend", phone: null, notes: null });
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).code).toBe("PERSON_ARCHIVED");
      expect((err as ServiceError).status).toBe(409);
    }
  });

  it("blocks settlement for a new person with zero pending balance, then allows it once pending shares exist", async () => {
    const mockCash = {
      id: "acc-cash",
      name: "Cash",
      slug: "cash",
      type: "CASH",
      isActive: true,
    };
    const mockPerson = { id: "person-new", name: "Kiran" };

    // Case 1: Person has zero pending shares -> rejected
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => mockPerson },
        account: { findUnique: async () => mockCash },
        transactionShare: { findMany: async () => [] },
      };
      return cb(txMock);
    }) as never);

    await expect(
      createSettlement({
        personId: mockPerson.id,
        direction: "RECEIVED",
        accountId: mockCash.id,
        paymentMethod: "CASH",
        scope: "ALL",
        amountPaise: 10000n,
        occurredAt: new Date("2026-12-12T12:00:00Z"),
        note: null,
      })
    ).rejects.toThrow(/no pending/i);

    // Case 2: Person has a pending share (e.g. from "I paid for someone else") -> succeeds
    const now = new Date("2026-12-12T12:00:00Z");
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      cb: (tx: unknown) => Promise<unknown>
    ) => {
      const txMock = {
        person: { findUnique: async () => mockPerson },
        account: { findUnique: async () => mockCash },
        transactionShare: {
          findMany: async () => [
            {
              id: "share-1",
              amountPaise: 15000n,
              allocations: [],
              transaction: {
                id: "tx-1",
                occurredAt: now,
                createdAt: now,
                note: "Lunch",
                category: { slug: "food" },
              },
            },
          ],
        },
        settlement: {
          create: async () => ({
            id: "settle-1",
            personId: mockPerson.id,
            person: { name: mockPerson.name },
            direction: "RECEIVED",
            amountPaise: 15000n,
            accountId: mockCash.id,
            account: { name: mockCash.name },
            occurredAt: now,
            note: "Settled in cash",
            createdAt: now,
            allocations: [
              {
                id: "alloc-1",
                shareId: "share-1",
                amountPaise: 15000n,
                share: {
                  transaction: { id: "tx-1", note: "Lunch", occurredAt: now },
                },
              },
            ],
          }),
        },
        settlementAllocation: {
          create: async () => ({ id: "alloc-1" }),
        },
      };
      return cb(txMock);
    }) as never);

    const result = await createSettlement({
      personId: mockPerson.id,
      direction: "RECEIVED",
      accountId: mockCash.id,
      paymentMethod: "CASH",
      scope: "ALL",
      amountPaise: 15000n,
      occurredAt: now,
      note: "Settled in cash",
    });

    expect(result.amountPaise).toBe(15000);
    expect(result.remainingPendingPaise).toBe(0);
  });

  it("filters eligible people strictly by positive pending balance for Received and Paid directions", () => {
    const people = [
      { id: "p-jp", name: "JP", isActive: true },
      { id: "p-madhan", name: "Madhan", isActive: true },
      { id: "p-naveen", name: "Naveen", isActive: true },
      { id: "p-archived", name: "Old", isActive: false },
    ];
    const pendingByPerson: Record<string, PersonPendingBalance> = {
      "p-jp": { receivedPaise: 13000, paidPaise: 0 },
      "p-madhan": { receivedPaise: 0, paidPaise: 0 },
      "p-naveen": { receivedPaise: 0, paidPaise: 45000 },
      "p-archived": { receivedPaise: 5000, paidPaise: 5000 },
    };

    const receivedEligible = filterEligibleSettlementPeople(
      people,
      pendingByPerson,
      "RECEIVED"
    );
    expect(receivedEligible.map((p) => p.name)).toEqual(["JP"]);

    const paidEligible = filterEligibleSettlementPeople(
      people,
      pendingByPerson,
      "PAID"
    );
    expect(paidEligible.map((p) => p.name)).toEqual(["Naveen"]);
  });

  it("creating a new person never creates a settlement", async () => {
    mockPeopleStore();
    const settlementCreateSpy = vi.spyOn(prisma.settlement, "create");

    const created = await createPerson({ name: "Madhan", phone: null, notes: null });
    expect(created.name).toBe("Madhan");
    expect(settlementCreateSpy).not.toHaveBeenCalled();
  });
});
