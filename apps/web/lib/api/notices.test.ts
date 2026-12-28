import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiDownloadRequestMock, apiRequestMock } = vi.hoisted(() => ({
  apiDownloadRequestMock: vi.fn(),
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiDownloadRequest: apiDownloadRequestMock,
  apiRequest: apiRequestMock,
}));

import {
  createNotice,
  downloadNoticeFile,
  getNotice,
  getNoticeEmailRecipients,
  listNotices,
  listNoticeOwners,
  previewNoticeEmail,
  sendNoticeEmail,
  updateNotice,
  uploadNoticeFile,
} from "@/lib/api/notices";

describe("notices API client", () => {
  beforeEach(() => {
    apiDownloadRequestMock.mockReset();
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ id: "notice-1" });
  });

  it("serializes every supported unified-list filter", async () => {
    await listNotices({
      limit: 50,
      cursor: "next page",
      query: "tax demand",
      direction: "received",
      status: "Open",
      matter_id: "matter-1",
      owner_membership_id: "owner-1",
      due_from: "2026-07-01",
      due_to: "2026-07-31",
    });

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/notices/?limit=50&cursor=next+page&query=tax+demand&direction=received&status=Open&matter_id=matter-1&owner_membership_id=owner-1&due_from=2026-07-01&due_to=2026-07-31",
    );
  });

  it("forwards cancellation to a notice register request", async () => {
    const controller = new AbortController();

    await listNotices(
      { direction: "sent", limit: 100 },
      { signal: controller.signal },
    );

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/notices/?direction=sent&limit=100",
      { signal: controller.signal },
    );
  });

  it("uses JSON POST and PATCH without routing through matter attachments", async () => {
    const createInput = {
      direction: "sent" as const,
      subject: "Response",
      status: "Open",
      owner_membership_id: null,
      matter_ids: ["matter-1", "matter-2"],
    };
    await createNotice(createInput);
    await updateNotice("notice/unsafe", {
      status: "Closed",
      matter_ids: [],
      expected_updated_at: "2026-07-15T09:00:00Z",
    });

    expect(apiRequestMock).toHaveBeenNthCalledWith(1, "/api/notices/", {
      method: "POST",
      body: createInput,
    });
    expect(apiRequestMock).toHaveBeenNthCalledWith(
      2,
      "/api/notices/notice%2Funsafe",
      {
        method: "PATCH",
        body: {
          status: "Closed",
          matter_ids: [],
          expected_updated_at: "2026-07-15T09:00:00Z",
        },
      },
    );
  });

  it("uploads the optional file as multipart after a notice id exists", async () => {
    const file = new File(["notice"], "notice.pdf", {
      type: "application/pdf",
    });
    await uploadNoticeFile("notice-1", file, "2026-07-15T10:00:00Z");

    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    const [path, init] = apiRequestMock.mock.calls[0] as [
      string,
      { method: string; body: FormData },
    ];
    expect(path).toBe("/api/notices/notice-1/file");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.body.get("file")).toBe(file);
    expect(init.body.get("expected_updated_at")).toBe("2026-07-15T10:00:00Z");
  });

  it("reads one standalone notice for stale-form recovery", async () => {
    await getNotice("notice/unsafe");

    expect(apiRequestMock).toHaveBeenCalledWith("/api/notices/notice%2Funsafe");
  });

  it("uses the notice-scoped owner directory instead of the employee-admin API", async () => {
    await listNoticeOwners();

    expect(apiRequestMock).toHaveBeenCalledWith("/api/notices/owners");
  });

  it("downloads through the shared authenticated binary transport", async () => {
    const createObjectUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:notice");
    const revokeObjectUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    apiDownloadRequestMock.mockResolvedValue({
      blob: new Blob(["notice bytes"], { type: "text/plain;charset=utf-8" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="server-name.txt"',
      }),
      status: 200,
    });

    await downloadNoticeFile("notice/unsafe", "fallback.txt");

    expect(apiDownloadRequestMock).toHaveBeenCalledWith(
      "/api/notices/notice%2Funsafe/download",
    );
    const downloadedBlob = createObjectUrl.mock.calls[0]?.[0] as Blob | undefined;
    expect(downloadedBlob).toBeDefined();
    expect(downloadedBlob).toMatchObject({
      size: 12,
      type: "text/plain;charset=utf-8",
    });
    expect(await downloadedBlob?.text()).toBe("notice bytes");
    expect(click).toHaveBeenCalledTimes(1);

    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
    click.mockRestore();
  });

  it("never saves a notice without a file extension (Bug-006 sweep)", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:notice");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const saved: { name: string; attached: boolean }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, attached: document.body.contains(this) });
    });
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const respond = (type: string, disposition?: string) => apiDownloadRequestMock.mockResolvedValueOnce({
      blob: new Blob(["notice bytes"], { type }),
      headers: new Headers(disposition ? { "content-disposition": disposition } : {}),
      status: 200,
    });

    respond("application/pdf");
    await downloadNoticeFile("n-1");
    respond(docx);
    await downloadNoticeFile("n-2", "notice-document");
    respond("application/pdf", "attachment; filename=\"a.pdf\"; filename*=UTF-8''%E0%A4%A8%E0%A5%8B%E0%A4%9F%E0%A4%BF%E0%A4%B8.pdf");
    await downloadNoticeFile("n-3", "notice-document");

    expect(saved).toEqual([
      { name: "notice-document.pdf", attached: true },
      { name: "notice-document.docx", attached: true },
      { name: "नोटिस.pdf", attached: true },
    ]);
    click.mockRestore();
    vi.restoreAllMocks();
  });

  it("calls audited notice email recipient, preview, and send endpoints", async () => {
    await getNoticeEmailRecipients("notice/1");
    await previewNoticeEmail("notice/1", {
      recipient_email: "client@example.com",
      recipient_name: "Client",
      subject: "Demand Notice",
      body: "Body",
      include_attachment: true,
      matter_id: "m-1",
      client_id: "c-1",
    });
    await sendNoticeEmail("notice/1", {
      recipient_email: "client@example.com",
      recipient_name: "Client",
      subject: "Demand Notice",
      body: "Body",
      include_attachment: true,
      matter_id: "m-1",
      client_id: "c-1",
      preview_token: "signed-tok",
    });

    expect(apiRequestMock).toHaveBeenNthCalledWith(
      1,
      "/api/notices/notice%2F1/email-recipients",
    );
    expect(apiRequestMock).toHaveBeenNthCalledWith(
      2,
      "/api/notices/notice%2F1/preview-email",
      expect.objectContaining({ method: "POST" }),
    );
    expect(apiRequestMock).toHaveBeenNthCalledWith(
      3,
      "/api/notices/notice%2F1/send-email",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
