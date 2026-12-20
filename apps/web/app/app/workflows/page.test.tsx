import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  listMatters: vi.fn(),
  createDraft: vi.fn(),
  saveDraftEdits: vi.fn(),
  draftDocxUrl: vi.fn(
    (matterId: string, draftId: string) =>
      `http://localhost:8000/api/matters/${matterId}/drafts/${draftId}/export.docx`,
  ),
  apiDownloadRequest: vi.fn(),
  saveBlob: vi.fn(),
  useCapability: vi.fn(),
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

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: mocks.listMatters,
  createDraft: mocks.createDraft,
  saveDraftEdits: mocks.saveDraftEdits,
  draftDocxUrl: mocks.draftDocxUrl,
}));

vi.mock("@/lib/api/client", () => ({
  apiDownloadRequest: mocks.apiDownloadRequest,
}));

vi.mock("@/lib/download", () => ({
  saveBlob: mocks.saveBlob,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: mocks.useCapability,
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

const sampleMatter = {
  id: "mat-101",
  company_id: "c-1",
  matter_code: "MAT-WRIT-101",
  title: "Apex Infra v. Union of India",
  client_name: "Apex Infra Ltd",
  status: "active",
  is_active: true,
  updated_at: "2026-12-17T10:00:00Z",
  created_at: "2026-12-17T10:00:00Z",
};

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
    window.history.replaceState(null, "", "/app/workflows");
    vi.clearAllMocks();
    mocks.useCapability.mockReturnValue(true);
    mocks.listMatters.mockResolvedValue({
      matters: [sampleMatter],
      next_cursor: null,
    });
    mocks.fetchCatalog.mockResolvedValue(sampleCatalog);
    mocks.fetchTemplates.mockResolvedValue({ templates: [] });
    mocks.fetchRuns.mockResolvedValue({ runs: [awaitingRun] });
    mocks.startRun.mockResolvedValue(awaitingRun);
    mocks.decideRun.mockResolvedValue({
      ...awaitingRun,
      status: "completed",
      current_step_id: null,
      final_output_markdown: "## Preliminary Maintainability Note\n- Objection on alternate remedy",
    });
    mocks.createDraft.mockResolvedValue({
      id: "draft-99",
      matter_id: "mat-101",
      title: "Writ Petition Admission Responder",
    });
    mocks.saveDraftEdits.mockResolvedValue({
      id: "draft-99",
      matter_id: "mat-101",
    });
    mocks.apiDownloadRequest.mockResolvedValue({
      blob: new Blob(["DOCX"], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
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

  it("supports No-Code DAG Builder acyclic step pruning/reordering and Audio Transcript file upload + search", async () => {
    const user = userEvent.setup();
    render(withClient(<AgenticWorkflowsAndAudioPage />));

    await user.click(await screen.findByTestId("tab-builder"));
    await user.type(screen.getByLabelText("Template name"), "HC Appeal Pack");
    await user.type(
      screen.getByLabelText("Workflow description"),
      "Custom firm commercial appeal pipeline",
    );

    // Delete step 1 ("verify_law") and verify downstream step ("partner_review") cleanly prunes "verify_law"
    await user.click(screen.getByTestId("remove-step-1"));
    await user.click(screen.getByTestId("save-custom-template-btn"));

    await waitFor(() => {
      expect(mocks.createTemplate).toHaveBeenCalledTimes(1);
    });
    const savedPayload = mocks.createTemplate.mock.calls[0][0];
    expect(savedPayload.steps.map((s: { step_id: string }) => s.step_id)).toEqual([
      "ingest_doc",
      "partner_review",
      "draft_memo",
    ]);
    expect(savedPayload.steps[1].depends_on).toEqual([]);

    // Switch to Audio tab, clear title, upload .vtt file, select Matter, and ingest
    await user.click(screen.getByTestId("tab-audio"));
    expect(await screen.findByText("PW-1 Cross Examination")).toBeInTheDocument();
    expect(
      screen.getByText(/At \[01:25\], Witness PW-1 reverses pleading polarity/),
    ).toBeInTheDocument();

    const titleInput = screen.getByLabelText("Recording / proceeding title");
    await user.clear(titleInput);

    const vttFile = new File(
      ["WEBVTT\n\n00:00:05.000 --> 00:00:12.000\n<v Counsel>Objection noted."],
      "Arbitration_Sitting_Day2.vtt",
      { type: "text/vtt" },
    );
    fireEvent.change(screen.getByTestId("audio-file-input"), {
      target: { files: [vttFile] },
    });

    await waitFor(() => {
      expect(titleInput).toHaveValue("Arbitration_Sitting_Day2");
    });

    const audioMatterSelect = screen.getByLabelText("Linked Matter (optional)");
    await waitFor(() => {
      expect((audioMatterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(audioMatterSelect, { target: { value: "mat-101" } });

    await user.click(screen.getByTestId("ingest-audio-btn"));
    await waitFor(() => {
      expect(mocks.ingestTranscript).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Arbitration_Sitting_Day2",
          media_filename: "Arbitration_Sitting_Day2.vtt",
          matter_id: "mat-101",
        }),
      );
    });

    await user.type(screen.getByLabelText("Search hearing transcripts"), "demand notice");
    await user.click(screen.getByTestId("search-audio-btn"));

    await waitFor(() => {
      expect(mocks.searchTranscripts).toHaveBeenCalledWith("demand notice");
    });
    expect(await screen.findByTestId("audio-search-hits")).toBeInTheDocument();
  });

  it("saves synthesized workflow deliverable to Matter drafts, links to Drafting Studio, exports DOCX, and renders LegalHandoffBar", async () => {
    mocks.fetchRuns.mockResolvedValue({
      runs: [
        {
          ...awaitingRun,
          status: "completed",
          matter_id: "mat-101",
          current_step_id: null,
          final_output_markdown: "## Preliminary Maintainability Note\n- Maintainable under Art. 226.",
        },
      ],
    });

    const user = userEvent.setup();
    render(withClient(<AgenticWorkflowsAndAudioPage />));

    expect(await screen.findByTestId("formatted-workflow-deliverable")).toHaveTextContent(
      "Preliminary Maintainability Note",
    );
    expect(screen.getByTestId("legal-handoff-bar")).toBeInTheDocument();
    expect(screen.getByTestId("legal-handoff-bar-ask-workspace")).toHaveAttribute(
      "href",
      expect.stringContaining("matterId=mat-101"),
    );

    await user.click(screen.getByTestId("save-workflow-to-draft-btn"));
    await waitFor(() => {
      expect(mocks.createDraft).toHaveBeenCalledWith({
        matterId: "mat-101",
        title: "Writ Petition Admission Responder",
        draftType: "memo",
      });
      expect(mocks.saveDraftEdits).toHaveBeenCalledWith({
        matterId: "mat-101",
        draftId: "draft-99",
        body: "## Preliminary Maintainability Note\n- Maintainable under Art. 226.",
      });
    });

    const studioLink = await screen.findByRole("link", {
      name: /Open in Drafting Studio/i,
    });
    expect(studioLink).toHaveAttribute("href", "/app/matters/mat-101/drafts/draft-99");

    // Clicking Export DOCX reuses the saved draft without calling createDraft a second time
    await user.click(screen.getByTestId("export-workflow-docx-btn"));
    await waitFor(() => {
      expect(mocks.apiDownloadRequest).toHaveBeenCalledWith(
        "http://localhost:8000/api/matters/mat-101/drafts/draft-99/export.docx",
      );
      expect(mocks.saveBlob).toHaveBeenCalledTimes(1);
    });
    expect(mocks.createDraft).toHaveBeenCalledTimes(1);
  });

  it("syncs ?tab=&run= URL query params when selecting tabs and runs", async () => {
    const secondRun = {
      ...awaitingRun,
      id: "run-2",
      workflow_name: "M&A SPA Indemnity Sweep",
      status: "completed",
      current_step_id: null,
      final_output_markdown: "## M&A Sweep Summary",
    };
    mocks.fetchRuns.mockResolvedValue({ runs: [awaitingRun, secondRun] });
    window.history.replaceState(null, "", "/app/workflows?tab=agents&run=run-2");

    const user = userEvent.setup();
    render(withClient(<AgenticWorkflowsAndAudioPage />));

    expect(await screen.findByTestId("formatted-workflow-deliverable")).toHaveTextContent(
      "M&A Sweep Summary",
    );

    await user.click(screen.getByTestId("tab-builder"));
    expect(window.location.search).toContain("tab=builder");
  });
});
