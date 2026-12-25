"use client";

import { useMutation } from "@tanstack/react-query";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSearch,
  Filter,
  Loader2,
  PlusCircle,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import {
  type CompanyLitigationForumFilter,
  type CompanyLitigationRecord,
  type CompanyLitigationRoleFilter,
  type CompanyLitigationSearchRequest,
  type CompanyLitigationSearchResponse,
  type CompanyLitigationSourceKind,
  type CompanyLitigationStatusFilter,
  exportCompanyLitigationCsv,
  searchCompanyLitigation,
} from "@/lib/api/company-litigation-search";
import { apiErrorMessage } from "@/lib/api/config";
import { importExternalCaseToWorkspace } from "@/lib/api/dec22-enhancements";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, forumLevelLabel } from "@/lib/display-labels";

const ROLE_TABS: ReadonlyArray<{
  value: CompanyLitigationRoleFilter;
  label: string;
}> = [
  { value: "all", label: "All cases" },
  { value: "filed_against", label: "Filed against (Respondent)" },
  { value: "filed_by", label: "Filed by (Petitioner)" },
  { value: "both", label: "Both sides" },
  { value: "mentioned", label: "Mentioned" },
];

const SOURCE_LABELS: Record<CompanyLitigationSourceKind, string> = {
  live_ecourts: "Live eCourts",
  judgments_corpus: "Judgments Corpus",
  official_cause_list: "Official Cause-List",
  workspace_matter: "Workspace Matter",
  tracked_case: "Tracked Case",
};

const ROLE_BADGE_LABELS: Record<CompanyLitigationRecord["party_role"], string> = {
  filed_against: "Filed Against",
  filed_by: "Filed By",
  both: "Both Sides",
  mentioned: "Mentioned",
};

const LIVE_STATUS_LABELS: Record<
  CompanyLitigationSearchResponse["summary"]["live_ecourts_status"],
  string
> = {
  live: "Live eCourts",
  cached: "24h Shared Cache",
  disabled: "Live eCourts Disabled",
  unconfigured: "Live eCourts Unconfigured",
  blocked_by_policy: "Live eCourts Policy-Gated",
  unavailable: "Live eCourts Unavailable",
  skipped: "Free Sources Only",
};

type FilterFormState = {
  companyName: string;
  aliasesText: string;
  partyRole: CompanyLitigationRoleFilter;
  status: CompanyLitigationStatusFilter;
  forumLevel: CompanyLitigationForumFilter;
  state: string;
  courtName: string;
  caseType: string;
  yearFrom: string;
  yearTo: string;
  judgeName: string;
  advocateName: string;
  actSection: string;
  includeLiveEcourts: boolean;
  includeJudgmentsCorpus: boolean;
  includeOfficialCauseLists: boolean;
  includeWorkspace: boolean;
};

const INITIAL_FILTERS: FilterFormState = {
  companyName: "",
  aliasesText: "",
  partyRole: "all",
  status: "all",
  forumLevel: "all",
  state: "",
  courtName: "",
  caseType: "",
  yearFrom: "",
  yearTo: "",
  judgeName: "",
  advocateName: "",
  actSection: "",
  includeLiveEcourts: true,
  includeJudgmentsCorpus: true,
  includeOfficialCauseLists: true,
  includeWorkspace: true,
};

function parseYearInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(num) || num < 1947 || num > 2100) return null;
  return num;
}

function buildSearchRequest(
  filters: FilterFormState,
  page: number,
  pageSize = 25,
): CompanyLitigationSearchRequest {
  const aliases = filters.aliasesText
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .slice(0, 5);

  return {
    company_name: filters.companyName.trim(),
    aliases,
    party_role: filters.partyRole,
    status: filters.status,
    forum_level: filters.forumLevel,
    state: filters.state.trim() || null,
    court_name: filters.courtName.trim() || null,
    case_type: filters.caseType.trim() || null,
    year_from: parseYearInput(filters.yearFrom),
    year_to: parseYearInput(filters.yearTo),
    judge_name: filters.judgeName.trim() || null,
    advocate_name: filters.advocateName.trim() || null,
    act_section: filters.actSection.trim() || null,
    include_live_ecourts: filters.includeLiveEcourts,
    include_judgments_corpus: filters.includeJudgmentsCorpus,
    include_official_cause_lists: filters.includeOfficialCauseLists,
    include_workspace: filters.includeWorkspace,
    page,
    page_size: pageSize,
  };
}

function roleBadgeTone(
  role: CompanyLitigationRecord["party_role"],
): "brand" | "warning" | "neutral" {
  if (role === "filed_against") return "warning";
  if (role === "filed_by") return "brand";
  if (role === "both") return "warning";
  return "neutral";
}

function statusBadgeTone(
  bucket: CompanyLitigationRecord["status_bucket"],
): "warning" | "success" | "neutral" {
  if (bucket === "pending") return "warning";
  if (bucket === "disposed") return "success";
  return "neutral";
}

function CompanyLitigationSearchContent() {
  const searchParams = useSearchParams();
  const canCreateMatter = useCapability("matters:create");
  const [filters, setFilters] = useState<FilterFormState>(INITIAL_FILTERS);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<CompanyLitigationSearchResponse | null>(null);
  const [importedMatters, setImportedMatters] = useState<
    Record<string, { matterId: string; matterCode: string }>
  >({});
  const [importingRecordId, setImportingRecordId] = useState<string | null>(null);
  const [exportingCsv, setExportingCsv] = useState(false);

  const searchMutation = useMutation({
    mutationFn: (request: CompanyLitigationSearchRequest) =>
      searchCompanyLitigation(request),
    onSuccess: (data) => {
      setResult(data);
      setPage(data.page);
    },
  });

  const runSearch = useCallback(
    (nextFilters: FilterFormState, targetPage: number) => {
      const trimmedCompany = nextFilters.companyName.trim();
      if (trimmedCompany.length < 2) {
        setValidationError("Enter a company or litigant name (at least 2 characters).");
        return;
      }
      const yFrom = parseYearInput(nextFilters.yearFrom);
      const yTo = parseYearInput(nextFilters.yearTo);
      if (nextFilters.yearFrom.trim() && yFrom === null) {
        setValidationError("Enter a valid start year between 1947 and 2100.");
        return;
      }
      if (nextFilters.yearTo.trim() && yTo === null) {
        setValidationError("Enter a valid end year between 1947 and 2100.");
        return;
      }
      if (yFrom !== null && yTo !== null && yFrom > yTo) {
        setValidationError("Start year cannot be greater than end year.");
        return;
      }
      setValidationError(null);
      searchMutation.mutate(buildSearchRequest(nextFilters, targetPage));
    },
    [searchMutation],
  );

  // Pre-populate query from URL (?q=Reliance%20Industries) if provided.
  const initialQueryParam = searchParams?.get("q")?.trim() ?? "";
  useEffect(() => {
    if (!initialQueryParam) return;
    setFilters((prev) => {
      if (prev.companyName) return prev;
      return { ...prev, companyName: initialQueryParam };
    });
  }, [initialQueryParam]);

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runSearch(filters, 1);
  }

  function applyQuickFilter(patch: Partial<FilterFormState>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (next.companyName.trim().length >= 2) {
      runSearch(next, 1);
    }
  }

  function handleClearFilters() {
    const next: FilterFormState = {
      ...INITIAL_FILTERS,
      companyName: filters.companyName,
    };
    setFilters(next);
    setValidationError(null);
    if (next.companyName.trim().length >= 2) {
      runSearch(next, 1);
    }
  }

  async function handleExportCsv() {
    if (filters.companyName.trim().length < 2) {
      setValidationError("Run a company search before exporting CSV.");
      return;
    }
    setExportingCsv(true);
    try {
      await exportCompanyLitigationCsv(buildSearchRequest(filters, 1, 50));
      toast.success("Litigation due-diligence CSV downloaded.");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not export litigation CSV."));
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleImportRecord(record: CompanyLitigationRecord) {
    setImportingRecordId(record.record_id);
    try {
      const response = await importExternalCaseToWorkspace({
        title: record.case_title,
        court_name: record.court_name,
        forum_level: record.forum_level,
        case_type: record.case_type,
        case_number: record.case_number,
        case_year: record.case_year,
        cnr_number: record.cnr_number,
        petitioner: record.petitioners.join("; ") || null,
        respondent: record.respondents.join("; ") || null,
        judge_name: record.judge_name,
        status: record.status_bucket === "disposed" ? "disposed" : "active",
        filing_date: record.filing_date,
        next_hearing_on: record.next_hearing_on,
        source_name: record.source_label,
        source_url: record.source_url,
      });
      setImportedMatters((prev) => ({
        ...prev,
        [record.record_id]: {
          matterId: response.matter_id,
          matterCode: response.matter_code,
        },
      }));
      toast.success(response.message);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not add case to workspace."));
    } finally {
      setImportingRecordId(null);
    }
  }

  const activeFilterCount = [
    filters.partyRole !== "all",
    filters.status !== "all",
    filters.forumLevel !== "all",
    Boolean(filters.state.trim()),
    Boolean(filters.courtName.trim()),
    Boolean(filters.caseType.trim()),
    Boolean(filters.yearFrom.trim()),
    Boolean(filters.yearTo.trim()),
    Boolean(filters.judgeName.trim()),
    Boolean(filters.advocateName.trim()),
    Boolean(filters.actSection.trim()),
  ].filter(Boolean).length;

  return (
    <div className="flex flex-col gap-5" data-testid="company-litigation-search-page">
      <PageHeader
        eyebrow="Litigation Intelligence"
        title="Company & litigant case search"
        description="Find all cases filed against or by any company across live eCourts, 833K+ Indian judgments, direct official cause-lists, and your workspace."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/app/case-tracking">
              <Button variant="outline" size="sm">
                CNR tracking
              </Button>
            </Link>
            <Link href="/app/research">
              <Button variant="outline" size="sm">
                Judgment research
              </Button>
            </Link>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!result || result.results.length === 0 || exportingCsv}
              onClick={handleExportCsv}
              data-testid="litigation-export-csv"
            >
              {exportingCsv ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}
              Export CSV
            </Button>
          </div>
        }
      />

      {/* Primary Search & Structured Filters Card */}
      <Card>
        <CardContent className="pt-5">
          <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
            <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_auto]">
              <div className="flex flex-col gap-1">
                <Label htmlFor="litigation-company-name" className="text-xs font-medium">
                  Company or litigant name
                </Label>
                <Input
                  id="litigation-company-name"
                  value={filters.companyName}
                  onChange={(event) =>
                    setFilters((prev) => ({ ...prev, companyName: event.target.value }))
                  }
                  placeholder="e.g. Reliance Industries, Tata Motors, Infosys Limited"
                  maxLength={200}
                  data-testid="litigation-company-input"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="litigation-aliases" className="text-xs font-medium">
                  Subsidiaries / former names (comma-separated, optional)
                </Label>
                <Input
                  id="litigation-aliases"
                  value={filters.aliasesText}
                  onChange={(event) =>
                    setFilters((prev) => ({ ...prev, aliasesText: event.target.value }))
                  }
                  placeholder="e.g. RIL, Reliance Retail"
                  maxLength={300}
                  data-testid="litigation-aliases-input"
                />
              </div>
              <div className="flex items-end gap-2">
                <Button
                  type="submit"
                  disabled={searchMutation.isPending}
                  data-testid="litigation-search-submit"
                  className="w-full lg:w-auto"
                >
                  {searchMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Searching…
                    </>
                  ) : (
                    <>
                      <Search className="h-4 w-4" aria-hidden />
                      Search all courts
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowAdvancedFilters((open) => !open)}
                  aria-expanded={showAdvancedFilters}
                  data-testid="litigation-toggle-filters"
                >
                  <Filter className="h-4 w-4" aria-hidden />
                  {activeFilterCount > 0 ? `Filters (${activeFilterCount})` : "Filters"}
                </Button>
              </div>
            </div>

            {/* Role Quick Tabs + Core Inline Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line)] pt-3">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="tablist"
                aria-label="Litigant role filter"
              >
                {ROLE_TABS.map((tab) => {
                  const selected = filters.partyRole === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => applyQuickFilter({ partyRole: tab.value })}
                      data-testid={`litigation-role-tab-${tab.value}`}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                        selected
                          ? "bg-[var(--color-ink)] text-[var(--color-surface)]"
                          : "border border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-2)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-40">
                  <Select
                    value={filters.status}
                    onValueChange={(value) =>
                      applyQuickFilter({ status: value as CompanyLitigationStatusFilter })
                    }
                  >
                    <SelectTrigger
                      aria-label="Case status filter"
                      data-testid="litigation-filter-status"
                    >
                      <SelectValue placeholder="All statuses" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="pending">Pending / Active</SelectItem>
                      <SelectItem value="disposed">Disposed / Decided</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="w-48">
                  <Select
                    value={filters.forumLevel}
                    onValueChange={(value) =>
                      applyQuickFilter({ forumLevel: value as CompanyLitigationForumFilter })
                    }
                  >
                    <SelectTrigger
                      aria-label="Court forum filter"
                      data-testid="litigation-filter-forum"
                    >
                      <SelectValue placeholder="All forums" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All forums</SelectItem>
                      <SelectItem value="supreme_court">Supreme Court</SelectItem>
                      <SelectItem value="high_court">High Courts</SelectItem>
                      <SelectItem value="lower_court">District & Lower Courts</SelectItem>
                      <SelectItem value="tribunal">Tribunals & Regulators</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {activeFilterCount > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleClearFilters}
                    data-testid="litigation-clear-filters"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    Reset
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Collapsible Structured Filter Grid */}
            {showAdvancedFilters ? (
              <div
                className="grid gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-2)]/40 p-3 sm:grid-cols-2 lg:grid-cols-4"
                data-testid="litigation-advanced-filters"
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor="litigation-filter-state" className="text-xs">
                    State / Jurisdiction
                  </Label>
                  <Input
                    id="litigation-filter-state"
                    value={filters.state}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, state: event.target.value }))
                    }
                    placeholder="e.g. Maharashtra, Delhi, Karnataka"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="litigation-filter-court" className="text-xs">
                    Court / Tribunal name
                  </Label>
                  <Input
                    id="litigation-filter-court"
                    value={filters.courtName}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, courtName: event.target.value }))
                    }
                    placeholder="e.g. Bombay High Court, NCLT"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="litigation-filter-case-type" className="text-xs">
                    Case type
                  </Label>
                  <Input
                    id="litigation-filter-case-type"
                    value={filters.caseType}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, caseType: event.target.value }))
                    }
                    placeholder="e.g. WP, CS, CRL.A, CP(IB)"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="litigation-filter-year-from" className="text-xs">
                      Year from
                    </Label>
                    <Input
                      id="litigation-filter-year-from"
                      inputMode="numeric"
                      value={filters.yearFrom}
                      onChange={(event) =>
                        setFilters((prev) => ({ ...prev, yearFrom: event.target.value }))
                      }
                      placeholder="2020"
                      maxLength={4}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="litigation-filter-year-to" className="text-xs">
                      Year to
                    </Label>
                    <Input
                      id="litigation-filter-year-to"
                      inputMode="numeric"
                      value={filters.yearTo}
                      onChange={(event) =>
                        setFilters((prev) => ({ ...prev, yearTo: event.target.value }))
                      }
                      placeholder="2026"
                      maxLength={4}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="litigation-filter-judge" className="text-xs">
                    Judge / Bench
                  </Label>
                  <Input
                    id="litigation-filter-judge"
                    value={filters.judgeName}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, judgeName: event.target.value }))
                    }
                    placeholder="Judge surname or bench"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="litigation-filter-advocate" className="text-xs">
                    Advocate name
                  </Label>
                  <Input
                    id="litigation-filter-advocate"
                    value={filters.advocateName}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, advocateName: event.target.value }))
                    }
                    placeholder="Appearing counsel name"
                  />
                </div>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <Label htmlFor="litigation-filter-act" className="text-xs">
                    Act / Section
                  </Label>
                  <Input
                    id="litigation-filter-act"
                    value={filters.actSection}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, actSection: event.target.value }))
                    }
                    placeholder="e.g. Insolvency and Bankruptcy Code, Section 138 NI Act"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1 sm:col-span-2 lg:col-span-4">
                  <span className="text-xs font-medium text-[var(--color-mute)]">Sources:</span>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={filters.includeLiveEcourts}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          includeLiveEcourts: event.target.checked,
                        }))
                      }
                    />
                    Live eCourts (24h cached)
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={filters.includeJudgmentsCorpus}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          includeJudgmentsCorpus: event.target.checked,
                        }))
                      }
                    />
                    CaseOps Judgments Corpus
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={filters.includeOfficialCauseLists}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          includeOfficialCauseLists: event.target.checked,
                        }))
                      }
                    />
                    Official Cause-Lists
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={filters.includeWorkspace}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          includeWorkspace: event.target.checked,
                        }))
                      }
                    />
                    Workspace Matters & Tracked Cases
                  </label>
                </div>
              </div>
            ) : null}

            {validationError ? (
              <p
                role="alert"
                className="text-xs font-medium text-[var(--color-danger)]"
                data-testid="litigation-validation-error"
              >
                {validationError}
              </p>
            ) : null}
            {searchMutation.isError ? (
              <p
                role="alert"
                className="text-xs font-medium text-[var(--color-danger)]"
                data-testid="litigation-search-error"
              >
                {apiErrorMessage(
                  searchMutation.error,
                  "Company litigation search failed. Please retry.",
                )}
              </p>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* Results Area */}
      {!result && !searchMutation.isPending ? (
        <EmptyState
          icon={Building2}
          title="Search any company or corporate group"
          description="Enter a company name above to pull cases filed against it (Respondent/Defendant) and filed by it (Petitioner/Plaintiff) across live Indian courts, our 833K+ judgments corpus, official cause-lists, and your workspace."
        />
      ) : null}

      {result ? (
        <>
          {/* KPI Summary Strip */}
          <div
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
            data-testid="litigation-kpi-strip"
          >
            <Card>
              <CardContent className="p-3.5">
                <p className="text-xs text-[var(--color-mute)]">Matched records</p>
                <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                  {result.summary.total_filtered_records.toLocaleString()}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">
                  {result.summary.live_ecourts_total_hits > 0
                    ? `${result.summary.live_ecourts_total_hits.toLocaleString()} live court hits`
                    : LIVE_STATUS_LABELS[result.summary.live_ecourts_status]}
                </p>
              </CardContent>
            </Card>

            <button
              type="button"
              onClick={() => applyQuickFilter({ partyRole: "filed_against" })}
              className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3.5 text-left transition-colors hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              data-testid="litigation-kpi-filed-against"
            >
              <p className="flex items-center gap-1 text-xs text-[var(--color-danger)]">
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                Filed against
              </p>
              <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                {result.summary.filed_against_count.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">
                Respondent / Defendant
              </p>
            </button>

            <button
              type="button"
              onClick={() => applyQuickFilter({ partyRole: "filed_by" })}
              className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3.5 text-left transition-colors hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              data-testid="litigation-kpi-filed-by"
            >
              <p className="flex items-center gap-1 text-xs text-[var(--color-info)]">
                <Scale className="h-3.5 w-3.5" aria-hidden />
                Filed by
              </p>
              <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                {result.summary.filed_by_count.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">
                Petitioner / Plaintiff
              </p>
            </button>

            <button
              type="button"
              onClick={() => applyQuickFilter({ status: "pending" })}
              className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3.5 text-left transition-colors hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <p className="text-xs text-[var(--color-mute)]">Pending</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                {result.summary.pending_count.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">Active proceedings</p>
            </button>

            <button
              type="button"
              onClick={() => applyQuickFilter({ status: "disposed" })}
              className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3.5 text-left transition-colors hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <p className="text-xs text-[var(--color-mute)]">Disposed</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                {result.summary.disposed_count.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">Decided / Judgments</p>
            </button>

            <Card>
              <CardContent className="p-3.5">
                <p className="text-xs text-[var(--color-mute)]">In workspace</p>
                <p className="mt-1 text-2xl font-semibold text-[var(--color-ink)]">
                  {result.summary.workspace_tracked_count.toLocaleString()}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--color-mute)]">
                  Matters & bookmarks
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Live Source & Variant Provenance Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3.5 py-2 text-xs text-[var(--color-mute)]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={result.summary.live_ecourts_served_from_cache ? "success" : "brand"}>
                {LIVE_STATUS_LABELS[result.summary.live_ecourts_status]}
              </Badge>
              {result.summary.live_ecourts_message ? (
                <span>{result.summary.live_ecourts_message}</span>
              ) : null}
            </div>
            {result.searched_variants.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                <span>Matched variants:</span>
                {result.searched_variants.map((variant) => (
                  <Badge key={variant} tone="neutral">
                    {variant}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          {/* Main Split: Left Facet Rail + Right Results List */}
          <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
            <aside className="flex flex-col gap-3" aria-label="Litigation facets">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle as="h2" className="text-sm">
                    Forum breakdown
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  {result.facets.by_forum.length === 0 ? (
                    <p className="text-xs text-[var(--color-mute)]">No forum facets yet.</p>
                  ) : (
                    result.facets.by_forum.map((facet) => (
                      <button
                        key={facet.key}
                        type="button"
                        onClick={() =>
                          applyQuickFilter({
                            forumLevel:
                              filters.forumLevel === facet.key
                                ? "all"
                                : (facet.key as CompanyLitigationForumFilter),
                          })
                        }
                        className={`flex items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          filters.forumLevel === facet.key
                            ? "bg-[var(--color-ink)] text-[var(--color-surface)]"
                            : "hover:bg-[var(--color-surface-2)]"
                        }`}
                      >
                        <span className="truncate">{facet.label}</span>
                        <span className="font-mono text-[11px]">{facet.count}</span>
                      </button>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle as="h2" className="text-sm">
                    States
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                  {result.facets.by_state.length === 0 ? (
                    <p className="text-xs text-[var(--color-mute)]">No state breakdown available.</p>
                  ) : (
                    result.facets.by_state.map((facet) => (
                      <button
                        key={facet.key}
                        type="button"
                        onClick={() =>
                          applyQuickFilter({
                            state: filters.state === facet.key ? "" : facet.key,
                          })
                        }
                        className={`flex items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          filters.state === facet.key
                            ? "bg-[var(--color-ink)] text-[var(--color-surface)]"
                            : "hover:bg-[var(--color-surface-2)]"
                        }`}
                      >
                        <span className="truncate">{facet.label}</span>
                        <span className="font-mono text-[11px]">{facet.count}</span>
                      </button>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle as="h2" className="text-sm">
                    Courts & Tribunals
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                  {result.facets.by_court.length === 0 ? (
                    <p className="text-xs text-[var(--color-mute)]">No court facets available.</p>
                  ) : (
                    result.facets.by_court.map((facet) => (
                      <button
                        key={facet.key}
                        type="button"
                        onClick={() =>
                          applyQuickFilter({
                            courtName: filters.courtName === facet.key ? "" : facet.key,
                          })
                        }
                        className={`flex items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                          filters.courtName === facet.key
                            ? "bg-[var(--color-ink)] text-[var(--color-surface)]"
                            : "hover:bg-[var(--color-surface-2)]"
                        }`}
                      >
                        <span className="truncate" title={facet.label}>
                          {facet.label}
                        </span>
                        <span className="shrink-0 font-mono text-[11px]">{facet.count}</span>
                      </button>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle as="h2" className="text-sm">
                    Filing / Decision Year
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-1.5">
                  {result.facets.by_year.length === 0 ? (
                    <p className="text-xs text-[var(--color-mute)]">No year data available.</p>
                  ) : (
                    result.facets.by_year.map((facet) => {
                      const active =
                        filters.yearFrom === facet.key && filters.yearTo === facet.key;
                      return (
                        <button
                          key={facet.key}
                          type="button"
                          onClick={() =>
                            applyQuickFilter(
                              active
                                ? { yearFrom: "", yearTo: "" }
                                : { yearFrom: facet.key, yearTo: facet.key },
                            )
                          }
                          className={`rounded border px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                            active
                              ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-surface)]"
                              : "border-[var(--color-line)] hover:bg-[var(--color-surface-2)]"
                          }`}
                        >
                          {facet.label} ({facet.count})
                        </button>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </aside>

            <section className="flex flex-col gap-3" aria-label="Litigation search results">
              {result.results.length === 0 ? (
                <EmptyState
                  icon={FileSearch}
                  title="No cases matched these filters"
                  description="Try switching the role tab back to All cases, widening the year range, or clearing state/court filters."
                />
              ) : (
                <div className="flex flex-col gap-3" data-testid="litigation-results-list">
                  {result.results.map((record) => {
                    const imported = importedMatters[record.record_id];
                    const linkedMatterId = imported?.matterId ?? record.workspace_matter_id;
                    const linkedMatterCode =
                      imported?.matterCode ?? record.workspace_matter_code;
                    return (
                      <Card
                        key={record.record_id}
                        data-testid={`litigation-record-${record.record_id}`}
                      >
                        <CardHeader className="pb-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={roleBadgeTone(record.party_role)}>
                                  {ROLE_BADGE_LABELS[record.party_role]}
                                </Badge>
                                <Badge tone={statusBadgeTone(record.status_bucket)}>
                                  {record.current_status
                                    ? codeLabel(record.current_status)
                                    : codeLabel(record.status_bucket)}
                                </Badge>
                                <Badge tone="neutral">
                                  {forumLevelLabel(record.forum_level)}
                                </Badge>
                                {record.sources.map((src) => (
                                  <Badge key={src} tone="neutral">
                                    {SOURCE_LABELS[src]}
                                  </Badge>
                                ))}
                              </div>
                              <CardTitle as="h3" className="text-base leading-snug">
                                {record.case_title}
                              </CardTitle>
                              <CardDescription className="text-xs">
                                {record.court_name}
                                {record.state ? ` · ${record.state}` : ""}
                                {record.case_number ? ` · ${record.case_number}` : ""}
                                {record.cnr_number ? ` · CNR: ${record.cnr_number}` : ""}
                              </CardDescription>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {linkedMatterId ? (
                                <Link href={`/app/matters/${linkedMatterId}`}>
                                  <Button variant="outline" size="sm">
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                                    {linkedMatterCode
                                      ? `Open ${linkedMatterCode}`
                                      : "Open matter"}
                                  </Button>
                                </Link>
                              ) : canCreateMatter ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={importingRecordId === record.record_id}
                                  onClick={() => handleImportRecord(record)}
                                  data-testid={`litigation-import-${record.record_id}`}
                                >
                                  {importingRecordId === record.record_id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                  ) : (
                                    <PlusCircle className="h-3.5 w-3.5" aria-hidden />
                                  )}
                                  Add to workspace
                                </Button>
                              ) : null}

                              {record.authority_document_id ? (
                                <Link
                                  href={`/app/research?doc=${encodeURIComponent(record.authority_document_id)}`}
                                >
                                  <Button variant="outline" size="sm">
                                    Read judgment
                                  </Button>
                                </Link>
                              ) : null}

                              {record.source_url &&
                              record.source_url.startsWith("https://") ? (
                                <a
                                  href={record.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <Button variant="ghost" size="sm">
                                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                                    Official source
                                  </Button>
                                </a>
                              ) : null}
                            </div>
                          </div>
                        </CardHeader>

                        <CardContent className="grid gap-2 text-xs text-[var(--color-ink-2)] sm:grid-cols-2 lg:grid-cols-3">
                          {record.petitioners.length > 0 ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Petitioner / Plaintiff:{" "}
                              </span>
                              <span>{record.petitioners.join("; ")}</span>
                            </div>
                          ) : null}
                          {record.respondents.length > 0 ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Respondent / Defendant:{" "}
                              </span>
                              <span>{record.respondents.join("; ")}</span>
                            </div>
                          ) : null}
                          {record.next_hearing_on ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Next hearing:{" "}
                              </span>
                              <span>{formatLegalDate(record.next_hearing_on)}</span>
                            </div>
                          ) : null}
                          {record.filing_date ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Filed on:{" "}
                              </span>
                              <span>{formatLegalDate(record.filing_date)}</span>
                            </div>
                          ) : null}
                          {record.decision_date ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Decided on:{" "}
                              </span>
                              <span>{formatLegalDate(record.decision_date)}</span>
                            </div>
                          ) : null}
                          {record.judge_name ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Judge / Bench:{" "}
                              </span>
                              <span>{record.judge_name}</span>
                            </div>
                          ) : null}
                          {record.current_stage ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Stage:{" "}
                              </span>
                              <span>{record.current_stage}</span>
                            </div>
                          ) : null}
                          {record.advocates.length > 0 ? (
                            <div>
                              <span className="font-medium text-[var(--color-mute)]">
                                Advocates:{" "}
                              </span>
                              <span>{record.advocates.join(", ")}</span>
                            </div>
                          ) : null}
                          {record.acts.length > 0 ? (
                            <div className="sm:col-span-2 lg:col-span-3">
                              <span className="font-medium text-[var(--color-mute)]">
                                Acts / Sections:{" "}
                              </span>
                              <span>{record.acts.join(", ")}</span>
                            </div>
                          ) : null}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}

              {/* Server Pagination Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3.5 py-2.5 text-xs">
                <span className="text-[var(--color-mute)]">
                  Page {result.page} of {result.total_pages} · Showing{" "}
                  {result.results.length} records
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1 || searchMutation.isPending}
                    onClick={() => runSearch(filters, Math.max(1, page - 1))}
                    data-testid="litigation-page-prev"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden />
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!result.has_next_page || searchMutation.isPending}
                    onClick={() => runSearch(filters, page + 1)}
                    data-testid="litigation-page-next"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default function CompanyLitigationSearchPage() {
  return (
    <Suspense fallback={null}>
      <CompanyLitigationSearchContent />
    </Suspense>
  );
}
