"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { NICE_CLASS_QUERY_KEY, NiceClassPicker, useNiceClassCatalogue } from "@/components/ip/NiceClassPicker";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { RecordSelect } from "@/components/ui/RecordSelect";
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import { ApiError, apiErrorMessage, apiFieldErrors, apiValidationIssues, isApiErrorShape } from "@/lib/api/config";
import {
  TRADEMARK_MARK_KINDS,
  createManualTrademarkApplication,
  fetchMatterWorkspace,
  listMatters,
  type IpDocket,
  type TrademarkMarkKind,
} from "@/lib/api/endpoints";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import { todayLocalDateInput } from "@/lib/dates";
import {
  addressTextError,
  evidenceReferenceError,
  ipIdentifierError,
  meaningfulTextError,
  validCalendarDateError,
} from "@/lib/field-validation";
import type { Matter } from "@/lib/api/schemas";

/**
 * New trademark application form (BUG-001, BUG-002).
 *
 * Opens as a labelled region that scrolls into view and focuses its first
 * field. Classes are rows chosen from the Nice catalogue the API validates
 * against; each row is sent with the catalogue's edition, and a 422 on a row
 * is shown under that row's control.
 */

export const IP_NEW_TRADEMARK_PANEL_ID = "ip-new-trademark-panel";
const HEADING_ID = "ip-new-trademark-heading";
const SPECIFICATION_MIN = 3;
// ManualTrademarkApplicationCreateRequest.asset_title: min_length=2.
const MARK_MIN = 2;
const SPECIFICATION_MAX = 4000;
const MATTER_PAGE = 50;
const TODAY = todayLocalDateInput();
const SELECT_CLASS = "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";
const ERROR_CLASS = "break-words text-xs text-[var(--color-danger-text)]";

type ClassRow = { key: number; classNumber: number | null; specification: string };
type RowErrors = Record<number, { class_number?: string; specification?: string }>;

const FIELD_IDS = {
  title: "ip-tm-title",
  matter: "ip-tm-matter",
  mark: "ip-tm-mark",
  markKind: "ip-tm-mark-kind",
  applicant: "ip-tm-applicant",
  evidence: "ip-tm-evidence",
  jurisdiction: "ip-tm-jurisdiction",
  office: "ip-tm-office",
  phase: "ip-tm-phase",
  applicationNumber: "ip-tm-application-number",
  numberSource: "ip-tm-number-source",
  numberEffectiveFrom: "ip-tm-number-effective",
} as const;

type DuplicateConflict = {
  message: string;
  matches: Array<{ id?: string; title: string; identifier?: string | null }>;
};

function markTextError(value: string, label: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${label} is required.`;
  const base = addressTextError(trimmed, label, { required: true, maxLength: 255 });
  if (base) return base;
  if (trimmed.length < MARK_MIN) return `${label} must be at least ${MARK_MIN} characters.`;
  return null;
}

function extractDuplicateConflict(error: unknown): DuplicateConflict | null {
  if (!isApiErrorShape(error) || error.status !== 409) return null;
  const raw = error.data && typeof error.data === "object" ? (error.data as Record<string, unknown>) : null;
  const nested =
    raw && raw.detail && typeof raw.detail === "object"
      ? (raw.detail as Record<string, unknown>)
      : null;
  const payload = nested ?? raw;
  const code =
    (typeof payload?.code === "string" ? payload.code : null) ??
    (typeof raw?.code === "string" ? raw.code : null) ??
    error.problemType;
  if (code !== "ip_docket_duplicate") return null;

  const candidateLists = [
    payload?.matching_dockets,
    payload?.duplicate_dockets,
    payload?.duplicates,
    payload?.existing_dockets,
    payload?.candidates,
    payload?.matches,
    raw?.matching_dockets,
    raw?.duplicate_dockets,
    raw?.duplicates,
    raw?.existing_dockets,
  ];
  const rawItems = candidateLists.find(Array.isArray) as unknown[] | undefined;
  const matches: DuplicateConflict["matches"] = [];
  for (const item of rawItems ?? []) {
    if (typeof item === "string" && item.trim()) {
      matches.push({ title: item.trim() });
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const title =
        (typeof rec.title === "string" && rec.title.trim()) ||
        (typeof rec.docket_title === "string" && rec.docket_title.trim()) ||
        (typeof rec.name === "string" && rec.name.trim()) ||
        "Existing trademark docket";
      const id =
        (typeof rec.id === "string" && rec.id) ||
        (typeof rec.docket_id === "string" && rec.docket_id) ||
        undefined;
      const identifier =
        (typeof rec.primary_identifier === "string" && rec.primary_identifier.trim()) ||
        (typeof rec.application_number === "string" && rec.application_number.trim()) ||
        null;
      matches.push({ id, title, identifier });
    }
  }
  const message =
    (typeof payload?.message === "string" && payload.message.trim()) ||
    error.detail ||
    "A matching trademark docket already exists.";
  return { message, matches };
}

// API field paths (without source and list indices) -> control ids.
const FIELD_MAP: Record<string, string> = {
  title: FIELD_IDS.title,
  matter_id: FIELD_IDS.matter,
  asset_title: FIELD_IDS.mark,
  mark_kind: FIELD_IDS.markKind,
  "representation.text": FIELD_IDS.mark,
  "representation.evidence_reference": FIELD_IDS.evidence,
  "filing_manifest.evidence_reference": FIELD_IDS.evidence,
  "parties.name": FIELD_IDS.applicant,
  parties: FIELD_IDS.applicant,
  jurisdiction: FIELD_IDS.jurisdiction,
  office: FIELD_IDS.office,
  filing_phase: FIELD_IDS.phase,
  application_number: FIELD_IDS.applicationNumber,
  "application_number.raw_value": FIELD_IDS.applicationNumber,
  "application_number.source": FIELD_IDS.numberSource,
  "application_number.effective_from": FIELD_IDS.numberEffectiveFrom,
};
const CONTROL_IDS = new Set<string>(Object.values(FIELD_IDS));

export function classPickerId(key: number) {
  return `ip-tm-class-${key}`;
}

export function specificationId(key: number) {
  return `ip-tm-spec-${key}`;
}

/** Row-addressed refusals: `["body","particulars","classes",i,field]`. */
function classRowErrors(error: unknown): { rows: Record<number, { class_number?: string; specification?: string }>; list: string | null; edition: boolean } {
  const rows: Record<number, { class_number?: string; specification?: string }> = {};
  let list: string | null = null;
  let edition = false;
  if (!(error instanceof ApiError)) return { rows, list, edition };
  for (const issue of apiValidationIssues(error.data)) {
    const at = issue.loc.indexOf("classes");
    if (at < 0) continue;
    const index = issue.loc[at + 1];
    const field = issue.loc[at + 2];
    if (typeof index !== "number") {
      list = issue.msg;
      continue;
    }
    if (field === "nice_edition") edition = true;
    const slot = field === "specification" ? "specification" : "class_number";
    rows[index] = { ...rows[index], [slot]: issue.msg };
  }
  return { rows, list, edition };
}

const MARK_KIND_LABELS: Record<TrademarkMarkKind, string> = {
  word: "Word mark",
  device: "Device (logo) mark",
  composite: "Composite (word and device) mark",
  label: "Label mark",
  colour: "Colour mark",
  shape: "Shape mark",
  sound: "Sound mark",
  other: "Other mark",
};

function matterLabel(matter: Matter): string {
  return [matter.title, matter.matter_code, matter.client_name].filter(Boolean).join(" · ");
}

function MatterSelect({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (matter: Matter | null) => void;
  error?: string;
}) {
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Matter | null>(null);
  const query = useDeferredValue(search.trim());
  const matters = useQuery({
    queryKey: ["matters", "ip-create-picker", query],
    queryFn: () => listMatters({ limit: MATTER_PAGE, q: query || undefined }),
  });
  const rows = matters.data?.matters ?? [];
  const forbidden = matters.error instanceof ApiError && matters.error.status === 403;
  const options = useMemo(() => {
    const listed = chosen && !rows.some((row) => row.id === chosen.id) ? [chosen, ...rows] : rows;
    return [
      { value: "", label: "No Matter (pre-engagement record)" },
      ...listed.map((row) => ({ value: row.id, label: matterLabel(row) })),
    ];
  }, [chosen, rows]);
  const statusId = `${FIELD_IDS.matter}-status`;
  const errorId = `${FIELD_IDS.matter}-error`;

  let status: React.ReactNode = null;
  if (matters.isPending) status = "Loading matters…";
  else if (forbidden) status = "Your role cannot list matters, so this record is created without a Matter. Link one later from the docket.";
  else if (matters.isError) status = null;
  else if (rows.length === 0 && query) status = `No Matter matches “${query}”.`;
  else if (rows.length === 0) status = (
    <>No matters yet. The record can be created without one, or <Link className="font-semibold text-[var(--color-brand-700)] underline" href="/app/matters">create a Matter</Link> first.</>
  );
  else if (matters.data?.next_cursor) status = `Showing the first ${rows.length} matches. Type to narrow the list.`;

  return (
    <div className="flex min-w-0 flex-col gap-1 md:col-span-2">
      <Label htmlFor={`${FIELD_IDS.matter}-search`}>Find a matter (optional)</Label>
      <Input
        id={`${FIELD_IDS.matter}-search`}
        type="search"
        value={search}
        placeholder="Matter title, code or client"
        onChange={(event) => setSearch(event.target.value)}
        disabled={forbidden}
      />
      <RecordSelect
        id={FIELD_IDS.matter}
        label="Matter"
        className={SELECT_CLASS}
        value={value}
        options={options}
        // With nothing to choose the select would only offer "No Matter"; the status says why.
        disabled={matters.isPending || matters.isError || options.length === 1}
        aria-invalid={error ? true : undefined}
        aria-describedby={[status ? statusId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined}
        onChange={(event) => {
          const next = rows.find((row) => row.id === event.target.value) ?? (chosen?.id === event.target.value ? chosen : null);
          setChosen(next);
          onChange(next);
        }}
      />
      {status ? <p id={statusId} role="status" className="break-words text-xs text-[var(--color-mute)]">{status}</p> : null}
      {matters.isError && !forbidden ? (
        <div role="alert" className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-[var(--color-danger-text)]">
          <span className="break-words">{apiErrorMessage(matters.error, "Could not load matters.")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => matters.refetch()}>Try again</Button>
        </div>
      ) : null}
      {error ? <p id={errorId} className={ERROR_CLASS}>{error}</p> : null}
    </div>
  );
}

function TextField({
  id,
  label,
  error,
  className,
  ...props
}: React.ComponentProps<typeof Input> & { id: string; label: string; error?: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className ?? ""}`}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} {...props} />
      {error ? <p id={`${id}-error`} className={ERROR_CLASS}>{error}</p> : null}
    </div>
  );
}

export function IpTrademarkCreatePanel({
  onCreated,
  onCancel,
}: {
  onCreated: (docket: IpDocket) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const catalogue = useNiceClassCatalogue();
  const panelRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(1);
  const [title, setTitle] = useState("");
  const [matterId, setMatterId] = useState("");
  const [markKind, setMarkKind] = useState<TrademarkMarkKind>("word");
  const [markText, setMarkText] = useState("");
  const [rows, setRows] = useState<ClassRow[]>([{ key: 0, classNumber: null, specification: "" }]);
  const [applicant, setApplicant] = useState("");
  const [evidence, setEvidence] = useState("");
  const [restricted, setRestricted] = useState(false);
  const [jurisdiction, setJurisdiction] = useState("IN");
  const [office, setOffice] = useState("IP India");
  const [filingPhase, setFilingPhase] = useState<"draft" | "pre_filing" | "filed">("pre_filing");
  const [applicationNumber, setApplicationNumber] = useState("");
  const [numberSource, setNumberSource] = useState("manual");
  const [numberEffectiveFrom, setNumberEffectiveFrom] = useState(TODAY);
  const [pendingAllocation, setPendingAllocation] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [duplicateConflict, setDuplicateConflict] = useState<DuplicateConflict | null>(null);

  const matterWorkspaceQuery = useQuery({
    queryKey: ["matters", matterId, "workspace", "ip-tm-evidence-picker"],
    queryFn: async () =>
      (await fetchMatterWorkspace(matterId)) as {
        attachments?: WorkspaceAttachment[];
      } | null,
    enabled: Boolean(matterId),
  });
  const matterAttachments = matterWorkspaceQuery.data?.attachments ?? [];

  const markTouched = (fieldId: string) => {
    setTouched((current) => (current[fieldId] ? current : { ...current, [fieldId]: true }));
  };
  const clearServerFieldError = (fieldId: string) => {
    setDuplicateConflict(null);
    setFieldErrors((current) => {
      if (!current[fieldId]) return current;
      const next = { ...current };
      delete next[fieldId];
      return next;
    });
  };

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    panelRef.current?.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  const mutation = useMutation({
    mutationFn: (confirmDuplicate: boolean) =>
      createManualTrademarkApplication({
        title: title.trim(),
        matterId: matterId || null,
        restricted,
        assetTitle: markText.trim(),
        jurisdiction: jurisdiction.trim(),
        office: office.trim(),
        filingPhase,
        sourcePendingIdentifierAllocation: filingPhase === "filed" && !applicationNumber.trim() && pendingAllocation,
        applicationNumber: applicationNumber.trim() || null,
        identifierSource: numberSource.trim(),
        identifierEffectiveFrom: numberEffectiveFrom,
        markKind,
        markText: markText.trim(),
        classes: rows.map((row) => ({ classNumber: row.classNumber!, specification: row.specification.trim() })),
        niceEdition: catalogue.data!.edition,
        applicantName: applicant.trim(),
        evidenceReference: evidence.trim(),
        ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
      }),
    onMutate: () => {
      setFieldErrors({});
      setRowErrors({});
      setFormError(null);
    },
    onSuccess: (result) => {
      setDuplicateConflict(null);
      toast.success(
        result.duplicate_candidates.length
          ? "Draft created. Review the possible duplicate before marking it filed."
          : "Trademark application created with its canonical identity records.",
      );
      onCreated(result.docket);
    },
    onError: (error) => {
      const duplicateMatch = extractDuplicateConflict(error);
      if (duplicateMatch) {
        setDuplicateConflict(duplicateMatch);
        setFormError(null);
        toast.error(duplicateMatch.message);
        return;
      }
      setDuplicateConflict(null);
      const classes = classRowErrors(error);
      const byRow: RowErrors = {};
      for (const [index, messages] of Object.entries(classes.rows)) {
        const row = rows[Number(index)];
        if (row) byRow[row.key] = messages;
      }
      const placed: Record<string, string> = {};
      const unplaced: string[] = classes.list ? [classes.list] : [];
      for (const [key, message] of Object.entries(apiFieldErrors(error, FIELD_MAP))) {
        if (CONTROL_IDS.has(key)) placed[key] = message;
        else if (!key.includes("classes")) unplaced.push(message);
      }
      if (placed[FIELD_IDS.jurisdiction] || placed[FIELD_IDS.office]) {
        setMoreOpen(true);
      }
      setRowErrors(byRow);
      setFieldErrors(placed);
      if (classes.edition) {
        // The Nice edition changed since the list was loaded; reload it.
        void queryClient.invalidateQueries({ queryKey: NICE_CLASS_QUERY_KEY });
      }
      const anchored = Object.keys(byRow).length + Object.keys(placed).length;
      const message = unplaced.length ? unplaced.join(" ") : anchored ? null : apiErrorMessage(error, "Could not create the trademark application.");
      setFormError(message);
      toast.error(anchored ? "Check the highlighted fields." : message ?? "Could not create the trademark application.");
    },
  });

  const markLabel = markKind === "word" ? "Word mark" : "Mark name or verbal element";
  const trimmedAppNumber = applicationNumber.trim();
  const hasAppNumber = trimmedAppNumber.length > 0;

  const clientTitleError = meaningfulTextError(title, "Docket title", { required: true, minLength: 2, maxLength: 255 });
  const clientMarkError = markTextError(markText, markLabel);
  const clientApplicantError = meaningfulTextError(applicant, "Applicant", { required: true, minLength: 2, maxLength: 255 });
  const clientEvidenceError = evidenceReferenceError(evidence, "Representation evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const clientJurisdictionError = meaningfulTextError(jurisdiction, "Jurisdiction", { required: true, minLength: 2, maxLength: 80 });
  const clientOfficeError = meaningfulTextError(office, "Registry office", { required: true, minLength: 2, maxLength: 120 });

  useEffect(() => {
    if (
      clientJurisdictionError ||
      clientOfficeError ||
      fieldErrors[FIELD_IDS.jurisdiction] ||
      fieldErrors[FIELD_IDS.office]
    ) {
      setMoreOpen(true);
    }
  }, [clientJurisdictionError, clientOfficeError, fieldErrors]);

  const clientAppNumberError = ipIdentifierError(applicationNumber, "Application number", {
    required: filingPhase === "filed" && !pendingAllocation,
    maxLength: 120,
  });
  const clientNumberSourceError = hasAppNumber
    ? meaningfulTextError(numberSource, "Number source", { required: true, minLength: 2, maxLength: 80 })
    : null;
  const clientNumberEffectiveError = hasAppNumber
    ? validCalendarDateError(numberEffectiveFrom, "Effective from", { required: true })
    : null;

  const rowSpecClientErrors = new Map<number, string | null>(
    rows.map((row) => [
      row.key,
      meaningfulTextError(row.specification, "Goods and services", {
        required: true,
        minLength: SPECIFICATION_MIN,
        maxLength: SPECIFICATION_MAX,
      }),
    ]),
  );

  const visibleFieldError = (fieldId: string, clientError: string | null, rawValue: string): string | undefined => {
    if (fieldErrors[fieldId]) return fieldErrors[fieldId];
    if (!clientError) return undefined;
    return touched[fieldId] || rawValue.length > 0 ? clientError : undefined;
  };

  const chosenClasses = rows.map((row) => row.classNumber).filter((value): value is number => value !== null);
  const duplicate = new Set(chosenClasses).size !== chosenClasses.length;
  const rowsValid = rows.every((row) => row.classNumber !== null && !rowSpecClientErrors.get(row.key)) && !duplicate;
  const filedAllocationValid = filingPhase !== "filed" || hasAppNumber || pendingAllocation;
  const missing: string[] = [];
  if (title.trim().length < 2) missing.push("a docket title");
  if (markText.trim().length < MARK_MIN) {
    missing.push(`${markKind === "word" ? "the word mark" : "the mark name"} (at least ${MARK_MIN} characters)`);
  }
  if (rows.some((row) => row.classNumber === null)) missing.push("a Nice class for every class row");
  if (rows.some((row) => row.specification.trim().length < SPECIFICATION_MIN)) missing.push("goods or services (at least 3 characters) for every class row");
  if (applicant.trim().length < 2) missing.push("the applicant");
  if (evidence.trim().length < 3) missing.push("a representation evidence reference");
  if (jurisdiction.trim().length < 2) missing.push("the jurisdiction");
  if (office.trim().length < 2) missing.push("the registry office");
  if (!filedAllocationValid) missing.push("the application number, or confirmation that it is pending allocation");

  const hasClientValidationError = Boolean(
    clientTitleError ||
    clientMarkError ||
    clientApplicantError ||
    clientEvidenceError ||
    clientJurisdictionError ||
    clientOfficeError ||
    clientAppNumberError ||
    clientNumberSourceError ||
    clientNumberEffectiveError ||
    rows.some((row) => Boolean(rowSpecClientErrors.get(row.key))),
  );
  const valid = catalogue.isSuccess && rowsValid && missing.length === 0 && !hasClientValidationError;

  const updateRow = (key: number, patch: Partial<ClassRow>) => {
    setDuplicateConflict(null);
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setRowErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };
  const addRow = () => {
    setDuplicateConflict(null);
    const key = nextKey.current++;
    setRows((current) => [...current, { key, classNumber: null, specification: "" }]);
    window.setTimeout(() => document.getElementById(classPickerId(key))?.focus(), 0);
  };
  const removeRow = (key: number) => {
    setDuplicateConflict(null);
    const index = rows.findIndex((row) => row.key === key);
    setRows((current) => current.filter((row) => row.key !== key));
    const neighbour = rows[index + 1] ?? rows[index - 1];
    window.setTimeout(() => neighbour && document.getElementById(classPickerId(neighbour.key))?.focus(), 0);
  };

  return (
    <section
      ref={panelRef}
      id={IP_NEW_TRADEMARK_PANEL_ID}
      role="region"
      aria-labelledby={HEADING_ID}
      className="min-w-0 scroll-mt-20 rounded-lg border border-[var(--color-line)] bg-white p-4"
      data-testid="ip-new-trademark-panel"
    >
      <div className="mb-3 flex min-w-0 items-start justify-between gap-2">
        <h2 id={HEADING_ID} className="text-base font-semibold tracking-tight text-[var(--color-ink)]">New trademark application</h2>
        <IconButton label="Close new trademark application" type="button" size="sm" variant="ghost" className="h-9 w-9 shrink-0 p-0" onClick={onCancel}>
          <X className="h-4 w-4" aria-hidden />
        </IconButton>
      </div>
      <form
        className="grid min-w-0 gap-4 md:grid-cols-2"
        noValidate
        onSubmit={(event) => { event.preventDefault(); if (valid && !mutation.isPending) mutation.mutate(false); }}
      >
        <TextField
          ref={titleRef}
          id={FIELD_IDS.title}
          label="Docket title"
          value={title}
          error={visibleFieldError(FIELD_IDS.title, clientTitleError, title)}
          onBlur={() => markTouched(FIELD_IDS.title)}
          onChange={(event) => { setTitle(event.target.value); clearServerFieldError(FIELD_IDS.title); }}
        />
        <TextField
          id={FIELD_IDS.mark}
          label={markLabel}
          value={markText}
          error={visibleFieldError(FIELD_IDS.mark, clientMarkError, markText)}
          onBlur={() => markTouched(FIELD_IDS.mark)}
          onChange={(event) => { setMarkText(event.target.value); clearServerFieldError(FIELD_IDS.mark); }}
        />
        <MatterSelect value={matterId} error={fieldErrors[FIELD_IDS.matter]} onChange={(matter) => { setMatterId(matter?.id ?? ""); clearServerFieldError(FIELD_IDS.matter); }} />

        <fieldset className="flex min-w-0 flex-col gap-3 md:col-span-2">
          <legend className="text-sm font-semibold text-[var(--color-ink)]">Nice classes</legend>
          {catalogue.data ? (
            <p className="text-xs text-[var(--color-mute)]">
              Classified under {catalogue.data.edition}, in force from {catalogue.data.in_force_from}. List each class once with its goods or services.
            </p>
          ) : null}
          {rows.map((row, index) => {
            const classError = rowErrors[row.key]?.class_number
              ?? (duplicate && row.classNumber !== null && chosenClasses.indexOf(row.classNumber) < index
                ? `Nice class ${row.classNumber} is already listed in another row.`
                : undefined);
            const specId = specificationId(row.key);
            const specClientErr = rowSpecClientErrors.get(row.key) ?? null;
            const specError = rowErrors[row.key]?.specification
              ?? (specClientErr && (touched[specId] || row.specification.length > 0) ? specClientErr : undefined);
            const specLength = row.specification.trim().length;
            return (
              <div key={row.key} className="grid min-w-0 gap-3 rounded-md border border-[var(--color-line)] p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]" data-testid={`ip-tm-class-row-${index}`}>
                <div className="min-w-0">
                  <NiceClassPicker
                    id={classPickerId(row.key)}
                    label={`Nice class, row ${index + 1}`}
                    value={row.classNumber}
                    onChange={(value) => updateRow(row.key, { classNumber: value })}
                    unavailable={rows.filter((other) => other.key !== row.key && other.classNumber !== null).map((other) => other.classNumber!)}
                    invalid={Boolean(classError)}
                    errorId={classError ? `${classPickerId(row.key)}-error` : undefined}
                  />
                  {classError ? <p id={`${classPickerId(row.key)}-error`} className={`mt-1 ${ERROR_CLASS}`}>{classError}</p> : null}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={specId}>{`Goods and services, row ${index + 1}`}</Label>
                  <Textarea
                    id={specId}
                    rows={2}
                    maxLength={SPECIFICATION_MAX}
                    value={row.specification}
                    aria-invalid={specError ? true : undefined}
                    aria-describedby={specError ? `${specId}-error` : undefined}
                    onBlur={() => markTouched(specId)}
                    onChange={(event) => updateRow(row.key, { specification: event.target.value })}
                  />
                  {specError ? (
                    <p id={`${specId}-error`} className={ERROR_CLASS}>{specError}</p>
                  ) : specLength > 0 && specLength < SPECIFICATION_MIN ? (
                    <p className="text-xs text-[var(--color-mute)]">Describe the goods or services in at least 3 characters.</p>
                  ) : null}
                </div>
                <div className="flex items-start md:pt-6">
                  <IconButton label={`Remove class row ${index + 1}`}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={rows.length === 1}
                    onClick={() => removeRow(row.key)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden /> <span className="md:sr-only">Remove</span>
                  </IconButton>
                </div>
              </div>
            );
          })}
          <div>
            <Button type="button" size="sm" variant="outline" onClick={addRow} disabled={!catalogue.isSuccess || rows.length >= 45}>
              <Plus className="h-4 w-4" aria-hidden /> Add class row
            </Button>
          </div>
        </fieldset>

        <TextField
          id={FIELD_IDS.applicant}
          label="Applicant"
          value={applicant}
          error={visibleFieldError(FIELD_IDS.applicant, clientApplicantError, applicant)}
          onBlur={() => markTouched(FIELD_IDS.applicant)}
          onChange={(event) => { setApplicant(event.target.value); clearServerFieldError(FIELD_IDS.applicant); }}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={FIELD_IDS.markKind}>Mark kind</Label>
          <select
            id={FIELD_IDS.markKind}
            className={SELECT_CLASS}
            value={markKind}
            aria-invalid={fieldErrors[FIELD_IDS.markKind] ? true : undefined}
            aria-describedby={fieldErrors[FIELD_IDS.markKind] ? `${FIELD_IDS.markKind}-error` : undefined}
            onChange={(event) => { setMarkKind(event.target.value as TrademarkMarkKind); clearServerFieldError(FIELD_IDS.markKind); }}
          >
            {TRADEMARK_MARK_KINDS.map((kind) => (
              <option key={kind} value={kind}>{MARK_KIND_LABELS[kind]}</option>
            ))}
          </select>
          {fieldErrors[FIELD_IDS.markKind] ? <p id={`${FIELD_IDS.markKind}-error`} className={ERROR_CLASS}>{fieldErrors[FIELD_IDS.markKind]}</p> : null}
        </div>

        <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
          {matterId ? (
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor="ip-tm-matter-doc-picker">Pick from Matter documents</Label>
              <select
                id="ip-tm-matter-doc-picker"
                data-testid="ip-tm-matter-doc-picker"
                className={`${SELECT_CLASS} disabled:text-[var(--color-disabled-text)]`}
                value={
                  evidence.startsWith("attachment:") &&
                  matterAttachments.some((att) => `attachment:${att.id}` === evidence)
                    ? evidence.slice("attachment:".length)
                    : ""
                }
                disabled={
                  matterWorkspaceQuery.isPending ||
                  matterWorkspaceQuery.isError ||
                  matterAttachments.length === 0
                }
                onChange={(event) => {
                  const attId = event.target.value;
                  if (!attId) return;
                  setEvidence(`attachment:${attId}`);
                  clearServerFieldError(FIELD_IDS.evidence);
                }}
              >
                <option value="">
                  {matterWorkspaceQuery.isPending
                    ? "Loading Matter documents…"
                    : matterAttachments.length === 0
                      ? "No documents attached to this Matter"
                      : "Select a Matter document to populate evidence reference…"}
                </option>
                {matterAttachments.map((att) => {
                  const name = att.original_filename || att.filename || att.id;
                  return (
                    <option key={att.id} value={att.id}>
                      {name}
                    </option>
                  );
                })}
              </select>
            </div>
          ) : null}
          <TextField
            id={FIELD_IDS.evidence}
            label="Representation evidence reference"
            value={evidence}
            placeholder="attachment:… or drive:…"
            error={visibleFieldError(FIELD_IDS.evidence, clientEvidenceError, evidence)}
            onBlur={() => markTouched(FIELD_IDS.evidence)}
            onChange={(event) => { setEvidence(event.target.value); clearServerFieldError(FIELD_IDS.evidence); }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={FIELD_IDS.phase}>Filing phase</Label>
          <select
            id={FIELD_IDS.phase}
            className={SELECT_CLASS}
            value={filingPhase}
            onChange={(event) => { setFilingPhase(event.target.value as typeof filingPhase); setDuplicateConflict(null); }}
          >
            <option value="draft">Draft</option>
            <option value="pre_filing">Pre-filing</option>
            <option value="filed">Filed</option>
          </select>
        </div>
        <TextField
          id={FIELD_IDS.applicationNumber}
          label="Application number (optional before filing)"
          value={applicationNumber}
          error={visibleFieldError(FIELD_IDS.applicationNumber, clientAppNumberError, applicationNumber)}
          onBlur={() => markTouched(FIELD_IDS.applicationNumber)}
          onChange={(event) => {
            setApplicationNumber(event.target.value);
            clearServerFieldError(FIELD_IDS.applicationNumber);
            if (event.target.value.trim()) setPendingAllocation(false);
          }}
        />
        {hasAppNumber ? (
          <>
            <TextField
              id={FIELD_IDS.numberSource}
              label="Number source"
              value={numberSource}
              error={visibleFieldError(FIELD_IDS.numberSource, clientNumberSourceError, numberSource)}
              onBlur={() => markTouched(FIELD_IDS.numberSource)}
              onChange={(event) => { setNumberSource(event.target.value); clearServerFieldError(FIELD_IDS.numberSource); }}
            />
            <TextField
              id={FIELD_IDS.numberEffectiveFrom}
              label="Effective from"
              type="date"
              value={numberEffectiveFrom}
              error={visibleFieldError(FIELD_IDS.numberEffectiveFrom, clientNumberEffectiveError, numberEffectiveFrom)}
              onBlur={() => markTouched(FIELD_IDS.numberEffectiveFrom)}
              onChange={(event) => { setNumberEffectiveFrom(event.target.value); clearServerFieldError(FIELD_IDS.numberEffectiveFrom); }}
            />
          </>
        ) : null}
        {filingPhase === "filed" && !hasAppNumber ? (
          <label className="flex min-w-0 items-start gap-2 text-sm md:col-span-2">
            <input type="checkbox" className="mt-1" checked={pendingAllocation} onChange={(event) => { setPendingAllocation(event.target.checked); setDuplicateConflict(null); }} />
            Registry source confirms the application number is still pending allocation
          </label>
        ) : null}

        <div className="flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 md:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--color-mute)]">
              Registry &amp; access defaults: <strong className="text-[var(--color-ink)]">{jurisdiction || "IN"} · {office || "IP India"}</strong>
              {restricted ? " · Restricted access" : ""}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={moreOpen}
              data-testid="ip-tm-more-options-toggle"
              onClick={() => setMoreOpen((current) => !current)}
            >
              {moreOpen ? "Hide registry & access options" : "More registry & access options"}
            </Button>
          </div>
          <div hidden={!moreOpen} className="grid min-w-0 gap-4 md:grid-cols-2">
            <TextField
              id={FIELD_IDS.jurisdiction}
              label="Jurisdiction"
              value={jurisdiction}
              error={visibleFieldError(FIELD_IDS.jurisdiction, clientJurisdictionError, jurisdiction)}
              onBlur={() => markTouched(FIELD_IDS.jurisdiction)}
              onChange={(event) => { setJurisdiction(event.target.value.toUpperCase()); clearServerFieldError(FIELD_IDS.jurisdiction); }}
            />
            <TextField
              id={FIELD_IDS.office}
              label="Registry office"
              value={office}
              error={visibleFieldError(FIELD_IDS.office, clientOfficeError, office)}
              onBlur={() => markTouched(FIELD_IDS.office)}
              onChange={(event) => { setOffice(event.target.value); clearServerFieldError(FIELD_IDS.office); }}
            />
            <label className="flex min-w-0 items-start gap-2 text-sm md:col-span-2">
              <input type="checkbox" className="mt-1" checked={restricted} onChange={(event) => { setRestricted(event.target.checked); setDuplicateConflict(null); }} />
              Restrict this pre-engagement record to explicitly granted members
            </label>
          </div>
        </div>
        {duplicateConflict ? (
          <div
            role="alert"
            data-testid="ip-tm-duplicate-warning"
            className="flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--color-line)] p-4 text-sm text-[var(--color-warning-700)] md:col-span-2"
          >
            <div className="min-w-0">
              <p className="font-semibold">Possible duplicate trademark docket detected</p>
              <p className="mt-1 break-words">{duplicateConflict.message}</p>
              {duplicateConflict.matches.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                  {duplicateConflict.matches.map((match, idx) => (
                    <li key={match.id ?? `${match.title}-${idx}`} className="break-words">
                      <span className="font-medium">{match.title}</span>
                      {match.identifier ? ` · ${match.identifier}` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={!valid || mutation.isPending}
                onClick={() => mutation.mutate(true)}
              >
                {mutation.isPending ? "Creating…" : "Create duplicate anyway"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => setDuplicateConflict(null)}
              >
                Cancel / Edit details
              </Button>
            </div>
          </div>
        ) : null}
        {formError ? <p role="alert" className={`md:col-span-2 ${ERROR_CLASS}`}>{formError}</p> : null}
        {!valid ? (
          <p id="ip-tm-create-requirements" className="break-words text-xs text-[var(--color-mute)] md:col-span-2">
            {!catalogue.isSuccess
              ? catalogue.isError
                ? "The Nice class list could not load. Use Try again on the class field. "
                : "Waiting for the Nice class list to load. "
              : null}
            {missing.length
              ? `To create the application, add ${missing.join("; ")}.`
              : duplicate
                ? "Choose a different Nice class for each row."
                : hasClientValidationError
                  ? "Fix the highlighted fields before creating the application."
                  : null}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2 md:col-span-2">
          <Button type="submit" disabled={!valid || mutation.isPending} aria-describedby={!valid ? "ip-tm-create-requirements" : undefined}>
            {mutation.isPending ? "Creating…" : "Create application"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </section>
  );
}
