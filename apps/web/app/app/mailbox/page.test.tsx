import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchImports: vi.fn(),
  fetchStatus: vi.fn(),
  reviewImport: vi.fn(),
  fetchPreview: vi.fn(),
  fetchAttachmentContent: vi.fn(),
  saveBlob: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMailboxImports: mocks.fetchImports,
  fetchGmailMailboxStatus: mocks.fetchStatus,
  importRecentGmailMessages: vi.fn(),
  reviewMailboxImport: mocks.reviewImport,
  startGmailMailboxConnection: vi.fn(),
}));

vi.mock("@/lib/api/mailbox-drive-preview", () => ({
  fetchMailboxMessagePreview: mocks.fetchPreview,
  fetchMailboxAttachmentContent: mocks.fetchAttachmentContent,
}));

vi.mock("@/lib/download", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/download")>();
  return { ...actual, saveBlob: mocks.saveBlob };
});

vi.mock("@/components/app/MatterPicker", () => ({
  OPERATIONAL_MATTER_STATUSES: new Set(["intake", "active", "on_hold"]),
  MatterName: ({ fallback }: { fallback?: string }) => <span>{fallback ?? "—"}</span>,
  MatterPicker: () => <div data-testid="matter-picker-stub" />,
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

import MailboxPage from "./page";

describe("MailboxPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchStatus.mockResolvedValue({
      provider: "gmail",
      configured: true,
      webhook_configured: false,
      missing_config_names: [],
      missing_webhook_config_names: [],
      connections: [],
    });
    mocks.fetchImports.mockResolvedValue({
      summary: { imported: 0, unmatched: 1, duplicate: 0, failed: 0, attachment_candidates: 2 },
      imports: [
        {
          id: "msg-1",
          company_id: "c1",
          mailbox_connection_id: "conn-1",
          provider: "gmail",
          matter_id: null,
          communication_id: null,
          provider_message_id: "gmsg-1",
          provider_thread_id: "gthr-1",
          subject: "High Court Hearing Notice",
          sender_name: "Senior Counsel",
          occurred_at: "2026-12-10T08:00:00Z",
          snippet: "Please find attached the cause list extract.",
          labels: ["INBOX"],
          attachment_count: 2,
          status: "unmatched",
          last_error_redacted: null,
          attempts: 0,
          max_attempts: 3,
          next_attempt_at: null,
          dead_letter_reason: null,
          created_at: "2026-12-10T08:00:00Z",
          updated_at: "2026-12-10T08:00:00Z",
        },
      ],
    });
    mocks.fetchPreview.mockResolvedValue({
      id: "msg-1",
      provider: "gmail",
      matter_id: null,
      status: "unmatched",
      subject: "High Court Hearing Notice",
      sender_name: "Senior Counsel",
      sender_email: "senior@chambers.in",
      recipient: "owner@firm.in",
      received_at: "2026-12-10T08:00:00Z",
      snippet: "Please find attached the cause list extract.",
      body_text: "Dear Counsel,\n\nSee https://ecourts.gov.in/order for details.",
      body_html:
        '<p>Dear Counsel,</p><p>See <a href="https://ecourts.gov.in/order">order link</a>.</p>',
      attachment_count: 2,
      attachments: [
        {
          id: "att-1",
          filename: "Order.pdf",
          content_type: "application/pdf",
          size_bytes: 10240,
          status: "needs_review",
        },
        {
          id: "att-2",
          filename: "CauseList.pdf",
          content_type: "application/pdf",
          size_bytes: 5120,
          status: "needs_review",
        },
      ],
      live_content_loaded: true,
      fallback_reason: null,
    });
  });

  it("BUG-048 renders View button with accurate attachment count and opens read-only Email Preview without mutating state", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MailboxPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("High Court Hearing Notice")).toBeInTheDocument();
    expect(screen.getByTestId("mailbox-attachment-count-msg-1")).toHaveTextContent(
      "Attachments: 2",
    );

    const viewBtn = screen.getByTestId("mailbox-view-msg-1");
    expect(viewBtn).toBeEnabled();
    await user.click(viewBtn);

    await waitFor(() => expect(mocks.fetchPreview).toHaveBeenCalledWith("msg-1"));
    expect(await screen.findByTestId("mailbox-preview-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("mailbox-preview-sender")).toHaveTextContent(
      "Senior Counsel <senior@chambers.in>",
    );
    expect(screen.getByTestId("mailbox-preview-recipient")).toHaveTextContent("owner@firm.in");
    expect(screen.getByTestId("mailbox-preview-body")).toHaveTextContent("Dear Counsel");
    expect(screen.getByRole("link", { name: "order link" })).toHaveAttribute(
      "href",
      "https://ecourts.gov.in/order",
    );
    const attachmentsBlock = screen.getByTestId("mailbox-preview-attachments");
    expect(attachmentsBlock).toHaveTextContent("Attachments (2)");
    expect(attachmentsBlock).toHaveTextContent("Order.pdf");
    expect(attachmentsBlock).toHaveTextContent("CauseList.pdf");

    // Clicking View must NEVER trigger Link/Request/Ignore
    expect(mocks.reviewImport).not.toHaveBeenCalled();
  });

  it("UDAY-01 previews clickable attachments inline, downloads via ?download=1, and hints when unavailable", async () => {
    const user = userEvent.setup();
    const notesBlob = new Blob(["Court appearance note for Tuesday"], { type: "text/plain" });
    if (typeof notesBlob.text !== "function") {
      Object.defineProperty(notesBlob, "text", {
        value: async () => "Court appearance note for Tuesday",
      });
    }
    const zipBlob = new Blob(["PK\x03\x04"], { type: "application/zip" });

    mocks.fetchPreview.mockResolvedValue({
      id: "msg-1",
      provider: "gmail",
      matter_id: null,
      status: "unmatched",
      subject: "High Court Hearing Notice",
      sender_name: "Senior Counsel",
      sender_email: "senior@chambers.in",
      recipient: "owner@firm.in",
      received_at: "2026-12-10T08:00:00Z",
      snippet: "Please find attached files.",
      body_text: "Dear Counsel, please see attachments.",
      body_html: null,
      attachment_count: 3,
      attachments: [
        {
          id: "att-1",
          filename: "hearing-notes.txt",
          content_type: "text/plain",
          size_bytes: 128,
          status: "needs_review",
          attachment_key: "key-notes",
          downloadable: true,
          preview_kind: "text",
          preview_supported: true,
        },
        {
          id: "att-2",
          filename: "bundle.zip",
          content_type: "application/zip",
          size_bytes: 4096,
          status: "needs_review",
          attachment_key: "key-zip",
          downloadable: true,
          preview_kind: "unsupported",
          preview_supported: false,
        },
        {
          id: "att-3",
          filename: "outlook-only.pdf",
          content_type: "application/pdf",
          size_bytes: 2048,
          status: "needs_review",
          attachment_key: null,
          downloadable: false,
          preview_kind: "pdf",
          preview_supported: true,
        },
      ],
      live_content_loaded: true,
      fallback_reason: null,
    });

    mocks.fetchAttachmentContent.mockImplementation(
      async (_msgId: string, key: string) => {
        if (key === "key-notes") {
          return {
            blob: notesBlob,
            headers: new Headers({ "content-disposition": 'inline; filename="hearing-notes.txt"' }),
            contentType: "text/plain",
          };
        }
        return {
          blob: zipBlob,
          headers: new Headers({ "content-disposition": 'attachment; filename="bundle.zip"' }),
          contentType: "application/zip",
        };
      },
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MailboxPage />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("mailbox-view-msg-1"));
    await screen.findByTestId("mailbox-preview-dialog");

    // Non-downloadable attachment shows informative hint and no action buttons
    expect(screen.getByTestId("mailbox-attachment-unavailable-2")).toHaveTextContent(
      "Reconnect mailbox or import to matter to download",
    );

    // Clicking previewable filename opens inline read-only preview panel
    await user.click(screen.getByTestId("mailbox-attachment-open-key-notes"));
    await waitFor(() =>
      expect(mocks.fetchAttachmentContent).toHaveBeenCalledWith(
        "msg-1",
        "key-notes",
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByTestId("mailbox-attachment-preview-text")).toHaveTextContent(
      "Court appearance note for Tuesday",
    );

    // Download button inside preview panel downloads via { download: true }
    await user.click(screen.getByTestId("mailbox-attachment-preview-download"));
    await waitFor(() =>
      expect(mocks.fetchAttachmentContent).toHaveBeenCalledWith(
        "msg-1",
        "key-notes",
        undefined,
        { download: true },
      ),
    );
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(notesBlob, "hearing-notes.txt"));

    // Clicking non-previewable downloadable filename downloads directly
    expect(screen.queryByTestId("mailbox-attachment-preview-btn-key-zip")).toBeNull();
    await user.click(screen.getByTestId("mailbox-attachment-open-key-zip"));
    await waitFor(() =>
      expect(mocks.fetchAttachmentContent).toHaveBeenCalledWith(
        "msg-1",
        "key-zip",
        undefined,
        { download: true },
      ),
    );
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(zipBlob, "bundle.zip"));

    expect(mocks.reviewImport).not.toHaveBeenCalled();
  });
});
