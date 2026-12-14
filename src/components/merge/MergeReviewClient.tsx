"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { VaultPage } from "@/components/layout/VaultShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";
import { ResponsiveOverlay } from "@/components/ui/ResponsiveOverlay";
import { formatDateFull } from "@/lib/date";
import { formatInrFromPaise, paiseToDecimalString } from "@/lib/money";
import type { AccountOptionDTO } from "@/services/accounts.service";
import type { CategoryDTO } from "@/services/categories.service";
import type { MergeReviewItemDTO } from "@/services/merge/expenses.merger";

export interface LedgerPickerTransaction {
  id: string;
  occurredAt: string;
  type: "EXPENSE" | "INCOME" | "TRANSFER";
  amountPaise: string;
  accountName: string | null;
  categoryName: string | null;
  note: string | null;
}

export interface MergeReviewClientProps {
  initialItems: MergeReviewItemDTO[];
  latestBatchSummary: {
    id: string;
    sourceFile: string;
    createdAt: string;
    matchedCount?: number;
    uniqueTransactionsEnrichedCount?: number;
    overlappingEntriesMergedCount?: number;
    ambiguousCount?: number;
    unmatchedCount?: number;
    totalsConsistent?: boolean;
  } | null;
  accounts: AccountOptionDTO[];
  categories: CategoryDTO[];
  recentTransactions: LedgerPickerTransaction[];
  currentMonth: string;
}

function summarizeRawRow(raw: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof raw.tripEvent === "string" && raw.tripEvent) {
    parts.push(`Trip: ${raw.tripEvent}`);
  }
  if (typeof raw.from === "string" && typeof raw.to === "string") {
    parts.push(`${raw.from} → ${raw.to}`);
  }
  if (typeof raw.mode === "string" && raw.mode) {
    parts.push(raw.mode);
  }
  if (typeof raw.food === "string" && raw.food) {
    parts.push(raw.food);
  }
  if (typeof raw.place === "string" && raw.place) {
    parts.push(`@ ${raw.place}`);
  }
  if (typeof raw.description === "string" && raw.description) {
    parts.push(raw.description);
  }
  if (typeof raw.fromTo === "string" && raw.fromTo) {
    parts.push(`From/To: ${raw.fromTo}`);
  }
  if (typeof raw.creditDebit === "string" && raw.creditDebit) {
    parts.push(raw.creditDebit);
  }
  if (typeof raw.extraDescription === "string" && raw.extraDescription) {
    parts.push(raw.extraDescription);
  }
  return parts.join(" · ");
}

export function MergeReviewClient({
  initialItems,
  latestBatchSummary,
  accounts,
  categories,
  recentTransactions,
  currentMonth,
}: MergeReviewClientProps) {
  const router = useRouter();
  const [items, setItems] = useState<MergeReviewItemDTO[]>(initialItems);
  const [statusFilter, setStatusFilter] = useState<"PENDING" | "RESOLVED" | "DISMISSED" | "ALL">("PENDING");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Selected candidate radio per review item
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const item of initialItems) {
      if (item.candidates[0]?.transactionId) {
        map[item.id] = item.candidates[0].transactionId;
      }
    }
    return map;
  });

  // Fallback manual picker / Create New modal state
  const [manualMergeItem, setManualMergeItem] = useState<MergeReviewItemDTO | null>(null);
  const [manualSearch, setManualSearch] = useState("");
  const [manualTxId, setManualTxId] = useState("");
  const [applyShareOnMerge, setApplyShareOnMerge] = useState(true);

  const [createItem, setCreateItem] = useState<MergeReviewItemDTO | null>(null);
  const [createType, setCreateType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [createAccountId, setCreateAccountId] = useState(accounts[0]?.id ?? "");
  const [createCategoryId, setCreateCategoryId] = useState("");
  const [createDate, setCreateDate] = useState("");
  const [createAmount, setCreateAmount] = useState("");
  const [createNote, setCreateNote] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  async function refreshItems() {
    const res = await fetch("/api/merge/review?status=ALL");
    if (res.ok) {
      const json = (await res.json()) as { items: MergeReviewItemDTO[] };
      setItems(json.items);
    }
  }

  async function handleMerge(reviewId: string, targetTransactionId: string, applySharePlan = true) {
    setBusyId(reviewId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/merge/review/${reviewId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "MERGE_INTO_TRANSACTION",
          targetTransactionId,
          applySharePlan,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setErrorMsg(json.error?.message ?? "Could not merge review item.");
        return;
      }
      await refreshItems();
      setManualMergeItem(null);
    } catch {
      setErrorMsg("Network error while merging.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismiss(reviewId: string) {
    setBusyId(reviewId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/merge/review/${reviewId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DISMISS",
          resolutionNote: "Dismissed during manual review (overlap or skipped).",
        }),
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message?: string } };
        setErrorMsg(json.error?.message ?? "Could not dismiss item.");
        return;
      }
      await refreshItems();
    } catch {
      setErrorMsg("Network error while dismissing item.");
    } finally {
      setBusyId(null);
    }
  }

  function openCreateMissing(item: MergeReviewItemDTO) {
    const rawDate =
      typeof item.rawRow.date === "string"
        ? item.rawRow.date.slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const rawAmt = item.rawRow.amount;
    const amtNum =
      typeof rawAmt === "object" && rawAmt !== null && "result" in rawAmt
        ? Number((rawAmt as { result?: unknown }).result ?? 0)
        : Number(rawAmt ?? 0);

    const creditDebit =
      typeof item.rawRow.creditDebit === "string"
        ? item.rawRow.creditDebit.toLowerCase()
        : "";
    setCreateType(creditDebit === "credit" ? "INCOME" : "EXPENSE");

    const modeHint = String(
      item.rawRow.payment ?? item.rawRow.mode ?? ""
    ).toLowerCase();
    const matchedAcc = accounts.find((a) => {
      if (modeHint.includes("cash")) return a.name === "Cash";
      if (modeHint.includes("wallet") || modeHint.includes("phonepe")) {
        return a.name === "PhonePe Wallet";
      }
      if (modeHint.includes("airtel")) return a.name === "Airtel Account";
      if (modeHint.includes("sbi")) return a.name === "SBI";
      return false;
    });
    setCreateAccountId(matchedAcc?.id ?? accounts[0]?.id ?? "");

    const catGuessName = item.suggestedEnrichment?.categoryName;
    const matchedCat = catGuessName
      ? categories.find((c) => c.name === catGuessName)
      : undefined;
    setCreateCategoryId(matchedCat?.id ?? "");
    setCreateDate(rawDate);
    setCreateAmount(Number.isFinite(amtNum) && amtNum > 0 ? amtNum.toFixed(2) : "");
    setCreateNote(item.suggestedEnrichment?.noteAddition ?? "");
    setCreateError(null);
    setCreateItem(item);
  }

  async function submitCreateMissing(e: FormEvent) {
    e.preventDefault();
    if (!createItem) return;
    setCreateError(null);
    setBusyId(createItem.id);
    try {
      const res = await fetch(`/api/merge/review/${createItem.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_NEW",
          createPayload: {
            type: createType,
            accountId: createAccountId,
            categoryId: createCategoryId || null,
            occurredAt: `${createDate}T12:00:00.000Z`,
            amountRupees: createAmount,
            note: createNote || null,
          },
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setCreateError(json.error?.message ?? "Failed to create missing transaction.");
        return;
      }
      await refreshItems();
      setCreateItem(null);
    } catch {
      setCreateError("Network error while creating transaction.");
    } finally {
      setBusyId(null);
    }
  }

  const pendingCount = items.filter((i) => i.status === "PENDING").length;
  const resolvedCount = items.filter((i) => i.status === "RESOLVED").length;
  const dismissedCount = items.filter((i) => i.status === "DISMISSED").length;
  const visibleItems = items.filter(
    (i) => statusFilter === "ALL" || i.status === statusFilter
  );

  const filteredPickerTxs = recentTransactions.filter((t) => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (t.note ?? "").toLowerCase().includes(q) ||
      (t.accountName ?? "").toLowerCase().includes(q) ||
      (t.categoryName ?? "").toLowerCase().includes(q) ||
      paiseToDecimalString(BigInt(t.amountPaise)).includes(q) ||
      t.occurredAt.slice(0, 10).includes(q)
    );
  });

  return (
    <VaultPage
      month={currentMonth}
      onTransactionSaved={() => router.refresh()}
      accounts={accounts}
      categories={categories}
    >
      <div className="flex flex-wrap items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <Link
            href="/settings"
            className="inline-flex items-center gap-xs font-body text-body-sm text-text-secondary hover:text-on-background w-fit"
          >
            <MaterialIcon name="arrow_back" size={16} />
            <span>Back to Settings</span>
          </Link>
          <h1 className="font-headline text-headline-lg text-on-background">
            Expenses Merge Review
          </h1>
          <p className="font-body text-body-sm text-text-secondary">
            Uncertain or unmatched rows from Expenses.xlsx. Merge enrichment details
            into an existing Money Manager transaction or dismiss overlaps without
            duplicating balances.
          </p>
        </div>
      </div>

      {latestBatchSummary ? (
        <section className="bg-surface border border-border rounded-lg p-lg grid grid-cols-2 sm:grid-cols-5 gap-md">
          <div>
            <span className="font-label text-label-xs uppercase text-text-secondary block">
              AUTO-MATCHED
            </span>
            <span className="font-mono text-mono-lg text-strong-accent tabular-nums">
              {latestBatchSummary.matchedCount ?? 0}
            </span>
          </div>
          <div>
            <span className="font-label text-label-xs uppercase text-text-secondary block">
              TXS ENRICHED
            </span>
            <span className="font-mono text-mono-lg text-on-surface tabular-nums">
              {latestBatchSummary.uniqueTransactionsEnrichedCount ?? 0}
            </span>
          </div>
          <div>
            <span className="font-label text-label-xs uppercase text-text-secondary block">
              OVERLAPS MERGED
            </span>
            <span className="font-mono text-mono-lg text-on-surface tabular-nums">
              {latestBatchSummary.overlappingEntriesMergedCount ?? 0}
            </span>
          </div>
          <div>
            <span className="font-label text-label-xs uppercase text-text-secondary block">
              AMBIGUOUS
            </span>
            <span className="font-mono text-mono-lg text-warning tabular-nums">
              {latestBatchSummary.ambiguousCount ?? 0}
            </span>
          </div>
          <div>
            <span className="font-label text-label-xs uppercase text-text-secondary block">
              UNMATCHED
            </span>
            <span className="font-mono text-mono-lg text-text-secondary tabular-nums">
              {latestBatchSummary.unmatchedCount ?? 0}
            </span>
          </div>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-xs">
        {(
          [
            { key: "PENDING", label: `Pending (${pendingCount})` },
            { key: "RESOLVED", label: `Resolved (${resolvedCount})` },
            { key: "DISMISSED", label: `Dismissed (${dismissedCount})` },
            { key: "ALL", label: `All (${items.length})` },
          ] as const
        ).map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-md py-sm rounded-sm font-label text-label-sm border transition-colors ${
                active
                  ? "bg-positive-tint text-on-positive-tint border-strong-accent"
                  : "bg-surface text-text-secondary border-border hover:bg-surface-hover"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="bg-negative-tint border border-border rounded-lg p-md font-body text-body-sm text-on-negative-tint"
        >
          {errorMsg}
        </div>
      ) : null}

      {visibleItems.length === 0 ? (
        <section className="bg-surface border border-border rounded-lg p-2xl text-center flex flex-col items-center gap-sm">
          <MaterialIcon name="check_circle" size={24} className="text-strong-accent" />
          <p className="font-body text-body-md text-on-surface">
            No {statusFilter === "ALL" ? "" : statusFilter.toLowerCase()} merge review
            items.
          </p>
          <p className="font-body text-body-sm text-text-secondary">
            Run <code className="font-mono text-on-surface">npm run merge:expenses</code>{" "}
            after importing Money Manager transactions to scan for enrichment details.
          </p>
        </section>
      ) : (
        <div className="flex flex-col gap-md">
          {visibleItems.map((item) => {
            const selectedCandidate = selectedTargets[item.id] ?? "";
            const isPending = item.status === "PENDING";
            const rawDateStr =
              typeof item.rawRow.date === "string"
                ? item.rawRow.date.slice(0, 10)
                : "";
            const rawAmtObj = item.rawRow.amount;
            const rawAmtValue =
              typeof rawAmtObj === "object" &&
              rawAmtObj !== null &&
              "result" in rawAmtObj
                ? Number((rawAmtObj as { result?: unknown }).result ?? 0)
                : Number(rawAmtObj ?? 0);
            const amountPaise = BigInt(Math.round(rawAmtValue * 100));

            return (
              <section
                key={item.id}
                className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-md"
              >
                <div className="flex flex-wrap items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <div className="flex flex-wrap items-center gap-xs">
                      <Badge
                        variant={
                          item.status === "PENDING"
                            ? "warning"
                            : item.status === "RESOLVED"
                              ? "success"
                              : "neutral"
                        }
                      >
                        {item.status}
                      </Badge>
                      <span className="font-label text-label-xs uppercase text-text-secondary">
                        {item.sourceSheet.trim()} · Row {item.sourceRow}
                      </span>
                      <span className="font-mono text-mono-sm text-text-secondary">
                        {rawDateStr}
                      </span>
                    </div>
                    <h2 className="font-body text-body-lg text-on-surface">
                      {summarizeRawRow(item.rawRow) || item.reasonCode}
                    </h2>
                    <p className="font-body text-body-sm text-text-secondary">
                      {item.reasonMessage}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="font-mono text-mono-lg text-on-surface tabular-nums block">
                      {formatInrFromPaise(amountPaise)}
                    </span>
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      {String(item.rawRow.payment ?? item.rawRow.mode ?? item.sourceSheet.trim())}
                    </span>
                  </div>
                </div>

                {item.suggestedEnrichment?.sharePlan ? (
                  <div className="bg-surface-raised border border-border rounded-md px-md py-sm font-body text-body-sm text-text-secondary">
                    <span className="text-strong-accent font-semibold">Share hint:</span>{" "}
                    Equal split with{" "}
                    {item.suggestedEnrichment.sharePlan.participantNames.join(", ")}{" "}
                    ({item.suggestedEnrichment.sharePlan.reason})
                  </div>
                ) : null}

                {item.candidates.length > 0 ? (
                  <div className="flex flex-col gap-xs">
                    <span className="font-label text-label-xs uppercase text-text-secondary">
                      CANDIDATE LEDGER TRANSACTIONS
                    </span>
                    <div className="flex flex-col gap-xs">
                      {item.candidates.map((cand) => {
                        const checked = selectedCandidate === cand.transactionId;
                        return (
                          <label
                            key={cand.transactionId}
                            className={`flex flex-wrap items-center justify-between gap-md p-md rounded-md border cursor-pointer transition-colors ${
                              checked
                                ? "bg-surface-raised border-strong-accent"
                                : "bg-background border-border hover:bg-surface-hover"
                            }`}
                          >
                            <div className="flex items-start gap-sm min-w-0">
                              {isPending ? (
                                <input
                                  type="radio"
                                  name={`cand-${item.id}`}
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedTargets((prev) => ({
                                      ...prev,
                                      [item.id]: cand.transactionId,
                                    }))
                                  }
                                  className="mt-1 accent-primary"
                                />
                              ) : null}
                              <div className="flex flex-col min-w-0">
                                <span className="font-body text-body-md text-on-surface">
                                  {cand.note ?? "Untitled transaction"}
                                </span>
                                <span className="font-body text-body-sm text-text-secondary">
                                  {formatDateFull(cand.occurredAt)} ·{" "}
                                  {cand.accountName ?? "External"} ·{" "}
                                  {cand.categoryName ?? "Transfer"}
                                  {cand.subcategoryName
                                    ? ` / ${cand.subcategoryName}`
                                    : ""}{" "}
                                  · Score {cand.score}
                                </span>
                              </div>
                            </div>
                            <span className="font-mono text-mono-md text-on-surface tabular-nums shrink-0">
                              {formatInrFromPaise(BigInt(cand.amountPaise))}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {isPending ? (
                  <div className="flex flex-wrap items-center gap-sm pt-xs">
                    {selectedCandidate ? (
                      <Button
                        variant="primary"
                        leadingIcon="merge_type"
                        disabled={busyId === item.id}
                        onClick={() => void handleMerge(item.id, selectedCandidate)}
                      >
                        <span>
                          {busyId === item.id ? "Merging…" : "Merge Into Selected"}
                        </span>
                      </Button>
                    ) : null}

                    <Button
                      variant="secondary"
                      leadingIcon="search"
                      disabled={busyId === item.id}
                      onClick={() => {
                        setManualMergeItem(item);
                        setManualSearch("");
                        setManualTxId(selectedCandidate || "");
                        setApplyShareOnMerge(true);
                      }}
                    >
                      <span>Pick Another Transaction</span>
                    </Button>

                    <Button
                      variant="secondary"
                      leadingIcon="add_circle_outline"
                      disabled={busyId === item.id}
                      onClick={() => openCreateMissing(item)}
                    >
                      <span>Create Missing</span>
                    </Button>

                    <Button
                      variant="tertiary"
                      leadingIcon="close"
                      disabled={busyId === item.id}
                      onClick={() => void handleDismiss(item.id)}
                    >
                      <span>Dismiss / Skip Overlap</span>
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-md text-body-sm text-text-secondary">
                    <span>Action: {item.resolutionAction ?? item.status}</span>
                    {item.resolvedTransactionId ? (
                      <Link
                        href={`/transactions/${item.resolvedTransactionId}`}
                        prefetch={false}
                        className="text-strong-accent hover:underline"
                      >
                        View linked transaction →
                      </Link>
                    ) : null}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Manual Transaction Picker Modal */}
      <ResponsiveOverlay
        open={Boolean(manualMergeItem)}
        onClose={() => setManualMergeItem(null)}
        variant="modal"
        title="Pick Existing Transaction"
      >
        {manualMergeItem ? (
          <div className="flex flex-col gap-md">
            <p className="font-body text-body-sm text-text-secondary">
              Merging {manualMergeItem.sourceSheet.trim()} Row{" "}
              {manualMergeItem.sourceRow}: {summarizeRawRow(manualMergeItem.rawRow)}
            </p>
            <InputField
              label="Search recent ledger transactions"
              placeholder="Search note, account, date, or amount..."
              value={manualSearch}
              onChange={(e) => setManualSearch(e.target.value)}
            />
            <div className="max-h-64 overflow-y-auto flex flex-col gap-xs border border-border rounded-md p-sm">
              {filteredPickerTxs.slice(0, 25).map((tx) => (
                <label
                  key={tx.id}
                  className={`flex items-center justify-between gap-sm p-sm rounded cursor-pointer ${
                    manualTxId === tx.id
                      ? "bg-surface-raised border border-strong-accent"
                      : "hover:bg-surface-hover"
                  }`}
                >
                  <div className="flex items-center gap-sm min-w-0">
                    <input
                      type="radio"
                      name="manual-tx-pick"
                      checked={manualTxId === tx.id}
                      onChange={() => setManualTxId(tx.id)}
                      className="accent-primary"
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="font-body text-body-sm text-on-surface truncate">
                        {tx.note ?? "Untitled"}
                      </span>
                      <span className="font-body text-label-xs text-text-secondary">
                        {tx.occurredAt.slice(0, 10)} · {tx.accountName ?? "External"}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                    {formatInrFromPaise(BigInt(tx.amountPaise))}
                  </span>
                </label>
              ))}
            </div>

            {manualMergeItem.suggestedEnrichment?.sharePlan ? (
              <label className="flex items-center gap-sm font-body text-body-sm text-on-surface">
                <input
                  type="checkbox"
                  checked={applyShareOnMerge}
                  onChange={(e) => setApplyShareOnMerge(e.target.checked)}
                  className="accent-primary"
                />
                <span>
                  Also apply shared split with{" "}
                  {manualMergeItem.suggestedEnrichment.sharePlan.participantNames.join(", ")}
                </span>
              </label>
            ) : null}

            <div className="flex flex-col-reverse sm:flex-row gap-sm">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setManualMergeItem(null)}
                className="w-full sm:w-auto min-h-[44px]"
              >
                <span>Cancel</span>
              </Button>
              <Button
                variant="primary"
                disabled={!manualTxId || busyId === manualMergeItem.id}
                onClick={() =>
                  void handleMerge(manualMergeItem.id, manualTxId, applyShareOnMerge)
                }
                className="w-full sm:flex-1 min-h-[44px]"
              >
                <span>Merge Into Chosen Transaction</span>
              </Button>
            </div>
          </div>
        ) : null}
      </ResponsiveOverlay>

      {/* Explicit Create Missing Transaction Modal */}
      <ResponsiveOverlay
        open={Boolean(createItem)}
        onClose={() => setCreateItem(null)}
        variant="modal"
        title="Create Missing Transaction"
      >
        <form onSubmit={submitCreateMissing} className="flex flex-col gap-md">
          <div className="grid grid-cols-2 gap-sm">
            {(["EXPENSE", "INCOME"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setCreateType(t)}
                className={`py-sm rounded-sm font-label text-label-sm border ${
                  createType === t
                    ? "bg-positive-tint text-on-positive-tint border-strong-accent"
                    : "bg-surface-raised text-text-secondary border-border"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              Account
            </span>
            <select
              value={createAccountId}
              onChange={(e) => setCreateAccountId(e.target.value)}
              className="bg-surface-raised border border-border rounded-md px-md py-sm text-on-surface font-body text-body-md"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              Category
            </span>
            <select
              value={createCategoryId}
              onChange={(e) => setCreateCategoryId(e.target.value)}
              className="bg-surface-raised border border-border rounded-md px-md py-sm text-on-surface font-body text-body-md"
            >
              <option value="">Uncategorized</option>
              {categories
                .filter((c) => c.kind === "BOTH" || c.kind === createType)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>

          <InputField
            label="Date"
            type="date"
            value={createDate}
            onChange={(e) => setCreateDate(e.target.value)}
          />

          <InputField
            label="Amount (INR)"
            value={createAmount}
            onChange={(e) => setCreateAmount(e.target.value)}
            monospace
          />

          <InputField
            label="Note"
            value={createNote}
            onChange={(e) => setCreateNote(e.target.value)}
          />

          {createError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {createError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row gap-sm">
            <Button
              type="button"
              variant="secondary"
              disabled={busyId === createItem?.id}
              onClick={() => setCreateItem(null)}
              className="w-full sm:w-auto min-h-[44px]"
            >
              <span>Cancel</span>
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busyId === createItem?.id}
              className="w-full sm:flex-1 min-h-[44px]"
            >
              <span>Create Transaction & Resolve</span>
            </Button>
          </div>
        </form>
      </ResponsiveOverlay>
    </VaultPage>
  );
}
