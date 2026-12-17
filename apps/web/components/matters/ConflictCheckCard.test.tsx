import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConflictCheckRecord } from "@/lib/api/endpoints";

const {
  listConflictChecksMock,
  resolveConflictCheckMock,
  runConflictCheckMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  listConflictChecksMock: vi.fn(),
  resolveConflictCheckMock: vi.fn(),
  runConflictCheckMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listConflictChecks: listConflictChecksMock,
  resolveConflictCheck: resolveConflictCheckMock,
  runConflictCheck: runConflictCheckMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { ConflictCheckCard } from "@/components/matters/ConflictCheckCard";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function checkRecord(
  patch: Partial<ConflictCheckRecord> = {},
): ConflictCheckRecord {
  return {
    id: "check-1",
    matter_id: "matter-1",
    opposing_party_name: "Acme Private Limited",
    related_party_names: [],
    candidates: [],
    status: "cleared",
    resolution_note: null,
    resolved_by_membership_id: "member-1",
    resolved_at: "2026-07-22T09:01:00Z",
    ran_by_membership_id: "member-1",
    matter_lifecycle_version: 4,
    ran_at: "2026-07-22T09:00:00Z",
    created_at: "2026-07-22T09:00:00Z",
    ...patch,
  };
}

function renderCheck(
  check: ConflictCheckRecord,
  options: { lifecycleVersion?: number; opposingParty?: string | null } = {},
) {
  listConflictChecksMock.mockResolvedValue({
    matter_id: "matter-1",
    checks: [check],
  });
  return render(
    withClient(
      <ConflictCheckCard
        matterId="matter-1"
        matterLifecycleVersion={options.lifecycleVersion ?? 4}
        opposingParty={options.opposingParty ?? "Acme Private Limited"}
      />,
    ),
  );
}

describe("ConflictCheckCard historical evidence", () => {
  beforeEach(() => {
    listConflictChecksMock.mockReset();
    resolveConflictCheckMock.mockReset();
    runConflictCheckMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
  });

  it("keeps a same-lifecycle, normalized-party clearance current", async () => {
    renderCheck(
      checkRecord({ opposing_party_name: "  Acme,   Private Limited  " }),
      { opposingParty: "ACME PRIVATE LIMITED" },
    );

    expect(
      await screen.findByTestId("conflict-status-cleared"),
    ).toHaveTextContent("Cleared");
    expect(screen.queryByTestId("conflict-status-historical")).toBeNull();
    expect(screen.getByTestId("matter-conflict-card")).toHaveTextContent(
      /clients and matters/i,
    );
    expect(screen.getByTestId("matter-conflict-card")).not.toHaveTextContent(
      /contacts/i,
    );
  });

  it("projects a completed scan before the history revalidation finishes", async () => {
    listConflictChecksMock
      .mockResolvedValueOnce({ matter_id: "matter-1", checks: [] })
      .mockImplementationOnce(() => new Promise(() => undefined));
    runConflictCheckMock.mockResolvedValue(checkRecord());

    render(
      withClient(
        <ConflictCheckCard
          matterId="matter-1"
          matterLifecycleVersion={4}
          opposingParty="Acme Private Limited"
        />,
      ),
    );

    expect(
      await screen.findByText("No conflict check has been run yet."),
    ).toBeVisible();
    fireEvent.click(screen.getByTestId("conflict-run-open"));
    fireEvent.click(await screen.findByTestId("conflict-run-submit"));

    expect(await screen.findByTestId("conflict-status-cleared")).toBeVisible();
    await waitFor(() => expect(listConflictChecksMock).toHaveBeenCalledTimes(2));
  });

  it("labels a pre-reopen clearance historical and retains its original outcome", async () => {
    renderCheck(checkRecord({ matter_lifecycle_version: 2 }), {
      lifecycleVersion: 4,
    });

    const badge = await screen.findByTestId("conflict-status-historical");
    expect(badge).toHaveTextContent(/Historical \(stale\): Cleared/i);
    expect(badge).toHaveAttribute("data-original-status", "cleared");
    expect(screen.queryByTestId("conflict-status-cleared")).toBeNull();
    expect(screen.getByTestId("conflict-historical-notice")).toHaveTextContent(
      /lifecycle version 2/i,
    );
    expect(screen.getByTestId("conflict-historical-notice")).toHaveTextContent(
      /does not block status changes/i,
    );
  });

  it("marks a party-scope mismatch historical after normalization and hides resolution actions", async () => {
    renderCheck(
      checkRecord({
        status: "pending",
        resolved_by_membership_id: null,
        resolved_at: null,
        candidates: [
          {
            kind: "client",
            id: "client-1",
            name: "Legacy Counterparty",
            overlap_reason: "exact name match",
            similarity: 1,
          },
        ],
      }),
      { opposingParty: "Different Counterparty" },
    );

    expect(
      await screen.findByTestId("conflict-status-historical"),
    ).toHaveTextContent(/Pending review/i);
    expect(screen.getByTestId("conflict-historical-notice")).toHaveTextContent(
      /no longer matches/i,
    );
    expect(screen.queryByTestId("conflict-status-pending")).toBeNull();
    expect(screen.queryByTestId("conflict-resolve-clear")).toBeNull();
    expect(screen.queryByTestId("conflict-resolve-conflict")).toBeNull();
    expect(screen.queryByTestId("conflict-resolve-waive")).toBeNull();
  });

  // 5 December 2026: a match on a client or matter the reader cannot open
  // arrives as one line with no name of its own, and the server refuses a
  // decision from that reader, so no decision button is offered.
  it("shows a hidden match as one plain line and offers that reader no decision", async () => {
    renderCheck(
      checkRecord({
        status: "pending",
        resolved_by_membership_id: null,
        resolved_at: null,
        candidates: [
          { kind: "client", id: "client-1", name: "Acme Private Limited", overlap_reason: "exact name match", similarity: 1 },
          {
            kind: "matter",
            id: "hidden",
            name: "A record you cannot open",
            overlap_reason: "One of these names matched a client or matter you cannot open. Ask the workspace owner to review this check.",
            similarity: 0,
          },
        ],
      }),
    );

    expect(await screen.findByTestId("conflict-status-pending")).toBeInTheDocument();
    const hidden = screen.getByTestId("conflict-hidden-match");
    expect(hidden).toHaveTextContent("A record you cannot open");
    expect(hidden).toHaveTextContent("Ask the workspace owner to review this check.");
    // Neither a kind nor a closeness is shown for it: both would say something about what matched.
    expect(hidden).not.toHaveTextContent(/similarity|matter ·|client ·/i);
    // The match the reader may see is drawn as before.
    expect(screen.getByTestId("matter-conflict-card")).toHaveTextContent("client · Acme Private Limited");
    expect(screen.getByTestId("matter-conflict-card")).toHaveTextContent("similarity 100%");

    expect(screen.getByTestId("conflict-review-hidden-match")).toHaveTextContent(
      "Only someone who can open every matched record, such as the workspace owner, can clear, mark conflicted, or waive this result.",
    );
    expect(screen.queryByTestId("conflict-resolve-clear")).toBeNull();
    expect(screen.queryByTestId("conflict-resolve-conflict")).toBeNull();
    expect(screen.queryByTestId("conflict-resolve-waive")).toBeNull();
    expect(screen.queryByTestId("conflict-review-restricted")).toBeNull();
  });

  it("still offers the decision when every match can be seen", async () => {
    renderCheck(
      checkRecord({
        status: "pending",
        resolved_by_membership_id: null,
        resolved_at: null,
        candidates: [
          { kind: "client", id: "client-1", name: "Acme Private Limited", overlap_reason: "exact name match", similarity: 1 },
        ],
      }),
    );
    expect(await screen.findByTestId("conflict-resolve-clear")).toBeInTheDocument();
    expect(screen.queryByTestId("conflict-hidden-match")).toBeNull();
    expect(screen.queryByTestId("conflict-review-hidden-match")).toBeNull();
  });

  it("BUG-07: wraps more than 5 conflict candidates in an independent hidden-scrollbar scroll region", async () => {
    const manyCandidates = Array.from({ length: 8 }, (_, idx) => ({
      kind: (idx % 2 === 0 ? "client" : "matter") as "client" | "matter",
      id: `cand-${idx + 1}`,
      name: `Conflict Candidate ${idx + 1}`,
      overlap_reason: `Overlap reason for candidate ${idx + 1}`,
      similarity: Math.max(0.5, 1 - idx * 0.05),
    }));

    renderCheck(
      checkRecord({
        status: "pending",
        resolved_by_membership_id: null,
        resolved_at: null,
        candidates: manyCandidates,
      }),
    );

    const scrollBox = await screen.findByTestId("conflict-candidates-scroll");
    expect(scrollBox).toHaveAttribute("role", "region");
    expect(scrollBox).toHaveAttribute("aria-label", "Conflict check matches");
    expect(scrollBox).toHaveAttribute("tabindex", "0");
    expect(scrollBox).toHaveAttribute("data-overflow", "true");
    expect(scrollBox).toHaveAttribute("data-total-candidates", "8");
    expect(scrollBox).toHaveClass(
      "max-h-[21rem]",
      "overflow-y-auto",
      "overscroll-contain",
      "scrollbar-none",
    );
    expect(screen.getAllByTestId("conflict-candidate-item")).toHaveLength(8);
    expect(screen.getByTestId("conflict-candidates-overflow-hint")).toHaveTextContent(
      /Showing first 5 of 8 matches/i,
    );
  });

  it("BUG-07: does not apply overflow scroll cap when 5 or fewer conflict candidates exist", async () => {
    const fiveCandidates = Array.from({ length: 5 }, (_, idx) => ({
      kind: "client" as const,
      id: `small-${idx + 1}`,
      name: `Small Candidate ${idx + 1}`,
      overlap_reason: "Name overlap",
      similarity: 0.9,
    }));

    renderCheck(
      checkRecord({
        status: "pending",
        resolved_by_membership_id: null,
        resolved_at: null,
        candidates: fiveCandidates,
      }),
    );

    const scrollBox = await screen.findByTestId("conflict-candidates-scroll");
    expect(scrollBox).toHaveAttribute("data-overflow", "false");
    expect(scrollBox).not.toHaveClass("overflow-y-auto");
    expect(screen.queryByTestId("conflict-candidates-overflow-hint")).toBeNull();
  });
});
