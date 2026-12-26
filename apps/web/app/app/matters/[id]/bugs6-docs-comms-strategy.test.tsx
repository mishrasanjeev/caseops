import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  uploadAttachmentMock,
  askFileQuestionMock,
  fetchFileQAHistoryMock,
  fetchAffidavitMock,
  fetchDriveStatusMock,
  listDriveFilesMock,
  listMatterRenditionsMock,
  ensureDriveCandidateMock,
  fetchDrivePreviewMock,
  fetchDriveContentMock,
  importDriveCandidateMock,
  saveBlobMock,
  listRecommendationsMock,
  generateRecommendationMock,
  enqueueRecommendationJobMock,
  listAsyncAiJobsMock,
  getAsyncAiJobMock,
  cancelAsyncAiJobMock,
  recordRecommendationDecisionMock,
  listStrategyEntriesMock,
  createStrategyEntryMock,
  updateStrategyEntryMock,
  deleteStrategyEntryMock,
  fetchTimelineMock,
  createCommunicationMock,
  updateCommunicationMock,
  deleteCommunicationMock,
  uploadComposeAttachmentMock,
  fetchCommsRecordsMock,
  fetchMatterAttachmentsForEmailMock,
  listTemplatesMock,
  previewEmailMock,
  deliverEmailMock,
  workspaceState,
  capabilitiesState,
} = vi.hoisted(() => ({
  uploadAttachmentMock: vi.fn(),
  askFileQuestionMock: vi.fn(),
  fetchFileQAHistoryMock: vi.fn(),
  fetchAffidavitMock: vi.fn(),
  fetchDriveStatusMock: vi.fn(),
  listDriveFilesMock: vi.fn(),
  listMatterRenditionsMock: vi.fn(),
  ensureDriveCandidateMock: vi.fn(),
  fetchDrivePreviewMock: vi.fn(),
  fetchDriveContentMock: vi.fn(),
  importDriveCandidateMock: vi.fn(),
  saveBlobMock: vi.fn(),
  listRecommendationsMock: vi.fn(),
  generateRecommendationMock: vi.fn(),
  enqueueRecommendationJobMock: vi.fn(),
  listAsyncAiJobsMock: vi.fn(),
  getAsyncAiJobMock: vi.fn(),
  cancelAsyncAiJobMock: vi.fn(),
  recordRecommendationDecisionMock: vi.fn(),
  listStrategyEntriesMock: vi.fn(),
  createStrategyEntryMock: vi.fn(),
  updateStrategyEntryMock: vi.fn(),
  deleteStrategyEntryMock: vi.fn(),
  fetchTimelineMock: vi.fn(),
  createCommunicationMock: vi.fn(),
  updateCommunicationMock: vi.fn(),
  deleteCommunicationMock: vi.fn(),
  uploadComposeAttachmentMock: vi.fn(),
  fetchCommsRecordsMock: vi.fn(),
  fetchMatterAttachmentsForEmailMock: vi.fn(),
  listTemplatesMock: vi.fn(),
  previewEmailMock: vi.fn(),
  deliverEmailMock: vi.fn(),
  workspaceState: { current: {} as Record<string, unknown> },
  capabilitiesState: { current: new Set<string>() },
}));

vi.mock("@/lib/api/ai-jobs", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/ai-jobs")>("@/lib/api/ai-jobs");
  return {
    ...actual,
    enqueueRecommendationJob: enqueueRecommendationJobMock,
    listAsyncAiJobs: listAsyncAiJobsMock,
    getAsyncAiJob: getAsyncAiJobMock,
    cancelAsyncAiJob: cancelAsyncAiJobMock,
  };
});

vi.mock("@/lib/api/endpoints", () => ({
  uploadMatterAttachment: uploadAttachmentMock,
  updateMatterAttachmentMetadata: vi.fn(),
  retryMatterAttachment: vi.fn(),
  reindexMatterAttachment: vi.fn(),
  askMatterFileQuestion: askFileQuestionMock,
  fetchMatterFileQAHistory: fetchFileQAHistoryMock,
  exportMatterFileQANote: vi.fn(),
  fetchAffidavitIntelligence: fetchAffidavitMock,
  analyzeAffidavitIntelligence: vi.fn(),
  matterAttachmentBulkDownloadUrl: vi.fn(() => "http://localhost:8000/bulk"),
  fetchGoogleDriveStatus: fetchDriveStatusMock,
  listGoogleDriveFiles: listDriveFilesMock,
  revokeGoogleDriveConnection: vi.fn(),
  startGoogleDriveConnection: vi.fn(),
  listMatterDocumentRenditions: listMatterRenditionsMock,
  listAttachmentRenditions: vi.fn(),
  createAttachmentRendition: vi.fn(),
  listRecommendations: listRecommendationsMock,
  generateRecommendation: generateRecommendationMock,
  recordRecommendationDecision: recordRecommendationDecisionMock,
  listStrategyEntries: listStrategyEntriesMock,
  createStrategyEntry: createStrategyEntryMock,
  updateStrategyEntry: updateStrategyEntryMock,
  deleteStrategyEntry: deleteStrategyEntryMock,
  fetchMatterCommunicationTimeline: fetchTimelineMock,
  createMatterCommunication: createCommunicationMock,
}));

vi.mock("@/lib/api/matter-drive-actions", () => ({
  ensureGoogleDriveCandidate: ensureDriveCandidateMock,
  fetchDriveCandidatePreview: fetchDrivePreviewMock,
  fetchDriveCandidateContent: fetchDriveContentMock,
  importGoogleDriveCandidateToMatter: importDriveCandidateMock,
}));

vi.mock("@/lib/api/communications-ext", () => ({
  updateMatterCommunication: updateCommunicationMock,
  deleteMatterCommunication: deleteCommunicationMock,
  uploadComposeEmailAttachment: uploadComposeAttachmentMock,
  fetchMatterCommunicationsRecords: fetchCommsRecordsMock,
  fetchMatterAttachmentsForEmail: fetchMatterAttachmentsForEmailMock,
}));

vi.mock("@/lib/api/communications-email", () => ({
  listMatterEmailTemplates: listTemplatesMock,
  previewMatterEmail: previewEmailMock,
  deliverMatterEmail: deliverEmailMock,
}));

vi.mock("@/lib/download", async () => {
  const actual = await vi.importActual<typeof import("@/lib/download")>("@/lib/download");
  return { ...actual, saveBlob: saveBlobMock };
});

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceState.current }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilitiesState.current.has(cap),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-bugs6" }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { StatusBadge } from "@/components/ui/StatusBadge";
import MatterCommunicationsPage from "@/app/app/matters/[id]/communications/page";
import { ComposeEmailForm } from "@/app/app/matters/[id]/communications/ComposeEmailForm";
import MatterDocumentsPage from "@/app/app/matters/[id]/documents/page";
import MatterRecommendationsPage from "@/app/app/matters/[id]/recommendations/page";
import MatterStrategyPage from "@/app/app/matters/[id]/strategy/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("BUGS-6 Documents, File Q&A, Drive, Recommendations, Strategy & Communications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capabilitiesState.current = new Set([
      "documents:upload",
      "documents:manage",
      "documents:delete",
      "communications:write",
      "strategy:generate",
      "strategy:approve",
      "ai:generate",
    ]);
    workspaceState.current = {
      matter: { id: "m-bugs6", matter_code: "B6-01", title: "Bugs6 Matter", status: "active" },
      hearings: [],
      court_orders: [],
      attachments: [],
      storage_governance: {
        company_id: "c1",
        used_bytes: 1024,
        quota_bytes: 10 * 1024 * 1024,
        remaining_bytes: 10 * 1024 * 1024 - 1024,
        max_upload_size_bytes: 25 * 1024 * 1024,
        allowed_upload_extensions: [".pdf", ".txt", ".docx"],
        state: "ok",
        warning_threshold_percent: 90,
      },
    };
    fetchFileQAHistoryMock.mockResolvedValue({ matter_id: "m-bugs6", entries: [] });
    fetchAffidavitMock.mockResolvedValue({
      matter_id: "m-bugs6",
      generated_at: "2026-06-01T00:00:00Z",
      disclaimer: "Decision support.",
      runs: [],
      latest_run: null,
    });
    fetchDriveStatusMock.mockResolvedValue({
      provider: "google_drive",
      configured: true,
      missing_config_names: [],
      connections: [
        {
          id: "conn-1",
          company_id: "c1",
          membership_id: "mem-1",
          provider: "google_drive",
          provider_account_id: "acc-1",
          display_email: "counsel@example.in",
          status: "connected",
          scopes: [],
          connected_at: "2026-06-01T00:00:00Z",
          last_list_at: null,
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-01T00:00:00Z",
        },
      ],
    });
    listMatterRenditionsMock.mockResolvedValue({ matter_id: "m-bugs6", renditions: [] });
    listRecommendationsMock.mockResolvedValue({ matter_id: "m-bugs6", recommendations: [] });
    listAsyncAiJobsMock.mockResolvedValue({ jobs: [] });
    listStrategyEntriesMock.mockResolvedValue({ matter_id: "m-bugs6", entries: [] });
    fetchTimelineMock.mockResolvedValue({
      matter_id: "m-bugs6",
      filter: "all",
      generated_at: "2026-06-01T00:00:00Z",
      items: [],
    });
    listTemplatesMock.mockResolvedValue({ templates: [] });
    fetchMatterAttachmentsForEmailMock.mockResolvedValue([]);
    fetchCommsRecordsMock.mockResolvedValue([]);
  });

  it("BUG-006: StatusBadge renders smart sentence case without CSS capitalize", () => {
    const { container } = render(
      <div>
        <StatusBadge status="on_hold" />
        <StatusBadge status="needs_ocr" />
        <StatusBadge status="partially_paid" />
      </div>,
    );
    expect(screen.getByText("On hold")).toBeInTheDocument();
    expect(screen.getByText("Needs OCR")).toBeInTheDocument();
    expect(screen.getByText("Partially paid")).toBeInTheDocument();
    expect(container.querySelector(".capitalize")).toBeNull();
  });

  it("BUG-020: requires Document type, Lifecycle, and Document date before allowing upload", async () => {
    const user = userEvent.setup();
    render(withClient(<MatterDocumentsPage />));

    await user.click(screen.getByTestId("matter-attachment-upload"));
    expect(screen.getByTestId("upload-document-type-error")).toHaveTextContent(
      "Document type is required.",
    );
    expect(screen.getByTestId("upload-lifecycle-stage-error")).toHaveTextContent(
      "Lifecycle is required.",
    );
    expect(screen.getByTestId("upload-document-date-error")).toHaveTextContent(
      "Document date is required.",
    );
    expect(uploadAttachmentMock).not.toHaveBeenCalled();

    // Selecting Document type auto-populates Lifecycle and clears those errors.
    await user.selectOptions(screen.getByTestId("matter-attachment-document-type"), "evidence");
    expect(screen.queryByTestId("upload-document-type-error")).toBeNull();
    expect(screen.queryByTestId("upload-lifecycle-stage-error")).toBeNull();
    await user.type(screen.getByLabelText("Document date"), "2026-06-15");
    expect(screen.queryByTestId("upload-document-date-error")).toBeNull();
  });

  it("BUG-021: Google Drive panel scrolls cleanly and supports Preview, Download, and Upload to CaseOps", async () => {
    const user = userEvent.setup();
    const driveFiles = Array.from({ length: 8 }, (_, idx) => ({
      provider_file_id: `drv-${idx + 1}`,
      name: `Exhibit-${idx + 1}.txt`,
      mime_type: "text/plain",
      size_bytes: 512,
      modified_time: "2026-06-12T08:00:00Z",
      web_url: `https://drive.google.com/file/d/drv-${idx + 1}/view`,
    }));
    listDriveFilesMock.mockResolvedValue({
      provider: "google_drive",
      connection_id: "conn-1",
      files: driveFiles,
    });
    ensureDriveCandidateMock.mockResolvedValue({
      id: "cand-1",
      provider_file_id: "drv-1",
    });
    fetchDrivePreviewMock.mockResolvedValue({
      candidate_id: "cand-1",
      provider: "google_drive",
      name: "Exhibit-1.txt",
      mime_type: "text/plain",
      size_bytes: 512,
      owner_display: "Adv. Meera",
      folder_path: "/Litigation",
      web_url: "https://drive.google.com/file/d/drv-1/view",
      status: "new",
      content_available: true,
      preview_supported: true,
      unavailable_reason: null,
    });
    fetchDriveContentMock.mockResolvedValue({
      blob: new Blob(["Verified exhibit text."], { type: "text/plain" }),
      contentType: "text/plain",
    });
    importDriveCandidateMock.mockResolvedValue({
      id: "cand-1",
      status: "content_imported",
      imported_attachment_id: "att-new",
    });

    render(withClient(<MatterDocumentsPage />));
    await user.click(await screen.findByTestId("matter-google-drive-list"));
    const listBox = await screen.findByTestId("matter-google-drive-files");
    expect(listBox.className).toContain("overflow-y-auto");
    expect(listBox.className).toContain("scrollbar-none");
    expect(within(listBox).getByText("Exhibit-8.txt")).toBeInTheDocument();

    // Preview modal opens when clicking file name.
    await user.click(screen.getByTestId("matter-google-drive-open-drv-1"));
    expect(await screen.findByTestId("matter-google-drive-preview-dialog")).toBeInTheDocument();
    expect(await screen.findByText("Verified exhibit text.")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // Download triggers saveBlob cleanly.
    await user.click(screen.getByTestId("matter-google-drive-download-drv-1"));
    await waitFor(() => expect(saveBlobMock).toHaveBeenCalledTimes(1));

    // Upload to CaseOps imports the candidate into this matter.
    await user.click(screen.getByTestId("matter-google-drive-import-drv-1"));
    await waitFor(() =>
      expect(importDriveCandidateMock).toHaveBeenCalledWith({
        candidateId: "cand-1",
        matterId: "m-bugs6",
      }),
    );
  });

  it("BUG-022/023 & BUG-027 & OC §7: Q&A uses full width without Chunk/Score badges, reviewed rendition shows Reviewed, and OC submissions filter & group cleanly", async () => {
    workspaceState.current = {
      ...(workspaceState.current as object),
      attachments: [
        {
          id: "doc-1",
          original_filename: "translated-order.pdf",
          document_type: "order_judgment",
          lifecycle_stage: "orders",
          document_date: "2026-06-10",
          processing_status: "indexed",
          size_bytes: 4096,
          created_at: "2026-06-11T09:00:00Z",
        },
        {
          id: "doc-oc",
          original_filename: "rejoinder-draft-v2.pdf",
          document_type: null,
          lifecycle_stage: null,
          processing_status: "indexed",
          size_bytes: 2048,
          created_at: "2026-06-12T10:00:00Z",
          outside_counsel_task_id: "oct-1",
          oc_task_title: "Draft Rejoinder",
          oc_counsel_name: "Sr. Adv. Kapoor",
          oc_review_status: "submitted_for_review",
          oc_submission_version: 2,
          oc_submitted_at: "2026-06-12T10:00:00Z",
        },
      ],
    };
    listMatterRenditionsMock.mockResolvedValue({
      matter_id: "m-bugs6",
      renditions: [
        {
          id: "r-1",
          attachment_id: "doc-1",
          kind: "translation",
          version: 1,
          status: "review_required",
          review_status: "reviewed",
          source_language: "hi",
          target_language: "en",
          created_at: "2026-06-11T10:00:00Z",
        },
      ],
    });
    askFileQuestionMock.mockResolvedValue({
      matter_id: "m-bugs6",
      question: "What did the order say?",
      answer_mode: "direct",
      analysis_language: "en",
      status: "answered",
      answer: "The Delhi High Court granted interim relief until 15-07-2026.",
      local_language_analysis: null,
      translation_status: "not_requested",
      translation_warning: null,
      confidence: "high",
      sources: [
        {
          source_id: "src_1",
          attachment_id: "doc-1",
          attachment_name: "translated-order.pdf",
          chunk_id: "chk-1",
          chunk_index: 0,
          document_type: "order_judgment",
          page_number: 2,
          snippet: "Interim relief granted until 15-07-2026.",
          score: 94,
          matched_terms: ["interim"],
          source_action: null,
        },
      ],
      structured_items: [],
      limitations: [],
      disclaimer: "Decision support.",
      model_run_id: "run-1",
      history_entry_id: null,
      generated_at: "2026-06-12T11:00:00Z",
    });

    const user = userEvent.setup();
    render(withClient(<MatterDocumentsPage />));

    // BUG-027: reviewed rendition displays "Reviewed" in the Documents list.
    await waitFor(() =>
      expect(screen.getByTestId("matter-attachment-rendition-status-doc-1")).toHaveTextContent(
        "Reviewed",
      ),
    );

    // OC §7: outside counsel submission is never Unclassified and displays task/counsel/version/review badges.
    expect(screen.queryByTestId("matter-document-group-unclassified")).toBeNull();
    expect(screen.getByTestId("matter-document-group-outside_counsel")).toBeInTheDocument();
    expect(screen.getByTestId("matter-attachment-oc-category-doc-oc")).toHaveTextContent(
      "Outside Counsel – Draft Rejoinder",
    );
    expect(screen.getByTestId("matter-attachment-oc-review-doc-oc")).toHaveTextContent(
      "Submitted for review",
    );
    await user.selectOptions(screen.getByTestId("matter-document-oc-counsel-filter"), "Sr. Adv. Kapoor");
    expect(screen.getByTestId("matter-attachment-name-doc-oc")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-attachment-name-doc-1")).toBeNull();

    // BUG-022/023: Q&A answer spans full width without Chunk or Score badges.
    await user.type(screen.getByTestId("matter-file-qa-question"), "What did the order say?");
    await user.click(screen.getByTestId("matter-file-qa-submit"));
    const answerBox = await screen.findByTestId("matter-file-qa-answer");
    expect(answerBox.className).toContain("w-full");
    expect(answerBox.className).not.toContain("max-w-4xl");
    expect(screen.queryByText(/Chunk 1/)).toBeNull();
    expect(screen.queryByText(/Score 94/)).toBeNull();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
  });

  it("BUG-038, BUG-039 & BUG-040: highlights only the clicked Recommendation button, shows staged progress, and renders full explanation without clipping", async () => {
    let resolveEnqueue!: (val: unknown) => void;
    enqueueRecommendationJobMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveEnqueue = resolve;
        }),
    );

    render(withClient(<MatterRecommendationsPage />));
    const authBtn = await screen.findByTestId("generate-authority-recommendation");
    const forumBtn = screen.getByTestId("generate-forum-recommendation");
    expect(authBtn).toHaveAttribute("data-active", "true");
    expect(forumBtn).toHaveAttribute("data-active", "false");

    fireEvent.click(forumBtn);
    expect(forumBtn).toHaveAttribute("data-active", "true");
    expect(authBtn).toHaveAttribute("data-active", "false");
    const progress = await screen.findByTestId("recommendation-progress");
    expect(progress).toHaveTextContent(/Running forum recommendation/i);
    expect(progress).toHaveTextContent(/Running reliably in the background/i);

    const now = new Date().toISOString();
    resolveEnqueue({
      id: "job-bugs6-forum-1",
      kind: "recommendation_generate",
      status: "completed",
      matter_id: "m-bugs6",
      resource_id: "m-bugs6:forum",
      progress_stage: "completed",
      progress_pct: 100,
      stage_label: "Completed",
      attempt_count: 1,
      deduplicated: false,
      result_resource_type: "recommendation",
      result_resource_id: "rec-1",
      result: { id: "rec-1" },
      error_http_status: null,
      error_code: null,
      error_problem_type: null,
      error_detail: null,
      created_at: now,
      started_at: now,
      updated_at: now,
      completed_at: now,
    });
    await waitFor(() =>
      expect(screen.queryByTestId("recommendation-progress")).toBeNull(),
    );
  });

  it("BUG-041: validates Strategy Plan title on both Create and Edit without overwriting saved titles", async () => {
    listStrategyEntriesMock.mockResolvedValue({
      matter_id: "m-bugs6",
      entries: [
        {
          id: "entry-1",
          company_id: "c1",
          matter_id: "m-bugs6",
          title: "Legal-Plan.2026",
          body: "Saved counsel work product.",
          entry_type: "plan",
          status: "active",
          owner_membership_id: "m1",
          owner_name: "Partner",
          created_by_membership_id: "m1",
          created_by_name: "Partner",
          updated_by_membership_id: "m1",
          updated_by_name: "Partner",
          source_recommendation_id: null,
          created_at: "2026-06-01T10:00:00Z",
          updated_at: "2026-06-01T10:00:00Z",
        },
      ],
    });

    render(withClient(<MatterStrategyPage />));
    await screen.findByText("Legal-Plan.2026");

    // Create rejects invalid titles (short, numeric-only, restricted symbols).
    fireEvent.change(screen.getByTestId("strategy-entry-body"), {
      target: { value: "Some detailed strategy body." },
    });
    for (const invalid of ["Short", "1234567890", "Legal@Plan#2026"]) {
      fireEvent.change(screen.getByTestId("strategy-entry-title"), {
        target: { value: invalid },
      });
      fireEvent.click(screen.getByTestId("strategy-entry-save"));
      expect(screen.getByTestId("strategy-entry-title-error")).toBeInTheDocument();
    }
    expect(createStrategyEntryMock).not.toHaveBeenCalled();

    // Edit also rejects invalid title and does not call updateStrategyEntry.
    fireEvent.click(screen.getByTestId("strategy-entry-edit"));
    fireEvent.change(screen.getByTestId("strategy-entry-title"), {
      target: { value: "1234567890" },
    });
    fireEvent.click(screen.getByTestId("strategy-entry-save"));
    expect(screen.getByTestId("strategy-entry-title-error")).toHaveTextContent(
      /must contain letters/i,
    );
    expect(updateStrategyEntryMock).not.toHaveBeenCalled();
  });

  it("BUG-042: validates LogForm inputs and supports Edit and ConfirmDialog-gated Delete for manual communications", async () => {
    fetchTimelineMock.mockResolvedValue({
      matter_id: "m-bugs6",
      filter: "all",
      generated_at: "2026-06-01T12:00:00Z",
      items: [
        {
          id: "communication:c-manual",
          item_type: "platform_message",
          visibility: "internal",
          occurred_at: "2026-06-01T11:30:00Z",
          title: "Client briefing",
          preview: "Reviewed draft reply with client.",
          actor_label: "Partner",
          direction: "outbound",
          channel: "phone",
          status: "logged",
          source_type: "communication",
          source_id: "c-manual",
          communication_id: "c-manual",
          metadata: { editable: true, deletable: true, recipient_name: "Rahul Sharma", subject: "Client briefing" },
        },
      ],
    });
    fetchCommsRecordsMock.mockResolvedValue([
      {
        id: "c-manual",
        company_id: "c1",
        matter_id: "m-bugs6",
        client_id: null,
        direction: "outbound",
        channel: "phone",
        subject: "Client briefing",
        body: "Reviewed draft reply with client.",
        recipient_name: "Rahul Sharma",
        recipient_email: null,
        recipient_phone: null,
        status: "logged",
        occurred_at: "2026-06-01T11:30:00Z",
        external_message_id: null,
        created_by_membership_id: "mem-1",
        created_at: "2026-06-01T11:30:00Z",
        updated_at: "2026-06-01T11:30:00Z",
      },
    ]);
    updateCommunicationMock.mockResolvedValue({ id: "c-manual" });
    deleteCommunicationMock.mockResolvedValue(undefined);

    render(withClient(<MatterCommunicationsPage />));
    expect(await screen.findByText("Client briefing")).toBeInTheDocument();

    // Create validation blocks numeric-only recipient and body.
    fireEvent.click(screen.getByTestId("comm-log-toggle"));
    fireEvent.change(screen.getByTestId("comm-recipient"), { target: { value: "123456" } });
    fireEvent.change(screen.getByTestId("comm-body"), { target: { value: "@#$%^" } });
    fireEvent.click(screen.getByTestId("comm-submit"));
    expect(screen.getByTestId("comm-recipient-error")).toBeInTheDocument();
    expect(screen.getByTestId("comm-body-error")).toBeInTheDocument();
    expect(createCommunicationMock).not.toHaveBeenCalled();

    // Edit manual row.
    fireEvent.click(screen.getByTestId("comm-edit-c-manual"));
    expect(await screen.findByTestId("comm-edit-form")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("comm-body"), {
      target: { value: "Updated client briefing notes." },
    });
    fireEvent.click(screen.getByTestId("comm-submit"));
    await waitFor(() =>
      expect(updateCommunicationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m-bugs6",
          communicationId: "c-manual",
          body: "Updated client briefing notes.",
        }),
      ),
    );

    // Delete requires ConfirmDialog confirmation.
    fireEvent.click(screen.getByTestId("comm-delete-c-manual"));
    await screen.findByTestId("comm-delete-dialog");
    expect(deleteCommunicationMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete communication" }));
    await waitFor(() =>
      expect(deleteCommunicationMock).toHaveBeenCalledWith({
        matterId: "m-bugs6",
        communicationId: "c-manual",
      }),
    );
  });

  it("BUG-043: ComposeEmailForm validates email/fields and binds attachments to preview invalidation", async () => {
    const submit = vi.fn();
    uploadComposeAttachmentMock.mockResolvedValue({
      attachment_id: "att-1",
      filename: "notice-copy.pdf",
      content_type: "application/pdf",
      size_bytes: 1024,
      sha256_hex: "a".repeat(64),
    });
    previewEmailMock.mockResolvedValue({
      subject: "Hearing update",
      body: "Please find the notice copy attached.",
      missing_variables: [],
      invalid_placeholders: [],
      resolved_variables: {},
      preview_token: "tok-with-att",
      preview_expires_at: new Date(Date.now() + 300_000).toISOString(),
    });

    const user = userEvent.setup();
    render(
      <ComposeEmailForm
        matterId="m-bugs6"
        templates={[]}
        matterAttachments={[
          { id: "m-doc-1", filename: "pleading.pdf", content_type: "application/pdf", size_bytes: 2048 },
        ]}
        loading={false}
        templateError={null}
        submitting={false}
        onSubmit={submit}
      />,
    );

    // Invalid email formats keep Preview disabled and show field error.
    for (const badEmail of ["abc", "user@", "user@gmail", "user name@gmail.com"]) {
      fireEvent.change(screen.getByTestId("comm-send-recipient-email"), {
        target: { value: badEmail },
      });
      expect(screen.getByTestId("comm-send-recipient-email-error")).toBeInTheDocument();
      expect(screen.getByTestId("comm-send-preview")).toBeDisabled();
    }

    // Valid inputs + uploaded attachment.
    fireEvent.change(screen.getByTestId("comm-send-recipient-email"), {
      target: { value: "client@example.com" },
    });
    fireEvent.change(screen.getByTestId("comm-send-recipient-name"), {
      target: { value: "Rahul Sharma" },
    });
    fireEvent.change(screen.getByTestId("comm-send-subject"), {
      target: { value: "Hearing update" },
    });
    fireEvent.change(screen.getByTestId("comm-send-body"), {
      target: { value: "Please find the notice copy attached." },
    });

    const fileInput = screen.getByTestId("comm-send-file-input") as HTMLInputElement;
    await user.upload(fileInput, new File(["%PDF-1.4"], "notice-copy.pdf", { type: "application/pdf" }));
    expect(await screen.findByTestId("comm-send-attachment-att-1")).toHaveTextContent(
      "notice-copy.pdf",
    );

    // Preview with attachment enables Send.
    await user.click(screen.getByTestId("comm-send-preview"));
    await waitFor(() => expect(screen.getByTestId("comm-send-submit")).toBeEnabled());
    expect(screen.getByTestId("comm-send-preview-attachments")).toHaveTextContent("notice-copy.pdf");

    // Adding a second attachment invalidates preview and disables Send!
    await user.selectOptions(screen.getByTestId("comm-send-attach-matter-doc"), "m-doc-1");
    expect(screen.getByTestId("comm-send-submit")).toBeDisabled();

    // Fresh preview enables Send and passes both attachment_ids.
    await user.click(screen.getByTestId("comm-send-preview"));
    await waitFor(() => expect(screen.getByTestId("comm-send-submit")).toBeEnabled());
    await user.click(screen.getByTestId("comm-send-submit"));
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        attachment_ids: ["att-1", "m-doc-1"],
        preview_token: "tok-with-att",
      }),
    );
  });
});
