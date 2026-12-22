"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FilePlus2,
  GitBranch,
  Layers,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { type ChangeEvent, useEffect, useState } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { apiDownloadRequest } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createDraft,
  draftDocxUrl,
  saveDraftEdits,
} from "@/lib/api/endpoints";
import {
  type AgentNodeType,
  type AgentWorkflowCategory,
  type AgentWorkflowRunRecord,
  type AgentWorkflowStepSpec,
  type IndicLanguageCode,
  type RecordingKind,
  createAgentWorkflowTemplate,
  decideAgentWorkflowRun,
  fetchAgentWorkflowCatalog,
  fetchAgentWorkflowRuns,
  fetchAgentWorkflowTemplates,
  fetchAudioTranscripts,
  ingestAudioTranscript,
  searchAudioTranscripts,
  startAgentWorkflowRun,
} from "@/lib/api/workflows-office-dms";
import { formatLegalDateTime } from "@/lib/dates";
import { meaningfulTextError, workflowStepIdError } from "@/lib/field-validation";
import { enumLabel } from "@/lib/display-labels";
import { saveBlob } from "@/lib/download";
import { internalAppHref } from "@/lib/safe-href";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

type ActiveTab = "agents" | "builder" | "audio";
const WORKFLOW_TABS = new Set<ActiveTab>(["agents", "builder", "audio"]);

type BuilderStepDraft = {
  step_id: string;
  node_type: AgentNodeType;
  title: string;
  depends_on: string[];
};

const CATEGORY_FILTERS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All 25 agents" },
  { key: "litigation", label: "Litigation" },
  { key: "corporate_ma", label: "Corporate & M&A" },
  { key: "contracting", label: "Contracting" },
  { key: "ip_prosecution", label: "IP prosecution" },
  { key: "regulatory_gc", label: "Regulatory / GC" },
];

const NODE_TYPE_OPTIONS: Array<{ value: AgentNodeType; label: string }> = [
  { value: "document_ingest", label: "Document ingest & SHA-256" },
  { value: "classify", label: "Jurisdiction & posture classification" },
  { value: "vault_extract", label: "Vault fact & quantum extraction" },
  { value: "hybrid_research", label: "Hybrid precedent & statute research" },
  { value: "shepards_verify", label: "Shepard's & IPC/BNS crosswalk verification" },
  { value: "playbook_redline", label: "Playbook clause redline" },
  { value: "conditional_branch", label: "Conditional risk branch" },
  { value: "human_approval_checkpoint", label: "Partner approval checkpoint" },
  { value: "draft_section", label: "Grounded legal section drafting" },
];

const INDIC_LANGUAGES: Array<{ code: IndicLanguageCode; label: string }> = [
  { code: "en-IN", label: "English (India) — en-IN" },
  { code: "hi-IN", label: "Hindi (हिन्दी) — hi-IN" },
  { code: "ta-IN", label: "Tamil (தமிழ்) — ta-IN" },
  { code: "mr-IN", label: "Marathi (मराठी) — mr-IN" },
  { code: "bn-IN", label: "Bengali (বাংলা) — bn-IN" },
  { code: "te-IN", label: "Telugu (తెలుగు) — te-IN" },
  { code: "kn-IN", label: "Kannada (ಕನ್ನಡ) — kn-IN" },
];

function sanitizeAcyclicSteps(steps: BuilderStepDraft[]): BuilderStepDraft[] {
  return steps.map((step, idx) => {
    const allowedPreceding = new Set(
      steps
        .slice(0, idx)
        .map((s) => s.step_id.trim())
        .filter(Boolean),
    );
    return {
      ...step,
      depends_on: step.depends_on.filter((dep) => allowedPreceding.has(dep)),
    };
  });
}

async function readTranscriptFileText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Could not read transcript file."));
    reader.readAsText(file);
  });
}

function FormattedDeliverableMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  return (
    <div
      className="space-y-2 text-sm leading-relaxed text-[var(--color-ink)]"
      data-testid="formatted-workflow-deliverable"
    >
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        if (line.startsWith("### ")) {
          return (
            <h4 key={idx} className="pt-1 text-sm font-semibold text-[var(--color-ink)]">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith("## ")) {
          return (
            <h3 key={idx} className="pt-1 text-base font-semibold text-[var(--color-ink)]">
              {line.slice(3)}
            </h3>
          );
        }
        if (line.startsWith("# ")) {
          return (
            <h2 key={idx} className="pt-1 text-lg font-semibold text-[var(--color-ink)]">
              {line.slice(2)}
            </h2>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-2">
              <span aria-hidden className="text-[var(--color-brand-700)]">
                •
              </span>
              <span className="min-w-0 break-words">{line.slice(2)}</span>
            </div>
          );
        }
        return (
          <p key={idx} className="break-words text-[var(--color-ink-2)]">
            {rawLine}
          </p>
        );
      })}
    </div>
  );
}

export default function AgenticWorkflowsAndAudioPage() {
  const queryClient = useQueryClient();
  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "agents",
    run: "",
  });
  const activeTab: ActiveTab = WORKFLOW_TABS.has(urlParams.tab as ActiveTab)
    ? (urlParams.tab as ActiveTab)
    : "agents";
  const setActiveTab = (next: ActiveTab) => {
    setUrlParams({ tab: next });
  };
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Run launch inputs
  const [runContextText, setRunContextText] = useState<string>(
    "Petition challenging show-cause order dated 12-11-2026 under Section 420 IPC with urgent interim stay prayer.",
  );
  const [runMatterId, setRunMatterId] = useState<string>("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    () => urlParams.run || null,
  );
  const selectRun = (runId: string | null) => {
    setSelectedRunId(runId);
    setUrlParams({ run: runId ?? "" });
  };
  const [approvalNote, setApprovalNote] = useState<string>("");

  useEffect(() => {
    if (urlParams.run && urlParams.run !== selectedRunId) {
      setSelectedRunId(urlParams.run);
    }
  }, [urlParams.run, selectedRunId]);

  // Deliverable -> Matter draft handoff state
  const [handoffMatterId, setHandoffMatterId] = useState<string>("");
  const [showHandoffMatterPrompt, setShowHandoffMatterPrompt] = useState<boolean>(false);
  const [savedDraftByRunId, setSavedDraftByRunId] = useState<
    Record<string, { matterId: string; draftId: string }>
  >({});

  // No-Code DAG Builder state
  const [builderName, setBuilderName] = useState<string>("");
  const [builderCategory, setBuilderCategory] =
    useState<AgentWorkflowCategory>("litigation");
  const [builderDescription, setBuilderDescription] = useState<string>("");
  const [builderSteps, setBuilderSteps] = useState<BuilderStepDraft[]>([
    {
      step_id: "ingest_doc",
      node_type: "document_ingest",
      title: "Ingest Pleading / Agreement",
      depends_on: [],
    },
    {
      step_id: "verify_law",
      node_type: "shepards_verify",
      title: "Shepard's & Crosswalk Check",
      depends_on: ["ingest_doc"],
    },
    {
      step_id: "partner_review",
      node_type: "human_approval_checkpoint",
      title: "Partner Sign-Off Gate",
      depends_on: ["verify_law"],
    },
    {
      step_id: "draft_memo",
      node_type: "draft_section",
      title: "Draft Verified Legal Output",
      depends_on: ["partner_review"],
    },
  ]);

  // Audio Transcript state
  const [audioTitle, setAudioTitle] = useState<string>(
    "Commercial Suit PW-1 Cross-Examination Sitting",
  );
  const [uploadedMediaFilename, setUploadedMediaFilename] = useState<string | null>(null);
  const [recordingKind, setRecordingKind] = useState<RecordingKind>("deposition");
  const [languageCode, setLanguageCode] = useState<IndicLanguageCode>("en-IN");
  const [transcriptPayload, setTranscriptPayload] = useState<string>(
    "WEBVTT\n\n00:01:10.000 --> 00:01:24.000\n<v Senior Counsel>Did you receive the statutory demand notice dated 10-03-2026?\n\n00:01:25.000 --> 00:01:40.000\n<v Witness PW-1>I never received the statutory demand notice at our registered office.",
  );
  const [pleadingReference, setPleadingReference] = useState<string>(
    "Para 4 of Written Statement: Witness PW-1 received the statutory demand notice at the registered office on 10-03-2026.",
  );
  const [transcriptSearchQuery, setTranscriptSearchQuery] = useState<string>("");
  const [submittedSearch, setSubmittedSearch] = useState<string>("");

  const catalogQuery = useQuery({
    queryKey: ["agent-workflow-catalog", categoryFilter],
    queryFn: () => fetchAgentWorkflowCatalog(categoryFilter),
  });

  const templatesQuery = useQuery({
    queryKey: ["agent-workflow-templates"],
    queryFn: () => fetchAgentWorkflowTemplates(),
  });

  const runsQuery = useQuery({
    queryKey: ["agent-workflow-runs"],
    queryFn: () => fetchAgentWorkflowRuns(),
  });

  const transcriptsQuery = useQuery({
    queryKey: ["audio-transcripts"],
    queryFn: () => fetchAudioTranscripts(),
  });

  const transcriptSearchResult = useQuery({
    queryKey: ["audio-transcripts-search", submittedSearch],
    queryFn: () => searchAudioTranscripts(submittedSearch),
    enabled: submittedSearch.trim().length > 0,
  });

  const launchRunMutation = useMutation({
    mutationFn: (params: { builtin_template_key?: string; template_id?: string }) =>
      startAgentWorkflowRun({
        ...params,
        matter_id: runMatterId.trim() || undefined,
        inputs: { document_text: runContextText },
      }),
    onSuccess: (created) => {
      selectRun(created.id);
      toast.success(
        created.status === "awaiting_approval"
          ? `Workflow paused at partner approval checkpoint (${created.current_step_id})`
          : `Workflow completed: ${created.workflow_name}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["agent-workflow-runs"] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not launch workflow run.")),
  });

  const decisionMutation = useMutation({
    mutationFn: (params: { runId: string; approved: boolean }) =>
      decideAgentWorkflowRun(params.runId, {
        approved: params.approved,
        note: approvalNote.trim() || undefined,
      }),
    onSuccess: (updated) => {
      selectRun(updated.id);
      setApprovalNote("");
      toast.success(
        updated.status === "completed"
          ? "Partner approved — downstream workflow steps completed"
          : `Workflow updated to ${updated.status}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["agent-workflow-runs"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not submit partner approval decision.")),
  });

  const saveTemplateMutation = useMutation({
    mutationFn: () => {
      const sanitized = sanitizeAcyclicSteps(builderSteps);
      const formattedSteps: AgentWorkflowStepSpec[] = sanitized.map((st) => ({
        step_id: st.step_id.trim(),
        node_type: st.node_type,
        title: st.title.trim(),
        depends_on: st.depends_on,
      }));
      return createAgentWorkflowTemplate({
        name: builderName.trim(),
        category: builderCategory,
        description: builderDescription.trim(),
        steps: formattedSteps,
      });
    },
    onSuccess: (tpl) => {
      toast.success(`Saved custom workflow template: ${tpl.name}`);
      setBuilderName("");
      setBuilderDescription("");
      void queryClient.invalidateQueries({ queryKey: ["agent-workflow-templates"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Workflow validation failed — check step dependencies.")),
  });

  const ingestTranscriptMutation = useMutation({
    mutationFn: () =>
      ingestAudioTranscript({
        title: audioTitle.trim(),
        recording_kind: recordingKind,
        language_code: languageCode,
        transcript_or_caption_text: transcriptPayload,
        media_filename: uploadedMediaFilename || undefined,
        pleading_reference_text: pleadingReference.trim() || undefined,
        matter_id: runMatterId.trim() || undefined,
      }),
    onSuccess: (record) => {
      toast.success(
        `Indexed ${record.segments.length} diarized segments (${record.contradictions.length} contradiction alert(s))`,
      );
      void queryClient.invalidateQueries({ queryKey: ["audio-transcripts"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not ingest hearing/deposition transcript.")),
  });

  const runs: AgentWorkflowRunRecord[] = runsQuery.data?.runs ?? [];
  const activeRun: AgentWorkflowRunRecord | null =
    runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  const ensureRunSavedToDraft = async (
    run: AgentWorkflowRunRecord,
    matterId: string,
  ): Promise<{ matterId: string; draftId: string }> => {
    const existing = savedDraftByRunId[run.id];
    if (existing && existing.matterId === matterId) {
      return existing;
    }
    const runWithOptionalTitle = run as AgentWorkflowRunRecord & { title?: string | null };
    const title = runWithOptionalTitle.title || run.workflow_name || "Workflow deliverable";
    const created = await createDraft({
      matterId,
      title,
      draftType: "memo",
    });
    await saveDraftEdits({
      matterId,
      draftId: created.id,
      body: run.final_output_markdown ?? "",
    });
    const record = { matterId, draftId: created.id };
    setSavedDraftByRunId((prev) => ({ ...prev, [run.id]: record }));
    setShowHandoffMatterPrompt(false);
    return record;
  };

  const saveToDraftMutation = useMutation({
    mutationFn: async (params: { run: AgentWorkflowRunRecord; matterId: string }) =>
      ensureRunSavedToDraft(params.run, params.matterId),
    onSuccess: () => {
      toast.success("Saved workflow deliverable to Matter drafts.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save deliverable to Matter drafts."));
    },
  });

  const exportDocxMutation = useMutation({
    mutationFn: async (params: { run: AgentWorkflowRunRecord; matterId: string }) => {
      const saved = await ensureRunSavedToDraft(params.run, params.matterId);
      const { blob } = await apiDownloadRequest(draftDocxUrl(saved.matterId, saved.draftId));
      const safeSlug =
        (params.run.workflow_name || "workflow-deliverable")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "workflow-deliverable";
      saveBlob(blob, `${safeSlug}.docx`);
      return saved;
    },
    onSuccess: () => {
      toast.success("Exported workflow deliverable as DOCX.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not export workflow deliverable as DOCX."));
    },
  });

  const resolvedHandoffMatterId =
    activeRun?.matter_id || runMatterId.trim() || handoffMatterId.trim();
  const savedDraftForActiveRun = activeRun ? savedDraftByRunId[activeRun.id] : undefined;

  const handleCopyDeliverable = async () => {
    if (!activeRun?.final_output_markdown) return;
    try {
      await navigator.clipboard.writeText(activeRun.final_output_markdown);
      toast.success("Copied deliverable to clipboard.");
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not copy deliverable to clipboard."));
    }
  };

  const handleSaveToMatterDrafts = () => {
    if (!activeRun?.final_output_markdown) return;
    if (!resolvedHandoffMatterId) {
      setShowHandoffMatterPrompt(true);
      return;
    }
    saveToDraftMutation.mutate({ run: activeRun, matterId: resolvedHandoffMatterId });
  };

  const handleExportWorkflowDocx = () => {
    if (!activeRun?.final_output_markdown) return;
    if (!resolvedHandoffMatterId) {
      setShowHandoffMatterPrompt(true);
      return;
    }
    exportDocxMutation.mutate({ run: activeRun, matterId: resolvedHandoffMatterId });
  };

  const handleAudioFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const content = await readTranscriptFileText(file);
      setTranscriptPayload(content);
      setUploadedMediaFilename(file.name);
      if (!audioTitle.trim()) {
        const derivedTitle = file.name.replace(/\.(vtt|srt|txt)$/i, "").trim();
        if (derivedTitle) {
          setAudioTitle(derivedTitle);
        }
      }
      toast.success(`Loaded transcript file: ${file.name}`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not read uploaded transcript file."));
    }
  };

  const handleMoveStep = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= builderSteps.length) return;
    const copy = [...builderSteps];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, moved);
    setBuilderSteps(sanitizeAcyclicSteps(copy));
  };

  const handleDeleteStep = (index: number) => {
    if (builderSteps.length <= 1) return;
    const copy = builderSteps.filter((_, i) => i !== index);
    setBuilderSteps(sanitizeAcyclicSteps(copy));
  };

  const handleToggleStepDependency = (index: number, depStepId: string) => {
    const copy = [...builderSteps];
    const current = copy[index];
    const exists = current.depends_on.includes(depStepId);
    copy[index] = {
      ...current,
      depends_on: exists
        ? current.depends_on.filter((d) => d !== depStepId)
        : [...current.depends_on, depStepId],
    };
    setBuilderSteps(sanitizeAcyclicSteps(copy));
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Legal Workflows & Hearing Transcripts"
        title="Legal workflows, custom builder & hearing transcripts"
        description="Execute 25 pre-built multi-step legal workflows with partner approval checkpoints, compose custom firm workflow templates, and audit speaker-diarized hearing and deposition transcripts across 7 Indian languages."
      />

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Workflow workspace tabs">
        <Button
          type="button"
          variant={activeTab === "agents" ? "selected" : "outline"}
          size="sm"
          role="tab"
          aria-selected={activeTab === "agents"}
          onClick={() => setActiveTab("agents")}
          data-testid="tab-agents"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          25 legal workflow agents
        </Button>
        <Button
          type="button"
          variant={activeTab === "builder" ? "selected" : "outline"}
          size="sm"
          role="tab"
          aria-selected={activeTab === "builder"}
          onClick={() => setActiveTab("builder")}
          data-testid="tab-builder"
        >
          <GitBranch className="h-4 w-4" aria-hidden />
          Visual workflow builder
        </Button>
        <Button
          type="button"
          variant={activeTab === "audio" ? "selected" : "outline"}
          size="sm"
          role="tab"
          aria-selected={activeTab === "audio"}
          onClick={() => setActiveTab("audio")}
          data-testid="tab-audio"
        >
          <FileAudio className="h-4 w-4" aria-hidden />
          Hearing &amp; deposition audio transcripts
        </Button>
      </div>

      {activeTab === "agents" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Execution input context</CardTitle>
                <CardDescription>
                  Provide pleading, agreement, or notice text and optional linked Matter (ethical walls enforced automatically).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label htmlFor="wf-context-text">Document / pleading / contract input</Label>
                  <textarea
                    id="wf-context-text"
                    rows={3}
                    value={runContextText}
                    onChange={(e) => setRunContextText(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                  />
                </div>
                <MatterPicker
                  id="wf-matter-id"
                  label="Linked Matter (optional)"
                  emptyOptionLabel="Workspace-level (no linked Matter)"
                  value={runMatterId}
                  onChange={(id) => setRunMatterId(id)}
                />
              </CardContent>
            </Card>

            <div className="flex flex-wrap gap-2">
              {CATEGORY_FILTERS.map((cat) => (
                <Button
                  key={cat.key}
                  type="button"
                  size="sm"
                  aria-pressed={categoryFilter === cat.key}
                  variant={categoryFilter === cat.key ? "selected" : "outline"}
                  onClick={() => setCategoryFilter(cat.key)}
                >
                  {cat.label}
                </Button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {(catalogQuery.data?.agents ?? []).map((agent) => (
                <Card key={agent.key}>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="brand">{agent.category_label}</Badge>
                      {agent.has_hitl_checkpoint && (
                        <Badge tone="warning">Partner approval gate</Badge>
                      )}
                    </div>
                    <CardTitle as="h3" className="mt-2 text-base">
                      {agent.name}
                    </CardTitle>
                    <CardDescription>{agent.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--color-mute)]">
                      {agent.steps.length} workflow steps
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      disabled={launchRunMutation.isPending}
                      onClick={() =>
                        launchRunMutation.mutate({ builtin_template_key: agent.key })
                      }
                      data-testid={`launch-agent-${agent.key}`}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden />
                      Launch run
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-4 lg:col-span-5">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Live workflow trace &amp; partner approval checkpoints</CardTitle>
                <CardDescription>
                  Execution mode: {enumLabel(catalogQuery.data?.durable_backend_mode ?? "db_checkpointed_local")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {runs.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {runs.map((r) => (
                      <Button
                        key={r.id}
                        type="button"
                        size="sm"
                        aria-pressed={activeRun?.id === r.id}
                        variant={activeRun?.id === r.id ? "selected" : "outline"}
                        onClick={() => selectRun(r.id)}
                      >
                        {r.workflow_name.slice(0, 22)} ({enumLabel(r.status)})
                      </Button>
                    ))}
                  </div>
                )}

                {!activeRun ? (
                  <p className="text-sm text-[var(--color-mute)]">
                    Launch any of the 25 legal workflow agents to inspect its step trace and partner approval checkpoint.
                  </p>
                ) : (
                  <div className="space-y-4" data-testid="active-workflow-run">
                    <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--color-ink)]">
                          {activeRun.workflow_name}
                        </span>
                        <Badge
                          tone={
                            activeRun.status === "completed"
                              ? "success"
                              : activeRun.status === "awaiting_approval"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {enumLabel(activeRun.status)}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-xs text-[var(--color-ink-2)]">
                        Run reference: {activeRun.temporal_workflow_id}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--color-mute)]">
                        Started: {formatLegalDateTime(activeRun.started_at)}
                      </p>
                    </div>

                    <div className="space-y-2">
                      {activeRun.step_results.map((st) => (
                        <div
                          key={st.step_id}
                          className="rounded-md border border-[var(--color-line)] bg-white p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[var(--color-ink)]">
                              {st.title} ({enumLabel(st.node_type)})
                            </span>
                            <Badge
                              tone={
                                st.status === "completed" || st.status === "approved"
                                  ? "success"
                                  : st.status === "awaiting_approval"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {enumLabel(st.status)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-[var(--color-ink-2)]">{st.summary}</p>
                        </div>
                      ))}
                    </div>

                    {activeRun.status === "awaiting_approval" && (
                      <div
                        className="space-y-3 rounded-md border border-[var(--color-warning-300)] bg-[var(--color-warning-50)] p-3"
                        data-testid="hitl-approval-box"
                      >
                        <p className="text-xs font-semibold text-[var(--color-warning-700)]">
                          Partner approval gate active at step: {activeRun.current_step_id}
                        </p>
                        <Input
                          aria-label="Partner approval note"
                          placeholder="Optional partner review note..."
                          value={approvalNote}
                          onChange={(e) => setApprovalNote(e.target.value)}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={decisionMutation.isPending}
                            onClick={() =>
                              decisionMutation.mutate({
                                runId: activeRun.id,
                                approved: true,
                              })
                            }
                            data-testid="hitl-approve-btn"
                          >
                            <CheckCircle2 className="h-4 w-4" aria-hidden />
                            Approve &amp; resume workflow
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={decisionMutation.isPending}
                            onClick={() =>
                              decisionMutation.mutate({
                                runId: activeRun.id,
                                approved: false,
                              })
                            }
                            data-testid="hitl-reject-btn"
                          >
                            <XCircle className="h-4 w-4" aria-hidden />
                            Halt at gate
                          </Button>
                        </div>
                      </div>
                    )}

                    {activeRun.final_output_markdown && (
                      <div className="space-y-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-mute)]">
                            Synthesized work-product
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleCopyDeliverable()}
                              data-testid="copy-workflow-output-btn"
                            >
                              <Copy className="h-3.5 w-3.5" aria-hidden />
                              Copy
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={saveToDraftMutation.isPending}
                              onClick={handleSaveToMatterDrafts}
                              data-testid="save-workflow-to-draft-btn"
                            >
                              <FilePlus2 className="h-3.5 w-3.5" aria-hidden />
                              {saveToDraftMutation.isPending
                                ? "Saving…"
                                : "Save to Matter drafts"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={exportDocxMutation.isPending}
                              onClick={handleExportWorkflowDocx}
                              data-testid="export-workflow-docx-btn"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden />
                              {exportDocxMutation.isPending ? "Exporting…" : "Export DOCX"}
                            </Button>
                          </div>
                        </div>

                        {showHandoffMatterPrompt && !(activeRun.matter_id || runMatterId.trim()) ? (
                          <div
                            className="space-y-2 rounded-md border border-[var(--color-line)] bg-white p-3"
                            data-testid="workflow-handoff-matter-prompt"
                          >
                            <p className="text-xs font-medium text-[var(--color-ink)]">
                              Choose a target Matter to save or export this deliverable:
                            </p>
                            <MatterPicker
                              id="workflow-handoff-matter"
                              label="Target Matter for deliverable"
                              emptyOptionLabel="Select a Matter"
                              value={handoffMatterId}
                              onChange={(id) => setHandoffMatterId(id)}
                            />
                          </div>
                        ) : null}

                        {savedDraftForActiveRun ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-3 py-2 text-xs">
                            <span className="font-medium text-[var(--color-success-700)]">
                              Saved to Matter drafts.
                            </span>
                            <Link
                              href={
                                internalAppHref(
                                  `/app/matters/${encodeURIComponent(savedDraftForActiveRun.matterId)}/drafts/${encodeURIComponent(savedDraftForActiveRun.draftId)}`,
                                ) ?? "/app/drafting"
                              }
                              className="inline-flex items-center gap-1 font-semibold text-[var(--color-brand-700)] hover:underline"
                            >
                              Open in Drafting Studio
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                            </Link>
                          </div>
                        ) : null}

                        <div className="rounded-md border border-[var(--color-line)] bg-white p-3">
                          <FormattedDeliverableMarkdown markdown={activeRun.final_output_markdown} />
                        </div>

                        {activeRun.status === "completed" ? (
                          <LegalHandoffBar
                            title={activeRun.workflow_name || "Workflow deliverable"}
                            summaryBody={activeRun.final_output_markdown}
                            fixedMatterId={activeRun.matter_id || runMatterId.trim() || null}
                          />
                        ) : null}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === "builder" && (() => {
        const nameError = meaningfulTextError(builderName, "Template name", {
          required: true,
          minLength: 3,
          maxLength: 255,
          allowMultiline: false,
        });
        const descError = meaningfulTextError(builderDescription, "Workflow description", {
          required: true,
          minLength: 5,
          maxLength: 4000,
          allowMultiline: true,
        });
        const stepErrors = builderSteps.map((step, idx) => {
          const idErr = workflowStepIdError(step.step_id, `Step ${idx + 1} ID`);
          const titleErr = meaningfulTextError(step.title, `Step ${idx + 1} title`, {
            required: true,
            minLength: 2,
            maxLength: 200,
            allowMultiline: false,
          });
          return { idErr, titleErr };
        });
        const hasAnyBuilderError =
          Boolean(nameError) ||
          Boolean(descError) ||
          stepErrors.some((e) => Boolean(e.idErr) || Boolean(e.titleErr));
        const showNameErr = Boolean(nameError) && builderName.length > 0;
        const showDescErr = Boolean(descError) && builderDescription.length > 0;
        return (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle as="h2">Compose custom firm workflow</CardTitle>
              <CardDescription>
                Automatically validates step dependencies and runs steps in deterministic order without cycles.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="tpl-name">Template name</Label>
                  <Input
                    id="tpl-name"
                    placeholder="e.g., High Court Commercial Appeal Pack"
                    value={builderName}
                    aria-invalid={showNameErr ? "true" : undefined}
                    onChange={(e) => setBuilderName(e.target.value)}
                  />
                  {showNameErr ? (
                    <p
                      role="alert"
                      data-testid="builder-name-error"
                      className="text-xs font-medium text-[var(--color-danger-600)]"
                    >
                      {nameError}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="tpl-cat">Practice category</Label>
                  <select
                    id="tpl-cat"
                    value={builderCategory}
                    onChange={(e) =>
                      setBuilderCategory(e.target.value as AgentWorkflowCategory)
                    }
                    className="block h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
                  >
                    <option value="litigation">Litigation</option>
                    <option value="corporate_ma">Corporate &amp; M&amp;A</option>
                    <option value="contracting">Contracting</option>
                    <option value="ip_prosecution">IP prosecution</option>
                    <option value="regulatory_gc">Regulatory / GC</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="tpl-desc">Workflow description</Label>
                <Input
                  id="tpl-desc"
                  placeholder="Describe what this firm workflow verifies and drafts..."
                  value={builderDescription}
                  aria-invalid={showDescErr ? "true" : undefined}
                  onChange={(e) => setBuilderDescription(e.target.value)}
                />
                {showDescErr ? (
                  <p
                    role="alert"
                    data-testid="builder-desc-error"
                    className="text-xs font-medium text-[var(--color-danger-600)]"
                  >
                    {descError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--color-ink)]">
                    Workflow steps ({builderSteps.length})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const prevId =
                        builderSteps[builderSteps.length - 1]?.step_id.trim() ?? "";
                      const nextIdx = builderSteps.length + 1;
                      setBuilderSteps(
                        sanitizeAcyclicSteps([
                          ...builderSteps,
                          {
                            step_id: `step_${nextIdx}`,
                            node_type: "draft_section",
                            title: `Stage ${nextIdx} Synthesis`,
                            depends_on: prevId ? [prevId] : [],
                          },
                        ]),
                      );
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Add workflow step
                  </Button>
                </div>

                {builderSteps.map((step, index) => {
                  const precedingSteps = builderSteps.slice(0, index);
                  const stepErr = stepErrors[index];
                  return (
                    <div
                      key={index}
                      className="space-y-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                      data-testid={`builder-step-${index}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--color-brand-700)]">
                          Step {index + 1}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={index === 0}
                            onClick={() => handleMoveStep(index, -1)}
                            data-testid={`move-step-up-${index}`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                            Move up
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={index === builderSteps.length - 1}
                            onClick={() => handleMoveStep(index, 1)}
                            data-testid={`move-step-down-${index}`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                            Move down
                          </Button>
                          {builderSteps.length > 1 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDeleteStep(index)}
                              data-testid={`remove-step-${index}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                        <div className="flex flex-col gap-1 md:col-span-3">
                          <Label htmlFor={`step-id-${index}`}>Step ID</Label>
                          <Input
                            id={`step-id-${index}`}
                            value={step.step_id}
                            aria-invalid={stepErr?.idErr ? "true" : undefined}
                            onChange={(e) => {
                              const oldId = step.step_id.trim();
                              const nextId = e.target.value;
                              const nextTrimmed = nextId.trim();
                              const copy = builderSteps.map((st, idx) => {
                                if (idx === index) {
                                  return { ...st, step_id: nextId };
                                }
                                if (idx > index && oldId) {
                                  return {
                                    ...st,
                                    depends_on: nextTrimmed
                                      ? st.depends_on.map((d) => (d === oldId ? nextTrimmed : d))
                                      : st.depends_on.filter((d) => d !== oldId),
                                  };
                                }
                                return st;
                              });
                              setBuilderSteps(sanitizeAcyclicSteps(copy));
                            }}
                          />
                          {stepErr?.idErr ? (
                            <p
                              role="alert"
                              data-testid={`builder-step-id-error-${index}`}
                              className="text-xs font-medium text-[var(--color-danger-600)]"
                            >
                              {stepErr.idErr}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1 md:col-span-5">
                          <Label htmlFor={`step-type-${index}`}>Step action</Label>
                          <select
                            id={`step-type-${index}`}
                            value={step.node_type}
                            onChange={(e) => {
                              const copy = [...builderSteps];
                              copy[index] = {
                                ...step,
                                node_type: e.target.value as AgentNodeType,
                              };
                              setBuilderSteps(copy);
                            }}
                            className="block h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                          >
                            {NODE_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-col gap-1 md:col-span-4">
                          <Label htmlFor={`step-title-${index}`}>Step title</Label>
                          <Input
                            id={`step-title-${index}`}
                            value={step.title}
                            aria-invalid={stepErr?.titleErr ? "true" : undefined}
                            onChange={(e) => {
                              const copy = [...builderSteps];
                              copy[index] = { ...step, title: e.target.value };
                              setBuilderSteps(copy);
                            }}
                          />
                          {stepErr?.titleErr ? (
                            <p
                              role="alert"
                              data-testid={`builder-step-title-error-${index}`}
                              className="text-xs font-medium text-[var(--color-danger-600)]"
                            >
                              {stepErr.titleErr}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium text-[var(--color-mute)]">
                          Runs after
                        </span>
                        {precedingSteps.length === 0 ? (
                          <span className="text-xs text-[var(--color-mute)]">
                            Entry step (runs first)
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {precedingSteps.map((prevStep) => {
                              const prevId = prevStep.step_id.trim();
                              if (!prevId) return null;
                              const checked = step.depends_on.includes(prevId);
                              return (
                                <label
                                  key={prevId}
                                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                                    checked
                                      ? "border-[var(--color-brand-700)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                                      : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)]"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleToggleStepDependency(index, prevId)}
                                  />
                                  <span>
                                    {prevStep.title || prevId} ({prevId})
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <Button
                type="button"
                disabled={saveTemplateMutation.isPending || hasAnyBuilderError}
                onClick={() => {
                  if (hasAnyBuilderError) {
                    toast.error(
                      nameError ||
                        descError ||
                        stepErrors.find((e) => e.idErr || e.titleErr)?.idErr ||
                        stepErrors.find((e) => e.idErr || e.titleErr)?.titleErr ||
                        "Please fix invalid workflow fields before saving.",
                    );
                    return;
                  }
                  saveTemplateMutation.mutate();
                }}
                data-testid="save-custom-template-btn"
              >
                <Layers className="h-4 w-4" aria-hidden />
                Validate &amp; save firm template
              </Button>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle as="h2">Saved firm templates</CardTitle>
              <CardDescription>
                Reusable custom multi-step workflows validated for your workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(templatesQuery.data?.templates ?? []).length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">
                  No custom templates saved yet. Use the workflow builder to publish your first firm workflow.
                </p>
              ) : (
                (templatesQuery.data?.templates ?? []).map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-md border border-[var(--color-line)] bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">{tpl.name}</span>
                      <Badge tone="brand">{tpl.category}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-[var(--color-ink-2)]">{tpl.description}</p>
                    <p className="mt-1 font-mono text-xs text-[var(--color-mute)]">
                      Order: {tpl.topological_order.join(" -> ")}
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-xs text-[var(--color-mute)]">
                        {formatLegalDateTime(tpl.created_at)}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveTab("agents");
                          launchRunMutation.mutate({ template_id: tpl.id });
                        }}
                      >
                        Run template
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
        );
      })()}

      {activeTab === "audio" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle as="h2">Ingest hearing / deposition transcript</CardTitle>
              <CardDescription>
                Supports WebVTT (.vtt), SRT (.srt), [MM:SS] logs, Indic languages, and pleading contradiction detection.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="audio-title">Recording / proceeding title</Label>
                <Input
                  id="audio-title"
                  value={audioTitle}
                  onChange={(e) => setAudioTitle(e.target.value)}
                />
              </div>

              <MatterPicker
                id="audio-matter-id"
                label="Linked Matter (optional)"
                emptyOptionLabel="Workspace-level (no linked Matter)"
                value={runMatterId}
                onChange={(id) => setRunMatterId(id)}
              />

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="audio-kind">Proceeding kind</Label>
                  <select
                    id="audio-kind"
                    value={recordingKind}
                    onChange={(e) => setRecordingKind(e.target.value as RecordingKind)}
                    className="block h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
                  >
                    <option value="court_hearing">Court hearing</option>
                    <option value="deposition">Witness deposition</option>
                    <option value="arbitration_sitting">Arbitration sitting</option>
                    <option value="witness_interview">Witness interview</option>
                    <option value="client_conference">Client conference</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="audio-lang">Language</Label>
                  <select
                    id="audio-lang"
                    value={languageCode}
                    onChange={(e) =>
                      setLanguageCode(e.target.value as IndicLanguageCode)
                    }
                    className="block h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
                  >
                    {INDIC_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <Label htmlFor="audio-file-upload">
                  Upload transcript file (.vtt, .srt, .txt)
                </Label>
                <input
                  id="audio-file-upload"
                  type="file"
                  accept=".vtt,.srt,.txt"
                  data-testid="audio-file-input"
                  onChange={(e) => void handleAudioFileUpload(e)}
                  className="mt-1 block w-full text-xs text-[var(--color-ink)]"
                />
                {uploadedMediaFilename ? (
                  <p className="mt-1 text-xs text-[var(--color-mute)]">
                    Loaded file: <span className="font-mono">{uploadedMediaFilename}</span>
                  </p>
                ) : null}
              </div>

              <div>
                <Label htmlFor="audio-payload">
                  WebVTT / SRT / timestamped transcript
                </Label>
                <textarea
                  id="audio-payload"
                  rows={5}
                  value={transcriptPayload}
                  onChange={(e) => setTranscriptPayload(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 font-mono text-xs text-[var(--color-ink)]"
                />
              </div>

              <div>
                <Label htmlFor="pleading-ref">
                  Written pleading / affidavit reference (contradiction check)
                </Label>
                <textarea
                  id="pleading-ref"
                  rows={3}
                  value={pleadingReference}
                  onChange={(e) => setPleadingReference(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs text-[var(--color-ink)]"
                />
              </div>

              <Button
                type="button"
                disabled={
                  ingestTranscriptMutation.isPending ||
                  audioTitle.trim().length < 2 ||
                  transcriptPayload.trim().length < 5
                }
                onClick={() => ingestTranscriptMutation.mutate()}
                data-testid="ingest-audio-btn"
              >
                <FileAudio className="h-4 w-4" aria-hidden />
                Diarize &amp; detect contradictions
              </Button>
            </CardContent>
          </Card>

          <div className="flex flex-col gap-4 lg:col-span-7">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Timestamped [MM:SS] transcript search</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    aria-label="Search hearing transcripts"
                    placeholder="Search witness statements or keywords..."
                    value={transcriptSearchQuery}
                    onChange={(e) => setTranscriptSearchQuery(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSubmittedSearch(transcriptSearchQuery.trim())}
                    data-testid="search-audio-btn"
                  >
                    <Search className="h-4 w-4" aria-hidden />
                    Search
                  </Button>
                </div>

                {transcriptSearchResult.data && (
                  <div className="space-y-2" data-testid="audio-search-hits">
                    <p className="text-xs text-[var(--color-mute)]">
                      {transcriptSearchResult.data.total_hits} pinpoint [MM:SS] match(es)
                    </p>
                    {transcriptSearchResult.data.hits.map((hit, idx) => (
                      <div
                        key={`${hit.transcript_id}-${idx}`}
                        className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2 text-xs"
                      >
                        <span className="font-mono font-semibold text-[var(--color-brand-700)]">
                          {hit.timestamp_label}
                        </span>{" "}
                        <span className="font-semibold text-[var(--color-ink)]">
                          {hit.speaker}
                        </span>{" "}
                        <span className="text-[var(--color-mute)]">({hit.title})</span>:{" "}
                        <span className="text-[var(--color-ink-2)]">{hit.matched_text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {(transcriptsQuery.data?.transcripts ?? []).map((tr) => (
              <Card key={tr.id} data-testid={`transcript-card-${tr.id}`}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle as="h3" className="text-base">
                      {tr.title}
                    </CardTitle>
                    <div className="flex gap-1.5">
                      <Badge tone="brand">{tr.language_code}</Badge>
                      <Badge tone="neutral">{enumLabel(tr.recording_kind)}</Badge>
                    </div>
                  </div>
                  <CardDescription>
                    Indexed {formatLegalDateTime(tr.created_at)} — {tr.segments.length} diarized segments
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {tr.contradictions.length > 0 && (
                    <div className="space-y-2 rounded-md border border-[var(--color-danger-200)] bg-[var(--color-danger-50)] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]">
                        <ShieldAlert className="h-4 w-4" aria-hidden />
                        Pleading contradictions detected ({tr.contradictions.length})
                      </div>
                      {tr.contradictions.map((c) => (
                        <div key={c.contradiction_id} className="text-xs text-[var(--color-danger-700)]">
                          <p className="font-semibold">
                            {c.timestamp_label} {c.speaker} ({enumLabel(c.conflict_type)})
                          </p>
                          <p>{c.explanation}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-mute)]">
                      Speaker-diarized timeline
                    </p>
                    {tr.segments.map((seg) => (
                      <div
                        key={seg.segment_index}
                        className="rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-mono font-semibold text-[var(--color-brand-700)]">
                          {seg.timestamp_label}
                        </span>{" "}
                        <span className="font-semibold text-[var(--color-ink)]">
                          {seg.speaker}:
                        </span>{" "}
                        <span className="text-[var(--color-ink-2)]">{seg.text}</span>
                      </div>
                    ))}
                  </div>

                  {tr.summary_markdown && (
                    <div className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <FormattedDeliverableMarkdown markdown={tr.summary_markdown} />
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
