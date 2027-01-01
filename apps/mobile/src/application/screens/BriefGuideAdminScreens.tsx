import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  Switch,
  Text,
  View,
} from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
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
import { NativeButton } from "../../components/NativeControls";
import {
  MfaStepUpSheet,
  type MfaStepUpMethod,
} from "../../components/MfaStepUpSheet";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { dateOnly, type Matter } from "../../domain/contracts";
import type { LegalIntelVaultsRepository } from "../../domain/legal-intel-vaults";
import {
  completeMfaStepUp,
  extractMfaStepUpPurpose,
} from "../../domain/mfa-step-up";
import {
  mutationFailureMessage,
  readFailure,
  type AuthorizedRequest,
  type Repository,
} from "../../domain/repository";
import {
  decodeBriefAnalysisReport,
  type AccessReviewCampaign,
  type AdminEmployeeAuditResponse,
  type AdminEmployeeMatterAccessResponse,
  type AdminEmployeeOffboardingPreview,
  type AdminEmployeeRecord,
  type AdminEthicalWallRecord,
  type AdminTeamAssignableMatter,
  type AdminTeamDeletionImpact,
  type AdminTeamDetail,
  type AdminTeamEligibleMember,
  type AdminTeamRecord,
  type AssignableEmployeeRole,
  type BriefAnalysisReport,
  type EmployeeEmploymentStatus,
  type LegalHoldRecord,
  type ProductGuideSearchResult,
  type TeamAccessLevel,
  type TeamKind,
  type WorkflowsSpacesAdminRepository,
} from "../../domain/workflows-spaces-admin";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { pickBoundedDocumentBytes } from "../../files/native";
import type { RequestBytes } from "../../viewer/contracts";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";
import type { WorkspaceDestination } from "./WorkspaceHubScreen";

const EMPTY_EMPLOYEES: AdminEmployeeRecord[] = [];

export type ProductGuideCoreTab = "today" | "matters" | "hearings" | "calendar";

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

export function mapGuideHrefToCoreTab(href: string): ProductGuideCoreTab | null {
  const path = href.toLowerCase();
  if (path.includes("/today")) return "today";
  if (path.includes("/matters")) return "matters";
  if (path.includes("/hearings")) return "hearings";
  if (path.includes("/calendar")) return "calendar";
  return null;
}

export function mapGuideHrefToDestination(href: string): WorkspaceDestination | null {
  const path = href.toLowerCase();
  if (path.includes("/assistant")) return "assistant";
  if (path.includes("/research/brief")) return "brief-analyzer";
  if (path.includes("/research")) return "research";
  if (path.includes("/statutes/point-in-time")) return "pit-statutes";
  if (path.includes("/statutes")) return "statutes";
  if (path.includes("/courts/litigation-analytics")) return "litigation-analytics";
  if (path.includes("/courts")) return "courts";
  if (path.includes("/litigation-search")) return "litigant-lookup";
  if (path.includes("/matters/imports")) return "bulk-matter-import";
  if (path.includes("/matters/bulk-update")) return "bulk-matter-update";
  if (path.includes("/mailbox")) return "inbox";
  if (path.includes("/guide")) return "product-guide";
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
  if (path.includes("/admin/billing")) {
    return Platform.OS === "android" ? "billing-checkout" : "account";
  }
  if (path.includes("/admin")) return "admin-hub";
  if (path.includes("/notification-preferences")) return "notification-prefs";
  if (path.includes("/account")) return "account";
  return null;
}

const MAX_BRIEF_UPLOAD_BYTES = 15 * 1024 * 1024;

export type BriefAnalyzerDraft = {
  title: string;
  courtName: string;
  forumLevel: string | null;
  selectedMatter: {
    id: string;
    title: string;
    subtitle: string;
  } | null;
  briefText: string;
  uploadedBriefName: string | null;
};

function isBriefDraftEmpty(draft: BriefAnalyzerDraft): boolean {
  return (
    !draft.title &&
    !draft.courtName &&
    !draft.forumLevel &&
    !draft.selectedMatter &&
    !draft.briefText &&
    !draft.uploadedBriefName
  );
}

function serializeBriefDraft(draft: BriefAnalyzerDraft | null | undefined): string {
  if (!draft || isBriefDraftEmpty(draft)) return "";
  return JSON.stringify(draft);
}

function formatAuditActionLabel(action: string): string {
  return formatEnumLabel(action.replace(/^employee\./, "").replace(/\./g, " "));
}

function resolveTeamLeaderName(team: AdminTeamRecord): string | null {
  if (team.leader_name) return team.leader_name;
  const lead = team.members.find((m) => m.is_lead);
  return lead?.member_name || null;
}

const ASSIGNABLE_ROLE_OPTIONS: Array<{
  value: AssignableEmployeeRole;
  label: string;
  testID: string;
}> = [
  { value: "admin", label: "Admin", testID: "admin-edit-emp-role-admin" },
  { value: "partner", label: "Partner", testID: "admin-edit-emp-role-partner" },
  { value: "member", label: "Member", testID: "admin-edit-emp-role-member" },
  {
    value: "paralegal",
    label: "Paralegal",
    testID: "admin-edit-emp-role-paralegal",
  },
  { value: "viewer", label: "Viewer", testID: "admin-edit-emp-role-viewer" },
];

const EDIT_EMPLOYMENT_STATUS_OPTIONS: Array<{
  value: EmployeeEmploymentStatus;
  label: string;
  testID: string;
}> = [
  {
    value: "invited",
    label: "Invited",
    testID: "admin-edit-emp-status-invited",
  },
  { value: "active", label: "Active", testID: "admin-edit-emp-status-active" },
  {
    value: "inactive",
    label: "Inactive",
    testID: "admin-edit-emp-status-inactive",
  },
];

const TEAM_KIND_OPTIONS: Array<{ value: TeamKind; label: string }> = [
  { value: "team", label: "Team" },
  { value: "department", label: "Department" },
  { value: "practice_area", label: "Practice area" },
];

const TEAM_ACCESS_LEVEL_OPTIONS: Array<{
  value: TeamAccessLevel;
  label: string;
}> = [
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
  { value: "manage", label: "Manage" },
];

// ---------------------------------------------------------------------------
// 1. Opposing Brief & Pleading Analyzer
// ---------------------------------------------------------------------------

export function BriefAnalyzerScreen({
  repo,
  repository,
  parity,
  asyncJobs,
  draftState,
  onDraftChange,
  onOpenMatter,
  onOpenAuthority,
}: {
  repo: WorkflowsSpacesAdminRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  draftState?: BriefAnalyzerDraft | null;
  onDraftChange?: (draft: BriefAnalyzerDraft | null) => void;
  onOpenMatter?: (matterId: string) => void;
  onOpenAuthority?: (authorityId: string) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(draftState?.title ?? "");
  const [courtName, setCourtName] = useState(draftState?.courtName ?? "");
  const [forumLevel, setForumLevel] = useState<string | null>(
    draftState?.forumLevel ?? null,
  );
  const [selectedMatter, setSelectedMatter] = useState<{
    id: string;
    title: string;
    subtitle: string;
  } | null>(draftState?.selectedMatter ?? null);
  const [matterPickerOpen, setMatterPickerOpen] = useState(false);
  const [briefText, setBriefText] = useState(draftState?.briefText ?? "");
  const [uploadedBriefName, setUploadedBriefName] = useState<string | null>(
    draftState?.uploadedBriefName ?? null,
  );
  const [uploadingFile, setUploadingFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<BriefAnalysisReport | null>(null);
  const [resultTab, setResultTab] = useState<
    "signals" | "quotes" | "crosswalk" | "counters"
  >("signals");

  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  const lastDraftKeyRef = useRef<string>(serializeBriefDraft(draftState));
  const matterMetaEpochRef = useRef(0);

  const currentDraft = useMemo<BriefAnalyzerDraft>(
    () => ({
      title,
      courtName,
      forumLevel,
      selectedMatter,
      briefText,
      uploadedBriefName,
    }),
    [title, courtName, forumLevel, selectedMatter, briefText, uploadedBriefName],
  );

  // Hydrate when an external draftState arrives or changes (e.g. lock/unlock restore).
  useEffect(() => {
    if (draftState === undefined) return;
    const incomingKey = serializeBriefDraft(draftState);
    if (incomingKey === lastDraftKeyRef.current) return;
    lastDraftKeyRef.current = incomingKey;
    setTitle(draftState?.title ?? "");
    setCourtName(draftState?.courtName ?? "");
    setForumLevel(draftState?.forumLevel ?? null);
    setSelectedMatter(draftState?.selectedMatter ?? null);
    setBriefText(draftState?.briefText ?? "");
    setUploadedBriefName(draftState?.uploadedBriefName ?? null);
  }, [draftState]);

  // Persist local draft edits upward into transientWorkspace.formDrafts.
  useEffect(() => {
    const nextKey = serializeBriefDraft(currentDraft);
    if (nextKey === lastDraftKeyRef.current) return;
    lastDraftKeyRef.current = nextKey;
    onDraftChangeRef.current?.(nextKey ? currentDraft : null);
  }, [currentDraft]);

  const clearPersistedDraftOnly = () => {
    lastDraftKeyRef.current = "";
    onDraftChangeRef.current?.(null);
  };

  const resetForm = () => {
    lastDraftKeyRef.current = "";
    setTitle("");
    setCourtName("");
    setForumLevel(null);
    setSelectedMatter(null);
    setBriefText("");
    setUploadedBriefName(null);
    setError(null);
    setReport(null);
    onDraftChangeRef.current?.(null);
  };

  const briefJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume: asyncJobs ? { kind: "brief_analysis" } : undefined,
    onCompleted: (done) => {
      if (done.result) {
        try {
          setReport(decodeBriefAnalysisReport(done.result));
          setResultTab("signals");
          clearPersistedDraftOnly();
          toast.show("Opposing brief audit completed.", "success");
        } catch (err) {
          setError(readFailure(err).message);
        }
      }
    },
  });

  const auditing = busy || briefJob.submitting || briefJob.isActive;
  const hasAnyFormInput = !isBriefDraftEmpty(currentDraft);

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
      clearPersistedDraftOnly();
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
            matterMetaEpochRef.current += 1;
            setSelectedMatter(null);
            setCourtName("");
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
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <StatusMarker status="verified" label={uploadedBriefName} />
            </View>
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
              testID="brief-clear-results"
              label="Clear Results"
              variant="outline"
              onPress={() => setReport(null)}
            />
          ) : null}
          {hasAnyFormInput && !auditing ? (
            <ActionChip
              testID="brief-reset-form"
              label="Reset Form"
              icon="close-outline"
              variant="ghost"
              onPress={resetForm}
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
          matterMetaEpochRef.current += 1;
          const epoch = matterMetaEpochRef.current;
          setSelectedMatter({
            id: opt.id,
            title: opt.title,
            subtitle: opt.subtitle ?? "",
          });
          setCourtName(opt.data?.court_name ?? "");
          setForumLevel(null);
          if (parity) {
            void parity
              .matterExtendedMeta(opt.id)
              .then((meta) => {
                if (matterMetaEpochRef.current === epoch) {
                  setForumLevel(meta.forum_level ?? null);
                }
              })
              .catch(() => {});
          }
        }}
        onClear={() => {
          matterMetaEpochRef.current += 1;
          setSelectedMatter(null);
          setCourtName("");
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
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { fontSize: 15, flex: 1, minWidth: 0 },
                      ]}
                    >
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
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text style={[styles.mono, { flex: 1, minWidth: 0 }]}>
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
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { fontSize: 15, flex: 1, minWidth: 0 },
                      ]}
                    >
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
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { fontSize: 15, flex: 1, minWidth: 0 },
                      ]}
                    >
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
  onOpenTab,
  onStartTour,
}: {
  repo: WorkflowsSpacesAdminRepository;
  onNavigate: (destination: WorkspaceDestination) => void;
  onOpenTab?: (tab: ProductGuideCoreTab) => void;
  onStartTour?: () => void;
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
    if (searchBusy) return;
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

      {onStartTour ? (
        <NativeButton
          testID="guide-start-tour"
          label="Start interactive app tour"
          secondary
          onPress={onStartTour}
        />
      ) : null}

      <SearchBar
        value={query}
        onChangeText={setQuery}
        onSubmit={runSearch}
        onClear={() => {
          setQuery("");
          setSearchResult(null);
          setSearchError(null);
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
              const coreTab = dest ? null : mapGuideHrefToCoreTab(item.href);
              const handleOpen = dest
                ? () => onNavigate(dest)
                : coreTab && onOpenTab
                  ? () => onOpenTab(coreTab)
                  : undefined;
              return (
                <SurfaceCard
                  key={`${item.kind}-${item.id}`}
                  testID={`product-guide-result-${item.id}`}
                  onPress={handleOpen}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { fontSize: 15, flex: 1, minWidth: 0 },
                      ]}
                    >
                      {item.title}
                    </Text>
                    <StatusMarker
                      status={item.kind === "command" ? "info" : "neutral"}
                      label={item.kind === "command" ? "Command" : "Guide"}
                    />
                  </View>
                  <Text style={styles.body}>{item.summary}</Text>
                  {handleOpen ? (
                    <Text style={[styles.muted, { color: colors.brand }]}>
                      Tap to open in CaseOps Mobile
                    </Text>
                  ) : coreTab ? (
                    <Text style={styles.muted}>
                      Available on the {formatEnumLabel(coreTab)} tab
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

function DetailFactRow({ label, value }: { label: string; value: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 12,
        minWidth: 0,
      }}
    >
      <Text style={[styles.muted, { flexShrink: 0 }]}>{label}</Text>
      <Text
        style={[
          styles.body,
          {
            flex: 1,
            minWidth: 0,
            textAlign: "right",
            fontFamily: fonts.sansMedium,
            fontSize: 14,
          },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

function PillTag({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "brand" | "warning" | "danger";
}) {
  const bg =
    tone === "brand"
      ? colors.tonal
      : tone === "warning"
        ? colors.warningSurface
        : tone === "danger"
          ? colors.dangerSurface
          : colors.surfaceMuted;
  const fg =
    tone === "brand"
      ? colors.brand
      : tone === "warning"
        ? colors.warning
        : tone === "danger"
          ? colors.danger
          : colors.inkSecondary;
  return (
    <View
      style={{
        backgroundColor: bg,
        borderRadius: radii.pill,
        paddingHorizontal: 9,
        paddingVertical: 3,
        alignSelf: "flex-start",
        maxWidth: "100%",
      }}
    >
      <Text
        style={{
          color: fg,
          fontFamily: fonts.sansSemiBold,
          fontSize: 12,
          lineHeight: 16,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

function EmployeeDetailSheet({
  visible,
  employee,
  repo,
  canOffboard,
  onClose,
  onEdit,
  onResetPassword,
  onOffboard,
}: {
  visible: boolean;
  employee: AdminEmployeeRecord | null;
  repo: WorkflowsSpacesAdminRepository;
  canOffboard: boolean;
  onClose: () => void;
  onEdit: (emp: AdminEmployeeRecord) => void;
  onResetPassword: (emp: AdminEmployeeRecord) => void;
  onOffboard: (emp: AdminEmployeeRecord) => void;
}) {
  const [section, setSection] = useState<"profile" | "access" | "audit">(
    "profile",
  );
  const [accessState, setAccessState] = useState<{
    status: "idle" | "loading" | "ready" | "error";
    data?: AdminEmployeeMatterAccessResponse;
    error?: string;
  }>({ status: "idle" });
  const [auditState, setAuditState] = useState<{
    status: "idle" | "loading" | "ready" | "error";
    data?: AdminEmployeeAuditResponse;
    error?: string;
  }>({ status: "idle" });

  const membershipId = employee?.membership_id ?? null;

  useEffect(() => {
    if (!visible || !membershipId) {
      setSection("profile");
      setAccessState({ status: "idle" });
      setAuditState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setAccessState({ status: "loading" });
    setAuditState({ status: "loading" });
    void repo
      .getEmployeeMatterAccess(membershipId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setAccessState({ status: "ready", data });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAccessState({ status: "error", error: readFailure(err).message });
        }
      });
    void repo
      .getEmployeeAudit(membershipId, 50, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setAuditState({ status: "ready", data });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAuditState({ status: "error", error: readFailure(err).message });
        }
      });
    return () => controller.abort();
  }, [visible, membershipId, repo]);

  if (!employee) return null;

  const teams =
    accessState.data && accessState.data.teams.length > 0
      ? accessState.data.teams
      : employee.teams;
  const matters = accessState.data?.matters ?? [];
  const directGrants = matters.filter((m) => m.has_grant).length;
  const teamDerived = matters.filter((m) =>
    m.team_sources.some(
      (s) => s.source_type === "team" || s.source_type === "primary_team",
    ),
  ).length;
  const walledCount = matters.filter((m) => m.is_walled).length;
  const auditEvents = auditState.data?.events ?? [];

  return (
    <SheetModal
      testID="admin-employee-detail-sheet"
      visible={visible}
      title={employee.full_name}
      subtitle={employee.email}
      onClose={onClose}
    >
      <HorizontalTabStrip
        tabs={[
          { value: "profile" as const, label: "Profile" },
          {
            value: "access" as const,
            label: "Matter Access",
            count: accessState.status === "ready" ? matters.length : undefined,
          },
          {
            value: "audit" as const,
            label: "Activity",
            count: auditState.status === "ready" ? auditEvents.length : undefined,
          },
        ]}
        value={section}
        onChange={setSection}
      />

      {section === "profile" ? (
        <View style={{ gap: 12 }}>
          <SurfaceCard>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <Text
                style={[styles.sectionLabel, { flex: 1, minWidth: 0 }]}
              >
                Directory Profile
              </Text>
              <StatusMarker status={employee.employment_status} />
            </View>
            <DetailFactRow
              label="Role"
              value={
                employee.custom_role_name
                  ? `${formatEnumLabel(employee.role)} (${employee.custom_role_name})`
                  : formatEnumLabel(employee.role)
              }
            />
            <DetailFactRow
              label="Department"
              value={employee.department || "Unassigned"}
            />
            <DetailFactRow
              label="Designation"
              value={employee.designation || "Not set"}
            />
            <DetailFactRow
              label="Mobile"
              value={employee.mobile || "Not set"}
            />
            <DetailFactRow
              label="Employee Code"
              value={employee.employee_code || "Not set"}
            />
            <DetailFactRow
              label="Manager"
              value={employee.manager_name || "Not assigned"}
            />
            <DetailFactRow
              label="Joined On"
              value={
                employee.joined_on
                  ? formatShortDate(employee.joined_on)
                  : "Not recorded"
              }
            />
            <DetailFactRow
              label="Last Login"
              value={
                employee.last_login_at
                  ? formatShortDate(employee.last_login_at)
                  : "Not recorded"
              }
            />
            <DetailFactRow
              label="Created"
              value={
                employee.created_at
                  ? formatShortDate(employee.created_at)
                  : "Not recorded"
              }
            />
          </SurfaceCard>

          <SurfaceCard>
            <Text style={styles.sectionLabel}>Assigned Teams</Text>
            {teams.length === 0 ? (
              <Text style={styles.muted}>No teams assigned.</Text>
            ) : (
              <View style={styles.row}>
                {teams.map((tm) => (
                  <PillTag
                    key={tm.team_id}
                    tone={tm.is_lead ? "brand" : "neutral"}
                    label={`${tm.team_name}${tm.is_lead ? " · Leader" : ""}${!tm.is_active ? " · Inactive" : ""}`}
                  />
                ))}
              </View>
            )}
          </SurfaceCard>

          <View style={styles.row}>
            <ActionChip
              testID="admin-detail-edit-employee"
              label="Edit Employee"
              icon="create-outline"
              variant="primary"
              onPress={() => onEdit(employee)}
            />
            <ActionChip
              label="Password Reset"
              icon="lock-closed-outline"
              variant="outline"
              onPress={() => onResetPassword(employee)}
            />
            {canOffboard ? (
              <ActionChip
                testID="admin-detail-offboard-employee"
                label="Offboard"
                icon="log-out-outline"
                variant="danger"
                onPress={() => onOffboard(employee)}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {section === "access" ? (
        <View style={{ gap: 10 }}>
          {accessState.status === "loading" ? (
            <Text style={styles.muted}>Loading matter access…</Text>
          ) : accessState.status === "error" ? (
            <InlineBanner
              tone="danger"
              message={accessState.error || "Could not load matter access."}
            />
          ) : (
            <>
              <CounterStrip
                items={[
                  {
                    key: "grants",
                    label: "Direct Grants",
                    value: String(directGrants),
                  },
                  {
                    key: "team",
                    label: "Via Teams",
                    value: String(teamDerived),
                    tone: "info",
                  },
                  {
                    key: "walled",
                    label: "Walled",
                    value: String(walledCount),
                    tone: walledCount > 0 ? "warning" : "default",
                  },
                ]}
              />
              {matters.length === 0 ? (
                <Empty
                  title="No matters recorded"
                  message="No workspace matters were found for this employee."
                />
              ) : (
                matters.slice(0, 40).map((row) => (
                  <SurfaceCard key={row.matter_id}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.heading, { fontSize: 14.5 }]}>
                          {row.matter_code} · {row.matter_title}
                        </Text>
                      </View>
                      <StatusMarker
                        status={
                          row.is_walled
                            ? "warning"
                            : row.restricted_access
                              ? "info"
                              : "active"
                        }
                        label={
                          row.is_walled
                            ? "Walled"
                            : row.restricted_access
                              ? "Restricted"
                              : "Open"
                        }
                      />
                    </View>
                    <View style={styles.row}>
                      {!row.is_walled && row.effective_access_level ? (
                        <PillTag
                          tone="brand"
                          label={`Effective: ${formatEnumLabel(row.effective_access_level)}`}
                        />
                      ) : null}
                      {row.is_assignee ? <PillTag label="Assignee" /> : null}
                      {row.has_grant && !row.is_walled ? (
                        <PillTag
                          tone="brand"
                          label={
                            row.direct_access_level
                              ? `Direct (${formatEnumLabel(row.direct_access_level)})`
                              : "Direct Grant"
                          }
                        />
                      ) : null}
                      {!row.is_walled
                        ? row.team_sources
                            .filter(
                              (s) =>
                                s.source_type === "team" ||
                                s.source_type === "primary_team",
                            )
                            .map((s, idx) => (
                              <PillTag
                                key={`${s.source_type}-${s.team_id ?? s.team_name ?? idx}`}
                                label={`Via ${s.team_name || "Team"} (${formatEnumLabel(s.access_level)})`}
                              />
                            ))
                        : null}
                    </View>
                  </SurfaceCard>
                ))
              )}
            </>
          )}
        </View>
      ) : null}

      {section === "audit" ? (
        <View style={{ gap: 10 }}>
          {auditState.status === "loading" ? (
            <Text style={styles.muted}>Loading audit history…</Text>
          ) : auditState.status === "error" ? (
            <InlineBanner
              tone="danger"
              message={auditState.error || "Could not load audit activity."}
            />
          ) : auditEvents.length === 0 ? (
            <Empty
              title="No audit activity yet"
              message="Directory updates, setup links, and lifecycle events will appear here."
            />
          ) : (
            auditEvents.slice(0, 30).map((ev) => (
              <SurfaceCard key={ev.id}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <Text
                    style={[
                      styles.heading,
                      { fontSize: 14.5, flex: 1, minWidth: 0 },
                    ]}
                  >
                    {formatAuditActionLabel(ev.action)}
                  </Text>
                  <StatusMarker status={ev.result} />
                </View>
                <Text style={styles.muted}>
                  {ev.actor_label || "System"} ·{" "}
                  {formatShortDate(ev.created_at)}
                </Text>
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}
    </SheetModal>
  );
}

function EditEmployeeSheet({
  visible,
  employee,
  actorRole,
  actorMembershipId,
  repo,
  onClose,
  onSaved,
  onBusyChange,
}: {
  visible: boolean;
  employee: AdminEmployeeRecord | null;
  actorRole?: string;
  actorMembershipId?: string;
  repo: WorkflowsSpacesAdminRepository;
  onClose: () => void;
  onSaved: (updated: AdminEmployeeRecord) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [mobile, setMobile] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [joinedOn, setJoinedOn] = useState("");
  const [role, setRole] = useState<AssignableEmployeeRole>("member");
  const [employmentStatus, setEmploymentStatus] =
    useState<EmployeeEmploymentStatus>("active");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onBusyChange?.(visible && busy);
    return () => {
      onBusyChange?.(false);
    };
  }, [visible, busy, onBusyChange]);

  useEffect(() => {
    if (!visible || !employee) return;
    setFullName(employee.full_name);
    setDepartment(employee.department ?? "");
    setDesignation(employee.designation ?? "");
    setMobile(employee.mobile ?? "");
    setEmployeeCode(employee.employee_code ?? "");
    setJoinedOn(employee.joined_on ?? "");
    const safeRole: AssignableEmployeeRole =
      employee.role === "admin" ||
      employee.role === "partner" ||
      employee.role === "member" ||
      employee.role === "paralegal" ||
      employee.role === "viewer"
        ? employee.role
        : "member";
    setRole(safeRole);
    const safeStatus: EmployeeEmploymentStatus =
      employee.employment_status === "invited" ||
      employee.employment_status === "active" ||
      employee.employment_status === "inactive"
        ? employee.employment_status
        : "active";
    setEmploymentStatus(safeStatus);
    setError(null);
  }, [visible, employee]);

  if (!employee) return null;

  const isOwnerActor = actorRole === "owner";
  const isTargetOwner = employee.role === "owner";
  const isSelf = Boolean(
    actorMembershipId && actorMembershipId === employee.membership_id,
  );
  const canEditRoleAndStatus = isOwnerActor && !isTargetOwner;

  const statusChoices = isSelf
    ? EDIT_EMPLOYMENT_STATUS_OPTIONS.filter((opt) => opt.value !== "inactive")
    : EDIT_EMPLOYMENT_STATUS_OPTIONS;

  const submitSave = async () => {
    if (busy) return;
    if (fullName.trim().length < 2) {
      setError("Employee name must be at least 2 characters.");
      return;
    }
    const trimmedJoined = joinedOn.trim();
    let validatedJoinedOn = "";
    if (trimmedJoined) {
      try {
        validatedJoinedOn = dateOnly(trimmedJoined);
      } catch {
        setError("Enter a valid Joined On date in YYYY-MM-DD format.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await repo.updateEmployee(employee.membership_id, {
        full_name: fullName.trim(),
        department,
        designation,
        mobile,
        employee_code: employeeCode,
        joined_on: validatedJoinedOn,
        role: canEditRoleAndStatus ? role : undefined,
        employment_status: canEditRoleAndStatus ? employmentStatus : undefined,
        actorRole: actorRole ?? null,
        targetRole: employee.role,
        current: employee,
      });
      toast.show("Employee profile updated.", "success");
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(mutationFailureMessage(err, "Could not update employee."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal
      testID="admin-employee-edit-sheet"
      visible={visible}
      title="Edit Employee"
      subtitle={employee.email}
      closeDisabled={busy}
      onClose={() => !busy && onClose()}
    >
      {error ? <InlineBanner tone="danger" message={error} /> : null}

      <FocusedInput
        testID="admin-edit-emp-name"
        label="Full Name"
        value={fullName}
        onChangeText={setFullName}
        placeholder="Full name"
      />
      <FocusedInput
        testID="admin-edit-emp-department"
        label="Department (optional)"
        value={department}
        onChangeText={setDepartment}
        placeholder="e.g. Litigation"
      />
      <FocusedInput
        testID="admin-edit-emp-designation"
        label="Designation / Title (optional)"
        value={designation}
        onChangeText={setDesignation}
        placeholder="e.g. Senior Associate"
      />
      <FocusedInput
        testID="admin-edit-emp-mobile"
        label="Mobile (optional)"
        value={mobile}
        onChangeText={setMobile}
        placeholder="+91 98765 43210"
      />
      <FocusedInput
        testID="admin-edit-emp-code"
        label="Employee Code (optional)"
        value={employeeCode}
        onChangeText={setEmployeeCode}
        placeholder="e.g. EMP-104"
      />
      <FocusedInput
        testID="admin-edit-emp-joined"
        label="Joined On (YYYY-MM-DD, optional)"
        value={joinedOn}
        onChangeText={setJoinedOn}
        placeholder="2025-04-01"
      />

      {canEditRoleAndStatus ? (
        <View style={{ gap: 10 }}>
          <Text style={styles.fieldLabel}>Role</Text>
          <FilterChipRow<AssignableEmployeeRole>
            testID="admin-edit-emp-role"
            accessibilityLabel="Employee Role"
            options={ASSIGNABLE_ROLE_OPTIONS}
            value={role}
            onChange={setRole}
            disabled={busy}
          />
          <Text style={styles.fieldLabel}>Employment Status</Text>
          <FilterChipRow<EmployeeEmploymentStatus>
            testID="admin-edit-emp-status"
            accessibilityLabel="Employment Status"
            options={statusChoices}
            value={employmentStatus}
            onChange={setEmploymentStatus}
            disabled={busy}
          />
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <InlineBanner
            tone="info"
            message={
              isTargetOwner
                ? "Owner role and employment status cannot be changed here. Profile details can still be updated."
                : "Only firm owners can change employee role or employment status. Your profile edits will be saved without altering role or status."
            }
          />
          <SurfaceCard>
            <DetailFactRow
              label="Current Role"
              value={formatEnumLabel(employee.role)}
            />
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <Text style={[styles.muted, { flex: 1, minWidth: 0 }]}>
                Current Status
              </Text>
              <StatusMarker status={employee.employment_status} />
            </View>
          </SurfaceCard>
        </View>
      )}

      <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
        <ActionChip
          testID="admin-edit-emp-cancel"
          label="Cancel"
          variant="outline"
          disabled={busy}
          onPress={onClose}
        />
        <ActionChip
          testID="admin-edit-emp-save"
          label={busy ? "Saving…" : "Save Changes"}
          icon="checkmark-outline"
          variant="primary"
          disabled={busy}
          onPress={() => void submitSave()}
        />
      </View>
    </SheetModal>
  );
}

function OffboardEmployeeSheet({
  visible,
  employee,
  knownEmployees,
  repo,
  onClose,
  onCommitted,
  onBusyChange,
}: {
  visible: boolean;
  employee: AdminEmployeeRecord | null;
  knownEmployees: AdminEmployeeRecord[];
  repo: WorkflowsSpacesAdminRepository;
  onClose: () => void;
  onCommitted: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [candidates, setCandidates] = useState<AdminEmployeeRecord[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState("");
  const [replacementId, setReplacementId] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [preview, setPreview] =
    useState<AdminEmployeeOffboardingPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const knownEmployeesRef = useRef(knownEmployees);
  knownEmployeesRef.current = knownEmployees;

  const targetId = employee?.membership_id ?? null;
  const sheetBusy = previewBusy || commitBusy;

  useEffect(() => {
    onBusyChange?.(visible && sheetBusy);
    return () => {
      onBusyChange?.(false);
    };
  }, [visible, sheetBusy, onBusyChange]);

  useEffect(() => {
    if (!visible || !targetId) {
      setCandidateSearch("");
      setReplacementId("");
      setNotes("");
      setPreview(null);
      setConfirmed(false);
      setError(null);
      return;
    }
    const filterValid = (list: AdminEmployeeRecord[]) =>
      list.filter(
        (cand) =>
          cand.membership_id !== targetId &&
          cand.membership_active &&
          cand.user_active &&
          cand.employment_status !== "inactive",
      );

    const initial = filterValid(knownEmployeesRef.current);
    setCandidates(initial);
    setReplacementId(initial[0]?.membership_id ?? "");

    const controller = new AbortController();
    setLoadingCandidates(true);
    void repo
      .employees({ status: "active" }, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        const valid = filterValid(list);
        setCandidates(valid);
        setReplacementId((prev) =>
          prev && valid.some((c) => c.membership_id === prev)
            ? prev
            : valid[0]?.membership_id ?? "",
        );
      })
      .catch(() => {
        // Retain knownEmployees fallback if full directory refresh fails
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingCandidates(false);
      });
    return () => controller.abort();
  }, [visible, targetId, repo]);

  if (!employee) return null;

  const busy = previewBusy || commitBusy;
  const searchNeedle = candidateSearch.trim().toLowerCase();
  const filteredCandidates = candidates.filter((cand) => {
    if (!searchNeedle) return true;
    return `${cand.full_name} ${cand.email} ${cand.department ?? ""}`
      .toLowerCase()
      .includes(searchNeedle);
  });

  const handlePreview = async () => {
    if (!replacementId || busy) return;
    setPreviewBusy(true);
    setError(null);
    setConfirmed(false);
    try {
      const result = await repo.previewEmployeeOffboarding(
        employee.membership_id,
        {
          reassign_to_membership_id: replacementId,
          notes: notes.trim() || null,
        },
      );
      setPreview(result);
      if (result.can_commit) {
        toast.show("Offboarding preview ready.", "success");
      } else {
        toast.show("Resolve blockers before committing offboarding.", "error");
      }
    } catch (err) {
      setError(
        mutationFailureMessage(err, "Could not preview offboarding impact."),
      );
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || !preview.can_commit || !replacementId || !confirmed || busy) {
      return;
    }
    setCommitBusy(true);
    setError(null);
    try {
      await repo.commitEmployeeOffboarding(employee.membership_id, {
        reassign_to_membership_id: replacementId,
        deactivate: true,
        revoke_sessions: true,
        notes: notes.trim() || null,
      });
      toast.show(
        `${employee.full_name} offboarded and supported work reassigned.`,
        "success",
      );
      onCommitted();
      onClose();
    } catch (err) {
      setError(
        mutationFailureMessage(err, "Could not commit employee offboarding."),
      );
    } finally {
      setCommitBusy(false);
    }
  };

  const previewMatchesSelection =
    Boolean(preview) &&
    preview?.reassign_to?.membership_id === replacementId;
  const canCommit =
    Boolean(preview?.can_commit) &&
    previewMatchesSelection &&
    confirmed &&
    !busy;

  return (
    <SheetModal
      testID="admin-employee-offboard-sheet"
      visible={visible}
      title={`Offboard ${employee.full_name}`}
      subtitle="Step 1: Choose replacement & preview impact · Step 2: Confirm & commit"
      closeDisabled={busy}
      onClose={() => !busy && onClose()}
    >
      {error ? <InlineBanner tone="danger" message={error} /> : null}

      <SurfaceCard>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 8,
            minWidth: 0,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.heading, { fontSize: 15 }]}>
              {employee.full_name}
            </Text>
            <Text style={styles.muted}>
              {employee.email} · {formatEnumLabel(employee.role)}
            </Text>
          </View>
          <StatusMarker status={employee.employment_status} />
        </View>
      </SurfaceCard>

      <Text style={styles.fieldLabel}>1. Select Replacement Owner</Text>
      {candidates.length > 5 ? (
        <SearchBar
          testID="admin-offboard-candidate-search"
          value={candidateSearch}
          onChangeText={setCandidateSearch}
          onClear={() => setCandidateSearch("")}
          placeholder="Filter active colleagues..."
        />
      ) : null}

      {loadingCandidates && candidates.length === 0 ? (
        <Text style={styles.muted}>Loading active colleagues…</Text>
      ) : filteredCandidates.length === 0 ? (
        <InlineBanner
          tone="warning"
          message="No active replacement employee available."
        />
      ) : (
        <View style={{ gap: 6 }}>
          {filteredCandidates.slice(0, 12).map((cand) => {
            const selected = cand.membership_id === replacementId;
            return (
              <Pressable
                key={cand.membership_id}
                testID={`admin-offboard-replacement-${cand.membership_id}`}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: busy }}
                disabled={busy}
                onPress={() => {
                  setReplacementId(cand.membership_id);
                  setPreview(null);
                  setConfirmed(false);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  padding: 11,
                  borderRadius: radii.md,
                  borderWidth: 1,
                  borderColor: selected ? colors.brand : colors.line,
                  backgroundColor: selected ? colors.tonal : colors.surface,
                  minWidth: 0,
                }}
              >
                <View
                  style={[
                    styles.radioOuter,
                    selected ? styles.radioOuterSelected : null,
                  ]}
                >
                  {selected ? <View style={styles.radioInner} /> : null}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[
                      styles.body,
                      { fontFamily: fonts.sansSemiBold, fontSize: 14 },
                    ]}
                  >
                    {cand.full_name}
                  </Text>
                  <Text style={styles.muted}>
                    {cand.email} · {formatEnumLabel(cand.role)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      <FocusedInput
        testID="admin-offboard-notes"
        label="Offboarding Notes (optional)"
        value={notes}
        onChangeText={(text) => {
          setNotes(text);
          setPreview(null);
          setConfirmed(false);
        }}
        placeholder="Reason or handover summary..."
        multiline
        minHeight={68}
      />

      <View style={styles.row}>
        <ActionChip
          testID="admin-offboard-preview-btn"
          label={previewBusy ? "Previewing…" : "Preview Impact"}
          icon="refresh-outline"
          variant="primary"
          disabled={!replacementId || busy}
          onPress={() => void handlePreview()}
        />
      </View>

      {preview ? (
        <View style={{ gap: 10 }} testID="admin-offboard-preview-panel">
          <SectionRule title="2. Offboarding Impact Preview" />
          <CounterStrip
            items={[
              {
                key: "supported",
                label: "Reassigned",
                value: String(preview.supported_objects.length),
                tone: preview.can_commit ? "success" : "default",
              },
              {
                key: "unsupported",
                label: "Audit Only",
                value: String(preview.unsupported_objects.length),
              },
              {
                key: "blockers",
                label: "Blockers",
                value: String(preview.blockers.length),
                tone: preview.blockers.length > 0 ? "danger" : "success",
              },
            ]}
          />

          {preview.blockers.length > 0 ? (
            <InlineBanner
              tone="danger"
              message={preview.blockers.join(" ")}
            />
          ) : null}

          {preview.supported_objects.length > 0 ? (
            <SurfaceCard>
              <Text style={styles.sectionLabel}>
                Work to Reassign ({preview.supported_objects.length})
              </Text>
              {preview.supported_objects.slice(0, 15).map((obj) => (
                <View key={`${obj.object_type}-${obj.id}`} style={{ gap: 2 }}>
                  <Text
                    style={[
                      styles.body,
                      { fontFamily: fonts.sansMedium, fontSize: 14 },
                    ]}
                  >
                    {obj.label}
                  </Text>
                  <Text style={styles.muted}>
                    {formatEnumLabel(obj.object_type)} · {obj.relation}
                  </Text>
                </View>
              ))}
            </SurfaceCard>
          ) : (
            <InlineBanner
              tone="info"
              message="No active matters, tasks, or team memberships require reassignment."
            />
          )}

          {preview.unsupported_objects.length > 0 ? (
            <SurfaceCard>
              <Text style={styles.sectionLabel}>
                Historical Records Remaining in Audit (
                {preview.unsupported_objects.length})
              </Text>
              {preview.unsupported_objects.slice(0, 10).map((obj) => (
                <Text
                  key={`${obj.object_type}-${obj.id}`}
                  style={styles.muted}
                >
                  {obj.label} ({formatEnumLabel(obj.object_type)})
                </Text>
              ))}
            </SurfaceCard>
          ) : null}

          <SurfaceCard>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                minWidth: 0,
                minHeight: target,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
                  Confirm Offboarding
                </Text>
                <Text style={styles.muted}>
                  Deactivate account, revoke active sessions, and transfer
                  supported work to{" "}
                  {preview.reassign_to?.full_name || "selected colleague"}.
                </Text>
              </View>
              <Switch
                testID="admin-offboard-confirm-switch"
                accessibilityLabel="Confirm employee offboarding and session revocation"
                accessibilityState={{
                  checked: confirmed,
                  disabled: !preview.can_commit || busy,
                }}
                value={confirmed}
                disabled={!preview.can_commit || busy}
                onValueChange={setConfirmed}
              />
            </View>
          </SurfaceCard>
        </View>
      ) : null}

      <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
        <ActionChip
          testID="admin-offboard-emp-cancel"
          label="Cancel"
          variant="outline"
          disabled={busy}
          onPress={onClose}
        />
        <ActionChip
          testID="admin-offboard-commit-btn"
          label={commitBusy ? "Offboarding…" : "Commit Offboarding"}
          icon="log-out-outline"
          variant="dangerSolid"
          disabled={!canCommit}
          onPress={() => void handleCommit()}
        />
      </View>
    </SheetModal>
  );
}

function EditTeamSheet({
  visible,
  team,
  repo,
  onClose,
  onSaved,
  onBusyChange,
}: {
  visible: boolean;
  team: AdminTeamRecord | null;
  repo: WorkflowsSpacesAdminRepository;
  onClose: () => void;
  onSaved: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [kind, setKind] = useState<TeamKind>("team");
  const [department, setDepartment] = useState("");
  const [practiceArea, setPracticeArea] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onBusyChange?.(visible && busy);
    return () => {
      onBusyChange?.(false);
    };
  }, [visible, busy, onBusyChange]);

  useEffect(() => {
    if (!visible || !team) return;
    setName(team.name);
    setSlug(team.slug);
    const safeKind: TeamKind =
      team.kind === "department" || team.kind === "practice_area"
        ? team.kind
        : "team";
    setKind(safeKind);
    setDepartment(team.department ?? "");
    setPracticeArea(team.practice_area ?? "");
    setDescription(team.description ?? "");
    setIsActive(team.is_active);
    setError(null);
  }, [visible, team]);

  if (!team) return null;

  const submitSave = async () => {
    if (busy) return;
    if (name.trim().length < 2 || slug.trim().length < 2) {
      setError("Enter a team name and lowercase hyphenated slug.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await repo.updateTeam(team.id, {
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        kind,
        department: department.trim(),
        practice_area: practiceArea.trim(),
        description: description.trim(),
        is_active: isActive,
      });
      toast.show("Team updated.", "success");
      onSaved();
      onClose();
    } catch (err) {
      setError(mutationFailureMessage(err, "Could not update team."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal
      testID="admin-team-edit-sheet"
      visible={visible}
      title="Edit Team"
      subtitle={team.name}
      closeDisabled={busy}
      onClose={() => !busy && onClose()}
    >
      {error ? <InlineBanner tone="danger" message={error} /> : null}
      <FocusedInput
        testID="admin-edit-team-name"
        label="Team Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Delhi Litigation Desk"
      />
      <FocusedInput
        testID="admin-edit-team-slug"
        label="Slug"
        value={slug}
        onChangeText={setSlug}
        placeholder="e.g. delhi-litigation"
      />
      <Text style={styles.fieldLabel}>Kind</Text>
      <FilterChipRow<TeamKind>
        testID="admin-edit-team-kind"
        accessibilityLabel="Team Kind"
        options={TEAM_KIND_OPTIONS}
        value={kind}
        onChange={setKind}
        disabled={busy}
      />
      <FocusedInput
        testID="admin-edit-team-department"
        label="Department (optional)"
        value={department}
        onChangeText={setDepartment}
        placeholder="e.g. Dispute Resolution"
      />
      <FocusedInput
        testID="admin-edit-team-practice-area"
        label="Practice Area (optional)"
        value={practiceArea}
        onChangeText={setPracticeArea}
        placeholder="e.g. Commercial Litigation"
      />
      <FocusedInput
        testID="admin-edit-team-description"
        label="Description (optional)"
        value={description}
        onChangeText={setDescription}
        placeholder="Practice scope and responsibilities..."
        multiline
        minHeight={72}
      />
      <SurfaceCard>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            minWidth: 0,
            minHeight: target,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
              Active Team
            </Text>
            <Text style={styles.muted}>
              Inactive teams do not grant matter access
            </Text>
          </View>
          <Switch
            testID="admin-edit-team-active-switch"
            accessibilityLabel="Active Team"
            accessibilityState={{ checked: isActive, disabled: busy }}
            value={isActive}
            disabled={busy}
            onValueChange={setIsActive}
          />
        </View>
      </SurfaceCard>
      <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
        <ActionChip
          testID="admin-edit-team-cancel"
          label="Cancel"
          variant="outline"
          disabled={busy}
          onPress={onClose}
        />
        <ActionChip
          testID="admin-edit-team-save"
          label={busy ? "Saving…" : "Save Changes"}
          icon="checkmark-outline"
          variant="primary"
          disabled={busy}
          onPress={() => void submitSave()}
        />
      </View>
    </SheetModal>
  );
}

function DeleteTeamSheet({
  visible,
  team,
  otherActiveTeams,
  repo,
  onClose,
  onChanged,
  onDeleted,
  onBusyChange,
}: {
  visible: boolean;
  team: AdminTeamRecord | null;
  otherActiveTeams: AdminTeamRecord[];
  repo: WorkflowsSpacesAdminRepository;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: (teamId: string) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [impact, setImpact] = useState<AdminTeamDeletionImpact | null>(null);
  const [loading, setLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState<string>("__firm_wide__");
  const [reassignBusy, setReassignBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const teamId = team?.id ?? null;
  const sheetBusy = reassignBusy || deleteBusy;

  useEffect(() => {
    onBusyChange?.(visible && sheetBusy);
    return () => {
      onBusyChange?.(false);
    };
  }, [visible, sheetBusy, onBusyChange]);

  const loadImpact = async (id: string, signal?: AbortSignal) => {
    setLoading(true);
    setImpactError(null);
    try {
      const res = await repo.getTeamDeletionImpact(id, signal);
      if (!signal?.aborted) setImpact(res);
    } catch (err) {
      if (!signal?.aborted) {
        setImpactError(
          readFailure(err).message || "Could not check deletion impact.",
        );
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !teamId) {
      setImpact(null);
      setImpactError(null);
      setReassignTarget("__firm_wide__");
      setConfirmed(false);
      setActionError(null);
      return;
    }
    const controller = new AbortController();
    void loadImpact(teamId, controller.signal);
    return () => controller.abort();
  }, [visible, teamId, repo]);

  if (!team) return null;

  const busy = reassignBusy || deleteBusy;
  const needsReassign = Boolean(
    impact &&
      impact.scoped_matter_count > 0 &&
      impact.blocked_by.includes("scoped_matters"),
  );

  const handleReassign = async () => {
    if (busy) return;
    setReassignBusy(true);
    setActionError(null);
    try {
      const targetId =
        reassignTarget === "__firm_wide__" ? null : reassignTarget;
      const res = await repo.reassignTeamMatters(team.id, targetId);
      toast.show(
        `Reassigned ${res.reassigned_primary_matter_count} scoped matter(s).`,
        "success",
      );
      onChanged();
      await loadImpact(team.id);
    } catch (err) {
      setActionError(
        mutationFailureMessage(err, "Could not reassign team matters."),
      );
    } finally {
      setReassignBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!impact?.can_delete || !confirmed || busy) return;
    setDeleteBusy(true);
    setActionError(null);
    try {
      await repo.deleteTeam(team.id);
      toast.show(`Team "${team.name}" deleted.`, "success");
      onDeleted(team.id);
      onClose();
    } catch (err) {
      setActionError(mutationFailureMessage(err, "Could not delete team."));
      await loadImpact(team.id);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <SheetModal
      testID="admin-team-delete-sheet"
      visible={visible}
      title={`Delete "${team.name}"`}
      subtitle="Review deletion impact and reassign scoped matters before removing this team."
      closeDisabled={busy}
      onClose={() => !busy && onClose()}
    >
      {actionError ? <InlineBanner tone="danger" message={actionError} /> : null}

      {loading && !impact ? (
        <Text style={styles.muted}>Checking what this team controls…</Text>
      ) : impactError ? (
        <View style={{ gap: 8 }}>
          <InlineBanner tone="danger" message={impactError} />
          <ActionChip
            label="Check Again"
            icon="refresh-outline"
            variant="outline"
            onPress={() => void loadImpact(team.id)}
          />
        </View>
      ) : impact ? (
        <View style={{ gap: 12 }}>
          <CounterStrip
            items={[
              {
                key: "members",
                label: "Members",
                value: String(impact.member_count),
              },
              {
                key: "matters",
                label: "Scoped Matters",
                value: String(impact.scoped_matter_count),
                tone: needsReassign ? "danger" : "default",
              },
              {
                key: "walls",
                label: "Ethical Walls",
                value: String(impact.live_ethical_wall_count),
                tone:
                  impact.live_ethical_wall_count > 0 ? "danger" : "default",
              },
              {
                key: "grants",
                label: "Access Grants",
                value: String(impact.live_access_grant_count),
              },
            ]}
          />

          {impact.live_ethical_wall_count > 0 ? (
            <InlineBanner
              tone="danger"
              message={`${impact.live_ethical_wall_count} live ethical wall(s) exclude this team. Revoke them before deleting.`}
            />
          ) : null}

          {needsReassign ? (
            <SurfaceCard testID="admin-team-reassign-box">
              <InlineBanner
                tone="warning"
                message={`${impact.scoped_matter_count} matter(s) are scoped to this team while team scoping is enabled. Reassign them to another active team or firm-wide before deleting.`}
              />
              <Text style={styles.fieldLabel}>Reassign Matters To</Text>
              <View style={{ gap: 6 }}>
                {[
                  { id: "__firm_wide__", label: "Firm-wide (no team)" },
                  ...otherActiveTeams.map((other) => ({
                    id: other.id,
                    label: other.name,
                  })),
                ].map((opt) => {
                  const selected = reassignTarget === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      testID={`admin-team-reassign-opt-${opt.id}`}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, disabled: busy }}
                      disabled={busy}
                      onPress={() => setReassignTarget(opt.id)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        padding: 10,
                        borderRadius: radii.md,
                        borderWidth: 1,
                        borderColor: selected ? colors.brand : colors.line,
                        backgroundColor: selected
                          ? colors.tonal
                          : colors.surface,
                        minWidth: 0,
                      }}
                    >
                      <View
                        style={[
                          styles.radioOuter,
                          selected ? styles.radioOuterSelected : null,
                        ]}
                      >
                        {selected ? <View style={styles.radioInner} /> : null}
                      </View>
                      <Text
                        style={[
                          styles.body,
                          { flex: 1, minWidth: 0, fontSize: 14 },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.row}>
                <ActionChip
                  testID="admin-team-reassign-submit"
                  label={reassignBusy ? "Reassigning…" : "Reassign Matters"}
                  icon="briefcase-outline"
                  variant="primary"
                  disabled={busy}
                  onPress={() => void handleReassign()}
                />
              </View>
            </SurfaceCard>
          ) : null}

          {impact.can_delete ? (
            <SurfaceCard>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  minWidth: 0,
                  minHeight: target,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[styles.body, { fontFamily: fonts.sansSemiBold }]}
                  >
                    Confirm Permanent Deletion
                  </Text>
                  <Text style={styles.muted}>
                    Members will be removed from this team and team grants
                    revoked. This cannot be undone.
                  </Text>
                </View>
                <Switch
                  testID="admin-team-delete-confirm-switch"
                  accessibilityLabel="Confirm permanent team deletion"
                  accessibilityState={{ checked: confirmed, disabled: busy }}
                  value={confirmed}
                  disabled={busy}
                  onValueChange={setConfirmed}
                />
              </View>
            </SurfaceCard>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
        <ActionChip
          testID="admin-delete-team-cancel"
          label="Cancel"
          variant="outline"
          disabled={busy}
          onPress={onClose}
        />
        <ActionChip
          testID="admin-team-delete-confirm"
          label={deleteBusy ? "Deleting…" : "Delete Team"}
          icon="trash-outline"
          variant="dangerSolid"
          disabled={!impact?.can_delete || !confirmed || busy}
          onPress={() => void handleDelete()}
        />
      </View>
    </SheetModal>
  );
}

function TeamDetailSheet({
  visible,
  team,
  canManage,
  repo,
  onClose,
  onMutated,
  onOpenEdit,
  onOpenDelete,
  onBusyChange,
}: {
  visible: boolean;
  team: AdminTeamRecord | null;
  canManage: boolean;
  repo: WorkflowsSpacesAdminRepository;
  onClose: () => void;
  onMutated: () => void;
  onOpenEdit: (tm: AdminTeamRecord) => void;
  onOpenDelete: (tm: AdminTeamRecord) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [section, setSection] = useState<
    "overview" | "members" | "matters" | "activity"
  >("overview");
  const [detail, setDetail] = useState<AdminTeamDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);

  // Members & leader controls
  const [eligibleQuery, setEligibleQuery] = useState("");
  const debouncedEligibleQuery = useDebouncedValue(eligibleQuery, 200);
  const [eligibleMembers, setEligibleMembers] = useState<
    AdminTeamEligibleMember[]
  >([]);
  const [eligibleError, setEligibleError] = useState<string | null>(null);
  const [loadingEligible, setLoadingEligible] = useState(false);
  const [addAsLead, setAddAsLead] = useState(false);
  const [selectedLeaderId, setSelectedLeaderId] = useState<string>("");
  const [selectedLeaderLabel, setSelectedLeaderLabel] = useState<string | null>(
    null,
  );
  const [leaderPickerOpen, setLeaderPickerOpen] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  // Assignable matters controls
  const [assignQuery, setAssignQuery] = useState("");
  const debouncedAssignQuery = useDebouncedValue(assignQuery, 200);
  const [assignableMatters, setAssignableMatters] = useState<
    AdminTeamAssignableMatter[]
  >([]);
  const [assignableError, setAssignableError] = useState<string | null>(null);
  const [selectedMatterIds, setSelectedMatterIds] = useState<string[]>([]);
  const [assignAccessLevel, setAssignAccessLevel] =
    useState<TeamAccessLevel>("view");
  const [showAssignPanel, setShowAssignPanel] = useState(false);
  const [confirmRemoveMatterId, setConfirmRemoveMatterId] = useState<
    string | null
  >(null);

  const teamId = team?.id ?? null;

  useEffect(() => {
    onBusyChange?.(visible && mutating);
    return () => {
      onBusyChange?.(false);
    };
  }, [visible, mutating, onBusyChange]);

  const reloadDetail = async (id: string, signal?: AbortSignal) => {
    setLoading(true);
    setDetailError(null);
    try {
      const res = await repo.getTeamDetail(id, signal);
      if (!signal?.aborted) {
        setDetail(res);
        setSelectedLeaderId(res.team.leader_membership_id ?? "");
        setSelectedLeaderLabel(resolveTeamLeaderName(res.team));
      }
    } catch (err) {
      if (!signal?.aborted) {
        setDetailError(readFailure(err).message);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !teamId) {
      setSection("overview");
      setDetail(null);
      setDetailError(null);
      setSheetError(null);
      setEligibleQuery("");
      setEligibleMembers([]);
      setEligibleError(null);
      setAddAsLead(false);
      setSelectedLeaderId("");
      setSelectedLeaderLabel(null);
      setLeaderPickerOpen(false);
      setConfirmRemoveId(null);
      setShowAssignPanel(false);
      setAssignableError(null);
      setSelectedMatterIds([]);
      setAssignQuery("");
      setConfirmRemoveMatterId(null);
      return;
    }
    setSelectedLeaderId(team?.leader_membership_id ?? "");
    setSelectedLeaderLabel(team ? resolveTeamLeaderName(team) : null);
    setSheetError(null);
    setLeaderPickerOpen(false);
    setConfirmRemoveMatterId(null);
    const controller = new AbortController();
    void reloadDetail(teamId, controller.signal);
    return () => controller.abort();
  }, [visible, teamId, repo]);

  const effectiveTeam = detail?.team ?? team;
  const canManageMembers = Boolean(
    canManage ||
      detail?.permissions.can_manage_members ||
      effectiveTeam?.can_manage_members ||
      effectiveTeam?.is_current_user_lead,
  );

  useEffect(() => {
    if (!visible || !teamId || section !== "members" || !canManageMembers) {
      return;
    }
    const controller = new AbortController();
    setLoadingEligible(true);
    setEligibleError(null);
    void repo
      .listEligibleTeamMembers(
        teamId,
        debouncedEligibleQuery || undefined,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setEligibleMembers(res.members);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setEligibleError(
            readFailure(err).message || "Could not load eligible colleagues.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingEligible(false);
      });
    return () => controller.abort();
  }, [visible, teamId, section, canManageMembers, debouncedEligibleQuery, repo]);

  useEffect(() => {
    if (!visible || !teamId || !showAssignPanel || !canManage) return;
    const controller = new AbortController();
    setAssignableError(null);
    void repo
      .listTeamAssignableMatters(
        teamId,
        debouncedAssignQuery || undefined,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setAssignableMatters(res.matters);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAssignableError(
            readFailure(err).message || "Could not load assignable matters.",
          );
        }
      });
    return () => controller.abort();
  }, [visible, teamId, showAssignPanel, canManage, debouncedAssignQuery, repo]);

  if (!effectiveTeam) return null;

  const availableEligible = eligibleMembers.filter(
    (cand) =>
      !cand.is_already_member &&
      !effectiveTeam.members.some(
        (m) => m.membership_id === cand.membership_id,
      ),
  );

  const afterMutation = async () => {
    onMutated();
    await reloadDetail(effectiveTeam.id);
    if (section === "members" && canManageMembers) {
      try {
        const res = await repo.listEligibleTeamMembers(
          effectiveTeam.id,
          debouncedEligibleQuery || undefined,
        );
        setEligibleMembers(res.members);
        setEligibleError(null);
      } catch (err) {
        setEligibleError(
          readFailure(err).message || "Could not refresh eligible colleagues.",
        );
      }
    }
  };

  const handleToggleActive = async (next: boolean) => {
    if (!canManage || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.updateTeam(effectiveTeam.id, { is_active: next });
      toast.show(
        next ? "Team activated." : "Team deactivated.",
        "success",
      );
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleSaveLeader = async () => {
    if (!canManage || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.setTeamLeader(effectiveTeam.id, selectedLeaderId || null);
      toast.show("Team Leader updated.", "success");
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleAddMember = async (membershipId: string) => {
    if (mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.addTeamMember(effectiveTeam.id, {
        membership_id: membershipId,
        is_lead: canManage ? addAsLead : false,
      });
      setAddAsLead(false);
      toast.show("Member added to team.", "success");
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleToggleMemberLead = async (
    teamMembershipId: string,
    nextLead: boolean,
  ) => {
    if (!canManage || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.setTeamMemberLead(effectiveTeam.id, teamMembershipId, nextLead);
      toast.show(
        nextLead
          ? "Member promoted to Team Lead."
          : "Team Lead flag removed.",
        "success",
      );
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleRemoveMember = async (
    membershipId: string,
    teamMembershipId: string,
  ) => {
    if (mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.removeTeamMember(
        effectiveTeam.id,
        membershipId,
        teamMembershipId,
      );
      setConfirmRemoveId(null);
      toast.show("Member removed from team.", "success");
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleUpdateMatterAccess = async (
    matterId: string,
    accessLevel: TeamAccessLevel,
  ) => {
    if (!canManage || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.updateTeamMatterAccess(effectiveTeam.id, matterId, {
        access_level: accessLevel,
      });
      toast.show("Team matter access updated.", "success");
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleRemoveMatterAccess = async (matterId: string) => {
    if (!canManage || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      await repo.removeTeamMatterAccess(effectiveTeam.id, matterId);
      setConfirmRemoveMatterId(null);
      toast.show("Matter access removed from team.", "success");
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const handleBulkAssignMatters = async () => {
    if (!canManage || selectedMatterIds.length === 0 || mutating) return;
    setMutating(true);
    setSheetError(null);
    try {
      const res = await repo.bulkAssignTeamMatters(effectiveTeam.id, {
        matter_ids: selectedMatterIds,
        access_level: assignAccessLevel,
      });
      const total = res.assigned_count + res.updated_count;
      toast.show(
        `Applied ${formatEnumLabel(res.access_level)} access to ${total} matter(s).`,
        "success",
      );
      setSelectedMatterIds([]);
      setShowAssignPanel(false);
      await afterMutation();
    } catch (err) {
      const msg = readFailure(err).message;
      setSheetError(msg);
      toast.show(msg, "error");
    } finally {
      setMutating(false);
    }
  };

  const assignedMatters = detail?.assigned_matters ?? [];
  const activity = detail?.activity ?? [];
  const leaderName = resolveTeamLeaderName(effectiveTeam);

  return (
    <SheetModal
      testID="admin-team-detail-sheet"
      visible={visible}
      title={effectiveTeam.name}
      subtitle={`${formatEnumLabel(effectiveTeam.kind)} · ${effectiveTeam.slug}`}
      closeDisabled={mutating}
      onClose={() => !mutating && onClose()}
    >
      {leaderPickerOpen ? (
        <InlineRecordPicker<{ membership_id: string; full_name: string }>
          testID="admin-team-leader-picker"
          visible={leaderPickerOpen}
          title="Select Primary Team Leader"
          subtitle={`Search active colleagues or members of ${effectiveTeam.name}`}
          searchPlaceholder="Search colleagues by name or email..."
          selectedId={selectedLeaderId || null}
          selectedLabel={selectedLeaderLabel}
          allowClear
          clearLabel="No Primary Leader"
          emptyTitle="No matching colleagues"
          emptyMessage="Try searching with a different name or email address."
          loadPage={async (query, _cursor, signal) => {
            const needle = query.trim().toLowerCase();
            const res = await repo.listEligibleTeamMembers(
              effectiveTeam.id,
              query.trim() || undefined,
              signal,
            );
            const map = new Map<
              string,
              {
                id: string;
                title: string;
                subtitle: string;
                data: { membership_id: string; full_name: string };
              }
            >();
            for (const m of effectiveTeam.members) {
              const hay = `${m.member_name} ${m.member_email}`.toLowerCase();
              if (!needle || hay.includes(needle)) {
                map.set(m.membership_id, {
                  id: m.membership_id,
                  title: m.member_name,
                  subtitle: `${m.member_email} · Current Member`,
                  data: {
                    membership_id: m.membership_id,
                    full_name: m.member_name,
                  },
                });
              }
            }
            for (const e of res.members) {
              if (!map.has(e.membership_id)) {
                map.set(e.membership_id, {
                  id: e.membership_id,
                  title: e.full_name,
                  subtitle: e.department
                    ? `${e.email} · ${e.department}`
                    : e.email,
                  data: {
                    membership_id: e.membership_id,
                    full_name: e.full_name,
                  },
                });
              }
            }
            return { items: Array.from(map.values()), nextCursor: null };
          }}
          onSelect={(opt) => {
            setSelectedLeaderId(opt.id);
            setSelectedLeaderLabel(opt.title);
          }}
          onClear={() => {
            setSelectedLeaderId("");
            setSelectedLeaderLabel(null);
          }}
          onClose={() => setLeaderPickerOpen(false)}
        />
      ) : (
        <>
          <HorizontalTabStrip
            tabs={[
              {
                value: "overview" as const,
                label: "Overview",
                testID: "admin-team-tab-overview",
              },
              {
                value: "members" as const,
                label: "Members",
                count: effectiveTeam.member_count,
                testID: "admin-team-tab-members",
              },
              {
                value: "matters" as const,
            label: "Matters",
            count: detail
              ? assignedMatters.length
              : effectiveTeam.assigned_matter_count,
            testID: "admin-team-tab-matters",
          },
          {
            value: "activity" as const,
            label: "Activity",
            count: detail ? activity.length : undefined,
            testID: "admin-team-tab-activity",
          },
        ]}
        value={section}
        onChange={(next) => {
          setSection(next);
          setSheetError(null);
        }}
      />

      {detailError ? (
        <InlineBanner
          testID="admin-team-detail-load-error"
          tone="danger"
          message={detailError}
        />
      ) : null}

      {sheetError ? (
        <InlineBanner
          testID="admin-team-detail-error"
          tone="danger"
          message={sheetError}
        />
      ) : null}

      {section === "overview" ? (
        <View style={{ gap: 12 }}>
          <SurfaceCard>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <Text style={[styles.sectionLabel, { flex: 1, minWidth: 0 }]}>
                Team Profile
              </Text>
              <StatusMarker
                status={effectiveTeam.is_active ? "active" : "archived"}
              />
            </View>
            <DetailFactRow
              label="Kind"
              value={formatEnumLabel(effectiveTeam.kind)}
            />
            <DetailFactRow
              label="Primary Leader"
              value={leaderName || "Not appointed"}
            />
            <DetailFactRow
              label="Department"
              value={effectiveTeam.department || "Not specified"}
            />
            <DetailFactRow
              label="Practice Area"
              value={effectiveTeam.practice_area || "Not specified"}
            />
            <DetailFactRow
              label="Members"
              value={String(effectiveTeam.member_count)}
            />
            <DetailFactRow
              label="Assigned Matters"
              value={String(
                detail
                  ? assignedMatters.length
                  : effectiveTeam.assigned_matter_count,
              )}
            />
            {effectiveTeam.description ? (
              <Text style={styles.body}>{effectiveTeam.description}</Text>
            ) : null}
          </SurfaceCard>

          {canManage ? (
            <SurfaceCard>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  minWidth: 0,
                  minHeight: target,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[styles.body, { fontFamily: fonts.sansSemiBold }]}
                  >
                    Team Active Status
                  </Text>
                  <Text style={styles.muted}>
                    Deactivating pauses team-derived matter access
                  </Text>
                </View>
                <Switch
                  testID="admin-team-active-switch"
                  accessibilityLabel="Team Active Status"
                  accessibilityState={{
                    checked: effectiveTeam.is_active,
                    disabled: mutating,
                  }}
                  value={effectiveTeam.is_active}
                  disabled={mutating}
                  onValueChange={(next) => void handleToggleActive(next)}
                />
              </View>
            </SurfaceCard>
          ) : null}

          {detail?.permissions ? (
            <SurfaceCard>
              <Text style={styles.sectionLabel}>Permissions & Rules</Text>
              <DetailFactRow
                label="Your Role"
                value={formatEnumLabel(detail.permissions.viewer_role)}
              />
              <DetailFactRow
                label="Team Scoping"
                value={
                  detail.permissions.team_scoping_enabled
                    ? "Enabled"
                    : "Off (metadata)"
                }
              />
              {detail.permissions.rules.map((rule) => (
                <Text key={rule} style={styles.muted}>
                  · {rule}
                </Text>
              ))}
            </SurfaceCard>
          ) : null}

          {canManage ? (
            <View style={styles.row}>
              <ActionChip
                testID="admin-team-detail-edit-btn"
                label="Edit Details"
                icon="create-outline"
                variant="primary"
                disabled={mutating}
                onPress={() => onOpenEdit(effectiveTeam)}
              />
              <ActionChip
                testID="admin-team-detail-delete-btn"
                label="Delete Team"
                icon="trash-outline"
                variant="danger"
                disabled={mutating}
                onPress={() => onOpenDelete(effectiveTeam)}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {section === "members" ? (
        <View style={{ gap: 12 }}>
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Primary Team Leader</Text>
            <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
              {leaderName || "No Team Leader appointed"}
            </Text>
            {effectiveTeam.leader_email ? (
              <Text style={styles.muted}>{effectiveTeam.leader_email}</Text>
            ) : null}
            {canManage && effectiveTeam.is_active ? (
              <View style={{ gap: 8, paddingTop: 4 }}>
                <Text style={styles.muted}>
                  Select any active colleague or team member to appoint or clear
                  the primary Team Leader:
                </Text>
                <RecordPickerField
                  testID="admin-team-leader-picker-trigger"
                  clearTestID="admin-team-leader-none"
                  label="Selected Primary Leader"
                  valueLabel={selectedLeaderId ? selectedLeaderLabel || selectedLeaderId : null}
                  placeholder="No Primary Leader"
                  disabled={mutating}
                  onPress={() => {
                    if (!mutating) setLeaderPickerOpen(true);
                  }}
                  onClear={() => {
                    if (mutating) return;
                    setSelectedLeaderId("");
                    setSelectedLeaderLabel(null);
                  }}
                />
                <View style={styles.row}>
                  <ActionChip
                    testID="admin-team-save-leader-btn"
                    label={mutating ? "Saving…" : "Save Team Leader"}
                    icon="shield-checkmark-outline"
                    variant="primary"
                    disabled={mutating}
                    onPress={() => void handleSaveLeader()}
                  />
                </View>
              </View>
            ) : null}
          </SurfaceCard>

          {canManageMembers && effectiveTeam.is_active ? (
            <SurfaceCard>
              <Text style={styles.sectionLabel}>Add Eligible Member</Text>
              <SearchBar
                testID="admin-team-eligible-search"
                value={eligibleQuery}
                onChangeText={setEligibleQuery}
                onClear={() => setEligibleQuery("")}
                placeholder="Search active colleagues to add..."
              />
              {canManage ? (
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    minWidth: 0,
                    minHeight: target,
                  }}
                >
                  <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                    Add as Team Lead
                  </Text>
                  <Switch
                    testID="admin-team-add-as-lead-switch"
                    accessibilityLabel="Add new member as team lead"
                    accessibilityState={{
                      checked: addAsLead,
                      disabled: mutating,
                    }}
                    value={addAsLead}
                    disabled={mutating}
                    onValueChange={setAddAsLead}
                  />
                </View>
              ) : null}
              {eligibleError ? (
                <InlineBanner
                  testID="admin-team-eligible-error"
                  tone="danger"
                  message={eligibleError}
                />
              ) : loadingEligible && availableEligible.length === 0 ? (
                <Text style={styles.muted}>Searching active colleagues…</Text>
              ) : availableEligible.length === 0 ? (
                <Text style={styles.muted}>
                  No eligible active colleagues available to add.
                </Text>
              ) : (
                <View style={{ gap: 8 }}>
                  {availableEligible.slice(0, 10).map((cand) => (
                    <View
                      key={cand.membership_id}
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        borderTopWidth: 1,
                        borderTopColor: colors.line,
                        paddingTop: 8,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[
                            styles.body,
                            { fontFamily: fonts.sansSemiBold, fontSize: 14 },
                          ]}
                        >
                          {cand.full_name}
                        </Text>
                        <Text style={styles.muted}>
                          {cand.email}
                          {cand.department ? ` · ${cand.department}` : ""}
                        </Text>
                      </View>
                      <ActionChip
                        testID={`admin-team-add-member-${cand.membership_id}`}
                        label="Add"
                        icon="person-add-outline"
                        variant="secondary"
                        disabled={mutating}
                        onPress={() => void handleAddMember(cand.membership_id)}
                      />
                    </View>
                  ))}
                </View>
              )}
            </SurfaceCard>
          ) : null}

          <SectionRule
            title="Current Members"
            count={effectiveTeam.members.length}
          />
          {effectiveTeam.members.length === 0 ? (
            <Empty
              title="No members yet"
              message="Add active workspace colleagues above to grant team-based access."
            />
          ) : (
            effectiveTeam.members.map((member) => (
              <SurfaceCard
                key={member.id}
                testID={`admin-team-member-row-${member.membership_id}`}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.heading, { fontSize: 15 }]}>
                      {member.member_name}
                    </Text>
                    <Text style={styles.muted}>{member.member_email}</Text>
                  </View>
                  {member.is_lead ? (
                    <StatusMarker status="active" label="Team Leader" />
                  ) : null}
                </View>
                {canManage && effectiveTeam.is_active ? (
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      minWidth: 0,
                      minHeight: target,
                    }}
                  >
                    <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                      Team Lead
                    </Text>
                    <Switch
                      testID={`admin-team-member-lead-${member.id}`}
                      accessibilityLabel={`Team lead for ${member.member_name}`}
                      accessibilityState={{
                        checked: member.is_lead,
                        disabled: mutating,
                      }}
                      value={member.is_lead}
                      disabled={mutating}
                      onValueChange={(next) =>
                        void handleToggleMemberLead(member.id, next)
                      }
                    />
                  </View>
                ) : null}
                {canManageMembers &&
                effectiveTeam.is_active &&
                (canManage || !member.is_lead) ? (
                  confirmRemoveId === member.id ? (
                    <View style={{ gap: 8 }}>
                      <Text style={styles.muted}>
                        Remove {member.member_name} from {effectiveTeam.name}?
                      </Text>
                      <View style={styles.row}>
                        <ActionChip
                          testID={`admin-team-member-remove-confirm-${member.membership_id}`}
                          label="Confirm Remove"
                          icon="trash-outline"
                          variant="dangerSolid"
                          disabled={mutating}
                          onPress={() =>
                            void handleRemoveMember(
                              member.membership_id,
                              member.id,
                            )
                          }
                        />
                        <ActionChip
                          label="Cancel"
                          variant="outline"
                          disabled={mutating}
                          onPress={() => setConfirmRemoveId(null)}
                        />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.row}>
                      <ActionChip
                        testID={`admin-team-member-remove-${member.membership_id}`}
                        label="Remove Member"
                        icon="trash-outline"
                        variant="danger"
                        disabled={mutating}
                        onPress={() => setConfirmRemoveId(member.id)}
                      />
                    </View>
                  )
                ) : null}
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}

      {section === "matters" ? (
        <View style={{ gap: 12 }}>
          {canManage && effectiveTeam.is_active ? (
            <View style={styles.row}>
              <ActionChip
                testID="admin-team-toggle-assign-matters"
                label={showAssignPanel ? "Close Assign Panel" : "Assign Matters"}
                icon={showAssignPanel ? "close-outline" : "add-outline"}
                variant={showAssignPanel ? "outline" : "primary"}
                disabled={mutating}
                onPress={() => setShowAssignPanel((prev) => !prev)}
              />
            </View>
          ) : null}

          {showAssignPanel && canManage && effectiveTeam.is_active ? (
            <SurfaceCard testID="admin-team-assign-matters-panel">
              <Text style={styles.sectionLabel}>
                Bulk Assign Matters to {effectiveTeam.name}
              </Text>
              <SearchBar
                testID="admin-team-assignable-search"
                value={assignQuery}
                onChangeText={setAssignQuery}
                onClear={() => setAssignQuery("")}
                placeholder="Search matters by code, title, or client..."
              />
              <Text style={styles.fieldLabel}>Access Level</Text>
              <FilterChipRow<TeamAccessLevel>
                testID="admin-team-assign-level"
                accessibilityLabel="Team Matter Access Level"
                options={TEAM_ACCESS_LEVEL_OPTIONS}
                value={assignAccessLevel}
                onChange={setAssignAccessLevel}
                disabled={mutating}
              />
              {assignableError ? (
                <InlineBanner
                  testID="admin-team-assignable-error"
                  tone="danger"
                  message={assignableError}
                />
              ) : assignableMatters.length === 0 ? (
                <Text style={styles.muted}>No assignable matters found.</Text>
              ) : (
                <View style={{ gap: 6 }}>
                  {assignableMatters.slice(0, 12).map((m) => {
                    const selected = selectedMatterIds.includes(m.matter_id);
                    return (
                      <Pressable
                        key={m.matter_id}
                        testID={`admin-team-assignable-matter-${m.matter_id}`}
                        accessibilityRole="checkbox"
                        accessibilityState={{
                          checked: selected,
                          disabled: mutating,
                        }}
                        disabled={mutating}
                        onPress={() =>
                          setSelectedMatterIds((prev) =>
                            prev.includes(m.matter_id)
                              ? prev.filter((id) => id !== m.matter_id)
                              : [...prev, m.matter_id],
                          )
                        }
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                          padding: 10,
                          borderRadius: radii.md,
                          borderWidth: 1,
                          borderColor: selected ? colors.brand : colors.line,
                          backgroundColor: selected
                            ? colors.tonal
                            : colors.surface,
                          minWidth: 0,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[
                              styles.body,
                              { fontFamily: fonts.sansSemiBold, fontSize: 14 },
                            ]}
                          >
                            {m.matter_code} · {m.matter_title}
                          </Text>
                          <Text style={styles.muted}>
                            {m.client_name || "No client"}
                            {m.current_access_level
                              ? ` · Current: ${formatEnumLabel(m.current_access_level)}`
                              : ""}
                          </Text>
                        </View>
                        <StatusMarker status={m.status} />
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <View style={styles.row}>
                <ActionChip
                  testID="admin-team-bulk-assign-submit"
                  label={
                    mutating
                      ? "Assigning…"
                      : `Assign Selected (${selectedMatterIds.length})`
                  }
                  icon="briefcase-outline"
                  variant="primary"
                  disabled={selectedMatterIds.length === 0 || mutating}
                  onPress={() => void handleBulkAssignMatters()}
                />
              </View>
            </SurfaceCard>
          ) : null}

          {loading && !detail ? (
            <Text style={styles.muted}>Loading assigned matters…</Text>
          ) : assignedMatters.length === 0 ? (
            <Empty
              title="No matters assigned"
              message="Assign matters to grant this team View, Edit, or Manage access."
            />
          ) : (
            assignedMatters.map((m) => (
              <SurfaceCard
                key={m.matter_id}
                testID={`admin-team-assigned-matter-${m.matter_id}`}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.heading, { fontSize: 15 }]}>
                      {m.matter_code} · {m.matter_title}
                    </Text>
                    <Text style={styles.muted}>
                      {formatEnumLabel(m.assignment_source)}
                      {m.client_name ? ` · ${m.client_name}` : ""}
                    </Text>
                  </View>
                  <StatusMarker status={m.status} />
                </View>
                {canManage ? (
                  <View style={{ gap: 8 }}>
                    <FilterChipRow<TeamAccessLevel>
                      accessibilityLabel={`Access level for ${m.matter_code}`}
                      options={TEAM_ACCESS_LEVEL_OPTIONS}
                      value={m.access_level}
                      onChange={(next) => {
                        if (next === m.access_level) return;
                        void handleUpdateMatterAccess(m.matter_id, next);
                      }}
                      disabled={mutating}
                    />
                    {m.grant_id ? (
                      confirmRemoveMatterId === m.matter_id ? (
                        <View
                          testID={`admin-team-remove-matter-confirm-box-${m.matter_id}`}
                          style={{ gap: 8 }}
                        >
                          <Text style={styles.muted}>
                            Remove {effectiveTeam.name}'s grant for{" "}
                            {m.matter_code}?
                          </Text>
                          <View style={styles.row}>
                            <ActionChip
                              testID={`admin-team-remove-matter-confirm-${m.matter_id}`}
                              label={mutating ? "Removing…" : "Confirm Remove"}
                              icon="trash-outline"
                              variant="dangerSolid"
                              disabled={mutating}
                              onPress={() =>
                                void handleRemoveMatterAccess(m.matter_id)
                              }
                            />
                            <ActionChip
                              testID={`admin-team-remove-matter-cancel-${m.matter_id}`}
                              label="Cancel"
                              variant="outline"
                              disabled={mutating}
                              onPress={() => setConfirmRemoveMatterId(null)}
                            />
                          </View>
                        </View>
                      ) : (
                        <View style={styles.row}>
                          <ActionChip
                            testID={`admin-team-remove-matter-${m.matter_id}`}
                            label="Remove Grant"
                            icon="trash-outline"
                            variant="danger"
                            disabled={mutating}
                            onPress={() =>
                              setConfirmRemoveMatterId(m.matter_id)
                            }
                          />
                        </View>
                      )
                    ) : null}
                  </View>
                ) : (
                  <PillTag
                    tone="brand"
                    label={`Access: ${formatEnumLabel(m.access_level)}`}
                  />
                )}
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}

      {section === "activity" ? (
        <View style={{ gap: 10 }}>
          {loading && !detail ? (
            <Text style={styles.muted}>Loading team activity…</Text>
          ) : activity.length === 0 ? (
            <Empty
              title="No team activity yet"
              message="Membership changes, leader updates, and matter grants appear here."
            />
          ) : (
            activity.slice(0, 30).map((ev) => (
              <SurfaceCard key={ev.id}>
                <Text
                  style={[
                    styles.body,
                    { fontFamily: fonts.sansSemiBold, fontSize: 14.5 },
                  ]}
                >
                  {ev.summary}
                </Text>
                <Text style={styles.muted}>
                  {ev.actor_name || "System"}
                  {ev.matter_code ? ` · ${ev.matter_code}` : ""} ·{" "}
                  {formatShortDate(ev.created_at)}
                </Text>
                {ev.previous_value || ev.new_value ? (
                  <Text style={styles.muted}>
                    {ev.previous_value ? `Before: ${ev.previous_value}` : ""}
                    {ev.previous_value && ev.new_value ? " → " : ""}
                    {ev.new_value ? `After: ${ev.new_value}` : ""}
                  </Text>
                ) : null}
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}
        </>
      )}
    </SheetModal>
  );
}

export function AdminGovernanceScreen({
  repo,
  request,
  capabilities,
  actorRole,
  actorMembershipId,
  backHandler,
}: {
  repo: WorkflowsSpacesAdminRepository;
  request?: AuthorizedRequest;
  capabilities?: string[];
  actorRole?: string;
  actorMembershipId?: string;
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
  const [empStatusFilter, setEmpStatusFilter] = useState<
    "all" | "active" | "invited" | "inactive"
  >("all");
  const [teamSearch, setTeamSearch] = useState("");
  const [teamStatusFilter, setTeamStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [wallQuery, setWallQuery] = useState("");
  const debouncedWallQuery = useDebouncedValue(wallQuery, 250);

  // Employee parity modals & confirmations
  const [empAction, setEmpAction] = useState<{
    employee: AdminEmployeeRecord;
    kind: "resend" | "reset";
  } | null>(null);
  const [empBusy, setEmpBusy] = useState(false);
  const [viewingEmployee, setViewingEmployee] =
    useState<AdminEmployeeRecord | null>(null);
  const [editingEmployee, setEditingEmployee] =
    useState<AdminEmployeeRecord | null>(null);
  const [offboardingEmployee, setOffboardingEmployee] =
    useState<AdminEmployeeRecord | null>(null);

  // Team parity modals & confirmations
  const [scopingConfirm, setScopingConfirm] = useState<boolean | null>(null);
  const [scopingBusy, setScopingBusy] = useState(false);

  const [teamOpen, setTeamOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamSlug, setTeamSlug] = useState("");
  const [teamSlugTouched, setTeamSlugTouched] = useState(false);
  const [teamKind, setTeamKind] = useState<TeamKind>("team");
  const [teamDepartment, setTeamDepartment] = useState("");
  const [teamPracticeArea, setTeamPracticeArea] = useState("");
  const [teamDesc, setTeamDesc] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [viewingTeam, setViewingTeam] = useState<AdminTeamRecord | null>(null);
  const [editingTeam, setEditingTeam] = useState<AdminTeamRecord | null>(null);
  const [deletingTeam, setDeletingTeam] = useState<AdminTeamRecord | null>(
    null,
  );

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
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // MFA step-up challenge for dual-control holds & access reviews
  const [mfaChallenge, setMfaChallenge] = useState<{
    purpose: string;
    title: string;
    subtitle: string;
    retry: () => Promise<void>;
  } | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const modalHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const childSheetBusyRef = useRef(false);
  const holdBusyRef = useRef(false);
  const reviewBusyRef = useRef(false);
  const mfaBusyRef = useRef(false);

  const clearPendingModalHandoff = () => {
    if (modalHandoffTimerRef.current !== null) {
      clearTimeout(modalHandoffTimerRef.current);
      modalHandoffTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPendingModalHandoff();
    };
  }, []);

  const deferAfterModalClose = (
    closeCurrent: () => void,
    openNext: () => void,
  ) => {
    clearPendingModalHandoff();
    closeCurrent();
    const delayMs = Platform.OS === "ios" ? 180 : 0;
    modalHandoffTimerRef.current = setTimeout(() => {
      modalHandoffTimerRef.current = null;
      if (mountedRef.current) {
        openNext();
      }
    }, delayMs);
  };

  const setChildSheetBusy = (busy: boolean) => {
    childSheetBusyRef.current = busy;
  };

  useEffect(() => {
    setConfirmError(null);
  }, [
    empAction,
    scopingConfirm,
    wallAction,
    holdActivate,
    reviewDecision,
    reviewFinalize,
  ]);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (modalHandoffTimerRef.current !== null) {
        clearPendingModalHandoff();
        return true;
      }
      if (mfaChallenge) {
        if (!mfaBusy) {
          setMfaChallenge(null);
          setMfaError(null);
        }
        return true;
      }
      if (empAction) {
        if (!empBusy) {
          setEmpAction(null);
          setConfirmError(null);
        }
        return true;
      }
      if (scopingConfirm !== null) {
        if (!scopingBusy) {
          setScopingConfirm(null);
          setConfirmError(null);
        }
        return true;
      }
      if (wallAction) {
        if (!wallBusy) {
          setWallAction(null);
          setConfirmError(null);
        }
        return true;
      }
      if (holdActivate) {
        if (!holdBusy) {
          setHoldActivate(null);
          setConfirmError(null);
        }
        return true;
      }
      if (reviewDecision) {
        if (!reviewBusy) {
          setReviewDecision(null);
          setConfirmError(null);
        }
        return true;
      }
      if (reviewFinalize) {
        if (!reviewBusy) {
          setReviewFinalize(null);
          setConfirmError(null);
        }
        return true;
      }
      if (offboardingEmployee) {
        if (!childSheetBusyRef.current) setOffboardingEmployee(null);
        return true;
      }
      if (editingEmployee) {
        if (!childSheetBusyRef.current) setEditingEmployee(null);
        return true;
      }
      if (viewingEmployee) {
        setViewingEmployee(null);
        return true;
      }
      if (deletingTeam) {
        if (!childSheetBusyRef.current) setDeletingTeam(null);
        return true;
      }
      if (editingTeam) {
        if (!childSheetBusyRef.current) setEditingTeam(null);
        return true;
      }
      if (viewingTeam) {
        if (!childSheetBusyRef.current) setViewingTeam(null);
        return true;
      }
      if (teamOpen) {
        if (!teamBusy) setTeamOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [
    backHandler,
    mfaChallenge,
    mfaBusy,
    empAction,
    empBusy,
    scopingConfirm,
    scopingBusy,
    wallAction,
    wallBusy,
    holdActivate,
    holdBusy,
    reviewDecision,
    reviewFinalize,
    reviewBusy,
    offboardingEmployee,
    editingEmployee,
    viewingEmployee,
    deletingTeam,
    editingTeam,
    viewingTeam,
    teamOpen,
    teamBusy,
  ]);

  const employeesRes = useResource(
    `admin-employees:${debouncedEmpQuery}:${empStatusFilter}`,
    (signal) =>
      repo.employees(
        {
          q: debouncedEmpQuery || undefined,
          status: empStatusFilter === "all" ? undefined : empStatusFilter,
        },
        signal,
      ),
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

  const canOffboardEmployee = (emp: AdminEmployeeRecord): boolean => {
    if (!canUsers) return false;
    if (actorRole && actorRole !== "owner" && actorRole !== "admin") {
      return false;
    }
    if (emp.role === "owner") return false;
    if (emp.employment_status === "inactive") return false;
    if (actorMembershipId && emp.membership_id === actorMembershipId) {
      return false;
    }
    return true;
  };

  const runEmployeeAction = async () => {
    if (!empAction || empBusy) return;
    setEmpBusy(true);
    setConfirmError(null);
    try {
      const res =
        empAction.kind === "resend"
          ? await repo.resendEmployeeSetup(empAction.employee.membership_id)
          : await repo.resetEmployeePassword(empAction.employee.membership_id);
      if (!res.delivered) {
        const msg = res.delivery_error || "Email delivery failed.";
        setConfirmError(msg);
        toast.show(msg, "error");
        return;
      }
      toast.show(
        empAction.kind === "resend"
          ? `Account setup link re-sent to ${empAction.employee.email}.`
          : `Password reset link sent to ${empAction.employee.email}.`,
        "success",
      );
      setEmpAction(null);
    } catch (err) {
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      setEmpBusy(false);
    }
  };

  const runScopingToggle = async () => {
    if (scopingConfirm === null || scopingBusy) return;
    setScopingBusy(true);
    setConfirmError(null);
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
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      setScopingBusy(false);
    }
  };

  const submitCreateTeam = async () => {
    if (teamBusy) return;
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
        kind: teamKind,
        department: teamDepartment.trim() || undefined,
        practice_area: teamPracticeArea.trim() || undefined,
        description: teamDesc || undefined,
      });
      setTeamOpen(false);
      setTeamName("");
      setTeamSlug("");
      setTeamSlugTouched(false);
      setTeamKind("team");
      setTeamDepartment("");
      setTeamPracticeArea("");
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
    if (!wallAction || wallBusy) return;
    setWallBusy(true);
    setConfirmError(null);
    try {
      if (wallAction.kind === "initiate") {
        await repo.initiateOwnerProofWall(wallAction.wallId, true);
        toast.show(
          "Owner-proof wall initiated (awaiting 2nd custodian).",
          "success",
        );
      } else {
        await repo.cosignOwnerProofWall(wallAction.wallId);
        toast.show("Owner-proof ethical wall co-signed & active.", "success");
      }
      setWallAction(null);
      ownerProofRes.reload();
      wallsRes.reload();
    } catch (err) {
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      setWallBusy(false);
    }
  };

  const runActivateHold = async (
    skipMfaPrompt = false,
    targetHold?: LegalHoldRecord,
  ) => {
    const target = targetHold ?? holdActivate;
    if (!target || holdBusyRef.current) return;
    holdBusyRef.current = true;
    setHoldBusy(true);
    setConfirmError(null);
    try {
      await repo.activateLegalHold(target.id, target.updated_at);
      toast.show(`Legal hold "${target.title}" activated.`, "success");
      setHoldActivate(null);
      holdsRes.reload();
    } catch (err) {
      const stepUpPurpose = !skipMfaPrompt
        ? extractMfaStepUpPurpose(err)
        : null;
      if (stepUpPurpose && request && mountedRef.current) {
        const purpose =
          stepUpPurpose === "step_up" ? "legal_hold_change" : stepUpPurpose;
        deferAfterModalClose(
          () => {
            setHoldActivate(null);
            setConfirmError(null);
          },
          () => {
            setMfaError(null);
            setMfaChallenge({
              purpose,
              title: "Verify to Activate Legal Hold",
              subtitle: `Complete multi-factor verification to activate "${target.title}".`,
              retry: () => runActivateHold(true, target),
            });
          },
        );
        return;
      }
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      holdBusyRef.current = false;
      if (mountedRef.current) setHoldBusy(false);
    }
  };

  const runReviewDecision = async (
    note: string,
    skipMfaPrompt = false,
    targetDecision?: {
      campaign: AccessReviewCampaign;
      grantId: string;
      subjectLabel: string;
      decision: "keep" | "revoke";
    },
  ) => {
    const target = targetDecision ?? reviewDecision;
    if (!target || reviewBusyRef.current) return;
    if (note.trim().length < 5) {
      const msg = "Reason must be at least 5 characters.";
      setConfirmError(msg);
      toast.show(msg, "error");
      return;
    }
    reviewBusyRef.current = true;
    setReviewBusy(true);
    setConfirmError(null);
    try {
      await repo.decideAccessReview(target.campaign.id, {
        expected_version: target.campaign.version,
        grant_id: target.grantId,
        decision: target.decision,
        reason: note.trim(),
      });
      toast.show(
        `Recorded ${formatEnumLabel(target.decision)} for ${target.subjectLabel}.`,
        "success",
      );
      setReviewDecision(null);
      reviewsRes.reload();
    } catch (err) {
      const stepUpPurpose = !skipMfaPrompt
        ? extractMfaStepUpPurpose(err)
        : null;
      if (stepUpPurpose && request && mountedRef.current) {
        const purpose =
          stepUpPurpose === "step_up" ? "record_access_change" : stepUpPurpose;
        deferAfterModalClose(
          () => {
            setReviewDecision(null);
            setConfirmError(null);
          },
          () => {
            setMfaError(null);
            setMfaChallenge({
              purpose,
              title: "Verify Access Review Decision",
              subtitle: `Complete multi-factor verification to record ${formatEnumLabel(target.decision)} for ${target.subjectLabel}.`,
              retry: () => runReviewDecision(note, true, target),
            });
          },
        );
        return;
      }
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      reviewBusyRef.current = false;
      if (mountedRef.current) setReviewBusy(false);
    }
  };

  const runFinalizeReview = async (
    skipMfaPrompt = false,
    targetCampaign?: AccessReviewCampaign,
  ) => {
    const target = targetCampaign ?? reviewFinalize;
    if (!target || reviewBusyRef.current) return;
    reviewBusyRef.current = true;
    setReviewBusy(true);
    setConfirmError(null);
    try {
      await repo.finalizeAccessReview(target.id, target.version);
      toast.show("Access review campaign finalized.", "success");
      setReviewFinalize(null);
      reviewsRes.reload();
    } catch (err) {
      const stepUpPurpose = !skipMfaPrompt
        ? extractMfaStepUpPurpose(err)
        : null;
      if (stepUpPurpose && request && mountedRef.current) {
        const purpose =
          stepUpPurpose === "step_up" ? "record_access_change" : stepUpPurpose;
        deferAfterModalClose(
          () => {
            setReviewFinalize(null);
            setConfirmError(null);
          },
          () => {
            setMfaError(null);
            setMfaChallenge({
              purpose,
              title: "Verify to Finalize Access Review",
              subtitle: `Complete multi-factor verification to finalize "${target.title}".`,
              retry: () => runFinalizeReview(true, target),
            });
          },
        );
        return;
      }
      const msg = readFailure(err).message;
      setConfirmError(msg);
      toast.show(msg, "error");
    } finally {
      reviewBusyRef.current = false;
      if (mountedRef.current) setReviewBusy(false);
    }
  };

  const handleMfaStepUpSubmit = async (
    code: string,
    method: MfaStepUpMethod,
  ) => {
    if (!mfaChallenge || !request || mfaBusyRef.current) return;
    mfaBusyRef.current = true;
    setMfaBusy(true);
    setMfaError(null);
    const { purpose, retry } = mfaChallenge;
    try {
      await completeMfaStepUp(request, { code, purpose, method });
      if (!mountedRef.current) return;
      setMfaChallenge(null);
      setMfaError(null);
      mfaBusyRef.current = false;
      setMfaBusy(false);
      await retry();
    } catch (err) {
      if (mountedRef.current) {
        setMfaError(
          mutationFailureMessage(
            err,
            "Multi-factor verification failed. Check the code and try again.",
          ),
        );
      }
    } finally {
      mfaBusyRef.current = false;
      if (mountedRef.current) setMfaBusy(false);
    }
  };

  const toggleAiPolicy = async (
    patch: {
      workspace_assistant_enabled?: boolean;
      predictive_bench_strategy_enabled?: boolean;
    },
    expectedVersion: number,
  ) => {
    if (policyBusy) return;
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

  const allTeams = readyTeams?.teams ?? [];
  const teamNeedle = teamSearch.trim().toLowerCase();
  const filteredTeams = allTeams.filter((tm) => {
    if (teamStatusFilter === "active" && !tm.is_active) return false;
    if (teamStatusFilter === "inactive" && tm.is_active) return false;
    if (!teamNeedle) return true;
    const leader = resolveTeamLeaderName(tm) ?? "";
    const haystack = [
      tm.name,
      tm.slug,
      tm.department ?? "",
      tm.practice_area ?? "",
      leader,
      tm.leader_email ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(teamNeedle);
  });
  const activeTeamsCount = allTeams.filter((t) => t.is_active).length;
  const inactiveTeamsCount = allTeams.length - activeTeamsCount;
  const activeViewingTeam = viewingTeam
    ? allTeams.find((t) => t.id === viewingTeam.id) ?? viewingTeam
    : null;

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
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <Text
                    style={[
                      styles.heading,
                      { fontSize: 15, flex: 1, minWidth: 0 },
                    ]}
                  >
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
                <FilterChipRow<"all" | "active" | "invited" | "inactive">
                  testID="admin-people-status-filter"
                  accessibilityLabel="Filter employees by status"
                  options={[
                    { value: "all", label: "All" },
                    { value: "active", label: "Active" },
                    { value: "invited", label: "Invited" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                  value={empStatusFilter}
                  onChange={setEmpStatusFilter}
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
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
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
                  {emp.employee_code ? ` · ${emp.employee_code}` : ""}
                </Text>
                {emp.teams.length > 0 ? (
                  <View style={styles.row}>
                    {emp.teams.map((tm) => (
                      <PillTag
                        key={tm.team_id}
                        tone={tm.is_lead ? "brand" : "neutral"}
                        label={`${tm.team_name}${tm.is_lead ? " (Leader)" : ""}`}
                      />
                    ))}
                  </View>
                ) : null}
                <View style={styles.row}>
                  <ActionChip
                    testID={`admin-employee-view-${emp.membership_id}`}
                    label="View"
                    icon="eye-outline"
                    variant="secondary"
                    onPress={() => setViewingEmployee(emp)}
                  />
                  <ActionChip
                    testID={`admin-employee-edit-${emp.membership_id}`}
                    label="Edit"
                    icon="create-outline"
                    variant="outline"
                    onPress={() => setEditingEmployee(emp)}
                  />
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
                  {canOffboardEmployee(emp) ? (
                    <ActionChip
                      testID={`admin-employee-offboard-${emp.membership_id}`}
                      label="Offboard"
                      icon="log-out-outline"
                      variant="danger"
                      onPress={() => setOffboardingEmployee(emp)}
                    />
                  ) : null}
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
          data={readyTeams ? filteredTeams : []}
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
                        minWidth: 0,
                        minHeight: target,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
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
                  <SearchBar
                    testID="admin-teams-search"
                    value={teamSearch}
                    onChangeText={setTeamSearch}
                    onClear={() => setTeamSearch("")}
                    placeholder="Search teams by name, department, practice area, or leader..."
                  />
                  <FilterChipRow<"all" | "active" | "inactive">
                    testID="admin-teams-status-filter"
                    accessibilityLabel="Filter teams by status"
                    options={[
                      {
                        value: "all",
                        label: "All",
                        count: allTeams.length,
                        testID: "admin-teams-filter-all",
                      },
                      {
                        value: "active",
                        label: "Active",
                        count: activeTeamsCount,
                        testID: "admin-teams-filter-active",
                      },
                      {
                        value: "inactive",
                        label: "Inactive",
                        count: inactiveTeamsCount,
                        testID: "admin-teams-filter-inactive",
                      },
                    ]}
                    value={teamStatusFilter}
                    onChange={setTeamStatusFilter}
                  />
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
                    count={filteredTeams.length}
                  />
                </>
              ) : null}
            </View>
          }
          renderItem={({ item: tm }) => {
            const leaderName = resolveTeamLeaderName(tm);
            return (
              <SurfaceCard testID={`admin-team-${tm.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <Text
                    style={[
                      styles.heading,
                      { fontSize: 15.5, flex: 1, minWidth: 0 },
                    ]}
                  >
                    {tm.name}
                  </Text>
                  <StatusMarker status={tm.is_active ? "active" : "archived"} />
                </View>
                <View style={styles.row}>
                  <PillTag label={formatEnumLabel(tm.kind)} />
                  {tm.department ? (
                    <PillTag label={`Dept: ${tm.department}`} />
                  ) : null}
                  {tm.practice_area ? (
                    <PillTag label={tm.practice_area} />
                  ) : null}
                </View>
                <Text style={styles.muted}>
                  {tm.member_count} member(s) · {tm.assigned_matter_count}{" "}
                  matter(s)
                  {leaderName ? ` · Lead: ${leaderName}` : ""}
                </Text>
                {tm.description ? (
                  <Text style={styles.body}>{tm.description}</Text>
                ) : null}
                <View style={styles.row}>
                  <ActionChip
                    testID={`admin-team-view-${tm.id}`}
                    label="Manage Team"
                    icon="people-outline"
                    variant="secondary"
                    onPress={() => setViewingTeam(tm)}
                  />
                  {canTeams ? (
                    <>
                      <ActionChip
                        testID={`admin-team-edit-${tm.id}`}
                        label="Edit"
                        icon="create-outline"
                        variant="outline"
                        onPress={() => setEditingTeam(tm)}
                      />
                      <ActionChip
                        testID={`admin-team-delete-${tm.id}`}
                        label="Delete"
                        icon="trash-outline"
                        variant="danger"
                        onPress={() => setDeletingTeam(tm)}
                      />
                    </>
                  ) : null}
                </View>
              </SurfaceCard>
            );
          }}
          ListEmptyComponent={
            !readyTeams ? (
              <ResourceView
                resource={teamsRes.resource}
                reload={teamsRes.reload}
              >
                {() => null}
              </ResourceView>
            ) : allTeams.length > 0 ? (
              <Empty
                title="No teams match filters"
                message="Clear your search query or switch the status filter."
              />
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
                                alignItems: "flex-start",
                                gap: 8,
                                minWidth: 0,
                              }}
                            >
                              <Text
                                style={[
                                  styles.heading,
                                  { fontSize: 15, flex: 1, minWidth: 0 },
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
                    alignItems: "flex-start",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <Text
                    style={[
                      styles.heading,
                      { fontSize: 15, flex: 1, minWidth: 0 },
                    ]}
                  >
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
                      alignItems: "flex-start",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { fontSize: 15, flex: 1, minWidth: 0 },
                      ]}
                    >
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
              refreshing={
                storageRes.resource.state === "loading" ||
                aiTokensRes.resource.state === "loading" ||
                aiPolicyRes.resource.state === "loading"
              }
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
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <Text
                        style={[styles.sectionLabel, { flex: 1, minWidth: 0 }]}
                      >
                        Firm Storage Quota
                      </Text>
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
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <Text
                        style={[styles.sectionLabel, { flex: 1, minWidth: 0 }]}
                      >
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
                        gap: 12,
                        minWidth: 0,
                        minHeight: target,
                      }}
                    >
                      <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                        Workspace Assistant Enabled
                      </Text>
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
                        gap: 12,
                        minWidth: 0,
                        minHeight: target,
                      }}
                    >
                      <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                        Predictive Bench Strategy Analytics
                      </Text>
                      <Switch
                        accessibilityLabel="Predictive Bench Strategy Analytics"
                        accessibilityState={{
                          checked: Boolean(
                            policy.predictive_bench_strategy_enabled,
                          ),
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
                message="Desktop IT configuration (SAML/OIDC/SCIM secrets, Outlook/M365/Google OAuth credentials, and GST letterhead profiles) is managed in CaseOps Web Admin. Bulk matter creation and bulk updates are available directly on mobile from Matters."
              />
            </View>
          )}
        </ScreenKeyboardScroll>
      ) : null}

      <EmployeeDetailSheet
        visible={Boolean(viewingEmployee)}
        employee={viewingEmployee}
        repo={repo}
        canOffboard={
          viewingEmployee ? canOffboardEmployee(viewingEmployee) : false
        }
        onClose={() => setViewingEmployee(null)}
        onEdit={(emp) => {
          deferAfterModalClose(
            () => setViewingEmployee(null),
            () => setEditingEmployee(emp),
          );
        }}
        onResetPassword={(emp) => {
          deferAfterModalClose(
            () => setViewingEmployee(null),
            () => setEmpAction({ employee: emp, kind: "reset" }),
          );
        }}
        onOffboard={(emp) => {
          deferAfterModalClose(
            () => setViewingEmployee(null),
            () => setOffboardingEmployee(emp),
          );
        }}
      />

      <EditEmployeeSheet
        visible={Boolean(editingEmployee)}
        employee={editingEmployee}
        actorRole={actorRole}
        actorMembershipId={actorMembershipId}
        repo={repo}
        onBusyChange={setChildSheetBusy}
        onClose={() => setEditingEmployee(null)}
        onSaved={() => {
          employeesRes.reload();
        }}
      />

      <OffboardEmployeeSheet
        visible={Boolean(offboardingEmployee)}
        employee={offboardingEmployee}
        knownEmployees={readyEmployees ?? EMPTY_EMPLOYEES}
        repo={repo}
        onBusyChange={setChildSheetBusy}
        onClose={() => setOffboardingEmployee(null)}
        onCommitted={() => {
          employeesRes.reload();
        }}
      />

      <TeamDetailSheet
        visible={Boolean(activeViewingTeam)}
        team={activeViewingTeam}
        canManage={canTeams}
        repo={repo}
        onBusyChange={setChildSheetBusy}
        onClose={() => setViewingTeam(null)}
        onMutated={() => {
          teamsRes.reload();
        }}
        onOpenEdit={(tm) => {
          deferAfterModalClose(
            () => setViewingTeam(null),
            () => setEditingTeam(tm),
          );
        }}
        onOpenDelete={(tm) => {
          deferAfterModalClose(
            () => setViewingTeam(null),
            () => setDeletingTeam(tm),
          );
        }}
      />

      <EditTeamSheet
        visible={Boolean(editingTeam)}
        team={editingTeam}
        repo={repo}
        onBusyChange={setChildSheetBusy}
        onClose={() => setEditingTeam(null)}
        onSaved={() => {
          teamsRes.reload();
        }}
      />

      <DeleteTeamSheet
        visible={Boolean(deletingTeam)}
        team={deletingTeam}
        otherActiveTeams={
          deletingTeam
            ? allTeams.filter(
                (t) => t.id !== deletingTeam.id && t.is_active,
              )
            : []
        }
        repo={repo}
        onBusyChange={setChildSheetBusy}
        onClose={() => setDeletingTeam(null)}
        onChanged={() => {
          teamsRes.reload();
        }}
        onDeleted={(deletedId) => {
          if (viewingTeam?.id === deletedId) setViewingTeam(null);
          teamsRes.reload();
        }}
      />

      <ConfirmSheet
        testID="admin-emp-action-confirm"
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
        error={empAction ? confirmError : null}
        onConfirm={() => void runEmployeeAction()}
        onCancel={() => {
          if (empBusy) return;
          setEmpAction(null);
          setConfirmError(null);
        }}
      />

      <ConfirmSheet
        testID="admin-scoping-confirm"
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
        error={scopingConfirm !== null ? confirmError : null}
        onConfirm={() => void runScopingToggle()}
        onCancel={() => {
          if (scopingBusy) return;
          setScopingConfirm(null);
          setConfirmError(null);
        }}
      />

      <ConfirmSheet
        testID="admin-wall-action-confirm"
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
        error={wallAction ? confirmError : null}
        onConfirm={() => void runWallAction()}
        onCancel={() => {
          if (wallBusy) return;
          setWallAction(null);
          setConfirmError(null);
        }}
      />

      <ConfirmSheet
        testID="admin-hold-activate-confirm"
        visible={Boolean(holdActivate)}
        title="Activate Legal Hold"
        message={
          holdActivate
            ? `Activate preservation hold "${holdActivate.title}" (${holdActivate.authority_reference})? Records under hold cannot be deleted or erased.`
            : ""
        }
        confirmLabel="Activate Hold"
        busy={holdBusy}
        error={holdActivate ? confirmError : null}
        onConfirm={() => void runActivateHold()}
        onCancel={() => {
          if (holdBusy) return;
          setHoldActivate(null);
          setConfirmError(null);
        }}
      />

      <ConfirmSheet
        testID="admin-review-decision-confirm"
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
        error={reviewDecision ? confirmError : null}
        noteLabel="Audit Justification (required, min 5 chars)"
        notePlaceholder="Document why access is retained or revoked..."
        noteRequired
        onConfirm={(note) => void runReviewDecision(note)}
        onCancel={() => {
          if (reviewBusy) return;
          setReviewDecision(null);
          setConfirmError(null);
        }}
      />

      <ConfirmSheet
        testID="admin-review-finalize-confirm"
        visible={Boolean(reviewFinalize)}
        title="Finalize Access Review"
        message={
          reviewFinalize
            ? `Finalize "${reviewFinalize.title}" and apply all recorded revocation decisions?`
            : ""
        }
        confirmLabel="Finalize Campaign"
        busy={reviewBusy}
        error={reviewFinalize ? confirmError : null}
        onConfirm={() => void runFinalizeReview()}
        onCancel={() => {
          if (reviewBusy) return;
          setReviewFinalize(null);
          setConfirmError(null);
        }}
      />

      <MfaStepUpSheet
        testID="admin-mfa-step-up-sheet"
        visible={Boolean(mfaChallenge)}
        purpose={mfaChallenge?.purpose ?? ""}
        title={mfaChallenge?.title}
        subtitle={mfaChallenge?.subtitle}
        busy={mfaBusy}
        error={mfaError}
        onSubmit={handleMfaStepUpSubmit}
        onClose={() => {
          if (mfaBusy) return;
          setMfaChallenge(null);
          setMfaError(null);
        }}
      />

      <SheetModal
        testID="admin-team-create-sheet"
        visible={teamOpen}
        title="Create Practice Team"
        closeDisabled={teamBusy}
        onClose={() => !teamBusy && setTeamOpen(false)}
      >
        {teamError ? <InlineBanner tone="danger" message={teamError} /> : null}
        <FocusedInput
          testID="admin-create-team-name"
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
          testID="admin-create-team-slug"
          label="Slug"
          value={teamSlug}
          onChangeText={(text) => {
            setTeamSlug(text);
            setTeamSlugTouched(text.trim().length > 0);
          }}
          placeholder="e.g. delhi-litigation"
        />
        <Text style={styles.fieldLabel}>Kind</Text>
        <FilterChipRow<TeamKind>
          testID="admin-create-team-kind"
          accessibilityLabel="New Team Kind"
          options={TEAM_KIND_OPTIONS}
          value={teamKind}
          onChange={setTeamKind}
          disabled={teamBusy}
        />
        <FocusedInput
          testID="admin-create-team-department"
          label="Department (optional)"
          value={teamDepartment}
          onChangeText={setTeamDepartment}
          placeholder="e.g. Dispute Resolution"
        />
        <FocusedInput
          testID="admin-create-team-practice-area"
          label="Practice Area (optional)"
          value={teamPracticeArea}
          onChangeText={setTeamPracticeArea}
          placeholder="e.g. Commercial Litigation"
        />
        <FocusedInput
          testID="admin-create-team-description"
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
            testID="admin-create-team-submit"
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
