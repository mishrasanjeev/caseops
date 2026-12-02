import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { IpImportJob } from "@/lib/api/endpoints";

const { historyMock } = vi.hoisted(() => ({ historyMock: vi.fn() }));

vi.mock("@/lib/api/endpoints", () => ({
  commitIpPortfolioImport: vi.fn(),
  downloadIpPortfolioImportErrors: vi.fn(),
  getIpPortfolioImport: vi.fn(),
  listIpPortfolioImports: historyMock,
  reconcileIpPortfolioImport: vi.fn(),
  revalidateIpPortfolioImport: vi.fn(),
  resumeIpPortfolioImport: vi.fn(),
  uploadIpPortfolioImport: vi.fn(),
  fetchIpDocket: vi.fn(),
  updateIpPortfolioRenewalDate: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import IpPortfolioImportsPage from "@/app/app/ip/portfolio/imports/page";

// Cap (8) + 5: the history used to show the first 8 imports and say nothing.
const JOBS: IpImportJob[] = Array.from({ length: 13 }, (_, index) => ({
  id: `import-${index + 1}`,
  domain: "ip_portfolio",
  filename: `portfolio-${String(index + 1).padStart(2, "0")}.csv`,
  source_sha256: "a".repeat(64),
  status: "committed",
  total_rows: 10,
  valid_rows: 10,
  invalid_rows: 0,
  committed_rows: 10,
  failed_rows: 0,
  preview_token: null,
  preview_expires_at: null,
  committed_at: "2026-08-21T10:00:00Z",
  creator_label_snapshot: "Portfolio Partner",
  version: 1,
  created_at: "2026-08-21T10:00:00Z",
}));

describe("IpPortfolioImportsPage import history", () => {
  it("states the import count and reaches every import the API returned", async () => {
    historyMock.mockResolvedValue({ jobs: JOBS });
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IpPortfolioImportsPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("portfolio-01.csv")).toBeInTheDocument();
    expect(screen.getByTestId("ip-import-history-cap-count")).toHaveTextContent(
      "Showing 8 of 13 imports.",
    );
    expect(screen.queryByText("portfolio-09.csv")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all 13" }));

    for (const job of JOBS) expect(screen.getByText(job.filename)).toBeInTheDocument();
    expect(screen.getByTestId("ip-import-history-cap-count")).toHaveTextContent(
      "Showing 13 of 13 imports.",
    );
  });
});
