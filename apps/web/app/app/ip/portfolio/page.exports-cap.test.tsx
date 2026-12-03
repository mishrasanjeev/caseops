import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { IpPortfolioExportJob } from "@/lib/api/endpoints";

const { listExportsMock } = vi.hoisted(() => ({ listExportsMock: vi.fn() }));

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
  createIpPortfolioExport: vi.fn(),
  previewIpPortfolioExport: vi.fn(),
  retryIpPortfolioExport: vi.fn(),
  createIpPortfolioSavedView: vi.fn(),
  updateIpPortfolioSavedView: vi.fn(),
  deleteIpPortfolioSavedView: vi.fn(),
  downloadIpPortfolioExport: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import IpPortfolioPage from "@/app/app/ip/portfolio/page";

// Cap (5) + 5: the queue used to show the first 5 exports and say nothing, so
// older completed exports could not be downloaded.
const JOBS: IpPortfolioExportJob[] = Array.from({ length: 10 }, (_, index) => ({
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

describe("IpPortfolioPage recent exports", () => {
  it("states the export count and reaches every export the API returned", async () => {
    listExportsMock.mockResolvedValue({ jobs: JOBS });
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IpPortfolioPage />
      </QueryClientProvider>,
    );

    const heading = await screen.findByRole("heading", { name: "Recent exports" });
    const queue = within(heading.closest("section") as HTMLElement);
    expect(queue.getByText("exp-0001")).toBeInTheDocument();
    expect(queue.getByTestId("ip-portfolio-exports-cap-count")).toHaveTextContent(
      "Showing 5 of 10 exports.",
    );
    expect(queue.queryByText("exp-0006")).not.toBeInTheDocument();

    await user.click(queue.getByRole("button", { name: "Show all 10" }));

    for (let index = 1; index <= 10; index += 1) {
      expect(queue.getByText(`exp-${String(index).padStart(4, "0")}`)).toBeInTheDocument();
    }
    expect(queue.getAllByRole("button", { name: "Download export" })).toHaveLength(10);
    expect(queue.getByTestId("ip-portfolio-exports-cap-count")).toHaveTextContent(
      "Showing 10 of 10 exports.",
    );
  });
});
