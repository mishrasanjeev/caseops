import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchCatalog: vi.fn(),
  fetchTemplates: vi.fn(),
  createTemplate: vi.fn(),
  fetchRuns: vi.fn(),
  startRun: vi.fn(),
  decideRun: vi.fn(),
  fetchTranscripts: vi.fn(),
  ingestTranscript: vi.fn(),
  searchTranscripts: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/workflows-office-dms", () => ({
  fetchAgentWorkflowCatalog: mocks.fetchCatalog,
  fetchAgentWorkflowTemplates: mocks.fetchTemplates,
  createAgentWorkflowTemplate: mocks.createTemplate,
  fetchAgentWorkflowRuns: mocks.fetchRuns,
  startAgentWorkflowRun: mocks.startRun,
  decideAgentWorkflowRun: mocks.decideRun,
  fetchAudioTranscripts: mocks.fetchTranscripts,
  ingestAudioTranscript: mocks.ingestTranscript,
  searchAudioTranscripts: mocks.searchTranscripts,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

import AgenticWorkflowsAndAudioPage from "./page";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const sampleCatalog = {
  total_builtin_agents: 25,
  categories: ["litigation", "corporate_ma", "contracting", "ip_prosecution", "regulatory_gc"],
  supported_node_types: [
    "document_ingest",
    "classify",
    "vault_extract",
    "hybrid_research",
    "shepards_verify",
    "playbook_redline",
    "draft_section",
    "conditional_branch",
    "human_approval_checkpoint",
  ],
  durable_backend_mode: "db_checkpointed_local",
  temporal_workflow_type: "CaseOpsLegalAgentDagWorkflow",
  agents: [
    {
      key: "writ-petition-admission-responder",
      name: "Writ Petition Admission Responder",
      category: "litigation" as const,
      category_label: "Litigation",
      description: "Art. 226 maintainability & preliminary counter-affidavit DAG.",
      has_hitl_checkpoint: true,
      steps: [
        { step_id: "ingest", node_type: "document_ingest" as const, title: "Ingest Writ", depends_on: [] },
        { step_id: "partner_gate", node_type: "human_approval_checkpoint" as const, title: "Partner Gate", depends_on: ["ingest"] },
      ],
    },
  ],
};

const awaitingRun = {
  id: "run-1",
  company_id: "c-1",
  template_id: null,
  matter_id: null,
  triggered_by_membership_id: "m-1",
  approved_by_membership_id: null,
  workflow_name: "Writ Petition Admission Responder",
  builtin_template_key: "writ-petition-admission-responder",
  temporal_workflow_id: "caseops-wf-c-1-writ-run-1",
  durable_dispatch_mode: "db_checkpointed_local",
  status: "awaiting_approval",
  current_step_id: "partner_gate",
  inputs_json: { document_text: "Sample writ" },
  step_results: [
    {
      step_id: "ingest",
      node_type: "document_ingest",
      title: "Ingest Writ",
      status: "completed" as const,
      summary: "Ingested 18 words on 17-12-2026.",
      artifacts: {},
      executed_at: "2026-12-17T10:00:00Z",
    },
    {
      step_id: "partner_gate",
      node_type: "human_approval_checkpoint",
      title: "Partner Gate",
      status: "awaiting_approval" as const,
      summary: "Paused at Partner HITL checkpoint.",
      artifacts: {},
      executed_at: "2026-12-17T10:00:01Z",
    },
  ],
  final_output_markdown: null,
  approval_note: null,
  started_at: "2026-12-17T10:00:00Z",
  completed_at: null,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:00:01Z",
};

const sampleTranscript = {
  id: "tr-1",
  company_id: "c-1",
  matter_id: null,
  created_by_membership_id: "m-1",
  title: "PW-1 Cross Examination",
  recording_kind: "deposition",
  language_code: "hi-IN",
  duration_seconds: 120,
  media_filename: "pw1.vtt",
  media_sha256: "abc123",
  full_transcript_text: "[01:25] Witness PW-1: I never received the demand notice.",
  segments: [
    {
      segment_index: 0,
      speaker: "Witness PW-1",
      start_ms: 85000,
      end_ms: 98000,
      timestamp_label: "[01:25]",
      text: "I never received the demand notice.",
    },
  ],
  summary_markdown: "## Executive Summary\n- [01:25] Witness PW-1 statement recorded.",
  contradictions: [
    {
      contradiction_id: "contra_1",
      severity: "high" as const,
      timestamp_label: "[01:25]",
      speaker: "Witness PW-1",
      oral_statement: "I never received the demand notice.",
      pleading_excerpt: "Witness PW-1 received the demand notice on 10-03-2026.",
      conflict_type: "polarity_reversal",
      explanation: "At [01:25], Witness PW-1 reverses pleading polarity.",
    },
  ],
  created_at: "2026-12-17T10:15:00Z",
  updated_at: "2026-12-17T10:15:00Z",
};

describe("AgenticWorkflowsAndAudioPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchCatalog.mockResolvedValue(sampleCatalog);
    mocks.fetchTemplates.mockResolvedValue({ templates: [] });
    mocks.fetchRuns.mockResolvedValue({ runs: [awaitingRun] });
    mocks.startRun.mockResolvedValue(awaitingRun);
    mocks.decideRun.mockResolvedValue({
      ...awaitingRun,
      status: "completed",
      current_step_id: null,
      final_output_markdown: "## Preliminary Maintainability Note",
    });
    mocks.createTemplate.mockResolvedValue({
      id: "tpl-1",
      company_id: "c-1",
      created_by_membership_id: "m-1",
      slug: "hc-appeal-pack",
      name: "HC Appeal Pack",
      category: "litigation",
      description: "Custom firm DAG",
      steps: [],
      topological_order: ["ingest_doc", "verify_law"],
      is_system_seeded: false,
      is_active: true,
      created_at: "2026-12-17T10:00:00Z",
      updated_at: "2026-12-17T10:00:00Z",
    });
    mocks.fetchTranscripts.mockResolvedValue({ transcripts: [sampleTranscript] });
    mocks.ingestTranscript.mockResolvedValue(sampleTranscript);
    mocks.searchTranscripts.mockResolvedValue({
      query: "demand notice",
      total_hits: 1,
      hits: [
        {
          transcript_id: "tr-1",
          title: "PW-1 Cross Examination",
          matter_id: null,
          recording_kind: "deposition",
          language_code: "hi-IN",
          segment_index: 0,
          timestamp_label: "[01:25]",
          start_ms: 85000,
          speaker: "Witness PW-1",
          matched_text: "I never received the demand notice.",
        },
      ],
    });
  });

  it("renders workflow catalog, pauses at Partner HITL checkpoint, and submits approval", async () => {
    const user = userEvent.setup();
    render(withClient(<AgenticWorkflowsAndAudioPage />));

    expect(
      await screen.findAllByText("Writ Petition Admission Responder"),
    ).toHaveLength(2);
    expect(screen.getByTestId("hitl-approval-box")).toBeInTheDocument();

    await user.click(screen.getByTestId("hitl-approve-btn"));
    await waitFor(() => {
      expect(mocks.decideRun).toHaveBeenCalledWith("run-1", {
        approved: true,
        note: undefined,
      });
    });
  });

  it("supports No-Code DAG Builder template creation and Audio Transcript diarization + search", async () => {
    const user = userEvent.setup();
    render(withClient(<AgenticWorkflowsAndAudioPage />));

    await user.click(await screen.findByTestId("tab-builder"));
    await user.type(screen.getByLabelText("Template Name"), "HC Appeal Pack");
    await user.type(
      screen.getByLabelText("Workflow Description"),
      "Custom firm commercial appeal pipeline",
    );
    await user.click(screen.getByTestId("save-custom-template-btn"));

    await waitFor(() => {
      expect(mocks.createTemplate).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByTestId("tab-audio"));
    expect(await screen.findByText("PW-1 Cross Examination")).toBeInTheDocument();
    expect(
      screen.getByText(/At \[01:25\], Witness PW-1 reverses pleading polarity/),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Search hearing transcripts"), "demand notice");
    await user.click(screen.getByTestId("search-audio-btn"));

    await waitFor(() => {
      expect(mocks.searchTranscripts).toHaveBeenCalledWith("demand notice");
    });
    expect(await screen.findByTestId("audio-search-hits")).toBeInTheDocument();
  });
});
