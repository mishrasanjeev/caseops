// Aishwarya 2026-12-03 (US-075, FT-134): the Delete dialog lists what is
// linked to a document, needs a reason, keeps errors inside the dialog, and
// never deletes on Cancel.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { previewMock, deleteMock } = vi.hoisted(() => ({
  previewMock: vi.fn(),
  deleteMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterDocumentDeletionPreview: previewMock,
  deleteMatterDocument: deleteMock,
}));

import { DeleteDocumentDialog } from "@/components/document/DeleteDocumentDialog";
import { ApiError } from "@/lib/api/config";

const FINGERPRINT = "a".repeat(64);

function preview(overrides: Record<string, unknown> = {}) {
  return {
    matter_id: "m1",
    attachment_id: "doc-1",
    filename: "wrong-upload.pdf",
    already_deleted: false,
    deletable: true,
    blocking: [],
    informational: [
      {
        kind: "court_order_source",
        blocking: false,
        label: "Source document of the order of 2026-12-01: Interim order",
        detail: "The order record stays; its document shows as removed.",
        record_id: "order-1",
        count: 1,
        href: "/app/matters/m1/hearings",
      },
      {
        kind: "search_index",
        blocking: false,
        label: "Search index (4 passages)",
        detail: "Removed from matter search, document Q&A, Ask Workspace and research private sources.",
        count: 4,
      },
    ],
    dependency_fingerprint: FINGERPRINT,
    retention_note: "Nothing is destroyed: the file and its history are retained for audit.",
    ...overrides,
  };
}

function renderDialog(onClose = vi.fn(), onDeleted = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  );
  render(
    wrap(
      <DeleteDocumentDialog
        matterId="m1"
        document={{ id: "doc-1", name: "wrong-upload.pdf" }}
        onClose={onClose}
        onDeleted={onDeleted}
      />,
    ),
  );
  return { onClose, onDeleted };
}

describe("DeleteDocumentDialog", () => {
  beforeEach(() => {
    previewMock.mockReset();
    deleteMock.mockReset();
  });

  it("lists every linked record with its consequence and the retention note", async () => {
    previewMock.mockResolvedValue(preview());
    renderDialog();
    const dialog = await screen.findByTestId("delete-document-dialog");
    expect(within(dialog).getByText("Delete document")).toBeInTheDocument();
    const list = await within(dialog).findByTestId("delete-document-dependencies");
    expect(within(list).getByText(/Interim order/)).toBeInTheDocument();
    expect(within(list).getByText(/its document shows as removed/)).toBeInTheDocument();
    expect(within(list).getByText("Search index (4 passages)")).toBeInTheDocument();
    expect(within(dialog).getByTestId("delete-document-retention")).toHaveTextContent(
      "Nothing is destroyed",
    );
    expect(previewMock).toHaveBeenCalledWith({ matterId: "m1", attachmentId: "doc-1" });
  });

  it("says when nothing else uses the document", async () => {
    previewMock.mockResolvedValue(preview({ informational: [] }));
    renderDialog();
    expect(await screen.findByTestId("delete-document-no-dependencies")).toHaveTextContent(
      "No other records use this document.",
    );
  });

  it("Cancel closes without deleting", async () => {
    previewMock.mockResolvedValue(preview());
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await screen.findByTestId("delete-document-dependencies");
    await user.click(screen.getByTestId("delete-document-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("needs a reason, then deletes with the previewed fingerprint", async () => {
    previewMock.mockResolvedValue(preview());
    const result = {
      matter_id: "m1",
      attachment_id: "doc-1",
      filename: "wrong-upload.pdf",
      deleted_at: "2026-12-03T10:00:00Z",
      deleted_by_membership_id: "member-1",
      reason: "Uploaded to the wrong matter",
      already_deleted: false,
      retention_note: "retained",
    };
    deleteMock.mockResolvedValue(result);
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    const confirm = await screen.findByTestId("delete-document-confirm");
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText("Reason for deleting"), "Uploaded to the wrong matter");
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(result));
    expect(deleteMock).toHaveBeenCalledWith({
      matterId: "m1",
      attachmentId: "doc-1",
      reason: "Uploaded to the wrong matter",
      expectedDependencyFingerprint: FINGERPRINT,
    });
  });

  it("shows blockers and offers no Delete while they remain", async () => {
    previewMock.mockResolvedValue(
      preview({
        deletable: false,
        blocking: [
          {
            kind: "notice_reply",
            blocking: true,
            label: "Reply filed under this notice: reply-letter.pdf",
            detail: "Delete or move this document first.",
            record_id: "reply-1",
            count: 1,
            href: "/app/matters/m1/notices",
          },
        ],
      }),
    );
    renderDialog();
    const blocking = await screen.findByTestId("delete-document-blocking");
    expect(within(blocking).getByText(/reply-letter.pdf/)).toBeInTheDocument();
    expect(within(blocking).getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      "/app/matters/m1/notices",
    );
    expect(screen.getByText("Resolve before deleting")).toBeInTheDocument();
    expect(screen.queryByTestId("delete-document-confirm")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Reason for deleting")).not.toBeInTheDocument();
  });

  it("keeps a refusal inside the dialog and reloads the linked records", async () => {
    previewMock.mockResolvedValue(preview());
    deleteMock.mockRejectedValue(
      new ApiError(
        409,
        "The records linked to this document changed after you opened this dialog.",
        { code: "matter_document_dependencies_changed" },
      ),
    );
    const user = userEvent.setup();
    const { onDeleted, onClose } = renderDialog();
    await user.type(
      await screen.findByLabelText("Reason for deleting"),
      "Uploaded to the wrong matter",
    );
    await user.click(screen.getByTestId("delete-document-confirm"));
    const alert = await screen.findByTestId("delete-document-error");
    expect(alert).toHaveTextContent("changed after you opened this dialog");
    expect(screen.getByTestId("delete-document-dialog")).toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(previewMock).toHaveBeenCalledTimes(2));
  });

  it("reports a document that was already deleted", async () => {
    previewMock.mockResolvedValue(preview({ already_deleted: true, deletable: false }));
    renderDialog();
    expect(await screen.findByTestId("delete-document-already")).toHaveTextContent(
      "already deleted",
    );
    expect(screen.queryByTestId("delete-document-confirm")).not.toBeInTheDocument();
  });
});
