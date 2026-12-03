import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AdminPage from "@/app/app/admin/page";

const pad = (value: number) => String(value).padStart(2, "0");
const ten = (make: (n: string) => Record<string, unknown>) =>
  Array.from({ length: 10 }, (_, index) => make(pad(index + 1)));

// Each list showed five rows (cap 5 + 5 here) with no count.
const STORAGE_MATTERS = ten((n) => ({
  matter_id: `matter-${n}`,
  matter_code: `STO-${n}`,
  matter_title: `Storage matter ${n}`,
  used_bytes: 1048576,
  attachment_count: 1,
}));
const LARGEST_FILES = ten((n) => ({
  attachment_id: `file-${n}`,
  matter_id: "matter-01",
  matter_code: "STO-01",
  matter_title: "Storage matter 01",
  original_filename: `large-file-${n}.pdf`,
  size_bytes: 1048576,
}));
const TOP_USERS = ten((n) => ({
  actor_membership_id: `membership-${n}`,
  user_label: `Token user ${n}`,
  used_tokens: 1000,
  run_count: 1,
  state: "ok",
  remaining_tokens: 1000,
}));
const PURPOSE_ROWS = ten((n) => ({
  purpose: `purpose_${n}`,
  provider: "mock",
  model: "caseops-mock-1",
  used_tokens: 1000,
  run_count: 1,
}));

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("AdminPage storage and token usage lists", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/tenant-ai-policy")) {
        return jsonResponse({ company_id: "company-1", predictive_bench_strategy_enabled: false });
      }
      if (url.includes("/api/admin/ai-token-governance")) {
        return jsonResponse({
          company_id: "company-1",
          period_start: "2026-05-01T00:00:00Z",
          period_end: "2026-06-01T00:00:00Z",
          firm_quota_tokens: 100000,
          user_quota_tokens: 25000,
          warning_threshold_percent: 90,
          firm_used_tokens: 10000,
          firm_remaining_tokens: 90000,
          firm_state: "ok",
          top_users: TOP_USERS,
          usage_by_matter: [],
          usage_by_purpose_model: PURPOSE_ROWS,
        });
      }
      if (url.includes("/api/admin/storage-governance")) {
        return jsonResponse({
          company_id: "company-1",
          used_bytes: 10485760,
          quota_bytes: 5368709120,
          remaining_bytes: 5358223360,
          max_upload_size_bytes: 26214400,
          state: "ok",
          warning_threshold_percent: 90,
          usage_by_matter: STORAGE_MATTERS,
          largest_files: LARGEST_FILES,
          archive_candidates: [],
        });
      }
      return jsonResponse({});
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <AdminPage />
      </QueryClientProvider>,
    );
  }

  it("states the storage counts and reaches every matter and file", async () => {
    renderPage();

    expect(await screen.findByText("STO-01 - Storage matter 01")).toBeInTheDocument();
    const matters = screen.getByTestId("storage-usage-by-matter-cap");
    expect(within(matters).getByTestId("storage-usage-by-matter-cap-count")).toHaveTextContent(
      "Showing 5 of 10 matters.",
    );
    expect(screen.queryByText("STO-06 - Storage matter 06")).not.toBeInTheDocument();
    fireEvent.click(within(matters).getByRole("button", { name: "Show all 10" }));
    for (const row of STORAGE_MATTERS) {
      expect(screen.getByText(`${row.matter_code} - ${row.matter_title}`)).toBeInTheDocument();
    }

    const files = screen.getByTestId("storage-largest-files-cap");
    expect(within(files).getByTestId("storage-largest-files-cap-count")).toHaveTextContent(
      "Showing 5 of 10 files. Only the 10 largest files are returned.",
    );
    expect(screen.queryByText("large-file-06.pdf")).not.toBeInTheDocument();
    fireEvent.click(within(files).getByRole("button", { name: "Show all 10" }));
    for (const row of LARGEST_FILES) expect(screen.getByText(String(row.original_filename))).toBeInTheDocument();
  });

  it("states the token usage counts and reaches every user and feature row", async () => {
    renderPage();

    expect(await screen.findByText("Token user 01")).toBeInTheDocument();
    const users = screen.getByTestId("ai-token-top-users-cap");
    expect(within(users).getByTestId("ai-token-top-users-cap-count")).toHaveTextContent(
      "Showing 5 of 10 users. Only the 10 highest-usage users are returned.",
    );
    expect(screen.queryByText("Token user 06")).not.toBeInTheDocument();
    fireEvent.click(within(users).getByRole("button", { name: "Show all 10" }));
    for (const row of TOP_USERS) expect(screen.getByText(String(row.user_label))).toBeInTheDocument();

    const purposes = screen.getByTestId("ai-token-usage-by-purpose-cap");
    expect(within(purposes).getByTestId("ai-token-usage-by-purpose-cap-count")).toHaveTextContent(
      "Showing 5 of 10 feature and model pairs.",
    );
    expect(screen.queryByText("purpose_06 - caseops-mock-1")).not.toBeInTheDocument();
    fireEvent.click(within(purposes).getByRole("button", { name: "Show all 10" }));
    for (const row of PURPOSE_ROWS) {
      expect(screen.getByText(`${row.purpose} - ${row.model}`)).toBeInTheDocument();
    }
  });
});
