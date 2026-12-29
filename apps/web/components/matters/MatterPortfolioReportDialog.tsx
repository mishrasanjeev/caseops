"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, FileText, Loader2, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage } from "@/lib/api/config";
import {
  exportPortfolioReportFile,
  fetchPortfolioReportColumns,
  previewPortfolioReport,
  savePortfolioReportColumns,
} from "@/lib/api/dec22-enhancements";

/**
 * Matter Portfolio Report — Customisable Columns Dialog (P2-003).
 *
 * Lets users toggle any portfolio report column ON or OFF, persists the
 * preference per user, previews ONLY the enabled columns live, and exports
 * PDF / XLSX / CSV strictly containing the selected columns.
 */
export function MatterPortfolioReportDialog({
  triggerLabel = "Portfolio report",
  triggerVariant = "outline",
  triggerSize = "sm",
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  hideTrigger = false,
}: {
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary" | "outline" | "ghost";
  triggerSize?: "sm" | "md" | "lg";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const queryClient = useQueryClient();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = controlledOnOpenChange ?? setUncontrolledOpen;
  const [selectedColumns, setSelectedColumns] = useState<string[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [includeDisposed, setIncludeDisposed] = useState(true);
  const [exportingFormat, setExportingFormat] = useState<"pdf" | "xlsx" | "csv" | null>(null);

  const columnsQuery = useQuery({
    queryKey: ["matters", "portfolio-report", "columns"],
    queryFn: fetchPortfolioReportColumns,
    enabled: open,
  });

  useEffect(() => {
    if (columnsQuery.data?.selected_columns && selectedColumns.length === 0) {
      setSelectedColumns(columnsQuery.data.selected_columns);
    }
  }, [columnsQuery.data, selectedColumns.length]);

  const effectiveSelected =
    selectedColumns.length > 0
      ? selectedColumns
      : (columnsQuery.data?.selected_columns ?? []);

  const previewQuery = useQuery({
    queryKey: [
      "matters",
      "portfolio-report",
      "preview",
      effectiveSelected.join(","),
      searchQ.trim(),
      statusFilter,
      includeDisposed,
    ],
    queryFn: () =>
      previewPortfolioReport({
        selected_columns: effectiveSelected,
        q: searchQ.trim() || null,
        status: statusFilter || null,
        include_disposed: includeDisposed,
      }),
    enabled: open && effectiveSelected.length > 0,
  });

  const savePrefsMutation = useMutation({
    mutationFn: (input: { cols: string[]; previous: string[] }) =>
      savePortfolioReportColumns(input.cols),
    onSuccess: async (resp) => {
      setSelectedColumns(resp.selected_columns);
      await queryClient.invalidateQueries({
        queryKey: ["matters", "portfolio-report", "columns"],
      });
    },
    onError: (err, input) => {
      setSelectedColumns(input.previous);
      toast.error(apiErrorMessage(err, "Could not save column preferences."));
    },
  });

  const allColumns = columnsQuery.data?.columns ?? [];
  const selectedSet = new Set(effectiveSelected);

  const toggleColumn = (key: string) => {
    if (savePrefsMutation.isPending) return;
    const previous = [...effectiveSelected];
    const next = selectedSet.has(key)
      ? effectiveSelected.filter((k) => k !== key)
      : allColumns.map((c) => c.key).filter((k) => selectedSet.has(k) || k === key);
    if (next.length === 0) {
      toast.error("Keep at least one column enabled in the portfolio report.");
      return;
    }
    setSelectedColumns(next);
    savePrefsMutation.mutate({ cols: next, previous });
  };

  const handleSelectAll = () => {
    if (savePrefsMutation.isPending) return;
    const allKeys = allColumns.map((c) => c.key);
    if (allKeys.length === 0) return;
    const previous = [...effectiveSelected];
    setSelectedColumns(allKeys);
    savePrefsMutation.mutate({ cols: allKeys, previous });
  };

  const handleResetDefaults = () => {
    if (savePrefsMutation.isPending) return;
    const defaults = allColumns.filter((c) => c.default_enabled).map((c) => c.key);
    if (defaults.length === 0) return;
    const previous = [...effectiveSelected];
    setSelectedColumns(defaults);
    savePrefsMutation.mutate({ cols: defaults, previous });
  };

  const handleExport = async (format: "pdf" | "xlsx" | "csv") => {
    if (effectiveSelected.length === 0) {
      toast.error("Enable at least one column before exporting.");
      return;
    }
    setExportingFormat(format);
    try {
      await exportPortfolioReportFile({
        selected_columns: effectiveSelected,
        q: searchQ.trim() || null,
        status: statusFilter || null,
        include_disposed: includeDisposed,
        format,
      });
      toast.success(
        `Downloaded ${format.toUpperCase()} report (${effectiveSelected.length} selected columns).`,
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, `Could not export ${format.toUpperCase()} report.`));
    } finally {
      setExportingFormat(null);
    }
  };

  const previewColumns = previewQuery.data?.columns ?? [];
  const previewRows = previewQuery.data?.rows ?? [];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {hideTrigger ? null : (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant={triggerVariant}
            size={triggerSize}
            data-testid="portfolio-report-open"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden /> {triggerLabel}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="max-h-[90vh] max-w-5xl overflow-y-auto"
        data-testid="portfolio-report-dialog"
      >
        <DialogHeader>
          <DialogTitle>Matter portfolio report — customisable columns</DialogTitle>
          <DialogDescription>
            Toggle columns ON or OFF to include only the fields you need. Your column choices are
            saved automatically and applied identically to the preview and PDF, Excel (XLSX), and
            CSV downloads.
          </DialogDescription>
        </DialogHeader>

        {/* Column ON/OFF toggles */}
        <section className="space-y-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-[var(--color-ink)]">
                Report columns ({effectiveSelected.length} of {allColumns.length} enabled)
              </h3>
              {savePrefsMutation.isPending ? (
                <Badge tone="neutral">Saving…</Badge>
              ) : savePrefsMutation.isError || columnsQuery.isError ? (
                <Badge tone="warning">Sync failed</Badge>
              ) : columnsQuery.isSuccess ? (
                <Badge tone="success">Preferences synced</Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={savePrefsMutation.isPending || columnsQuery.isError}
                onClick={handleSelectAll}
                data-testid="portfolio-cols-select-all"
              >
                Enable all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={savePrefsMutation.isPending || columnsQuery.isError}
                onClick={handleResetDefaults}
                data-testid="portfolio-cols-reset"
              >
                Reset defaults
              </Button>
            </div>
          </div>

          {columnsQuery.isError ? (
            <QueryErrorState
              error={columnsQuery.error}
              title="Could not load portfolio report columns"
              onRetry={() => void columnsQuery.refetch()}
            />
          ) : (
            <div
              className="grid gap-2 sm:grid-cols-2 md:grid-cols-4"
              data-testid="portfolio-report-column-toggles"
            >
              {allColumns.map((col) => {
                const isOn = selectedSet.has(col.key);
                const isLastEnabled = isOn && effectiveSelected.length === 1;
                const isDisabled = isLastEnabled || savePrefsMutation.isPending;
                return (
                  <button
                    key={col.key}
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    disabled={isDisabled}
                    onClick={() => toggleColumn(col.key)}
                    data-testid={`portfolio-col-toggle-${col.key}`}
                    className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isOn
                        ? "border-[var(--color-brand-300)] bg-white font-medium text-[var(--color-ink)]"
                        : "border-[var(--color-line)] bg-[var(--color-bg-2)] text-[var(--color-mute)]"
                    } ${isDisabled ? "cursor-not-allowed opacity-70" : "hover:border-[var(--color-brand-400)]"}`}
                  >
                    <span title={col.label} className="truncate">{col.label}</span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                        isOn
                          ? "bg-[var(--color-brand-600)] text-white"
                          : "bg-[var(--color-line)] text-[var(--color-mute)]"
                      }`}
                    >
                      {isOn ? "ON" : "OFF"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Filters + Export buttons */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Filter matters in report"
              placeholder="Filter by title, code, client, court…"
              className="h-9 w-56 text-xs"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              data-testid="portfolio-report-search"
            />
            <select
              aria-label="Matter status filter"
              className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="intake">Intake</option>
              <option value="active">Active</option>
              <option value="on_hold">On hold</option>
              <option value="disposed">Disposed</option>
            </select>
            <label className="flex items-center gap-1.5 text-xs text-[var(--color-ink-2)]">
              <input
                type="checkbox"
                checked={includeDisposed}
                onChange={(e) => setIncludeDisposed(e.target.checked)}
              />
              Include disposed
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={exportingFormat !== null || effectiveSelected.length === 0}
              onClick={() => void handleExport("pdf")}
              data-testid="portfolio-export-pdf"
            >
              {exportingFormat === "pdf" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileText className="h-4 w-4" aria-hidden />
              )}
              Export PDF
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exportingFormat !== null || effectiveSelected.length === 0}
              onClick={() => void handleExport("xlsx")}
              data-testid="portfolio-export-xlsx"
            >
              {exportingFormat === "xlsx" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileSpreadsheet className="h-4 w-4" aria-hidden />
              )}
              Export Excel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exportingFormat !== null || effectiveSelected.length === 0}
              onClick={() => void handleExport("csv")}
              data-testid="portfolio-export-csv"
            >
              {exportingFormat === "csv" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}
              Export CSV
            </Button>
          </div>
        </div>

        {/* Live Preview Table strictly reflecting enabled columns */}
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--color-mute)]">
            <span data-testid="portfolio-report-row-count">
              {previewQuery.isPending
                ? "Loading preview…"
                : previewQuery.isError
                  ? "Preview unavailable"
                  : `${previewQuery.data?.total_rows ?? 0} matching matter(s) · showing ${previewColumns.length} column(s)`}
            </span>
          </div>
          {previewQuery.isError ? (
            <QueryErrorState
              error={previewQuery.error}
              title="Could not load portfolio report preview"
              onRetry={() => void previewQuery.refetch()}
            />
          ) : (
            <div className="max-h-72 overflow-auto rounded-lg border border-[var(--color-line)] bg-white">
              <table className="w-full text-xs" data-testid="portfolio-report-preview-table">
                <thead className="sticky top-0 bg-[var(--color-bg-2)]">
                  <tr className="border-b border-[var(--color-line)] text-left text-xs font-semibold text-[var(--color-mute)]">
                    {previewColumns.map((col) => (
                      <th key={col.key} className="whitespace-nowrap px-3 py-2">
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line-2)]">
                  {previewRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(1, previewColumns.length)}
                        className="px-3 py-6 text-center text-[var(--color-mute)]"
                      >
                        No matters match the current filters.
                      </td>
                    </tr>
                  ) : (
                    previewRows.map((row, idx) => (
                      <tr key={idx}>
                        {previewColumns.map((col) => (
                          <td
                            key={col.key}
                            title={row[col.key] || undefined}
                            className="max-w-[220px] truncate px-3 py-2 text-[var(--color-ink)]"
                          >
                            {row[col.key] || "—"}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
