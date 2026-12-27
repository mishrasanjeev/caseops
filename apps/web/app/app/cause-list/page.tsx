"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, Loader2, Pencil, Search, Undo2, Video, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  EMPTY_FORUM_SELECTION,
  ForumSelector,
  forumSelectionFromEntry,
  type ForumSelection,
} from "@/components/matters/ForumSelector";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { LiveCauseListOperationsPanel } from "@/components/cause-list/LiveCauseListOperationsPanel";
import { OfficialCauseListDialog } from "@/components/cause-list/OfficialCauseListDialog";
import { ScheduleViews } from "@/components/app/ScheduleViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { apiErrorMessage } from "@/lib/api/config";
import {
  downloadCauseListPdf,
  fetchForumCatalog,
  listCompanyUsers,
  previewCauseList,
  saveCauseListRowNotes,
  type CauseListPreviewInput,
  type CauseListRowOverride,
} from "@/lib/api/endpoints";
import type { CauseListPreviewResponse } from "@/lib/api/schemas";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, DISPOSED_MATTER_LABEL } from "@/lib/display-labels";
import { externalHref, internalAppHref, safeExternalHttpsUrl } from "@/lib/safe-href";

type CauseListRow = CauseListPreviewResponse["rows"][number];
type RowEdit = {
  court_number: string;
  item_number: string;
  lawyers_appearing: string;
  hearing_notes: string;
};

type CauseListExtendedOverride = CauseListRowOverride & {
  court_item?: string | null;
  hearing_notes?: string | null;
};

type CauseListExtendedPreviewInput = Omit<CauseListPreviewInput, "overrides"> & {
  forum_category?: string | null;
  forum_state?: string | null;
  forum_catalog_entry_id?: string | null;
  court_id?: string | null;
  overrides?: CauseListExtendedOverride[];
};

const MISSING = "Not available";

function rowKey(row: Pick<CauseListRow, "source" | "source_ref">): string {
  return `${row.source}:${row.source_ref ?? ""}`;
}

function editable(value: string): string {
  return value === MISSING ? "" : value;
}

/**
 * The row's edit after this save. Separate Court number and Item number
 * inputs (BUG-004 2026-12-21) plus Lawyer appearing apply to this list;
 * Hearing notes persist on the backing hearing/entry (REQ-002).
 */
function overrideFor(
  row: CauseListRow,
  edit: RowEdit,
  previous: CauseListExtendedOverride | undefined,
): CauseListExtendedOverride | null {
  if (row.source !== "hearings" && row.source !== "cause_list_entries") return null;
  if (!row.source_ref) return null;
  const changed: CauseListExtendedOverride = { source: row.source, source_ref: row.source_ref };
  let any = false;

  const nextCourtNumber = edit.court_number.trim();
  if (nextCourtNumber) {
    if (nextCourtNumber !== editable(row.court_number)) {
      changed.court_number = nextCourtNumber;
      any = true;
    } else if (previous?.court_number) {
      changed.court_number = previous.court_number;
      any = true;
    }
  }

  const nextItemNumber = edit.item_number.trim();
  if (nextItemNumber) {
    if (nextItemNumber !== editable(row.item_number)) {
      changed.item_number = nextItemNumber;
      any = true;
    } else if (previous?.item_number) {
      changed.item_number = previous.item_number;
      any = true;
    }
  }

  const nextLawyer = edit.lawyers_appearing.trim();
  if (nextLawyer) {
    if (nextLawyer !== editable(row.lawyers_appearing)) {
      changed.lawyers_appearing = nextLawyer;
      any = true;
    } else if (previous?.lawyers_appearing) {
      changed.lawyers_appearing = previous.lawyers_appearing;
      any = true;
    }
  }

  return any ? changed : null;
}

function todayIso(): string {
  const day = new Date();
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(
    day.getDate(),
  ).padStart(2, "0")}`;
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
  const [todayDay] = useState(todayIso);
  const [defaultDay] = useState(tomorrowIso);
  const [dateFrom, setDateFrom] = useState(defaultDay);
  const [dateTo, setDateTo] = useState(defaultDay);
  const [forumSelection, setForumSelection] = useState<ForumSelection>(EMPTY_FORUM_SELECTION);
  const [forumFilterActive, setForumFilterActive] = useState(false);
  const [matterStatus, setMatterStatus] = useState("all");
  const [source, setSource] = useState<"hearings" | "cause_list_entries" | "both">("both");
  const [sort, setSort] = useState<"hearing_date" | "court" | "lawyer" | "serial">("court");
  // BUG-002 / BUG-004: edits for this generated list only; the Matter is never changed.
  const [overrides, setOverrides] = useState<Record<string, CauseListExtendedOverride>>({});
  const [editing, setEditing] = useState<{ key: string; values: RowEdit } | null>(null);
  const [viewingNoteRow, setViewingNoteRow] = useState<CauseListRow | null>(null);
  const urlHydratedRef = useRef(false);
  // The page opens with tomorrow's list already loaded through React Query (UX rework Phase 4).
  // Changing any non-sort filter clears row edits and this active preview so the screen
  // never shows stale rows or "Edited" markers until the user explicitly previews again.
  const [requestedPreview, setRequestedPreview] = useState<CauseListExtendedPreviewInput | null>(() => ({
    date_from: defaultDay,
    date_to: defaultDay,
    court: null,
    forum_category: null,
    forum_state: null,
    forum_catalog_entry_id: null,
    court_id: null,
    matter_status: null,
    source: "both",
    sort: "court",
    overrides: [],
  }));

  // Hydrate ?date=YYYY-MM-DD and ?court=... deep links from Cause List alerts (BUG-03).
  useEffect(() => {
    if (urlHydratedRef.current || typeof window === "undefined") return;
    urlHydratedRef.current = true;
    const sp = new URLSearchParams(window.location.search);
    const urlDate = sp.get("date")?.trim() ?? "";
    const urlCourt = sp.get("court")?.trim() ?? "";
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(urlDate) ? urlDate : "";
    if (!validDate && !urlCourt) return;
    const nextDate = validDate || defaultDay;
    if (validDate) {
      setDateFrom(validDate);
      setDateTo(validDate);
    }
    if (urlCourt) {
      setForumFilterActive(true);
      setForumSelection((prev) => ({ ...prev, court_name: urlCourt }));
    }
    setRequestedPreview({
      date_from: nextDate,
      date_to: nextDate,
      court: urlCourt || null,
      forum_category: null,
      forum_state: null,
      forum_catalog_entry_id: null,
      court_id: null,
      matter_status: null,
      source: "both",
      sort: "court",
      overrides: [],
    });
  }, [defaultDay]);

  const forumCatalogQuery = useQuery({
    queryKey: ["courts", "forum-catalog"],
    queryFn: fetchForumCatalog,
    staleTime: 5 * 60 * 1000,
  });
  const forumCatalogEntries = forumCatalogQuery.data?.entries ?? [];

  const companyUsersQuery = useQuery({
    queryKey: ["companies", "current", "users"],
    queryFn: listCompanyUsers,
    staleTime: 5 * 60 * 1000,
  });

  const employeeOptions = useMemo(() => {
    const users = companyUsersQuery.data?.users ?? [];
    const seen = new Set<string>();
    const options: Array<{ id: string; label: string }> = [];
    for (const user of users) {
      if (!user.membership_active || !user.user_active) continue;
      const label = (user.full_name || user.email || "").trim();
      if (!label) continue;
      const key = label.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({ id: user.membership_id, label });
    }
    return options.sort((a, b) => a.label.localeCompare(b.label));
  }, [companyUsersQuery.data?.users]);

  // Pre-populate the ForumSelector dropdowns with the same default entry used in
  // NewMatterDialog once the catalog arrives, without activating the filter until
  // the user selects a court or explicitly applies it.
  const shouldApplyDefaultForumSelection =
    !forumFilterActive &&
    forumSelection.forum_category === "high_court" &&
    forumSelection.forum_level === "high_court" &&
    !forumSelection.forum_catalog_entry_id &&
    !forumSelection.court_id &&
    !forumSelection.court_name &&
    !forumSelection.forum_state &&
    !forumSelection.forum_district &&
    !forumSelection.forum_city &&
    !forumSelection.forum_consumer_level;

  useEffect(() => {
    if (!shouldApplyDefaultForumSelection || forumCatalogEntries.length === 0) return;
    const defaultEntry =
      forumCatalogEntries.find((entry) => entry.id === "hc:delhi") ??
      forumCatalogEntries.find((entry) => entry.forum_type === "high_court") ??
      forumCatalogEntries[0];
    if (defaultEntry) {
      setForumSelection(forumSelectionFromEntry(defaultEntry));
    }
  }, [forumCatalogEntries, shouldApplyDefaultForumSelection]);

  const payload = (): CauseListExtendedPreviewInput => ({
    date_from: dateFrom,
    date_to: dateTo,
    court: forumFilterActive ? (forumSelection.court_name?.trim() || null) : null,
    forum_category: forumFilterActive ? (forumSelection.forum_category ?? null) : null,
    forum_state: forumFilterActive ? (forumSelection.forum_state ?? null) : null,
    forum_catalog_entry_id: forumFilterActive
      ? (forumSelection.forum_catalog_entry_id ?? null)
      : null,
    court_id: forumFilterActive ? (forumSelection.court_id ?? null) : null,
    matter_status: matterStatus === "all" ? null : matterStatus,
    source,
    sort,
    overrides: Object.values(overrides),
  });

  const previewQuery = useQuery({
    queryKey: ["cause-list", "preview", requestedPreview],
    queryFn: () => previewCauseList(requestedPreview as CauseListPreviewInput),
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
    mutationFn: () => downloadCauseListPdf(payload() as CauseListPreviewInput),
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not download cause list."));
    },
  });

  function clearActivePreview() {
    setOverrides({});
    setEditing(null);
    setRequestedPreview(null);
  }

  function runPreview(nextInput: CauseListExtendedPreviewInput = payload()) {
    const sameRequest =
      requestedPreview !== null &&
      JSON.stringify(requestedPreview) === JSON.stringify(nextInput);
    setRequestedPreview(nextInput);
    if (sameRequest) {
      void previewQuery.refetch();
    }
  }

  async function saveEdit(row: CauseListRow, values: RowEdit) {
    const key = rowKey(row);
    const next = { ...overrides };
    const change = overrideFor(row, values, overrides[key]);
    if (change) next[key] = change;
    else delete next[key];

    const prevNotes = (row.hearing_notes ?? "").trim();
    const nextNotes = values.hearing_notes.trim();
    const prevCourtNo = editable(row.court_number).trim();
    const nextCourtNo = values.court_number.trim();
    const prevItemNo = editable(row.item_number).trim();
    const nextItemNo = values.item_number.trim();
    const notesChanged = nextNotes !== prevNotes;
    const courtNoChanged = nextCourtNo !== prevCourtNo && nextCourtNo.length > 0;
    const itemNoChanged = nextItemNo !== prevItemNo && nextItemNo.length > 0;

    if (
      (notesChanged || courtNoChanged || itemNoChanged) &&
      (row.source === "hearings" || row.source === "cause_list_entries") &&
      row.source_ref
    ) {
      try {
        await saveCauseListRowNotes({
          source: row.source,
          source_ref: row.source_ref,
          ...(notesChanged
            ? {
                hearing_notes: nextNotes || null,
                clear_hearing_notes: nextNotes.length === 0,
              }
            : {}),
          ...(courtNoChanged ? { court_number: nextCourtNo } : {}),
          ...(itemNoChanged ? { item_number: nextItemNo } : {}),
        });
        if (notesChanged && !courtNoChanged && !itemNoChanged) {
          toast.success(nextNotes ? "Hearing note saved." : "Hearing note removed.");
        } else {
          toast.success("Cause list row updated.");
        }
      } catch (err) {
        toast.error(apiErrorMessage(err, "Could not save cause list row changes."));
        return;
      }
    }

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
  const selectedCourtLabel =
    forumSelection.court_name?.trim() ||
    forumSelection.forum_state ||
    "selected forum";

  return (
    <div className="flex flex-col gap-5">
      <ScheduleViews current="cause-list" />
      <PageHeader
        title="Cause list"
        description="Generate a date-wise printable cause list from visible hearings and imported cause-list entries."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="cause-list-jump-live-ops"
              onClick={() => {
                const el = document.getElementById("live-operations");
                if (el) {
                  el.scrollIntoView({ behavior: "smooth", block: "start" });
                  el.focus({ preventScroll: true });
                }
              }}
            >
              Live display boards &amp; alerts
            </Button>
            <OfficialCauseListDialog
              defaultDate={dateFrom}
              defaultCourt={forumFilterActive ? (forumSelection.court_name?.trim() ?? "") : ""}
              onSynced={() => runPreview(payload())}
            />
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Missing court-list fields are shown explicitly in the preview.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--color-mute)]">Quick board:</span>
            <Button
              type="button"
              size="sm"
              variant={dateFrom === todayDay && dateTo === todayDay ? "selected" : "outline"}
              aria-pressed={dateFrom === todayDay && dateTo === todayDay}
              data-testid="cause-list-preset-today"
              onClick={() => {
                setDateFrom(todayDay);
                setDateTo(todayDay);
                setOverrides({});
                setEditing(null);
                runPreview({ ...payload(), date_from: todayDay, date_to: todayDay, overrides: [] });
              }}
            >
              Today
            </Button>
            <Button
              type="button"
              size="sm"
              variant={dateFrom === defaultDay && dateTo === defaultDay ? "selected" : "outline"}
              aria-pressed={dateFrom === defaultDay && dateTo === defaultDay}
              data-testid="cause-list-preset-tomorrow"
              onClick={() => {
                setDateFrom(defaultDay);
                setDateTo(defaultDay);
                setOverrides({});
                setEditing(null);
                runPreview({ ...payload(), date_from: defaultDay, date_to: defaultDay, overrides: [] });
              }}
            >
              Tomorrow
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-5 md:items-end">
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
          </div>

          <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--color-mute)]" data-testid="cause-list-court-filter-status">
                {forumFilterActive
                  ? `Filtering by ${selectedCourtLabel}`
                  : "Showing all courts. Change any court field below to filter by a specific forum."}
              </span>
              {forumFilterActive ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="cause-list-clear-court-filter"
                  onClick={() => {
                    setForumFilterActive(false);
                    clearActivePreview();
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden /> Clear court filter
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="cause-list-apply-court-filter"
                  disabled={forumCatalogQuery.isPending}
                  onClick={() => {
                    setForumFilterActive(true);
                    clearActivePreview();
                  }}
                >
                  Filter by selected court
                </Button>
              )}
            </div>
            <ForumSelector
              entries={forumCatalogEntries}
              value={forumSelection}
              onChange={(next) => {
                setForumSelection(next);
                setForumFilterActive(true);
                clearActivePreview();
              }}
              disabled={forumCatalogQuery.isPending}
              idPrefix="cause-list-forum"
              showCourtSearch={false}
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2">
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
              <table className="w-full min-w-[1160px] text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-left text-xs font-semibold text-[var(--color-mute)]">
                    <th className="px-3 py-2">Sr</th>
                    <th className="px-3 py-2">File</th>
                    <th className="px-3 py-2">Court</th>
                    <th className="px-3 py-2">Case</th>
                    <th className="px-3 py-2">Title</th>
                    <th className="px-3 py-2">Judge</th>
                    <th className="px-3 py-2">Court Number</th>
                    <th className="px-3 py-2">Item Number</th>
                    <th className="px-3 py-2">Lawyer</th>
                    <th className="min-w-[180px] max-w-[260px] px-3 py-2" data-testid="cause-list-col-notes">Notes</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Warnings</th>
                    {/* BUG-01: Visible Action column header pinned alongside the row edit icon. */}
                    <th
                      className="sticky right-0 bg-white px-3 py-2 text-right"
                      data-testid="cause-list-col-action"
                    >
                      Action
                    </th>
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
                        employeeOptions={employeeOptions}
                        onViewFullNote={() => setViewingNoteRow(row)}
                        onStart={() =>
                          setEditing({
                            key,
                            values: {
                              court_number: editable(row.court_number),
                              item_number: editable(row.item_number),
                              lawyers_appearing: editable(row.lawyers_appearing),
                              hearing_notes: row.hearing_notes ?? "",
                            },
                          })
                        }
                        onChange={(values) => setEditing({ key, values })}
                        onCancel={() => setEditing(null)}
                        onSave={(values) => {
                          void saveEdit(row, values);
                        }}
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

      {/* BUG-10: Full Notes detail dialog so lengthy notes never distort Cause List row height */}
      <Dialog
        open={Boolean(viewingNoteRow)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setViewingNoteRow(null);
        }}
      >
        <DialogContent className="max-w-lg" data-testid="cause-list-note-detail-dialog">
          <DialogHeader>
            <DialogTitle>Hearing notes</DialogTitle>
            <DialogDescription>
              {viewingNoteRow
                ? `${viewingNoteRow.case_number !== MISSING ? viewingNoteRow.case_number : viewingNoteRow.file_number} · ${viewingNoteRow.case_title}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm leading-relaxed whitespace-pre-wrap break-words text-[var(--color-ink)]">
            {viewingNoteRow?.hearing_notes ?? ""}
          </div>
          <DialogFooter>
            {viewingNoteRow?.source_ref ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const target = viewingNoteRow;
                  setViewingNoteRow(null);
                  setEditing({
                    key: rowKey(target),
                    values: {
                      court_number: editable(target.court_number),
                      item_number: editable(target.item_number),
                      lawyers_appearing: editable(target.lawyers_appearing),
                      hearing_notes: target.hearing_notes ?? "",
                    },
                  });
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit note
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={() => setViewingNoteRow(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LiveCauseListOperationsPanel
        listingDate={dateFrom}
        onReturnToTop={() => {
          const topBtn = document.querySelector<HTMLElement>(
            '[data-testid="cause-list-jump-live-ops"]',
          );
          if (topBtn) {
            topBtn.scrollIntoView({ behavior: "smooth", block: "center" });
            topBtn.focus({ preventScroll: true });
          } else {
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        }}
      />
    </div>
  );
}

/**
 * Compute baseline visible line budget for the Notes cell (BUG-01 2026-12-24):
 * compact 2-line clamp when 0-1 warnings keep the row short, scaling up
 * proportionally when multiple warnings already expand the row's height so
 * Notes uses the available vertical space instead of leaving blank gaps.
 */
function baselineNoteLineClamp(warnings: readonly string[]): number {
  if (warnings.length <= 1) return 2;
  const warningText = warnings.join("; ");
  const estimatedWarningLines = Math.ceil(warningText.length / 26) + 2;
  return Math.max(3, Math.min(10, estimatedWarningLines));
}

function CauseListTableRow({
  row,
  edited,
  isEditing,
  values,
  canEdit,
  employeeOptions,
  onViewFullNote,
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
  employeeOptions: Array<{ id: string; label: string }>;
  onViewFullNote: () => void;
  onStart: () => void;
  onChange: (values: RowEdit) => void;
  onCancel: () => void;
  onSave: (values: RowEdit) => void;
  onReset: () => void;
}) {
  const marker = (active: boolean) =>
    active ? (
      <span className="ml-1 text-[0.7rem] font-medium text-[var(--color-brand-700)]">
        Edited
      </span>
    ) : null;
  const currentLawyer = values?.lawyers_appearing ?? "";
  const hasCustomLawyerOption =
    Boolean(currentLawyer) &&
    !employeeOptions.some(
      (option) => option.label.toLocaleLowerCase() === currentLawyer.toLocaleLowerCase(),
    );

  const matterId = row.matter_id;
  const vcHref = externalHref(safeExternalHttpsUrl(row.meeting_url));
  const officialSourceHref = externalHref(safeExternalHttpsUrl(row.official_source_url));
  const officialVersion = row.official_version ?? row.official_version_number;
  const noteText = row.hearing_notes ?? "";
  const warningCount = row.missing_field_warnings.length;
  const warningKey = row.missing_field_warnings.join("|");
  const baselineClamp = useMemo(
    () => baselineNoteLineClamp(row.missing_field_warnings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [warningKey],
  );
  const [noteLineClamp, setNoteLineClamp] = useState(baselineClamp);
  const [measuredOverflow, setMeasuredOverflow] = useState<boolean | null>(null);
  const warningsContentRef = useRef<HTMLDivElement | null>(null);
  const noteSpanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    setNoteLineClamp(baselineClamp);
  }, [baselineClamp]);

  useLayoutEffect(() => {
    const noteEl = noteSpanRef.current;
    const warningsEl = warningsContentRef.current;
    if (!noteEl) {
      setMeasuredOverflow(null);
      return;
    }

    const syncDynamicClamp = () => {
      if (warningCount >= 2 && warningsEl) {
        const warningsHeight = warningsEl.getBoundingClientRect().height;
        const computedLineHeight = parseFloat(window.getComputedStyle(noteEl).lineHeight);
        const lineHeight = Number.isFinite(computedLineHeight) && computedLineHeight > 0 ? computedLineHeight : 16;
        if (warningsHeight > 0) {
          const availableForNotes = Math.max(32, warningsHeight - 18);
          const fittedLines = Math.max(2, Math.min(12, Math.floor(availableForNotes / lineHeight)));
          const nextClamp = Math.max(baselineClamp, fittedLines);
          setNoteLineClamp((current) => (current === nextClamp ? current : nextClamp));
        }
      } else {
        setNoteLineClamp(2);
      }
      if (noteEl.clientHeight > 0) {
        setMeasuredOverflow(noteEl.scrollHeight > noteEl.clientHeight + 1);
      } else {
        setMeasuredOverflow(null);
      }
    };

    syncDynamicClamp();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncDynamicClamp);
    if (warningsEl) observer.observe(warningsEl);
    observer.observe(noteEl);
    return () => observer.disconnect();
  }, [baselineClamp, noteText, warningCount, noteLineClamp]);

  const heuristicLongNote = noteText.length > noteLineClamp * 34 || noteText.includes("\n");
  const isNoteOverflowing = measuredOverflow ?? heuristicLongNote;
  const rowHref = internalAppHref(
    matterId
      ? `/app/matters/${encodeURIComponent(matterId)}/hearings${
          row.source === "hearings" && row.source_ref
            ? `?hearing=${encodeURIComponent(row.source_ref)}`
            : ""
        }`
      : row.source === "matters" && row.source_ref
        ? `/app/matters/${encodeURIComponent(row.source_ref)}/hearings`
        : row.file_number !== MISSING
          ? `/app/matters?q=${encodeURIComponent(row.file_number)}`
          : row.case_number !== MISSING
            ? `/app/matters?q=${encodeURIComponent(row.case_number)}`
            : row.case_title !== MISSING
              ? `/app/matters?q=${encodeURIComponent(row.case_title)}`
              : null,
  );

  return (
    <>
      <tr className="border-b border-[var(--color-line-2)]" data-testid={`cause-list-row-${row.serial_number}`}>
        <td className="px-3 py-2 align-top">{row.serial_number}</td>
        <td className="px-3 py-2 align-top tabular-nums text-xs">
          {rowHref && row.file_number !== MISSING ? (
            <Link
              href={rowHref}
              className="font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline"
            >
              {row.file_number}
            </Link>
          ) : (
            row.file_number
          )}
        </td>
        <td className="px-3 py-2 align-top">
          <div>{row.court_name}</div>
          {vcHref ? (
            <a
              href={vcHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
              data-testid={`cause-list-vc-link-${row.serial_number}`}
            >
              <Video className="h-3 w-3" aria-hidden />
              Join virtual hearing
            </a>
          ) : null}
        </td>
        <td className="px-3 py-2 align-top">
          {rowHref && row.case_number !== MISSING ? (
            <Link
              href={rowHref}
              className="font-medium text-[var(--color-ink-2)] underline-offset-4 hover:underline"
            >
              {row.case_number}
            </Link>
          ) : (
            row.case_number
          )}
        </td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-title-cell">
          <div>
            {rowHref && row.case_title !== MISSING ? (
              <Link
                href={rowHref}
                className="font-medium text-[var(--color-ink)] underline-offset-4 hover:underline"
              >
                {row.case_title}
              </Link>
            ) : (
              row.case_title
            )}
          </div>
        </td>
        <td className="px-3 py-2 align-top">{row.judge_name}</td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-court-number">
          {row.court_number}
          {marker(edited.has("court_number") || edited.has("court_item"))}
        </td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-item-number">
          <div>
            {row.item_number}
            {marker(edited.has("item_number") || edited.has("court_item"))}
          </div>
          {officialVersion ? (
            <div className="mt-0.5 text-xs text-[var(--color-brand-700)]">
              {officialSourceHref ? (
                <a
                  href={officialSourceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:underline"
                >
                  Official {codeLabel(row.official_list_type ?? "list")} v{officialVersion}
                </a>
              ) : (
                <span>
                  Official {codeLabel(row.official_list_type ?? "list")} v{officialVersion}
                </span>
              )}
            </div>
          ) : null}
        </td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-lawyer">
          {row.lawyers_appearing}
          {marker(edited.has("lawyers_appearing"))}
        </td>
        <td
          className="min-w-[180px] max-w-[260px] px-3 py-2 align-top text-xs text-[var(--color-ink-2)]"
          data-testid="cause-list-notes-cell"
        >
          {noteText ? (
            <div className="flex flex-col items-start gap-1">
              <span
                ref={noteSpanRef}
                className="whitespace-pre-wrap break-words leading-4"
                style={{
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: noteLineClamp,
                  overflow: "hidden",
                }}
                title={isNoteOverflowing ? noteText : undefined}
                data-note-line-clamp={String(noteLineClamp)}
                data-testid="cause-list-hearing-notes"
              >
                {noteText}
              </span>
              {isNoteOverflowing ? (
                <button
                  type="button"
                  onClick={onViewFullNote}
                  data-testid="cause-list-note-read-more"
                  className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                >
                  Read more
                </button>
              ) : null}
            </div>
          ) : null}
        </td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-date">
          {formatLegalDate(row.hearing_date)}
        </td>
        <td className="px-3 py-2 align-top" data-testid="cause-list-warnings-cell">
          {row.missing_field_warnings.length ? (
            <div ref={warningsContentRef} className="flex flex-col gap-1">
              <span
                className="inline-flex w-fit items-center gap-1.5 rounded-[var(--badge-radius)] border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--color-ink)]"
                data-testid={`cause-list-warning-badge-${row.serial_number}`}
              >
                <span
                  aria-hidden
                  className="h-2 w-2 shrink-0 rounded-[1px] bg-[var(--color-warning-600)]"
                />
                {row.missing_field_warnings.length}{" "}
                {row.missing_field_warnings.length === 1 ? "warning" : "warnings"}
              </span>
              <span className="text-xs leading-4 text-[var(--color-ink-2)]">
                {row.missing_field_warnings.join("; ")}
              </span>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--color-ink-2)]">
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-[1px] bg-[var(--color-success-600)]"
              />
              Ready
            </span>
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
          <td colSpan={13} className="px-3 py-3">
            <form
              className="grid gap-3 md:grid-cols-3 md:items-end"
              aria-label={`Edit row ${row.serial_number} for this list`}
              onSubmit={(event) => {
                event.preventDefault();
                onSave(values);
              }}
            >
              <Field label="Court number">
                <Input
                  value={values.court_number}
                  maxLength={120}
                  placeholder="e.g. Court 05"
                  onChange={(event) => onChange({ ...values, court_number: event.target.value })}
                  data-testid="cause-list-edit-court-number"
                />
              </Field>
              <Field label="Item number">
                <Input
                  value={values.item_number}
                  maxLength={80}
                  placeholder="e.g. 17"
                  onChange={(event) => onChange({ ...values, item_number: event.target.value })}
                  data-testid="cause-list-edit-item-number"
                />
              </Field>
              <Field label="Lawyer appearing">
                <select
                  className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
                  value={values.lawyers_appearing}
                  onChange={(event) => onChange({ ...values, lawyers_appearing: event.target.value })}
                >
                  <option value="">Use matter default</option>
                  {hasCustomLawyerOption ? (
                    <option value={currentLawyer}>{currentLawyer}</option>
                  ) : null}
                  {employeeOptions.map((option) => (
                    <option key={option.id} value={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="md:col-span-3">
                <Field label="Hearing notes / What needs to be done?">
                  <Textarea
                    rows={2}
                    maxLength={2000}
                    placeholder="Record preparation steps, arguments, annexures, or filing instructions for this hearing date…"
                    value={values.hearing_notes}
                    onChange={(event) => onChange({ ...values, hearing_notes: event.target.value })}
                    data-testid="cause-list-edit-hearing-notes"
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-3">
                <p className="text-xs text-[var(--color-mute)]">
                  Court number, item number, and lawyer edits apply to this cause list and its PDF.
                  Notes are saved to this hearing and displayed in the dedicated Notes column on screen and in the PDF.
                </p>
                <div className="flex gap-2">
                  {values.hearing_notes.trim() ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => onChange({ ...values, hearing_notes: "" })}
                      data-testid="cause-list-clear-hearing-notes"
                    >
                      Clear note
                    </Button>
                  ) : null}
                  <Button type="submit" size="sm">Apply to this list</Button>
                  <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
                </div>
              </div>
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
