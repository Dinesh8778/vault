# Shared expense inspection and repair

Read-only inspection of the configured local database found two active/deleted
candidates for the reported gross amount/account. The active candidate had
isShared=false, mySharePaise=null, paidByPersonId=null and zero TransactionShare rows.
The deleted candidate had isShared=true, an owner share of 12000 paise and one share.
This does not establish why the original was deleted or authorize restoring it.
No data was changed. Never identify a split from note text.

Owner-reviewed repair plan (separate from this code change):
1. Confirm the database/environment and exact transaction IDs, dates, receipt,
   participant person ID, payer, gross amount, owner share and participant amounts.
2. Read both records and linked shares, settlements and allocations by ID. Check
   whether an Advance represents the same real-world debt; never create a second
   receivable for it. Confirm how that advance would be handled before repair.
3. Choose one ledger entry to retain. Do not activate both the personal replacement
   and the deleted shared original. Preserve the intended gross account movement.
4. If the active personal row is the intended entry and has no linked allocations,
   use the existing transaction Edit form to explicitly enable sharing and enter
   the owner-confirmed participant split. Preview and verify before saving.
5. If the deleted original must be restored, obtain separate authorization for a
   reviewed repair by ID; there is no public restore endpoint. Preserve its share
   IDs and payment allocations. This change does not add or execute a restore.
6. After the separately approved repair, compare account movement, personal spend,
   detail breakdown and canonical settlement totals, then reload and switch months.

Future structured splits use the existing atomic transaction/share write path.
Personal expenses remain personal unless the owner explicitly changes the split.
