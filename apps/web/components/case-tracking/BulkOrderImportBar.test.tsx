import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchPreviewMock,
  enqueueBulkMock,
  listJobsMock,
  getJobMock,
  cancelJobMock,
  toastSuccess,
  toastWarning,
  toastError,
} = vi.hoisted(() => ({
  fetchPreviewMock: vi.fn(),
  enqueueBulkMock: vi.fn(),
  listJobsMock: vi.fn(),
  getJobMock: vi.fn(),
  cancelJobMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    warning: toastWarning,
    error: toastError,
  },
}));

vi.mock("@/lib/api/dec22-enhancements", () => ({
  fetchBulkOrderImportPreview: fetchPreviewMock,
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  enqueueBulkOrderImportJob: enqueueBulkMock,
  listAsyncAiJobs: listJobsMock,
  getAsyncAiJob: getJobMock,
  cancelAsyncAiJob: cancelJobMock,
}));

import { BulkOrderImportBar } from "./BulkOrderImportBar";
import type { AsyncAiJobRecord } from "@/lib/api/ai-jobs";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

function makeAsyncJob(overrides: Partial<AsyncAiJobRecord> = {}): AsyncAiJobRecord {
  const now = new Date().toISOString();
  return {
    id: "ai-bulk-1",
    company_id: "comp-1",
    matter_id: "m-1",
    created_by_membership_id: "mem-1",
    kind: "bulk_order_import",
    resource_id: "bm-1",
    status: "completed",
    progress_stage: "completed",
    progress_pct: 100,
    stage_label: "Completed",
    result_resource_type: "bulk_order_import_job",
    result_resource_id: "bjob-1",
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    attempt_count: 1,
    deduplicated: false,
    created_at: now,
    started_at: now,
    updated_at: now,
    completed_at: now,
    ...overrides,
  };
}

describe("BulkOrderImportBar", () => {
  beforeEach(() => {
    fetchPreviewMock.mockReset();
    enqueueBulkMock.mockReset();
    listJobsMock.mockReset();
    getJobMock.mockReset();
    cancelJobMock.mockReset();
    toastSuccess.mockReset();
    toastWarning.mockReset();
    toastError.mockReset();
    listJobsMock.mockResolvedValue({ jobs: [] });
  });

  it("handles unlinked matter, permission denied, empty files, and preview errors", async () => {
    fetchPreviewMock.mockResolvedValueOnce({
      bookmark_id: "bm-1",
      matter_id: null,
      matter_code: null,
      matter_title: null,
      can_upload_documents: true,
      permission_reason: null,
      available_count: 2,
      already_imported_count: 0,
    });
    const { unmount } = render(wrap(<BulkOrderImportBar bookmarkId="bm-1" />));
    await waitFor(() =>
      expect(screen.getByText(/Link this tracked case to a Matter first/i)).toBeInTheDocument(),
    );
    expect(screen.getByTestId("bulk-order-import-btn")).toBeDisabled();
    unmount();

    fetchPreviewMock.mockResolvedValueOnce({
      bookmark_id: "bm-2",
      matter_id: "m-1",
      matter_code: "M-1",
      matter_title: "Test",
      can_upload_documents: false,
      permission_reason: "Upload permission required.",
      available_count: 2,
      already_imported_count: 0,
    });
    const { unmount: u2 } = render(wrap(<BulkOrderImportBar bookmarkId="bm-2" />));
    await waitFor(() =>
      expect(screen.getByText("Upload permission required.")).toBeInTheDocument(),
    );
    u2();

    fetchPreviewMock.mockResolvedValueOnce({
      bookmark_id: "bm-3",
      matter_id: "m-1",
      matter_code: "M-1",
      matter_title: "Test",
      can_upload_documents: true,
      permission_reason: null,
      available_count: 0,
      already_imported_count: 0,
    });
    const { unmount: u3 } = render(wrap(<BulkOrderImportBar bookmarkId="bm-3" />));
    await waitFor(() =>
      expect(screen.getByText(/No order or judgment files are currently available/i)).toBeInTheDocument(),
    );
    u3();

    fetchPreviewMock.mockRejectedValueOnce(new Error("preview failed"));
    const { container } = render(wrap(<BulkOrderImportBar bookmarkId="bm-4" />));
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("runs async bulk import with partial failure, retries failed items, and handles job errors", async () => {
    fetchPreviewMock.mockResolvedValue({
      bookmark_id: "bm-1",
      matter_id: "m-1",
      matter_code: "MAT-001",
      matter_title: "Trident v Builder",
      can_upload_documents: true,
      permission_reason: null,
      available_count: 3,
      already_imported_count: 1,
    });

    const partialResult = {
      id: "bjob-1",
      matter_id: "m-1",
      matter_code: "MAT-001",
      status: "completed_with_errors",
      imported_files: 1,
      duplicate_files: 1,
      failed_files: 1,
      review_required_files: 1,
      items: [
        {
          id: "it-1",
          source_title: "Interim Order",
          source_order_date: "2026-12-10",
          status: "imported",
          error_message: null,
        },
        {
          id: "it-2",
          source_title: "Earlier Notice",
          source_order_date: null,
          status: "duplicate",
          error_message: null,
        },
        {
          id: "it-3",
          source_title: "Final Order",
          source_order_date: null,
          status: "failed",
          error_message: "Download timed out",
        },
      ],
    };

    const retryResult = {
      ...partialResult,
      id: "bjob-2",
      status: "completed",
      imported_files: 2,
      failed_files: 0,
      review_required_files: 0,
      items: [partialResult.items[0]],
    };

    enqueueBulkMock
      .mockResolvedValueOnce(makeAsyncJob({ id: "ai-bulk-1", result: partialResult }))
      .mockResolvedValueOnce(makeAsyncJob({ id: "ai-bulk-2", result: retryResult }))
      .mockResolvedValueOnce(
        makeAsyncJob({
          id: "ai-bulk-3",
          status: "failed",
          error_http_status: 504,
          error_code: "timed_out",
          error_detail: "Bulk order import exceeded processing window.",
          result: null,
        }),
      );

    render(wrap(<BulkOrderImportBar bookmarkId="bm-1" />));
    await waitFor(() =>
      expect(screen.getByTestId("bulk-order-import-btn")).not.toBeDisabled(),
    );

    fireEvent.click(screen.getByTestId("bulk-order-import-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("bulk-order-import-confirm-dialog")).toBeInTheDocument(),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("bulk-order-import-result")).toBeInTheDocument(),
    );
    expect(toastWarning).toHaveBeenCalledWith(
      expect.stringContaining("1 failed and can be retried"),
    );
    expect(screen.getByText("Download timed out")).toBeInTheDocument();
    expect(screen.getByTestId("bulk-order-import-open-docs")).toHaveAttribute(
      "href",
      "/app/matters/m-1/documents",
    );

    // Retry failed items -> triggers retryJobId
    await act(async () => {
      fireEvent.click(screen.getByTestId("bulk-order-import-retry-btn"));
    });
    await waitFor(() =>
      expect(enqueueBulkMock).toHaveBeenCalledWith("bm-1", { retryJobId: "bjob-1" }),
    );
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining("Imported 2 file(s)"));

    // Trigger a failing import to exercise AsyncJobStatusBanner error + refresh
    fireEvent.click(screen.getByTestId("bulk-order-import-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("bulk-order-import-confirm-dialog")).toBeInTheDocument(),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    });
    await waitFor(() => expect(screen.getByTestId("async-job-error")).toBeInTheDocument());
    expect(toastError).toHaveBeenCalledWith("Bulk order import exceeded processing window.");
    fireEvent.click(screen.getByTestId("async-job-refresh-results"));
    expect(screen.queryByTestId("async-job-error")).not.toBeInTheDocument();
  });
});
