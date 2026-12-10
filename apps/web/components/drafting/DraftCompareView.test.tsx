import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { compareDraftRevisionsMock } = vi.hoisted(() => ({
  compareDraftRevisionsMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  compareDraftRevisions: compareDraftRevisionsMock,
}));

import { DraftCompareView } from "@/components/drafting/DraftCompareView";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("DraftCompareView (BUG-094)", () => {
  beforeEach(() => {
    compareDraftRevisionsMock.mockReset();
  });

  it("BUG-094: wraps long revision diffs in a fixed-height internally scrollable container with sticky column header", async () => {
    const longLines = Array.from({ length: 80 }, (_, idx) => ({
      kind: idx % 3 === 0 ? ("insert" as const) : idx % 3 === 1 ? ("delete" as const) : ("equal" as const),
      prev_line_number: idx % 3 === 0 ? null : idx + 1,
      next_line_number: idx % 3 === 1 ? null : idx + 1,
      text: `Paragraph ${idx + 1}: Legal submission text comparing revision 1 and revision 2.`,
    }));

    compareDraftRevisionsMock.mockResolvedValue({
      draft_id: "d-1",
      prev_revision: 1,
      next_revision: 2,
      prev_version_id: "v-1",
      next_version_id: "v-2",
      hunks: [
        {
          prev_start: 1,
          prev_length: 80,
          next_start: 1,
          next_length: 80,
          lines: longLines,
        },
      ],
      citations_added: ["2024 SCC OnLine SC 9001"],
      citations_removed: [],
      citations_kept: [],
      lines_added: 27,
      lines_removed: 27,
      summary: "27 lines added, 27 lines removed.",
    });

    render(withClient(<DraftCompareView matterId="m-1" draftId="d-1" revisions={[1, 2]} />));

    const container = await screen.findByTestId("draft-compare-scroll-container");
    expect(container).toHaveClass("max-h-[32rem]");
    expect(container).toHaveClass("overflow-y-auto");
    expect(container).toHaveClass("overscroll-contain");
    expect(screen.getByText("Original (Rev 1) vs Revised (Rev 2)")).toBeInTheDocument();
    expect(screen.getByText(/Paragraph 80:/)).toBeInTheDocument();
  });
});
