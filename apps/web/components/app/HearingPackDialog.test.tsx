import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchHearingPackMock,
  enqueueHearingPackJobMock,
  listAsyncAiJobsMock,
  reviewHearingPackMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  fetchHearingPackMock: vi.fn(),
  enqueueHearingPackJobMock: vi.fn(),
  listAsyncAiJobsMock: vi.fn(),
  reviewHearingPackMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchHearingPack: fetchHearingPackMock,
  reviewHearingPack: reviewHearingPackMock,
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  enqueueHearingPackJob: enqueueHearingPackJobMock,
  listAsyncAiJobs: listAsyncAiJobsMock,
}));

import { HearingPackDialog } from "./HearingPackDialog";

function renderDialog(label?: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <HearingPackDialog matterId="m-1" hearingId="h-1" label={label} />
    </QueryClientProvider>,
  );
}

const draftPack = {
  id: "pack-1",
  matter_id: "m-1",
  hearing_id: "h-1",
  status: "review_required" as const,
  summary: "Brief for admission hearing on Section 34 petition.",
  generated_at: "2026-12-10T09:00:00Z",
  items: [
    {
      id: "i-1",
      item_type: "chronology" as const,
      title: "Award passed",
      body: "Arbitral award rendered on 01-10-2026.",
      source_ref: "doc:award-1",
    },
    {
      id: "i-2",
      item_type: "oral_point" as const,
      title: "Patent illegality",
      body: "Highlight paragraph 42 contradiction.",
      source_ref: null,
    },
  ],
};

describe("HearingPackDialog", () => {
  beforeEach(() => {
    fetchHearingPackMock.mockReset();
    enqueueHearingPackJobMock.mockReset();
    listAsyncAiJobsMock.mockReset();
    listAsyncAiJobsMock.mockResolvedValue({ jobs: [] });
    reviewHearingPackMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("handles empty state, generating a pack, reviewing it, regenerating, and closing", async () => {
    fetchHearingPackMock.mockResolvedValueOnce(null);
    enqueueHearingPackJobMock.mockResolvedValueOnce({
      id: "job-hp-1",
      company_id: "comp-1",
      matter_id: "m-1",
      created_by_membership_id: "mem-1",
      kind: "hearing_pack_generate",
      resource_id: "h-1",
      status: "completed",
      progress_stage: "completed",
      progress_pct: 100,
      stage_label: "Completed",
      result_resource_type: "hearing_pack",
      result_resource_id: draftPack.id,
      result: draftPack,
      error_http_status: null,
      error_code: null,
      error_problem_type: null,
      error_detail: null,
      attempt_count: 1,
      deduplicated: false,
      created_at: "2026-12-10T09:00:00Z",
      started_at: "2026-12-10T09:00:00Z",
      updated_at: "2026-12-10T09:00:05Z",
      completed_at: "2026-12-10T09:00:05Z",
    });
    reviewHearingPackMock.mockResolvedValueOnce({ ...draftPack, status: "reviewed" });

    renderDialog("Prepare brief");
    fireEvent.click(screen.getByTestId("hearing-pack-trigger"));

    expect(await screen.findByText("No pack generated yet")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("generate-hearing-pack"));

    expect(await screen.findByText("Review required")).toBeInTheDocument();
    expect(screen.getByText("Chronology")).toBeInTheDocument();
    expect(screen.getByText("doc:award-1")).toBeInTheDocument();
    expect(screen.getByText("Oral points")).toBeInTheDocument();
    expect(toastSuccessMock).toHaveBeenCalledWith("Hearing pack drafted — review before sharing.");

    fireEvent.click(screen.getByTestId("mark-pack-reviewed"));

    expect(await screen.findByText("Reviewed")).toBeInTheDocument();
    expect(screen.queryByTestId("mark-pack-reviewed")).not.toBeInTheDocument();
    expect(toastSuccessMock).toHaveBeenCalledWith("Pack marked reviewed.");

    enqueueHearingPackJobMock.mockRejectedValueOnce(new Error("AI timeout"));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("shows query error state and review error toast on failure", async () => {
    fetchHearingPackMock.mockRejectedValueOnce(new Error("Network error"));
    renderDialog();

    fireEvent.click(screen.getByTestId("hearing-pack-trigger"));
    expect(await screen.findByText("Could not load the pack")).toBeInTheDocument();

    fetchHearingPackMock.mockResolvedValueOnce(draftPack);
    reviewHearingPackMock.mockRejectedValueOnce(new Error("Conflict"));
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByTestId("mark-pack-reviewed")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("mark-pack-reviewed"));
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });
  });

  it("links document/attachment/authority sources safely and invokes window.print from Print / Download PDF", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => undefined);
    try {
      fetchHearingPackMock.mockResolvedValueOnce({
        ...draftPack,
        items: [
          {
            id: "i-doc",
            item_type: "chronology" as const,
            title: "Arbitral award",
            body: "Passed on 01-10-2026.",
            source_ref: "doc:award-1",
          },
          {
            id: "i-att",
            item_type: "last_order" as const,
            title: "Interim stay",
            body: "Stay order attached.",
            source_ref: "attachment:att-2",
          },
          {
            id: "i-document",
            item_type: "issue" as const,
            title: "Statement of claim",
            body: "Claim filed.",
            source_ref: "document:doc-3",
          },
          {
            id: "i-auth",
            item_type: "authority_card" as const,
            title: "Associate Builders",
            body: "Patent illegality standard.",
            source_ref: "authority:auth-9",
          },
          {
            id: "i-unsafe",
            item_type: "oral_point" as const,
            title: "Unlinked note",
            body: "Plain note.",
            source_ref: "javascript:alert(1)",
          },
        ],
      });

      renderDialog();
      fireEvent.click(screen.getByTestId("hearing-pack-trigger"));

      expect(await screen.findByTestId("hearing-pack-source-link-i-doc")).toHaveAttribute(
        "href",
        "/app/matters/m-1/documents/award-1/view",
      );
      expect(screen.getByTestId("hearing-pack-source-link-i-att")).toHaveAttribute(
        "href",
        "/app/matters/m-1/documents/att-2/view",
      );
      expect(screen.getByTestId("hearing-pack-source-link-i-document")).toHaveAttribute(
        "href",
        "/app/matters/m-1/documents/doc-3/view",
      );
      expect(screen.getByTestId("hearing-pack-source-link-i-auth")).toHaveAttribute(
        "href",
        "/app/research/authorities/auth-9",
      );
      expect(screen.queryByTestId("hearing-pack-source-link-i-unsafe")).toBeNull();
      expect(screen.getByText("javascript:alert(1)")).toBeInTheDocument();

      const printBtn = screen.getByTestId("hearing-pack-print");
      expect(printBtn).toHaveTextContent("Print / Download PDF");
      fireEvent.click(printBtn);
      expect(printSpy).toHaveBeenCalledTimes(1);
    } finally {
      printSpy.mockRestore();
    }
  });
});
