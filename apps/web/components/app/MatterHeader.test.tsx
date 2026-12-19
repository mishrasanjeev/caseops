import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/app/MatterTeamPicker", () => ({
  MatterTeamPicker: ({
    matterId,
    disabled,
  }: {
    matterId: string;
    currentTeamId?: string | null;
    expectedUpdatedAt?: string | null;
    disabled?: boolean;
  }) => (
    <div data-testid="mock-team-picker" data-matter-id={matterId} data-disabled={String(Boolean(disabled))} />
  ),
}));

vi.mock("@/components/matters/MatterActionsMenu", () => ({
  MatterActionsMenu: ({ matter }: { matter: { id: string } }) => (
    <div data-testid="mock-actions-menu" data-matter-id={matter.id} />
  ),
}));

import { MatterHeader } from "@/components/app/MatterHeader";
import type { WorkspaceMatter } from "@/lib/api/workspace-types";

function makeMatter(overrides: Partial<WorkspaceMatter> = {}): WorkspaceMatter {
  return {
    id: "m-1",
    matter_code: "LIT-2026-001",
    title: "Apex Corp v. Zenith Logistics",
    status: "active",
    practice_area: "Commercial Litigation",
    forum_level: "high_court",
    court_name: "High Court of Delhi",
    court_website_url: "https://delhihighcourt.nic.in",
    next_hearing_on: "2026-06-15",
    client_name: "Apex Corp",
    opposing_party: "Zenith Logistics",
    claim_amount_minor: 50000000,
    claim_currency: "INR",
    has_stay: true,
    has_interim_order: true,
    team_id: "team-1",
    updated_at: "2026-05-01T10:00:00Z",
    ...overrides,
  } as WorkspaceMatter;
}

describe("MatterHeader", () => {
  it("renders title, badges, opposing party, facts strip, and enabled team picker for active matter", () => {
    render(<MatterHeader matter={makeMatter()} />);

    expect(screen.getByRole("link", { name: /All matters/i })).toHaveAttribute("href", "/app/matters");
    expect(screen.getByRole("heading", { level: 1, name: "Apex Corp v. Zenith Logistics" })).toBeInTheDocument();
    expect(screen.getByText("Commercial Litigation")).toBeInTheDocument();
    expect(screen.getByText("Stay active")).toBeInTheDocument();
    expect(screen.getByText("Interim order")).toBeInTheDocument();
    expect(screen.getByTestId("matter-court-badge")).toBeInTheDocument();
    expect(screen.getAllByText(/Apex Corp/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Zenith Logistics/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId("matter-header-facts")).toHaveTextContent("LIT-2026-001");
    expect(screen.getByTestId("mock-team-picker")).toHaveAttribute("data-disabled", "false");
    expect(screen.getByTestId("mock-actions-menu")).toHaveAttribute("data-matter-id", "m-1");
  });

  it("handles disposed matter, missing optional fields, and Client fallback cleanly", () => {
    const { rerender } = render(
      <MatterHeader
        matter={makeMatter({
          status: "disposed",
          practice_area: null,
          forum_level: null,
          court_name: null,
          court_website_url: null,
          next_hearing_on: null,
          client_name: null,
          opposing_party: "State of Maharashtra",
          claim_amount_minor: null,
          has_stay: false,
          has_interim_order: false,
        })}
      />,
    );

    expect(screen.queryByText("Stay active")).not.toBeInTheDocument();
    expect(screen.queryByText("Interim order")).not.toBeInTheDocument();
    expect(screen.getByText(/State of Maharashtra/)).toBeInTheDocument();
    expect(screen.getByTestId("mock-team-picker")).toHaveAttribute("data-disabled", "true");
    expect(screen.getByTestId("matter-header-facts")).toHaveTextContent("—");

    // Also cover no opposing_party branch
    rerender(<MatterHeader matter={makeMatter({ title: "Apex Standalone Matter", opposing_party: null })} />);
    expect(screen.queryByText(/v\./)).not.toBeInTheDocument();
  });
});
