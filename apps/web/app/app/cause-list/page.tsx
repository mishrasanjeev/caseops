"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, Loader2, Pencil, Search, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { ScheduleViews } from "@/components/app/ScheduleViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage } from "@/lib/api/config";
import {
  downloadCauseListPdf,
  previewCauseList,
  type CauseListPreviewInput,
  type CauseListRowOverride,
} from "@/lib/api/endpoints";
import type { CauseListPreviewResponse } from "@/lib/api/schemas";
import { DISPOSED_MATTER_LABEL } from "@/lib/display-labels";

type CauseListRow = CauseListPreviewResponse["rows"][number];
type RowEdit = { court_number: string; item_number: string; lawyers_appearing: string };

const MISSING = "Not available";

function rowKey(row: Pick<CauseListRow, "source" | "source_ref">): string {
  return `${row.source}:${row.source_ref ?? ""}`;
}

function editable(value: string): string {
  return value === MISSING ? "" : value;
}

/**
 * The row's edit after this save. A field typed differently from what the row
 * shows becomes (or replaces) an edit; a field left as shown keeps any earlier
 * edit; a cleared field drops its edit so the matter's value returns.
 */
function overrideFor(
  row: CauseListRow,
  edit: RowEdit,
  previous: CauseListRowOverride | undefined,
): CauseListRowOverride | null {
  if (row.source !== "hearings" && row.source !== "cause_list_entries") return null;
  if (!row.source_ref) return null;
  const changed: CauseListRowOverride = { source: row.source, source_ref: row.source_ref };
  let any = false;
  for (const field of ["court_number", "item_number", "lawyers_appearing"] as const) {
    const next = edit[field].trim();
    if (!next) continue;
    if (next !== editable(row[field])) {
      changed[field] = next;
      any = true;
    } else if (previous?.[field]) {
      changed[field] = previous[field];
      any = true;
    }
  }
  return any ? changed : null;
}

/** Tomorrow on this device: the list a lawyer prepares the evening before. */
function tomorrowIso(): string {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(
    day.getDate(),
  ).padStart(2, "0")}`;
}

export default function CauseListPage() {
  const [defaultDay] = useState(tomorrowIso);
  const [dateFrom, setDateFrom] = useState(defaultDay);
  const [dateTo, setDateTo] = useState(defaultDay);
  const [court, setCourt] = useState("");
  const [practiceArea, setPracticeArea] = useState("");
  const [matterStatus, setMatterStatus] = useState("all");
  const [includeDisposed, setIncludeDisposed] = useState(false);
  const [source, setSource] = useState<"hearings" | "cause_list_entries" | "both">("both");
  const [sort, setSort] = useState<"hearing_date" | "court" | "lawyer" | "serial">("court");
  // BUG-004: edits for this generated list only; the Matter is never changed.
  const [overrides, setOverrides] = useState<Record<string, CauseListRowOverride>>({});
  const [editing, setEditing] = useState<{ key: string; values: RowEdit } | null>(null);
  // The page opens with tomorrow's list already loaded through React Query (UX rework Phase 4).
  // Changing any non-sort filter clears row edits and this active preview so the screen
  // never shows stale rows or "Edited" markers until the user explicitly previews again.
  const [requestedPreview, setRequestedPreview] = useState<CauseListPreviewInput | null>(() => ({
    date_from: defaultDay,
    date_to: defaultDay,
    court: null,
    practice_area: null,
    matter_status: null,
    include_disposed: false,
    source: "both",
    sort: "court",
    overrides: [],
  }));

  const payload = (): CauseListPreviewInput => ({
    date_from: dateFrom,
    date_to: dateTo,
    court: court.trim() || null,
    practice_area: practiceArea.trim() || null,
    matter_status: matterStatus === "all" ? null : matterStatus,
    include_disposed: includeDisposed,
    source,
    sort,
    overrides: Object.values(overrides),
  });

  const previewQuery = useQuery({
    queryKey: ["cause-list", "preview", requestedPreview],
    queryFn: () => previewCauseList(requestedPreview!),
    enabled: requestedPreview !== null,
  });
  const lastPreviewErrorAt = useRef(0);
  useEffect(() => {
    if (previewQuery.isError && previewQuery.errorUpdatedAt > lastPreviewErrorAt.current) {
      lastPreviewErrorAt.current = previewQuery.errorUpdatedAt;
      toast.error(apiErrorMessage(previewQuery.error, "Could not load cause list."));
    }
  }, [previewQuery.isError, previewQuery.error, previewQuery.errorUpdatedAt]);

  const downloadMutation = useMutation({
    mutationFn: () => downloadCauseListPdf(payload()),
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not download cause list."));
    },
  });

  function clearActivePreview() {
    setOverrides({});
    setEditing(null);
    setRequestedPreview(null);
  }

  function runPreview(nextInput: CauseListPreviewInput = payload()) {
    const sameRequest =
      requestedPreview !== null &&
      JSON.stringify(requestedPreview) === JSON.stringify(nextInput);
    setRequestedPreview(nextInput);
    if (sameRequest) {
      void previewQuery.refetch();
    }
  }

  function saveEdit(row: CauseListRow, values: RowEdit) {
    const key = rowKey(row);
    const next = { ...overrides };
    const change = overrideFor(row, values, overrides[key]);
    if (change) next[key] = change;
    else delete next[key];
    setOverrides(next);
    setEditing(null);
    // The server applies the edits, so the preview shows exactly what the PDF prints.
    runPreview({ ...payload(), overrides: Object.values(next) });
  }

  function resetEdit(row: CauseListRow) {
    const next = { ...overrides };
    delete next[rowKey(row)];
    setOverrides(next);
    runPreview({ ...payload(), overrides: Object.values(next) });
  }

  const editedCount = Object.keys(overrides).length;
  const previewData = requestedPreview !== null ? previewQuery.data : undefined;
  const isPreviewBusy = requestedPreview !== null && previewQuery.isFetching;
  const rows = previewData?.rows ?? [];

  return (
    <div className="flex flex-col gap-5">
      <ScheduleViews current="cause-list" />
      <PageHeader
        title="Cause list"
        description="Generate a date-wise printable cause list from visible hearings and imported cause-list entries."
      />

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Missing court-list fields are shown explicitly in the preview.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))_auto] md:items-end">
          <Field label="From">
            <Input
              type="date"
              value={dateFrom}
              onChange={(event) => {
                setDateFrom(event.target.value);
                clearActivePreview();
              }}
            />
          </Field>
          <Field label="To">
            <Input
              type="date"
              value={dateTo}
              onChange={(event) => {
                setDateTo(event.target.value);
                clearActivePreview();
              }}
            />
          </Field>
          <Field label="Court">
            <Input
              value={court}
              onChange={(event) => {
                setCourt(event.target.value);
                clearActivePreview();
              }}
            />
          </Field>
          <Field label="Practice area">
            <Input
              value={practiceArea}
              onChange={(event) => {
                setPracticeArea(event.target.value);
                clearActivePreview();
              }}
            />
          </Field>
          <Field label="Status">
            <select
              className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={matterStatus}
              onChange={(event) => {
                setMatterStatus(event.target.value);
                clearActivePreview();
              }}
            >
              <option value="all">All</option>
              <option value="intake">Intake</option>
              <option value="active">Active</option>
              <option value="on_hold">On hold</option>
              <option value="disposed">{DISPOSED_MATTER_LABEL}</option>
            </select>
          </Field>
          <Field label="Source">
            <select
              className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={source}
              onChange={(event) => {
                setSource(event.target.value as typeof source);
                clearActivePreview();
              }}
            >
              <option value="both">Both</option>
              <option value="hearings">Hearings</option>
              <option value="cause_list_entries">Cause-list entries</option>
            </select>
          </Field>
          <Field label="Sort">
            <select
              className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
            >
              <option value="hearing_date">Date</option>
              <option value="court">Court</option>
              <option value="lawyer">Lawyer</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm text-[var(--color-ink-2)]">
            <input
              type="checkbox"
              checked={includeDisposed}
              onChange={(event) => {
                setIncludeDisposed(event.target.checked);
                clearActivePreview();
              }}
            />
            <span>Include disposed</span>
          </label>
          <div className="flex gap-2">
            <Button type="button" onClick={() => runPreview()} disabled={isPreviewBusy}>
              {isPreviewBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Preview
            </Button>
            <Button type="button" variant="outline" onClick={() => downloadMutation.mutate()} disabled={downloadMutation.isPending}>
              {downloadMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              PDF
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>
            {!previewData && isPreviewBusy
              ? "Loading"
              : `${rows.length} row${rows.length === 1 ? "" : "s"}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {editedCount > 0 ? (
            <div
              role="status"
              data-testid="cause-list-edit-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-ink-2)]"
            >
              <span>
                {editedCount} row{editedCount === 1 ? "" : "s"} edited for this list only. The PDF
                uses these edits; the matters are not changed.
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOverrides({});
                  setEditing(null);
                  runPreview({ ...payload(), overrides: [] });
                }}
              >
                <Undo2 className="h-4 w-4" aria-hidden /> Clear edits
              </Button>
            </div>
          ) : null}
          {!previewData && isPreviewBusy ? (
            <p role="status" className="py-6 text-center text-sm text-[var(--color-mute)]">
              Loading the list…
            </p>
          ) : !previewData ? (
            <EmptyState icon={FileText} title="No preview yet" description="Choose a date or range and run the preview." />
          ) : rows.length === 0 ? (
            <EmptyState icon={FileText} title="No listed matters" description="No visible matters matched the selected filters." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-left text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    <th className="px-3 py-2">Sr</th>
                    <th className="px-3 py-2">File</th>
                    <th className="px-3 py-2">Court</th>
                    <th className="px-3 py-2">Case</th>
                    <th className="px-3 py-2">Title</th>
                    <th className="px-3 py-2">Judge</th>
                    <th className="px-3 py-2">Court/Item</th>
                    <th className="px-3 py-2">Lawyer</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Warnings</th>
                    {/* Pinned so the row's edit action stays on screen while the table scrolls. */}
                    <th className="sticky right-0 bg-white px-3 py-2"><span className="sr-only">Edit for this list</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const key = rowKey(row);
                    const edited = new Set(row.overridden_fields);
                    const isEditing = editing?.key === key;
                    return (
                      <CauseListTableRow
                        key={`${row.source}-${row.source_ref ?? row.serial_number}`}
                        row={row}
                        edited={edited}
                        isEditing={isEditing}
                        values={isEditing ? editing.values : null}
                        canEdit={Boolean(row.source_ref) && !isPreviewBusy}
                        onStart={() =>
                          setEditing({
                            key,
                            values: {
                              court_number: editable(row.court_number),
                              item_number: editable(row.item_number),
                              lawyers_appearing: editable(row.lawyers_appearing),
                            },
                          })
                        }
                        onChange={(values) => setEditing({ key, values })}
                        onCancel={() => setEditing(null)}
                        onSave={(values) => saveEdit(row, values)}
                        onReset={() => resetEdit(row)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CauseListTableRow({
  row,
  edited,
  isEditing,
  values,
  canEdit,
  onStart,
  onChange,
  onCancel,
  onSave,
  onReset,
}: {
  row: CauseListRow;
  edited: Set<string>;
  isEditing: boolean;
  values: RowEdit | null;
  canEdit: boolean;
  onStart: () => void;
  onChange: (values: RowEdit) => void;
  onCancel: () => void;
  onSave: (values: RowEdit) => void;
  onReset: () => void;
}) {
  const marker = (field: string) =>
    edited.has(field) ? (
      <span className="ml-1 text-[0.7rem] font-medium uppercase tracking-wide text-[var(--color-brand-700)]">
        Edited
      </span>
    ) : null;
  return (
    <>
      <tr className="border-b border-[var(--color-line-2)]" data-testid={`cause-list-row-${row.serial_number}`}>
        <td className="px-3 py-2">{row.serial_number}</td>
        <td className="px-3 py-2 font-mono text-xs">{row.file_number}</td>
        <td className="px-3 py-2">{row.court_name}</td>
        <td className="px-3 py-2">{row.case_number}</td>
        <td className="px-3 py-2">{row.case_title}</td>
        <td className="px-3 py-2">{row.judge_name}</td>
        <td className="px-3 py-2" data-testid="cause-list-court-item">
          {row.court_item}
          {edited.has("court_number") || edited.has("item_number") ? marker("court_number") : null}
        </td>
        <td className="px-3 py-2" data-testid="cause-list-lawyer">
          {row.lawyers_appearing}
          {marker("lawyers_appearing")}
        </td>
        <td className="px-3 py-2">{row.hearing_date}</td>
        <td className="px-3 py-2">
          {row.missing_field_warnings.length ? (
            <StatusBadge status="pending" />
          ) : (
            <StatusBadge status="completed" />
          )}
        </td>
        <td className="sticky right-0 bg-white px-3 py-2 text-right">
          <div className="flex justify-end gap-1">
            {edited.size ? (
              <IconButton variant="ghost" size="sm" onClick={onReset} disabled={!canEdit}
                label={`Undo edits for row ${row.serial_number}`}>
                <Undo2 className="h-4 w-4" aria-hidden />
              </IconButton>
            ) : null}
            <IconButton variant="ghost" size="sm" onClick={onStart} disabled={!canEdit || isEditing}
              label={`Edit row ${row.serial_number} for this list`}>
              <Pencil className="h-4 w-4" aria-hidden />
            </IconButton>
          </div>
        </td>
      </tr>
      {isEditing && values ? (
        <tr className="border-b border-[var(--color-line-2)] bg-[var(--color-bg-2)]">
          <td colSpan={11} className="px-3 py-3">
            <form
              className="grid gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))_auto] md:items-end"
              aria-label={`Edit row ${row.serial_number} for this list`}
              onSubmit={(event) => {
                event.preventDefault();
                onSave(values);
              }}
            >
              <Field label="Court number">
                <Input
                  value={values.court_number}
                  maxLength={60}
                  onChange={(event) => onChange({ ...values, court_number: event.target.value })}
                />
              </Field>
              <Field label="Item number">
                <Input
                  value={values.item_number}
                  maxLength={40}
                  onChange={(event) => onChange({ ...values, item_number: event.target.value })}
                />
              </Field>
              <Field label="Lawyer appearing">
                <Input
                  value={values.lawyers_appearing}
                  maxLength={255}
                  onChange={(event) => onChange({ ...values, lawyers_appearing: event.target.value })}
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" size="sm">Apply to this list</Button>
                <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
              </div>
              <p className="text-xs text-[var(--color-mute)] md:col-span-4">
                Applies to this cause list and its PDF only. The matter record is not changed.
                Clear a field to use the matter&apos;s value again.
              </p>
            </form>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[var(--color-ink-2)]">{label}</span>
      {children}
    </label>
  );
}
