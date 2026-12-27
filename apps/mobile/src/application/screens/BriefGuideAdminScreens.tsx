import React, { useEffect, useState } from "react";
import {
  FlatList,
  RefreshControl,
  Switch,
  Text,
  View,
} from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RecordPickerField,
  RecordPickerSheet,
  RegisterHeader,
  ScreenKeyboardScroll,
  SearchBar,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useDebouncedValue,
  useToast,
} from "../../components/BoundRegister";
import { AsyncJobBanner } from "../../components/AsyncJobBanner";
import { Empty, ResourceView } from "../../components/Content";
import { colors, fonts, styles, target } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import type { Matter } from "../../domain/contracts";
import type { LegalIntelVaultsRepository } from "../../domain/legal-intel-vaults";
import { mutationFailureMessage, readFailure, type Repository } from "../../domain/repository";
import {
  decodeBriefAnalysisReport,
  type AccessReviewCampaign,
  type AdminEmployeeRecord,
  type AdminEthicalWallRecord,
  type AdminTeamRecord,
  type BriefAnalysisReport,
  type LegalHoldRecord,
  type ProductGuideSearchResult,
  type WorkflowsSpacesAdminRepository,
} from "../../domain/workflows-spaces-admin";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { pickBoundedDocumentBytes } from "../../files/native";
import type { RequestBytes } from "../../viewer/contracts";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";
import type { WorkspaceDestination } from "./WorkspaceHubScreen";

function hasCap(capabilities: string[] | undefined, cap: string): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return capabilities.includes(cap);
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return "Unlimited";
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCompactTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) {
    return "Unlimited";
  }
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

function signalAccent(color: string): string | undefined {
  switch (color) {
    case "red":
    case "red_striped":
      return colors.danger;
    case "orange":
    case "yellow":
      return colors.warning;
    case "green":
      return colors.success;
    default:
      return undefined;
  }
}

function mapGuideHrefToDestination(href: string): WorkspaceDestination | null {
  const path = href.toLowerCase();
  if (path.includes("/assistant")) return "assistant";
  if (path.includes("/research/brief")) return "brief-analyzer";
  if (path.includes("/research")) return "research";
  if (path.includes("/statutes")) return "statutes";
  if (path.includes("/vaults")) return "vaults";
  if (path.includes("/knowledge")) return "knowledge";
  if (path.includes("/workflows")) return "agentic-workflows";
  if (path.includes("/shared-spaces")) return "shared-spaces";
  if (path.includes("/clients")) return "clients";
  if (path.includes("/notices")) return "notices";
  if (path.includes("/intake")) return "intake";
  if (path.includes("/cause-list")) return "cause-list";
  if (path.includes("/case-tracking")) return "case-tracking";
  if (path.includes("/contracts")) return "contracts";
  if (path.includes("/ip")) return "ip-hub";
  if (path.includes("/outside-counsel")) return "outside-counsel";
  if (path.includes("/admin")) return "admin-hub";
  if (path.includes("/notification-preferences")) return "notification-prefs";
  if (path.includes("/account")) return "account";
  return null;
}

const MAX_BRIEF_UPLOAD_BYTES = 15 * 1024 * 1024;

// ---------------------------------------------------------------------------
// 1. Opposing Brief & Pleading Analyzer
// ---------------------------------------------------------------------------

export function BriefAnalyzerScreen({
  repo,
  repository,
  parity,
  asyncJobs,
  onOpenMatter,
  onOpenAuthority,
}: {
  repo: WorkflowsSpacesAdminRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  onOpenMatter?: (matterId: string) => void;
  onOpenAuthority?: (authorityId: string) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [courtName, setCourtName] = useState("");
  const [forumLevel, setForumLevel] = useState<string | null>(null);
  const [selectedMatter, setSelectedMatter] = useState<{
    id: string;
    title: string;
    subtitle: string;
  } | null>(null);
  const [matterPickerOpen, setMatterPickerOpen] = useState(false);
  const [briefText, setBriefText] = useState("");
  const [uploadedBriefName, setUploadedBriefName] = useState<string | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<BriefAnalysisReport | null>(null);
  const [resultTab, setResultTab] = useState<
    "signals" | "quotes" | "crosswalk" | "counters"
  >("signals");

  const briefJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume: asyncJobs ? { kind: "brief_analysis" } : undefined,
    onCompleted: (done) => {
      if (done.result) {
        try {
          setReport(decodeBriefAnalysisReport(done.result));
          setResultTab("signals");
          toast.show("Opposing brief audit completed.", "success");
        } catch (err) {
          setError(readFailure(err).message);
        }
      }
    },
  });

  const auditing = busy || briefJob.submitting || briefJob.isActive;

  const handleUploadBrief = async () => {
    if (uploadingFile || auditing) return;
    setUploadingFile(true);
    setError(null);
    try {
      const picked = await pickBoundedDocumentBytes({
        types: [
          "application/pdf",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "text/plain",
        ],
        maxBytes: MAX_BRIEF_UPLOAD_BYTES,
      });
      if (!picked) return;
      try {
        const extracted = await repo.extractBriefFile({
          name: picked.name,
          mimeType: picked.mimeType,
          bytes: picked.bytes,
        });
        setBriefText(extracted.extracted_text);
        setUploadedBriefName(extracted.filename);
        if (!title.trim()) {
          const stem = extracted.filename
            .replace(/\.[^.]+$/, "")
            .replace(/[_-]+/g, " ")
            .trim();
          if (stem) setTitle(stem);
        }
        toast.show(
          `Extracted ${extracted.char_count.toLocaleString()} chars from ${extracted.filename}`,
          "success",
        );
      } finally {
        picked.bytes.fill(0);
      }
    } catch (err) {
      setError(
        mutationFailureMessage(
          err,
          "Could not extract text from the selected brief file.",
        ),
      );
    } finally {
      setUploadingFile(false);
    }
  };

  const runAudit = async () => {
    if (briefText.trim().length < 20) {
      setError("Paste at least 20 characters of brief or pleading text.");
      return;
    }
    if (auditing) return;
    setError(null);
    const req = {
      title: title.trim() || undefined,
      brief_text: briefText,
      court_name: courtName.trim() || undefined,
      matter_id: selectedMatter?.id ?? null,
      forum_level: forumLevel,
    };
    if (asyncJobs) {
      await briefJob.start((r) => r.enqueueBriefAnalysis(req));
      return;
    }
    setBusy(true);
    try {
      const res = await repo.analyzeBrief(req);
      setReport(res);
      setResultTab("signals");
    } catch (err) {
      setError(readFailure(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenKeyboardScroll>
      <RegisterHeader
        testID="screen-brief-analyzer"
        eyebrow="Deterministic Pleading Audit"
        title="Check opposing brief"
        subtitle="Audit opponent citations, verbatim quotes, repealed IPC/CrPC/IEA codes & counter-authorities"
      />

      {error ? <InlineBanner tone="danger" message={error} /> : null}
      <AsyncJobBanner
        testID="brief-async-job-banner"
        subjectLabel="Brief audit"
        job={briefJob.job}
        submitting={briefJob.submitting}
        cancelling={briefJob.cancelling}
        elapsedSeconds={briefJob.elapsedSeconds}
        error={briefJob.error}
        pollWarning={briefJob.pollWarning}
        onCancel={() => void briefJob.cancel()}
        onRefreshStatus={() => void briefJob.refresh()}
        onRetry={() => void runAudit()}
        onDismiss={briefJob.reset}
      />

      <SurfaceCard>
        <FocusedInput
          label="Brief / Pleading Title (optional)"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Respondent Counter-Affidavit — Delhi HC"
        />
        <RecordPickerField
          testID="brief-matter-trigger"
          clearTestID="brief-matter-clear"
          label="Linked Matter (optional)"
          valueLabel={selectedMatter?.title ?? null}
          valueSubtitle={selectedMatter?.subtitle ?? null}
          placeholder="Scope audit to a matter & auto-fill court…"
          onPress={() => setMatterPickerOpen(true)}
          onClear={() => {
            setSelectedMatter(null);
            setForumLevel(null);
          }}
        />
        {selectedMatter && onOpenMatter ? (
          <ActionChip
            label="Open Linked Matter"
            icon="briefcase-outline"
            variant="ghost"
            onPress={() => onOpenMatter(selectedMatter.id)}
          />
        ) : null}
        <FocusedInput
          label="Court / Forum Context (optional)"
          value={courtName}
          onChangeText={setCourtName}
          placeholder="e.g. High Court of Delhi"
        />
        <View style={styles.row}>
          <ActionChip
            testID="brief-upload-file"
            label={
              uploadingFile
                ? "Extracting brief…"
                : "Upload brief (.pdf / .docx / .txt)"
            }
            icon="cloud-upload-outline"
            variant="secondary"
            disabled={uploadingFile || auditing}
            onPress={() => void handleUploadBrief()}
          />
          {uploadedBriefName ? (
            <StatusMarker status="verified" label={uploadedBriefName} />
          ) : null}
        </View>
        <FocusedInput
          label={`Brief or Pleading Text (${briefText.trim().length.toLocaleString()} chars)`}
          value={briefText}
          onChangeText={setBriefText}
          placeholder="Paste opposing brief, written submissions, or counter-affidavit text containing citations, quotes, or statutory sections..."
          multiline
          minHeight={130}
        />
        <View style={styles.row}>
          <ActionChip
            testID="brief-analyze-submit"
            label={auditing ? "Auditing…" : "Audit Opposing Brief"}
            icon="shield-checkmark-outline"
            variant="primary"
            disabled={auditing || uploadingFile || briefText.trim().length < 20}
            onPress={runAudit}
          />
          {report ? (
            <ActionChip
              label="Clear Results"
              variant="outline"
              onPress={() => setReport(null)}
            />
          ) : null}
        </View>
      </SurfaceCard>

      <RecordPickerSheet<Matter>
        testID="brief-matter-picker"
        visible={matterPickerOpen}
        title="Select Matter"
        subtitle="Auto-fills court & forum context if blank"
        searchPlaceholder="Search matters by title, code, or CNR…"
        selectedId={selectedMatter?.id ?? null}
        selectedLabel={selectedMatter?.title ?? null}
        allowClear
        loadPage={async (q, cursor, signal) => {
          if (!repository) return { items: [], nextCursor: null };
          const page = await repository.matters(q, cursor, signal);
          return {
            items: page.matters.map((m) => ({
              id: m.id,
              title: m.title,
              subtitle: [m.matter_code, m.client_name, m.court_name]
                .filter(Boolean)
                .join(" · "),
              badgeStatus: m.status,
              data: m,
            })),
            nextCursor: page.next_cursor,
          };
        }}
        onSelect={(opt) => {
          setSelectedMatter({
            id: opt.id,
            title: opt.title,
            subtitle: opt.subtitle ?? "",
          });
          if (!courtName.trim() && opt.data?.court_name) {
            setCourtName(opt.data.court_name);
          }
          if (parity) {
            void parity
              .matterExtendedMeta(opt.id)
              .then((meta) => {
                setForumLevel((prev) => prev ?? meta.forum_level);
              })
              .catch(() => {});
          }
        }}
        onClear={() => {
          setSelectedMatter(null);
          setForumLevel(null);
        }}
        onClose={() => setMatterPickerOpen(false)}
      />

      {report ? (
        <View style={{ gap: 12 }}>
          <SectionRule title={report.title} />
          <CounterStrip
            items={[
              {
                key: "cites",
                label: "Citations",
                value: String(report.summary.citations_audited),
              },
              {
                key: "adverse",
                label: "Adverse / Caution",
                value: String(report.summary.adverse_or_caution_signals),
                tone:
                  report.summary.adverse_or_caution_signals > 0
                    ? "danger"
                    : "success",
              },
              {
                key: "quotes",
                label: "Quote Issues",
                value: String(report.summary.quote_discrepancies),
                tone:
                  report.summary.quote_discrepancies > 0
                    ? "warning"
                    : "default",
              },
              {
                key: "counters",
                label: "Counters",
                value: String(report.summary.counter_authorities_found),
                tone: "info",
              },
            ]}
          />

          <HorizontalTabStrip
            tabs={[
              {
                value: "signals" as const,
                label: "Signals",
                count: report.cited_authorities.length,
              },
              {
                value: "quotes" as const,
                label: "Quotes",
                count: report.quote_audits.length,
              },
              {
                value: "crosswalk" as const,
                label: "Crosswalk",
                count: report.statute_references.length,
              },
              {
                value: "counters" as const,
                label: "Counters",
                count: report.counter_authorities.length,
              },
            ]}
            value={resultTab}
            onChange={setResultTab}
          />

          {resultTab === "signals" ? (
            report.cited_authorities.length === 0 ? (
              <Empty
                title="No citations extracted"
                message="Include standard Indian reporter or neutral citations (e.g. (2017) 10 SCC 1, 2023 INSC 100)."
              />
            ) : (
              report.cited_authorities.map((item) => (
                <SurfaceCard
                  key={`${item.citation_key}-${item.extracted_citation}`}
                  accentColor={signalAccent(item.signal_color)}
                  onPress={
                    item.authority_document_id && onOpenAuthority
                      ? () => onOpenAuthority(item.authority_document_id!)
                      : undefined
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                      {item.resolved_title ||
                        item.party_title ||
                        item.extracted_citation}
                    </Text>
                    <StatusMarker
                      status={
                        item.is_adverse
                          ? "danger"
                          : item.is_caution
                            ? "warning"
                            : item.signal_color === "green"
                              ? "verified"
                              : "neutral"
                      }
                      label={item.signal_label}
                    />
                  </View>
                  <Text style={styles.mono}>
                    {item.canonical_citation || item.extracted_citation}
                    {item.court_name ? ` · ${item.court_name}` : ""}
                  </Text>
                  {item.adverse_citing_samples.map((s) => (
                    <Text
                      key={s.citing_authority_id}
                      style={[styles.muted, { color: colors.danger }]}
                    >
                      {s.treatment_label}: {s.citing_title}
                      {s.citing_citation ? ` (${s.citing_citation})` : ""}
                    </Text>
                  ))}
                </SurfaceCard>
              ))
            )
          ) : null}

          {resultTab === "quotes" ? (
            report.quote_audits.length === 0 ? (
              <Empty
                title="No attributed quotes found"
                message="Wrap quoted passages in double quotes alongside their attributed citation to verify accuracy."
              />
            ) : (
              report.quote_audits.map((q) => (
                <SurfaceCard
                  key={q.quote_index}
                  accentColor={
                    q.verification_status === "exact_match"
                      ? colors.success
                      : q.verification_status === "quote_mismatch"
                        ? colors.danger
                        : colors.warning
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.mono, { flex: 1 }]}>
                      {q.attributed_citation}
                    </Text>
                    <StatusMarker
                      status={
                        q.verification_status === "exact_match"
                          ? "verified"
                          : q.verification_status === "quote_mismatch"
                            ? "danger"
                            : "warning"
                      }
                      label={q.verification_label}
                    />
                  </View>
                  <Text style={styles.body}>
                    Quoted: &ldquo;{q.quoted_text}&rdquo;
                  </Text>
                  {q.actual_corpus_passage ? (
                    <Text style={styles.muted}>
                      Corpus: &ldquo;{q.actual_corpus_passage}&rdquo;
                    </Text>
                  ) : null}
                  {q.finding_note ? (
                    <Text
                      style={[styles.body, { fontFamily: fonts.sansMedium }]}
                    >
                      {q.finding_note}
                    </Text>
                  ) : null}
                </SurfaceCard>
              ))
            )
          ) : null}

          {resultTab === "crosswalk" ? (
            report.statute_references.length === 0 ? (
              <Empty
                title="No statutory provisions detected"
                message="References to IPC, CrPC, IEA, BNS, BNSS, BSA, or Indian Acts will appear here."
              />
            ) : (
              report.statute_references.map((st) => (
                <SurfaceCard
                  key={`${st.statute_id}-${st.section_number}`}
                  accentColor={st.is_repealed_code ? colors.warning : undefined}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                      {st.canonical_provision ||
                        `${st.statute_short_name} s.${st.section_number}`}
                    </Text>
                    {st.is_repealed_code ? (
                      <StatusMarker status="warning" label="Repealed Code" />
                    ) : null}
                  </View>
                  {st.crosswalk_entries.map((cw, idx) => (
                    <View key={idx} style={{ gap: 2 }}>
                      <Text style={[styles.mono, { color: colors.brand }]}>
                        {cw.old_act} {cw.old_section} → {cw.new_act}{" "}
                        {cw.new_section}
                      </Text>
                      {cw.change_summary ? (
                        <Text style={styles.muted}>{cw.change_summary}</Text>
                      ) : null}
                    </View>
                  ))}
                </SurfaceCard>
              ))
            )
          ) : null}

          {resultTab === "counters" ? (
            report.counter_authorities.length === 0 ? (
              <Empty
                title="No counter-authorities matched"
                message="Try pasting fuller legal propositions and citations from the opposing submission."
              />
            ) : (
              report.counter_authorities.map((ca) => (
                <SurfaceCard
                  key={ca.authority_document_id}
                  accentColor={colors.brand}
                  onPress={
                    onOpenAuthority
                      ? () => onOpenAuthority(ca.authority_document_id)
                      : undefined
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                      {ca.title}
                    </Text>
                    <StatusMarker
                      status="info"
                      label={ca.recommendation_label}
                    />
                  </View>
                  <Text style={styles.mono}>
                    {ca.court_name}
                    {ca.citation ? ` · ${ca.citation}` : ""}
                  </Text>
                  <Text style={styles.body}>{ca.addresses_proposition}</Text>
                  {ca.verbatim_passage ? (
                    <Text numberOfLines={4} style={styles.muted}>
                      &ldquo;{ca.verbatim_passage}&rdquo;
                    </Text>
                  ) : null}
                </SurfaceCard>
              ))
            )
          ) : null}
        </View>
      ) : null}
    </ScreenKeyboardScroll>
  );
}

// ---------------------------------------------------------------------------
// 2. Interactive Product Guide
// ---------------------------------------------------------------------------

export function ProductGuideScreen({
  repo,
  onNavigate,
}: {
  repo: WorkflowsSpacesAdminRepository;
  onNavigate: (destination: WorkspaceDestination) => void;
}) {
  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] =
    useState<ProductGuideSearchResult | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const catalogRes = useResource(
    "product-guide-catalog",
    (signal) => repo.productGuideCatalog(signal),
    true,
  );

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 2) {
      setSearchResult(null);
      setSearchError(null);
      return;
    }
    setSearchBusy(true);
    setSearchError(null);
    try {
      const res = await repo.searchProductGuide(q);
      setSearchResult(res);
    } catch (err) {
      setSearchError(readFailure(err).message);
    } finally {
      setSearchBusy(false);
    }
  };

  return (
    <ScreenKeyboardScroll
      refreshControl={
        <RefreshControl
          refreshing={catalogRes.resource.state === "loading"}
          onRefresh={catalogRes.reload}
        />
      }
    >
      <RegisterHeader
        testID="screen-product-guide"
        eyebrow="Workspace Help & Commands"
        title="CaseOps Product Guide"
        subtitle="Capability-aware navigation commands and verified workflow guidance"
      />

      <SearchBar
        value={query}
        onChangeText={setQuery}
        onSubmit={runSearch}
        onClear={() => {
          setQuery("");
          setSearchResult(null);
        }}
        placeholder={
          searchBusy
            ? "Searching guide…"
            : "Search features, shortcuts, or workflows (min 2 chars)..."
        }
      />

      {searchError ? (
        <InlineBanner tone="danger" message={searchError} />
      ) : null}

      {searchResult ? (
        <View style={{ gap: 10 }}>
          {searchResult.permission_message ? (
            <InlineBanner
              tone="warning"
              message={searchResult.permission_message}
            />
          ) : null}
          <SectionRule
            title={`Matches for "${searchResult.query}"`}
            count={searchResult.results.length}
          />
          {searchResult.results.length === 0 ? (
            <Empty
              title="No matching guide topics"
              message={
                searchResult.suggested_queries.length > 0
                  ? `Try: ${searchResult.suggested_queries.slice(0, 4).join(", ")}`
                  : "Try searching for hearings, vaults, statutes, contracts, or ethical walls."
              }
            />
          ) : (
            searchResult.results.map((item) => {
              const dest = mapGuideHrefToDestination(item.href);
              return (
                <SurfaceCard
                  key={`${item.kind}-${item.id}`}
                  onPress={dest ? () => onNavigate(dest) : undefined}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                      {item.title}
                    </Text>
                    <StatusMarker
                      status={item.kind === "command" ? "info" : "neutral"}
                      label={item.kind === "command" ? "Command" : "Guide"}
                    />
                  </View>
                  <Text style={styles.body}>{item.summary}</Text>
                  {dest ? (
                    <Text style={[styles.muted, { color: colors.brand }]}>
                      Tap to open in CaseOps Mobile
                    </Text>
                  ) : null}
                </SurfaceCard>
              );
            })
          )}
        </View>
      ) : null}

      <ResourceView
        resource={catalogRes.resource}
        reload={catalogRes.reload}
      >
        {(catalog) => (
          <View style={{ gap: 10 }}>
            <SectionRule
              title={`Guide Index · v${catalog.display_version}`}
              count={catalog.sections.length}
            />
            {catalog.sections.map((sec) => (
              <SurfaceCard key={sec.id}>
                <Text style={[styles.heading, { fontSize: 15 }]}>
                  {sec.title}
                </Text>
                <Text style={styles.body}>{sec.summary}</Text>
              </SurfaceCard>
            ))}
          </View>
        )}
      </ResourceView>
    </ScreenKeyboardScroll>
  );
}

// ---------------------------------------------------------------------------
// 3. Tier-1 Mobile Admin & Governance Hub
// ---------------------------------------------------------------------------

export function AdminGovernanceScreen({
  repo,
  capabilities,
  backHandler,
}: {
  repo: WorkflowsSpacesAdminRepository;
  capabilities?: string[];
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canUsers = hasCap(capabilities, "company:manage_users");
  const canTeams = hasCap(capabilities, "teams:manage");
  const canWalls = hasCap(capabilities, "matter_access:manage");
  const canHolds = hasCap(capabilities, "legal_holds:manage");
  const canAdmin = hasCap(capabilities, "workspace:admin");

  const [tab, setTab] = useState<
    "people" | "teams" | "walls" | "governance" | "health"
  >("people");
  const [empQuery, setEmpQuery] = useState("");
  const debouncedEmpQuery = useDebouncedValue(empQuery, 250);
  const [wallQuery, setWallQuery] = useState("");
  const debouncedWallQuery = useDebouncedValue(wallQuery, 250);

  // Confirmations & modals
  const [empAction, setEmpAction] = useState<{
    employee: AdminEmployeeRecord;
    kind: "resend" | "reset";
  } | null>(null);
  const [empBusy, setEmpBusy] = useState(false);

  const [scopingConfirm, setScopingConfirm] = useState<boolean | null>(null);
  const [scopingBusy, setScopingBusy] = useState(false);

  const [teamOpen, setTeamOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamSlug, setTeamSlug] = useState("");
  const [teamSlugTouched, setTeamSlugTouched] = useState(false);
  const [teamDesc, setTeamDesc] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);

  const [wallAction, setWallAction] = useState<{
    wallId: string;
    label: string;
    kind: "initiate" | "cosign";
  } | null>(null);
  const [wallBusy, setWallBusy] = useState(false);

  const [holdActivate, setHoldActivate] = useState<LegalHoldRecord | null>(
    null,
  );
  const [holdBusy, setHoldBusy] = useState(false);

  const [reviewDecision, setReviewDecision] = useState<{
    campaign: AccessReviewCampaign;
    grantId: string;
    subjectLabel: string;
    decision: "keep" | "revoke";
  } | null>(null);
  const [reviewFinalize, setReviewFinalize] =
    useState<AccessReviewCampaign | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [policyBusy, setPolicyBusy] = useState(false);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = null;
    return () => {
      backHandler.current = null;
    };
  }, [backHandler]);

  const employeesRes = useResource(
    `admin-employees:${debouncedEmpQuery}`,
    (signal) => repo.employees({ q: debouncedEmpQuery || undefined }, signal),
    tab === "people" && canUsers,
  );
  const teamsRes = useResource(
    "admin-teams",
    (signal) => repo.teams(signal),
    tab === "teams",
  );
  const wallsRes = useResource(
    `admin-walls:${debouncedWallQuery}`,
    (signal) => repo.ethicalWalls(debouncedWallQuery || undefined, signal),
    tab === "walls" && canWalls,
  );
  const ownerProofRes = useResource(
    "admin-owner-proof-walls",
    (signal) => repo.ownerProofWalls(signal),
    tab === "walls" && canWalls,
  );
  const holdsRes = useResource(
    "admin-legal-holds",
    (signal) => repo.legalHolds(signal),
    tab === "governance" && canHolds,
  );
  const reviewsRes = useResource(
    "admin-access-reviews",
    (signal) => repo.accessReviewCampaigns(signal),
    tab === "governance" && canWalls,
  );
  const storageRes = useResource(
    "admin-storage",
    (signal) => repo.storageGovernance(signal),
    tab === "health" && canAdmin,
  );
  const aiTokensRes = useResource(
    "admin-ai-tokens",
    (signal) => repo.aiTokenGovernance(signal),
    tab === "health" && canAdmin,
  );
  const aiPolicyRes = useResource(
    "admin-ai-policy",
    (signal) => repo.tenantAiPolicy(signal),
    tab === "health" && canAdmin,
  );

  const runEmployeeAction = async () => {
    if (!empAction) return;
    setEmpBusy(true);
    try {
      if (empAction.kind === "resend") {
        await repo.resendEmployeeSetup(empAction.employee.membership_id);
        toast.show(
          `Account setup link re-sent to ${empAction.employee.email}.`,
          "success",
        );
      } else {
        await repo.resetEmployeePassword(empAction.employee.membership_id);
        toast.show(
          `Password reset link sent to ${empAction.employee.email}.`,
          "success",
        );
      }
      setEmpAction(null);
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setEmpBusy(false);
    }
  };

  const runScopingToggle = async () => {
    if (scopingConfirm === null) return;
    setScopingBusy(true);
    try {
      await repo.setTeamScoping(scopingConfirm);
      toast.show(
        scopingConfirm
          ? "Team-scoped matter visibility enabled."
          : "Team-scoped visibility turned off.",
        "success",
      );
      setScopingConfirm(null);
      teamsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setScopingBusy(false);
    }
  };

  const submitCreateTeam = async () => {
    if (teamName.trim().length < 2 || teamSlug.trim().length < 2) {
      setTeamError("Enter a team name and lowercase hyphenated slug.");
      return;
    }
    setTeamBusy(true);
    setTeamError(null);
    try {
      await repo.createTeam({
        name: teamName,
        slug: teamSlug,
        description: teamDesc || undefined,
      });
      setTeamOpen(false);
      setTeamName("");
      setTeamSlug("");
      setTeamSlugTouched(false);
      setTeamDesc("");
      toast.show("Team created.", "success");
      teamsRes.reload();
    } catch (err) {
      setTeamError(readFailure(err).message);
    } finally {
      setTeamBusy(false);
    }
  };

  const runWallAction = async () => {
    if (!wallAction) return;
    setWallBusy(true);
    try {
      if (wallAction.kind === "initiate") {
        await repo.initiateOwnerProofWall(wallAction.wallId, true);
        toast.show("Owner-proof wall initiated (awaiting 2nd custodian).", "success");
      } else {
        await repo.cosignOwnerProofWall(wallAction.wallId);
        toast.show("Owner-proof ethical wall co-signed & active.", "success");
      }
      setWallAction(null);
      ownerProofRes.reload();
      wallsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setWallBusy(false);
    }
  };

  const runActivateHold = async () => {
    if (!holdActivate) return;
    setHoldBusy(true);
    try {
      await repo.activateLegalHold(holdActivate.id, holdActivate.updated_at);
      toast.show(`Legal hold "${holdActivate.title}" activated.`, "success");
      setHoldActivate(null);
      holdsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setHoldBusy(false);
    }
  };

  const runReviewDecision = async (note: string) => {
    if (!reviewDecision) return;
    if (note.trim().length < 5) {
      toast.show("Reason must be at least 5 characters.", "error");
      return;
    }
    setReviewBusy(true);
    try {
      await repo.decideAccessReview(reviewDecision.campaign.id, {
        expected_version: reviewDecision.campaign.version,
        grant_id: reviewDecision.grantId,
        decision: reviewDecision.decision,
        reason: note.trim(),
      });
      toast.show(
        `Recorded ${formatEnumLabel(reviewDecision.decision)} for ${reviewDecision.subjectLabel}.`,
        "success",
      );
      setReviewDecision(null);
      reviewsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setReviewBusy(false);
    }
  };

  const runFinalizeReview = async () => {
    if (!reviewFinalize) return;
    setReviewBusy(true);
    try {
      await repo.finalizeAccessReview(
        reviewFinalize.id,
        reviewFinalize.version,
      );
      toast.show("Access review campaign finalized.", "success");
      setReviewFinalize(null);
      reviewsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setReviewBusy(false);
    }
  };

  const toggleAiPolicy = async (
    patch: {
      workspace_assistant_enabled?: boolean;
      predictive_bench_strategy_enabled?: boolean;
    },
    expectedVersion: number,
  ) => {
    setPolicyBusy(true);
    try {
      await repo.updateTenantAiPolicy({
        ...patch,
        expected_version: expectedVersion,
      });
      toast.show("Tenant AI policy updated.", "success");
      aiPolicyRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setPolicyBusy(false);
    }
  };

  const headerBlock = (
    <View style={{ gap: 14 }}>
      <RegisterHeader
        testID="screen-admin-hub"
        eyebrow="Managing Partner & Admin Controls"
        title="Firm admin"
        subtitle="People, teams, ethical walls, dual-control holds/reviews & AI/storage health"
      />

      <HorizontalTabStrip
        tabs={[
          { value: "people" as const, label: "People" },
          { value: "teams" as const, label: "Teams" },
          { value: "walls" as const, label: "Ethical Walls" },
          { value: "governance" as const, label: "Holds & Reviews" },
          { value: "health" as const, label: "Firm Health" },
        ]}
        value={tab}
        onChange={setTab}
      />
    </View>
  );

  const readyEmployees =
    employeesRes.resource.state === "ready" ? employeesRes.resource.data : null;
  const readyTeams =
    teamsRes.resource.state === "ready" ? teamsRes.resource.data : null;
  const readyWalls =
    wallsRes.resource.state === "ready" ? wallsRes.resource.data : null;
  const readyReviews =
    reviewsRes.resource.state === "ready" ? reviewsRes.resource.data : null;

  const holdsSection = canHolds ? (
    <ResourceView resource={holdsRes.resource} reload={holdsRes.reload}>
      {(data) => (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Legal Preservation Holds"
            count={data.holds.length}
          />
          {data.holds.length === 0 ? (
            <Empty
              title="No legal holds"
              message="Draft and activate preservation holds to prevent deletion or DPDP erasure."
            />
          ) : (
            data.holds.map((hold) => (
              <SurfaceCard
                key={hold.id}
                accentColor={
                  hold.status === "active" ? colors.danger : colors.warning
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                    {hold.title}
                  </Text>
                  <StatusMarker status={hold.status} />
                </View>
                <Text style={styles.muted}>
                  Authority: {hold.authority_reference} · Scope:{" "}
                  {formatEnumLabel(hold.scope)}
                </Text>
                {hold.status === "draft" ? (
                  <View style={styles.row}>
                    <ActionChip
                      label="Approve & Activate Hold"
                      icon="shield-checkmark-outline"
                      variant="primary"
                      onPress={() => setHoldActivate(hold)}
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            ))
          )}
        </View>
      )}
    </ResourceView>
  ) : (
    <InlineBanner
      tone="info"
      message="Legal Hold activation requires legal_holds:manage capability."
    />
  );

  return (
    <View style={styles.fill}>
      {tab === "people" ? (
        !canUsers ? (
          <ScreenKeyboardScroll>
            {headerBlock}
            <InlineBanner
              tone="warning"
              message="User management requires the company:manage_users capability."
            />
          </ScreenKeyboardScroll>
        ) : (
          <FlatList<AdminEmployeeRecord>
            testID="admin-employees-list"
            data={readyEmployees ?? []}
            keyExtractor={(emp) => emp.membership_id}
            initialNumToRender={12}
            windowSize={7}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                refreshing={employeesRes.resource.state === "loading"}
                onRefresh={employeesRes.reload}
              />
            }
            ListHeaderComponent={
              <View style={{ gap: 12 }}>
                {headerBlock}
                <SearchBar
                  testID="admin-people-search"
                  value={empQuery}
                  onChangeText={setEmpQuery}
                  onSubmit={employeesRes.reload}
                  onClear={() => setEmpQuery("")}
                  placeholder="Search firm employees by name, email, or department..."
                />
                {readyEmployees ? (
                  <SectionRule
                    title="Employee Directory"
                    count={readyEmployees.length}
                  />
                ) : null}
              </View>
            }
            renderItem={({ item: emp }) => (
              <SurfaceCard testID={`admin-employee-${emp.membership_id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.heading, { fontSize: 15.5 }]}>
                      {emp.full_name}
                    </Text>
                    <Text style={styles.muted}>{emp.email}</Text>
                  </View>
                  <StatusMarker status={emp.employment_status} />
                </View>
                <Text style={styles.muted}>
                  {emp.custom_role_name || formatEnumLabel(emp.role)}
                  {emp.designation ? ` · ${emp.designation}` : ""}
                  {emp.department ? ` · ${emp.department}` : ""}
                </Text>
                <View style={styles.row}>
                  {emp.employment_status === "invited" ? (
                    <ActionChip
                      label="Resend Setup"
                      icon="mail-outline"
                      variant="outline"
                      onPress={() =>
                        setEmpAction({ employee: emp, kind: "resend" })
                      }
                    />
                  ) : null}
                  <ActionChip
                    label="Password Reset"
                    icon="lock-closed-outline"
                    variant="outline"
                    onPress={() =>
                      setEmpAction({ employee: emp, kind: "reset" })
                    }
                  />
                </View>
              </SurfaceCard>
            )}
            ListEmptyComponent={
              !readyEmployees ? (
                <ResourceView
                  resource={employeesRes.resource}
                  reload={employeesRes.reload}
                >
                  {() => null}
                </ResourceView>
              ) : (
                <Empty
                  title="No matching employees"
                  message="No directory members matched this search query."
                />
              )
            }
          />
        )
      ) : null}

      {tab === "teams" ? (
        <FlatList<AdminTeamRecord>
          testID="admin-teams-list"
          data={readyTeams ? readyTeams.teams : []}
          keyExtractor={(tm) => tm.id}
          initialNumToRender={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={teamsRes.resource.state === "loading"}
              onRefresh={teamsRes.reload}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {headerBlock}
              {readyTeams ? (
                <>
                  <SurfaceCard>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        minHeight: target,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.heading, { fontSize: 15 }]}>
                          Team-Scoped Matter Visibility
                        </Text>
                        <Text style={styles.muted}>
                          Restrict matters to their assigned team & grants
                        </Text>
                      </View>
                      <Switch
                        accessibilityLabel="Team-Scoped Matter Visibility"
                        accessibilityState={{
                          checked: Boolean(readyTeams.team_scoping_enabled),
                          disabled: !canTeams,
                        }}
                        value={readyTeams.team_scoping_enabled}
                        disabled={!canTeams}
                        onValueChange={(next) => setScopingConfirm(next)}
                      />
                    </View>
                  </SurfaceCard>
                  {canTeams ? (
                    <View style={styles.row}>
                      <ActionChip
                        testID="admin-create-team"
                        label="Create Team"
                        icon="add-outline"
                        variant="primary"
                        onPress={() => {
                          setTeamError(null);
                          setTeamOpen(true);
                        }}
                      />
                    </View>
                  ) : null}
                  <SectionRule
                    title="Practice Teams"
                    count={readyTeams.teams.length}
                  />
                </>
              ) : null}
            </View>
          }
          renderItem={({ item: tm }) => (
            <SurfaceCard testID={`admin-team-${tm.id}`}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Text style={[styles.heading, { fontSize: 15.5, flex: 1 }]}>
                  {tm.name}
                </Text>
                <StatusMarker status={tm.is_active ? "active" : "archived"} />
              </View>
              <Text style={styles.muted}>
                {tm.member_count} member(s) · {tm.assigned_matter_count}{" "}
                matter(s)
                {tm.leader_name ? ` · Lead: ${tm.leader_name}` : ""}
              </Text>
              {tm.description ? (
                <Text style={styles.body}>{tm.description}</Text>
              ) : null}
            </SurfaceCard>
          )}
          ListEmptyComponent={
            !readyTeams ? (
              <ResourceView
                resource={teamsRes.resource}
                reload={teamsRes.reload}
              >
                {() => null}
              </ResourceView>
            ) : (
              <Empty
                title="No practice teams yet"
                message="Create a practice team to scope matters and delegate access."
              />
            )
          }
        />
      ) : null}

      {tab === "walls" ? (
        !canWalls ? (
          <ScreenKeyboardScroll>
            {headerBlock}
            <InlineBanner
              tone="warning"
              message="Ethical wall management requires the matter_access:manage capability."
            />
          </ScreenKeyboardScroll>
        ) : (
          <FlatList<AdminEthicalWallRecord>
            testID="admin-walls-list"
            data={readyWalls ? readyWalls.walls : []}
            keyExtractor={(w) => w.id}
            initialNumToRender={12}
            windowSize={7}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                refreshing={wallsRes.resource.state === "loading"}
                onRefresh={() => {
                  wallsRes.reload();
                  ownerProofRes.reload();
                }}
              />
            }
            ListHeaderComponent={
              <View style={{ gap: 12 }}>
                {headerBlock}
                <SearchBar
                  testID="admin-walls-search"
                  value={wallQuery}
                  onChangeText={setWallQuery}
                  onSubmit={wallsRes.reload}
                  onClear={() => setWallQuery("")}
                  placeholder="Search active ethical walls by matter or member..."
                />
                <ResourceView
                  resource={ownerProofRes.resource}
                  reload={ownerProofRes.reload}
                >
                  {(policies) =>
                    policies.length > 0 ? (
                      <View style={{ gap: 8 }}>
                        <SectionRule
                          title="Dual-Custodian Owner-Proof Policies"
                          count={policies.length}
                        />
                        {policies.map((pol) => (
                          <SurfaceCard
                            key={pol.id}
                            accentColor={
                              pol.approval_status === "active"
                                ? colors.success
                                : colors.warning
                            }
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 8,
                              }}
                            >
                              <Text
                                style={[
                                  styles.heading,
                                  { fontSize: 15, flex: 1 },
                                ]}
                              >
                                {pol.matter_code || pol.ethical_wall_id}
                              </Text>
                              <StatusMarker status={pol.approval_status} />
                            </View>
                            <Text style={styles.muted}>
                              Excluded: {pol.excluded_email || "Member"} ·
                              Primary: {pol.primary_custodian_name || "—"}
                              {pol.secondary_custodian_name
                                ? ` · Co-signer: ${pol.secondary_custodian_name}`
                                : ""}
                            </Text>
                            {pol.approval_status !== "active" ? (
                              <View style={styles.row}>
                                <ActionChip
                                  label="Co-Sign & Activate"
                                  icon="shield-checkmark-outline"
                                  variant="primary"
                                  onPress={() =>
                                    setWallAction({
                                      wallId: pol.ethical_wall_id,
                                      label:
                                        pol.matter_code || pol.ethical_wall_id,
                                      kind: "cosign",
                                    })
                                  }
                                />
                              </View>
                            ) : null}
                          </SurfaceCard>
                        ))}
                      </View>
                    ) : null
                  }
                </ResourceView>
                {readyWalls ? (
                  <SectionRule
                    title="Active Matter Ethical Walls"
                    count={readyWalls.walls.length}
                  />
                ) : null}
              </View>
            }
            renderItem={({ item: w }) => (
              <SurfaceCard
                testID={`admin-wall-${w.id}`}
                accentColor={w.enforced ? colors.brand : colors.warning}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                    {w.matter_code} · {w.matter_title}
                  </Text>
                  <StatusMarker
                    status={w.enforced ? "active" : "warning"}
                    label={w.enforced ? "Enforced" : "Owner Bypass"}
                  />
                </View>
                <Text style={styles.body}>
                  Excluded: {w.excluded_full_name} ({w.excluded_email})
                </Text>
                {w.reason ? (
                  <Text style={styles.muted}>Reason: {w.reason}</Text>
                ) : null}
                <View style={styles.row}>
                  <ActionChip
                    label="Initiate Owner-Proof Wall"
                    icon="shield-outline"
                    variant="outline"
                    onPress={() =>
                      setWallAction({
                        wallId: w.id,
                        label: `${w.matter_code} (${w.excluded_full_name})`,
                        kind: "initiate",
                      })
                    }
                  />
                </View>
              </SurfaceCard>
            )}
            ListEmptyComponent={
              !readyWalls ? (
                <ResourceView
                  resource={wallsRes.resource}
                  reload={wallsRes.reload}
                >
                  {() => null}
                </ResourceView>
              ) : (
                <Empty
                  title="No active ethical walls"
                  message="Ethical walls isolate conflicted lawyers from specific matters across search, assistant, and vaults."
                />
              )
            }
          />
        )
      ) : null}

      {tab === "governance" ? (
        canWalls ? (
          <FlatList<AccessReviewCampaign>
            testID="admin-reviews-list"
            data={readyReviews ?? []}
            keyExtractor={(camp) => camp.id}
            initialNumToRender={12}
            windowSize={7}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                refreshing={
                  holdsRes.resource.state === "loading" ||
                  reviewsRes.resource.state === "loading"
                }
                onRefresh={() => {
                  holdsRes.reload();
                  reviewsRes.reload();
                }}
              />
            }
            ListHeaderComponent={
              <View style={{ gap: 14 }}>
                {headerBlock}
                {holdsSection}
                {readyReviews ? (
                  <SectionRule
                    title="Access Review Campaigns"
                    count={readyReviews.length}
                  />
                ) : null}
              </View>
            }
            renderItem={({ item: camp }) => {
              const decidedIds = new Set(camp.decisions.map((d) => d.grant_id));
              return (
                <SurfaceCard testID={`admin-review-${camp.id}`}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
                      {camp.title}
                    </Text>
                    <StatusMarker status={camp.status} />
                  </View>
                  <Text style={styles.muted}>
                    {camp.target_title} · {camp.decisions.length}/
                    {camp.grants.length} grant(s) reviewed ·{" "}
                    {formatShortDate(camp.created_at)}
                  </Text>
                  {camp.status === "open"
                    ? camp.grants.map((g) => {
                        const already = decidedIds.has(g.id);
                        return (
                          <View
                            key={g.id}
                            style={{
                              borderTopWidth: 1,
                              borderTopColor: colors.line,
                              paddingTop: 8,
                              gap: 6,
                            }}
                          >
                            <Text
                              style={[
                                styles.body,
                                { fontFamily: fonts.sansSemiBold },
                              ]}
                            >
                              {g.subject_label} ({formatEnumLabel(g.subject_type)}
                              )
                            </Text>
                            {already ? (
                              <StatusMarker
                                status="verified"
                                label="Decision Recorded"
                              />
                            ) : (
                              <View style={styles.row}>
                                <ActionChip
                                  label="Keep Access"
                                  variant="outline"
                                  onPress={() =>
                                    setReviewDecision({
                                      campaign: camp,
                                      grantId: g.id,
                                      subjectLabel: g.subject_label,
                                      decision: "keep",
                                    })
                                  }
                                />
                                <ActionChip
                                  label="Revoke"
                                  variant="danger"
                                  onPress={() =>
                                    setReviewDecision({
                                      campaign: camp,
                                      grantId: g.id,
                                      subjectLabel: g.subject_label,
                                      decision: "revoke",
                                    })
                                  }
                                />
                              </View>
                            )}
                          </View>
                        );
                      })
                    : null}
                  {camp.status === "open" &&
                  camp.grants.length > 0 &&
                  camp.decisions.length >= camp.grants.length ? (
                    <View style={styles.row}>
                      <ActionChip
                        label="Finalize Campaign"
                        icon="checkmark-circle-outline"
                        variant="primary"
                        onPress={() => setReviewFinalize(camp)}
                      />
                    </View>
                  ) : null}
                </SurfaceCard>
              );
            }}
            ListEmptyComponent={
              !readyReviews ? (
                <ResourceView
                  resource={reviewsRes.resource}
                  reload={reviewsRes.reload}
                >
                  {() => null}
                </ResourceView>
              ) : (
                <Empty
                  title="No access review campaigns"
                  message="Active periodic and incident access certification campaigns appear here."
                />
              )
            }
          />
        ) : (
          <ScreenKeyboardScroll
            refreshControl={
              <RefreshControl
                refreshing={holdsRes.resource.state === "loading"}
                onRefresh={holdsRes.reload}
              />
            }
          >
            {headerBlock}
            {holdsSection}
          </ScreenKeyboardScroll>
        )
      ) : null}

      {tab === "health" ? (
        <ScreenKeyboardScroll
          refreshControl={
            <RefreshControl
              refreshing={false}
              onRefresh={() => {
                storageRes.reload();
                aiTokensRes.reload();
                aiPolicyRes.reload();
              }}
            />
          }
        >
          {headerBlock}
          {!canAdmin ? (
            <InlineBanner
              tone="warning"
              message="Firm health & AI governance require the workspace:admin capability."
            />
          ) : (
            <View style={{ gap: 12 }}>
              <ResourceView
                resource={storageRes.resource}
                reload={storageRes.reload}
              >
                {(storage) => (
                  <SurfaceCard>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <Text style={styles.sectionLabel}>Firm Storage Quota</Text>
                      <StatusMarker status={storage.state} />
                    </View>
                    <Text style={[styles.heading, { fontSize: 18 }]}>
                      {formatBytes(storage.used_bytes)} used of{" "}
                      {formatBytes(storage.quota_bytes)}
                    </Text>
                    {storage.usage_by_matter.slice(0, 3).map((m) => (
                      <Text key={m.matter_id} style={styles.muted}>
                        {m.matter_code}: {formatBytes(m.used_bytes)} (
                        {m.attachment_count} files)
                      </Text>
                    ))}
                  </SurfaceCard>
                )}
              </ResourceView>

              <ResourceView
                resource={aiTokensRes.resource}
                reload={aiTokensRes.reload}
              >
                {(tokens) => (
                  <SurfaceCard>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <Text style={styles.sectionLabel}>
                        Monthly AI Token Governance
                      </Text>
                      <StatusMarker status={tokens.firm_state} />
                    </View>
                    <Text style={[styles.heading, { fontSize: 18 }]}>
                      {formatCompactTokens(tokens.firm_used_tokens)} used of{" "}
                      {formatCompactTokens(tokens.firm_quota_tokens)}
                    </Text>
                    {tokens.top_users.slice(0, 3).map((u) => (
                      <Text key={u.actor_membership_id} style={styles.muted}>
                        {u.user_label}: {formatCompactTokens(u.used_tokens)} (
                        {u.run_count} runs)
                      </Text>
                    ))}
                  </SurfaceCard>
                )}
              </ResourceView>

              <ResourceView
                resource={aiPolicyRes.resource}
                reload={aiPolicyRes.reload}
              >
                {(policy) => (
                  <SurfaceCard>
                    <Text style={styles.sectionLabel}>
                      Tenant AI Policy · v{policy.policy_version}
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        minHeight: target,
                      }}
                    >
                      <Text style={styles.body}>Workspace Assistant Enabled</Text>
                      <Switch
                        accessibilityLabel="Workspace Assistant Enabled"
                        accessibilityState={{
                          checked: Boolean(policy.workspace_assistant_enabled),
                          disabled: policyBusy,
                        }}
                        value={policy.workspace_assistant_enabled}
                        disabled={policyBusy}
                        onValueChange={(next) =>
                          toggleAiPolicy(
                            { workspace_assistant_enabled: next },
                            policy.policy_version,
                          )
                        }
                      />
                    </View>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        minHeight: target,
                      }}
                    >
                      <Text style={styles.body}>
                        Predictive Bench Strategy Analytics
                      </Text>
                      <Switch
                        accessibilityLabel="Predictive Bench Strategy Analytics"
                        accessibilityState={{
                          checked: Boolean(policy.predictive_bench_strategy_enabled),
                          disabled: policyBusy,
                        }}
                        value={policy.predictive_bench_strategy_enabled}
                        disabled={policyBusy}
                        onValueChange={(next) =>
                          toggleAiPolicy(
                            { predictive_bench_strategy_enabled: next },
                            policy.policy_version,
                          )
                        }
                      />
                    </View>
                    <Text style={styles.muted}>
                      Zero Data Retention:{" "}
                      {policy.zero_data_retention_required ? "Enforced" : "Off"}{" "}
                      · Assistant retention: {policy.assistant_retention_days}{" "}
                      days
                    </Text>
                  </SurfaceCard>
                )}
              </ResourceView>

              <InlineBanner
                tone="info"
                message="Desktop IT configuration (SAML/OIDC/SCIM secrets, Outlook/M365/Google OAuth credentials, GST letterhead profiles, and bulk CSV imports) is managed in CaseOps Web Admin."
              />
            </View>
          )}
        </ScreenKeyboardScroll>
      ) : null}

      <ConfirmSheet
        visible={Boolean(empAction)}
        title={
          empAction?.kind === "resend"
            ? "Resend Account Setup Link"
            : "Issue Password Reset"
        }
        message={
          empAction
            ? `Send a secure ${empAction.kind === "resend" ? "setup" : "password reset"} link to ${empAction.employee.full_name} (${empAction.employee.email})?`
            : ""
        }
        confirmLabel={
          empAction?.kind === "resend" ? "Resend Setup" : "Send Reset Link"
        }
        busy={empBusy}
        onConfirm={() => runEmployeeAction()}
        onCancel={() => setEmpAction(null)}
      />

      <ConfirmSheet
        visible={scopingConfirm !== null}
        title={
          scopingConfirm
            ? "Enable Team-Scoped Visibility"
            : "Disable Team-Scoped Visibility"
        }
        message={
          scopingConfirm
            ? "Enabling team scoping restricts matters assigned to a team so only that team and explicit grants can view them."
            : "Disabling team scoping returns team-assigned matters to firm-wide visibility (subject to ethical walls)."
        }
        confirmLabel={scopingConfirm ? "Enable Scoping" : "Disable Scoping"}
        destructive={!scopingConfirm}
        busy={scopingBusy}
        onConfirm={() => runScopingToggle()}
        onCancel={() => setScopingConfirm(null)}
      />

      <ConfirmSheet
        visible={Boolean(wallAction)}
        title={
          wallAction?.kind === "initiate"
            ? "Initiate Owner-Proof Ethical Wall"
            : "Co-Sign Owner-Proof Ethical Wall"
        }
        message={
          wallAction?.kind === "initiate"
            ? `Initiate dual-custodian Owner-Proof enforcement for ${wallAction.label}? A second custodian must co-sign to activate.`
            : `Co-sign and activate Owner-Proof enforcement on ${wallAction?.label}? Even firm Owners will be blocked.`
        }
        confirmLabel={
          wallAction?.kind === "initiate" ? "Initiate" : "Co-Sign & Activate"
        }
        busy={wallBusy}
        onConfirm={() => runWallAction()}
        onCancel={() => setWallAction(null)}
      />

      <ConfirmSheet
        visible={Boolean(holdActivate)}
        title="Activate Legal Hold"
        message={
          holdActivate
            ? `Activate preservation hold "${holdActivate.title}" (${holdActivate.authority_reference})? Records under hold cannot be deleted or erased.`
            : ""
        }
        confirmLabel="Activate Hold"
        busy={holdBusy}
        onConfirm={() => runActivateHold()}
        onCancel={() => setHoldActivate(null)}
      />

      <ConfirmSheet
        visible={Boolean(reviewDecision)}
        title={
          reviewDecision?.decision === "revoke"
            ? "Revoke Matter Access"
            : "Keep Matter Access"
        }
        message={
          reviewDecision
            ? `Record ${formatEnumLabel(reviewDecision.decision)} for ${reviewDecision.subjectLabel}?`
            : ""
        }
        confirmLabel={
          reviewDecision?.decision === "revoke"
            ? "Record Revoke"
            : "Record Keep"
        }
        destructive={reviewDecision?.decision === "revoke"}
        busy={reviewBusy}
        noteLabel="Audit Justification (required, min 5 chars)"
        notePlaceholder="Document why access is retained or revoked..."
        noteRequired
        onConfirm={runReviewDecision}
        onCancel={() => setReviewDecision(null)}
      />

      <ConfirmSheet
        visible={Boolean(reviewFinalize)}
        title="Finalize Access Review"
        message={
          reviewFinalize
            ? `Finalize "${reviewFinalize.title}" and apply all recorded revocation decisions?`
            : ""
        }
        confirmLabel="Finalize Campaign"
        busy={reviewBusy}
        onConfirm={() => runFinalizeReview()}
        onCancel={() => setReviewFinalize(null)}
      />

      <SheetModal
        visible={teamOpen}
        title="Create Practice Team"
        onClose={() => !teamBusy && setTeamOpen(false)}
      >
        {teamError ? <InlineBanner tone="danger" message={teamError} /> : null}
        <FocusedInput
          label="Team Name"
          value={teamName}
          onChangeText={(text) => {
            setTeamName(text);
            if (!teamSlugTouched) {
              setTeamSlug(
                text
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, ""),
              );
            }
          }}
          placeholder="e.g. Delhi Litigation Desk"
        />
        <FocusedInput
          label="Slug"
          value={teamSlug}
          onChangeText={(text) => {
            setTeamSlug(text);
            setTeamSlugTouched(text.trim().length > 0);
          }}
          placeholder="e.g. delhi-litigation"
        />
        <FocusedInput
          label="Description (optional)"
          value={teamDesc}
          onChangeText={setTeamDesc}
          placeholder="Practice scope and responsibilities..."
          multiline
          minHeight={72}
        />
        <View style={[styles.row, { justifyContent: "flex-end" }]}>
          <ActionChip
            label="Cancel"
            variant="outline"
            disabled={teamBusy}
            onPress={() => setTeamOpen(false)}
          />
          <ActionChip
            label={teamBusy ? "Creating…" : "Create Team"}
            variant="primary"
            disabled={teamBusy}
            onPress={submitCreateTeam}
          />
        </View>
      </SheetModal>
    </View>
  );
}
