import React, { useEffect, useRef, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  ActionChip,
  ChamberIcon,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  ScreenKeyboardScroll,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles } from "../../components/theme";
import type { MatterRef } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import {
  saveAndOpenExportFile,
  type CompanyLitigationForumFilter,
  type CompanyLitigationLiveStatus,
  type CompanyLitigationRecord,
  type CompanyLitigationRoleFilter,
  type CompanyLitigationSearchRequest,
  type CompanyLitigationSearchResponse,
  type CompanyLitigationSourceKind,
  type CompanyLitigationStatusFilter,
  type MattersBulkLitigantRepository,
} from "../../domain/matters-bulk-litigant";
import { mutationFailureMessage } from "../../domain/repository";

const ROLE_OPTIONS: Array<{ value: CompanyLitigationRoleFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "filed_against", label: "Filed Against" },
  { value: "filed_by", label: "Filed By" },
  { value: "both", label: "Both" },
  { value: "mentioned", label: "Mentioned" },
];

const STATUS_OPTIONS: Array<{ value: CompanyLitigationStatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "disposed", label: "Disposed" },
];

const FORUM_OPTIONS: Array<{ value: CompanyLitigationForumFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "supreme_court", label: "Supreme Court" },
  { value: "high_court", label: "High Court" },
  { value: "lower_court", label: "Lower Court" },
  { value: "tribunal", label: "Tribunal" },
];

const ROLE_LABELS: Record<CompanyLitigationRecord["party_role"], string> = {
  filed_against: "Filed Against",
  filed_by: "Filed By",
  both: "Both Sides",
  mentioned: "Mentioned",
};

const FORUM_LABELS: Record<CompanyLitigationRecord["forum_level"], string> = {
  supreme_court: "Supreme Court",
  high_court: "High Court",
  lower_court: "Lower Court",
  tribunal: "Tribunal",
};

const SOURCE_LABELS: Record<CompanyLitigationSourceKind, string> = {
  live_ecourts: "Live eCourts",
  judgments_corpus: "Judgments Corpus",
  official_cause_list: "Official Cause List",
  workspace_matter: "Workspace Matter",
  tracked_case: "Tracked Case",
};

const STATUS_BUCKET_LABELS: Record<CompanyLitigationRecord["status_bucket"], string> = {
  pending: "Pending",
  disposed: "Disposed",
  unknown: "Status Unspecified",
};

const LIVE_STATUS_LABELS: Record<CompanyLitigationLiveStatus, string> = {
  live: "Live eCourts",
  cached: "24h Shared Cache",
  disabled: "Live eCourts Disabled",
  unconfigured: "Live eCourts Unconfigured",
  blocked_by_policy: "Live eCourts Policy-Gated",
  unavailable: "Live eCourts Unavailable",
  skipped: "Free Sources Only",
};

type LitigantFilters = {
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
  advocateName: string;
  judgeName: string;
  actSection: string;
  includeLiveEcourts: boolean;
  includeJudgmentsCorpus: boolean;
  includeOfficialCauseLists: boolean;
  includeWorkspace: boolean;
};

const INITIAL_FILTERS: LitigantFilters = {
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
  advocateName: "",
  judgeName: "",
  actSection: "",
  includeLiveEcourts: true,
  includeJudgmentsCorpus: true,
  includeOfficialCauseLists: true,
  includeWorkspace: true,
};

function parseYear(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d{4}$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  if (n < 1947 || n > 2100) return null;
  return n;
}

function buildRequest(
  filters: LitigantFilters,
  page: number,
  pageSize = 25,
): CompanyLitigationSearchRequest {
  const aliases = filters.aliasesText
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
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
    year_from: parseYear(filters.yearFrom),
    year_to: parseYear(filters.yearTo),
    advocate_name: filters.advocateName.trim() || null,
    judge_name: filters.judgeName.trim() || null,
    act_section: filters.actSection.trim() || null,
    include_live_ecourts: filters.includeLiveEcourts,
    include_judgments_corpus: filters.includeJudgmentsCorpus,
    include_official_cause_lists: filters.includeOfficialCauseLists,
    include_workspace: filters.includeWorkspace,
    page,
    page_size: pageSize,
  };
}

export function LitigantLookupScreen({
  repo,
  dec22,
  capabilities,
  initialQuery,
  onOpenMatter,
  onOpenAuthority,
}: {
  repo: MattersBulkLitigantRepository;
  dec22: Dec22ParityRepository;
  capabilities?: readonly string[];
  initialQuery?: string;
  onOpenMatter?: (matter: MatterRef) => void;
  onOpenAuthority?: (authorityId: string) => void;
}) {
  const toast = useToast();
  const canCreateMatter =
    !capabilities ||
    capabilities.length === 0 ||
    capabilities.includes("matters:create") ||
    capabilities.includes("matters:write");

  const [filters, setFilters] = useState<LitigantFilters>(() => ({
    ...INITIAL_FILTERS,
    companyName: initialQuery?.trim() ?? "",
  }));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [searching, setSearching] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompanyLitigationSearchResponse | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importedMap, setImportedMap] = useState<
    Record<string, { matterId: string; matterCode: string }>
  >({});

  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, []);

  const executeSearch = async (nextFilters: LitigantFilters, page = 1) => {
    const trimmedName = nextFilters.companyName.trim();
    if (trimmedName.length < 2) {
      setError("Enter a company or litigant name (at least 2 characters).");
      return;
    }
    const yFrom = parseYear(nextFilters.yearFrom);
    const yTo = parseYear(nextFilters.yearTo);
    if (nextFilters.yearFrom.trim() && yFrom === null) {
      setError("Enter a valid start year between 1947 and 2100.");
      return;
    }
    if (nextFilters.yearTo.trim() && yTo === null) {
      setError("Enter a valid end year between 1947 and 2100.");
      return;
    }
    if (yFrom !== null && yTo !== null && yFrom > yTo) {
      setError("Start year cannot be greater than end year.");
      return;
    }
    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    setSearching(true);
    setError(null);
    try {
      const response = await repo.searchCompanyLitigation(
        buildRequest(nextFilters, page),
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      setResult(response);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setError(mutationFailureMessage(err, "Could not complete litigant search."));
    } finally {
      if (searchAbortRef.current === ctrl) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  };

  const applyQuickFilter = (patch: Partial<LitigantFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (next.companyName.trim().length >= 2) {
      void executeSearch(next, 1);
    }
  };

  const handleResetFilters = () => {
    const next: LitigantFilters = {
      ...INITIAL_FILTERS,
      companyName: filters.companyName,
    };
    setFilters(next);
    setError(null);
    if (next.companyName.trim().length >= 2) {
      void executeSearch(next, 1);
    }
  };

  const handleExportCsv = async () => {
    if (!result || exportingCsv) return;
    setExportingCsv(true);
    setError(null);
    try {
      const file = await repo.exportCompanyLitigationCsv(
        buildRequest(filters, 1, 50),
        result.results,
      );
      await saveAndOpenExportFile(file);
      toast.show("Litigant lookup CSV ready.", "success");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not export litigant CSV.");
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setExportingCsv(false);
    }
  };

  const handleImportToWorkspace = async (record: CompanyLitigationRecord) => {
    if (importingId) return;
    setImportingId(record.record_id);
    setError(null);
    try {
      const imported = await dec22.importExternalCase({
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
      setImportedMap((prev) => ({
        ...prev,
        [record.record_id]: {
          matterId: imported.matter_id,
          matterCode: imported.matter_code,
        },
      }));
      toast.show(imported.message || "Case added to workspace.", "success");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not add case to workspace.");
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setImportingId(null);
    }
  };

  const activeFilterCount = [
    filters.partyRole !== "all",
    filters.status !== "all",
    filters.forumLevel !== "all",
    Boolean(filters.state.trim()),
    Boolean(filters.courtName.trim()),
    Boolean(filters.caseType.trim()),
    Boolean(filters.yearFrom.trim()),
    Boolean(filters.yearTo.trim()),
    Boolean(filters.advocateName.trim()),
    Boolean(filters.judgeName.trim()),
    Boolean(filters.actSection.trim()),
  ].filter(Boolean).length;

  return (
    <ScreenKeyboardScroll>
      <RegisterHeader
        testID="screen-litigant-lookup"
        eyebrow="Litigation Intelligence"
        title="Litigant lookup"
        subtitle="Find cases filed against or by any company across Live eCourts, Judgments Corpus, Official Cause Lists, and your workspace."
        action={
          result && result.results.length > 0 ? (
            <ActionChip
              testID="litigant-export-csv"
              label={exportingCsv ? "Exporting..." : "Export CSV"}
              icon="download-outline"
              variant="outline"
              disabled={exportingCsv}
              onPress={() => void handleExportCsv()}
            />
          ) : undefined
        }
      />

      <SurfaceCard testID="litigant-search-card">
        <FocusedInput
          testID="litigant-company-input"
          label="Company or litigant name *"
          value={filters.companyName}
          onChangeText={(val) => setFilters((prev) => ({ ...prev, companyName: val }))}
          placeholder="e.g., Reliance Industries, Tata Motors, Infosys"
          maxLength={200}
        />

        <FocusedInput
          testID="litigant-aliases-input"
          label="Aliases / subsidiaries (comma-separated, up to 5)"
          value={filters.aliasesText}
          onChangeText={(val) => setFilters((prev) => ({ ...prev, aliasesText: val }))}
          placeholder="e.g., RIL, Reliance Retail"
          maxLength={300}
        />

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <ActionChip
            testID="litigant-search-submit"
            label={searching ? "Searching..." : "Search all courts"}
            icon="search-outline"
            variant="primary"
            disabled={searching}
            onPress={() => void executeSearch(filters, 1)}
          />
          <ActionChip
            testID="litigant-toggle-filters"
            label={
              activeFilterCount > 0
                ? `Advanced Filters (${activeFilterCount})`
                : "Advanced Filters"
            }
            icon="options-outline"
            variant={showAdvanced || activeFilterCount > 0 ? "secondary" : "outline"}
            onPress={() => setShowAdvanced((open) => !open)}
          />
          {activeFilterCount > 0 ? (
            <ActionChip
              testID="litigant-reset-filters"
              label="Reset"
              icon="refresh-outline"
              variant="outline"
              onPress={handleResetFilters}
            />
          ) : null}
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Party role</Text>
          <FilterChipRow
            value={filters.partyRole}
            onChange={(val) => applyQuickFilter({ partyRole: val })}
            options={ROLE_OPTIONS}
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Case status</Text>
          <FilterChipRow
            value={filters.status}
            onChange={(val) => applyQuickFilter({ status: val })}
            options={STATUS_OPTIONS}
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Forum level</Text>
          <FilterChipRow
            value={filters.forumLevel}
            onChange={(val) => applyQuickFilter({ forumLevel: val })}
            options={FORUM_OPTIONS}
          />
        </View>

        {showAdvanced ? (
          <View
            testID="litigant-advanced-filters"
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.lineSubtle,
              paddingTop: 10,
              gap: 10,
            }}
          >
            <FocusedInput
              testID="litigant-filter-state"
              label="State / Jurisdiction"
              value={filters.state}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, state: val }))}
              placeholder="e.g., Maharashtra, Delhi, Karnataka"
            />
            <FocusedInput
              testID="litigant-filter-court"
              label="Court / Tribunal name"
              value={filters.courtName}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, courtName: val }))}
              placeholder="e.g., Bombay High Court, NCLT"
            />
            <FocusedInput
              testID="litigant-filter-case-type"
              label="Case type"
              value={filters.caseType}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, caseType: val }))}
              placeholder="e.g., WP, CS, CP(IB)"
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <FocusedInput
                  testID="litigant-filter-year-from"
                  label="Year from"
                  value={filters.yearFrom}
                  onChangeText={(val) => setFilters((prev) => ({ ...prev, yearFrom: val }))}
                  placeholder="2020"
                  maxLength={4}
                />
              </View>
              <View style={{ flex: 1 }}>
                <FocusedInput
                  testID="litigant-filter-year-to"
                  label="Year to"
                  value={filters.yearTo}
                  onChangeText={(val) => setFilters((prev) => ({ ...prev, yearTo: val }))}
                  placeholder="2026"
                  maxLength={4}
                />
              </View>
            </View>
            <FocusedInput
              testID="litigant-filter-advocate"
              label="Advocate name"
              value={filters.advocateName}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, advocateName: val }))}
              placeholder="e.g., Senior Counsel name"
            />
            <FocusedInput
              testID="litigant-filter-judge"
              label="Judge name"
              value={filters.judgeName}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, judgeName: val }))}
              placeholder="e.g., Justice name"
            />
            <FocusedInput
              testID="litigant-filter-act"
              label="Act / Section"
              value={filters.actSection}
              onChangeText={(val) => setFilters((prev) => ({ ...prev, actSection: val }))}
              placeholder="e.g., Section 138 NI Act, IBC"
            />

            <SectionRule title="Data sources" icon="layers-outline" />
            {(
              [
                {
                  key: "includeLiveEcourts" as const,
                  testID: "litigant-toggle-ecourts",
                  label: "Live eCourts",
                },
                {
                  key: "includeJudgmentsCorpus" as const,
                  testID: "litigant-toggle-corpus",
                  label: "Judgments Corpus",
                },
                {
                  key: "includeOfficialCauseLists" as const,
                  testID: "litigant-toggle-causelists",
                  label: "Official Cause Lists",
                },
                {
                  key: "includeWorkspace" as const,
                  testID: "litigant-toggle-workspace",
                  label: "Workspace",
                },
              ] as const
            ).map((src) => (
              <View
                key={src.key}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingVertical: 2,
                }}
              >
                <Text style={styles.body}>{src.label}</Text>
                <Switch
                  testID={src.testID}
                  accessibilityLabel={src.label}
                  accessibilityState={{ checked: filters[src.key] }}
                  value={filters[src.key]}
                  onValueChange={(nextVal) =>
                    setFilters((prev) => ({ ...prev, [src.key]: nextVal }))
                  }
                  trackColor={{ false: colors.rule, true: colors.brand }}
                  thumbColor={colors.surface}
                />
              </View>
            ))}
          </View>
        ) : null}
      </SurfaceCard>

      {error ? <InlineBanner tone="danger" message={error} /> : null}

      {searching ? (
        <SkeletonRows count={4} />
      ) : result ? (
        <View style={{ gap: 12 }} testID="litigant-results-container">
          {/* Clickable KPI Summary Chips */}
          <View
            testID="litigant-kpi-strip"
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
          >
            <ActionChip
              testID="litigant-kpi-matched"
              label={`Matched: ${result.summary.total_filtered_records}`}
              variant={filters.partyRole === "all" && filters.status === "all" ? "selected" : "outline"}
              onPress={() => applyQuickFilter({ partyRole: "all", status: "all" })}
            />
            <ActionChip
              testID="litigant-kpi-filed-against"
              label={`Filed Against: ${result.summary.filed_against_count}`}
              variant={filters.partyRole === "filed_against" ? "selected" : "outline"}
              onPress={() => applyQuickFilter({ partyRole: "filed_against" })}
            />
            <ActionChip
              testID="litigant-kpi-filed-by"
              label={`Filed By: ${result.summary.filed_by_count}`}
              variant={filters.partyRole === "filed_by" ? "selected" : "outline"}
              onPress={() => applyQuickFilter({ partyRole: "filed_by" })}
            />
            <ActionChip
              testID="litigant-kpi-pending"
              label={`Pending: ${result.summary.pending_count}`}
              variant={filters.status === "pending" ? "selected" : "outline"}
              onPress={() => applyQuickFilter({ status: "pending" })}
            />
            <ActionChip
              testID="litigant-kpi-disposed"
              label={`Disposed: ${result.summary.disposed_count}`}
              variant={filters.status === "disposed" ? "selected" : "outline"}
              onPress={() => applyQuickFilter({ status: "disposed" })}
            />
            <ActionChip
              testID="litigant-kpi-workspace"
              label={`In Workspace: ${result.summary.workspace_tracked_count}`}
              variant="outline"
              onPress={() =>
                applyQuickFilter({
                  includeWorkspace: true,
                  includeLiveEcourts: false,
                  includeJudgmentsCorpus: false,
                  includeOfficialCauseLists: false,
                })
              }
            />
          </View>

          {/* Expanded Variants & Source Coverage Provenance Banner */}
          <SurfaceCard testID="litigant-provenance-banner" accentColor={colors.info}>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <Text style={styles.sectionLabel}>Source coverage & variants</Text>
              <StatusMarker
                status={
                  result.summary.live_ecourts_status === "live" ||
                  result.summary.live_ecourts_status === "cached"
                    ? "verified"
                    : "info"
                }
                label={LIVE_STATUS_LABELS[result.summary.live_ecourts_status]}
              />
            </View>
            {result.summary.live_ecourts_message ? (
              <Text style={styles.muted}>{result.summary.live_ecourts_message}</Text>
            ) : null}
            {result.searched_variants.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {result.searched_variants.map((variant) => (
                  <View
                    key={variant}
                    style={{
                      backgroundColor: colors.tonal,
                      borderRadius: radii.pill,
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.brand,
                        fontFamily: fonts.sansMedium,
                        fontSize: 12,
                      }}
                    >
                      {variant}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </SurfaceCard>

          {/* Clickable Facet Chips (Forum, State, Court, Year) */}
          {result.facets.by_forum.length > 0 ||
          result.facets.by_state.length > 0 ||
          result.facets.by_court.length > 0 ||
          result.facets.by_year.length > 0 ? (
            <View style={{ gap: 6 }} testID="litigant-facets">
              <Text style={styles.sectionLabel}>Quick facets</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {result.facets.by_forum.slice(0, 4).map((f) => (
                  <ActionChip
                    key={`forum-${f.key}`}
                    testID={`litigant-facet-forum-${f.key}`}
                    label={`${f.label} (${f.count})`}
                    variant={filters.forumLevel === f.key ? "selected" : "outline"}
                    onPress={() =>
                      applyQuickFilter({
                        forumLevel:
                          filters.forumLevel === f.key
                            ? "all"
                            : (f.key as CompanyLitigationForumFilter),
                      })
                    }
                  />
                ))}
                {result.facets.by_state.slice(0, 4).map((f) => (
                  <ActionChip
                    key={`state-${f.key}`}
                    testID={`litigant-facet-state-${f.key}`}
                    label={`${f.label} (${f.count})`}
                    variant={filters.state === f.key ? "selected" : "outline"}
                    onPress={() =>
                      applyQuickFilter({ state: filters.state === f.key ? "" : f.key })
                    }
                  />
                ))}
                {result.facets.by_court.slice(0, 4).map((f) => (
                  <ActionChip
                    key={`court-${f.key}`}
                    testID={`litigant-facet-court-${f.key}`}
                    label={`${f.label} (${f.count})`}
                    variant={filters.courtName === f.key ? "selected" : "outline"}
                    onPress={() =>
                      applyQuickFilter({ courtName: filters.courtName === f.key ? "" : f.key })
                    }
                  />
                ))}
                {result.facets.by_year.slice(0, 4).map((f) => (
                  <ActionChip
                    key={`year-${f.key}`}
                    testID={`litigant-facet-year-${f.key}`}
                    label={`${f.label} (${f.count})`}
                    variant={
                      filters.yearFrom === f.key && filters.yearTo === f.key
                        ? "selected"
                        : "outline"
                    }
                    onPress={() =>
                      applyQuickFilter(
                        filters.yearFrom === f.key && filters.yearTo === f.key
                          ? { yearFrom: "", yearTo: "" }
                          : { yearFrom: f.key, yearTo: f.key },
                      )
                    }
                  />
                ))}
              </View>
            </View>
          ) : null}

          <SectionRule
            title={`Matched proceedings for ${result.company_name}`}
            count={result.summary.total_filtered_records}
            icon="briefcase-outline"
          />

          {result.results.length === 0 ? (
            <Empty
              icon="search-outline"
              title="No matching cases"
              message="No proceedings matched the current company name and active filters. Try clearing filters or enabling additional data sources."
            />
          ) : (
            result.results.map((record) => {
              const imported = importedMap[record.record_id];
              const linkedMatterId = record.workspace_matter_id ?? imported?.matterId ?? null;
              const linkedMatterCode =
                record.workspace_matter_code ?? imported?.matterCode ?? "";
              return (
                <SurfaceCard
                  key={record.record_id}
                  testID={`litigant-card-${record.record_id}`}
                  accentColor={
                    record.party_role === "filed_against"
                      ? colors.warning
                      : record.party_role === "filed_by"
                        ? colors.brand
                        : colors.muted
                  }
                >
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <StatusMarker
                      status={
                        record.party_role === "filed_against" || record.party_role === "both"
                          ? "warning"
                          : record.party_role === "filed_by"
                            ? "active"
                            : "neutral"
                      }
                      label={ROLE_LABELS[record.party_role]}
                    />
                    <StatusMarker
                      status={
                        record.status_bucket === "disposed"
                          ? "completed"
                          : record.status_bucket === "pending"
                            ? "pending"
                            : "neutral"
                      }
                      label={STATUS_BUCKET_LABELS[record.status_bucket]}
                    />
                    <StatusMarker status="info" label={FORUM_LABELS[record.forum_level]} />
                    {(record.sources.length > 0 ? record.sources : [record.primary_source]).map(
                      (src) => (
                        <StatusMarker
                          key={`${record.record_id}-${src}`}
                          status="neutral"
                          label={SOURCE_LABELS[src]}
                        />
                      ),
                    )}
                  </View>

                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansBold,
                      fontSize: 15.5,
                      lineHeight: 21,
                    }}
                  >
                    {record.case_title}
                  </Text>

                  <Text style={styles.muted}>
                    {[
                      record.court_name,
                      record.state,
                      record.case_number,
                      record.cnr_number ? `CNR: ${record.cnr_number}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>

                  {record.petitioners.length > 0 ? (
                    <Text style={styles.body}>
                      <Text style={styles.fieldLabel}>Petitioners: </Text>
                      {record.petitioners.join(", ")}
                    </Text>
                  ) : null}

                  {record.respondents.length > 0 ? (
                    <Text style={styles.body}>
                      <Text style={styles.fieldLabel}>Respondents: </Text>
                      {record.respondents.join(", ")}
                    </Text>
                  ) : null}

                  {record.filing_date || record.next_hearing_on || record.decision_date ? (
                    <Text style={styles.label}>
                      {[
                        record.filing_date ? `Filed: ${formatShortDate(record.filing_date)}` : null,
                        record.next_hearing_on
                          ? `Next hearing: ${formatShortDate(record.next_hearing_on)}`
                          : null,
                        record.decision_date
                          ? `Decided: ${formatShortDate(record.decision_date)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}

                  {record.judge_name || record.current_stage ? (
                    <Text style={styles.label}>
                      {[
                        record.judge_name ? `Judge: ${record.judge_name}` : null,
                        record.current_stage
                          ? `Stage: ${formatEnumLabel(record.current_stage)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}

                  {record.advocates.length > 0 ? (
                    <Text style={styles.label}>
                      Advocates: {record.advocates.slice(0, 4).join(", ")}
                    </Text>
                  ) : null}

                  {record.acts.length > 0 ? (
                    <Text style={styles.label}>
                      Acts / Sections: {record.acts.slice(0, 4).join(", ")}
                    </Text>
                  ) : null}

                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
                    {linkedMatterId && onOpenMatter ? (
                      <ActionChip
                        testID={`litigant-open-matter-${record.record_id}`}
                        label={
                          linkedMatterCode
                            ? `Open Matter (${linkedMatterCode})`
                            : "Open Matter"
                        }
                        icon="briefcase-outline"
                        variant="primary"
                        onPress={() =>
                          onOpenMatter({
                            id: linkedMatterId,
                            title: record.case_title,
                            matter_code: linkedMatterCode,
                          })
                        }
                      />
                    ) : canCreateMatter ? (
                      <ActionChip
                        testID={`litigant-import-${record.record_id}`}
                        label={
                          importingId === record.record_id
                            ? "Adding..."
                            : "Add to Workspace"
                        }
                        icon="add-circle-outline"
                        variant="secondary"
                        disabled={Boolean(importingId)}
                        onPress={() => void handleImportToWorkspace(record)}
                      />
                    ) : null}

                    {record.authority_document_id && onOpenAuthority ? (
                      <ActionChip
                        testID={`litigant-read-judgment-${record.record_id}`}
                        label="Read Judgment"
                        icon="document-text-outline"
                        variant="outline"
                        onPress={() => onOpenAuthority(record.authority_document_id!)}
                      />
                    ) : null}
                  </View>
                </SurfaceCard>
              );
            })
          )}

          {/* Pagination */}
          {result.total_pages > 1 || result.has_next_page || result.page > 1 ? (
            <View
              testID="litigant-pagination"
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <ActionChip
                testID="litigant-page-prev"
                label="Previous"
                icon="chevron-back"
                variant="outline"
                disabled={result.page <= 1 || searching}
                onPress={() => void executeSearch(filters, Math.max(1, result.page - 1))}
              />
              <Text style={styles.mono}>
                Page {result.page} of {result.total_pages}
              </Text>
              <ActionChip
                testID="litigant-page-next"
                label="Next"
                icon="chevron-forward"
                variant="outline"
                disabled={!result.has_next_page && result.page >= result.total_pages}
                onPress={() => void executeSearch(filters, result.page + 1)}
              />
            </View>
          ) : null}
        </View>
      ) : (
        <Empty
          icon="business-outline"
          title="Search any company or litigant"
          message="Enter a company name (and optional subsidiaries or aliases) to uncover proceedings filed against or by them across courts, judgments, cause lists, and your workspace."
        />
      )}
    </ScreenKeyboardScroll>
  );
}
