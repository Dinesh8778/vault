import type { TransactionDTO } from "@/services/transactions.service";
import { formatInrFromPaise } from "@/lib/money";

export function SplitSummary({ transaction: tx }: { transaction: TransactionDTO }) {
  if (!tx.isShared) return null;
  return <div className="text-body-sm text-text-secondary flex flex-col">
    <span>SHARED · Total: {formatInrFromPaise(tx.amountPaise)}</span>
    <span>My share: {tx.mySharePaise === null ? "Unavailable — review split" : formatInrFromPaise(tx.mySharePaise)}</span>
    <span>Paid by: {tx.paidByPersonName ?? "Me"}</span>
    <span>{tx.paidByPersonId ? "Owed to" : "Shared with"}: {tx.shares.map((share) => share.personName).join(", ")}</span>
  </div>;
}
