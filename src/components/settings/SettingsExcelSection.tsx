"use client";

import { useState, type ChangeEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatDateFull } from "@/lib/date";
import { EXCEL_TOO_LARGE_MESSAGE, MAX_EXCEL_FILE_BYTES, MAX_EXCEL_FILE_MB } from "@/lib/excel-limits";
import { formatInrFromPaise } from "@/lib/money";
import type {
  ExcelColumnMapping,
  ExcelCommitSummary,
  ExcelInspectResult,
} from "@/services/excel-import.service";

export interface ExcelImportHistoryItem {
  id: string;
  fileName: string;
  sheetName: string;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  duplicateCount: number;
  reviewCount: number;
  errorCount: number;
  importedAt: string;
}

export interface SettingsExcelSectionProps {
  currentMonth: string;
  initialHistory: ExcelImportHistoryItem[];
  onImported: () => void;
}

const EMPTY_MAPPING: ExcelColumnMapping = {
  date: null,
  type: null,
  amount: null,
  account: null,
  toAccount: null,
  category: null,
  subcategory: null,
  note: null,
  place: null,
  paidBy: null,
  people: null,
  myShare: null,
};

const MAPPING_FIELDS: ReadonlyArray<{
  key: keyof ExcelColumnMapping;
  label: string;
  required?: boolean;
}> = [
  { key: "date", label: "Date", required: true },
  { key: "type", label: "Type (Expense/Income/Transfer)", required: true },
  { key: "amount", label: "Amount (INR)", required: true },
  { key: "account", label: "Account / Wallet", required: true },
  { key: "toAccount", label: "To Account (Transfers)" },
  { key: "category", label: "Category" },
  { key: "subcategory", label: "Subcategory" },
  { key: "note", label: "Note / Description" },
  { key: "place", label: "Place" },
  { key: "paidBy", label: "Paid By" },
  { key: "people", label: "People Involved" },
  { key: "myShare", label: "My Share" },
];

export function SettingsExcelSection({
  currentMonth,
  initialHistory,
  onImported,
}: SettingsExcelSectionProps) {
  // Export state
  const [exportScope, setExportScope] = useState<"all" | "month" | "range">("all");
  const [exportMonth, setExportMonth] = useState(currentMonth);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Import state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<ExcelInspectResult | null>(null);
  const [mapping, setMapping] = useState<ExcelColumnMapping>(EMPTY_MAPPING);
  const [duplicateAction, setDuplicateAction] = useState<"skip" | "import">("skip");
  const [importValidOnly, setImportValidOnly] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [commitSummary, setCommitSummary] = useState<ExcelCommitSummary | null>(null);
  const [history, setHistory] = useState<ExcelImportHistoryItem[]>(initialHistory);

  async function refreshHistory() {
    try {
      const res = await fetch("/api/excel/import/history");
      if (res.ok) {
        const json = (await res.json()) as { history?: ExcelImportHistoryItem[] };
        if (json.history) setHistory(json.history);
      }
    } catch {
      // ignore
    }
  }

  async function handleExportExcel() {
    setExportError(null);
    if (exportScope === "range" && (!startDate || !endDate)) {
      setExportError("Select both start date and end date for custom range export.");
      return;
    }
    if (exportScope === "range" && startDate > endDate) {
      setExportError("Start date must be on or before end date.");
      return;
    }

    const params = new URLSearchParams({ scope: exportScope });
    if (exportScope === "month") params.set("month", exportMonth);
    if (exportScope === "range") {
      params.set("startDate", startDate);
      params.set("endDate", endDate);
    }

    setExporting(true);
    try {
      const res = await fetch(`/api/excel/export?${params.toString()}`);
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message?: string } };
        setExportError(json.error?.message ?? "Could not export Excel workbook.");
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") ?? "";
      const filenameMatch = /filename="([^"]+)"/.exec(disposition);
      const filename = filenameMatch?.[1] ?? "vault-export.xlsx";

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Network error while exporting Excel workbook.");
    } finally {
      setExporting(false);
    }
  }

  async function runInspect(
    file: File,
    options?: { sheetName?: string; customMapping?: ExcelColumnMapping }
  ) {
    setImportError(null);
    setCommitSummary(null);
    setInspecting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (options?.sheetName) formData.append("sheetName", options.sheetName);
      if (options?.customMapping) {
        formData.append("mapping", JSON.stringify(options.customMapping));
      }

      const res = await fetch("/api/excel/import/inspect", {
        method: "POST",
        body: formData,
      });
      if (res.status === 413) {
        setImportError(EXCEL_TOO_LARGE_MESSAGE);
        setInspectResult(null);
        return;
      }
      const json = (await res.json()) as ExcelInspectResult & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setImportError(json.error?.message ?? "Could not inspect Excel file.");
        setInspectResult(null);
        return;
      }

      setInspectResult(json);
      setMapping(json.suggestedMapping);
    } catch {
      setImportError("Network error while reading Excel file.");
    } finally {
      setInspecting(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(null);
    setCommitSummary(null);
    setImportError(null);
    setImportValidOnly(false);
    setDuplicateAction("skip");
    if (!file) {
      setInspectResult(null);
      setCommitSummary(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setImportError("Only .xlsx files are supported.");
      setInspectResult(null);
      return;
    }
    if (file.size > MAX_EXCEL_FILE_BYTES) {
      setImportError(EXCEL_TOO_LARGE_MESSAGE);
      setInspectResult(null);
      return;
    }
    setSelectedFile(file);
    void runInspect(file);
  }

  function handleCancelImport() {
    setSelectedFile(null);
    setInspectResult(null);
    setMapping(EMPTY_MAPPING);
    setImportError(null);
    setCommitSummary(null);
    setImportValidOnly(false);
    setDuplicateAction("skip");
  }

  async function handleConfirmImport() {
    if (!selectedFile || !inspectResult) return;
    setImportError(null);
    setCommitting(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("sheetName", inspectResult.selectedSheet);
      formData.append("mapping", JSON.stringify(mapping));
      formData.append("duplicateAction", duplicateAction);
      formData.append("invalidAction", importValidOnly ? "valid_only" : "abort");

      const res = await fetch("/api/excel/import/commit", {
        method: "POST",
        body: formData,
      });
      if (res.status === 413) {
        setImportError(EXCEL_TOO_LARGE_MESSAGE);
        return;
      }
      const json = (await res.json()) as {
        summary?: ExcelCommitSummary;
        error?: { message?: string };
      };
      if (!res.ok || !json.summary) {
        setImportError(json.error?.message ?? "Excel import failed and rolled back.");
        return;
      }

      setCommitSummary(json.summary);
      setInspectResult(null);
      setSelectedFile(null);
      await refreshHistory();
      onImported();
    } catch {
      setImportError("Network error while committing Excel import.");
    } finally {
      setCommitting(false);
    }
  }

  const hasInvalidRows = (inspectResult?.summary.invalidCount ?? 0) > 0;
  const hasDuplicates = (inspectResult?.summary.duplicateCount ?? 0) > 0;
  const importableCount =
    (inspectResult?.summary.validCount ?? 0) +
    (duplicateAction === "import" ? inspectResult?.summary.duplicateCount ?? 0 : 0);

  return (
    <section
      aria-label="Import and Export"
      className="bg-surface border border-border rounded-lg p-xl flex flex-col gap-xl"
    >
      <div className="flex flex-col gap-xs">
        <span className="font-label text-label-xs uppercase text-text-secondary">
          IMPORT / EXPORT
        </span>
        <p className="font-body text-body-sm text-text-secondary">
          Export your complete VAULT workbook to .xlsx or import transactions from an
          existing .xlsx sheet with column mapping and duplicate protection.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-xl items-start">
        {/* EXPORT EXCEL */}
        <div className="bg-surface-raised border border-border rounded-lg p-lg flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Export Excel
            </h2>
            <p className="font-body text-body-xs text-text-secondary">
              Downloads an .xlsx workbook containing Transactions, Settlements,
              Accounts, Categories, and People sheets.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Export date scope"
            className="grid grid-cols-3 gap-xs bg-surface border border-border rounded p-xs"
          >
            {(
              [
                { id: "all", label: "All data" },
                { id: "month", label: "Month" },
                { id: "range", label: "Custom" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={exportScope === opt.id}
                onClick={() => {
                  setExportScope(opt.id);
                  setExportError(null);
                }}
                className={
                  exportScope === opt.id
                    ? "min-h-[44px] rounded-sm bg-primary text-on-primary font-label text-label-xs font-semibold"
                    : "min-h-[44px] rounded-sm text-text-secondary hover:text-on-surface font-label text-label-xs"
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          {exportScope === "month" ? (
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                SELECTED MONTH
              </span>
              <input
                type="month"
                value={exportMonth}
                onChange={(e) => setExportMonth(e.target.value)}
                aria-label="Export month"
                className="bg-surface border border-border rounded px-md py-sm font-mono text-mono-sm text-on-surface min-h-[44px]"
              />
            </label>
          ) : null}

          {exportScope === "range" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  START DATE
                </span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  aria-label="Export start date"
                  className="bg-surface border border-border rounded px-md py-sm font-mono text-mono-sm text-on-surface min-h-[44px]"
                />
              </label>
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  END DATE
                </span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  aria-label="Export end date"
                  className="bg-surface border border-border rounded px-md py-sm font-mono text-mono-sm text-on-surface min-h-[44px]"
                />
              </label>
            </div>
          ) : null}

          {exportError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {exportError}
            </p>
          ) : null}

          <Button
            type="button"
            variant="primary"
            leadingIcon="download"
            disabled={exporting}
            onClick={() => void handleExportExcel()}
            className="w-full sm:w-auto min-h-[44px]"
          >
            <span>{exporting ? "Generating .xlsx…" : "Export Excel"}</span>
          </Button>
        </div>

        {/* IMPORT EXCEL */}
        <div className="bg-surface-raised border border-border rounded-lg p-lg flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Import Excel
            </h2>
            <p className="font-body text-body-xs text-text-secondary">
              Upload an .xlsx workbook (max {MAX_EXCEL_FILE_MB} MB), map columns, review duplicates and
              validation errors, and confirm before writing to your ledger.
            </p>
          </div>

          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-xs uppercase text-text-secondary">
              SELECT .XLSX FILE
            </span>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              aria-label="Select Excel workbook"
              className="block w-full text-body-sm text-text-secondary file:mr-md file:py-sm file:px-md file:rounded file:border file:border-border file:bg-surface file:text-on-surface file:font-label file:text-label-sm file:min-h-[44px] cursor-pointer"
            />
          </label>

          {inspecting ? (
            <p className="font-body text-body-sm text-text-secondary">
              Inspecting workbook…
            </p>
          ) : null}

          {importError ? (
            <p role="alert" className="font-body text-body-sm text-negative">
              {importError}
            </p>
          ) : null}

          {commitSummary ? (
            <div
              role="status"
              className="bg-surface border border-strong-accent/50 rounded-lg p-md flex flex-col gap-sm"
            >
              <span className="font-label text-label-xs uppercase text-strong-accent">
                IMPORT COMPLETE
              </span>
              <p className="font-body text-body-sm text-on-surface">
                {commitSummary.fileName} · Sheet:{" "}
                <span className="font-mono">{commitSummary.sheetName}</span>
              </p>
              <div className="flex flex-wrap gap-sm font-mono text-mono-sm text-text-secondary">
                <span>Total: {commitSummary.totalRows}</span>
                <span className="text-strong-accent">
                  Imported: {commitSummary.importedCount}
                </span>
                <span>Skipped: {commitSummary.skippedCount}</span>
                <span>Duplicates: {commitSummary.duplicateCount}</span>
                <span>Invalid: {commitSummary.invalidCount}</span>
                {commitSummary.reviewCount > 0 ? (
                  <span className="text-warning">
                    Review: {commitSummary.reviewCount}
                  </span>
                ) : null}
              </div>
              {commitSummary.errors.length > 0 ? (
                <div className="border-t border-border pt-xs flex flex-col gap-xs">
                  <span className="font-label text-label-xs uppercase text-text-secondary">
                    SKIPPED ROW ERRORS
                  </span>
                  {commitSummary.errors.slice(0, 10).map((err) => (
                    <p key={err.rowNumber} className="font-body text-body-xs text-negative">
                      Row {err.rowNumber}: {err.messages.join("; ")}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* SHEET SELECTOR, COLUMN MAPPING & PREVIEW */}
      {inspectResult && selectedFile ? (
        <div className="bg-surface-raised border border-border rounded-lg p-lg flex flex-col gap-lg">
          <div className="flex flex-wrap items-center justify-between gap-md border-b border-border pb-md">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-xs uppercase text-strong-accent">
                PREVIEW &amp; COLUMN MAPPING
              </span>
              <span className="font-body text-body-sm text-on-surface">
                {inspectResult.fileName} · {inspectResult.summary.totalRows} data rows
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-sm">
              <label className="flex items-center gap-xs">
                <span className="font-label text-label-xs uppercase text-text-secondary">
                  SHEET
                </span>
                <select
                  value={inspectResult.selectedSheet}
                  onChange={(e) =>
                    void runInspect(selectedFile, { sheetName: e.target.value })
                  }
                  aria-label="Source Excel sheet"
                  className="bg-surface border border-border rounded px-md py-xs text-body-sm text-on-surface min-h-[44px]"
                >
                  {inspectResult.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <Button
                type="button"
                variant="secondary"
                onClick={handleCancelImport}
                className="min-h-[44px]"
              >
                Cancel import
              </Button>
            </div>
          </div>

          {/* Column Mapping */}
          <div className="flex flex-col gap-sm">
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <span className="font-label text-label-xs uppercase text-text-secondary">
                COLUMN MAPPING
              </span>
              <Button
                type="button"
                variant="secondary"
                disabled={inspecting}
                onClick={() =>
                  void runInspect(selectedFile, {
                    sheetName: inspectResult.selectedSheet,
                    customMapping: mapping,
                  })
                }
                className="min-h-[44px]"
              >
                Apply mapping
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-sm">
              {MAPPING_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-xs">
                  <span className="font-label text-label-xs text-text-secondary">
                    {field.label}
                    {field.required ? " *" : ""}
                  </span>
                  <select
                    value={mapping[field.key] ?? ""}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [field.key]: e.target.value || null,
                      }))
                    }
                    aria-label={`Map ${field.label}`}
                    className="bg-surface border border-border rounded px-sm py-xs text-body-sm text-on-surface min-h-[44px]"
                  >
                    <option value="">(Not mapped)</option>
                    {inspectResult.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          {/* Summary Badges */}
          <div className="flex flex-wrap items-center gap-sm">
            <Badge variant="success">Valid: {inspectResult.summary.validCount}</Badge>
            <Badge variant={hasInvalidRows ? "error" : "neutral"}>
              Invalid: {inspectResult.summary.invalidCount}
            </Badge>
            <Badge variant={hasDuplicates ? "warning" : "neutral"}>
              Duplicates: {inspectResult.summary.duplicateCount}
            </Badge>
            <Badge variant="neutral">Skipped: {inspectResult.summary.skippedCount}</Badge>
            {inspectResult.summary.reviewCount > 0 ? (
              <Badge variant="warning">
                Review: {inspectResult.summary.reviewCount}
              </Badge>
            ) : null}
          </div>

          {/* Preview first 20 rows (Desktop table + Mobile cards) */}
          <div className="hidden md:block overflow-x-auto border border-border rounded-lg">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface border-b border-border font-label text-label-xs uppercase text-text-secondary">
                <tr>
                  <th className="py-sm px-md">Row</th>
                  <th className="py-sm px-md">Status</th>
                  <th className="py-sm px-md">Date</th>
                  <th className="py-sm px-md">Type</th>
                  <th className="py-sm px-md">Amount</th>
                  <th className="py-sm px-md">Account</th>
                  <th className="py-sm px-md">Category</th>
                  <th className="py-sm px-md">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-body text-body-sm">
                {inspectResult.previewRows.map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="py-sm px-md font-mono text-text-secondary">
                      {r.rowNumber}
                    </td>
                    <td className="py-sm px-md">
                      <Badge
                        variant={
                          r.status === "VALID"
                            ? "success"
                            : r.status === "DUPLICATE"
                            ? "warning"
                            : "error"
                        }
                      >
                        {r.status}
                      </Badge>
                    </td>
                    <td className="py-sm px-md font-mono">{r.parsed.dateDisplay || "—"}</td>
                    <td className="py-sm px-md">{r.parsed.type ?? "—"}</td>
                    <td className="py-sm px-md font-mono tabular-nums">
                      {r.parsed.amountPaise
                        ? formatInrFromPaise(BigInt(r.parsed.amountPaise))
                        : "—"}
                    </td>
                    <td className="py-sm px-md">
                      {r.parsed.toAccountName
                        ? `${r.parsed.accountName ?? ""} → ${r.parsed.toAccountName}`
                        : r.parsed.accountName ?? "—"}
                    </td>
                    <td className="py-sm px-md">
                      {r.parsed.categoryName
                        ? r.parsed.subcategoryName
                          ? `${r.parsed.categoryName} → ${r.parsed.subcategoryName}`
                          : r.parsed.categoryName
                        : "—"}
                    </td>
                    <td className="py-sm px-md text-body-xs">
                      {r.errors.length > 0 ? (
                        <span className="text-negative">{r.errors.join("; ")}</span>
                      ) : r.duplicateReason ? (
                        <span className="text-warning">{r.duplicateReason}</span>
                      ) : r.reviewNote ? (
                        <span className="text-warning">{r.reviewNote}</span>
                      ) : (
                        <span className="text-text-secondary">
                          {r.parsed.note || "Ready"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-sm md:hidden">
            {inspectResult.previewRows.map((r) => (
              <div
                key={r.rowNumber}
                className="bg-surface border border-border rounded p-md flex flex-col gap-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-mono-sm text-text-secondary">
                    Row {r.rowNumber} · {r.parsed.dateDisplay || "No date"}
                  </span>
                  <Badge
                    variant={
                      r.status === "VALID"
                        ? "success"
                        : r.status === "DUPLICATE"
                        ? "warning"
                        : "error"
                    }
                  >
                    {r.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-body text-body-sm text-on-surface">
                    {r.parsed.type ?? "Unknown"} · {r.parsed.accountName ?? "—"}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums">
                    {r.parsed.amountPaise
                      ? formatInrFromPaise(BigInt(r.parsed.amountPaise))
                      : "—"}
                  </span>
                </div>
                {r.errors.length > 0 ? (
                  <p className="font-body text-body-xs text-negative">
                    {r.errors.join("; ")}
                  </p>
                ) : r.duplicateReason ? (
                  <p className="font-body text-body-xs text-warning">
                    {r.duplicateReason}
                  </p>
                ) : null}
              </div>
            ))}
          </div>

          {/* Duplicate & Invalid Options + Explicit Confirmation */}
          <div className="flex flex-col gap-md border-t border-border pt-md">
            {hasDuplicates ? (
              <div className="flex flex-wrap items-center gap-sm">
                <span className="font-label text-label-xs uppercase text-warning">
                  DUPLICATE ROWS ACTION:
                </span>
                <button
                  type="button"
                  onClick={() => setDuplicateAction("skip")}
                  className={
                    duplicateAction === "skip"
                      ? "min-h-[44px] px-md rounded bg-surface border border-strong-accent text-strong-accent font-label text-label-xs"
                      : "min-h-[44px] px-md rounded bg-surface border border-border text-text-secondary font-label text-label-xs"
                  }
                >
                  Skip duplicates
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateAction("import")}
                  className={
                    duplicateAction === "import"
                      ? "min-h-[44px] px-md rounded bg-surface border border-warning text-warning font-label text-label-xs"
                      : "min-h-[44px] px-md rounded bg-surface border border-border text-text-secondary font-label text-label-xs"
                  }
                >
                  Import anyway
                </button>
              </div>
            ) : null}

            {hasInvalidRows ? (
              <label className="inline-flex items-center gap-sm min-h-[44px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={importValidOnly}
                  onChange={(e) => setImportValidOnly(e.target.checked)}
                  className="w-5 h-5"
                />
                <span className="font-body text-body-sm text-on-surface">
                  Import valid rows only ({inspectResult.summary.invalidCount} invalid row
                  {inspectResult.summary.invalidCount === 1 ? "" : "s"} will be skipped)
                </span>
              </label>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-sm">
              <Button
                type="button"
                variant="secondary"
                onClick={handleCancelImport}
                disabled={committing}
                className="min-h-[44px]"
              >
                Cancel import
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={
                  committing ||
                  (hasInvalidRows && !importValidOnly) ||
                  importableCount === 0
                }
                onClick={() => void handleConfirmImport()}
                className="min-h-[44px]"
              >
                <span>
                  {committing
                    ? "Importing…"
                    : `Confirm & import (${importableCount})`}
                </span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* IMPORT HISTORY */}
      {history.length > 0 ? (
        <div className="flex flex-col gap-sm border-t border-border pt-lg">
          <span className="font-label text-label-xs uppercase text-text-secondary">
            EXCEL IMPORT HISTORY
          </span>
          <div className="divide-y divide-border">
            {history.map((item) => (
              <div
                key={item.id}
                className="py-sm flex flex-wrap items-center justify-between gap-sm"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-body text-body-sm text-on-surface truncate">
                    {item.fileName} ({item.sheetName})
                  </span>
                  <span className="font-mono text-mono-xs text-text-secondary">
                    {formatDateFull(item.importedAt)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-xs font-mono text-mono-xs text-text-secondary">
                  <Badge variant="success">Imported {item.importedCount}</Badge>
                  {item.duplicateCount > 0 ? (
                    <Badge variant="warning">Dup {item.duplicateCount}</Badge>
                  ) : null}
                  {item.errorCount > 0 ? (
                    <Badge variant="error">Errors {item.errorCount}</Badge>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
