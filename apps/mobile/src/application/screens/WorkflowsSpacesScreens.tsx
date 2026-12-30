import React, { useEffect, useMemo, useRef, useState } from "react";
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
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  RegisterHeader,
  ScreenKeyboardScroll,
  SearchBar,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  formatCompactInr,
  formatEnumLabel,
  formatShortDate,
  formatShortDateTime,
  useDebouncedValue,
  useToast,
} from "../../components/BoundRegister";
import { Empty, ResourceView } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import { localDay, type Draft, type Matter } from "../../domain/contracts";
import type {
  FirmClause,
  LegalIntelVaultsRepository,
  VaultRecord,
  VaultReviewTable,
} from "../../domain/legal-intel-vaults";
import { validateWorkflowTemplateInput } from "../../domain/dec22-parity";
import {
  mutationFailureMessage,
  readFailure,
  type Repository,
} from "../../domain/repository";
import type {
  AgentWorkflowRunRecord,
  AgentWorkflowStepSpec,
  AgentWorkflowTemplateRecord,
  AudioTranscriptRecord,
  AudioTranscriptSearchResult,
  BuiltinAgentWorkflowItem,
  IndicLanguageCode,
  RecordingKind,
  SharedClientSpace,
  SharedCommentStance,
  SharedItemType,
  SharedSpaceAskResult,
  SharedSpaceItem,
  WorkflowsSpacesAdminRepository,
} from "../../domain/workflows-spaces-admin";
import type {
  ClientRecord,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { pickBoundedDocumentBytes } from "../../files/native";
import type { RequestBytes } from "../../viewer/contracts";
import { useResource } from "../useResource";

function hasCap(capabilities: string[] | undefined, cap: string): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return capabilities.includes(cap);
}

const WORKFLOW_CATEGORIES = [
  { value: "all", label: "All" },
  { value: "litigation", label: "Litigation" },
  { value: "corporate_ma", label: "Corporate M&A" },
  { value: "contracting", label: "Contracting" },
  { value: "ip_prosecution", label: "IP" },
  { value: "regulatory_gc", label: "Regulatory & GC" },
];

const BUILDER_CATEGORIES = WORKFLOW_CATEGORIES.filter((c) => c.value !== "all");

const BUILDER_NODE_TYPES = [
  { value: "document_ingest", label: "Ingest" },
  { value: "classify", label: "Classify" },
  { value: "vault_extract", label: "Vault Extract" },
  { value: "hybrid_research", label: "Research" },
  { value: "shepards_verify", label: "Citation Verify" },
  { value: "playbook_redline", label: "Redline" },
  { value: "draft_section", label: "Draft" },
  { value: "conditional_branch", label: "Branch" },
  { value: "human_approval_checkpoint", label: "Partner approval" },
];

const INDIC_LANGUAGES: { value: IndicLanguageCode; label: string }[] = [
  { value: "en-IN", label: "English (IN)" },
  { value: "hi-IN", label: "Hindi" },
  { value: "ta-IN", label: "Tamil" },
  { value: "mr-IN", label: "Marathi" },
  { value: "bn-IN", label: "Bengali" },
  { value: "te-IN", label: "Telugu" },
  { value: "kn-IN", label: "Kannada" },
];

const RECORDING_KINDS: { value: RecordingKind; label: string }[] = [
  { value: "court_hearing", label: "Court Hearing" },
  { value: "deposition", label: "Deposition" },
  { value: "arbitration_sitting", label: "Arbitration" },
  { value: "witness_interview", label: "Witness" },
  { value: "client_conference", label: "Conference" },
];

const MAX_CAPTION_FILE_BYTES = 2 * 1024 * 1024;

type PickedRecordRef = { id: string; title: string; subtitle?: string };

function formatStepDependencies(
  step: AgentWorkflowStepSpec,
  allSteps: ReadonlyArray<AgentWorkflowStepSpec>,
): string | null {
  if (!step.depends_on || step.depends_on.length === 0) return null;
  const byId = new Map(allSteps.map((s) => [s.step_id, s.title]));
  return step.depends_on
    .map((depId) => byId.get(depId) ?? formatEnumLabel(depId))
    .join(", ");
}

async function loadMatterOptions(
  repository: Repository | undefined,
  query: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  if (!repository) return { items: [], nextCursor: null };
  const page = await repository.matters(query, cursor, signal);
  return {
    items: page.matters.map((m: Matter) => ({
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
}

// ---------------------------------------------------------------------------
// 1. Agentic Workflows & Audio Transcript Intelligence
// ---------------------------------------------------------------------------

type BuilderDraftStep = {
  step_id: string;
  node_type: string;
  title: string;
  description: string;
  depends_on: string[];
};

export function AgenticWorkflowsScreen({
  repo,
  repository,
  onOpenMatter,
  capabilities,
  backHandler,
  initialWorkflowId,
}: {
  repo: WorkflowsSpacesAdminRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  onOpenMatter?: (matterId: string) => void;
  capabilities?: string[];
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
  initialWorkflowId?: string;
}) {
  const toast = useToast();
  const canLaunch =
    hasCap(capabilities, "ai:generate") ||
    hasCap(capabilities, "workflows:write");
  const canApprove =
    hasCap(capabilities, "drafts:review") ||
    hasCap(capabilities, "drafts:write") ||
    hasCap(capabilities, "workflows:write");

  const [tab, setTab] = useState<"agents" | "runs" | "audio">(
    initialWorkflowId ? "runs" : "agents",
  );
  const [category, setCategory] = useState<string>("all");
  const [runsSearch, setRunsSearch] = useState("");
  const debouncedRunsSearch = useDebouncedValue(runsSearch, 250);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    initialWorkflowId ?? null,
  );
  const [selectedTranscript, setSelectedTranscript] =
    useState<AudioTranscriptRecord | null>(null);

  const [launchAgent, setLaunchAgent] =
    useState<BuiltinAgentWorkflowItem | null>(null);
  const [launchTemplate, setLaunchTemplate] =
    useState<AgentWorkflowTemplateRecord | null>(null);
  const [launchMatter, setLaunchMatter] = useState<PickedRecordRef | null>(
    null,
  );
  const [launchMatterPickerOpen, setLaunchMatterPickerOpen] = useState(false);
  const [launchContext, setLaunchContext] = useState("");
  const [launchBusy, setLaunchBusy] = useState(false);
  const launchBusyRef = useRef(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Custom Workflow Template Builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [tplCategory, setTplCategory] = useState("litigation");
  const [tplDesc, setTplDesc] = useState("");
  const [tplSteps, setTplSteps] = useState<BuilderDraftStep[]>([
    {
      step_id: "step_1",
      node_type: "document_ingest",
      title: "Ingest & Classify Record",
      description: "Extract structured claims and exhibits",
      depends_on: [],
    },
    {
      step_id: "step_2",
      node_type: "human_approval_checkpoint",
      title: "Partner Approval Checkpoint",
      description: "Review extracted findings before final output",
      depends_on: ["step_1"],
    },
  ]);
  const [builderStepCounter, setBuilderStepCounter] = useState(2);
  const [builderBusy, setBuilderBusy] = useState(false);
  const builderBusyRef = useRef(false);
  const [builderError, setBuilderError] = useState<string | null>(null);

  const [hitlDecision, setHitlDecision] = useState<{
    run: AgentWorkflowRunRecord;
    approved: boolean;
  } | null>(null);
  const [hitlBusy, setHitlBusy] = useState(false);
  const hitlBusyRef = useRef(false);
  const [hitlError, setHitlError] = useState<string | null>(null);

  const [audioSearch, setAudioSearch] = useState("");
  const debouncedAudioSearch = useDebouncedValue(audioSearch, 250);
  const [audioSearchResult, setAudioSearchResult] =
    useState<AudioTranscriptSearchResult | null>(null);
  const [audioSearchBusy, setAudioSearchBusy] = useState(false);
  const audioSearchBusyRef = useRef(false);
  const [audioSearchError, setAudioSearchError] = useState<string | null>(null);

  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTitle, setIngestTitle] = useState("");
  const [ingestKind, setIngestKind] = useState<RecordingKind>("court_hearing");
  const [ingestLang, setIngestLang] = useState<IndicLanguageCode>("en-IN");
  const [ingestText, setIngestText] = useState("");
  const [ingestMediaFilename, setIngestMediaFilename] = useState<string | null>(
    null,
  );
  const [ingestMatter, setIngestMatter] = useState<PickedRecordRef | null>(
    null,
  );
  const [ingestMatterPickerOpen, setIngestMatterPickerOpen] = useState(false);
  const [ingestPleading, setIngestPleading] = useState("");
  const [ingestPickingFile, setIngestPickingFile] = useState(false);
  const [ingestBusy, setIngestBusy] = useState(false);
  const ingestBusyRef = useRef(false);
  const [ingestError, setIngestError] = useState<string | null>(null);

  // Retain last ready runs & runDetail across 4s background polls so FlatList/detail never flash to SkeletonRows or lose scroll position
  const [lastReadyRuns, setLastReadyRuns] = useState<
    AgentWorkflowRunRecord[] | null
  >(null);
  const [lastReadyRunDetail, setLastReadyRunDetail] = useState<{
    id: string;
    data: AgentWorkflowRunRecord;
  } | null>(null);

  useEffect(() => {
    if (initialWorkflowId) {
      setTab("runs");
      setSelectedRunId(initialWorkflowId);
    }
  }, [initialWorkflowId]);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (selectedRunId) {
        setSelectedRunId(null);
        return true;
      }
      if (selectedTranscript) {
        setSelectedTranscript(null);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, selectedRunId, selectedTranscript]);

  const catalogRes = useResource(
    `wf-catalog:${category}`,
    (signal) =>
      repo.workflowCatalog(category === "all" ? undefined : category, signal),
    tab === "agents",
  );
  const templatesRes = useResource(
    "wf-custom-templates",
    (signal) => repo.workflowTemplates(signal),
    tab === "agents",
  );
  const runsRes = useResource(
    "wf-runs",
    (signal) => repo.workflowRuns(undefined, signal),
    tab === "runs",
  );
  const runDetailRes = useResource(
    `wf-run:${selectedRunId ?? "none"}`,
    (signal) => repo.workflowRunDetail(selectedRunId!, signal),
    Boolean(selectedRunId),
  );
  const audioRes = useResource(
    "wf-audio",
    (signal) => repo.audioTranscripts(undefined, signal),
    tab === "audio",
  );

  useEffect(() => {
    if (runsRes.resource.state === "ready") {
      setLastReadyRuns(runsRes.resource.data);
    }
  }, [runsRes.resource]);

  useEffect(() => {
    if (selectedRunId && runDetailRes.resource.state === "ready") {
      setLastReadyRunDetail({
        id: selectedRunId,
        data: runDetailRes.resource.data,
      });
    }
  }, [selectedRunId, runDetailRes.resource]);

  const hasActiveRun =
    runsRes.resource.state === "ready" &&
    runsRes.resource.data.some((r) => ["queued", "running"].includes(r.status));
  const selectedRunActive =
    runDetailRes.resource.state === "ready" &&
    ["queued", "running"].includes(runDetailRes.resource.data.status);

  useEffect(() => {
    if (!hasActiveRun && !selectedRunActive) return;
    const timer = setTimeout(() => {
      if (hasActiveRun) runsRes.reload();
      if (selectedRunActive) runDetailRes.reload();
    }, 4000);
    return () => clearTimeout(timer);
  }, [hasActiveRun, selectedRunActive, runsRes.reload, runDetailRes.reload]);

  const readyRuns =
    runsRes.resource.state === "ready"
      ? runsRes.resource.data
      : runsRes.resource.state === "loading"
        ? lastReadyRuns
        : null;

  const effectiveRunDetailResource =
    runDetailRes.resource.state === "loading" &&
    selectedRunId &&
    lastReadyRunDetail?.id === selectedRunId
      ? ({ state: "ready", data: lastReadyRunDetail.data } as const)
      : runDetailRes.resource;

  const filteredRuns = useMemo(() => {
    if (!readyRuns) return [];
    const q = debouncedRunsSearch.trim().toLowerCase();
    if (!q) return readyRuns;
    return readyRuns.filter(
      (r) =>
        r.workflow_name.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q) ||
        (r.current_step_id ?? "").toLowerCase().includes(q),
    );
  }, [readyRuns, debouncedRunsSearch]);

  const filteredTranscripts = useMemo(() => {
    if (audioRes.resource.state !== "ready") return [];
    const q = debouncedAudioSearch.trim().toLowerCase();
    if (!q) return audioRes.resource.data;
    return audioRes.resource.data.filter(
      (rec) =>
        rec.title.toLowerCase().includes(q) ||
        rec.recording_kind.toLowerCase().includes(q) ||
        rec.language_code.toLowerCase().includes(q) ||
        rec.full_transcript_text.toLowerCase().includes(q),
    );
  }, [audioRes.resource, debouncedAudioSearch]);

  const submitLaunch = async () => {
    if (launchBusy || launchBusyRef.current) return;
    if (!launchAgent && !launchTemplate) return;
    launchBusyRef.current = true;
    setLaunchBusy(true);
    setLaunchError(null);
    try {
      const run = await repo.startWorkflowRun({
        builtin_template_key: launchAgent?.key,
        template_id: launchTemplate?.id,
        matter_id: launchMatter?.id || undefined,
        inputs: launchContext.trim()
          ? { instructions: launchContext.trim() }
          : {},
        auto_approve: false,
      });
      setLaunchMatterPickerOpen(false);
      setLaunchAgent(null);
      setLaunchTemplate(null);
      setLaunchMatter(null);
      setLaunchContext("");
      toast.show(`Started "${run.workflow_name}"`, "success");
      setTab("runs");
      setSelectedRunId(run.id);
      runsRes.reload();
    } catch (err) {
      setLaunchError(readFailure(err).message);
    } finally {
      launchBusyRef.current = false;
      setLaunchBusy(false);
    }
  };

  const addBuilderStep = () => {
    const nextNum = builderStepCounter + 1;
    const prevId = tplSteps.length > 0 ? tplSteps[tplSteps.length - 1].step_id : null;
    setBuilderStepCounter(nextNum);
    setTplSteps((prev) => [
      ...prev,
      {
        step_id: `step_${nextNum}`,
        node_type: "classify",
        title: `Step ${nextNum}`,
        description: "",
        depends_on: prevId ? [prevId] : [],
      },
    ]);
  };

  const removeBuilderStep = (stepId: string) => {
    setTplSteps((prev) => {
      if (prev.length <= 1) return prev;
      return prev
        .filter((s) => s.step_id !== stepId)
        .map((s) => ({
          ...s,
          depends_on: s.depends_on.filter((dep) => dep !== stepId),
        }));
    });
  };

  const toggleStepDependency = (stepIndex: number, depStepId: string) => {
    setTplSteps((prev) =>
      prev.map((step, idx) => {
        if (idx !== stepIndex) return step;
        const exists = step.depends_on.includes(depStepId);
        return {
          ...step,
          depends_on: exists
            ? step.depends_on.filter((d) => d !== depStepId)
            : [...step.depends_on, depStepId],
        };
      }),
    );
  };

  const submitCreateTemplate = async () => {
    if (builderBusy || builderBusyRef.current) return;
    const validationErr = validateWorkflowTemplateInput({
      name: tplName,
      description: tplDesc,
      steps: tplSteps,
    });
    if (validationErr) {
      setBuilderError(validationErr);
      return;
    }
    builderBusyRef.current = true;
    setBuilderBusy(true);
    setBuilderError(null);
    try {
      const created = await repo.createWorkflowTemplate({
        name: tplName.trim(),
        category: tplCategory,
        description: tplDesc.trim(),
        steps: tplSteps,
      });
      setBuilderOpen(false);
      setTplName("");
      setTplDesc("");
      templatesRes.reload();
      toast.show(`Saved workflow "${created.name}"`, "success");
    } catch (err) {
      setBuilderError(
        mutationFailureMessage(err, "Could not save custom workflow template."),
      );
    } finally {
      builderBusyRef.current = false;
      setBuilderBusy(false);
    }
  };

  const submitHitl = async (note: string) => {
    if (!hitlDecision || hitlBusy || hitlBusyRef.current) return;
    hitlBusyRef.current = true;
    setHitlBusy(true);
    setHitlError(null);
    try {
      await repo.decideWorkflowRun(
        hitlDecision.run.id,
        hitlDecision.approved,
        note || undefined,
      );
      toast.show(
        hitlDecision.approved
          ? "Partner approval recorded; workflow resumed."
          : "Workflow run rejected and halted.",
        hitlDecision.approved ? "success" : "info",
      );
      setHitlDecision(null);
      setHitlError(null);
      runDetailRes.reload();
      runsRes.reload();
    } catch (err) {
      setHitlError(
        mutationFailureMessage(err, "Could not record partner approval decision."),
      );
    } finally {
      hitlBusyRef.current = false;
      setHitlBusy(false);
    }
  };

  const runAudioSearch = async () => {
    if (audioSearchBusy || audioSearchBusyRef.current) return;
    const q = audioSearch.trim();
    if (!q) {
      setAudioSearchResult(null);
      setAudioSearchError(null);
      return;
    }
    audioSearchBusyRef.current = true;
    setAudioSearchBusy(true);
    setAudioSearchError(null);
    try {
      const res = await repo.searchAudioTranscripts(q);
      setAudioSearchResult(res);
    } catch (err) {
      setAudioSearchError(readFailure(err).message);
    } finally {
      audioSearchBusyRef.current = false;
      setAudioSearchBusy(false);
    }
  };

  const handlePickCaptionFile = async () => {
    if (ingestPickingFile || ingestBusy) return;
    setIngestPickingFile(true);
    setIngestError(null);
    try {
      const picked = await pickBoundedDocumentBytes({
        types: [
          "text/plain",
          "text/vtt",
          "application/x-subrip",
          "application/octet-stream",
        ],
        maxBytes: MAX_CAPTION_FILE_BYTES,
      });
      if (!picked) return;
      try {
        const decoded = new TextDecoder("utf-8").decode(picked.bytes);
        setIngestText(decoded);
        setIngestMediaFilename(picked.name);
        if (!ingestTitle.trim()) {
          const stem = picked.name
            .replace(/\.[^.]+$/, "")
            .replace(/[_-]+/g, " ")
            .trim();
          if (stem) setIngestTitle(stem);
        }
        toast.show(`Loaded ${picked.name}`, "success");
      } finally {
        picked.bytes.fill(0);
      }
    } catch (err) {
      setIngestError(
        mutationFailureMessage(err, "Could not read transcript/caption file."),
      );
    } finally {
      setIngestPickingFile(false);
    }
  };

  const submitIngest = async () => {
    if (ingestBusy || ingestBusyRef.current) return;
    if (ingestTitle.trim().length < 2 || ingestText.trim().length < 5) {
      setIngestError("Enter a title and transcript/caption text.");
      return;
    }
    ingestBusyRef.current = true;
    setIngestBusy(true);
    setIngestError(null);
    try {
      const rec = await repo.ingestAudioTranscript({
        title: ingestTitle,
        recording_kind: ingestKind,
        language_code: ingestLang,
        transcript_or_caption_text: ingestText,
        media_filename: ingestMediaFilename,
        matter_id: ingestMatter?.id || undefined,
        pleading_reference_text: ingestPleading || undefined,
      });
      setIngestMatterPickerOpen(false);
      setIngestOpen(false);
      setIngestTitle("");
      setIngestText("");
      setIngestMediaFilename(null);
      setIngestMatter(null);
      setIngestPleading("");
      toast.show("Transcript diarized & audited.", "success");
      setSelectedTranscript(rec);
      audioRes.reload();
    } catch (err) {
      setIngestError(readFailure(err).message);
    } finally {
      ingestBusyRef.current = false;
      setIngestBusy(false);
    }
  };

  if (selectedRunId) {
    return (
      <ScreenKeyboardScroll
        refreshControl={
          <RefreshControl
            refreshing={
              runDetailRes.resource.state === "loading" &&
              effectiveRunDetailResource.state !== "ready"
            }
            onRefresh={runDetailRes.reload}
          />
        }
      >
        <View style={styles.row}>
          <ActionChip
            label="All Runs"
            icon="chevron-back"
            variant="outline"
            onPress={() => setSelectedRunId(null)}
          />
        </View>
        <ResourceView
          resource={effectiveRunDetailResource}
          reload={runDetailRes.reload}
        >
          {(run) => (
            <View style={{ gap: 14 }}>
              <RegisterHeader
                eyebrow={`Durable Agent Run · ${formatEnumLabel(run.durable_dispatch_mode)}`}
                title={run.workflow_name}
                subtitle={`Started ${formatShortDateTime(run.started_at ?? run.created_at)}`}
              />
              <View style={styles.row}>
                <StatusMarker status={run.status} />
                {run.current_step_id ? (
                  <Text style={styles.mono}>
                    Step: {formatEnumLabel(run.current_step_id)}
                  </Text>
                ) : null}
                {run.matter_id && onOpenMatter ? (
                  <ActionChip
                    label="Open Matter"
                    icon="briefcase-outline"
                    variant="outline"
                    onPress={() => onOpenMatter(run.matter_id!)}
                  />
                ) : null}
              </View>

              {run.status === "awaiting_approval" && canApprove ? (
                <SurfaceCard accentColor={colors.warning}>
                  <Text style={styles.heading}>
                    Partner Checkpoint Required
                  </Text>
                  <Text style={styles.body}>
                    Review completed steps below before approving continuation
                    or halting this workflow run.
                  </Text>
                  <View style={styles.row}>
                    <ActionChip
                      testID="wf-hitl-approve"
                      label="Approve & Resume"
                      icon="checkmark-circle-outline"
                      variant="primary"
                      onPress={() => {
                        setHitlError(null);
                        setHitlDecision({ run, approved: true });
                      }}
                    />
                    <ActionChip
                      testID="wf-hitl-reject"
                      label="Reject & Halt"
                      icon="close-circle"
                      variant="danger"
                      onPress={() => {
                        setHitlError(null);
                        setHitlDecision({ run, approved: false });
                      }}
                    />
                  </View>
                </SurfaceCard>
              ) : null}

              {run.approval_note ? (
                <InlineBanner
                  tone="info"
                  message={`Partner decision note: ${run.approval_note}`}
                />
              ) : null}

              <SectionRule
                title="Execution Ledger"
                count={run.step_results.length}
              />
              {run.step_results.length === 0 ? (
                <Empty
                  title="No steps recorded yet"
                  message="Pull to refresh to inspect durable step progress."
                />
              ) : (
                run.step_results.map((step) => (
                  <SurfaceCard key={step.step_id}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.heading, { fontSize: 15, flex: 1, minWidth: 0 }]}>
                        {step.title}
                      </Text>
                      <StatusMarker status={step.status} />
                    </View>
                    <Text style={styles.muted}>
                      {formatEnumLabel(step.node_type)}
                      {step.executed_at
                        ? ` · ${formatShortDateTime(step.executed_at)}`
                        : ""}
                    </Text>
                    {step.summary ? (
                      <Text style={styles.body}>{step.summary}</Text>
                    ) : null}
                  </SurfaceCard>
                ))
              )}

              {run.final_output_markdown ? (
                <View style={{ gap: 8 }}>
                  <SectionRule title="Workflow Output" />
                  <SurfaceCard>
                    <Text selectable style={styles.body}>
                      {run.final_output_markdown}
                    </Text>
                  </SurfaceCard>
                </View>
              ) : null}
            </View>
          )}
        </ResourceView>

        <ConfirmSheet
          testID="wf-hitl-confirm"
          visible={Boolean(hitlDecision)}
          title={
            hitlDecision?.approved
              ? "Approve Partner Checkpoint"
              : "Reject & Halt Workflow"
          }
          message={
            hitlDecision?.approved
              ? `Resume "${hitlDecision.run.workflow_name}" past the partner approval checkpoint?`
              : `Halt "${hitlDecision?.run.workflow_name}" at the Partner checkpoint?`
          }
          confirmLabel={
            hitlDecision?.approved ? "Approve & Resume" : "Reject & Halt"
          }
          destructive={!hitlDecision?.approved}
          busy={hitlBusy}
          error={hitlError}
          noteLabel="Partner review note (optional)"
          notePlaceholder="Record basis for approval or instructions..."
          onConfirm={submitHitl}
          onCancel={() => {
            if (!hitlBusy) {
              setHitlDecision(null);
              setHitlError(null);
            }
          }}
        />
      </ScreenKeyboardScroll>
    );
  }

  if (selectedTranscript) {
    return (
      <ScreenKeyboardScroll>
        <View style={styles.row}>
          <ActionChip
            label="Transcripts"
            icon="chevron-back"
            variant="outline"
            onPress={() => setSelectedTranscript(null)}
          />
          {selectedTranscript.matter_id && onOpenMatter ? (
            <ActionChip
              label="Open Matter"
              icon="briefcase-outline"
              variant="outline"
              onPress={() => onOpenMatter(selectedTranscript.matter_id!)}
            />
          ) : null}
        </View>
        <RegisterHeader
          eyebrow={`${formatEnumLabel(selectedTranscript.recording_kind)} · ${selectedTranscript.language_code}`}
          title={selectedTranscript.title}
          subtitle={`${selectedTranscript.segments.length} diarized segments · ${selectedTranscript.contradictions.length} pleading contradiction(s)`}
        />

        {selectedTranscript.contradictions.length > 0 ? (
          <View style={{ gap: 10 }}>
            <SectionRule
              title="Pleading Contradiction Alerts"
              count={selectedTranscript.contradictions.length}
            />
            {selectedTranscript.contradictions.map((c) => (
              <SurfaceCard
                key={c.contradiction_id}
                accentColor={
                  c.severity === "high" ? colors.danger : colors.warning
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.mono, { flex: 1, minWidth: 0 }]}>
                    [{c.timestamp_label}] {c.speaker}
                  </Text>
                  <StatusMarker status={c.severity} />
                </View>
                <Text style={styles.body}>Oral: &ldquo;{c.oral_statement}&rdquo;</Text>
                {c.pleading_excerpt ? (
                  <Text style={styles.muted}>
                    Pleading: &ldquo;{c.pleading_excerpt}&rdquo;
                  </Text>
                ) : null}
                <Text style={[styles.body, { fontFamily: fonts.sansMedium }]}>
                  {c.explanation}
                </Text>
              </SurfaceCard>
            ))}
          </View>
        ) : null}

        {selectedTranscript.summary_markdown ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Hearing Summary" />
            <SurfaceCard>
              <Text selectable style={styles.body}>
                {selectedTranscript.summary_markdown}
              </Text>
            </SurfaceCard>
          </View>
        ) : null}

        <SectionRule
          title="Diarized Transcript"
          count={selectedTranscript.segments.length}
        />
        {selectedTranscript.segments.length === 0 ? (
          <SurfaceCard>
            <Text selectable style={styles.body}>
              {selectedTranscript.full_transcript_text}
            </Text>
          </SurfaceCard>
        ) : (
          selectedTranscript.segments.map((seg) => (
            <SurfaceCard key={seg.segment_index}>
              <View style={styles.row}>
                <Text style={[styles.mono, { color: colors.brand }]}>
                  [{seg.timestamp_label}]
                </Text>
                <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
                  {seg.speaker}
                </Text>
              </View>
              <Text selectable style={styles.body}>
                {seg.text}
              </Text>
            </SurfaceCard>
          ))
        )}
      </ScreenKeyboardScroll>
    );
  }

  const activeLaunchName = launchAgent?.name ?? launchTemplate?.name ?? "Run Workflow";
  const activeLaunchHasHitl = Boolean(
    launchAgent?.has_hitl_checkpoint ||
      launchTemplate?.steps.some(
        (s) => s.node_type === "human_approval_checkpoint",
      ),
  );

  const headerBlock = (
    <View style={{ gap: 14 }}>
      <RegisterHeader
        testID="screen-agentic-workflows"
        eyebrow="Durable Legal Automation"
        title="Agentic Workflows & Audio"
        subtitle="Pre-built multi-step legal agents with Partner approval checkpoints & diarized transcripts"
      />

      <HorizontalTabStrip
        tabs={[
          { value: "agents" as const, label: "Legal Agents" },
          { value: "runs" as const, label: "Runs & Approvals" },
          { value: "audio" as const, label: "Audio Transcripts" },
        ]}
        value={tab}
        onChange={setTab}
      />
    </View>
  );

  const readyTranscripts =
    audioRes.resource.state === "ready" ? audioRes.resource.data : null;
  const filteredTemplates =
    templatesRes.resource.state === "ready"
      ? templatesRes.resource.data.filter(
          (tpl) => category === "all" || tpl.category === category,
        )
      : [];

  return (
    <View style={styles.fill}>
      {tab === "agents" ? (
        <ScreenKeyboardScroll
          refreshControl={
            <RefreshControl
              refreshing={catalogRes.resource.state === "loading"}
              onRefresh={() => {
                catalogRes.reload();
                templatesRes.reload();
              }}
            />
          }
        >
          {headerBlock}
          <View style={{ gap: 12 }}>
            <View style={styles.row}>
              {canLaunch ? (
                <ActionChip
                  testID="wf-create-template-open"
                  label="New Custom Workflow"
                  icon="add-outline"
                  variant="primary"
                  onPress={() => {
                    setBuilderError(null);
                    setBuilderOpen(true);
                  }}
                />
              ) : null}
            </View>
            <FilterChipRow
              options={WORKFLOW_CATEGORIES}
              value={category}
              onChange={setCategory}
            />

            {filteredTemplates.length > 0 ? (
              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Custom Workflow Templates"
                  count={filteredTemplates.length}
                />
                {filteredTemplates.map((tpl) => (
                    <SurfaceCard key={tpl.id} testID={`wf-template-${tpl.id}`}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "flex-start",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text style={styles.sectionLabel}>
                            Custom · {formatEnumLabel(tpl.category)} ·{" "}
                            {tpl.steps.length} steps
                          </Text>
                          <Text style={[styles.heading, { fontSize: 16 }]}>
                            {tpl.name}
                          </Text>
                        </View>
                        <StatusMarker status="active" label="Custom workflow" />
                      </View>
                      <Text style={styles.body}>{tpl.description}</Text>
                      <View style={{ gap: 3, paddingTop: 2 }}>
                        {tpl.steps.map((st, idx) => {
                          const deps = formatStepDependencies(st, tpl.steps);
                          return (
                            <View key={st.step_id} style={{ gap: 1 }}>
                              <Text style={styles.muted}>
                                {idx + 1}. {st.title} (
                                {formatEnumLabel(st.node_type)})
                              </Text>
                              {deps ? (
                                <Text
                                  style={[
                                    styles.label,
                                    { paddingLeft: 14, color: colors.brand },
                                  ]}
                                >
                                  Depends on: {deps}
                                </Text>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                      {canLaunch ? (
                        <View style={[styles.row, { paddingTop: 4 }]}>
                          <ActionChip
                            testID={`launch-template-${tpl.id}`}
                            label="Run Template"
                            icon="git-branch-outline"
                            variant="secondary"
                            onPress={() => {
                              setLaunchError(null);
                              setLaunchMatterPickerOpen(false);
                              setLaunchAgent(null);
                              setLaunchTemplate(tpl);
                            }}
                          />
                        </View>
                      ) : null}
                    </SurfaceCard>
                  ))}
              </View>
            ) : null}

            <ResourceView
              resource={catalogRes.resource}
              reload={catalogRes.reload}
            >
              {(catalog) => (
                <View style={{ gap: 10 }}>
                  <CounterStrip
                    items={[
                      {
                        key: "total",
                        label: "Built-in Agents",
                        value: String(catalog.total_builtin_agents),
                      },
                      {
                        key: "visible",
                        label: "Showing",
                        value: String(catalog.agents.length),
                      },
                      {
                        key: "mode",
                        label: "Runtime",
                        value: formatEnumLabel(catalog.durable_backend_mode),
                      },
                    ]}
                  />
                  {catalog.agents.map((agent) => (
                    <SurfaceCard key={agent.key}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "flex-start",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text style={styles.sectionLabel}>
                            {agent.category_label} · {agent.steps.length} steps
                          </Text>
                          <Text style={[styles.heading, { fontSize: 16 }]}>
                            {agent.name}
                          </Text>
                        </View>
                        {agent.has_hitl_checkpoint ? (
                          <StatusMarker
                            status="awaiting_approval"
                            label="Partner approval"
                          />
                        ) : null}
                      </View>
                      <Text style={styles.body}>{agent.description}</Text>
                      <View style={{ gap: 3, paddingTop: 2 }}>
                        {agent.steps.slice(0, 4).map((st, idx) => {
                          const deps = formatStepDependencies(st, agent.steps);
                          return (
                            <View key={st.step_id} style={{ gap: 1 }}>
                              <Text style={styles.muted}>
                                {idx + 1}. {st.title} (
                                {formatEnumLabel(st.node_type)})
                              </Text>
                              {deps ? (
                                <Text
                                  style={[
                                    styles.label,
                                    { paddingLeft: 14, color: colors.brand },
                                  ]}
                                >
                                  Depends on: {deps}
                                </Text>
                              ) : null}
                            </View>
                          );
                        })}
                        {agent.steps.length > 4 ? (
                          <Text style={styles.muted}>
                            +{agent.steps.length - 4} more step(s)
                          </Text>
                        ) : null}
                      </View>
                      {canLaunch ? (
                        <View style={[styles.row, { paddingTop: 4 }]}>
                          <ActionChip
                            testID={`launch-agent-${agent.key}`}
                            label="Run Agent"
                            icon="git-branch-outline"
                            variant="primary"
                            onPress={() => {
                              setLaunchError(null);
                              setLaunchMatterPickerOpen(false);
                              setLaunchTemplate(null);
                              setLaunchAgent(agent);
                            }}
                          />
                        </View>
                      ) : null}
                    </SurfaceCard>
                  ))}
                </View>
              )}
            </ResourceView>
          </View>
        </ScreenKeyboardScroll>
      ) : null}

      {tab === "runs" ? (
        <FlatList<AgentWorkflowRunRecord>
          testID="wf-runs-list"
          data={readyRuns ? filteredRuns : []}
          keyExtractor={(run) => run.id}
          initialNumToRender={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={runsRes.resource.state === "loading" && !readyRuns}
              onRefresh={runsRes.reload}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {headerBlock}
              <SearchBar
                testID="wf-runs-search"
                value={runsSearch}
                onChangeText={setRunsSearch}
                onClear={() => setRunsSearch("")}
                placeholder="Filter workflow runs by agent, status, or step..."
              />
              {readyRuns ? (
                <CounterStrip
                  items={[
                    {
                      key: "all",
                      label: "Total Runs",
                      value: String(readyRuns.length),
                    },
                    {
                      key: "hitl",
                      label: "Partner approval",
                      value: String(
                        readyRuns.filter(
                          (r) => r.status === "awaiting_approval",
                        ).length,
                      ),
                      tone:
                        readyRuns.some((r) => r.status === "awaiting_approval")
                          ? "warning"
                          : "default",
                    },
                    {
                      key: "done",
                      label: "Completed",
                      value: String(
                        readyRuns.filter((r) => r.status === "completed")
                          .length,
                      ),
                      tone: "success",
                    },
                  ]}
                />
              ) : null}
            </View>
          }
          renderItem={({ item: run }) => (
            <SurfaceCard
              testID={`wf-run-${run.id}`}
              accentColor={
                run.status === "awaiting_approval" ? colors.warning : undefined
              }
              onPress={() => setSelectedRunId(run.id)}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Text style={[styles.heading, { fontSize: 15.5, flex: 1, minWidth: 0 }]}>
                  {run.workflow_name}
                </Text>
                <StatusMarker status={run.status} />
              </View>
              <Text style={styles.muted}>
                {run.step_results.length} step(s) executed ·{" "}
                {formatShortDateTime(run.updated_at || run.created_at)}
              </Text>
            </SurfaceCard>
          )}
          ListEmptyComponent={
            !readyRuns ? (
              <ResourceView
                resource={runsRes.resource}
                reload={runsRes.reload}
              >
                {() => null}
              </ResourceView>
            ) : (
              <Empty
                title={
                  debouncedRunsSearch.trim()
                    ? "No matching workflow runs"
                    : "No workflow runs yet"
                }
                message={
                  debouncedRunsSearch.trim()
                    ? "Try clearing the search filter to view all durable runs."
                    : "Launch a pre-built legal agent from the Legal Agents tab to track durable execution here."
                }
              />
            )
          }
        />
      ) : null}

      {tab === "audio" ? (
        <FlatList<AudioTranscriptRecord>
          testID="wf-audio-list"
          data={readyTranscripts ? filteredTranscripts : []}
          keyExtractor={(rec) => rec.id}
          initialNumToRender={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={audioRes.resource.state === "loading"}
              onRefresh={audioRes.reload}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {headerBlock}
              <SearchBar
                testID="wf-audio-search"
                value={audioSearch}
                onChangeText={setAudioSearch}
                onSubmit={runAudioSearch}
                onClear={() => {
                  setAudioSearch("");
                  setAudioSearchResult(null);
                }}
                placeholder={
                  audioSearchBusy
                    ? "Searching transcripts…"
                    : "Search diarized quotes across transcripts..."
                }
              />
              {canLaunch ? (
                <View style={styles.row}>
                  <ActionChip
                    testID="audio-ingest-open"
                    label="Ingest Hearing Transcript"
                    icon="add-outline"
                    variant="primary"
                    onPress={() => {
                      setIngestError(null);
                      setIngestMatterPickerOpen(false);
                      setIngestOpen(true);
                    }}
                  />
                </View>
              ) : null}
              {audioSearchError ? (
                <InlineBanner tone="danger" message={audioSearchError} />
              ) : null}
              {audioSearchResult ? (
                <View style={{ gap: 8 }}>
                  <SectionRule
                    title={`Timestamp Hits for "${audioSearchResult.query}"`}
                    count={audioSearchResult.total_hits}
                  />
                  {audioSearchResult.hits.length === 0 ? (
                    <Empty
                      title="No matching quotes"
                      message="Try a witness name, date, or key phrase from the hearing."
                    />
                  ) : (
                    audioSearchResult.hits.map((hit, idx) => (
                      <SurfaceCard
                        key={`${hit.transcript_id}-${hit.segment_index}-${idx}`}
                      >
                        <Text style={styles.sectionLabel}>
                          {hit.title} · {hit.language_code}
                        </Text>
                        <Text style={[styles.mono, { color: colors.brand }]}>
                          [{hit.timestamp_label}] {hit.speaker}
                        </Text>
                        <Text style={styles.body}>{hit.matched_text}</Text>
                      </SurfaceCard>
                    ))
                  )}
                </View>
              ) : null}
              {readyTranscripts ? (
                <SectionRule
                  title="Hearing & Deposition Transcripts"
                  count={filteredTranscripts.length}
                />
              ) : null}
            </View>
          }
          renderItem={({ item: rec }) => (
            <SurfaceCard
              testID={`wf-transcript-${rec.id}`}
              accentColor={
                rec.contradictions.length > 0 ? colors.warning : undefined
              }
              onPress={() => setSelectedTranscript(rec)}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Text style={[styles.heading, { fontSize: 15.5, flex: 1, minWidth: 0 }]}>
                  {rec.title}
                </Text>
                <StatusMarker
                  status={
                    rec.contradictions.length > 0 ? "warning" : "verified"
                  }
                  label={
                    rec.contradictions.length > 0
                      ? `${rec.contradictions.length} conflict(s)`
                      : rec.language_code
                  }
                />
              </View>
              <Text style={styles.muted}>
                {formatEnumLabel(rec.recording_kind)} · {rec.segments.length}{" "}
                segments · {formatShortDate(rec.created_at)}
              </Text>
            </SurfaceCard>
          )}
          ListEmptyComponent={
            !readyTranscripts ? (
              <ResourceView
                resource={audioRes.resource}
                reload={audioRes.reload}
              >
                {() => null}
              </ResourceView>
            ) : (
              <Empty
                title={
                  debouncedAudioSearch.trim()
                    ? "No matching transcripts"
                    : "No transcripts ingested"
                }
                message={
                  debouncedAudioSearch.trim()
                    ? "Try a different filter term or press Search for timestamped quote hits."
                    : "Ingest WebVTT, SRT, or diarized hearing text to run Indic transcription search and pleading contradiction audits."
                }
              />
            )
          }
        />
      ) : null}

      {/* Launch Agent / Template Sheet */}
      <SheetModal
        visible={Boolean(launchAgent || launchTemplate)}
        title={
          launchMatterPickerOpen
            ? "Select Matter for Agent Run"
            : activeLaunchName
        }
        subtitle={
          launchMatterPickerOpen
            ? "Choose a matter to scope agent execution"
            : activeLaunchHasHitl
              ? "Includes Partner approval checkpoint before finalization"
              : "Durable multi-step execution"
        }
        closeDisabled={launchBusy}
        onClose={() => {
          if (!launchBusy) {
            setLaunchMatterPickerOpen(false);
            setLaunchAgent(null);
            setLaunchTemplate(null);
          }
        }}
      >
        {launchMatterPickerOpen ? (
          <InlineRecordPicker<Matter>
            testID="wf-launch-matter-picker"
            title="Select Matter for Agent Run"
            searchPlaceholder="Search matters by title, code, or CNR…"
            selectedId={launchMatter?.id ?? null}
            selectedLabel={launchMatter?.title ?? null}
            allowClear
            loadPage={(q, cursor, signal) =>
              loadMatterOptions(repository, q, cursor, signal)
            }
            onSelect={(opt) =>
              setLaunchMatter({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setLaunchMatter(null)}
            onBack={() => setLaunchMatterPickerOpen(false)}
            onClose={() => setLaunchMatterPickerOpen(false)}
          />
        ) : (
          <>
            {launchError ? (
              <InlineBanner tone="danger" message={launchError} />
            ) : null}
            <RecordPickerField
              testID="wf-launch-matter-trigger"
              clearTestID="wf-launch-matter-clear"
              label="Scoped Matter (optional)"
              valueLabel={launchMatter?.title ?? null}
              valueSubtitle={launchMatter?.subtitle ?? null}
              placeholder="Select a matter to scope agent execution…"
              onPress={() => setLaunchMatterPickerOpen(true)}
              onClear={() => setLaunchMatter(null)}
            />
            <FocusedInput
              label="Instructions / Matter Facts"
              value={launchContext}
              onChangeText={setLaunchContext}
              placeholder="Summarize key facts, counterparty, relief sought, or focus clauses..."
              multiline
              minHeight={100}
            />
            <View style={[styles.row, { justifyContent: "flex-end" }]}>
              <ActionChip
                label="Cancel"
                variant="outline"
                disabled={launchBusy}
                onPress={() => {
                  setLaunchMatterPickerOpen(false);
                  setLaunchAgent(null);
                  setLaunchTemplate(null);
                }}
              />
              <ActionChip
                testID="wf-launch-submit"
                label={launchBusy ? "Starting…" : "Launch Agent"}
                variant="primary"
                disabled={launchBusy}
                onPress={submitLaunch}
              />
            </View>
          </>
        )}
      </SheetModal>

      {/* Custom Workflow Template Builder Sheet */}
      <SheetModal
        testID="wf-builder-modal"
        visible={builderOpen}
        title="Build Custom Workflow Template"
        subtitle="Define multi-step legal workflow steps and preceding-step dependencies"
        closeDisabled={builderBusy}
        onClose={() => !builderBusy && setBuilderOpen(false)}
      >
        {builderError ? (
          <InlineBanner tone="danger" message={builderError} />
        ) : null}
        <FocusedInput
          testID="wf-builder-name"
          label="Template Name *"
          value={tplName}
          onChangeText={setTplName}
          placeholder="e.g. M&A SPA Clause Audit & Partner Approval"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Practice Category</Text>
          <FilterChipRow
            options={BUILDER_CATEGORIES}
            value={tplCategory}
            onChange={setTplCategory}
          />
        </View>
        <FocusedInput
          testID="wf-builder-desc"
          label="Workflow Description *"
          value={tplDesc}
          onChangeText={setTplDesc}
          placeholder="Describe what this automated workflow checks and produces..."
          multiline
          minHeight={72}
        />

        <SectionRule
          title="Workflow steps"
          count={tplSteps.length}
          actionLabel="Add Step"
          onAction={addBuilderStep}
        />
        {tplSteps.map((st, idx) => {
          const preceding = tplSteps.slice(0, idx);
          return (
            <SurfaceCard key={st.step_id}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Text style={styles.sectionLabel}>
                  Step {idx + 1} · {formatEnumLabel(st.step_id)}
                </Text>
                {tplSteps.length > 1 ? (
                  <ActionChip
                    label="Remove"
                    icon="trash-outline"
                    variant="danger"
                    onPress={() => removeBuilderStep(st.step_id)}
                  />
                ) : null}
              </View>
              <FocusedInput
                label="Step Title *"
                value={st.title}
                onChangeText={(val) =>
                  setTplSteps((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, title: val } : item,
                    ),
                  )
                }
                placeholder="e.g. Verify Citation Treatments"
              />
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Node Type</Text>
                <FilterChipRow
                  options={BUILDER_NODE_TYPES}
                  value={st.node_type}
                  onChange={(val) =>
                    setTplSteps((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, node_type: val } : item,
                      ),
                    )
                  }
                />
              </View>
              <FocusedInput
                label="Step Instructions"
                value={st.description}
                onChangeText={(val) =>
                  setTplSteps((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, description: val } : item,
                    ),
                  )
                }
                placeholder="Optional step instructions..."
              />
              {preceding.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>
                    Depends on preceding step(s)
                  </Text>
                  <View style={[styles.row, { flexWrap: "wrap" }]}>
                    {preceding.map((prevStep) => {
                      const active = st.depends_on.includes(prevStep.step_id);
                      return (
                        <ActionChip
                          key={prevStep.step_id}
                          testID={`wf-dep-${st.step_id}-${prevStep.step_id}`}
                          label={
                            prevStep.title || formatEnumLabel(prevStep.step_id)
                          }
                          icon={
                            active
                              ? "checkmark-circle-outline"
                              : "git-branch-outline"
                          }
                          variant={active ? "selected" : "outline"}
                          onPress={() =>
                            toggleStepDependency(idx, prevStep.step_id)
                          }
                        />
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </SurfaceCard>
          );
        })}

        <ActionChip
          testID="wf-builder-add-step"
          label="Add Step"
          icon="add-outline"
          variant="secondary"
          onPress={addBuilderStep}
        />

        <View style={[styles.row, { justifyContent: "flex-end" }]}>
          <ActionChip
            label="Cancel"
            variant="outline"
            disabled={builderBusy}
            onPress={() => setBuilderOpen(false)}
          />
          <ActionChip
            testID="wf-builder-save"
            label={builderBusy ? "Saving…" : "Save Workflow Template"}
            variant="primary"
            disabled={builderBusy}
            onPress={submitCreateTemplate}
          />
        </View>
      </SheetModal>

      {/* Audio Transcript Ingest Sheet */}
      <SheetModal
        visible={ingestOpen}
        title={
          ingestMatterPickerOpen
            ? "Select Matter for Transcript"
            : "Ingest Hearing Transcript"
        }
        subtitle={
          ingestMatterPickerOpen
            ? "Choose a matter to link this transcript"
            : "Diarizes [MM:SS] speakers and flags contradictions against pleadings"
        }
        closeDisabled={ingestBusy}
        onClose={() => {
          if (!ingestBusy) {
            setIngestMatterPickerOpen(false);
            setIngestOpen(false);
          }
        }}
      >
        {ingestMatterPickerOpen ? (
          <InlineRecordPicker<Matter>
            testID="audio-ingest-matter-picker"
            title="Select Matter for Transcript"
            searchPlaceholder="Search matters by title, code, or CNR…"
            selectedId={ingestMatter?.id ?? null}
            selectedLabel={ingestMatter?.title ?? null}
            allowClear
            loadPage={(q, cursor, signal) =>
              loadMatterOptions(repository, q, cursor, signal)
            }
            onSelect={(opt) =>
              setIngestMatter({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setIngestMatter(null)}
            onBack={() => setIngestMatterPickerOpen(false)}
            onClose={() => setIngestMatterPickerOpen(false)}
          />
        ) : (
          <>
            {ingestError ? (
              <InlineBanner tone="danger" message={ingestError} />
            ) : null}
            <View style={styles.row}>
              <ActionChip
                testID="audio-pick-caption-file"
                label={
                  ingestPickingFile
                    ? "Reading file…"
                    : "Pick .vtt / .srt / .txt file"
                }
                icon="cloud-upload-outline"
                variant="secondary"
                disabled={ingestPickingFile || ingestBusy}
                onPress={() => void handlePickCaptionFile()}
              />
              {ingestMediaFilename ? (
                <StatusMarker status="verified" label={ingestMediaFilename} />
              ) : null}
            </View>
            <FocusedInput
              label="Hearing / Deposition Title"
              value={ingestTitle}
              onChangeText={setIngestTitle}
              placeholder="e.g. Delhi HC Interim Injunction Hearing — Cross-Exam"
            />
            <RecordPickerField
              testID="audio-ingest-matter-trigger"
              clearTestID="audio-ingest-matter-clear"
              label="Linked Matter (optional)"
              valueLabel={ingestMatter?.title ?? null}
              valueSubtitle={ingestMatter?.subtitle ?? null}
              placeholder="Link transcript to a matter…"
              onPress={() => setIngestMatterPickerOpen(true)}
              onClear={() => setIngestMatter(null)}
            />
            <Text style={styles.sectionLabel}>Recording Type</Text>
            <FilterChipRow
              options={RECORDING_KINDS}
              value={ingestKind}
              onChange={setIngestKind}
            />
            <Text style={styles.sectionLabel}>Indic Language</Text>
            <FilterChipRow
              options={INDIC_LANGUAGES}
              value={ingestLang}
              onChange={setIngestLang}
            />
            <FocusedInput
              label="Transcript / WebVTT / SRT Text"
              value={ingestText}
              onChangeText={setIngestText}
              placeholder="Paste WebVTT, SRT, or timestamped speaker transcript..."
              multiline
              minHeight={110}
            />
            <FocusedInput
              label="Pleading Reference Text (optional for contradiction audit)"
              value={ingestPleading}
              onChangeText={setIngestPleading}
              placeholder="Paste key written statement / affidavit paragraphs to audit oral testimony against..."
              multiline
              minHeight={84}
            />
            <View style={[styles.row, { justifyContent: "flex-end" }]}>
              <ActionChip
                label="Cancel"
                variant="outline"
                disabled={ingestBusy}
                onPress={() => {
                  setIngestMatterPickerOpen(false);
                  setIngestOpen(false);
                }}
              />
              <ActionChip
                testID="audio-ingest-submit"
                label={ingestBusy ? "Ingesting…" : "Ingest & Audit"}
                variant="primary"
                disabled={ingestBusy}
                onPress={submitIngest}
              />
            </View>
          </>
        )}
      </SheetModal>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. Shared Client Spaces & Cross-Firm GC Panel
// ---------------------------------------------------------------------------

const SHARED_ITEM_TYPES: { value: SharedItemType; label: string }[] = [
  { value: "document", label: "Document" },
  { value: "clause_redline", label: "Clause Redline" },
  { value: "deliverable", label: "Deliverable" },
  { value: "vault_review_table", label: "Review Snapshot" },
];

const COMMENT_STANCES: { value: SharedCommentStance; label: string }[] = [
  { value: "comment", label: "Comment" },
  { value: "accept", label: "Accept" },
  { value: "counter_redline", label: "Counter-Redline" },
  { value: "escalate", label: "Escalate" },
];

const PARTICIPANT_SIDES: {
  value: "client" | "outside_counsel" | "firm";
  label: string;
}[] = [
  { value: "client", label: "Client" },
  { value: "outside_counsel", label: "Outside Counsel" },
  { value: "firm", label: "Firm" },
];

type PendingParticipant = {
  email: string;
  full_name: string;
  organization: string | null;
  side: "firm" | "client" | "outside_counsel";
};

async function loadClientOptions(
  parity: WorkspaceParityRepository | undefined,
  query: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  if (!parity) return { items: [], nextCursor: null };
  const page = await parity.listClients(query || undefined, cursor, signal);
  return {
    items: page.clients.map((c: ClientRecord) => ({
      id: c.id,
      title: c.name,
      subtitle: [
        formatEnumLabel(c.client_type),
        c.city,
        c.primary_contact_email || c.primary_contact_name,
      ]
        .filter(Boolean)
        .join(" · "),
      badgeStatus: c.is_active ? "active" : "archived",
      data: c,
    })),
    nextCursor: page.next_cursor,
  };
}

async function loadVaultOptions(
  legalIntel: LegalIntelVaultsRepository | undefined,
  query: string,
  signal: AbortSignal,
) {
  if (!legalIntel) return { items: [], nextCursor: null };
  const vaults = await legalIntel.listVaults(signal);
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? vaults.filter(
        (v) =>
          v.name.toLowerCase().includes(needle) ||
          v.vault_code.toLowerCase().includes(needle) ||
          (v.linked_matter_code ?? "").toLowerCase().includes(needle),
      )
    : vaults;
  return {
    items: filtered.map((v: VaultRecord) => ({
      id: v.id,
      title: v.name,
      subtitle: [
        v.vault_code,
        `${v.document_count} doc${v.document_count === 1 ? "" : "s"}`,
        v.linked_matter_code ? `Matter ${v.linked_matter_code}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      badgeStatus: v.status,
      data: v,
    })),
    nextCursor: null,
  };
}

export function SharedSpacesScreen({
  repo,
  repository,
  parity,
  legalIntel,
  capabilities,
  onOpenMatter,
  backHandler,
  initialSpaceId,
}: {
  repo: WorkflowsSpacesAdminRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  capabilities?: string[];
  onOpenMatter?: (matterId: string) => void;
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
  initialSpaceId?: string;
}) {
  const toast = useToast();
  const canWrite =
    hasCap(capabilities, "matters:write") ||
    hasCap(capabilities, "shared_spaces:write");

  const [tab, setTab] = useState<"spaces" | "gc-panel">("spaces");
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(
    initialSpaceId ?? null,
  );
  const [detailTab, setDetailTab] = useState<"items" | "ask">("items");

  useEffect(() => {
    if (initialSpaceId) {
      setTab("spaces");
      setSelectedSpaceId(initialSpaceId);
    }
  }, [initialSpaceId]);

  const [createOpen, setCreateOpen] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceDesc, setSpaceDesc] = useState("");
  const [spaceMatter, setSpaceMatter] = useState<PickedRecordRef | null>(null);
  const [spaceClient, setSpaceClient] = useState<PickedRecordRef | null>(null);
  const [spaceVault, setSpaceVault] = useState<PickedRecordRef | null>(null);
  const [createPicker, setCreatePicker] = useState<
    null | "matter" | "client" | "vault"
  >(null);
  const [spaceParticipants, setSpaceParticipants] = useState<
    PendingParticipant[]
  >([]);
  const [partName, setPartName] = useState("");
  const [partEmail, setPartEmail] = useState("");
  const [partOrg, setPartOrg] = useState("");
  const [partSide, setPartSide] = useState<
    "client" | "outside_counsel" | "firm"
  >("client");
  const [allowUploads, setAllowUploads] = useState(true);
  const [allowAiQa, setAllowAiQa] = useState(true);
  const [requireMfa, setRequireMfa] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [itemOpen, setItemOpen] = useState(false);
  const [itemType, setItemType] = useState<SharedItemType>("document");
  const [itemTitle, setItemTitle] = useState("");
  const [itemClause, setItemClause] = useState("");
  const [itemContent, setItemContent] = useState("");
  const [itemDueOn, setItemDueOn] = useState("");
  const [shareMatter, setShareMatter] = useState<PickedRecordRef | null>(null);
  const [shareDraft, setShareDraft] = useState<PickedRecordRef | null>(null);
  const [shareVault, setShareVault] = useState<PickedRecordRef | null>(null);
  const [shareReviewTable, setShareReviewTable] =
    useState<PickedRecordRef | null>(null);
  const [shareClause, setShareClause] = useState<PickedRecordRef | null>(null);
  const [sharePicker, setSharePicker] = useState<
    null | "vault" | "table" | "matter" | "draft" | "clause"
  >(null);
  const [sharePickingFile, setSharePickingFile] = useState(false);
  const [itemBusy, setItemBusy] = useState(false);
  const [itemError, setItemError] = useState<string | null>(null);

  const [commentItem, setCommentItem] = useState<SharedSpaceItem | null>(null);
  const [commentStance, setCommentStance] =
    useState<SharedCommentStance>("comment");
  const [commentBody, setCommentBody] = useState("");
  const [commentRedline, setCommentRedline] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const [askQuestion, setAskQuestion] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askResult, setAskResult] = useState<SharedSpaceAskResult | null>(null);

  const createSpaceBusyRef = useRef(false);
  const shareItemBusyRef = useRef(false);
  const commentBusyRef = useRef(false);
  const askBusyRef = useRef(false);
  const askSpaceEpochRef = useRef(0);

  const resetShareModalState = () => {
    setSharePicker(null);
    setItemType("document");
    setItemTitle("");
    setItemClause("");
    setItemContent("");
    setItemDueOn("");
    setShareMatter(null);
    setShareDraft(null);
    setShareVault(null);
    setShareReviewTable(null);
    setShareClause(null);
    setItemError(null);
  };

  useEffect(() => {
    askSpaceEpochRef.current += 1;
    setDetailTab("items");
    setItemOpen(false);
    resetShareModalState();
    setCommentItem(null);
    setCommentStance("comment");
    setCommentBody("");
    setCommentRedline("");
    setCommentError(null);
    setAskQuestion("");
    setAskResult(null);
    setAskError(null);
  }, [selectedSpaceId]);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (selectedSpaceId) {
        setSelectedSpaceId(null);
        setAskResult(null);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, selectedSpaceId]);

  const spacesRes = useResource(
    "shared-spaces-list",
    (signal) => repo.sharedSpaces(undefined, signal),
    tab === "spaces" && !selectedSpaceId,
  );
  const spaceDetailRes = useResource(
    `shared-space:${selectedSpaceId ?? "none"}`,
    (signal) => repo.sharedSpaceDetail(selectedSpaceId!, signal),
    Boolean(selectedSpaceId),
  );
  const gcPanelRes = useResource(
    "gc-panel-dashboard",
    (signal) => repo.gcPanelDashboard(signal),
    tab === "gc-panel",
  );

  const addPendingParticipant = () => {
    const cleanName = partName.trim();
    const cleanEmail = partEmail.trim().toLowerCase();
    if (!cleanName || !cleanEmail || !cleanEmail.includes("@")) {
      setCreateError("Enter participant full name and valid email address.");
      return;
    }
    if (spaceParticipants.some((p) => p.email.toLowerCase() === cleanEmail)) {
      setCreateError("That participant email is already in the invite list.");
      return;
    }
    setCreateError(null);
    setSpaceParticipants((prev) => [
      ...prev,
      {
        full_name: cleanName,
        email: cleanEmail,
        organization: partOrg.trim() || null,
        side: partSide,
      },
    ]);
    setPartName("");
    setPartEmail("");
    setPartOrg("");
  };

  const removePendingParticipant = (email: string) => {
    setSpaceParticipants((prev) => prev.filter((p) => p.email !== email));
  };

  const submitCreateSpace = async () => {
    if (createBusy || createSpaceBusyRef.current) return;
    if (spaceName.trim().length < 2) {
      setCreateError("Space name must be at least 2 characters.");
      return;
    }
    createSpaceBusyRef.current = true;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await repo.createSharedSpace({
        name: spaceName,
        description: spaceDesc || undefined,
        matter_id: spaceMatter?.id ?? null,
        client_id: spaceClient?.id ?? null,
        vault_id: spaceVault?.id ?? null,
        participants:
          spaceParticipants.length > 0 ? spaceParticipants : undefined,
        allow_client_uploads: allowUploads,
        allow_shared_ai_qa: allowAiQa,
        require_portal_mfa: requireMfa,
      });
      setCreatePicker(null);
      setCreateOpen(false);
      setSpaceName("");
      setSpaceDesc("");
      setSpaceMatter(null);
      setSpaceClient(null);
      setSpaceVault(null);
      setSpaceParticipants([]);
      toast.show(`Created "${created.name}"`, "success");
      setSelectedSpaceId(created.id);
      spacesRes.reload();
    } catch (err) {
      setCreateError(readFailure(err).message);
    } finally {
      createSpaceBusyRef.current = false;
      setCreateBusy(false);
    }
  };

  const handlePickLocalShareFile = async () => {
    if (sharePickingFile || itemBusy) return;
    setSharePickingFile(true);
    setItemError(null);
    let pickedBytes: Uint8Array | null = null;
    try {
      const picked = await pickBoundedDocumentBytes({
        types: [
          "text/plain",
          "text/markdown",
          "text/csv",
          "text/vtt",
          "application/x-subrip",
        ],
        maxBytes: MAX_CAPTION_FILE_BYTES,
      });
      if (!picked) return;
      pickedBytes = picked.bytes;
      const decoded = new TextDecoder("utf-8", { fatal: false }).decode(
        picked.bytes,
      );
      if (!decoded.trim()) {
        setItemError("Selected file contains no readable text.");
        return;
      }
      setItemContent(decoded);
      if (!itemTitle.trim()) {
        const stem = picked.name.replace(/\.[^.]+$/, "").trim();
        if (stem) setItemTitle(stem);
      }
      toast.show(`Loaded ${picked.name}`, "success");
    } catch (err) {
      setItemError(
        mutationFailureMessage(err, "Could not read local text file."),
      );
    } finally {
      pickedBytes?.fill(0);
      setSharePickingFile(false);
    }
  };

  const openShareModalForSpace = (space: SharedClientSpace) => {
    resetShareModalState();
    if (space.matter_id) {
      setShareMatter({
        id: space.matter_id,
        title: space.matter_title || space.matter_code || "Linked Matter",
        subtitle: space.matter_code ?? undefined,
      });
    }
    if (space.vault_id) {
      setShareVault({
        id: space.vault_id,
        title: space.vault_name || "Linked Vault",
      });
    }
    setItemOpen(true);
  };

  const submitShareItem = async () => {
    if (itemBusy || shareItemBusyRef.current) return;
    if (!selectedSpaceId) return;
    if (itemTitle.trim().length < 2) {
      setItemError("Enter a title for the shared item.");
      return;
    }
    if (
      itemType === "vault_review_table" &&
      !shareReviewTable?.id &&
      !itemContent.trim()
    ) {
      setItemError("Select a Vault Review Table or enter snapshot content.");
      return;
    }
    shareItemBusyRef.current = true;
    setItemBusy(true);
    setItemError(null);
    try {
      await repo.addSharedSpaceItem(selectedSpaceId, {
        item_type: itemType,
        title: itemTitle,
        content_text: itemContent,
        clause_ref: itemClause || undefined,
        vault_review_table_id:
          itemType === "vault_review_table"
            ? (shareReviewTable?.id ?? null)
            : null,
        turnaround_due_on: itemDueOn.trim() || null,
      });
      setItemOpen(false);
      resetShareModalState();
      toast.show("Shared into client space.", "success");
      spaceDetailRes.reload();
    } catch (err) {
      setItemError(readFailure(err).message);
    } finally {
      shareItemBusyRef.current = false;
      setItemBusy(false);
    }
  };

  const submitComment = async () => {
    if (commentBusy || commentBusyRef.current) return;
    if (!selectedSpaceId || !commentItem) return;
    if (!commentBody.trim()) {
      setCommentError("Enter your comment or redline rationale.");
      return;
    }
    commentBusyRef.current = true;
    setCommentBusy(true);
    setCommentError(null);
    try {
      await repo.addSharedSpaceComment(selectedSpaceId, {
        item_id: commentItem.item_id,
        stance: commentStance,
        body: commentBody,
        clause_ref: commentItem.clause_ref ?? undefined,
        proposed_redline_text:
          commentStance === "counter_redline" ? commentRedline : undefined,
      });
      setCommentItem(null);
      setCommentBody("");
      setCommentRedline("");
      toast.show("Response posted to shared thread.", "success");
      spaceDetailRes.reload();
    } catch (err) {
      setCommentError(readFailure(err).message);
    } finally {
      commentBusyRef.current = false;
      setCommentBusy(false);
    }
  };

  const submitAskSpace = async () => {
    if (askBusy || askBusyRef.current) return;
    if (!selectedSpaceId || askQuestion.trim().length < 3) return;
    const epoch = ++askSpaceEpochRef.current;
    askBusyRef.current = true;
    setAskBusy(true);
    setAskError(null);
    try {
      const res = await repo.askSharedSpace(selectedSpaceId, askQuestion);
      if (askSpaceEpochRef.current !== epoch) return;
      setAskResult(res);
    } catch (err) {
      if (askSpaceEpochRef.current !== epoch) return;
      setAskError(readFailure(err).message);
    } finally {
      askBusyRef.current = false;
      setAskBusy(false);
    }
  };

  if (selectedSpaceId) {
    return (
      <ScreenKeyboardScroll
        refreshControl={
          <RefreshControl
            refreshing={spaceDetailRes.resource.state === "loading"}
            onRefresh={spaceDetailRes.reload}
          />
        }
      >
        <View style={styles.row}>
          <ActionChip
            label="All Spaces"
            icon="chevron-back"
            variant="outline"
            onPress={() => {
              setSelectedSpaceId(null);
              setAskResult(null);
            }}
          />
        </View>
        <ResourceView
          resource={spaceDetailRes.resource}
          reload={spaceDetailRes.reload}
        >
          {(space: SharedClientSpace) => (
            <View style={{ gap: 12 }}>
              <RegisterHeader
                eyebrow={
                  space.matter_code
                    ? `Shared Space · ${space.matter_code}`
                    : "Shared Client Space"
                }
                title={space.name}
                subtitle={
                  space.description ||
                  `${space.participants.length} participant(s) · ${space.items.length} shared item(s)`
                }
              />
              <View style={styles.row}>
                <StatusMarker status={space.status} />
                {space.client_name ? (
                  <StatusMarker
                    status="info"
                    label={`Client: ${space.client_name}`}
                  />
                ) : null}
                {space.vault_name ? (
                  <StatusMarker
                    status="info"
                    label={`Vault: ${space.vault_name}`}
                  />
                ) : null}
                {space.allow_shared_ai_qa ? (
                  <StatusMarker status="verified" label="Space AI Enabled" />
                ) : null}
                {space.require_portal_mfa ? (
                  <StatusMarker status="info" label="Portal MFA" />
                ) : null}
                {space.matter_id && onOpenMatter ? (
                  <ActionChip
                    label="Open Matter"
                    icon="briefcase-outline"
                    variant="outline"
                    onPress={() => onOpenMatter(space.matter_id!)}
                  />
                ) : null}
              </View>

              <SurfaceCard testID="space-participants-roster">
                <SectionRule
                  title="Participants Roster"
                  count={space.participants.length}
                  icon="people-outline"
                />
                {space.participants.length === 0 ? (
                  <Text style={styles.muted}>
                    No external participants invited yet.
                  </Text>
                ) : (
                  <View style={{ gap: 8 }}>
                    {space.participants.map((p) => (
                      <View
                        key={`${p.email}-${p.side}`}
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text
                            style={[
                              styles.body,
                              { fontFamily: fonts.sansSemiBold },
                            ]}
                          >
                            {p.full_name}
                            {p.organization ? ` · ${p.organization}` : ""}
                          </Text>
                          <Text style={styles.muted}>{p.email}</Text>
                        </View>
                        <StatusMarker
                          status={p.side}
                          label={formatEnumLabel(p.side)}
                        />
                      </View>
                    ))}
                  </View>
                )}
              </SurfaceCard>

              <HorizontalTabStrip
                tabs={[
                  {
                    value: "items" as const,
                    label: "Shared Items",
                    count: space.items.length,
                  },
                  { value: "ask" as const, label: "Ask Space AI" },
                ]}
                value={detailTab}
                onChange={setDetailTab}
              />

              {detailTab === "items" ? (
                <View style={{ gap: 10 }}>
                  {canWrite ? (
                    <View style={styles.row}>
                      <ActionChip
                        testID="space-add-item"
                        label="Share Item / Redline"
                        icon="add-outline"
                        variant="primary"
                        onPress={() => openShareModalForSpace(space)}
                      />
                    </View>
                  ) : null}
                  {space.items.length === 0 ? (
                    <Empty
                      title="No items shared yet"
                      message="Share a scoped document, deliverable, or clause redline to start bilateral client review."
                    />
                  ) : (
                    space.items.map((item) => (
                      <SurfaceCard key={item.item_id}>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 8,
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text style={styles.sectionLabel}>
                              {formatEnumLabel(item.item_type)}
                              {item.clause_ref ? ` · ${item.clause_ref}` : ""}
                            </Text>
                            <Text style={[styles.heading, { fontSize: 15.5 }]}>
                              {item.title}
                            </Text>
                          </View>
                          <StatusMarker status={item.status} />
                        </View>
                        {item.content_text ? (
                          <Text numberOfLines={5} style={styles.body}>
                            {item.content_text}
                          </Text>
                        ) : null}
                        <Text style={styles.muted}>
                          Shared by {item.shared_by_name} (
                          {formatEnumLabel(item.shared_by_side)})
                          {item.turnaround_due_on
                            ? ` · Due ${formatShortDate(item.turnaround_due_on)}`
                            : ""}
                        </Text>

                        {item.comments.length > 0 ? (
                          <View
                            style={{
                              borderTopWidth: 1,
                              borderTopColor: colors.line,
                              paddingTop: 8,
                              gap: 6,
                            }}
                          >
                            {item.comments.map((cm) => (
                              <View
                                key={cm.comment_id}
                                style={{
                                  backgroundColor: colors.paper,
                                  borderRadius: radii.md,
                                  padding: 10,
                                  gap: 4,
                                }}
                              >
                                <View
                                  style={{
                                    flexDirection: "row",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    flexWrap: "wrap",
                                    gap: 8,
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.body,
                                      { fontFamily: fonts.sansSemiBold, flex: 1, minWidth: 0 },
                                    ]}
                                  >
                                    {cm.author_name} (
                                    {formatEnumLabel(cm.author_side)})
                                  </Text>
                                  <StatusMarker status={cm.stance} />
                                </View>
                                <Text style={styles.body}>{cm.body}</Text>
                                {cm.proposed_redline_text ? (
                                  <Text
                                    style={[
                                      styles.mono,
                                      { color: colors.brand },
                                    ]}
                                  >
                                    Proposed: {cm.proposed_redline_text}
                                  </Text>
                                ) : null}
                              </View>
                            ))}
                          </View>
                        ) : null}

                        <View style={styles.row}>
                          <ActionChip
                            label="Respond / Redline"
                            icon="chatbubble-ellipses-outline"
                            variant="outline"
                            onPress={() => {
                              setCommentError(null);
                              setCommentStance("comment");
                              setCommentItem(item);
                            }}
                          />
                        </View>
                      </SurfaceCard>
                    ))
                  )}
                </View>
              ) : (
                <View style={{ gap: 12 }}>
                  <InlineBanner
                    tone="info"
                    message="Space-scoped AI answers strictly from items explicitly shared into this room. Internal firm notes and private matter records are excluded."
                  />
                  {!space.allow_shared_ai_qa ? (
                    <InlineBanner
                      tone="warning"
                      message="Shared AI Q&A is disabled for this space."
                    />
                  ) : (
                    <>
                      <FocusedInput
                        label="Ask about shared documents & redlines"
                        value={askQuestion}
                        onChangeText={setAskQuestion}
                        placeholder="e.g. What indemnity cap and governing law did the parties last propose?"
                        multiline
                        minHeight={84}
                      />
                      <View style={styles.row}>
                        <ActionChip
                          testID="space-ask-submit"
                          label={askBusy ? "Analyzing…" : "Ask Space AI"}
                          icon="send-outline"
                          variant="primary"
                          disabled={askBusy || askQuestion.trim().length < 3}
                          onPress={submitAskSpace}
                        />
                      </View>
                    </>
                  )}
                  {askError ? (
                    <InlineBanner tone="danger" message={askError} />
                  ) : null}
                  {askResult ? (
                    <SurfaceCard accentColor={colors.success}>
                      <View style={styles.row}>
                        <StatusMarker
                          status="verified"
                          label={
                            askResult.excluded_internal_notes
                              ? "Isolated · Internal Notes Excluded"
                              : "Space-Scoped"
                          }
                        />
                        <Text style={styles.muted}>
                          {askResult.shared_items_evaluated} item(s) checked
                        </Text>
                      </View>
                      <Text selectable style={styles.body}>
                        {askResult.answer}
                      </Text>
                      {askResult.citations.length > 0 ? (
                        <View style={{ gap: 6, paddingTop: 4 }}>
                          <Text style={styles.sectionLabel}>
                            Grounded Citations
                          </Text>
                          {askResult.citations.map((cit, idx) => (
                            <View
                              key={`${cit.item_id}-${idx}`}
                              style={{
                                borderLeftWidth: 1,
                                borderLeftColor: colors.rule,
                                paddingLeft: 10,
                                gap: 2,
                              }}
                            >
                              <Text
                                style={[
                                  styles.body,
                                  { fontFamily: fonts.sansSemiBold },
                                ]}
                              >
                                {cit.citation_label} {cit.title}
                              </Text>
                              <Text style={styles.muted}>{cit.excerpt}</Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </SurfaceCard>
                  ) : null}
                </View>
              )}
            </View>
          )}
        </ResourceView>

        <SheetModal
          visible={itemOpen}
          title={
            sharePicker === "vault"
              ? "Select Source Vault"
              : sharePicker === "table"
                ? "Select AI Review Table"
                : sharePicker === "matter"
                  ? "Select Matter for Drafts"
                  : sharePicker === "draft"
                    ? "Select Matter Draft"
                    : sharePicker === "clause"
                      ? "Select Firm Clause"
                      : "Share Into Space"
          }
          subtitle={
            sharePicker
              ? "Return to the share form after selecting"
              : "Visible to all invited external participants"
          }
          closeDisabled={itemBusy}
          onClose={() => {
            if (!itemBusy) {
              setSharePicker(null);
              setItemOpen(false);
            }
          }}
        >
          {sharePicker === "vault" ? (
            <InlineRecordPicker<VaultRecord>
              testID="space-share-vault-picker"
              title="Select Source Vault"
              searchPlaceholder="Search vaults by name or code…"
              selectedId={shareVault?.id ?? null}
              selectedLabel={shareVault?.title ?? null}
              allowClear
              loadPage={(q, _cursor, signal) =>
                loadVaultOptions(legalIntel, q, signal)
              }
              onSelect={(opt) => {
                setShareVault({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                setShareReviewTable(null);
              }}
              onClear={() => {
                setShareVault(null);
                setShareReviewTable(null);
              }}
              onBack={() => setSharePicker(null)}
              onClose={() => setSharePicker(null)}
            />
          ) : sharePicker === "table" ? (
            <InlineRecordPicker<VaultReviewTable>
              testID="space-share-table-picker"
              title="Select AI Review Table"
              searchPlaceholder="Filter review tables…"
              selectedId={shareReviewTable?.id ?? null}
              selectedLabel={shareReviewTable?.title ?? null}
              loadPage={async (q, _cursor, signal) => {
                if (!legalIntel || !shareVault?.id) {
                  return { items: [], nextCursor: null };
                }
                const detail = await legalIntel.vaultDetail(
                  shareVault.id,
                  signal,
                );
                const needle = q.trim().toLowerCase();
                const tables = needle
                  ? detail.review_tables.filter((t) =>
                      t.name.toLowerCase().includes(needle),
                    )
                  : detail.review_tables;
                return {
                  items: tables.map((t) => ({
                    id: t.id,
                    title: t.name,
                    subtitle: `${t.columns.length} column(s) · ${formatEnumLabel(t.last_run_status)}`,
                    badgeStatus: t.last_run_status,
                    data: t,
                  })),
                  nextCursor: null,
                };
              }}
              onSelect={(opt) => {
                setShareReviewTable({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                if (!itemTitle.trim()) {
                  setItemTitle(opt.title);
                }
              }}
              onBack={() => setSharePicker(null)}
              onClose={() => setSharePicker(null)}
            />
          ) : sharePicker === "matter" ? (
            <InlineRecordPicker<Matter>
              testID="space-share-matter-picker"
              title="Select Matter for Drafts"
              searchPlaceholder="Search matters by title, code, or CNR…"
              selectedId={shareMatter?.id ?? null}
              selectedLabel={shareMatter?.title ?? null}
              allowClear
              loadPage={(q, cursor, signal) =>
                loadMatterOptions(repository, q, cursor, signal)
              }
              onSelect={(opt) => {
                setShareMatter({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                setShareDraft(null);
              }}
              onClear={() => {
                setShareMatter(null);
                setShareDraft(null);
              }}
              onBack={() => setSharePicker(null)}
              onClose={() => setSharePicker(null)}
            />
          ) : sharePicker === "draft" ? (
            <InlineRecordPicker<Draft>
              testID="space-share-draft-picker"
              title="Select Matter Draft"
              searchPlaceholder="Filter matter drafts…"
              selectedId={shareDraft?.id ?? null}
              selectedLabel={shareDraft?.title ?? null}
              loadPage={async (q, _cursor, signal) => {
                if (!repository || !shareMatter?.id) {
                  return { items: [], nextCursor: null };
                }
                const drafts = await repository.drafts(shareMatter.id, signal);
                const needle = q.trim().toLowerCase();
                const filtered = needle
                  ? drafts.filter((d) => d.title.toLowerCase().includes(needle))
                  : drafts;
                return {
                  items: filtered.map((d) => ({
                    id: d.id,
                    title: d.title,
                    subtitle: d.current
                      ? `Revision ${d.current.revision} · ${formatEnumLabel(d.status)}`
                      : formatEnumLabel(d.status),
                    badgeStatus: d.status,
                    data: d,
                  })),
                  nextCursor: null,
                };
              }}
              onSelect={(opt) => {
                setShareDraft({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                if (!itemTitle.trim()) {
                  setItemTitle(opt.data?.title ?? opt.title);
                }
                if (opt.data?.current?.body) {
                  setItemContent(opt.data.current.body);
                }
              }}
              onBack={() => setSharePicker(null)}
              onClose={() => setSharePicker(null)}
            />
          ) : sharePicker === "clause" ? (
            <InlineRecordPicker<FirmClause>
              testID="space-share-clause-picker"
              title="Select Firm Clause"
              searchPlaceholder="Search firm clauses by title or text…"
              selectedId={shareClause?.id ?? null}
              selectedLabel={shareClause?.title ?? null}
              loadPage={async (q, _cursor, signal) => {
                if (!legalIntel) return { items: [], nextCursor: null };
                const res = await legalIntel.listClauses(
                  { q: q || undefined },
                  signal,
                );
                return {
                  items: res.clauses.map((c) => ({
                    id: c.id,
                    title: c.title,
                    subtitle: `${formatEnumLabel(c.clause_category)} · ${formatEnumLabel(c.party_stance)}`,
                    badgeStatus: c.tier,
                    data: c,
                  })),
                  nextCursor: null,
                };
              }}
              onSelect={(opt) => {
                setShareClause({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                if (!itemTitle.trim()) {
                  setItemTitle(opt.data?.title ?? opt.title);
                }
                if (!itemClause.trim() && opt.data?.clause_category) {
                  setItemClause(formatEnumLabel(opt.data.clause_category));
                }
                if (opt.data?.clause_text) {
                  setItemContent(opt.data.clause_text);
                }
              }}
              onBack={() => setSharePicker(null)}
              onClose={() => setSharePicker(null)}
            />
          ) : (
            <>
              {itemError ? (
                <InlineBanner tone="danger" message={itemError} />
              ) : null}
              <FilterChipRow
                options={SHARED_ITEM_TYPES}
                value={itemType}
                onChange={setItemType}
              />

              {itemType === "vault_review_table" ? (
                <View style={{ gap: 10 }}>
                  <RecordPickerField
                    testID="space-share-vault-trigger"
                    clearTestID="space-share-vault-clear"
                    label="Source Vault *"
                    valueLabel={shareVault?.title ?? null}
                    valueSubtitle={shareVault?.subtitle ?? null}
                    placeholder="Select vault containing review table…"
                    onPress={() => setSharePicker("vault")}
                    onClear={() => {
                      setShareVault(null);
                      setShareReviewTable(null);
                    }}
                  />
                  {shareVault ? (
                    <RecordPickerField
                      testID="space-share-table-trigger"
                      clearTestID="space-share-table-clear"
                      label="AI Review Table *"
                      valueLabel={shareReviewTable?.title ?? null}
                      valueSubtitle={shareReviewTable?.subtitle ?? null}
                      placeholder="Select review table snapshot to share…"
                      onPress={() => setSharePicker("table")}
                      onClear={() => setShareReviewTable(null)}
                    />
                  ) : null}
                </View>
              ) : null}

              {itemType === "document" || itemType === "deliverable" ? (
                <View style={{ gap: 10 }}>
                  <RecordPickerField
                    testID="space-share-matter-trigger"
                    clearTestID="space-share-matter-clear"
                    label="Source Matter (for Draft Picker)"
                    valueLabel={shareMatter?.title ?? null}
                    valueSubtitle={shareMatter?.subtitle ?? null}
                    placeholder="Select matter to pick a draft…"
                    onPress={() => setSharePicker("matter")}
                    onClear={() => {
                      setShareMatter(null);
                      setShareDraft(null);
                    }}
                  />
                  {shareMatter ? (
                    <RecordPickerField
                      testID="space-share-draft-trigger"
                      clearTestID="space-share-draft-clear"
                      label="Import from Matter Draft (optional)"
                      valueLabel={shareDraft?.title ?? null}
                      valueSubtitle={shareDraft?.subtitle ?? null}
                      placeholder="Pick an existing draft from this matter…"
                      onPress={() => setSharePicker("draft")}
                      onClear={() => setShareDraft(null)}
                    />
                  ) : null}
                  <View style={styles.row}>
                    <ActionChip
                      testID="space-share-pick-file"
                      label={
                        sharePickingFile
                          ? "Reading file…"
                          : "Pick local text file"
                      }
                      icon="cloud-upload-outline"
                      variant="secondary"
                      disabled={sharePickingFile || itemBusy}
                      onPress={() => void handlePickLocalShareFile()}
                    />
                  </View>
                </View>
              ) : null}

              {itemType === "clause_redline" ? (
                <RecordPickerField
                  testID="space-share-clause-trigger"
                  clearTestID="space-share-clause-clear"
                  label="Prefill from Firm Clause Bank (optional)"
                  valueLabel={shareClause?.title ?? null}
                  valueSubtitle={shareClause?.subtitle ?? null}
                  placeholder="Pick an approved firm clause…"
                  onPress={() => setSharePicker("clause")}
                  onClear={() => setShareClause(null)}
                />
              ) : null}

              <FocusedInput
                testID="space-share-title"
                label="Title"
                value={itemTitle}
                onChangeText={setItemTitle}
                placeholder="e.g. Clause 12 — Limitation of Liability Redline"
              />
              <FocusedInput
                testID="space-share-clause-ref"
                label="Clause Reference (optional)"
                value={itemClause}
                onChangeText={setItemClause}
                placeholder="e.g. Section 12.2"
              />
              <NativeDatePicker
                testID="space-share-due-date-picker"
                label="Turnaround Due Date (optional)"
                accessibilityLabel="Turnaround due date"
                value={itemDueOn || null}
                onChange={setItemDueOn}
                onClear={itemDueOn ? () => setItemDueOn("") : undefined}
              />
              <FocusedInput
                testID="space-share-content"
                label={
                  itemType === "vault_review_table"
                    ? "Snapshot Cover Note (optional)"
                    : "Shared Content / Draft Language"
                }
                value={itemContent}
                onChangeText={setItemContent}
                placeholder="Enter scoped clause text or deliverable summary..."
                multiline
                minHeight={100}
              />
              <View style={[styles.row, { justifyContent: "flex-end" }]}>
                <ActionChip
                  label="Cancel"
                  variant="outline"
                  disabled={itemBusy}
                  onPress={() => {
                    setSharePicker(null);
                    setItemOpen(false);
                  }}
                />
                <ActionChip
                  testID="space-share-submit"
                  label={itemBusy ? "Sharing…" : "Share Item"}
                  variant="primary"
                  disabled={itemBusy}
                  onPress={submitShareItem}
                />
              </View>
            </>
          )}
        </SheetModal>

        <SheetModal
          visible={Boolean(commentItem)}
          title="Bilateral Response"
          subtitle={commentItem?.title}
          closeDisabled={commentBusy}
          onClose={() => !commentBusy && setCommentItem(null)}
        >
          {commentError ? (
            <InlineBanner tone="danger" message={commentError} />
          ) : null}
          <FilterChipRow
            options={COMMENT_STANCES}
            value={commentStance}
            onChange={setCommentStance}
          />
          <FocusedInput
            label="Comment / Position"
            value={commentBody}
            onChangeText={setCommentBody}
            placeholder="State position or rationale for the counterparty..."
            multiline
            minHeight={90}
          />
          {commentStance === "counter_redline" ? (
            <FocusedInput
              label="Proposed Redline Text"
              value={commentRedline}
              onChangeText={setCommentRedline}
              placeholder="Enter exact proposed replacement clause text..."
              multiline
              minHeight={90}
            />
          ) : null}
          <View style={[styles.row, { justifyContent: "flex-end" }]}>
            <ActionChip
              label="Cancel"
              variant="outline"
              disabled={commentBusy}
              onPress={() => setCommentItem(null)}
            />
            <ActionChip
              label={commentBusy ? "Posting…" : "Post Response"}
              variant="primary"
              disabled={commentBusy}
              onPress={submitComment}
            />
          </View>
        </SheetModal>
      </ScreenKeyboardScroll>
    );
  }

  return (
    <ScreenKeyboardScroll
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "spaces" && spacesRes.resource.state === "loading") ||
            (tab === "gc-panel" && gcPanelRes.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "spaces") spacesRes.reload();
            else gcPanelRes.reload();
          }}
        />
      }
    >
      <RegisterHeader
        testID="screen-shared-spaces"
        eyebrow="Client & General Counsel Collaboration"
        title="Shared spaces"
        subtitle="Bilateral client deal rooms, clause redlines & cross-firm outside counsel oversight"
      />

      <HorizontalTabStrip
        tabs={[
          { value: "spaces" as const, label: "Client Spaces" },
          { value: "gc-panel" as const, label: "GC Panel" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "spaces" ? (
        <View style={{ gap: 10 }}>
          {canWrite ? (
            <View style={styles.row}>
              <ActionChip
                testID="create-shared-space-open"
                label="New Shared Space"
                icon="add-outline"
                variant="primary"
                onPress={() => {
                  setCreateError(null);
                  setCreatePicker(null);
                  setCreateOpen(true);
                }}
              />
            </View>
          ) : null}
          <ResourceView
            resource={spacesRes.resource}
            reload={spacesRes.reload}
          >
            {(data) =>
              data.spaces.length === 0 ? (
                <Empty
                  title="No shared client spaces"
                  message="Create a scoped deal or litigation collaboration room to exchange deliverables and redlines safely."
                />
              ) : (
                <View style={{ gap: 10 }}>
                  {data.spaces.map((sp) => (
                    <SurfaceCard
                      key={sp.id}
                      testID={`shared-space-${sp.id}`}
                      onPress={() => setSelectedSpaceId(sp.id)}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          {sp.matter_code || sp.client_name ? (
                            <Text style={styles.sectionLabel}>
                              {[sp.matter_code, sp.client_name]
                                .filter(Boolean)
                                .join(" · ")}
                            </Text>
                          ) : null}
                          <Text style={[styles.heading, { fontSize: 16 }]}>
                            {sp.name}
                          </Text>
                        </View>
                        <StatusMarker status={sp.status} />
                      </View>
                      {sp.description ? (
                        <Text numberOfLines={2} style={styles.body}>
                          {sp.description}
                        </Text>
                      ) : null}
                      <Text style={styles.muted}>
                        {sp.shared_item_count} item(s) · {sp.comment_count}{" "}
                        comment(s) · {sp.participants.length} participant(s)
                      </Text>
                    </SurfaceCard>
                  ))}
                </View>
              )
            }
          </ResourceView>
        </View>
      ) : (
        <ResourceView
          resource={gcPanelRes.resource}
          reload={gcPanelRes.reload}
        >
          {(panel) => (
            <View style={{ gap: 12 }}>
              <CounterStrip
                items={[
                  {
                    key: "spaces",
                    label: "Active Spaces",
                    value: String(panel.active_shared_spaces_count),
                  },
                  {
                    key: "firms",
                    label: "Panel Firms",
                    value: String(panel.outside_counsel_firms_count),
                  },
                  {
                    key: "sla",
                    label: "On-Track SLA",
                    value: `${Math.round(panel.on_track_sla_pct)}%`,
                    tone: panel.on_track_sla_pct >= 85 ? "success" : "warning",
                  },
                  {
                    key: "overdue",
                    label: "Overdue",
                    value: String(panel.overdue_deliverables_count),
                    tone:
                      panel.overdue_deliverables_count > 0
                        ? "danger"
                        : "default",
                  },
                ]}
              />

              <SurfaceCard>
                <Text style={styles.sectionLabel}>Outside Counsel Spend</Text>
                <Text style={[styles.heading, { fontSize: 18 }]}>
                  {formatCompactInr(panel.spend_summary.total_billed_minor)}{" "}
                  billed of{" "}
                  {formatCompactInr(panel.spend_summary.total_budget_minor)}{" "}
                  budget
                </Text>
                <Text style={styles.muted}>
                  Approved:{" "}
                  {formatCompactInr(panel.spend_summary.total_approved_minor)} ·
                  Utilization: {panel.spend_summary.utilization_pct.toFixed(1)}%
                  · Avg Redline Turnaround:{" "}
                  {panel.avg_redline_turnaround_hours.toFixed(1)}h
                </Text>
              </SurfaceCard>

              <SectionRule
                title="Pending & Overdue Deliverables"
                count={panel.pending_deliverables.length}
              />
              {panel.pending_deliverables.length === 0 ? (
                <Empty
                  title="All deliverables on track"
                  message="No pending shared-space items awaiting turnaround."
                />
              ) : (
                panel.pending_deliverables.map((del) => (
                  <SurfaceCard
                    key={`${del.space_id}-${del.item_id}`}
                    accentColor={del.is_overdue ? colors.danger : undefined}
                    onPress={() => {
                      setTab("spaces");
                      setSelectedSpaceId(del.space_id);
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.heading, { fontSize: 15, flex: 1, minWidth: 0 }]}>
                        {del.title}
                      </Text>
                      <StatusMarker
                        status={del.is_overdue ? "overdue" : del.status}
                      />
                    </View>
                    <Text style={styles.muted}>
                      {del.space_name} · {formatEnumLabel(del.item_type)}
                      {del.turnaround_due_on
                        ? ` · Due ${formatShortDate(del.turnaround_due_on)}`
                        : ""}
                    </Text>
                  </SurfaceCard>
                ))
              )}

              <SectionRule
                title="Empanelled Firms"
                count={panel.firms.length}
              />
              {panel.firms.map((firm) => (
                <SurfaceCard key={firm.counsel_id}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1, minWidth: 0 }]}>
                      {firm.firm_name}
                    </Text>
                    <StatusMarker status={firm.panel_status} />
                  </View>
                  <Text style={styles.muted}>
                    {firm.firm_city ? `${firm.firm_city} · ` : ""}
                    {firm.active_assignments} active assignment(s) · Billed{" "}
                    {formatCompactInr(firm.billed_minor)} / Budget{" "}
                    {formatCompactInr(firm.budget_minor)}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          )}
        </ResourceView>
      )}

      <SheetModal
        visible={createOpen}
        title={
          createPicker === "matter"
            ? "Select Linked Matter"
            : createPicker === "client"
              ? "Select Linked Client"
              : createPicker === "vault"
                ? "Select Linked Vault"
                : "New Shared Client Space"
        }
        subtitle={
          createPicker
            ? "Return to the new space form after selecting"
            : "Strict isolation from internal firm work product"
        }
        closeDisabled={createBusy}
        onClose={() => {
          if (!createBusy) {
            setCreatePicker(null);
            setCreateOpen(false);
          }
        }}
      >
        {createPicker === "matter" ? (
          <InlineRecordPicker<Matter>
            testID="space-create-matter-picker"
            title="Select Linked Matter"
            searchPlaceholder="Search matters by title, code, or CNR…"
            selectedId={spaceMatter?.id ?? null}
            selectedLabel={spaceMatter?.title ?? null}
            allowClear
            loadPage={(q, cursor, signal) =>
              loadMatterOptions(repository, q, cursor, signal)
            }
            onSelect={(opt) =>
              setSpaceMatter({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setSpaceMatter(null)}
            onBack={() => setCreatePicker(null)}
            onClose={() => setCreatePicker(null)}
          />
        ) : createPicker === "client" ? (
          <InlineRecordPicker<ClientRecord>
            testID="space-create-client-picker"
            title="Select Linked Client"
            searchPlaceholder="Search clients by name or contact…"
            selectedId={spaceClient?.id ?? null}
            selectedLabel={spaceClient?.title ?? null}
            allowClear
            loadPage={(q, cursor, signal) =>
              loadClientOptions(parity, q, cursor, signal)
            }
            onSelect={(opt) =>
              setSpaceClient({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setSpaceClient(null)}
            onBack={() => setCreatePicker(null)}
            onClose={() => setCreatePicker(null)}
          />
        ) : createPicker === "vault" ? (
          <InlineRecordPicker<VaultRecord>
            testID="space-create-vault-picker"
            title="Select Linked Vault"
            searchPlaceholder="Search vaults by name or code…"
            selectedId={spaceVault?.id ?? null}
            selectedLabel={spaceVault?.title ?? null}
            allowClear
            loadPage={(q, _cursor, signal) =>
              loadVaultOptions(legalIntel, q, signal)
            }
            onSelect={(opt) =>
              setSpaceVault({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setSpaceVault(null)}
            onBack={() => setCreatePicker(null)}
            onClose={() => setCreatePicker(null)}
          />
        ) : (
          <>
            {createError ? (
              <InlineBanner tone="danger" message={createError} />
            ) : null}
            <FocusedInput
              testID="space-create-name"
              label="Space Name *"
              value={spaceName}
              onChangeText={setSpaceName}
              placeholder="e.g. Series B SPA Negotiation Room"
            />
            <FocusedInput
              testID="space-create-desc"
              label="Description (optional)"
              value={spaceDesc}
              onChangeText={setSpaceDesc}
              placeholder="Scope of collaboration, transaction or dispute summary..."
              multiline
              minHeight={72}
            />

            <RecordPickerField
              testID="space-create-matter-trigger"
              clearTestID="space-create-matter-clear"
              label="Linked Matter (optional)"
              valueLabel={spaceMatter?.title ?? null}
              valueSubtitle={spaceMatter?.subtitle ?? null}
              placeholder="Scope space to a matter…"
              onPress={() => setCreatePicker("matter")}
              onClear={() => setSpaceMatter(null)}
            />
            <RecordPickerField
              testID="space-create-client-trigger"
              clearTestID="space-create-client-clear"
              label="Linked Client (optional)"
              valueLabel={spaceClient?.title ?? null}
              valueSubtitle={spaceClient?.subtitle ?? null}
              placeholder="Select client organization…"
              onPress={() => setCreatePicker("client")}
              onClear={() => setSpaceClient(null)}
            />
            <RecordPickerField
              testID="space-create-vault-trigger"
              clearTestID="space-create-vault-clear"
              label="Linked Diligence Vault (optional)"
              valueLabel={spaceVault?.title ?? null}
              valueSubtitle={spaceVault?.subtitle ?? null}
              placeholder="Attach a diligence vault…"
              onPress={() => setCreatePicker("vault")}
              onClear={() => setSpaceVault(null)}
            />

            <SectionRule
              title="Participant Invites"
              count={spaceParticipants.length}
              icon="people-outline"
            />
            <SurfaceCard>
              <FocusedInput
                testID="space-part-name"
                label="Participant Full Name"
                value={partName}
                onChangeText={setPartName}
                placeholder="e.g. Meera Nair"
              />
              <FocusedInput
                testID="space-part-email"
                label="Participant Email"
                value={partEmail}
                onChangeText={setPartEmail}
                placeholder="e.g. gc@acme.in"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <FocusedInput
                testID="space-part-org"
                label="Organization (optional)"
                value={partOrg}
                onChangeText={setPartOrg}
                placeholder="e.g. Acme Infra Ltd."
              />
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Participant Side</Text>
                <FilterChipRow
                  options={PARTICIPANT_SIDES}
                  value={partSide}
                  onChange={setPartSide}
                />
              </View>
              <ActionChip
                testID="space-part-add"
                label="Add Participant"
                icon="add-outline"
                variant="secondary"
                onPress={addPendingParticipant}
              />
            </SurfaceCard>

            {spaceParticipants.length > 0 ? (
              <View style={{ gap: 6 }}>
                {spaceParticipants.map((p) => (
                  <SurfaceCard key={p.email}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text
                          style={[
                            styles.body,
                            { fontFamily: fonts.sansSemiBold },
                          ]}
                        >
                          {p.full_name} ({formatEnumLabel(p.side)})
                        </Text>
                        <Text style={styles.muted}>
                          {p.email}
                          {p.organization ? ` · ${p.organization}` : ""}
                        </Text>
                      </View>
                      <ActionChip
                        testID={`space-part-remove-${p.email}`}
                        label="Remove"
                        icon="trash-outline"
                        variant="danger"
                        onPress={() => removePendingParticipant(p.email)}
                      />
                    </View>
                  </SurfaceCard>
                ))}
              </View>
            ) : null}

            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                minHeight: target,
              }}
            >
              <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                Allow Client Uploads
              </Text>
              <Switch
                accessibilityLabel="Allow Client Uploads"
                accessibilityState={{ checked: Boolean(allowUploads) }}
                value={allowUploads}
                onValueChange={setAllowUploads}
              />
            </View>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                minHeight: target,
              }}
            >
              <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                Allow Space-Scoped AI Q&A
              </Text>
              <Switch
                accessibilityLabel="Allow Space-Scoped AI Q&A"
                accessibilityState={{ checked: Boolean(allowAiQa) }}
                value={allowAiQa}
                onValueChange={setAllowAiQa}
              />
            </View>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                minHeight: target,
              }}
            >
              <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                Require Portal MFA
              </Text>
              <Switch
                accessibilityLabel="Require Portal MFA"
                accessibilityState={{ checked: Boolean(requireMfa) }}
                value={requireMfa}
                onValueChange={setRequireMfa}
              />
            </View>
            <View style={[styles.row, { justifyContent: "flex-end" }]}>
              <ActionChip
                label="Cancel"
                variant="outline"
                disabled={createBusy}
                onPress={() => {
                  setCreatePicker(null);
                  setCreateOpen(false);
                }}
              />
              <ActionChip
                testID="space-create-submit"
                label={createBusy ? "Creating…" : "Create Space"}
                variant="primary"
                disabled={createBusy}
                onPress={submitCreateSpace}
              />
            </View>
          </>
        )}
      </SheetModal>
    </ScreenKeyboardScroll>
  );
}
