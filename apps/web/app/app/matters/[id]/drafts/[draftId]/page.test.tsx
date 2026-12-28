import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { ApiError } from "@/lib/api/config";

const {
  approveDraftMock,
  draftFilingBundleUrlMock,
  draftPdfUrlMock,
  fetchDraftCourtProfileStateMock,
  fetchDraftMock,
  finalizeDraftMock,
  generateDraftVersionMock,
  listCourtFormatProfilesByCategoryMock,
  listCourtFormatProfilesMock,
  requestDraftChangesMock,
  saveDraftEditsMock,
  submitDraftMock,
  updateDraftCourtProfileMock,
  updateDraftTitleMock,
  useCapabilityMock,
  useMatterWorkspaceMock,
} = vi.hoisted(() => ({
  approveDraftMock: vi.fn(),
  draftFilingBundleUrlMock: vi.fn(),
  draftPdfUrlMock: vi.fn(),
  fetchDraftCourtProfileStateMock: vi.fn(),
  fetchDraftMock: vi.fn(),
  finalizeDraftMock: vi.fn(),
  generateDraftVersionMock: vi.fn(),
  listCourtFormatProfilesByCategoryMock: vi.fn(),
  listCourtFormatProfilesMock: vi.fn(),
  requestDraftChangesMock: vi.fn(),
  saveDraftEditsMock: vi.fn(),
  submitDraftMock: vi.fn(),
  updateDraftCourtProfileMock: vi.fn(),
  updateDraftTitleMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  useMatterWorkspaceMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  approveDraft: approveDraftMock,
  draftDocxUrl: () => "https://api.test/draft.docx",
  draftFilingBundleUrl: draftFilingBundleUrlMock,
  draftPdfUrl: draftPdfUrlMock,
  fetchDraft: fetchDraftMock,
  finalizeDraft: finalizeDraftMock,
  generateDraftVersion: generateDraftVersionMock,
  listCourtFormatProfiles: listCourtFormatProfilesMock,
  requestDraftChanges: requestDraftChangesMock,
  saveDraftEdits: saveDraftEditsMock,
  submitDraft: submitDraftMock,
}));

vi.mock("@/lib/api/endpoints-drafting", () => ({
  updateDraftTitle: updateDraftTitleMock,
}));

vi.mock("@/lib/api/drafting-enhancements", () => ({
  fetchDraftCourtProfileState: fetchDraftCourtProfileStateMock,
  listCourtFormatProfilesByCategory: listCourtFormatProfilesByCategoryMock,
  updateDraftCourtProfile: updateDraftCourtProfileMock,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: useMatterWorkspaceMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-1", draftId: "d-1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/drafting/DraftCompareView", () => ({
  DraftCompareView: () => <div data-testid="draft-compare" />,
}));

const { pdfArtifactMock, downloadPdfMock } = vi.hoisted(() => ({ pdfArtifactMock: vi.fn(), downloadPdfMock: vi.fn() }));
vi.mock("@/components/drafting/DraftPdfPreview", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/drafting/DraftPdfPreview")>(),
  useDraftPdfArtifact: pdfArtifactMock,
  downloadDraftPdf: downloadPdfMock,
  DraftPdfPreview: ({ url, file }: { url: string | null; file: Blob | null }) => <div data-testid="real-pdf-preview" data-url={url} data-file-type={file?.type} />,
}));

vi.mock("@/components/drafting/FilingChecklistCard", () => ({
  FilingChecklistCard: ({ courtProfile }: { courtProfile?: string }) => (
    <div
      data-testid="filing-checklist"
      data-court-profile={courtProfile ?? "auto"}
    />
  ),
}));

vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getStoredContext: () => ({
    company: { id: "comp-1", name: "Test Firm", slug: "test-firm" },
    user: { id: "user-1", email: "counsel@firm.in", full_name: "Test Counsel" },
  }),
}));

import DraftDetailPage from "@/app/app/matters/[id]/drafts/[draftId]/page";

afterEach(() => vi.unstubAllGlobals());

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const BASE_DRAFT = {
  id: "d-1",
  matter_id: "m-1",
  created_by_membership_id: "mem-1",
  title: "Bail application",
  draft_type: "brief" as const,
  template_type: "bail_application",
  status: "approved" as const,
  review_required: false,
  current_version_id: "v-1",
  versions: [
    {
      id: "v-1",
      draft_id: "d-1",
      revision: 1,
      body: "Original draft body citing 2024 SCC OnLine SC 777.",
      citations: ["2024 SCC OnLine SC 777"],
      verified_citation_count: 1,
      summary: null,
      generated_by_membership_id: "mem-1",
      model_run_id: "mr-1",
      created_at: "2026-05-04T08:00:00Z",
    },
  ],
  reviews: [
    {
      id: "r-1",
      draft_id: "d-1",
      version_id: "v-1",
      actor_membership_id: "mem-2",
      action: "approve" as const,
      notes: null,
      created_at: "2026-05-04T08:05:00Z",
    },
  ],
  created_at: "2026-05-04T07:59:00Z",
  updated_at: "2026-05-04T08:05:00Z",
};

describe("MatterDraftDetailPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    pdfArtifactMock.mockReset().mockImplementation((source) => ({ url: source ? "blob:approved-pdf" : null, file: source ? new Blob(["%PDF-synthetic"], { type: "application/pdf" }) : null, error: null, retry: vi.fn(), revalidate: vi.fn().mockResolvedValue("blob:approved-pdf"), validating: false }));
    downloadPdfMock.mockReset();
    approveDraftMock.mockReset();
    draftFilingBundleUrlMock.mockReset();
    draftPdfUrlMock.mockReset();
    fetchDraftCourtProfileStateMock.mockReset();
    fetchDraftMock.mockReset();
    finalizeDraftMock.mockReset();
    generateDraftVersionMock.mockReset();
    listCourtFormatProfilesByCategoryMock.mockReset();
    listCourtFormatProfilesMock.mockReset();
    requestDraftChangesMock.mockReset();
    saveDraftEditsMock.mockReset();
    submitDraftMock.mockReset();
    updateDraftCourtProfileMock.mockReset();
    useMatterWorkspaceMock.mockReset();
    useMatterWorkspaceMock.mockReturnValue({ data: undefined });
    fetchDraftCourtProfileStateMock.mockResolvedValue({
      draft_id: "d-1",
      court_profile_key: null,
      generated_court_profile_key: null,
      needs_profile_regeneration: false,
      missing_facts: [],
    });
    draftPdfUrlMock.mockImplementation(
      (_matterId: string, _draftId: string, courtProfile?: string) =>
        courtProfile
          ? `https://api.test/draft.pdf?court_profile=${courtProfile}`
          : "https://api.test/draft.pdf",
    );
    draftFilingBundleUrlMock.mockImplementation(
      (
        _matterId: string,
        _draftId: string,
        options?: { courtProfile?: string },
      ) =>
        options?.courtProfile
          ? `https://api.test/bundle.zip?court_profile=${options.courtProfile}`
          : "https://api.test/bundle.zip",
    );
    listCourtFormatProfilesMock.mockResolvedValue([
      {
        key: "supreme_court",
        display_name: "Supreme Court of India",
        category: "supreme_court",
        page_format: "A4",
        layout_rules: ["A4 paper with wider margins."],
        heading_rules: ["Uppercase cause title."],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 38.1,
        margin_right_mm: 38.1,
        margin_top_mm: 38.1,
        margin_bottom_mm: 38.1,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "district_court",
        display_name: "District Court",
        category: "district_court",
        page_format: "A4",
        layout_rules: ["A4 paper with one inch margins."],
        heading_rules: ["Title-case cause title."],
        body_font_size_pt: 11,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "v.",
        cause_title_party_case: "title",
        cause_title_numbered: false,
        required_fields: [],
      },
    ]);
    useCapabilityMock.mockReset();
    useCapabilityMock.mockImplementation((cap: string) => cap === "drafts:edit");
  });

  it("B3-DRAFT-01: explains the latest zero-citation approval block before a mutation", async () => {
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT, status: "in_review", review_required: true,
      versions: [{ ...BASE_DRAFT.versions[0], citations: [] as string[], verified_citation_count: 0 }],
    });
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    const approve = await screen.findByTestId("draft-approve");
    expect(approve).toBeDisabled();
    expect(approve).toHaveAttribute("aria-describedby", "draft-citation-status");
    expect(screen.getByTestId("draft-citation-status")).toHaveTextContent(
      "Revision 1 has no verified citations",
    );
    expect(screen.getByRole("link", { name: "Matter context" })).toHaveAttribute(
      "href", "/app/matters/m-1",
    );
    expect(screen.getByRole("link", { name: "Matter context" })).toHaveClass("min-h-9");
    await userEvent.click(approve);
    expect(approveDraftMock).not.toHaveBeenCalled();
  });

  it("B3-DRAFT-04: a verified older revision cannot authorize the current unverified one", async () => {
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT, status: "in_review", review_required: true, current_version_id: "v-2",
      versions: [BASE_DRAFT.versions[0], {
        ...BASE_DRAFT.versions[0], id: "v-2", revision: 2,
        citations: [], verified_citation_count: 0,
      }],
    });
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    expect(await screen.findByTestId("draft-approve")).toBeDisabled();
    expect(screen.getByTestId("draft-citation-status")).toHaveTextContent("Revision 2");
  });

  it("B3-DRAFT-04: a rejected stale-tab approval reloads the authoritative current revision", async () => {
    fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, status: "in_review", review_required: true });
    useCapabilityMock.mockReturnValue(true);
    approveDraftMock.mockRejectedValue(Object.assign(new Error("Cannot approve a draft with zero verified citations."), {
      name: "ApiError", status: 422, detail: "Cannot approve a draft with zero verified citations.",
      problemType: "verified_citations_required", data: null,
    }));
    render(withClient(<DraftDetailPage />));
    const approve = await screen.findByTestId("draft-approve");
    expect(approve).toBeEnabled();
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT, status: "in_review", review_required: true, current_version_id: "v-2",
      versions: [BASE_DRAFT.versions[0], { ...BASE_DRAFT.versions[0], id: "v-2", revision: 2,
        citations: [], verified_citation_count: 0 }],
    });
    await userEvent.click(approve);
    await waitFor(() => expect(screen.getByTestId("draft-current-revision")).toHaveTextContent("Revision 2"));
    expect(screen.getByTestId("draft-approve")).toBeDisabled();
    expect(screen.getByTestId("draft-citation-status")).toHaveTextContent("Revision 2 has no verified citations");
    expect(approveDraftMock).toHaveBeenCalledTimes(1);
    expect(fetchDraftMock).toHaveBeenCalledTimes(2);
  });

  it("B3-DRAFT-02/03: bounded focus regenerates a new revision before review and approval", async () => {
    let latest = {
      ...BASE_DRAFT, status: "in_review", review_required: true,
      versions: [{ ...BASE_DRAFT.versions[0], citations: [] as string[], verified_citation_count: 0 }],
    };
    fetchDraftMock.mockImplementation(async () => latest);
    generateDraftVersionMock.mockImplementation(async () => {
      latest = {
        ...latest, status: "draft", current_version_id: "v-2",
        versions: [...latest.versions, { ...BASE_DRAFT.versions[0], id: "v-2", revision: 2 }],
      };
      return latest;
    });
    submitDraftMock.mockImplementation(async () => {
      latest = { ...latest, status: "in_review" };
      return latest;
    });
    approveDraftMock.mockImplementation(async () => {
      latest = { ...latest, status: "approved", review_required: false };
      return latest;
    });
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    const focus = await screen.findByLabelText("Regeneration focus");
    expect(focus).toHaveAttribute("maxlength", "4000");
    await userEvent.type(focus, "  Address the reviewed limitation issue.  ");
    await userEvent.click(screen.getByTestId("draft-generate"));
    await waitFor(() => expect(generateDraftVersionMock).toHaveBeenCalledWith({
      matterId: "m-1", draftId: "d-1", focusNote: "Address the reviewed limitation issue.",
    }));
    expect(await screen.findByTestId("draft-submit")).toBeEnabled();
    expect(screen.getByTestId("draft-current-revision")).toHaveTextContent("Revision 2");
    await userEvent.click(screen.getByTestId("draft-submit"));
    expect(await screen.findByTestId("draft-approve")).toBeEnabled();
    await userEvent.click(screen.getByTestId("draft-approve"));
    await waitFor(() => expect(approveDraftMock).toHaveBeenCalledWith("m-1", "d-1"));
    expect(await screen.findByTestId("draft-finalize")).toBeVisible();
  });

  it.each(["filed", "served"])("B3-DRAFT-05: %s drafts keep regeneration and editing locked", async (status) => {
    fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, status });
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    expect(await screen.findByTestId("draft-generate")).toBeDisabled();
    expect(screen.queryByTestId("draft-edit-toggle")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Regeneration focus")).not.toBeInTheDocument();
    expect(screen.queryByTestId("draft-approve")).not.toBeInTheDocument();
  });

  it("B3-DRAFT-05: read-only viewers are not offered reviewer or generator commands", async () => {
    fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, status: "in_review" });
    useCapabilityMock.mockReturnValue(false);
    render(withClient(<DraftDetailPage />));
    expect(await screen.findByTestId("draft-generate")).toBeDisabled();
    expect(screen.queryByTestId("draft-approve")).not.toBeInTheDocument();
    expect(screen.queryByTestId("draft-request-changes")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Regeneration focus")).not.toBeInTheDocument();
  });

  it("B3-DRAFT-05: a generation refusal preserves focus and does not retry or approve", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT, status: "in_review",
      versions: [{ ...BASE_DRAFT.versions[0], citations: [], verified_citation_count: 0 }],
    });
    generateDraftVersionMock.mockRejectedValue(new ApiError(
      403, "Automated paid-provider calls are not allowed.", null, "automated_provider_calls_disabled",
    ));
    useCapabilityMock.mockReturnValue(true);
    try {
      render(withClient(<DraftDetailPage />));
      const focus = await screen.findByLabelText("Regeneration focus");
      await userEvent.type(focus, "Reviewed source clarification.");
      await userEvent.click(screen.getByTestId("draft-generate"));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        "Automated paid-provider calls are not allowed.",
      ));
      expect(focus).toHaveValue("Reviewed source clarification.");
      expect(generateDraftVersionMock).toHaveBeenCalledTimes(1);
      expect(approveDraftMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("draft-approve")).toBeDisabled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("BUG-036: edits generated draft text and saves it as a review-required revision", async () => {
    const editedDraft = {
      ...BASE_DRAFT,
      status: "draft" as const,
      review_required: true,
      current_version_id: "v-2",
      versions: [
        ...BASE_DRAFT.versions,
        {
          ...BASE_DRAFT.versions[0],
          id: "v-2",
          revision: 2,
          body:
            "Original draft body citing 2024 SCC OnLine SC 777.\n\nLawyer edit added after review.",
          model_run_id: null,
          created_at: "2026-05-04T08:10:00Z",
        },
      ],
      reviews: [
        ...BASE_DRAFT.reviews,
        {
          id: "r-2",
          draft_id: "d-1",
          version_id: "v-2",
          actor_membership_id: "mem-1",
          action: "edit" as const,
          notes: "Manual body edit saved.",
          created_at: "2026-05-04T08:10:00Z",
        },
      ],
      updated_at: "2026-05-04T08:10:00Z",
    };
    fetchDraftMock.mockResolvedValue(editedDraft);
    fetchDraftMock.mockResolvedValueOnce(BASE_DRAFT);
    saveDraftEditsMock.mockResolvedValue(editedDraft);

    render(withClient(<DraftDetailPage />));

    await userEvent.click(await screen.findByTestId("draft-edit-toggle"));
    const editor = screen.getByTestId("draft-body-editor");
    expect(editor).toHaveValue(BASE_DRAFT.versions[0].body);

    await userEvent.type(editor, "\n\nLawyer edit added after review.");
    await userEvent.click(screen.getByTestId("draft-save-edit"));

    await waitFor(() =>
      expect(saveDraftEditsMock).toHaveBeenCalledWith({
        matterId: "m-1",
        draftId: "d-1",
        body:
          "Original draft body citing 2024 SCC OnLine SC 777.\n\nLawyer edit added after review.",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("draft-current-revision")).toHaveTextContent(
        "Revision 2",
      ),
    );
    expect(screen.getByText(/Review required/)).toBeInTheDocument();
    expect(screen.getByText("Edited")).toBeInTheDocument();
  });

  it("BUG-036: finalized drafts stay immutable in the UI", async () => {
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT,
      status: "finalized" as const,
      review_required: false,
    });

    render(withClient(<DraftDetailPage />));

    await waitFor(() =>
      expect(screen.getByTestId("draft-body-readonly")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("draft-edit-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("draft-body-editor")).not.toBeInTheDocument();
  });

  it("ADP-16: applies selected court profile to export links and checklist", async () => {
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    render(withClient(<DraftDetailPage />));

    const selector = await screen.findByTestId("court-profile-select");
    await waitFor(() =>
      expect(screen.getByText("Supreme Court of India")).toBeInTheDocument(),
    );
    await userEvent.selectOptions(selector, "supreme_court");

    expect(await screen.findByTestId("court-profile-details")).toHaveTextContent(
      "Supreme Court",
    );
    expect(screen.getByTestId("filing-checklist")).toHaveAttribute(
      "data-court-profile",
      "supreme_court",
    );
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(null, "approved:false:Bail application");
    expect(draftPdfUrlMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(
      "https://api.test/draft.pdf?court_profile=supreme_court&version_id=v-1", "approved:false:Bail application",
    );
    expect(screen.getByTestId("draft-download-filing-bundle")).toHaveAttribute(
      "href",
      "https://api.test/bundle.zip?court_profile=supreme_court",
    );
  });

  it.each([
    ["conveyancing_deed", "deed"],
    ["government_suit_notice", "notice"],
    ["legal_notice_reply", "correspondence_reply"],
    ["cheque_bounce_notice", "notice"],
    ["property_dispute_notice", "notice"],
  ])("uses document downloads without court actions for a new %s version", async (templateType, family) => {
    fetchDraftMock.mockResolvedValue({
      ...BASE_DRAFT, template_type: templateType,
      versions: [{ ...BASE_DRAFT.versions[0], template_manifest: {
        presentation_reference: { family },
      } }],
    });
    render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    expect(screen.getByTestId("draft-download-docx")).toBeVisible();
    expect(screen.queryByTestId("court-profile-select")).not.toBeInTheDocument();
    expect(screen.queryByTestId("filing-checklist")).not.toBeInTheDocument();
    expect(screen.queryByTestId("draft-download-filing-bundle")).not.toBeInTheDocument();
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    expect(draftFilingBundleUrlMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(draftPdfUrlMock).toHaveBeenLastCalledWith("m-1", "d-1", "generic");
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(
      "https://api.test/draft.pdf?court_profile=generic&version_id=v-1", "approved:false:Bail application",
    );
    expect(screen.getByText("Lawyer review is required before signing, registration or service.")).toBeVisible();
    expect(screen.getByTestId("draft-download-pdf")).toBeEnabled();
  });

  it.each(["cheque_bounce_notice", "conveyancing_deed"])(
    "preserves legacy %s court controls without relabelling its saved version", async templateType => {
      fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, template_type: templateType });
      render(withClient(<DraftDetailPage />));
      expect(await screen.findByTestId("court-profile-select")).toBeVisible();
      expect(screen.getByTestId("filing-checklist")).toBeVisible();
      expect(screen.getByTestId("draft-download-filing-bundle")).toBeVisible();
    },
  );

  it("BUG001 separates draft text from the version-pinned PDF and downloads its exact bytes", async () => {
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(null, "approved:false:Bail application");
    expect(draftPdfUrlMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("draft-download-pdf")).toBeDisabled();
    expect(screen.queryByTestId("real-pdf-preview")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(screen.queryByTestId("draft-body-readonly")).not.toBeInTheDocument();
    expect(screen.getByTestId("real-pdf-preview")).toHaveAttribute("data-url", "blob:approved-pdf");
    expect(screen.getByTestId("real-pdf-preview")).toHaveAttribute("data-file-type", "application/pdf");
    expect(screen.getByText(/Court-profile rules are unverified/)).toBeVisible();
    await userEvent.click(screen.getByTestId("draft-download-pdf"));
    expect(downloadPdfMock).toHaveBeenCalledWith("blob:approved-pdf", BASE_DRAFT.title, 1);
    expect(pdfArtifactMock).toHaveBeenLastCalledWith("https://api.test/draft.pdf?version_id=v-1", "approved:false:Bail application");
    await userEvent.click(screen.getByTestId("draft-edit-toggle"));
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(null, "approved:false:Bail application");
  });

  it("BUG001 passive text, remount and edit cancellation do not acquire a PDF", async () => {
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);
    useCapabilityMock.mockReturnValue(true);
    const first = render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    first.unmount();
    render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    expect(draftPdfUrlMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("draft-edit-toggle"));
    await userEvent.click(screen.getByTestId("draft-edit-toggle"));
    expect(draftPdfUrlMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(draftPdfUrlMock).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("tab", { name: "Draft text" }));
    expect(pdfArtifactMock).toHaveBeenLastCalledWith(null, "approved:false:Bail application");
  });

  it("BUG001 replacing the version requires another explicit PDF action", async () => {
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    const replacement = { ...BASE_DRAFT, current_version_id: "v-2", versions: [
      ...BASE_DRAFT.versions, { ...BASE_DRAFT.versions[0], id: "v-2", revision: 2, body: "Replacement source." },
    ] };
    fetchDraftMock.mockResolvedValue(replacement);
    generateDraftVersionMock.mockResolvedValue(replacement);
    await userEvent.click(screen.getByTestId("draft-generate"));
    await waitFor(() => expect(screen.getByTestId("draft-current-revision")).toHaveTextContent("Revision 2"));
    expect(pdfArtifactMock.mock.calls.some(([source]) => source?.includes("version_id=v-2"))).toBe(false);
    expect(screen.getByTestId("draft-body-readonly")).toHaveTextContent("Replacement source.");
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(pdfArtifactMock).toHaveBeenLastCalledWith("https://api.test/draft.pdf?version_id=v-2", "approved:false:Bail application");
  });

  it("BUG001 a cancelled deferred download cannot reopen PDF after switching to Draft text", async () => {
    const real = await vi.importActual<typeof import("@/components/drafting/DraftPdfPreview")>("@/components/drafting/DraftPdfPreview");
    pdfArtifactMock.mockImplementation(real.useDraftPdfArtifact);
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = vi.fn(() => "blob:deferred-pdf");
      static revokeObjectURL = vi.fn();
    });
    let complete!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(new Response("%PDF-synthetic", { headers: { "content-type": "application/pdf" } }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { complete = resolve; }));
    vi.stubGlobal("fetch", fetch);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);
    useCapabilityMock.mockReturnValue(true);
    render(withClient(<DraftDetailPage />));
    await screen.findByTestId("draft-body-readonly");
    await userEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    await waitFor(() => expect(screen.getByTestId("draft-download-pdf")).toBeEnabled());
    await userEvent.click(screen.getByTestId("draft-download-pdf"));
    expect(fetch).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByRole("tab", { name: "Draft text" }));
    await act(async () => { complete(new Response("%PDF-synthetic", { headers: { "content-type": "application/pdf" } })); });
    expect(screen.getByRole("tab", { name: "Draft text" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("draft-body-readonly")).toHaveTextContent(BASE_DRAFT.versions[0].body);
    expect(screen.queryByTestId("real-pdf-preview")).not.toBeInTheDocument();
    expect(downloadPdfMock).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("BUG-115: High Court matter filters Court Profile dropdown strictly to High Court profiles", async () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "high_court",
          court_name: "Delhi High Court",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "delhi_hc",
        display_name: "High Court of Delhi",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 14,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 40,
        margin_right_mm: 40,
        margin_top_mm: 20,
        margin_bottom_mm: 20,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "kerala_hc",
        display_name: "High Court of Kerala",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "supreme_court",
        display_name: "Supreme Court of India",
        category: "supreme_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 38.1,
        margin_right_mm: 38.1,
        margin_top_mm: 38.1,
        margin_bottom_mm: 38.1,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    render(withClient(<DraftDetailPage />));

    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("high_court"),
    );
    const select = await screen.findByTestId("court-profile-select");
    const optionValues = Array.from(select.querySelectorAll("option")).map((o) => o.value);
    expect(optionValues).toEqual(["", "delhi_hc", "kerala_hc"]);
    expect(optionValues).not.toContain("supreme_court");
  });

  it("BUG-115: Supreme Court matter preserves Supreme Court profiles without mixing High Courts", async () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "supreme_court",
          court_name: "Supreme Court of India",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "supreme_court",
        display_name: "Supreme Court of India",
        category: "supreme_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 38.1,
        margin_right_mm: 38.1,
        margin_top_mm: 38.1,
        margin_bottom_mm: 38.1,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    render(withClient(<DraftDetailPage />));

    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("supreme_court"),
    );
    const select = await screen.findByTestId("court-profile-select");
    const optionValues = Array.from(select.querySelectorAll("option")).map((o) => o.value);
    expect(optionValues).toEqual(["", "supreme_court"]);
  });

  it("BUG-114 & BUG-112: changing Court Profile auto-regenerates draft body and renders missing-facts advisory", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "high_court",
          court_name: "Delhi High Court",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "delhi_hc",
        display_name: "High Court of Delhi",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 14,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 40,
        margin_right_mm: 40,
        margin_top_mm: 20,
        margin_bottom_mm: 20,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "bombay_hc",
        display_name: "High Court of Bombay",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);

    let latestDraft: typeof BASE_DRAFT | (Omit<typeof BASE_DRAFT, "status"> & { status: "draft" }) = {
      ...BASE_DRAFT,
      status: "draft" as const,
    };
    fetchDraftMock.mockImplementation(async () => latestDraft);
    fetchDraftCourtProfileStateMock.mockResolvedValue({
      draft_id: "d-1",
      court_profile_key: "delhi_hc",
      generated_court_profile_key: "delhi_hc",
      needs_profile_regeneration: false,
      missing_facts: ["Custody since date (custody_since)"],
    });
    updateDraftCourtProfileMock.mockImplementation(async () => {
      latestDraft = {
        ...BASE_DRAFT,
        status: "draft" as const,
        current_version_id: "v-2",
        versions: [
          ...BASE_DRAFT.versions,
          {
            ...BASE_DRAFT.versions[0],
            id: "v-2",
            revision: 2,
            body: "IN THE HIGH COURT OF JUDICATURE AT BOMBAY\n\nRegenerated body.",
          },
        ],
      };
      return latestDraft;
    });

    render(withClient(<DraftDetailPage />));

    // BUG-112 missing facts advisory visible.
    expect(await screen.findByTestId("draft-missing-facts")).toHaveTextContent(
      "Custody since date (custody_since)",
    );

    const select = await screen.findByTestId("court-profile-select");
    await waitFor(() => expect(select).toHaveValue("delhi_hc"));

    // Switch court profile -> auto-regenerates draft body!
    await user.selectOptions(select, "bombay_hc");

    await waitFor(() =>
      expect(updateDraftCourtProfileMock).toHaveBeenCalledWith({
        matterId: "m-1",
        draftId: "d-1",
        courtProfile: "bombay_hc",
        regenerate: true,
        focusNote: undefined,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("draft-body-readonly")).toHaveTextContent(
        "IN THE HIGH COURT OF JUDICATURE AT BOMBAY",
      ),
    );
    expect(screen.getByTestId("draft-current-revision")).toHaveTextContent("Revision 2");
  });

  it("BUG-114 regression: switching Court Profile on an approved draft in PDF preview updates export URL without mutating the draft", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "high_court",
          court_name: "Delhi High Court",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "delhi_hc",
        display_name: "High Court of Delhi",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 14,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 40,
        margin_right_mm: 40,
        margin_top_mm: 20,
        margin_bottom_mm: 20,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "bombay_hc",
        display_name: "High Court of Bombay",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    render(withClient(<DraftDetailPage />));

    await user.click(await screen.findByRole("tab", { name: "PDF preview" }));
    expect(await screen.findByTestId("real-pdf-preview")).toBeInTheDocument();

    const select = await screen.findByTestId("court-profile-select");
    await user.selectOptions(select, "bombay_hc");

    expect(updateDraftCourtProfileMock).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(draftPdfUrlMock).toHaveBeenCalledWith("m-1", "d-1", "bombay_hc"),
    );
    expect(screen.getByTestId("real-pdf-preview")).toBeInTheDocument();
  });

  it("BUG-001: waits while workspace is pending and never flashes unfiltered profiles before High Court filtering", async () => {
    let workspaceState: { data?: { matter: Record<string, unknown> }; isPending: boolean } = {
      data: undefined,
      isPending: true,
    };
    useMatterWorkspaceMock.mockImplementation(() => workspaceState);
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "punjab_haryana_hc",
        display_name: "High Court of Punjab & Haryana",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <DraftDetailPage />
      </QueryClientProvider>,
    );
    const select = await screen.findByTestId("court-profile-select");
    expect(select).toBeDisabled();
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    expect(listCourtFormatProfilesByCategoryMock).not.toHaveBeenCalled();

    workspaceState = {
      data: {
        matter: {
          id: "m-1",
          forum_level: null,
          court_name: "P&H HC",
        },
      },
      isPending: false,
    };
    view.rerender(
      <QueryClientProvider client={client}>
        <DraftDetailPage />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("high_court"),
    );
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    await waitFor(() => {
      const optionValues = Array.from(
        screen.getByTestId("court-profile-select").querySelectorAll("option"),
      ).map((o) => o.value);
      expect(optionValues).toEqual(["", "punjab_haryana_hc"]);
    });
  });

  it("BUG-001: resolves Supreme Court and High Court template affinities including Article 32 SC writ override", async () => {
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "supreme_court",
        display_name: "Supreme Court of India",
        category: "supreme_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 38.1,
        margin_right_mm: 38.1,
        margin_top_mm: 38.1,
        margin_bottom_mm: 38.1,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);

    // 1. SLP template always resolves supreme_court even without matter forum/court.
    fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, template_type: "special_leave_petition" });
    const slpView = render(withClient(<DraftDetailPage />));
    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("supreme_court"),
    );
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    slpView.unmount();

    // 2. Writ petition on a non-SC matter resolves high_court.
    listCourtFormatProfilesByCategoryMock.mockClear();
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "delhi_hc",
        display_name: "High Court of Delhi",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 14,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 40,
        margin_right_mm: 40,
        margin_top_mm: 20,
        margin_bottom_mm: 20,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue({ ...BASE_DRAFT, template_type: "writ_petition" });
    const hcWritView = render(withClient(<DraftDetailPage />));
    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("high_court"),
    );
    hcWritView.unmount();

    // 3. Article 32 writ petition on a Supreme Court matter preserves supreme_court!
    listCourtFormatProfilesByCategoryMock.mockClear();
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "supreme_court",
          court_name: "Supreme Court of India",
        },
      },
    });
    const scWritView = render(withClient(<DraftDetailPage />));
    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("supreme_court"),
    );
    scWritView.unmount();
  });

  it("BUG-001: falls back to persisted court_profile_key without flashing unfiltered profiles and drops CSS capitalize", async () => {
    let resolveState!: (value: unknown) => void;
    fetchDraftCourtProfileStateMock.mockImplementation(
      () => new Promise((resolve) => { resolveState = resolve; }),
    );
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "madras_hc",
        display_name: "High Court of Madras",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    render(withClient(<DraftDetailPage />));
    const select = await screen.findByTestId("court-profile-select");
    expect(select).toBeDisabled();
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();

    // Draft type badge should not carry conflicting CSS capitalize class.
    expect(screen.getByText("Brief")).not.toHaveClass("capitalize");

    await act(async () => {
      resolveState({
        draft_id: "d-1",
        court_profile_key: "madras_hc",
        generated_court_profile_key: "madras_hc",
        needs_profile_regeneration: false,
        missing_facts: [],
      });
    });

    await waitFor(() =>
      expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith("high_court"),
    );
    expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    expect(Array.from(select.querySelectorAll("option")).map((o) => o.value)).toEqual([
      "",
      "madras_hc",
    ]);
  });

  it.each([
    ["lower_court", null, "district_court"],
    [null, "City Civil Court, Bengaluru", "district_court"],
    [null, "NCLAT New Delhi", "tribunal"],
    [null, "CAT Principal Bench", "tribunal"],
    [null, "SCI", "supreme_court"],
  ])(
    "BUG-001: maps forum=%s court=%s to category=%s",
    async (forumLevel, courtName, expectedCategory) => {
      useMatterWorkspaceMock.mockReturnValue({
        data: {
          matter: {
            id: "m-1",
            forum_level: forumLevel,
            court_name: courtName,
          },
        },
      });
      listCourtFormatProfilesByCategoryMock.mockResolvedValue([]);
      fetchDraftMock.mockResolvedValue(BASE_DRAFT);

      render(withClient(<DraftDetailPage />));
      await waitFor(() =>
        expect(listCourtFormatProfilesByCategoryMock).toHaveBeenCalledWith(expectedCategory),
      );
      expect(listCourtFormatProfilesMock).not.toHaveBeenCalled();
    },
  );

  it("BUG-10: auto-replaces remaining occurrences of the matter client name across draft body on save", async () => {
    const originalBody = [
      "IN THE MATTER OF:",
      "ZENITH HEALTHCARE PVT. LTD.",
      "1. That Zenith Healthcare Pvt. Ltd. is a company.",
      "Verified on behalf of ZENITH HEALTHCARE PVT. LTD.",
      "For Zenith Healthcare Pvt. Ltd.",
    ].join("\n");
    const editedOneLocation = originalBody.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company.",
      "1. That Zenith Healthcare Pvt. is a company.",
    );
    const expectedSyncedBody = [
      "IN THE MATTER OF:",
      "Zenith Healthcare Pvt.",
      "1. That Zenith Healthcare Pvt. is a company.",
      "Verified on behalf of Zenith Healthcare Pvt.",
      "For Zenith Healthcare Pvt.",
    ].join("\n");

    const draftWithClient = {
      ...BASE_DRAFT,
      versions: [
        {
          ...BASE_DRAFT.versions[0],
          body: originalBody,
        },
      ],
    };
    const savedDraft = {
      ...draftWithClient,
      current_version_id: "v-2",
      versions: [
        draftWithClient.versions[0],
        {
          ...draftWithClient.versions[0],
          id: "v-2",
          revision: 2,
          body: expectedSyncedBody,
        },
      ],
    };

    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          client_name: "Zenith Healthcare Pvt. Ltd.",
          forum_level: "high_court",
          court_name: "Delhi High Court",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([]);
    fetchDraftMock.mockResolvedValue(savedDraft);
    fetchDraftMock.mockResolvedValueOnce(draftWithClient);
    saveDraftEditsMock.mockResolvedValue(savedDraft);

    render(withClient(<DraftDetailPage />));

    await userEvent.click(await screen.findByTestId("draft-edit-toggle"));
    const editor = screen.getByTestId("draft-body-editor");
    expect(editor).toHaveValue(originalBody);

    fireEvent.change(editor, { target: { value: editedOneLocation } });
    await userEvent.click(screen.getByTestId("draft-save-edit"));

    await waitFor(() =>
      expect(saveDraftEditsMock).toHaveBeenCalledWith({
        matterId: "m-1",
        draftId: "d-1",
        body: expectedSyncedBody,
      }),
    );

    const notice = await screen.findByTestId("draft-client-name-sync-notice");
    expect(notice).toHaveTextContent(
      "Updated 4 occurrences of client name in draft body (matter and client records unchanged).",
    );
    expect(toast.success).toHaveBeenCalledWith(
      "Draft edits saved. Updated 4 occurrences of client name in draft body (matter and client records unchanged).",
    );
    expect(screen.getByTestId("draft-body-readonly")).toHaveTextContent(
      /Zenith Healthcare Pvt\./,
    );
    expect(screen.getByTestId("draft-body-readonly").textContent).not.toMatch(
      /Zenith Healthcare Pvt\. Ltd\./i,
    );
  });

  it("prompts ConfirmDialog before switching Court Profile overwrites manual lawyer edits (model_run_id === null)", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockReturnValue(true);
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        matter: {
          id: "m-1",
          forum_level: "high_court",
          court_name: "Delhi High Court",
        },
      },
    });
    listCourtFormatProfilesByCategoryMock.mockResolvedValue([
      {
        key: "delhi_hc",
        display_name: "High Court of Delhi",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 14,
        page_number_position: "right",
        page_number_format: "Page {n} of {total}",
        margin_left_mm: 40,
        margin_right_mm: 40,
        margin_top_mm: 20,
        margin_bottom_mm: 20,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
      {
        key: "bombay_hc",
        display_name: "High Court of Bombay",
        category: "high_court",
        page_format: "A4",
        layout_rules: [],
        heading_rules: [],
        body_font_size_pt: 12,
        page_number_position: "center",
        page_number_format: "{n}",
        margin_left_mm: 25.4,
        margin_right_mm: 25.4,
        margin_top_mm: 25.4,
        margin_bottom_mm: 25.4,
        cause_title_separator: "VERSUS",
        cause_title_party_case: "upper",
        cause_title_numbered: true,
        required_fields: [],
      },
    ]);
    const manualEditedDraft = {
      ...BASE_DRAFT,
      status: "draft" as const,
      versions: [
        {
          ...BASE_DRAFT.versions[0],
          model_run_id: null,
          body: "IN THE HIGH COURT OF DELHI\nManually refined counsel submission.",
        },
      ],
    };
    fetchDraftMock.mockResolvedValue(manualEditedDraft);
    fetchDraftCourtProfileStateMock.mockResolvedValue({
      draft_id: "d-1",
      court_profile_key: "delhi_hc",
      generated_court_profile_key: "delhi_hc",
      needs_profile_regeneration: false,
      missing_facts: [],
    });
    updateDraftCourtProfileMock.mockResolvedValue(manualEditedDraft);

    render(withClient(<DraftDetailPage />));

    const select = await screen.findByTestId("court-profile-select");
    await waitFor(() => expect(select).toHaveValue("delhi_hc"));

    await user.selectOptions(select, "bombay_hc");

    // Must NOT immediately overwrite manual edits without confirmation
    expect(updateDraftCourtProfileMock).not.toHaveBeenCalled();
    const dialog = await screen.findByTestId("confirm-court-profile-regen");
    expect(dialog).toHaveTextContent(/Regenerate over manual edits\?/i);

    await user.click(
      screen.getByRole("button", { name: "Regenerate revision" }),
    );

    await waitFor(() => {
      expect(updateDraftCourtProfileMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m-1",
          draftId: "d-1",
          courtProfile: "bombay_hc",
          regenerate: true,
        }),
      );
    });
  });

  it("shows opt-in UnsavedDraftBanner above the editor without auto-overwriting draft.body and restores or discards cleanly", async () => {
    const user = userEvent.setup();
    const autosaveKey = "caseops.autosave.v1:comp-1:user-1:draft-editor:m-1:d-1";

    window.localStorage.setItem(
      autosaveKey,
      JSON.stringify({
        savedAt: "2026-12-20T10:00:00Z",
        value: "Recovered local draft body citing 2024 SCC OnLine SC 777.",
      }),
    );
    fetchDraftMock.mockResolvedValue(BASE_DRAFT);

    const firstView = render(withClient(<DraftDetailPage />));

    // Never auto-overwrites server draft body on mount.
    expect(await screen.findByTestId("draft-body-readonly")).toHaveTextContent(
      BASE_DRAFT.versions[0].body,
    );
    expect(screen.getByTestId("unsaved-draft-restore-banner")).toBeInTheDocument();

    // Clicking Restore opens the editor populated with the saved local draft.
    await user.click(screen.getByTestId("unsaved-draft-restore-button"));
    expect(screen.getByTestId("draft-body-editor")).toHaveValue(
      "Recovered local draft body citing 2024 SCC OnLine SC 777.",
    );
    expect(
      screen.queryByTestId("unsaved-draft-restore-banner"),
    ).not.toBeInTheDocument();

    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    firstView.unmount();

    // Re-seed and test Discard: removes storage without altering persisted body.
    window.localStorage.setItem(
      autosaveKey,
      JSON.stringify({
        savedAt: "2026-12-20T10:05:00Z",
        value: "Discardable local draft text.",
      }),
    );
    render(withClient(<DraftDetailPage />));
    expect(await screen.findByTestId("unsaved-draft-restore-banner")).toBeInTheDocument();

    await user.click(screen.getByTestId("unsaved-draft-discard-button"));
    expect(
      screen.queryByTestId("unsaved-draft-restore-banner"),
    ).not.toBeInTheDocument();
    expect(window.localStorage.getItem(autosaveKey)).toBeNull();
    expect(screen.getByTestId("draft-body-readonly")).toHaveTextContent(
      BASE_DRAFT.versions[0].body,
    );
  });

  it("guards unsaved editor changes and clears saved local draft when saveDraftEdits or version generation succeeds", async () => {
    const user = userEvent.setup();
    const autosaveKey = "caseops.autosave.v1:comp-1:user-1:draft-editor:m-1:d-1";
    useCapabilityMock.mockReturnValue(true);

    const updatedBody =
      "Original draft body citing 2024 SCC OnLine SC 777.\n\nCounsel supplemental paragraph.";
    const savedRevision = {
      ...BASE_DRAFT,
      status: "draft" as const,
      review_required: true,
      current_version_id: "v-2",
      versions: [
        ...BASE_DRAFT.versions,
        {
          ...BASE_DRAFT.versions[0],
          id: "v-2",
          revision: 2,
          body: updatedBody,
          model_run_id: null,
        },
      ],
    };

    let currentDraft: typeof BASE_DRAFT | typeof savedRevision = BASE_DRAFT;
    fetchDraftMock.mockImplementation(async () => currentDraft);
    saveDraftEditsMock.mockImplementation(async () => {
      currentDraft = savedRevision;
      return savedRevision;
    });

    render(withClient(<DraftDetailPage />));

    await user.click(await screen.findByTestId("draft-edit-toggle"));
    const editor = screen.getByTestId("draft-body-editor");
    fireEvent.change(editor, { target: { value: updatedBody } });

    // beforeunload and in-app link click are guarded while dirty.
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    await user.click(screen.getByRole("link", { name: /Back to drafts/i }));
    expect(
      await screen.findByTestId("unsaved-navigation-confirm-dialog"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stay on page" }));
    await waitFor(() =>
      expect(
        screen.queryByTestId("unsaved-navigation-confirm-dialog"),
      ).not.toBeInTheDocument(),
    );

    await waitFor(() =>
      expect(window.localStorage.getItem(autosaveKey)).not.toBeNull(),
    );

    // Saving clears localStorage and disarms beforeunload.
    await user.click(screen.getByTestId("draft-save-edit"));
    await waitFor(() => expect(saveDraftEditsMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("draft-current-revision")).toHaveTextContent(
        "Revision 2",
      ),
    );
    expect(window.localStorage.getItem(autosaveKey)).toBeNull();

    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    // Version generation also clears any stored local draft.
    window.localStorage.setItem(
      autosaveKey,
      JSON.stringify({
        savedAt: "2026-12-20T10:20:00Z",
        value: "Stale local draft before regeneration.",
      }),
    );
    const regeneratedDraft = {
      ...savedRevision,
      current_version_id: "v-3",
      versions: [
        ...savedRevision.versions,
        {
          ...BASE_DRAFT.versions[0],
          id: "v-3",
          revision: 3,
          body: "Freshly regenerated Revision 3 body.",
        },
      ],
    };
    generateDraftVersionMock.mockImplementation(async () => {
      currentDraft = regeneratedDraft;
      return regeneratedDraft;
    });

    await user.click(screen.getByTestId("draft-generate"));
    await waitFor(() =>
      expect(screen.getByTestId("draft-current-revision")).toHaveTextContent(
        "Revision 3",
      ),
    );
    expect(window.localStorage.getItem(autosaveKey)).toBeNull();
  });

  it("U-1 & U-2: edits draft title inline with validation and requires court-rules confirmation on finalize", async () => {
    const user = userEvent.setup();
    updateDraftTitleMock.mockReset();
    let currentDraft: Omit<typeof BASE_DRAFT, "status"> & {
      status: "approved" | "finalized";
    } = {
      ...BASE_DRAFT,
      status: "approved",
      review_required: true,
    };
    fetchDraftMock.mockImplementation(async () => currentDraft);
    updateDraftTitleMock.mockImplementation(async ({ title }: { title: string }) => {
      currentDraft = { ...currentDraft, title };
      return currentDraft;
    });
    finalizeDraftMock.mockImplementation(async () => {
      currentDraft = { ...currentDraft, status: "finalized" as const, review_required: false };
      return currentDraft;
    });
    useCapabilityMock.mockReturnValue(true);

    render(withClient(<DraftDetailPage />));
    expect(await screen.findByTestId("draft-title-heading")).toHaveTextContent("Bail application");

    // U-1: numeric-only title is rejected client-side; meaningful title persists via PATCH /title
    await user.click(screen.getByTestId("draft-edit-title-trigger"));
    const titleInput = screen.getByTestId("draft-title-input");
    await user.clear(titleInput);
    await user.type(titleInput, "12345");
    await user.click(screen.getByTestId("draft-title-save"));
    expect(await screen.findByTestId("draft-title-error")).toBeInTheDocument();
    expect(updateDraftTitleMock).not.toHaveBeenCalled();

    await user.clear(titleInput);
    await user.type(titleInput, "Amended Bail Application");
    await user.click(screen.getByTestId("draft-title-save"));
    await waitFor(() =>
      expect(updateDraftTitleMock).toHaveBeenCalledWith({
        matterId: "m-1",
        draftId: "d-1",
        title: "Amended Bail Application",
      }),
    );
    expect(await screen.findByTestId("draft-title-heading")).toHaveTextContent(
      "Amended Bail Application",
    );

    // U-2: Finalize requires explicit court-rules review confirmation checkbox
    await user.click(screen.getByTestId("draft-finalize"));
    expect(await screen.findByTestId("draft-finalize-dialog")).toBeInTheDocument();
    const confirmBtn = screen.getByTestId("draft-finalize-confirm");
    expect(confirmBtn).toBeDisabled();
    await user.click(screen.getByTestId("draft-finalize-court-rules-checkbox"));
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);
    await waitFor(() =>
      expect(finalizeDraftMock).toHaveBeenCalledWith("m-1", "d-1", undefined, {
        courtRulesReviewed: true,
      }),
    );

    // Finalized draft hides Edit title trigger and shows clean lawyer-reviewed PDF notice
    await waitFor(() =>
      expect(screen.queryByTestId("draft-edit-title-trigger")).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("tab", { name: /PDF preview/i }));
    expect(await screen.findByTestId("draft-pdf-rules-notice")).toHaveTextContent(
      /Lawyer review confirmed on finalization/i,
    );
  });
});

