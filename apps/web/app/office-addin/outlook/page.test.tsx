import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fileEmail: vi.fn(),
  fetchManifest: vi.fn(),
  listMatters: vi.fn(),
  saveBlob: vi.fn(),
}));

vi.mock("@/lib/api/workflows-office-dms", () => ({
  fileOutlookEmailToMatter: mocks.fileEmail,
  fetchOfficeAddinManifestXml: mocks.fetchManifest,
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: mocks.listMatters,
}));

vi.mock("@/lib/download", () => ({
  saveBlob: mocks.saveBlob,
}));

import CaseOpsOutlookTaskpanePage from "./page";

describe("CaseOpsOutlookTaskpanePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as { Office?: unknown }).Office;
    mocks.listMatters.mockResolvedValue({ matters: [], next_cursor: null });
    mocks.fetchManifest.mockResolvedValue("<OfficeApp />");
    mocks.fileEmail.mockResolvedValue({
      matter_id: "mat-comm-2026-01",
      communication_id: "comm-101",
      matter_note_id: "note-202",
      filed_subject: "Urgent Cause List Notice",
      filed_at_dmy: "17-12-2026",
      extracted_deadlines: [
        {
          kind: "hearing_date",
          date_iso: "2026-12-22",
          display_date_dmy: "22-12-2026",
          title: "Court Hearing (22-12-2026)",
          source_excerpt: "Listed for hearing before Bench IV on 22-12-2026.",
          priority: "high",
        },
        {
          kind: "statutory_limitation",
          date_iso: "2026-12-29",
          display_date_dmy: "29-12-2026",
          title: "Statutory / Filing Deadline (29-12-2026)",
          source_excerpt: "Reply due deadline is 29-12-2026.",
          priority: "high",
        },
      ],
      action_items: ["Please prepare convenience compilation and file vakalatnama."],
      attachment_summaries: [
        {
          filename: "CauseList_Order_22_12_2026.pdf",
          extension: "pdf",
          risk_flag: "clean_legal_format",
          note: "Standard legal document (.pdf).",
        },
        {
          filename: "Annexures_Bundle.zip",
          extension: "zip",
          risk_flag: "macro_or_archive_caution",
          note: "Archive container (.zip); quarantine scan required.",
        },
      ],
    });
  });

  it("files Outlook email to Matter and displays DD-MM-YYYY extracted deadlines and humanized attachment risks", async () => {
    const user = userEvent.setup();
    render(<CaseOpsOutlookTaskpanePage />);

    await user.click(screen.getByTestId("outlook-file-email-btn"));
    await waitFor(() => {
      expect(mocks.fileEmail).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByTestId("outlook-filed-result")).toBeInTheDocument();
    expect(screen.getByText("Court Hearing (22-12-2026)")).toBeInTheDocument();
    expect(
      screen.getByText("Statutory / Filing Deadline (29-12-2026)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Macro or archive caution")).toBeInTheDocument();
  });

  it("reads live Office.js mailbox body without leaking demo fixtures and populates the searchable Matter selector", async () => {
    const user = userEvent.setup();
    (window as unknown as { Office?: unknown }).Office = {
      CoercionType: { Text: "text" },
      context: {
        mailbox: {
          item: {
            subject: "Notice of Arbitration — Zenith v. Aster",
            from: { emailAddress: "counsel@zenith.example.in" },
            attachments: [],
            body: {
              getAsync: (
                _type: string,
                cb: (res: { status: string; value: string }) => void,
              ) => {
                cb({
                  status: "succeeded",
                  value: "Statement of claim due on 15-01-2027.",
                });
              },
            },
          },
        },
      },
    };
    mocks.listMatters.mockResolvedValue({
      matters: [
        {
          id: "mat-live-77",
          matter_code: "ARB-2026-77",
          title: "Zenith Arbitration",
          client_name: "Aster Corp",
        },
      ],
      next_cursor: null,
    });

    render(<CaseOpsOutlookTaskpanePage />);

    const select = await screen.findByTestId("outlook-matter-select");
    expect(select).toHaveValue("mat-live-77");

    await user.click(screen.getByTestId("outlook-file-email-btn"));
    await waitFor(() => {
      expect(mocks.fileEmail).toHaveBeenCalledWith({
        matter_id: "mat-live-77",
        subject: "Notice of Arbitration — Zenith v. Aster",
        sender: "counsel@zenith.example.in",
        body_text: "Statement of claim due on 15-01-2027.",
        attachment_names: [],
      });
    });
  });
});
