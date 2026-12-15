import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IpPortfolioExportJob } from "@/lib/api/endpoints";

const {
  createExportMock,
  downloadExportMock,
  listExportsMock,
  previewExportMock,
  retryExportMock,
  saveBlobMock,
} = vi.hoisted(() => ({
  createExportMock: vi.fn(),
  downloadExportMock: vi.fn(),
  listExportsMock: vi.fn(),
  previewExportMock: vi.fn(),
  retryExportMock: vi.fn(),
  saveBlobMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchIpPortfolio: vi.fn().mockResolvedValue({
    rows: [],
    counts: {
      total: 0,
      complete_records: 0,
      incomplete_records: 0,
      unconfirmed_deadline_records: 0,
      overdue_records: 0,
      stale_sync_records: 0,
      sync_failure_records: null,
      registry_sync_state: "unavailable",
    },
    filters: {},
    limit: 50,
    next_cursor: null,
  }),
  fetchIpPortfolioFamilies: vi.fn().mockResolvedValue({ grouping: "mark", families: [] }),
  fetchIpRenewalTracker: vi.fn().mockResolvedValue({
    rows: [],
    next_cursor: null,
    limit: 50,
    counts: { upcoming: 0, active: 0, due_today: 0, overdue: 0, missing: 0, failed: 0 },
  }),
  listIpPortfolioSavedViews: vi.fn().mockResolvedValue({ views: [] }),
  listIpPortfolioExports: listExportsMock,
  createIpPortfolioExport: createExportMock,
  previewIpPortfolioExport: previewExportMock,
  retryIpPortfolioExport: retryExportMock,
  createIpPortfolioSavedView: vi.fn(),
  updateIpPortfolioSavedView: vi.fn(),
  deleteIpPortfolioSavedView: vi.fn(),
  downloadIpPortfolioExport: downloadExportMock,
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));
vi.mock("@/lib/download", () => ({ saveBlob: saveBlobMock }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import IpPortfolioPage from "@/app/app/ip/portfolio/page";

const HISTORICAL_JOBS: IpPortfolioExportJob[] = Array.from({ length: 10 }, (_, index) => ({
  id: `exp-${String(index + 1).padStart(4, "0")}-job`,
  status: "completed",
  format: "csv",
  columns: ["primary_identifier"],
  row_limit: 10000,
  row_count: 101 + index,
  size_bytes: 512,
  error: null,
  download_ready: true,
  created_at: "2026-08-21T10:00:00Z",
  started_at: "2026-08-21T10:00:00Z",
  completed_at: "2026-08-21T10:00:01Z",
}));

describe("IpPortfolioPage export workflow (BUG-16)", () => {
  beforeEach(() => {
    listExportsMock.mockReset();
    createExportMock.mockReset();
    previewExportMock.mockReset();
    retryExportMock.mockReset();
    downloadExportMock.mockReset();
    saveBlobMock.mockReset();
    previewExportMock.mockResolvedValue({
      format: "csv",
      columns: ["mark"],
      row_limit: 50000,
      row_count: 1,
      truncated: false,
      omitted_restricted_count: null,
      preview_token: "preview-token-bug16",
    });
    downloadExportMock.mockResolvedValue(new Blob(["mark\nASTER"], { type: "text/csv" }));
  });

  it("never displays a Recent exports section even when historical export jobs exist and auto-downloads new exports", async () => {
    const freshJob: IpPortfolioExportJob = {
      ...HISTORICAL_JOBS[0],
      id: "exp-fresh-1",
      row_count: 1,
    };
    listExportsMock.mockResolvedValue({ jobs: [freshJob, ...HISTORICAL_JOBS] });
    createExportMock.mockResolvedValue({ id: "exp-fresh-1", status: "pending" });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IpPortfolioPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Trademark portfolio" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent exports" })).not.toBeInTheDocument();
    expect(screen.queryByText("exp-0001")).not.toBeInTheDocument();
    expect(listExportsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("heading", { name: "Confirm portfolio export" });
    fireEvent.click(screen.getByRole("button", { name: "Queue export" }));

    await waitFor(() => expect(downloadExportMock).toHaveBeenCalledWith("exp-fresh-1"));
    await waitFor(() =>
      expect(saveBlobMock).toHaveBeenCalledWith(expect.any(Blob), "trademark-portfolio-exp-fresh-1.csv"),
    );
    expect(screen.queryByRole("heading", { name: "Recent exports" })).not.toBeInTheDocument();
    expect(screen.queryByText("exp-0001")).not.toBeInTheDocument();
  });

  it("surfaces a dismissible inline retry banner when a session-queued export fails", async () => {
    const failedJob: IpPortfolioExportJob = {
      ...HISTORICAL_JOBS[0],
      id: "exp-failed-1",
      status: "failed",
      download_ready: false,
      error: "Export worker timed out.",
    };
    const retriedCompleted: IpPortfolioExportJob = {
      ...failedJob,
      status: "completed",
      download_ready: true,
      error: null,
    };
    listExportsMock
      .mockResolvedValueOnce({ jobs: [failedJob] })
      .mockResolvedValue({ jobs: [retriedCompleted] });
    createExportMock.mockResolvedValue({ id: "exp-failed-1", status: "pending" });
    retryExportMock.mockResolvedValue({ id: "exp-failed-1", status: "pending" });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IpPortfolioPage />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("heading", { name: "Confirm portfolio export" });
    fireEvent.click(screen.getByRole("button", { name: "Queue export" }));

    const alert = await screen.findByTestId("ip-portfolio-export-failed");
    expect(alert).toHaveTextContent("Export worker timed out.");
    expect(screen.queryByRole("heading", { name: "Recent exports" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry export" }));
    await waitFor(() => expect(retryExportMock).toHaveBeenCalledWith("exp-failed-1", expect.anything()));
    await waitFor(() => expect(downloadExportMock).toHaveBeenCalledWith("exp-failed-1"));
    expect(screen.queryByTestId("ip-portfolio-export-failed")).not.toBeInTheDocument();
  });
});
