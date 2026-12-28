import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getNoticeEmailRecipientsMock,
  previewNoticeEmailMock,
  sendNoticeEmailMock,
} = vi.hoisted(() => ({
  getNoticeEmailRecipientsMock: vi.fn(),
  previewNoticeEmailMock: vi.fn(),
  sendNoticeEmailMock: vi.fn(),
}));

vi.mock("@/lib/api/notices", () => ({
  getNoticeEmailRecipients: getNoticeEmailRecipientsMock,
  previewNoticeEmail: previewNoticeEmailMock,
  sendNoticeEmail: sendNoticeEmailMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { SendNoticeEmailDialog } from "@/components/notices/SendNoticeEmailDialog";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("SendNoticeEmailDialog (U-8/U-9)", () => {
  beforeEach(() => {
    getNoticeEmailRecipientsMock.mockReset();
    previewNoticeEmailMock.mockReset();
    sendNoticeEmailMock.mockReset();
  });

  it("loads suggested recipients, enforces preview before send, and invalidates preview on edit", async () => {
    getNoticeEmailRecipientsMock.mockResolvedValue({
      notice_id: "notice-1",
      default_subject: "Legal Notice: Rent Arrears",
      default_body: "Please find attached the legal notice.",
      has_file: true,
      filename: "Demand_Notice.pdf",
      recipients: [
        {
          email: "rohan@client.example",
          name: "Rohan Verma",
          source: "matter_client",
          matter_id: "matter-1",
          matter_title: "Rent Recovery",
          client_id: "client-1",
        },
      ],
    });
    previewNoticeEmailMock.mockResolvedValue({
      notice_id: "notice-1",
      source_kind: "standalone",
      recipient_email: "rohan@client.example",
      recipient_name: "Rohan Verma",
      subject: "Legal Notice: Rent Arrears",
      body: "Please find attached the legal notice.",
      include_attachment: true,
      attachment_filename: "Demand_Notice.pdf",
      attachment_size_bytes: 2048,
      matter_id: "matter-1",
      preview_token: "signed-preview-token-1234567890",
      expires_at: "2026-12-28T16:00:00Z",
    });
    sendNoticeEmailMock.mockResolvedValue({
      notice_id: "notice-1",
      source_kind: "standalone",
      recipient_email: "rohan@client.example",
      recipient_name: "Rohan Verma",
      subject: "Legal Notice: Rent Arrears",
      status: "sent",
      communication_id: "comm-1",
      matter_id: "matter-1",
      attachment_filename: "Demand_Notice.pdf",
      provider_message_id: "sg-msg-1",
      sent_at: "2026-12-28T15:00:00Z",
      detail: "Notice email sent and logged in matter communications.",
    });

    const onSent = vi.fn();
    const user = userEvent.setup();
    render(
      withClient(
        <SendNoticeEmailDialog
          target={{
            id: "notice-1",
            subject: "Rent Arrears",
            matterId: "matter-1",
            hasFile: true,
            filename: "Demand_Notice.pdf",
          }}
          onOpenChange={vi.fn()}
          onSent={onSent}
        />,
      ),
    );

    expect(
      await screen.findByTestId("notice-email-recipient-chip-rohan@client.example"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("notice-email-recipient-input")).toHaveValue(
      "rohan@client.example",
    );
    expect(screen.queryByTestId("notice-email-confirm-send")).not.toBeInTheDocument();

    // Step 1: Preview email
    await user.click(screen.getByTestId("notice-email-preview-submit"));
    expect(await screen.findByTestId("notice-email-preview-card")).toBeInTheDocument();
    expect(screen.getByTestId("notice-email-confirm-send")).toBeEnabled();

    // Editing subject clears the stale preview and requires a fresh preview
    await user.type(screen.getByTestId("notice-email-subject-input"), " Urgent");
    expect(screen.queryByTestId("notice-email-preview-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("notice-email-preview-submit")).toBeInTheDocument();

    // Step 2: Re-preview and confirm send
    await user.click(screen.getByTestId("notice-email-preview-submit"));
    await screen.findByTestId("notice-email-confirm-send");
    await user.click(screen.getByTestId("notice-email-confirm-send"));

    await waitFor(() =>
      expect(screen.getByTestId("notice-email-sent-confirmation")).toBeInTheDocument(),
    );
    expect(sendNoticeEmailMock).toHaveBeenCalledWith(
      "notice-1",
      expect.objectContaining({
        recipient_email: "rohan@client.example",
        preview_token: "signed-preview-token-1234567890",
        include_attachment: true,
      }),
    );
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /View matter communications log/i })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/communications",
    );
  });
});
