// Aishwarya 2026-12-03 (US-075, FT-134): the Documents tab shows Delete only
// to a member holding documents:delete; Cancel keeps the document; a deletion
// removes the row and confirms it in a status message.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilities, workspace, previewMock, deleteMock, toastSuccess } = vi.hoisted(() => ({
  capabilities: { current: new Set<string>() },
  workspace: { current: {} as Record<string, unknown> },
  previewMock: vi.fn(),
  deleteMock: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterDocumentDeletionPreview: previewMock,
  deleteMatterDocument: deleteMock,
  fetchAffidavitIntelligence: vi.fn().mockResolvedValue({
    matter_id: "m1",
    generated_at: "2026-12-03T10:00:00Z",
    disclaimer: "Decision support.",
    runs: [],
    latest_run: null,
  }),
  fetchGoogleDriveStatus: vi.fn().mockResolvedValue({
    provider: "google_drive",
    configured: false,
    missing_config_names: [],
    connections: [],
  }),
  fetchMatterFileQAHistory: vi.fn().mockResolvedValue({ matter_id: "m1", entries: [] }),
  listMatterDocumentRenditions: vi.fn().mockResolvedValue({ matter_id: "m1", renditions: [] }),
  matterAttachmentBulkDownloadUrl: vi.fn(() => "http://localhost/zip"),
  askMatterFileQuestion: vi.fn(),
  analyzeAffidavitIntelligence: vi.fn(),
  exportMatterFileQANote: vi.fn(),
  listGoogleDriveFiles: vi.fn(),
  reindexMatterAttachment: vi.fn(),
  revokeGoogleDriveConnection: vi.fn(),
  retryMatterAttachment: vi.fn(),
  startGoogleDriveConnection: vi.fn(),
  updateMatterAttachmentMetadata: vi.fn(),
  uploadMatterAttachment: vi.fn(),
  listAttachmentRenditions: vi.fn(),
  createAttachmentRendition: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspace.current }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilities.current.has(capability),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }) }));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: vi.fn() } }));

import MatterDocumentsPage from "@/app/app/matters/[id]/documents/page";

function attachment(id: string, name: string) {
  return {
    id,
    original_filename: name,
    size_bytes: 2048,
    processing_status: "indexed",
    document_type: "evidence",
    lifecycle_stage: "evidence",
    created_at: "2026-12-03T09:00:00Z",
  };
}

function setWorkspace(status: string, docs: Array<Record<string, unknown>>) {
  workspace.current = {
    matter: { id: "m1", matter_code: "X", title: "T", status },
    hearings: [],
    attachments: docs,
    court_orders: [],
    storage_governance: null,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  );
  const view = render(wrap(<MatterDocumentsPage />));
  return within(view.container);
}

describe("MatterDocumentsPage delete", () => {
  beforeEach(() => {
    capabilities.current = new Set(["documents:upload", "documents:manage"]);
    previewMock.mockReset();
    deleteMock.mockReset();
    toastSuccess.mockReset();
    setWorkspace("active", [attachment("d1", "kept.pdf"), attachment("d2", "wrong.pdf")]);
  });

  it("offers no Delete without documents:delete, even to a document manager", () => {
    const page = renderPage();
    expect(page.getByTestId("matter-attachment-view-d1")).toBeInTheDocument();
    expect(page.queryByTestId("matter-attachment-delete-d1")).toBeNull();
    expect(page.queryByRole("button", { name: /^Delete / })).toBeNull();
  });

  it("offers Delete on every row to a member with documents:delete", () => {
    capabilities.current = new Set(["documents:delete"]);
    const page = renderPage();
    expect(page.getByTestId("matter-attachment-delete-d1")).toHaveAccessibleName(
      "Delete kept.pdf",
    );
    expect(page.getByTestId("matter-attachment-delete-d2")).toHaveAccessibleName(
      "Delete wrong.pdf",
    );
  });

  it("offers no Delete in a closed matter, which refuses document edits", () => {
    capabilities.current = new Set(["documents:delete"]);
    setWorkspace("closed", [attachment("d1", "kept.pdf")]);
    const page = renderPage();
    expect(page.queryByTestId("matter-attachment-delete-d1")).toBeNull();
  });

  it("Cancel keeps the document; Delete removes the row and confirms it", async () => {
    capabilities.current = new Set(["documents:delete"]);
    previewMock.mockResolvedValue({
      matter_id: "m1",
      attachment_id: "d2",
      filename: "wrong.pdf",
      already_deleted: false,
      deletable: true,
      blocking: [],
      informational: [],
      dependency_fingerprint: "b".repeat(64),
      retention_note: "Nothing is destroyed.",
    });
    deleteMock.mockImplementation(async () => {
      // The server's list no longer has the document.
      setWorkspace("active", [attachment("d1", "kept.pdf")]);
      return {
        matter_id: "m1",
        attachment_id: "d2",
        filename: "wrong.pdf",
        deleted_at: "2026-12-03T10:00:00Z",
        deleted_by_membership_id: "member-1",
        reason: "Uploaded to the wrong matter",
        already_deleted: false,
        retention_note: "Nothing is destroyed.",
      };
    });
    const user = userEvent.setup();
    const page = renderPage();

    await user.click(page.getByTestId("matter-attachment-delete-d2"));
    await screen.findByTestId("delete-document-no-dependencies");
    await user.click(screen.getByTestId("delete-document-cancel"));
    await waitFor(() => expect(screen.queryByTestId("delete-document-dialog")).toBeNull());
    expect(deleteMock).not.toHaveBeenCalled();
    expect(page.getByTestId("matter-attachment-view-d2")).toBeInTheDocument();

    await user.click(page.getByTestId("matter-attachment-delete-d2"));
    await user.type(
      await screen.findByLabelText("Reason for deleting"),
      "Uploaded to the wrong matter",
    );
    await user.click(screen.getByTestId("delete-document-confirm"));
    await waitFor(() =>
      expect(page.getByTestId("matter-document-deleted-status")).toHaveTextContent(
        "Deleted wrong.pdf. It is hidden everywhere and retained for audit.",
      ),
    );
    expect(screen.queryByTestId("delete-document-dialog")).toBeNull();
    expect(page.queryByTestId("matter-attachment-view-d2")).toBeNull();
    expect(page.getByTestId("matter-attachment-view-d1")).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("Deleted wrong.pdf.");
  });
});
