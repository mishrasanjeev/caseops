import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fileEmail: vi.fn(),
  fetchManifest: vi.fn(),
  saveBlob: vi.fn(),
}));

vi.mock("@/lib/api/workflows-office-dms", () => ({
  fileOutlookEmailToMatter: mocks.fileEmail,
  fetchOfficeAddinManifestXml: mocks.fetchManifest,
}));

vi.mock("@/lib/download", () => ({
  saveBlob: mocks.saveBlob,
}));

import CaseOpsOutlookTaskpanePage from "./page";

describe("CaseOpsOutlookTaskpanePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("files Outlook email to Matter and displays DD-MM-YYYY extracted deadlines and attachment risks", async () => {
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
    expect(screen.getByText("macro_or_archive_caution")).toBeInTheDocument();
  });
});
