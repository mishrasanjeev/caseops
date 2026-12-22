"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Globe2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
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
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchCourtRegistry,
  importExternalCaseToWorkspace,
  type AddExternalCaseToWorkspaceResponse,
} from "@/lib/api/dec22-enhancements";
import {
  searchRelatedMattersAcrossIndia,
  type RelatedIndianCourtRecord,
  type RelatedMattersSearchParams,
  type RelatedMattersSearchResponse,
} from "@/lib/api/endpoints";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { externalHref, internalAppHref, safeExternalHttpsUrl } from "@/lib/safe-href";

/**
 * Cross-India Related Matters Search & Court-Wise Import Dialog (MOM-004 & ENH-001).
 *
 * Features:
 * - Cascading Indian court selectors (Hierarchy -> State -> Court -> Bench -> dynamic Case Type)
 *   where changing Hierarchy/State/Court resets dependent selections so stale case types never leak.
 * - Keyword + structured search across actor-visible Workspace Matters, tracked eCourts cases,
 *   and verified Indian court records.
 * - Honest connector posture + official court portal link (never bypasses CAPTCHA).
 * - Explicit "Add to Workspace" / "Open existing matter" / "Refresh from source" import with
 *   deduplication (never silently creates duplicate matters or alters internal notes).
 */
export function RelatedMattersSearchPanel({
  initialQuery = "",
}: {
  initialQuery?: string;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [forumHierarchy, setForumHierarchy] = useState("");
  const [selectedState, setSelectedState] = useState("");
  const [courtName, setCourtName] = useState("");
  const [benchName, setBenchName] = useState("");
  const [caseType, setCaseType] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [caseYear, setCaseYear] = useState("");
  const [cnrNumber, setCnrNumber] = useState("");
  const [partyName, setPartyName] = useState("");
  const [advocateName, setAdvocateName] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [result, setResult] = useState<RelatedMattersSearchResponse | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [importedByKey, setImportedByKey] = useState<
    Record<string, AddExternalCaseToWorkspaceResponse>
  >({});

  const registryQuery = useQuery({
    queryKey: ["matters", "court-registry"],
    queryFn: () => fetchCourtRegistry(),
    enabled: open,
    staleTime: 5 * 60_000,
  });

  const allCourts = useMemo(() => registryQuery.data?.courts ?? [], [registryQuery.data]);
  const hierarchies = useMemo(
    () =>
      registryQuery.data?.hierarchies ?? [
        { value: "supreme_court", label: "Supreme Court of India" },
        { value: "high_court", label: "High Courts" },
        { value: "district_court", label: "District & Taluka Courts" },
        { value: "tribunal", label: "Tribunals & Commissions" },
      ],
    [registryQuery.data],
  );

  const statesForHierarchy = useMemo(() => {
    const set = new Set<string>();
    for (const c of allCourts) {
      if (forumHierarchy && c.forum_hierarchy !== forumHierarchy) continue;
      if (c.state) set.add(c.state);
    }
    return Array.from(set).sort();
  }, [allCourts, forumHierarchy]);

  const courtsForSelection = useMemo(() => {
    return allCourts.filter((c) => {
      if (forumHierarchy && c.forum_hierarchy !== forumHierarchy) return false;
      if (selectedState && c.state !== selectedState && c.state !== "All India") return false;
      return true;
    });
  }, [allCourts, forumHierarchy, selectedState]);

  const selectedCourtEntry = useMemo(
    () => courtsForSelection.find((c) => c.court_name === courtName) ?? null,
    [courtsForSelection, courtName],
  );

  const benchesForCourt = selectedCourtEntry?.benches ?? [];
  const caseTypesForCourt = selectedCourtEntry?.case_types ?? [];

  const buildSearchParams = (overrideQ?: string): RelatedMattersSearchParams => {
    const parsedYear = Number.parseInt(caseYear.trim(), 10);
    return {
      q: (overrideQ ?? query).trim() || undefined,
      limit: 25,
      forum_hierarchy: forumHierarchy || undefined,
      state: selectedState || undefined,
      court_name: courtName || undefined,
      bench_name: benchName || undefined,
      case_type: caseType || undefined,
      case_number: caseNumber.trim() || undefined,
      case_year: Number.isInteger(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
        ? parsedYear
        : null,
      cnr_number: cnrNumber.trim() || undefined,
      party_name: partyName.trim() || undefined,
      advocate_name: advocateName.trim() || undefined,
      status_filter: statusFilter || undefined,
    };
  };

  const searchMutation = useMutation({
    mutationFn: (params: RelatedMattersSearchParams) => searchRelatedMattersAcrossIndia(params, 25),
    onSuccess: (data) => {
      setResult(data);
      setErrorText(null);
    },
    onError: (err) => {
      setErrorText(apiErrorMessage(err, "Could not search related matters."));
    },
  });

  const importMutation = useMutation({
    mutationFn: ({
      rec,
      refreshExisting,
    }: {
      recordKey: string;
      rec: RelatedIndianCourtRecord;
      refreshExisting: boolean;
    }) =>
      importExternalCaseToWorkspace({
        title: rec.title,
        court_name: rec.court_name,
        forum_level: rec.forum_level ?? null,
        bench_name: rec.bench_name ?? null,
        case_type: rec.case_type ?? null,
        case_number: rec.case_number ?? null,
        case_year: rec.case_year ?? null,
        filing_number: rec.filing_number ?? null,
        cnr_number: rec.cnr_number ?? null,
        petitioner: rec.petitioner ?? null,
        respondent: rec.respondent ?? null,
        judge_name: rec.judge_name ?? null,
        courtroom: rec.courtroom ?? null,
        status: rec.status ?? null,
        filing_date: rec.filing_date ?? null,
        next_hearing_on: rec.next_hearing_on ?? null,
        source_name: rec.source || "Indian Court Record",
        source_url: rec.source_url ?? null,
        refresh_existing: refreshExisting,
      }),
    onSuccess: async (resp, variables) => {
      setImportedByKey((prev) => ({ ...prev, [variables.recordKey]: resp }));
      await queryClient.invalidateQueries({ queryKey: ["matters"] });
      toast.success(resp.message);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not add this court record to your workspace."));
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen && initialQuery.trim().length >= 2 && !query.trim()) {
      const seed = initialQuery.trim();
      setQuery(seed);
      searchMutation.mutate(buildSearchParams(seed));
    }
  };

  const portalHref = externalHref(safeExternalHttpsUrl(result?.official_portal_url));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" data-testid="related-matters-search-open">
          <Globe2 className="h-4 w-4" aria-hidden /> Related matters across India
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90vh] max-w-4xl overflow-y-auto"
        data-testid="related-matters-search-dialog"
      >
        <DialogHeader>
          <DialogTitle>Search related matters across India</DialogTitle>
          <DialogDescription>
            Search by court hierarchy, court, dynamic case type, case number, CNR, party, or
            keyword across your workspace, tracked eCourts cases, and Indian court records. Review
            any record and add it explicitly without duplicates.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const params = buildSearchParams();
            const hasStructured = Boolean(
              params.cnr_number ||
                params.case_number ||
                params.party_name ||
                params.advocate_name ||
                params.court_name,
            );
            if ((!params.q || params.q.length < 2) && !hasStructured) {
              setErrorText("Enter at least 2 characters or choose court-wise search fields.");
              return;
            }
            setErrorText(null);
            searchMutation.mutate(params);
          }}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Label htmlFor="related-matters-keyword">Case name, party, CNR, or keyword</Label>
              <Input
                id="related-matters-keyword"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. Perkins Eastman, Northstar, DLHC010012342026"
                data-testid="related-matters-keyword"
              />
            </div>
            <Button
              type="submit"
              disabled={searchMutation.isPending}
              data-testid="related-matters-search-submit"
            >
              {searchMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Searching…
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" aria-hidden /> Search
                </>
              )}
            </Button>
          </div>

          {/* ENH-001: Cascading Indian court-wise structured filters */}
          <div
            className="grid gap-2.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3 sm:grid-cols-3"
            data-testid="related-matters-court-filters"
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="rm-hierarchy">Court hierarchy</Label>
              <select
                id="rm-hierarchy"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                value={forumHierarchy}
                onChange={(e) => {
                  setForumHierarchy(e.target.value);
                  setSelectedState("");
                  setCourtName("");
                  setBenchName("");
                  setCaseType("");
                }}
                data-testid="rm-hierarchy-select"
              >
                <option value="">All Indian courts &amp; tribunals</option>
                {hierarchies.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="rm-state">State / UT</Label>
              <select
                id="rm-state"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                value={selectedState}
                onChange={(e) => {
                  setSelectedState(e.target.value);
                  setCourtName("");
                  setBenchName("");
                  setCaseType("");
                }}
                data-testid="rm-state-select"
              >
                <option value="">All states</option>
                {statesForHierarchy.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="rm-court">Court / Tribunal</Label>
              <select
                id="rm-court"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                value={courtName}
                onChange={(e) => {
                  setCourtName(e.target.value);
                  setBenchName("");
                  // ENH-001: Always clear Case Type when court changes so stale types never carry over.
                  setCaseType("");
                }}
                data-testid="rm-court-select"
              >
                <option value="">All courts</option>
                {courtsForSelection.map((c) => (
                  <option key={c.court_id} value={c.court_name}>
                    {c.court_name}
                  </option>
                ))}
              </select>
            </div>

            {benchesForCourt.length > 0 ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="rm-bench">Bench / Seat</Label>
                <select
                  id="rm-bench"
                  className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                  value={benchName}
                  onChange={(e) => setBenchName(e.target.value)}
                  data-testid="rm-bench-select"
                >
                  <option value="">All benches</option>
                  {benchesForCourt.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <Label htmlFor="rm-case-type">Case type {courtName ? "(court-specific)" : ""}</Label>
              <select
                id="rm-case-type"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                value={caseType}
                disabled={caseTypesForCourt.length === 0}
                onChange={(e) => setCaseType(e.target.value)}
                data-testid="rm-case-type-select"
              >
                <option value="">
                  {caseTypesForCourt.length ? "Select case type" : "Choose a court first"}
                </option>
                {caseTypesForCourt.map((ct) => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="rm-case-no">Case number</Label>
                <Input
                  id="rm-case-no"
                  className="h-9 text-xs"
                  value={caseNumber}
                  onChange={(e) => setCaseNumber(e.target.value)}
                  placeholder="412"
                  data-testid="rm-case-number"
                />
              </div>
              <div>
                <Label htmlFor="rm-case-year">Year</Label>
                <Input
                  id="rm-case-year"
                  className="h-9 text-xs"
                  value={caseYear}
                  onChange={(e) => setCaseYear(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                  placeholder="2026"
                  data-testid="rm-case-year"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="rm-cnr">CNR number</Label>
              <Input
                id="rm-cnr"
                className="h-9 font-mono text-xs"
                value={cnrNumber}
                onChange={(e) => setCnrNumber(e.target.value)}
                placeholder="16-char CNR"
                data-testid="rm-cnr-input"
              />
            </div>

            <div>
              <Label htmlFor="rm-party">Party name</Label>
              <Input
                id="rm-party"
                className="h-9 text-xs"
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                placeholder="Petitioner or respondent"
                data-testid="rm-party-input"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="rm-advocate">Advocate</Label>
                <Input
                  id="rm-advocate"
                  className="h-9 text-xs"
                  value={advocateName}
                  onChange={(e) => setAdvocateName(e.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="rm-status">Status</Label>
                <select
                  id="rm-status"
                  className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">All</option>
                  <option value="active">Pending / Active</option>
                  <option value="disposed">Disposed</option>
                </select>
              </div>
            </div>
          </div>
        </form>

        {errorText ? (
          <p
            role="alert"
            className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
          >
            {errorText}
          </p>
        ) : null}

        {result ? (
          <div className="flex flex-col gap-5" data-testid="related-matters-results">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]">
              <div className="min-w-0 flex-1">
                {result.connector_name ? (
                  <span className="mr-1.5 font-semibold text-[var(--color-ink)]">
                    {result.connector_name}:
                  </span>
                ) : null}
                <span>{result.ecourts_portal_note}</span>
                {result.last_checked_at ? (
                  <span className="ml-2 text-[11px]">
                    (Checked {formatLegalDateTime(result.last_checked_at)})
                  </span>
                ) : null}
              </div>
              {portalHref ? (
                <a
                  href={portalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
                >
                  Official court portal <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              ) : null}
            </div>

            {/* 1. Workspace matters (direct & connected) */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Workspace matters ({result.workspace_matters.length})
              </h3>
              {result.workspace_matters.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No visible workspace matters match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.workspace_matters.map((item) => (
                    <li key={item.matter_id} className="p-3">
                      <Link
                        href={`/app/matters/${encodeURIComponent(item.matter_id)}`}
                        onClick={() => setOpen(false)}
                        className="flex items-start justify-between gap-3 hover:text-[var(--color-brand-700)]"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-medium text-[var(--color-ink)]">
                              {item.matter_code}
                            </span>
                            <Badge tone="neutral">{item.match_reason}</Badge>
                            {item.court_name ? (
                              <span className="text-xs text-[var(--color-mute)]">
                                {item.court_name}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-sm font-medium text-[var(--color-ink)]">
                            {item.title}
                          </div>
                          <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                            {[
                              item.client_name,
                              item.opposing_party ? `vs ${item.opposing_party}` : null,
                              item.cnr_number,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        <ArrowUpRight
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-mute)]"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 2. Tracked eCourts cases */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Tracked eCourts cases ({result.tracked_cases.length})
              </h3>
              {result.tracked_cases.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No tracked eCourts bookmarks match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.tracked_cases.map((tc) => (
                    <li
                      key={tc.tracked_case_id}
                      className="flex items-start justify-between gap-3 p-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--color-ink)]">
                          {tc.case_title}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                          {[tc.case_number, tc.cnr_number, tc.court_name, tc.current_status]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <Link
                        href={
                          tc.linked_matter_id
                            ? `/app/matters/${encodeURIComponent(tc.linked_matter_id)}`
                            : "/app/case-tracking"
                        }
                        onClick={() => setOpen(false)}
                        className="shrink-0 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                      >
                        {tc.linked_matter_id ? "Open matter" : "Case tracking"}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 3. Indian court records across India (with review & Add to Workspace) */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Indian court records across India ({result.indian_court_records.length})
              </h3>
              {result.indian_court_records.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No verified Indian court judgments or orders in the catalog match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.indian_court_records.map((rec, idx) => {
                    const recordKey = rec.authority_id ?? `rec-${idx}`;
                    const imported = importedByKey[recordKey];
                    const existingMatterId = imported?.matter_id ?? rec.existing_matter_id ?? null;
                    const existingMatterCode =
                      imported?.matter_code ?? rec.existing_matter_code ?? null;
                    const isExisting = Boolean(existingMatterId);
                    const targetHref =
                      internalAppHref(rec.href) ??
                      `/app/research?q=${encodeURIComponent(result.query)}`;
                    const recSourceUrl = externalHref(safeExternalHttpsUrl(rec.source_url));
                    const isImportingThis =
                      importMutation.isPending && importMutation.variables?.recordKey === recordKey;

                    return (
                      <li key={recordKey} className="space-y-2 p-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium text-[var(--color-ink)]">
                                {rec.title}
                              </span>
                              {isExisting ? (
                                <Badge tone="success">
                                  In workspace{existingMatterCode ? ` · ${existingMatterCode}` : ""}
                                </Badge>
                              ) : null}
                            </div>
                            <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                              {[
                                rec.court_name,
                                rec.bench_name,
                                rec.case_number ?? rec.citation,
                                rec.decision_date ? formatLegalDate(rec.decision_date) : null,
                                rec.status,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                            {rec.petitioner || rec.respondent ? (
                              <div className="mt-0.5 text-xs text-[var(--color-ink-2)]">
                                {[rec.petitioner, rec.respondent].filter(Boolean).join(" vs. ")}
                              </div>
                            ) : null}
                            {rec.summary ? (
                              <p className="mt-1 line-clamp-2 text-xs text-[var(--color-ink-2)]">
                                {rec.summary}
                              </p>
                            ) : null}
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[var(--color-mute)]">
                              <span>Source: {codeLabel(rec.source)}</span>
                              {recSourceUrl ? (
                                <a
                                  href={recSourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[var(--color-brand-700)] hover:underline"
                                >
                                  Official link <ExternalLink className="h-3 w-3" aria-hidden />
                                </a>
                              ) : null}
                              <Link
                                href={targetHref}
                                onClick={() => setOpen(false)}
                                className="font-medium text-[var(--color-brand-700)] hover:underline"
                              >
                                Open in Research
                              </Link>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {isExisting && existingMatterId ? (
                              <>
                                <Link
                                  href={`/app/matters/${encodeURIComponent(existingMatterId)}`}
                                  onClick={() => setOpen(false)}
                                  className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)]"
                                  data-testid={`related-record-open-existing-${idx}`}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Open existing
                                  matter
                                </Link>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={isImportingThis}
                                  onClick={() =>
                                    importMutation.mutate({
                                      recordKey,
                                      rec,
                                      refreshExisting: true,
                                    })
                                  }
                                  data-testid={`related-record-refresh-${idx}`}
                                >
                                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh from
                                  source
                                </Button>
                              </>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={isImportingThis}
                                onClick={() =>
                                  importMutation.mutate({
                                    recordKey,
                                    rec,
                                    refreshExisting: false,
                                  })
                                }
                                data-testid={`related-record-add-${idx}`}
                              >
                                {isImportingThis ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" aria-hidden />
                                )}
                                Add to Workspace
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
