"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  FileAudio,
  GitBranch,
  Layers,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useState } from "react";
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
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { apiErrorMessage } from "@/lib/api/config";
import { codeLabel, enumLabel } from "@/lib/display-labels";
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

type ActiveTab = "agents" | "builder" | "audio";

const CATEGORY_FILTERS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All 25 Agents" },
  { key: "litigation", label: "Litigation" },
  { key: "corporate_ma", label: "Corporate & M&A" },
  { key: "contracting", label: "Contracting" },
  { key: "ip_prosecution", label: "IP Prosecution" },
  { key: "regulatory_gc", label: "Regulatory / GC" },
];

const NODE_TYPE_OPTIONS: Array<{ value: AgentNodeType; label: string }> = [
  { value: "document_ingest", label: "Document Ingest & SHA-256" },
  { value: "classify", label: "Jurisdiction & Posture Classify" },
  { value: "vault_extract", label: "Vault Fact & Quantum Extract" },
  { value: "hybrid_research", label: "Hybrid Precedent & Statute Research" },
  { value: "shepards_verify", label: "Shepard's & IPC/BNS Crosswalk Verify" },
  { value: "playbook_redline", label: "Playbook Clause Redline" },
  { value: "conditional_branch", label: "Conditional Risk Branch" },
  { value: "human_approval_checkpoint", label: "Partner HITL Approval Checkpoint" },
  { value: "draft_section", label: "Grounded Legal Section Synthesis" },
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

export default function AgenticWorkflowsAndAudioPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ActiveTab>("agents");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Run launch inputs
  const [runContextText, setRunContextText] = useState<string>(
    "Petition challenging show-cause order dated 12-11-2026 under Section 420 IPC with urgent interim stay prayer.",
  );
  const [runMatterId, setRunMatterId] = useState<string>("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [approvalNote, setApprovalNote] = useState<string>("");

  // No-Code DAG Builder state
  const [builderName, setBuilderName] = useState<string>("");
  const [builderCategory, setBuilderCategory] =
    useState<AgentWorkflowCategory>("litigation");
  const [builderDescription, setBuilderDescription] = useState<string>("");
  const [builderSteps, setBuilderSteps] = useState<
    Array<{ step_id: string; node_type: AgentNodeType; title: string; depends_on_csv: string }>
  >([
    {
      step_id: "ingest_doc",
      node_type: "document_ingest",
      title: "Ingest Pleading / Agreement",
      depends_on_csv: "",
    },
    {
      step_id: "verify_law",
      node_type: "shepards_verify",
      title: "Shepard's & Crosswalk Check",
      depends_on_csv: "ingest_doc",
    },
    {
      step_id: "partner_review",
      node_type: "human_approval_checkpoint",
      title: "Partner Sign-Off Gate",
      depends_on_csv: "verify_law",
    },
    {
      step_id: "draft_memo",
      node_type: "draft_section",
      title: "Draft Verified Legal Output",
      depends_on_csv: "partner_review",
    },
  ]);

  // Audio Transcript state
  const [audioTitle, setAudioTitle] = useState<string>(
    "Commercial Suit PW-1 Cross-Examination Sitting",
  );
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
      setSelectedRunId(created.id);
      toast.success(
        created.status === "awaiting_approval"
          ? `Workflow paused at Partner HITL checkpoint (${created.current_step_id})`
          : `Workflow completed: ${created.workflow_name}`,
      );
      queryClient.invalidateQueries({ queryKey: ["agent-workflow-runs"] });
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
      setSelectedRunId(updated.id);
      setApprovalNote("");
      toast.success(
        updated.status === "completed"
          ? "Partner approved — downstream DAG steps synthesized"
          : `Workflow updated to ${updated.status}`,
      );
      queryClient.invalidateQueries({ queryKey: ["agent-workflow-runs"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not submit Partner HITL decision.")),
  });

  const saveTemplateMutation = useMutation({
    mutationFn: () => {
      const formattedSteps: AgentWorkflowStepSpec[] = builderSteps.map((st) => ({
        step_id: st.step_id.trim(),
        node_type: st.node_type,
        title: st.title.trim(),
        depends_on: st.depends_on_csv
          .split(",")
          .map((d) => d.trim())
          .filter(Boolean),
      }));
      return createAgentWorkflowTemplate({
        name: builderName.trim(),
        category: builderCategory,
        description: builderDescription.trim(),
        steps: formattedSteps,
      });
    },
    onSuccess: (tpl) => {
      toast.success(`Saved custom DAG template: ${tpl.name}`);
      setBuilderName("");
      setBuilderDescription("");
      queryClient.invalidateQueries({ queryKey: ["agent-workflow-templates"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "DAG validation failed — check step dependencies.")),
  });

  const ingestTranscriptMutation = useMutation({
    mutationFn: () =>
      ingestAudioTranscript({
        title: audioTitle.trim(),
        recording_kind: recordingKind,
        language_code: languageCode,
        transcript_or_caption_text: transcriptPayload,
        pleading_reference_text: pleadingReference.trim() || undefined,
        matter_id: runMatterId.trim() || undefined,
      }),
    onSuccess: (record) => {
      toast.success(
        `Indexed ${record.segments.length} diarized segments (${record.contradictions.length} contradiction alert(s))`,
      );
      queryClient.invalidateQueries({ queryKey: ["audio-transcripts"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not ingest hearing/deposition transcript.")),
  });

  const runs: AgentWorkflowRunRecord[] = runsQuery.data?.runs ?? [];
  const activeRun: AgentWorkflowRunRecord | null =
    runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Temporal Durable Agentic Runtime"
        title="Agentic Legal Workflows, No-Code Builder & Audio Transcripts"
        description="Execute 25 pre-built multi-step legal workflow DAGs with Partner HITL checkpoints, compose custom firm DAG templates, and audit speaker-diarized hearing/deposition transcripts across 7 Indian languages."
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
          25 Legal Workflow Agents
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
          Visual No-Code Workflow Builder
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
          Hearing &amp; Deposition Audio Transcripts
        </Button>
      </div>

      {activeTab === "agents" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Execution Input Context</CardTitle>
                <CardDescription>
                  Provide pleading, agreement, or notice text and optional Matter ID (ethical walls enforced automatically).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label htmlFor="wf-context-text">Document / Pleading / Contract Input</Label>
                  <textarea
                    id="wf-context-text"
                    rows={3}
                    value={runContextText}
                    onChange={(e) => setRunContextText(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <Label htmlFor="wf-matter-id">Optional Linked Matter ID</Label>
                  <Input
                    id="wf-matter-id"
                    placeholder="Leave blank for workspace-level run"
                    value={runMatterId}
                    onChange={(e) => setRunMatterId(e.target.value)}
                  />
                </div>
              </CardContent>
            </Card>

            <div className="flex flex-wrap gap-2">
              {CATEGORY_FILTERS.map((cat) => (
                <Button
                  key={cat.key}
                  type="button"
                  size="sm"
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
                        <Badge tone="warning">Partner HITL Gate</Badge>
                      )}
                    </div>
                    <CardTitle as="h3" className="mt-2 text-base">
                      {agent.name}
                    </CardTitle>
                    <CardDescription>{agent.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      {agent.steps.length} DAG nodes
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
                      Launch Run
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-4 lg:col-span-5">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Live DAG Trace &amp; Partner HITL Checkpoints</CardTitle>
                <CardDescription>
                  Backend mode: {enumLabel(catalogQuery.data?.durable_backend_mode ?? "db_checkpointed_local")} ({codeLabel(catalogQuery.data?.temporal_workflow_type ?? "CaseOpsLegalAgentDagWorkflow")})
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
                        variant={activeRun?.id === r.id ? "selected" : "outline"}
                        onClick={() => setSelectedRunId(r.id)}
                      >
                        {r.workflow_name.slice(0, 22)} ({enumLabel(r.status)})
                      </Button>
                    ))}
                  </div>
                )}

                {!activeRun ? (
                  <p className="text-sm text-slate-500">
                    Launch any of the 25 Legal Workflow Agents to inspect its DAG step trace and Partner HITL checkpoint.
                  </p>
                ) : (
                  <div className="space-y-4" data-testid="active-workflow-run">
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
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
                      <p className="mt-1 font-mono text-xs text-slate-600">
                        Temporal ID: {activeRun.temporal_workflow_id}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Started: {formatLegalDateTime(activeRun.started_at)}
                      </p>
                    </div>

                    <div className="space-y-2">
                      {activeRun.step_results.map((st) => (
                        <div
                          key={st.step_id}
                          className="rounded-md border border-slate-200 bg-white p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-900">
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
                          <p className="mt-1 text-slate-600">{st.summary}</p>
                        </div>
                      ))}
                    </div>

                    {activeRun.status === "awaiting_approval" && (
                      <div
                        className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3"
                        data-testid="hitl-approval-box"
                      >
                        <p className="text-xs font-semibold text-amber-900">
                          Partner HITL Gate Active at Step: {activeRun.current_step_id}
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
                            Approve &amp; Resume DAG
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
                            Halt at Gate
                          </Button>
                        </div>
                      </div>
                    )}

                    {activeRun.final_output_markdown && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Synthesized Work-Product
                        </p>
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800">
                          {activeRun.final_output_markdown}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === "builder" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle as="h2">Compose Custom Firm Workflow DAG</CardTitle>
              <CardDescription>
                Kahn&apos;s algorithm automatically validates acyclic `depends_on` edges and computes deterministic topological execution order.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="tpl-name">Template Name</Label>
                  <Input
                    id="tpl-name"
                    placeholder="e.g., High Court Commercial Appeal Pack"
                    value={builderName}
                    onChange={(e) => setBuilderName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="tpl-cat">Practice Category</Label>
                  <select
                    id="tpl-cat"
                    value={builderCategory}
                    onChange={(e) =>
                      setBuilderCategory(e.target.value as AgentWorkflowCategory)
                    }
                    className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="litigation">Litigation</option>
                    <option value="corporate_ma">Corporate &amp; M&amp;A</option>
                    <option value="contracting">Contracting</option>
                    <option value="ip_prosecution">IP Prosecution</option>
                    <option value="regulatory_gc">Regulatory / GC</option>
                  </select>
                </div>
              </div>

              <div>
                <Label htmlFor="tpl-desc">Workflow Description</Label>
                <Input
                  id="tpl-desc"
                  placeholder="Describe what this firm workflow verifies and drafts..."
                  value={builderDescription}
                  onChange={(e) => setBuilderDescription(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-800">
                    DAG Step Nodes ({builderSteps.length})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const prevId =
                        builderSteps[builderSteps.length - 1]?.step_id ?? "";
                      const nextIdx = builderSteps.length + 1;
                      setBuilderSteps([
                        ...builderSteps,
                        {
                          step_id: `step_${nextIdx}`,
                          node_type: "draft_section",
                          title: `Stage ${nextIdx} Synthesis`,
                          depends_on_csv: prevId,
                        },
                      ]);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Add DAG Node
                  </Button>
                </div>

                {builderSteps.map((step, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 md:grid-cols-12"
                  >
                    <div className="md:col-span-3">
                      <Label htmlFor={`step-id-${index}`}>Step ID</Label>
                      <Input
                        id={`step-id-${index}`}
                        value={step.step_id}
                        onChange={(e) => {
                          const copy = [...builderSteps];
                          copy[index] = { ...step, step_id: e.target.value };
                          setBuilderSteps(copy);
                        }}
                      />
                    </div>
                    <div className="md:col-span-4">
                      <Label htmlFor={`step-type-${index}`}>Node Executor</Label>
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
                        className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                      >
                        {NODE_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-3">
                      <Label htmlFor={`step-title-${index}`}>Step Title</Label>
                      <Input
                        id={`step-title-${index}`}
                        value={step.title}
                        onChange={(e) => {
                          const copy = [...builderSteps];
                          copy[index] = { ...step, title: e.target.value };
                          setBuilderSteps(copy);
                        }}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <Label htmlFor={`step-dep-${index}`}>Depends On</Label>
                      <Input
                        id={`step-dep-${index}`}
                        placeholder="root"
                        value={step.depends_on_csv}
                        onChange={(e) => {
                          const copy = [...builderSteps];
                          copy[index] = { ...step, depends_on_csv: e.target.value };
                          setBuilderSteps(copy);
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <Button
                type="button"
                disabled={
                  saveTemplateMutation.isPending ||
                  builderName.trim().length < 3 ||
                  builderDescription.trim().length < 5
                }
                onClick={() => saveTemplateMutation.mutate()}
                data-testid="save-custom-template-btn"
              >
                <Layers className="h-4 w-4" aria-hidden />
                Validate DAG &amp; Save Firm Template
              </Button>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle as="h2">Saved Firm Templates</CardTitle>
              <CardDescription>
                Reusable custom multi-step workflows validated for your workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(templatesQuery.data?.templates ?? []).length === 0 ? (
                <p className="text-sm text-slate-500">
                  No custom templates saved yet. Use the No-Code Builder to publish your first firm DAG.
                </p>
              ) : (
                (templatesQuery.data?.templates ?? []).map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-md border border-slate-200 bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{tpl.name}</span>
                      <Badge tone="brand">{tpl.category}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{tpl.description}</p>
                    <p className="mt-1 font-mono text-xs text-slate-500">
                      Order: {tpl.topological_order.join(" -> ")}
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-xs text-slate-400">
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
                        Run Template
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === "audio" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle as="h2">Ingest Hearing / Deposition Transcript</CardTitle>
              <CardDescription>
                Supports WebVTT (`.vtt`), SRT (`.srt`), `[MM:SS]` logs, Indic languages, and Pleading Contradiction Detection.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="audio-title">Recording / Proceeding Title</Label>
                <Input
                  id="audio-title"
                  value={audioTitle}
                  onChange={(e) => setAudioTitle(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="audio-kind">Proceeding Kind</Label>
                  <select
                    id="audio-kind"
                    value={recordingKind}
                    onChange={(e) => setRecordingKind(e.target.value as RecordingKind)}
                    className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="court_hearing">Court Hearing</option>
                    <option value="deposition">Witness Deposition</option>
                    <option value="arbitration_sitting">Arbitration Sitting</option>
                    <option value="witness_interview">Witness Interview</option>
                    <option value="client_conference">Client Conference</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="audio-lang">Language Tag</Label>
                  <select
                    id="audio-lang"
                    value={languageCode}
                    onChange={(e) =>
                      setLanguageCode(e.target.value as IndicLanguageCode)
                    }
                    className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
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
                <Label htmlFor="audio-payload">
                  WebVTT / SRT / Timestamped Transcript Payload
                </Label>
                <textarea
                  id="audio-payload"
                  rows={5}
                  value={transcriptPayload}
                  onChange={(e) => setTranscriptPayload(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                />
              </div>

              <div>
                <Label htmlFor="pleading-ref">
                  Written Pleading / Affidavit Reference (Contradiction Check)
                </Label>
                <textarea
                  id="pleading-ref"
                  rows={3}
                  value={pleadingReference}
                  onChange={(e) => setPleadingReference(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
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
                Diarize &amp; Detect Contradictions
              </Button>
            </CardContent>
          </Card>

          <div className="flex flex-col gap-4 lg:col-span-7">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Timestamped `[MM:SS]` Transcript Search</CardTitle>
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
                    <p className="text-xs text-slate-500">
                      {transcriptSearchResult.data.total_hits} pinpoint `[MM:SS]` match(es)
                    </p>
                    {transcriptSearchResult.data.hits.map((hit, idx) => (
                      <div
                        key={`${hit.transcript_id}-${idx}`}
                        className="rounded border border-slate-200 bg-slate-50 p-2 text-xs"
                      >
                        <span className="font-mono font-semibold text-indigo-700">
                          {hit.timestamp_label}
                        </span>{" "}
                        <span className="font-semibold text-slate-900">
                          {hit.speaker}
                        </span>{" "}
                        <span className="text-slate-500">({hit.title})</span>:{" "}
                        <span className="text-slate-800">{hit.matched_text}</span>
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
                    <div className="space-y-2 rounded-md border border-rose-200 bg-rose-50 p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-900">
                        <ShieldAlert className="h-4 w-4" aria-hidden />
                        Pleading Contradictions Detected ({tr.contradictions.length})
                      </div>
                      {tr.contradictions.map((c) => (
                        <div key={c.contradiction_id} className="text-xs text-rose-900">
                          <p className="font-semibold">
                            {c.timestamp_label} {c.speaker} ({enumLabel(c.conflict_type)})
                          </p>
                          <p>{c.explanation}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Speaker-Diarized Timeline
                    </p>
                    {tr.segments.map((seg) => (
                      <div
                        key={seg.segment_index}
                        className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-mono font-semibold text-indigo-700">
                          {seg.timestamp_label}
                        </span>{" "}
                        <span className="font-semibold text-slate-900">
                          {seg.speaker}:
                        </span>{" "}
                        <span className="text-slate-700">{seg.text}</span>
                      </div>
                    ))}
                  </div>

                  {tr.summary_markdown && (
                    <div className="rounded border border-slate-200 bg-slate-50 p-3">
                      <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800">
                        {tr.summary_markdown}
                      </pre>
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
