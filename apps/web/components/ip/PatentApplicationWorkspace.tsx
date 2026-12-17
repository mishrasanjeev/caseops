"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, FileText, LockKeyhole, Pencil, Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { IpDocumentWorkspace } from "@/components/ip/IpDocumentWorkspace";
import { PatentRecordLifecycle } from "@/components/ip/PatentFamilyLifecycle";
import { PatentSourceDownload } from "@/components/ip/PatentSourceDownload";
import { PatentParties } from "@/components/ip/PatentParties";
import { PatentPriorities } from "@/components/ip/PatentPriorities";
import { PatentProsecutionWorkspace } from "@/components/ip/PatentProsecutionWorkspace";
import { PatentProceedingsWorkspace } from "@/components/ip/PatentProceedingsWorkspace";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import { apiErrorMessage } from "@/lib/api/config";
import { fetchIpDocumentsForDocket } from "@/lib/api/endpoints";
import {
  correctPatentApplication, createPatentApplication, fetchPatentApplication, fetchPatentApplications,
  fetchPatentFamily, patentApplicationKinds, type PatentApplication, type PatentApplicationFacts,
  type PatentFamily, type PatentFamilyStatusScope, type PatentSource,
} from "@/lib/api/ip-patents";
import { useCapability } from "@/lib/capabilities";
import { enumLabel } from "@/lib/display-labels";
import { formatLegalDate } from "@/lib/dates";
import {
  dateOrderError,
  ipIdentifierError,
  isoJurisdictionCodeError,
  meaningfulTextError,
  validCalendarDateError,
} from "@/lib/field-validation";

const selectClass = "h-10 w-full min-w-0 rounded-sm border border-line bg-surface px-3 text-sm";
const key = (id: string) => ["ip", "patent-application", id];
const label = (value: string) => enumLabel(value);

export function PatentFamilyApplications({ family, canWrite, onOpenDocuments }: {
  family: PatentFamily; canWrite: boolean; onOpenDocuments: () => void;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string>();
  const [scope, setScope] = useState<PatentFamilyStatusScope>("active");
  const applications = useQuery({
    queryKey: ["ip", "patent-applications", family.id, cursor, scope, query],
    queryFn: ({ signal }) => fetchPatentApplications(family.id, cursor, signal, scope, query),
  });
  return <section className="min-w-0 space-y-4 border-t border-line pt-4" aria-label="Family applications">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Applications</h2>
      {canWrite && family.is_active && !creating && <Button onClick={() => setCreating(true)}><Plus size={16} />New application</Button>}
    </div>
    {creating && family.is_active && <ApplicationForm family={family} onOpenDocuments={onOpenDocuments}
      onCancel={() => setCreating(false)} onSaved={(application) => router.push(`/app/ip/patents/applications/${application.id}`)} />}
    <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault(); setQuery(search.trim()); setCursor(undefined);
    }}>
      <div className="min-w-0 flex-1 basis-48"><Label htmlFor="patent-application-search">Title or exact identifier</Label>
        <Input
          id="patent-application-search"
          value={search}
          maxLength={200}
          onChange={(event) => {
            const next = event.target.value;
            setSearch(next);
            if (!next.trim() && query) {
              setQuery("");
              setCursor(undefined);
            }
          }}
        /></div>
      <IconButton label="Search patent applications" type="submit" variant="secondary"><Search size={16} /></IconButton>
      <div className="min-w-0 basis-40"><Label htmlFor="patent-application-scope">Lifecycle</Label>
        <select id="patent-application-scope" className={selectClass} value={scope} onChange={(event) => {
          setScope(event.target.value as PatentFamilyStatusScope); setCursor(undefined);
        }}><option value="active">Active records</option><option value="terminal">Closed records</option><option value="all">All records</option></select>
      </div>
    </form>
    {applications.isPending ? <Skeleton className="h-32 w-full" /> : applications.isError
      ? <QueryErrorState title="Could not load applications" error={applications.error} onRetry={applications.refetch} />
      : <>
        <ul aria-label="Patent applications" className="divide-y divide-line border-y border-line">
          {applications.data.applications.map((application) => <li key={application.id} className="min-w-0 space-y-1 py-3">
            <Link className="break-words font-medium text-brand-700 hover:underline" href={`/app/ip/patents/applications/${application.id}`}>{application.facts.title}</Link>
            <p className="break-words text-sm text-mute">{label(application.facts.application_kind)} · {application.facts.jurisdiction} · {application.facts.office} · {label(application.lifecycle_status)}</p>
            <p className="break-words text-sm">{application.facts.identifiers.filter((row) => row.identifier_kind === "application").map((row) => row.raw_value).join(", ")
              || (application.facts.source_pending_identifier_allocation ? "Application number pending allocation" : "Application number not recorded")}</p>
          </li>)}
        </ul>
        {!applications.data.applications.length && <p className="text-sm text-mute">No accessible applications on this page.</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" disabled={!cursor} onClick={() => setCursor(undefined)}><ArrowLeft size={16} />First page</Button>
          <Button variant="ghost" disabled={!applications.data.next_cursor} onClick={() => setCursor(applications.data.next_cursor ?? undefined)}>Next page<ArrowRight size={16} /></Button>
        </div>
      </>}
  </section>;
}

export function PatentApplicationDetail({ applicationId }: { applicationId: string }) {
  const canRead = useCapability("ip:read");
  const canWrite = useCapability("ip:write");
  const canUpload = useCapability("documents:upload");
  const canManage = useCapability("documents:manage");
  const canReview = useCapability("ip:approve");
  const canConfigure = useCapability("ip:taxonomy_admin");
  const [area, setArea] = useState("application");
  const [editing, setEditing] = useState(false);
  const [versionInput, setVersionInput] = useState("");
  const [version, setVersion] = useState<number>();
  const application = useQuery({ queryKey: key(applicationId),
    queryFn: ({ signal }) => fetchPatentApplication(applicationId, undefined, signal), enabled: canRead });
  const historical = useQuery({ queryKey: [...key(applicationId), "version", version],
    queryFn: ({ signal }) => fetchPatentApplication(applicationId, version, signal),
    enabled: canRead && !!application.data && version !== undefined && version !== application.data.version });
  if (!canRead) return <p role="alert">Patent records are not available with your current permissions.</p>;
  if (application.isPending) return <Skeleton className="h-64 w-full" />;
  if (application.isError) return <QueryErrorState title="Could not open patent application" error={application.error} onRetry={application.refetch} />;
  const current = application.data;
  const isHistory = version !== undefined && version !== current.version;
  const shown = isHistory ? historical.data : current;
  return <div className="flex min-w-0 flex-col gap-5">
    <Link className="inline-flex w-fit items-center gap-2 text-sm" href={`/app/ip/patents/${current.family_id}`}><ArrowLeft size={16} />Patent family</Link>
    <PageHeader title={current.facts.title} className="[&>div:first-child]:min-w-0 [&>div:first-child]:flex-1 [&_h1]:[overflow-wrap:anywhere] [&_h1]:tracking-normal"
      actions={<Badge tone="neutral"><LockKeyhole size={12} />Restricted</Badge>} />
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Tabs className="min-w-0 max-w-full" value={area} onValueChange={(value) => { setArea(value); setEditing(false); }}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start" aria-label="Patent application areas">
          <TabsTrigger value="application">Application</TabsTrigger>
          <TabsTrigger value="parties">Parties</TabsTrigger>
          <TabsTrigger value="priorities">Priorities</TabsTrigger>
          <TabsTrigger value="evidence">Work product</TabsTrigger>
          <TabsTrigger value="prosecution">Prosecution</TabsTrigger>
          <TabsTrigger value="proceedings">Proceedings</TabsTrigger>
          <TabsTrigger value="documents"><FileText size={16} />Documents</TabsTrigger>
          <TabsTrigger value="lifecycle">Lifecycle</TabsTrigger>
        </TabsList>
      </Tabs>
      {area === "application" && !editing && !isHistory && canWrite && current.is_active
        && <Button variant="ghost" onClick={() => setEditing(true)}><Pencil size={16} />Edit application</Button>}
    </div>
    {!current.is_active && <p role="status" className="text-sm">{enumLabel(current.lifecycle_status)}. Application history and source documents are read-only.</p>}
    {area === "lifecycle" ? <PatentRecordLifecycle record={current} canReview={canReview} />
      : area === "parties" ? <PatentParties record={current} canWrite={canWrite} onOpenDocuments={() => setArea("documents")} />
      : area === "priorities" ? <PatentPriorities record={current} canWrite={canWrite} onOpenDocuments={() => setArea("documents")} />
      : area === "evidence" || area === "prosecution" ? <PatentProsecutionWorkspace key={area} application={current} area={area} canWrite={canWrite} onOpenDocuments={() => setArea("documents")} />
      : area === "proceedings" ? <PatentProceedingsWorkspace application={current} canWrite={canWrite} onOpenDocuments={() => setArea("documents")} />
      : area === "documents" ? <IpDocumentWorkspace assetType="Patent" scopeDocketId={current.docket_id}
        scopeDocketTitle={current.facts.title}
        canUpload={current.is_active && canWrite && canUpload} canManage={current.is_active && canWrite && canManage}
        canReview={current.is_active && canReview} canConfigure={current.is_active && canConfigure} />
        : editing && current.is_active ? <ApplicationForm initial={current} onOpenDocuments={() => setArea("documents")}
          onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); setVersion(undefined); }} />
          : <>
            <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); setVersion(Number(versionInput)); }}>
              <div className="w-32"><Label htmlFor="patent-application-version">Version</Label>
                <Input id="patent-application-version" type="number" min={1} max={current.version} required value={versionInput} placeholder={String(current.version)} onChange={(event) => setVersionInput(event.target.value)} /></div>
              <Button type="submit" variant="secondary">Open version</Button>
              {isHistory && <Button variant="ghost" onClick={() => setVersion(undefined)}>Current version</Button>}
            </form>
            {isHistory && historical.isPending ? <Skeleton className="h-32 w-full" /> : isHistory && historical.isError
              ? <QueryErrorState title="Could not load application history" error={historical.error} onRetry={historical.refetch} />
              : shown && <section className="min-w-0 space-y-4 border-t border-line pt-4" aria-label="Application facts">
                <h2 className="break-words text-lg font-semibold">{shown.facts.title}</h2>
                <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
                  {[ ["Version", shown.version], ["Application kind", label(shown.facts.application_kind)],
                    ["Jurisdiction", shown.facts.jurisdiction], ["Office", shown.facts.office],
                    ["Recorded filing date", shown.facts.filing_date ? formatLegalDate(shown.facts.filing_date) : "Not recorded"],
                    ["Recorded publication date", shown.facts.publication_date ? formatLegalDate(shown.facts.publication_date) : "Not recorded"],
                  ].map(([name, value]) => <div key={String(name)} className="min-w-0"><dt className="text-mute">{name}</dt><dd className="break-words">{value}</dd></div>)}
                </dl>
                {shown.facts.source_pending_identifier_allocation && <p className="text-sm">Application number pending allocation</p>}
                {shown.facts.source.kind === "document_version" && <PatentSourceDownload source={shown.facts.source} />}
                <h3 className="font-semibold">Recorded identifiers</h3>
                <ul className="divide-y divide-line" aria-label="Application identifiers">
                  {shown.facts.identifiers.map((identifier, index) => <li key={`${identifier.identifier_kind}:${index}`} className="min-w-0 space-y-1 py-3">
                    <p className="text-sm text-mute">{enumLabel(identifier.identifier_kind)}</p><p className="whitespace-pre-wrap break-words">{identifier.raw_value}</p>
                    {identifier.source.kind === "document_version" && <PatentSourceDownload source={identifier.source} />}
                  </li>)}
                </ul>
                {!shown.facts.identifiers.length && <p className="text-sm text-mute">No identifiers recorded in this version.</p>}
              </section>}
          </>}
  </div>;
}

type IdentifierInput = { key: string; kind: "application" | "publication" | "grant"; value: string; sourceId: string };

function ApplicationForm({ family, initial, onSaved, onCancel, onOpenDocuments }: {
  family?: PatentFamily; initial?: PatentApplication; onSaved: (application: PatentApplication) => void;
  onCancel: () => void; onOpenDocuments: () => void;
}) {
  const queryClient = useQueryClient();
  const base = useRef({ family, initial });
  const creationKey = useRef<string | null>(null);
  const [title, setTitle] = useState(initial?.facts.title ?? family?.facts.title ?? "");
  const [kind, setKind] = useState<PatentApplicationFacts["application_kind"]>(initial?.facts.application_kind ?? "complete");
  const [jurisdiction, setJurisdiction] = useState(initial?.facts.jurisdiction ?? "");
  const [office, setOffice] = useState(initial?.facts.office ?? "");
  const [filingDate, setFilingDate] = useState(initial?.facts.filing_date ?? "");
  const [publicationDate, setPublicationDate] = useState(initial?.facts.publication_date ?? "");
  const [pending, setPending] = useState(initial?.facts.source_pending_identifier_allocation ?? true);
  const [reason, setReason] = useState("");
  const [sourceId, setSourceId] = useState(initial?.facts.source.kind === "document_version" ? initial.facts.source.document_version_id : "");
  const [identifiers, setIdentifiers] = useState<IdentifierInput[]>(() => initial?.facts.identifiers.map((row, index) => ({
    key: `saved-${index}`, kind: row.identifier_kind, value: row.raw_value,
    sourceId: row.source.kind === "document_version" ? row.source.document_version_id : "",
  })) ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    title: false,
    kind: false,
    jurisdiction: false,
    office: false,
    filingDate: false,
    publicationDate: false,
    source: false,
    reason: false,
  });
  const [identifierTouched, setIdentifierTouched] = useState<Record<string, { value?: boolean; source?: boolean }>>({});

  const primaryDocketId = initial?.docket_id ?? family!.docket_id;
  const parentFamily = useQuery({
    queryKey: ["ip", "patent-family", initial?.family_id],
    queryFn: ({ signal }) => fetchPatentFamily(initial!.family_id, undefined, signal),
    enabled: Boolean(initial && !family),
    retry: false,
  });
  const familyDocketId = family?.docket_id ?? parentFamily.data?.docket_id ?? null;
  const primarySources = useQuery({
    queryKey: ["ip", "documents", primaryDocketId],
    queryFn: () => fetchIpDocumentsForDocket(primaryDocketId),
  });
  const familySources = useQuery({
    queryKey: ["ip", "documents", familyDocketId],
    queryFn: () => fetchIpDocumentsForDocket(familyDocketId!),
    enabled: Boolean(familyDocketId && familyDocketId !== primaryDocketId),
    retry: false,
  });

  const options: Array<{ label: string; pin: Extract<PatentSource, { kind: "document_version" }> }> = [];
  const seenVersionIds = new Set<string>();
  const appendDocuments = (items: Awaited<ReturnType<typeof fetchIpDocumentsForDocket>>["items"] | undefined) => {
    for (const document of items ?? []) {
      for (const version of document.versions) {
        if (seenVersionIds.has(version.id)) continue;
        seenVersionIds.add(version.id);
        const versionLabel = version.display_name
          ? `${version.display_name} · v${version.version} · ${version.sha256_hex.slice(0, 8)}`
          : `${document.title} - version ${version.version}`;
        options.push({
          label: versionLabel,
          pin: {
            kind: "document_version",
            document_id: document.id,
            document_version_id: version.id,
            content_sha256: version.sha256_hex,
          },
        });
      }
    }
  };
  appendDocuments(primarySources.data?.items);
  appendDocuments(familySources.data?.items);
  const retained = initial ? [initial.facts.source, ...initial.facts.identifiers.map((row) => row.source)] : [];
  for (const source of retained) {
    if (source.kind === "document_version" && !seenVersionIds.has(source.document_version_id)) {
      seenVersionIds.add(source.document_version_id);
      options.push({ label: "Retained source version", pin: source });
    }
  }

  const sourcesLoading = primarySources.isPending;
  const sourcesError = primarySources.isError;
  const noSources = !sourcesLoading && !sourcesError && !familySources.isFetching && options.length === 0;

  const titleError = meaningfulTextError(title, "Application title", { required: true, minLength: 2, maxLength: 255 });
  const kindError = !patentApplicationKinds.includes(kind) ? "Application kind is required." : null;
  const jurisdictionError = isoJurisdictionCodeError(jurisdiction, "Jurisdiction code", true);
  const officeError = meaningfulTextError(office, "Office", { required: true, minLength: 2, maxLength: 80 });
  const filingDateError = validCalendarDateError(filingDate, "Recorded filing date");
  const publicationDateError =
    validCalendarDateError(publicationDate, "Recorded publication date") ??
    dateOrderError(filingDate, publicationDate, "Recorded filing date", "Recorded publication date");
  const sourceError = !sourceId
    ? "Application source version is required."
    : !options.some((option) => option.pin.document_version_id === sourceId)
      ? "Select an available source document version."
      : null;
  const reasonError = initial
    ? meaningfulTextError(reason, "Correction reason", { required: true, minLength: 8, maxLength: 1000 })
    : null;

  const identifierCounts = new Map<string, number>();
  for (const row of identifiers) {
    const normalizedValue = row.value.trim().toUpperCase();
    if (!normalizedValue) continue;
    const signature = `${row.kind}::${normalizedValue}`;
    identifierCounts.set(signature, (identifierCounts.get(signature) ?? 0) + 1);
  }
  const identifierErrors = identifiers.map((row, index) => {
    const rowKindError = !(["application", "publication", "grant"] as const).includes(row.kind)
      ? `Identifier ${index + 1} kind is required.`
      : null;
    const normalizedValue = row.value.trim().toUpperCase();
    const baseValueError = ipIdentifierError(row.value, `Identifier ${index + 1} value`, {
      required: true,
      minLength: 1,
      maxLength: 120,
    });
    const duplicateError =
      !baseValueError && normalizedValue && (identifierCounts.get(`${row.kind}::${normalizedValue}`) ?? 0) > 1
        ? "Duplicate identifier: this kind and value is already listed."
        : null;
    const rowSourceError =
      !row.sourceId || !options.some((option) => option.pin.document_version_id === row.sourceId)
        ? `Identifier ${index + 1} source version is required.`
        : null;
    return {
      kindError: rowKindError,
      valueError: baseValueError ?? duplicateError,
      sourceError: rowSourceError,
    };
  });

  const formValid =
    !titleError &&
    !kindError &&
    !jurisdictionError &&
    !officeError &&
    !filingDateError &&
    !publicationDateError &&
    !sourceError &&
    !reasonError &&
    identifierErrors.every((entry) => !entry.kindError && !entry.valueError && !entry.sourceError);

  const sourcePin = (id: string): PatentSource => {
    const chosen = options.find((option) => option.pin.document_version_id === id);
    if (!chosen) throw new Error("Select an available source document version.");
    return chosen.pin;
  };
  const save = useMutation({
    mutationFn: async () => {
      const facts: PatentApplicationFacts = {
        title: title.trim(),
        application_kind: kind,
        jurisdiction: jurisdiction.trim().toUpperCase(),
        office: office.trim(),
        filing_date: filingDate.trim() || null,
        publication_date: publicationDate.trim() || null,
        source_pending_identifier_allocation: pending,
        source: sourcePin(sourceId),
        identifiers: identifiers.map((row) => ({
          identifier_kind: row.kind,
          raw_value: row.value,
          source: sourcePin(row.sourceId),
        })),
      };
      creationKey.current ??= crypto.randomUUID();
      if (base.current.initial) return correctPatentApplication(base.current.initial, facts, reason.trim());
      if (!base.current.family) throw new Error("Reload the application family before saving.");
      return createPatentApplication(base.current.family, facts, creationKey.current);
    },
    onSuccess: async (application) => {
      await queryClient.cancelQueries({ queryKey: key(application.id), exact: true });
      queryClient.setQueryData(key(application.id), application);
      await queryClient.invalidateQueries({ queryKey: ["ip", "patent-applications"] });
      onSaved(application);
    },
  });

  const showTitleError = (touched.title || submitted) ? titleError : null;
  const showKindError = (touched.kind || submitted) ? kindError : null;
  const showJurisdictionError = (touched.jurisdiction || submitted) ? jurisdictionError : null;
  const showOfficeError = (touched.office || submitted) ? officeError : null;
  const showFilingDateError = (touched.filingDate || submitted) ? filingDateError : null;
  const showPublicationDateError = (touched.publicationDate || submitted) ? publicationDateError : null;
  const showSourceError = (touched.source || submitted) && !noSources ? sourceError : null;
  const showReasonError = (touched.reason || submitted) ? reasonError : null;

  const selectSource = (
    id: string,
    name: string,
    value: string,
    onChange: (value: string) => void,
    fieldError: string | null,
    onBlur?: () => void,
  ) => {
    const errorId = `${id}-error`;
    const describedBy = [
      noSources ? "patent-app-source-empty" : null,
      fieldError ? errorId : null,
    ].filter(Boolean).join(" ") || undefined;
    return <div className="min-w-0">
      <Label htmlFor={id}>{name}</Label>
      <select
        id={id}
        className={selectClass}
        required
        value={value}
        disabled={sourcesLoading || sourcesError || noSources}
        aria-invalid={fieldError ? true : undefined}
        aria-describedby={describedBy}
        onBlur={onBlur}
        onChange={(event) => {
          onChange(event.target.value);
          if (save.isError) save.reset();
        }}
      >
        <option value="">{sourcesLoading ? "Loading source documents..." : noSources ? "No source documents available" : "Select source version"}</option>
        {options.map((option) => <option key={option.pin.document_version_id} value={option.pin.document_version_id}>{option.label}</option>)}
      </select>
      {fieldError ? <p id={errorId} role="alert" className="mt-1 text-xs text-danger-500">{fieldError}</p> : null}
    </div>;
  };
  const updateIdentifier = (rowKey: string, changes: Partial<IdentifierInput>) =>
    setIdentifiers((rows) => rows.map((row) => row.key === rowKey ? { ...row, ...changes } : row));

  return <form
    className="min-w-0 space-y-4 border-y border-line py-5"
    aria-label={initial ? "Edit patent application" : "New patent application"}
    noValidate
    onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!formValid) return;
      save.mutate();
    }}
  >
    <h2 className="text-lg font-semibold">{initial ? "Application correction" : "New application"}</h2>
    <fieldset className="min-w-0 space-y-4" disabled={save.isPending}>
      <div>
        <Label htmlFor="patent-app-title">Application title</Label>
        <Input
          id="patent-app-title"
          required
          maxLength={255}
          value={title}
          aria-invalid={showTitleError ? true : undefined}
          aria-describedby={showTitleError ? "patent-app-title-error" : undefined}
          onBlur={() => setTouched((current) => ({ ...current, title: true }))}
          onChange={(event) => {
            setTitle(event.target.value);
            setTouched((current) => ({ ...current, title: true }));
            if (save.isError) save.reset();
          }}
        />
        {showTitleError ? <p id="patent-app-title-error" role="alert" className="mt-1 text-xs text-danger-500">{showTitleError}</p> : null}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <Label htmlFor="patent-app-kind">Application kind</Label>
          <select
            id="patent-app-kind"
            className={selectClass}
            value={kind}
            aria-invalid={showKindError ? true : undefined}
            aria-describedby={showKindError ? "patent-app-kind-error" : undefined}
            onBlur={() => setTouched((current) => ({ ...current, kind: true }))}
            onChange={(event) => {
              setKind(event.target.value as typeof kind);
              setTouched((current) => ({ ...current, kind: true }));
              if (save.isError) save.reset();
            }}
          >
            {patentApplicationKinds.map((value) => <option key={value} value={value}>{label(value)}</option>)}
          </select>
          {showKindError ? <p id="patent-app-kind-error" role="alert" className="mt-1 text-xs text-danger-500">{showKindError}</p> : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor="patent-app-jurisdiction">Jurisdiction code</Label>
          <Input
            id="patent-app-jurisdiction"
            required
            pattern="[A-Z]{2}"
            minLength={2}
            maxLength={2}
            placeholder="IN"
            value={jurisdiction}
            aria-invalid={showJurisdictionError ? true : undefined}
            aria-describedby={showJurisdictionError ? "patent-app-jurisdiction-error" : undefined}
            onBlur={() => setTouched((current) => ({ ...current, jurisdiction: true }))}
            onChange={(event) => {
              setJurisdiction(event.target.value.toUpperCase());
              setTouched((current) => ({ ...current, jurisdiction: true }));
              if (save.isError) save.reset();
            }}
          />
          {showJurisdictionError ? <p id="patent-app-jurisdiction-error" role="alert" className="mt-1 text-xs text-danger-500">{showJurisdictionError}</p> : null}
        </div>
        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor="patent-app-office">Office</Label>
          <Input
            id="patent-app-office"
            required
            maxLength={80}
            value={office}
            aria-invalid={showOfficeError ? true : undefined}
            aria-describedby={showOfficeError ? "patent-app-office-error" : undefined}
            onBlur={() => setTouched((current) => ({ ...current, office: true }))}
            onChange={(event) => {
              setOffice(event.target.value);
              setTouched((current) => ({ ...current, office: true }));
              if (save.isError) save.reset();
            }}
          />
          {showOfficeError ? <p id="patent-app-office-error" role="alert" className="mt-1 text-xs text-danger-500">{showOfficeError}</p> : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor="patent-app-filing">Recorded filing date</Label>
          <Input
            id="patent-app-filing"
            type="date"
            value={filingDate}
            aria-invalid={showFilingDateError ? true : undefined}
            aria-describedby={showFilingDateError ? "patent-app-filing-error" : undefined}
            onBlur={() => setTouched((current) => ({ ...current, filingDate: true }))}
            onChange={(event) => {
              setFilingDate(event.target.value);
              setTouched((current) => ({ ...current, filingDate: true }));
              if (save.isError) save.reset();
            }}
          />
          {showFilingDateError ? <p id="patent-app-filing-error" role="alert" className="mt-1 text-xs text-danger-500">{showFilingDateError}</p> : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor="patent-app-publication">Recorded publication date</Label>
          <Input
            id="patent-app-publication"
            type="date"
            min={filingDate || undefined}
            value={publicationDate}
            aria-invalid={showPublicationDateError ? true : undefined}
            aria-describedby={showPublicationDateError ? "patent-app-publication-error" : undefined}
            onBlur={() => setTouched((current) => ({ ...current, publicationDate: true }))}
            onChange={(event) => {
              setPublicationDate(event.target.value);
              setTouched((current) => ({ ...current, publicationDate: true }));
              if (save.isError) save.reset();
            }}
          />
          {showPublicationDateError ? <p id="patent-app-publication-error" role="alert" className="mt-1 text-xs text-danger-500">{showPublicationDateError}</p> : null}
        </div>
      </div>
      {selectSource(
        "patent-app-source",
        "Application source version",
        sourceId,
        (value) => {
          setSourceId(value);
          setTouched((current) => ({ ...current, source: true }));
        },
        showSourceError,
        () => setTouched((current) => ({ ...current, source: true })),
      )}
      {sourcesError && <QueryErrorState title="Could not load application sources" error={primarySources.error} onRetry={primarySources.refetch} />}
      {noSources && (
        <div className="space-y-2">
          <p id="patent-app-source-empty" className="text-xs text-mute">
            No source documents are uploaded to this patent family yet. Upload a document in the Documents tab first, then return here to select its source version.
          </p>
          <Button type="button" variant="secondary" onClick={onOpenDocuments}><FileText size={16} />Open Documents tab</Button>
        </div>
      )}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={pending}
        disabled={identifiers.some((row) => row.kind === "application")} onChange={(event) => setPending(event.target.checked)} />
        <span className="min-w-0">Application number pending allocation</span></label>
      <section className="min-w-0 space-y-3" aria-label="Identifier editor">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Identifiers</h3>
          <Button type="button" variant="secondary" disabled={identifiers.length >= 20} onClick={() => {
            setPending(false); setIdentifiers((rows) => [...rows, { key: crypto.randomUUID(), kind: "application", value: "", sourceId }]);
          }}><Plus size={16} />Add identifier</Button></div>
        {identifiers.map((row, index) => {
          const rowError = identifierErrors[index];
          const rowTouched = identifierTouched[row.key] ?? {};
          const showRowValueError = (rowTouched.value || submitted) ? rowError.valueError : null;
          const showRowSourceError = (rowTouched.source || submitted) && !noSources ? rowError.sourceError : null;
          return <div key={row.key} className="min-w-0 space-y-3 border-t border-line py-3">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-medium">Identifier {index + 1}</h4>
              <IconButton label={`Remove identifier ${index + 1}`} type="button" variant="ghost" onClick={() => setIdentifiers((rows) => rows.filter((item) => item.key !== row.key))}><Trash2 size={16} /></IconButton></div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="min-w-0"><Label htmlFor={`patent-id-kind-${index}`}>Identifier {index + 1} kind</Label>
                <select id={`patent-id-kind-${index}`} className={selectClass} value={row.kind} onChange={(event) => { if (event.target.value === "application") setPending(false); updateIdentifier(row.key, { kind: event.target.value as IdentifierInput["kind"] }); }}>
                  <option value="application">Application</option><option value="publication">Publication</option><option value="grant">Grant</option>
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor={`patent-id-value-${index}`}>Identifier {index + 1} value</Label>
                <Input
                  id={`patent-id-value-${index}`}
                  required
                  maxLength={120}
                  value={row.value}
                  aria-invalid={showRowValueError ? true : undefined}
                  aria-describedby={showRowValueError ? `patent-id-value-${index}-error` : undefined}
                  onBlur={() => setIdentifierTouched((current) => ({ ...current, [row.key]: { ...current[row.key], value: true } }))}
                  onChange={(event) => {
                    updateIdentifier(row.key, { value: event.target.value });
                    setIdentifierTouched((current) => ({ ...current, [row.key]: { ...current[row.key], value: true } }));
                    if (save.isError) save.reset();
                  }}
                />
                {showRowValueError ? <p id={`patent-id-value-${index}-error`} role="alert" className="mt-1 text-xs text-danger-500">{showRowValueError}</p> : null}
              </div>
            </div>
            {selectSource(
              `patent-id-source-${index}`,
              `Identifier ${index + 1} source version`,
              row.sourceId,
              (value) => {
                updateIdentifier(row.key, { sourceId: value });
                setIdentifierTouched((current) => ({ ...current, [row.key]: { ...current[row.key], source: true } }));
              },
              showRowSourceError,
              () => setIdentifierTouched((current) => ({ ...current, [row.key]: { ...current[row.key], source: true } })),
            )}
          </div>;
        })}
      </section>
      {initial && <div>
        <Label htmlFor="patent-app-reason">Correction reason</Label>
        <Textarea
          id="patent-app-reason"
          required
          minLength={8}
          maxLength={1000}
          value={reason}
          aria-invalid={showReasonError ? true : undefined}
          aria-describedby={showReasonError ? "patent-app-reason-error" : undefined}
          onBlur={() => setTouched((current) => ({ ...current, reason: true }))}
          onChange={(event) => {
            setReason(event.target.value);
            setTouched((current) => ({ ...current, reason: true }));
            if (save.isError) save.reset();
          }}
        />
        {showReasonError ? <p id="patent-app-reason-error" role="alert" className="mt-1 text-xs text-danger-500">{showReasonError}</p> : null}
      </div>}
    </fieldset>
    {save.isError && <p role="alert" className="break-words text-sm text-danger-500">{apiErrorMessage(save.error, "Application could not be saved.")}</p>}
    <div className="flex flex-wrap gap-2"><Button type="submit" disabled={save.isPending || sourcesLoading || sourcesError || !formValid}>{save.isPending ? "Saving..." : initial ? "Save application correction" : "Create application"}</Button>
      <Button type="button" variant="ghost" disabled={save.isPending} onClick={onCancel}>Cancel</Button></div>
  </form>;
}
