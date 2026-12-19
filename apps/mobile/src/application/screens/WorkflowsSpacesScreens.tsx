import React, { useEffect, useState } from "react";
import {
  RefreshControl,
  ScrollView,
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
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  formatCompactInr,
  formatEnumLabel,
  formatShortDate,
  formatShortDateTime,
  useToast,
} from "../../components/BoundRegister";
import { Empty, ResourceView } from "../../components/Content";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import { readFailure } from "../../domain/repository";
import type {
  AgentWorkflowRunRecord,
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

// ---------------------------------------------------------------------------
// 1. Agentic Workflows & Audio Transcript Intelligence
// ---------------------------------------------------------------------------

export function AgenticWorkflowsScreen({
  repo,
  capabilities,
  backHandler,
}: {
  repo: WorkflowsSpacesAdminRepository;
  capabilities?: string[];
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canLaunch = hasCap(capabilities, "ai:generate");
  const canApprove = hasCap(capabilities, "drafts:review");

  const [tab, setTab] = useState<"agents" | "runs" | "audio">("agents");
  const [category, setCategory] = useState<string>("all");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedTranscript, setSelectedTranscript] =
    useState<AudioTranscriptRecord | null>(null);

  const [launchAgent, setLaunchAgent] =
    useState<BuiltinAgentWorkflowItem | null>(null);
  const [launchMatterId, setLaunchMatterId] = useState("");
  const [launchContext, setLaunchContext] = useState("");
  const [launchBusy, setLaunchBusy] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const [hitlDecision, setHitlDecision] = useState<{
    run: AgentWorkflowRunRecord;
    approved: boolean;
  } | null>(null);
  const [hitlBusy, setHitlBusy] = useState(false);

  const [audioSearch, setAudioSearch] = useState("");
  const [audioSearchResult, setAudioSearchResult] =
    useState<AudioTranscriptSearchResult | null>(null);
  const [audioSearchBusy, setAudioSearchBusy] = useState(false);
  const [audioSearchError, setAudioSearchError] = useState<string | null>(null);

  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTitle, setIngestTitle] = useState("");
  const [ingestKind, setIngestKind] = useState<RecordingKind>("court_hearing");
  const [ingestLang, setIngestLang] = useState<IndicLanguageCode>("en-IN");
  const [ingestText, setIngestText] = useState("");
  const [ingestPleading, setIngestPleading] = useState("");
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);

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

  const submitLaunch = async () => {
    if (!launchAgent) return;
    setLaunchBusy(true);
    setLaunchError(null);
    try {
      const run = await repo.startWorkflowRun({
        builtin_template_key: launchAgent.key,
        matter_id: launchMatterId.trim() || undefined,
        inputs: launchContext.trim()
          ? { instructions: launchContext.trim() }
          : {},
        auto_approve: false,
      });
      setLaunchAgent(null);
      setLaunchMatterId("");
      setLaunchContext("");
      toast.show(`Started "${run.workflow_name}"`, "success");
      setTab("runs");
      setSelectedRunId(run.id);
      runsRes.reload();
    } catch (err) {
      setLaunchError(readFailure(err).message);
    } finally {
      setLaunchBusy(false);
    }
  };

  const submitHitl = async (note: string) => {
    if (!hitlDecision) return;
    setHitlBusy(true);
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
      runDetailRes.reload();
      runsRes.reload();
    } catch (err) {
      toast.show(readFailure(err).message, "error");
    } finally {
      setHitlBusy(false);
    }
  };

  const runAudioSearch = async () => {
    const q = audioSearch.trim();
    if (!q) {
      setAudioSearchResult(null);
      setAudioSearchError(null);
      return;
    }
    setAudioSearchBusy(true);
    setAudioSearchError(null);
    try {
      const res = await repo.searchAudioTranscripts(q);
      setAudioSearchResult(res);
    } catch (err) {
      setAudioSearchError(readFailure(err).message);
    } finally {
      setAudioSearchBusy(false);
    }
  };

  const submitIngest = async () => {
    if (ingestTitle.trim().length < 2 || ingestText.trim().length < 5) {
      setIngestError("Enter a title and transcript/caption text.");
      return;
    }
    setIngestBusy(true);
    setIngestError(null);
    try {
      const rec = await repo.ingestAudioTranscript({
        title: ingestTitle,
        recording_kind: ingestKind,
        language_code: ingestLang,
        transcript_or_caption_text: ingestText,
        pleading_reference_text: ingestPleading || undefined,
      });
      setIngestOpen(false);
      setIngestTitle("");
      setIngestText("");
      setIngestPleading("");
      toast.show("Transcript diarized & audited.", "success");
      setSelectedTranscript(rec);
      audioRes.reload();
    } catch (err) {
      setIngestError(readFailure(err).message);
    } finally {
      setIngestBusy(false);
    }
  };

  if (selectedRunId) {
    return (
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={runDetailRes.resource.state === "loading"}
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
          resource={runDetailRes.resource}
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
                  <Text style={styles.mono}>Step: {run.current_step_id}</Text>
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
                      onPress={() => setHitlDecision({ run, approved: true })}
                    />
                    <ActionChip
                      testID="wf-hitl-reject"
                      label="Reject & Halt"
                      icon="close-circle"
                      variant="danger"
                      onPress={() => setHitlDecision({ run, approved: false })}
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
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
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
          visible={Boolean(hitlDecision)}
          title={
            hitlDecision?.approved
              ? "Approve Partner Checkpoint"
              : "Reject & Halt Workflow"
          }
          message={
            hitlDecision?.approved
              ? `Resume "${hitlDecision.run.workflow_name}" past the Human-in-the-Loop checkpoint?`
              : `Halt "${hitlDecision?.run.workflow_name}" at the Partner checkpoint?`
          }
          confirmLabel={
            hitlDecision?.approved ? "Approve & Resume" : "Reject & Halt"
          }
          destructive={!hitlDecision?.approved}
          busy={hitlBusy}
          noteLabel="Partner review note (optional)"
          notePlaceholder="Record basis for approval or instructions..."
          onConfirm={submitHitl}
          onCancel={() => setHitlDecision(null)}
        />
      </ScrollView>
    );
  }

  if (selectedTranscript) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.row}>
          <ActionChip
            label="Transcripts"
            icon="chevron-back"
            variant="outline"
            onPress={() => setSelectedTranscript(null)}
          />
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
                    gap: 8,
                  }}
                >
                  <Text style={styles.mono}>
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
      </ScrollView>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "agents" && catalogRes.resource.state === "loading") ||
            (tab === "runs" && runsRes.resource.state === "loading") ||
            (tab === "audio" && audioRes.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "agents") catalogRes.reload();
            else if (tab === "runs") runsRes.reload();
            else audioRes.reload();
          }}
        />
      }
    >
      <RegisterHeader
        testID="screen-agentic-workflows"
        eyebrow="Durable Legal Automation"
        title="Agentic Workflows & Audio"
        subtitle="Pre-built multi-step legal agents with Partner HITL checkpoints & diarized transcripts"
      />

      <HorizontalTabStrip
        tabs={[
          { value: "agents" as const, label: "Legal Agents" },
          { value: "runs" as const, label: "Runs & HITL" },
          { value: "audio" as const, label: "Audio Transcripts" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "agents" ? (
        <View style={{ gap: 12 }}>
          <FilterChipRow
            options={WORKFLOW_CATEGORIES}
            value={category}
            onChange={setCategory}
          />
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
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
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
                          label="Partner HITL"
                        />
                      ) : null}
                    </View>
                    <Text style={styles.body}>{agent.description}</Text>
                    <View style={{ gap: 3, paddingTop: 2 }}>
                      {agent.steps.slice(0, 4).map((st, idx) => (
                        <Text key={st.step_id} style={styles.muted}>
                          {idx + 1}. {st.title} ({formatEnumLabel(st.node_type)})
                        </Text>
                      ))}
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
      ) : null}

      {tab === "runs" ? (
        <ResourceView resource={runsRes.resource} reload={runsRes.reload}>
          {(runs) => {
            const awaiting = runs.filter(
              (r) => r.status === "awaiting_approval",
            ).length;
            const completed = runs.filter(
              (r) => r.status === "completed",
            ).length;
            return (
              <View style={{ gap: 10 }}>
                <CounterStrip
                  items={[
                    {
                      key: "all",
                      label: "Total Runs",
                      value: String(runs.length),
                    },
                    {
                      key: "hitl",
                      label: "Partner HITL",
                      value: String(awaiting),
                      tone: awaiting > 0 ? "warning" : "default",
                    },
                    {
                      key: "done",
                      label: "Completed",
                      value: String(completed),
                      tone: "success",
                    },
                  ]}
                />
                {runs.length === 0 ? (
                  <Empty
                    title="No workflow runs yet"
                    message="Launch a pre-built legal agent from the Legal Agents tab to track durable execution here."
                  />
                ) : (
                  runs.map((run) => (
                    <SurfaceCard
                      key={run.id}
                      testID={`wf-run-${run.id}`}
                      accentColor={
                        run.status === "awaiting_approval"
                          ? colors.warning
                          : undefined
                      }
                      onPress={() => setSelectedRunId(run.id)}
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
                          style={[styles.heading, { fontSize: 15.5, flex: 1 }]}
                        >
                          {run.workflow_name}
                        </Text>
                        <StatusMarker status={run.status} />
                      </View>
                      <Text style={styles.muted}>
                        {run.step_results.length} step(s) executed ·{" "}
                        {formatShortDateTime(run.updated_at || run.created_at)}
                      </Text>
                    </SurfaceCard>
                  ))
                )}
              </View>
            );
          }}
        </ResourceView>
      ) : null}

      {tab === "audio" ? (
        <View style={{ gap: 12 }}>
          <SearchBar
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

          <ResourceView resource={audioRes.resource} reload={audioRes.reload}>
            {(transcripts) => (
              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Hearing & Deposition Transcripts"
                  count={transcripts.length}
                />
                {transcripts.length === 0 ? (
                  <Empty
                    title="No transcripts ingested"
                    message="Ingest WebVTT, SRT, or diarized hearing text to run Indic transcription search and pleading contradiction audits."
                  />
                ) : (
                  transcripts.map((rec) => (
                    <SurfaceCard
                      key={rec.id}
                      accentColor={
                        rec.contradictions.length > 0
                          ? colors.warning
                          : undefined
                      }
                      onPress={() => setSelectedTranscript(rec)}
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
                          style={[styles.heading, { fontSize: 15.5, flex: 1 }]}
                        >
                          {rec.title}
                        </Text>
                        <StatusMarker
                          status={
                            rec.contradictions.length > 0
                              ? "warning"
                              : "verified"
                          }
                          label={
                            rec.contradictions.length > 0
                              ? `${rec.contradictions.length} conflict(s)`
                              : rec.language_code
                          }
                        />
                      </View>
                      <Text style={styles.muted}>
                        {formatEnumLabel(rec.recording_kind)} ·{" "}
                        {rec.segments.length} segments ·{" "}
                        {formatShortDate(rec.created_at)}
                      </Text>
                    </SurfaceCard>
                  ))
                )}
              </View>
            )}
          </ResourceView>
        </View>
      ) : null}

      <SheetModal
        visible={Boolean(launchAgent)}
        title={launchAgent?.name ?? "Run Workflow"}
        subtitle={
          launchAgent?.has_hitl_checkpoint
            ? "Includes Partner HITL approval checkpoint before finalization"
            : "Durable multi-step execution"
        }
        onClose={() => !launchBusy && setLaunchAgent(null)}
      >
        {launchError ? (
          <InlineBanner tone="danger" message={launchError} />
        ) : null}
        <FocusedInput
          label="Instructions / Matter Facts"
          value={launchContext}
          onChangeText={setLaunchContext}
          placeholder="Summarize key facts, counterparty, relief sought, or focus clauses..."
          multiline
          minHeight={100}
        />
        <FocusedInput
          label="Matter ID (optional)"
          value={launchMatterId}
          onChangeText={setLaunchMatterId}
          placeholder="Link to an existing matter UUID if scoped"
        />
        <View style={[styles.row, { justifyContent: "flex-end" }]}>
          <ActionChip
            label="Cancel"
            variant="outline"
            disabled={launchBusy}
            onPress={() => setLaunchAgent(null)}
          />
          <ActionChip
            label={launchBusy ? "Starting…" : "Launch Agent"}
            variant="primary"
            disabled={launchBusy}
            onPress={submitLaunch}
          />
        </View>
      </SheetModal>

      <SheetModal
        visible={ingestOpen}
        title="Ingest Hearing Transcript"
        subtitle="Diarizes [MM:SS] speakers and flags contradictions against pleadings"
        onClose={() => !ingestBusy && setIngestOpen(false)}
      >
        {ingestError ? (
          <InlineBanner tone="danger" message={ingestError} />
        ) : null}
        <FocusedInput
          label="Hearing / Deposition Title"
          value={ingestTitle}
          onChangeText={setIngestTitle}
          placeholder="e.g. Delhi HC Interim Injunction Hearing — Cross-Exam"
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
            onPress={() => setIngestOpen(false)}
          />
          <ActionChip
            label={ingestBusy ? "Ingesting…" : "Ingest & Audit"}
            variant="primary"
            disabled={ingestBusy}
            onPress={submitIngest}
          />
        </View>
      </SheetModal>
    </ScrollView>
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

export function SharedSpacesScreen({
  repo,
  capabilities,
  onOpenMatter,
  backHandler,
}: {
  repo: WorkflowsSpacesAdminRepository;
  capabilities?: string[];
  onOpenMatter?: (matterId: string) => void;
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite = hasCap(capabilities, "matters:write");

  const [tab, setTab] = useState<"spaces" | "gc-panel">("spaces");
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"items" | "ask">("items");

  const [createOpen, setCreateOpen] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceDesc, setSpaceDesc] = useState("");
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

  const submitCreateSpace = async () => {
    if (spaceName.trim().length < 2) {
      setCreateError("Space name must be at least 2 characters.");
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await repo.createSharedSpace({
        name: spaceName,
        description: spaceDesc || undefined,
        allow_client_uploads: allowUploads,
        allow_shared_ai_qa: allowAiQa,
        require_portal_mfa: requireMfa,
      });
      setCreateOpen(false);
      setSpaceName("");
      setSpaceDesc("");
      toast.show(`Created "${created.name}"`, "success");
      setSelectedSpaceId(created.id);
      spacesRes.reload();
    } catch (err) {
      setCreateError(readFailure(err).message);
    } finally {
      setCreateBusy(false);
    }
  };

  const submitShareItem = async () => {
    if (!selectedSpaceId) return;
    if (itemTitle.trim().length < 2) {
      setItemError("Enter a title for the shared item.");
      return;
    }
    setItemBusy(true);
    setItemError(null);
    try {
      await repo.addSharedSpaceItem(selectedSpaceId, {
        item_type: itemType,
        title: itemTitle,
        content_text: itemContent,
        clause_ref: itemClause || undefined,
      });
      setItemOpen(false);
      setItemTitle("");
      setItemClause("");
      setItemContent("");
      toast.show("Shared into client space.", "success");
      spaceDetailRes.reload();
    } catch (err) {
      setItemError(readFailure(err).message);
    } finally {
      setItemBusy(false);
    }
  };

  const submitComment = async () => {
    if (!selectedSpaceId || !commentItem) return;
    if (!commentBody.trim()) {
      setCommentError("Enter your comment or redline rationale.");
      return;
    }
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
      setCommentBusy(false);
    }
  };

  const submitAskSpace = async () => {
    if (!selectedSpaceId || askQuestion.trim().length < 3) return;
    setAskBusy(true);
    setAskError(null);
    try {
      const res = await repo.askSharedSpace(selectedSpaceId, askQuestion);
      setAskResult(res);
    } catch (err) {
      setAskError(readFailure(err).message);
    } finally {
      setAskBusy(false);
    }
  };

  if (selectedSpaceId) {
    return (
      <ScrollView
        contentContainerStyle={styles.content}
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
                        onPress={() => {
                          setItemError(null);
                          setItemOpen(true);
                        }}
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
                            gap: 8,
                          }}
                        >
                          <View style={{ flex: 1, gap: 2 }}>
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
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.body,
                                      { fontFamily: fonts.sansSemiBold },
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
                                borderLeftWidth: 2,
                                borderLeftColor: colors.accent,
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
          title="Share Into Space"
          subtitle="Visible to all invited external participants"
          onClose={() => !itemBusy && setItemOpen(false)}
        >
          {itemError ? (
            <InlineBanner tone="danger" message={itemError} />
          ) : null}
          <FilterChipRow
            options={SHARED_ITEM_TYPES}
            value={itemType}
            onChange={setItemType}
          />
          <FocusedInput
            label="Title"
            value={itemTitle}
            onChangeText={setItemTitle}
            placeholder="e.g. Clause 12 — Limitation of Liability Redline"
          />
          <FocusedInput
            label="Clause Reference (optional)"
            value={itemClause}
            onChangeText={setItemClause}
            placeholder="e.g. Section 12.2"
          />
          <FocusedInput
            label="Shared Content / Draft Language"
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
              onPress={() => setItemOpen(false)}
            />
            <ActionChip
              label={itemBusy ? "Sharing…" : "Share Item"}
              variant="primary"
              disabled={itemBusy}
              onPress={submitShareItem}
            />
          </View>
        </SheetModal>

        <SheetModal
          visible={Boolean(commentItem)}
          title="Bilateral Response"
          subtitle={commentItem?.title}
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
      </ScrollView>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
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
        title="Shared Spaces & GC Panel"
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
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          {sp.matter_code ? (
                            <Text style={styles.sectionLabel}>
                              {sp.matter_code}
                              {sp.client_name ? ` · ${sp.client_name}` : ""}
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
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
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
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.heading, { fontSize: 15, flex: 1 }]}>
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
        title="New Shared Client Space"
        subtitle="Strict isolation from internal firm work product"
        onClose={() => !createBusy && setCreateOpen(false)}
      >
        {createError ? (
          <InlineBanner tone="danger" message={createError} />
        ) : null}
        <FocusedInput
          label="Space Name"
          value={spaceName}
          onChangeText={setSpaceName}
          placeholder="e.g. Series B SPA Negotiation Room"
        />
        <FocusedInput
          label="Description (optional)"
          value={spaceDesc}
          onChangeText={setSpaceDesc}
          placeholder="Scope of collaboration, transaction or dispute summary..."
          multiline
          minHeight={72}
        />
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            minHeight: target,
          }}
        >
          <Text style={styles.body}>Allow Client Uploads</Text>
          <Switch value={allowUploads} onValueChange={setAllowUploads} />
        </View>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            minHeight: target,
          }}
        >
          <Text style={styles.body}>Allow Space-Scoped AI Q&A</Text>
          <Switch value={allowAiQa} onValueChange={setAllowAiQa} />
        </View>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            minHeight: target,
          }}
        >
          <Text style={styles.body}>Require Portal MFA</Text>
          <Switch value={requireMfa} onValueChange={setRequireMfa} />
        </View>
        <View style={[styles.row, { justifyContent: "flex-end" }]}>
          <ActionChip
            label="Cancel"
            variant="outline"
            disabled={createBusy}
            onPress={() => setCreateOpen(false)}
          />
          <ActionChip
            label={createBusy ? "Creating…" : "Create Space"}
            variant="primary"
            disabled={createBusy}
            onPress={submitCreateSpace}
          />
        </View>
      </SheetModal>
    </ScrollView>
  );
}
