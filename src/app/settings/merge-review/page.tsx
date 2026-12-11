import { redirect } from "next/navigation";
import { MergeReviewClient } from "@/components/merge/MergeReviewClient";
import { getServerSession } from "@/lib/auth/middleware";
import { prisma } from "@/lib/db";
import { listAccountsWithBalances } from "@/services/accounts.service";
import { getCurrentMonthString } from "@/services/balance";
import { listCategoriesHierarchy } from "@/services/categories.service";
import { createPrismaExpensesMergeGateway } from "@/services/merge/expenses.merger";

export const dynamic = "force-dynamic";

export default async function MergeReviewPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const gateway = createPrismaExpensesMergeGateway(prisma);
  const [items, latestBatch, accRes, categories, txs] = await Promise.all([
    gateway.listMergeReviewItems({ status: "ALL" }),
    prisma.importBatch.findFirst({
      where: { sourceType: "EXPENSES_MERGE" },
      orderBy: { createdAt: "desc" },
    }),
    listAccountsWithBalances(),
    listCategoriesHierarchy(),
    prisma.transaction.findMany({
      where: { isDeleted: false },
      orderBy: [{ occurredAt: "desc" }],
      take: 250,
      select: {
        id: true,
        occurredAt: true,
        type: true,
        amountPaise: true,
        note: true,
        account: { select: { name: true } },
        category: { select: { name: true } },
      },
    }),
  ]);

  const summary = (latestBatch?.summary as Record<string, unknown> | null) ?? null;

  return (
    <MergeReviewClient
      initialItems={items}
      latestBatchSummary={
        latestBatch
          ? {
              id: latestBatch.id,
              sourceFile: latestBatch.sourceFile,
              createdAt: latestBatch.createdAt.toISOString(),
              matchedCount:
                typeof summary?.matchedCount === "number"
                  ? summary.matchedCount
                  : undefined,
              uniqueTransactionsEnrichedCount:
                typeof summary?.uniqueTransactionsEnrichedCount === "number"
                  ? summary.uniqueTransactionsEnrichedCount
                  : undefined,
              overlappingEntriesMergedCount:
                typeof summary?.overlappingEntriesMergedCount === "number"
                  ? summary.overlappingEntriesMergedCount
                  : undefined,
              ambiguousCount:
                typeof summary?.ambiguousCount === "number"
                  ? summary.ambiguousCount
                  : undefined,
              unmatchedCount:
                typeof summary?.unmatchedCount === "number"
                  ? summary.unmatchedCount
                  : undefined,
              totalsConsistent:
                typeof summary?.totalsConsistent === "boolean"
                  ? summary.totalsConsistent
                  : undefined,
            }
          : null
      }
      accounts={accRes.accounts}
      categories={categories}
      recentTransactions={txs.map((t) => ({
        id: t.id,
        occurredAt: t.occurredAt.toISOString(),
        type: t.type as "EXPENSE" | "INCOME" | "TRANSFER",
        amountPaise: t.amountPaise.toString(),
        accountName: t.account?.name ?? null,
        categoryName: t.category?.name ?? null,
        note: t.note,
      }))}
      currentMonth={getCurrentMonthString()}
      ownerInitials={session.initials}
    />
  );
}
