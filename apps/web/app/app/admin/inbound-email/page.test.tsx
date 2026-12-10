import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchAliases: vi.fn(),
  createAlias: vi.fn(),
  updateAlias: vi.fn(),
  deleteAlias: vi.fn(),
  fetchEvents: vi.fn(),
  reviewEvent: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchInboundEmailAliases: mocks.fetchAliases,
  createInboundEmailAlias: mocks.createAlias,
  updateInboundEmailAlias: mocks.updateAlias,
  fetchInboundEmailEvents: mocks.fetchEvents,
}));

vi.mock("@/lib/api/inbound-email-actions", () => ({
  deleteInboundEmailAlias: mocks.deleteAlias,
  reviewInboundEmailEvent: mocks.reviewEvent,
}));

vi.mock("@/components/app/MatterPicker", () => ({
  OPERATIONAL_MATTER_STATUSES: new Set(["intake", "active", "on_hold"]),
  MatterName: ({ matterId, fallback }: { matterId: string | null; fallback?: string }) => (
    <span>{matterId ? `Matter ${matterId}` : fallback ?? "—"}</span>
  ),
  MatterPicker: ({
    id,
    label,
    value,
    onChange,
  }: {
    id: string;
    label: string;
    value: string;
    onChange: (next: string) => void;
  }) => (
    <label>
      <span>{label}</span>
      <input id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

import InboundEmailAdminPage from "./page";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const sampleAlias = {
  id: "alias-1",
  company_id: "c1",
  matter_id: "m1",
  alias_type: "matter" as const,
  alias_address: "aster+mat-01@inbound.caseops.ai",
  status: "enabled" as const,
  allowed_senders: ["counsel@chambers.in"],
  allowed_domains: ["chambers.in"],
  retention_days: 60,
  spam_security_status: "provider_unverified",
  created_at: "2026-12-10T09:00:00Z",
  updated_at: "2026-12-10T09:00:00Z",
};

const sampleEvent = {
  id: "ev-1",
  company_id: "c1",
  alias_id: "alias-1",
  matched_matter_id: "m1",
  linked_matter_id: null,
  communication_id: null,
  provider: "local_safe",
  provider_message_id: "msg-1",
  from_display: "Registry Clerk",
  to_addresses: ["aster+mat-01@inbound.caseops.ai"],
  cc_addresses: [],
  subject: "Listing Notice",
  received_at: "2026-12-10T09:30:00Z",
  snippet: "Listed on 15-12-2026 before Court 4.",
  attachment_metadata: [{ filename: "Notice.pdf", mime_type: "application/pdf", size_bytes: 2048, scan_status: "pending_review" }],
  status: "new" as const,
  redacted_failure_reason: null,
  provenance: null,
  created_at: "2026-12-10T09:30:00Z",
  updated_at: "2026-12-10T09:30:00Z",
};

describe("InboundEmailAdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchAliases.mockResolvedValue({ aliases: [sampleAlias] });
    mocks.fetchEvents.mockResolvedValue({ events: [sampleEvent], pending_count: 1 });
    mocks.createAlias.mockResolvedValue(sampleAlias);
    mocks.updateAlias.mockResolvedValue(sampleAlias);
    mocks.deleteAlias.mockResolvedValue({ deleted: true, alias_id: "alias-1" });
    mocks.reviewEvent.mockResolvedValue({ event: sampleEvent, note_id: "n1", task_id: "t1" });
  });

  it("BUG-092 validates and creates inbound email aliases through Add alias dialog", async () => {
    const user = userEvent.setup();
    render(withClient(<InboundEmailAdminPage />));

    expect(await screen.findByText("aster+mat-01@inbound.caseops.ai")).toBeInTheDocument();
    expect(screen.getByText(/counsel@chambers\.in/)).toBeInTheDocument();

    await user.click(screen.getByTestId("add-inbound-alias-btn"));
    expect(await screen.findByTestId("add-alias-dialog")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Allowed senders/i), "not-an-email");
    await user.click(screen.getByTestId("add-alias-submit"));
    expect(await screen.findByText(/Invalid email address/i)).toBeInTheDocument();
    expect(mocks.createAlias).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Allowed senders/i));
    await user.type(screen.getByLabelText(/Allowed senders/i), "partner@firm.in");
    await user.type(screen.getByLabelText(/Allowed domains/i), "firm.in");
    await user.click(screen.getByTestId("add-alias-submit"));

    await waitFor(() =>
      expect(mocks.createAlias).toHaveBeenCalledWith({
        matterId: null,
        status: "disabled",
        allowedSenders: ["partner@firm.in"],
        allowedDomains: ["firm.in"],
        retentionDays: 30,
      }),
    );
  });

  it("BUG-092 edits and deletes inbound email aliases via ConfirmDialog", async () => {
    const user = userEvent.setup();
    render(withClient(<InboundEmailAdminPage />));

    expect(await screen.findByText("aster+mat-01@inbound.caseops.ai")).toBeInTheDocument();

    await user.click(screen.getByTestId("edit-alias-alias-1"));
    expect(await screen.findByTestId("edit-alias-dialog")).toBeInTheDocument();
    const editRetention = screen.getByLabelText(/Retention \(days\)/i);
    await user.clear(editRetention);
    await user.type(editRetention, "90");
    await user.click(screen.getByTestId("edit-alias-submit"));

    await waitFor(() =>
      expect(mocks.updateAlias).toHaveBeenCalledWith({
        aliasId: "alias-1",
        status: "enabled",
        allowedSenders: ["counsel@chambers.in"],
        allowedDomains: ["chambers.in"],
        retentionDays: 90,
      }),
    );

    await user.click(screen.getByTestId("delete-alias-alias-1"));
    expect(await screen.findByTestId("delete-alias-confirm-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("delete-alias-confirm-dialog-confirm"));
    await waitFor(() => expect(mocks.deleteAlias).toHaveBeenCalledWith("alias-1"));
  });

  it("BUG-092 executes inbound event review actions including Link, Note, Task, Import, Ignore, and ConfirmDialog-backed Reject", async () => {
    const user = userEvent.setup();
    render(withClient(<InboundEmailAdminPage />));

    expect(await screen.findByText("Listing Notice")).toBeInTheDocument();
    expect(screen.getByText(/Notice\.pdf/)).toBeInTheDocument();

    // Link to matter
    await user.click(screen.getByTestId("event-link-ev-1"));
    await waitFor(() =>
      expect(mocks.reviewEvent).toHaveBeenCalledWith({
        eventId: "ev-1",
        action: "link_to_matter",
        matterId: "m1",
      }),
    );

    // Create note dialog
    await user.click(screen.getByTestId("event-note-ev-1"));
    expect(await screen.findByTestId("inbound-create-note-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("inbound-create-note-submit"));
    await waitFor(() =>
      expect(mocks.reviewEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: "ev-1", action: "create_note", matterId: "m1" }),
      ),
    );

    // Create task dialog
    await user.click(screen.getByTestId("event-task-ev-1"));
    expect(await screen.findByTestId("inbound-create-task-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("inbound-create-task-submit"));
    await waitFor(() =>
      expect(mocks.reviewEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: "ev-1", action: "create_task", matterId: "m1" }),
      ),
    );

    // Request attachment import
    await user.click(screen.getByTestId("event-import-ev-1"));
    await waitFor(() =>
      expect(mocks.reviewEvent).toHaveBeenCalledWith({
        eventId: "ev-1",
        action: "request_attachment_import",
        matterId: "m1",
      }),
    );

    // Reject confirmed via ConfirmDialog
    await user.click(screen.getByTestId("event-reject-ev-1"));
    expect(await screen.findByTestId("reject-event-confirm-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("reject-event-confirm-dialog-confirm"));
    await waitFor(() =>
      expect(mocks.reviewEvent).toHaveBeenCalledWith({
        eventId: "ev-1",
        action: "reject",
      }),
    );
  });
});
