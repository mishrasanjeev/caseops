import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  ComplianceReviewSection,
  NextHearingProvenanceSection,
} from "@/app/app/matters/[id]/hearings/page";
import type {
  MatterComplianceExtractionRun,
  MatterComplianceListResponse,
  NextHearingHistoryResponse,
} from "@/lib/api/schemas";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Cap (8) + 5: the history used to show the first 8 date changes and say nothing.
const HISTORY = Array.from({ length: 13 }, (_, index) => ({
  id: `history-${index + 1}`,
  company_id: "company-1",
  matter_id: "m1",
  old_date: null,
  new_date: "2026-06-15",
  source: "manual",
  source_ref_type: null,
  source_ref_id: null,
  changed_by_membership_id: "member-1",
  change_reason: `Change reason ${String(index + 1).padStart(2, "0")}`,
  manual_lock: false,
  created_at: "2026-06-06T10:00:00Z",
})) as NextHearingHistoryResponse["history"];

// Cap (4) + 5: the panel used to show the first 4 runs, hiding the
// "Process order document" action on older skipped uploads.
const RUNS: MatterComplianceExtractionRun[] = Array.from({ length: 9 }, (_, index) => ({
  id: `run-${index + 1}`,
  company_id: "company-1",
  matter_id: "m1",
  court_order_id: null,
  attachment_id: `att-${index + 1}`,
  source_type: "manual_upload",
  trigger: "attachment_processed",
  status: "skipped",
  skip_reason: "text_extraction_pending",
  model_run_id: null,
  parser_version: "compliance-v1",
  started_at: "2026-06-08T10:00:00Z",
  completed_at: "2026-06-08T10:00:01Z",
  error_message_redacted: null,
  metadata: {},
  created_at: "2026-06-08T10:00:00Z",
})) as MatterComplianceExtractionRun[];

describe("matter hearings list caps", () => {
  it("states the hearing-date history count and reaches every change", async () => {
    const user = userEvent.setup();
    render(
      <NextHearingProvenanceSection
        response={{ history: HISTORY, suggestions: [] }}
        isLoading={false}
        isError={false}
        error={null}
        isSuccess
        onRetry={() => undefined}
        onDecide={() => undefined}
        isPending={false}
      />,
    );

    const panel = within(screen.getByTestId("next-hearing-provenance"));
    expect(panel.getByText(/Change reason 01/)).toBeInTheDocument();
    expect(panel.getByTestId("next-hearing-history-cap-count")).toHaveTextContent(
      "Showing 8 of 13 changes.",
    );
    expect(panel.queryByText(/Change reason 09/)).not.toBeInTheDocument();

    await user.click(panel.getByRole("button", { name: "Show all 13" }));

    for (let index = 1; index <= 13; index += 1) {
      expect(panel.getByText(new RegExp(`Change reason ${String(index).padStart(2, "0")}`))).toBeInTheDocument();
    }
    expect(panel.getByTestId("next-hearing-history-cap-count")).toHaveTextContent(
      "Showing 13 of 13 changes.",
    );
  });

  it("states the extraction run count and reaches every run and its action", async () => {
    const user = userEvent.setup();
    const onRetryAttachment = vi.fn();
    render(
      <ComplianceReviewSection
        response={{ runs: RUNS, items: [] } as unknown as MatterComplianceListResponse}
        isLoading={false}
        isError={false}
        error={null}
        isSuccess
        onRetry={() => undefined}
        onAction={() => undefined}
        isPending={false}
        canRetryAttachmentProcessing
        retryingAttachmentId={null}
        onRetryAttachment={onRetryAttachment}
      />,
    );

    const panel = within(screen.getByTestId("matter-compliance-panel"));
    expect(panel.getByTestId("matter-compliance-run-cap-count")).toHaveTextContent(
      "Showing 4 of 9 runs.",
    );
    expect(panel.queryByTestId("matter-compliance-run-run-5")).not.toBeInTheDocument();

    await user.click(panel.getByRole("button", { name: "Show all 9" }));

    for (const run of RUNS) {
      expect(panel.getByTestId(`matter-compliance-run-${run.id}`)).toBeInTheDocument();
    }
    await user.click(panel.getByTestId("matter-compliance-process-att-9"));
    expect(onRetryAttachment).toHaveBeenCalledWith("att-9");
  });
});
