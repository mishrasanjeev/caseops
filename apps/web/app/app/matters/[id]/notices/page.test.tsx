import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NoticeRecord } from "@/lib/api/notices";
import { todayLocalDateInput } from "@/lib/dates";

const {
  uploadMock,
  updateMock,
  listNoticesMock,
  updateNoticeMock,
  fetchNoticeSummaryMock,
  downloadNoticeFileMock,
  useCapabilityMock,
  workspaceData,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  uploadMock: vi.fn(),
  updateMock: vi.fn(),
  listNoticesMock: vi.fn(),
  updateNoticeMock: vi.fn(),
  fetchNoticeSummaryMock: vi.fn(),
  downloadNoticeFileMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  workspaceData: {
    current: {
      matter: { id: "m1", matter_code: "N-1", title: "Notice Matter", status: "active" },
      hearings: [],
      attachments: [],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown,
  },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceData.current }),
}));

vi.mock("@/lib/api/endpoints", () => ({
  uploadMatterAttachment: uploadMock,
  updateMatterAttachmentMetadata: updateMock,
}));

vi.mock("@/lib/api/notices", () => ({
  listNotices: listNoticesMock,
  updateNotice: updateNoticeMock,
  fetchNoticeSummary: fetchNoticeSummaryMock,
  downloadNoticeFile: downloadNoticeFileMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import MatterNoticesPage from "@/app/app/matters/[id]/notices/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// Upload tests query only inside their own render container. If a test ever
// overruns its deadline, cleanup() empties that container and the abandoned
// user flow fails on its next query instead of driving the next test's page.
function renderUploadPage() {
  const view = render(withClient(<MatterNoticesPage />));
  return within(view.container);
}

// One paste per field: the field still receives focus and a real input event,
// but the page re-renders once per field instead of once per character.
async function enterText(user: UserEvent, field: HTMLElement, value: string) {
  await user.click(field);
  await user.paste(value);
  const expected =
    field.getAttribute("data-date-input") === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value.slice(8, 10)}-${value.slice(5, 7)}-${value.slice(0, 4)}`
      : value;
  expect(field).toHaveDisplayValue(expected);
}

const REPLY_FILTERS = [
  "", "reply_pending", "reply_sent", "reply_overdue", "reply_due_today",
  "reply_due_in_days", "not_required",
] as const;

function filterNotice(id: string, overrides: Partial<NoticeRecord> = {}): NoticeRecord {
  return {
    id, source_kind: "standalone", read_only: false, direction: "received",
    subject: "GST demand notice", type: null, mode: null, authority: null,
    received_from: null, summary: null, response: null, remarks: null,
    internal_spoc: null, internal_remarks: null, status: "Open", department: null,
    owner_membership_id: null, owner_name: null, owner_email: null,
    received_on: todayLocalDateInput(), sent_on: null, reply_due_on: null,
    reply_required: true, reply_sent: false, reply_sent_on: null,
    amount_minor: null, dispute_amount_minor: null, recovered_amount_minor: null,
    currency: "INR", counsel_engaged: null,
    matter_links: [{ matter_id: "m1", matter_code: "N-1", matter_title: "Notice Matter" }],
    filename: null, has_file: false, content_type: null, size_bytes: null,
    created_at: "2026-10-15T07:00:00Z", updated_at: "2026-10-15T07:00:00Z",
    ...overrides,
  };
}

describe("MatterNoticesPage", () => {
  beforeEach(() => {
    uploadMock.mockReset();
    updateMock.mockReset();
    listNoticesMock.mockReset();
    updateNoticeMock.mockReset();
    fetchNoticeSummaryMock.mockReset();
    downloadNoticeFileMock.mockReset();
    listNoticesMock.mockResolvedValue({ notices: [], total: 0 });
    updateNoticeMock.mockResolvedValue({});
    fetchNoticeSummaryMock.mockResolvedValue({
      received_count: 0,
      sent_count: 0,
      pending_reply_count: 0,
      overdue_reply_count: 0,
      due_today_reply_count: 0,
      due_this_week_reply_count: 0,
      statuses: [],
    });
    downloadNoticeFileMock.mockResolvedValue(undefined);
    useCapabilityMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    workspaceData.current = {
      ...(workspaceData.current as object),
      attachments: [],
    };
  });

  it.each(
    (["local", "linked-global"] as const).flatMap((source) =>
      REPLY_FILTERS.map((replyFilter) => ({ source, replyFilter })),
    ),
  )("keeps shared search but ignores $source reply filter '$replyFilter' on Sent", async ({ source, replyFilter }) => {
    useCapabilityMock.mockImplementation(() => false);
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + (replyFilter === "reply_overdue" ? -1
      : replyFilter === "reply_due_in_days" ? 2 : 0));
    const matching = filterNotice("received-match", {
      reply_required: replyFilter !== "not_required",
      reply_sent: !replyFilter || replyFilter === "reply_sent",
      reply_due_on: ["reply_overdue", "reply_due_today", "reply_due_in_days"].includes(replyFilter)
        ? todayLocalDateInput(dueDate) : null,
      reply_sent_on: !replyFilter || replyFilter === "reply_sent" ? todayLocalDateInput() : null,
    });
    const excluded = filterNotice("received-excluded", {
      subject: "GST unrelated notice", reply_required: !matching.reply_required,
    });
    const sent = filterNotice("sent", {
      direction: "sent", subject: "Payment recovery notice", received_on: null,
      sent_on: todayLocalDateInput(), reply_required: false,
    });
    const records = [matching, excluded, sent];
    if (source === "local") {
      workspaceData.current = {
        ...(workspaceData.current as object),
        attachments: records.map((notice) => ({
          id: notice.id, document_type: "notice", notice_document_role: "notice",
          original_filename: `${notice.id}.txt`, notice_direction: notice.direction,
          notice_subject: notice.subject, notice_received_on: notice.received_on,
          notice_sent_on: notice.sent_on, notice_reply_due_on: notice.reply_due_on,
          notice_reply_required: notice.reply_required, notice_reply_sent: notice.reply_sent,
          notice_reply_sent_on: notice.reply_sent_on,
          notice_reply_days_remaining: notice === matching && notice.reply_due_on
            ? replyFilter === "reply_overdue" ? -1 : replyFilter === "reply_due_in_days" ? 2 : 0 : null,
          notice_reply_status: notice === matching ? replyFilter || "reply_sent"
            : notice === excluded ? matching.reply_required ? "not_required" : "reply_pending" : null,
          created_at: notice.created_at,
        })),
      };
    } else {
      listNoticesMock.mockResolvedValue({ notices: records, total: records.length, next_cursor: null });
    }
    const user = userEvent.setup();
    const page = renderUploadPage();
    const rows = () => page.queryAllByTestId(source === "local" ? "matter-notice-row" : /^matter-global-notice-/);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const query = page.getByTestId("notice-filter-query");
    const reply = page.getByTestId("notice-filter-reply-status");
    expect(within(reply).getAllByRole("option").map((option) => (option as HTMLOptionElement).value))
      .toEqual(REPLY_FILTERS);
    await enterText(user, query, "GST");
    await user.selectOptions(reply, replyFilter);
    expect(rows()).toHaveLength(replyFilter ? 1 : 2);
    expect(rows()[0]).toHaveTextContent("GST demand notice");

    await user.click(page.getByTestId("notice-sent-tab"));
    expect(query).toHaveValue("GST");
    expect(reply).toBeDisabled();
    expect(reply).toHaveValue(replyFilter);
    expect(rows()).toHaveLength(0);
    await user.clear(query);
    expect(reply).toHaveValue(replyFilter);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("Payment recovery notice");
    await enterText(user, query, "Payment");
    expect(rows()).toHaveLength(1);
    await user.clear(query);
    await enterText(user, query, "Unrelated search");
    expect(rows()).toHaveLength(0);
    await user.clear(query);

    await user.click(page.getByTestId("notice-received-tab"));
    expect(reply).toBeEnabled();
    expect(reply).toHaveValue(replyFilter);
    expect(rows()).toHaveLength(replyFilter ? 1 : 2);
    expect(rows()[0]).toHaveTextContent("GST demand notice");
    if (replyFilter) expect(rows()[0]).not.toHaveTextContent("GST unrelated notice");
  });

  it("lists received notices with reply tracking and related documents", () => {
    useCapabilityMock.mockImplementation(() => false);
    workspaceData.current = {
      ...(workspaceData.current as object),
      attachments: [
        {
          id: "notice-1",
          original_filename: "Demand notice.pdf",
          filename: "demand-notice.pdf",
          mime_type: "application/pdf",
          size_bytes: 2048,
          processing_status: "indexed",
          document_type: "notice",
          lifecycle_stage: "initiation",
          document_date: "2026-07-01",
          notice_direction: "received",
          notice_document_role: "notice",
          notice_type: "Legal demand",
          notice_authority: "Delhi Police",
          notice_received_from: "Opposing counsel",
          notice_source: "Opposing counsel",
          notice_subject: "Demand notice",
          notice_received_on: "2026-07-01",
          notice_summary: "Prepare reply by Friday.",
          notice_status: "Open",
          notice_department: "Finance",
          notice_internal_spoc: "Asha Mehta",
          notice_reply_due_on: "2026-07-04",
          notice_reply_required: true,
          notice_reply_sent: false,
          notice_reply_status: "reply_overdue",
          notice_reply_days_remaining: -2,
          notice_reminder_offsets: [7, 3, 1],
          sequence_index: 1,
          created_at: "2026-07-01T10:00:00Z",
        },
        {
          id: "reply-1",
          original_filename: "Reply notice.pdf",
          filename: "reply-notice.pdf",
          mime_type: "application/pdf",
          size_bytes: 1024,
          processing_status: "indexed",
          document_type: "notice",
          notice_direction: "received",
          notice_document_role: "reply",
          notice_parent_attachment_id: "notice-1",
          document_date: "2026-07-03",
          created_at: "2026-07-03T10:00:00Z",
        },
        {
          id: "order-1",
          original_filename: "Order.pdf",
          filename: "order.pdf",
          mime_type: "application/pdf",
          size_bytes: 1024,
          processing_status: "indexed",
          document_type: "order_judgment",
          lifecycle_stage: "orders",
          created_at: "2026-07-01T11:00:00Z",
        },
      ],
    };

    render(withClient(<MatterNoticesPage />));

    expect(screen.getByRole("heading", { name: "Notices" })).toBeInTheDocument();
    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Demand notice",
    );
    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Reply Overdue",
    );
    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Delhi Police",
    );
    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Finance",
    );
    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Reply notice.pdf",
    );
    expect(screen.queryByText("Order.pdf")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("matter-notice-row")).toHaveLength(1);
  });

  it("shows notice amounts to the exact paisa near the top of the safe-integer range", async () => {
    useCapabilityMock.mockImplementation(() => false);
    const base = {
      mime_type: "application/pdf", size_bytes: 2048, processing_status: "indexed",
      document_type: "notice", notice_document_role: "notice", notice_status: "Open",
      notice_currency: "INR", created_at: "2026-07-01T10:00:00Z",
    };
    workspaceData.current = {
      ...(workspaceData.current as object),
      attachments: [
        {
          ...base, id: "notice-large", original_filename: "Large demand.pdf",
          filename: "large-demand.pdf", notice_direction: "received",
          notice_subject: "Large demand", notice_amount_minor: 9_007_199_254_740_991,
        },
        {
          ...base, id: "notice-sent", original_filename: "Sent demand.pdf",
          filename: "sent-demand.pdf", notice_direction: "sent", notice_subject: "Sent demand",
          notice_dispute_amount_minor: 8_000_000_000_000_001,
          notice_recovered_amount_minor: 7_036_874_417_766_401,
        },
      ],
    };

    const user = userEvent.setup();
    render(withClient(<MatterNoticesPage />));

    expect(screen.getByTestId("matter-notice-row")).toHaveTextContent(
      "Amount: ₹9,00,71,99,25,47,409.91",
    );
    await user.click(screen.getByTestId("notice-sent-tab"));
    const sent = screen.getByTestId("matter-notice-row");
    expect(sent).toHaveTextContent("Amount: ₹8,00,00,00,00,00,000.01");
    expect(sent).toHaveTextContent("Recovered: ₹7,03,68,74,41,77,664.01");
  });

  it("uploads a received notice with structured metadata", async () => {
    useCapabilityMock.mockImplementation((capability: string) =>
      ["documents:upload", "documents:manage"].includes(capability),
    );
    uploadMock.mockResolvedValue({ id: "notice-2" });
    const user = userEvent.setup();
    const page = renderUploadPage();

    await user.selectOptions(page.getByTestId("matter-notice-type"), "Legal demand");
    await enterText(user, page.getByTestId("matter-notice-department"), "Finance");
    await enterText(user, page.getByTestId("matter-notice-subject"), "Lease default notice");
    await enterText(user, page.getByTestId("matter-notice-authority"), "Rent Controller");
    await enterText(user, page.getByTestId("matter-notice-internal-spoc"), "Asha Mehta");
    await enterText(user, page.getByTestId("matter-notice-received-on"), "2026-07-03");
    await user.selectOptions(page.getByTestId("matter-notice-mode"), "Email");
    await enterText(user, page.getByTestId("matter-notice-source"), "Client");
    await enterText(user, page.getByTestId("matter-notice-amount"), "12500");
    await enterText(user, page.getByTestId("matter-notice-reply-due-on"), "2026-07-10");
    await enterText(
      user,
      page.getByTestId("matter-notice-summary"),
      "Lease arrears disputed by client.",
    );
    await enterText(
      user,
      page.getByTestId("matter-notice-response"),
      "Send response denying default.",
    );
    await enterText(user, page.getByTestId("matter-notice-remarks"), "Urgent.");
    await enterText(
      user,
      page.getByTestId("matter-notice-internal-remarks"),
      "Check ledger.",
    );
    const file = new File(["notice body"], "legal-notice.txt", {
      type: "text/plain",
    });
    await user.upload(page.getByTestId("matter-notice-file-input"), file);
    // Choosing a file no longer uploads; the form submits only once complete.
    expect(uploadMock).not.toHaveBeenCalled();
    await user.click(page.getByTestId("matter-notice-upload"));

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("Notice received uploaded.");
    });
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(uploadMock.mock.calls[0]).toEqual([
      {
        matterId: "m1",
        file,
        documentType: "notice",
        lifecycleStage: "initiation",
        documentDate: "2026-07-03",
        noticeDirection: "received",
        noticeDocumentRole: "notice",
        noticeType: "Legal demand",
        noticeMode: "Email",
        noticeSource: "Client",
        noticeSubject: "Lease default notice",
        noticeReceivedOn: "2026-07-03",
        noticeResponse: "Send response denying default.",
        noticeAuthority: "Rent Controller",
        noticeReceivedFrom: "Client",
        noticeSummary: "Lease arrears disputed by client.",
        noticeRemarks: "Urgent.",
        noticeStatus: "Open",
        noticeDepartment: "Finance",
        noticeInternalSpoc: "Asha Mehta",
        noticeInternalRemarks: "Check ledger.",
        noticeAmountMinor: 1250000,
        noticeDisputeAmountMinor: null,
        noticeRecoveredAmountMinor: null,
        noticeCurrency: "INR",
        noticeReplyDueOn: "2026-07-10",
        noticeReplyRequired: true,
        noticeReplySent: false,
        noticeReplySentOn: null,
        noticeSentOn: null,
        noticeCounselEngaged: null,
        sequenceIndex: null,
        linkedCourtOrderId: null,
        hearingId: null,
        allowDuplicate: false,
      },
    ]);
    expect(toastError).not.toHaveBeenCalled();
    // The settled upload resets the draft, so nothing is left in flight.
    await waitFor(() => {
      expect(page.getByTestId("matter-notice-subject")).toHaveDisplayValue("");
    });
  });

  it("uploads a sent notice from the sent tab", async () => {
    useCapabilityMock.mockImplementation((capability: string) =>
      ["documents:upload", "documents:manage"].includes(capability),
    );
    uploadMock.mockResolvedValue({ id: "sent-1" });
    const user = userEvent.setup();
    const page = renderUploadPage();

    await user.click(page.getByTestId("notice-sent-tab"));
    await enterText(user, page.getByTestId("matter-notice-sent-on"), "2026-07-04");
    await user.selectOptions(page.getByTestId("matter-notice-type"), "Recovery notice");
    await user.selectOptions(page.getByTestId("matter-notice-status"), "Dispatched");
    await enterText(user, page.getByTestId("matter-notice-subject"), "Payment notice");
    await enterText(user, page.getByTestId("matter-notice-counsel"), "Rao & Co.");
    await enterText(user, page.getByTestId("matter-notice-dispute-amount"), "15000");
    await enterText(user, page.getByTestId("matter-notice-recovered-amount"), "2500");
    const file = new File(["sent notice"], "sent-notice.txt", {
      type: "text/plain",
    });
    await user.upload(page.getByTestId("matter-notice-file-input"), file);
    // Choosing a file no longer uploads; the form submits only once complete.
    expect(uploadMock).not.toHaveBeenCalled();
    await user.click(page.getByTestId("matter-notice-upload"));

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("Notice sent uploaded.");
    });
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(uploadMock.mock.calls[0]).toEqual([
      {
        matterId: "m1",
        file,
        documentType: "notice",
        lifecycleStage: "initiation",
        documentDate: "2026-07-04",
        noticeDirection: "sent",
        noticeDocumentRole: "notice",
        noticeType: "Recovery notice",
        noticeMode: null,
        noticeSource: null,
        noticeSubject: "Payment notice",
        noticeReceivedOn: null,
        noticeResponse: null,
        noticeAuthority: null,
        noticeReceivedFrom: null,
        noticeSummary: null,
        noticeRemarks: null,
        noticeStatus: "Dispatched",
        noticeDepartment: null,
        noticeInternalSpoc: null,
        noticeInternalRemarks: null,
        noticeAmountMinor: null,
        noticeDisputeAmountMinor: 1500000,
        noticeRecoveredAmountMinor: 250000,
        noticeCurrency: "INR",
        noticeReplyDueOn: null,
        noticeReplyRequired: false,
        noticeReplySent: false,
        noticeReplySentOn: null,
        noticeSentOn: "2026-07-04",
        noticeCounselEngaged: "Rao & Co.",
        sequenceIndex: null,
        linkedCourtOrderId: null,
        hearingId: null,
        allowDuplicate: false,
      },
    ]);
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(page.getByTestId("matter-notice-subject")).toHaveDisplayValue("");
    });
  });

  it("shows a linked standalone notice without duplicating it as a matter attachment", async () => {
    useCapabilityMock.mockImplementation(() => false);
    const firstNotice = {
      id: "global-1",
      source_kind: "standalone",
      read_only: false,
      direction: "received",
      subject: "Global regulator notice",
      type: "Regulatory",
      status: "Open",
      authority: "Regulator",
      received_from: "Portal",
      department: "Compliance",
      mode: "Portal",
      owner_membership_id: null,
      owner_name: null,
      owner_email: null,
      received_on: "2026-07-15",
      sent_on: null,
      reply_due_on: "2026-07-20",
      reply_required: true,
      reply_sent: false,
      reply_sent_on: null,
      summary: "Linked once from the global register.",
      remarks: null,
      response: null,
      internal_spoc: null,
      internal_remarks: null,
      counsel_engaged: null,
      currency: "INR",
      amount_minor: null,
      dispute_amount_minor: null,
      recovered_amount_minor: null,
      matter_links: [
        { matter_id: "m1", matter_code: "N-1", matter_title: "Notice Matter" },
      ],
      filename: "regulator.txt",
      has_file: true,
      content_type: "text/plain",
      size_bytes: 20,
      created_at: "2026-07-15T10:00:00Z",
      updated_at: "2026-07-15T10:00:00Z",
    };
    const firstPageNotices = Array.from({ length: 50 }, (_, index) =>
      index === 0
        ? firstNotice
        : {
            ...firstNotice,
            id: `global-${index + 1}`,
            subject: `Linked notice ${index + 1}`,
            filename: null,
            has_file: false,
          },
    );
    listNoticesMock.mockImplementation(async ({ cursor }: { cursor: string | null }) => {
      if (cursor === "matter-notices-page-2") {
        return {
          notices: [
            {
              ...firstNotice,
              id: "global-51",
              subject: "Later linked notice",
              filename: null,
              has_file: false,
            },
          ],
          total: null,
          // A bad/repeated backend cursor must not create an infinite loop.
          next_cursor: "matter-notices-page-2",
        };
      }
      return {
        notices: firstPageNotices,
        total: 51,
        next_cursor: "matter-notices-page-2",
      };
    });
    render(withClient(<MatterNoticesPage />));

    expect(await screen.findByTestId("linked-global-notices")).toHaveTextContent(
      "Global regulator notice",
    );
    // Bounded initial read: page 1 only (limit 50, include_total true), no while(true) drain.
    expect(screen.queryByText("Later linked notice")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^matter-global-notice-/)).toHaveLength(50);
    expect(screen.queryByTestId("matter-notice-row")).not.toBeInTheDocument();
    expect(listNoticesMock).toHaveBeenCalledTimes(1);
    expect(listNoticesMock).toHaveBeenNthCalledWith(
      1,
      {
        matter_id: "m1",
        direction: "received",
        source_kind: "standalone",
        query: undefined,
        status: undefined,
        reply_status: undefined,
        authority: undefined,
        department: undefined,
        due_from: undefined,
        due_to: undefined,
        limit: 50,
        cursor: null,
        include_total: true,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const loadMoreButton = screen.getByRole("button", { name: "Load more linked notices" });
    await userEvent.click(loadMoreButton);

    expect(await screen.findByText("Later linked notice")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^matter-global-notice-/)).toHaveLength(51);
    expect(listNoticesMock).toHaveBeenNthCalledWith(
      2,
      {
        matter_id: "m1",
        direction: "received",
        source_kind: "standalone",
        query: undefined,
        status: undefined,
        reply_status: undefined,
        authority: undefined,
        department: undefined,
        due_from: undefined,
        due_to: undefined,
        limit: 50,
        cursor: "matter-notices-page-2",
        include_total: false,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(listNoticesMock).toHaveBeenCalledTimes(2);
    // Repeated cursor is ignored so Load more stops instead of looping.
    expect(
      screen.queryByRole("button", { name: "Load more linked notices" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Download linked regulator.txt" }),
    );
    expect(downloadNoticeFileMock).toHaveBeenCalledWith(
      "global-1",
      "regulator.txt",
    );
  });

  it("BUG-029 & BUG-030: wraps notice lists in hidden-scroll containers and opens prefilled Manage notice and links modal updating via PATCH /api/notices/{id}", async () => {
    useCapabilityMock.mockImplementation((capability: string) =>
      ["documents:upload", "documents:manage"].includes(capability),
    );
    const standalone = filterNotice("global-edit-1", {
      subject: "GST Demand Notice 2026",
      type: "Tax / GST notice",
      mode: "Email",
      status: "Open",
      authority: "GST Commissioner",
      received_on: "2026-07-10",
      reply_due_on: "2026-07-25",
      updated_at: "2026-07-10T10:00:00Z",
    });
    listNoticesMock.mockResolvedValue({
      notices: [standalone],
      total: 1,
      next_cursor: null,
    });
    updateNoticeMock.mockResolvedValue({
      ...standalone,
      subject: "Updated GST Demand Notice",
      status: "Replied",
    });

    const user = userEvent.setup();
    const page = renderUploadPage();

    expect(await page.findByTestId("matter-global-notice-global-edit-1")).toBeInTheDocument();
    expect(page.getByTestId("notices-scroll-global-received")).toHaveClass(
      "max-h-[26rem]",
      "overflow-y-auto",
      "overscroll-contain",
      "scrollbar-none",
    );
    // No broken Manage link redirecting to /documents
    expect(page.queryByRole("link", { name: /^Manage$/ })).not.toBeInTheDocument();

    await user.click(page.getByTestId("manage-notice-btn-global-edit-1"));
    const dialog = await screen.findByTestId("manage-notice-dialog");
    const subjectField = within(dialog).getByTestId("edit-notice-subject");
    expect(subjectField).toHaveDisplayValue("GST Demand Notice 2026");
    await user.clear(subjectField);
    await enterText(user, subjectField, "Updated GST Demand Notice");
    await user.selectOptions(within(dialog).getByTestId("edit-notice-status"), "Replied");
    await user.click(within(dialog).getByTestId("edit-notice-submit"));

    await waitFor(() =>
      expect(updateNoticeMock).toHaveBeenCalledWith(
        "global-edit-1",
        expect.objectContaining({
          expected_updated_at: "2026-07-10T10:00:00Z",
          subject: "Updated GST Demand Notice",
          status: "Replied",
        }),
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Notice updated.");
  });

  it("keeps summary cards and tab badges anchored to server aggregates across pagination, filters, and tab switches", async () => {
    useCapabilityMock.mockImplementation(() => false);
    const user = userEvent.setup();
    fetchNoticeSummaryMock.mockResolvedValue({
      received_count: 55,
      sent_count: 12,
      pending_reply_count: 4,
      overdue_reply_count: 1,
      due_today_reply_count: 1,
      due_this_week_reply_count: 2,
      statuses: ["Escalated", "Open"],
    });
    // Page 1 only has a single non-pending received notice; all pending/overdue rows live on page 2+.
    listNoticesMock.mockResolvedValue({
      notices: [
        filterNotice("page-1-notice", {
          reply_required: false,
          reply_sent: false,
          status: "Open",
        }),
      ],
      total: 55,
      next_cursor: "cursor-page-2",
    });

    render(withClient(<MatterNoticesPage />));

    await waitFor(() => {
      expect(screen.getByTestId("notice-received-tab")).toHaveTextContent("55");
      expect(screen.getByTestId("notice-sent-tab")).toHaveTextContent("12");
    });

    expect(screen.getByText("Pending replies").closest("div")?.parentElement?.parentElement).toHaveTextContent("4");
    expect(screen.getByText("Overdue replies").closest("div")?.parentElement?.parentElement).toHaveTextContent("1");
    expect(screen.getByText("Due today").closest("div")?.parentElement?.parentElement).toHaveTextContent("1");
    expect(screen.getByText("Due this week").closest("div")?.parentElement?.parentElement).toHaveTextContent("2");
    // Status dropdown includes page-2 status from server summary.
    expect(screen.getByRole("option", { name: "Escalated" })).toBeInTheDocument();

    // Switching to Sent and typing a query filter must not alter server-owned summary cards or tab badges.
    await user.click(screen.getByTestId("notice-sent-tab"));
    await enterText(user, screen.getByTestId("notice-filter-query"), "nonexistent-filter");

    await waitFor(() => {
      expect(listNoticesMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          matter_id: "m1",
          direction: "sent",
          source_kind: "standalone",
          query: "nonexistent-filter",
        }),
        expect.anything(),
      );
    });
    expect(fetchNoticeSummaryMock).toHaveBeenCalledTimes(1);
    expect(fetchNoticeSummaryMock).toHaveBeenCalledWith(
      { matter_id: "m1", source_kind: "standalone" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByTestId("notice-received-tab")).toHaveTextContent("55");
    expect(screen.getByTestId("notice-sent-tab")).toHaveTextContent("12");
    expect(screen.getByText("Pending replies").closest("div")?.parentElement?.parentElement).toHaveTextContent("4");
    expect(screen.getByText("Overdue replies").closest("div")?.parentElement?.parentElement).toHaveTextContent("1");
    expect(screen.getByText("Due today").closest("div")?.parentElement?.parentElement).toHaveTextContent("1");
    expect(screen.getByText("Due this week").closest("div")?.parentElement?.parentElement).toHaveTextContent("2");
  });
});
