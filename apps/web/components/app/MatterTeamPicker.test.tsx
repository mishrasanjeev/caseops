import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { assignMatterTeamMock, listTeamsMock, useCapabilityMock } = vi.hoisted(() => ({
  assignMatterTeamMock: vi.fn(),
  listTeamsMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignMatterTeam: assignMatterTeamMock,
  listTeams: listTeamsMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";

describe("MatterTeamPicker", () => {
  beforeEach(() => {
    assignMatterTeamMock.mockReset();
    listTeamsMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    listTeamsMock.mockResolvedValue({
      team_scoping_enabled: true,
      teams: [
        { id: "team-1", name: "Litigation" },
        { id: "team-2", name: "Corporate" },
      ],
    });
    assignMatterTeamMock.mockResolvedValue({ id: "matter-42", team_id: "team-1" });
  });

  it("invalidates ['matters', matterId, 'workspace'] after assigning a team", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId={null}
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    const trigger = await screen.findByRole("combobox");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Litigation" }));

    await waitFor(() =>
      expect(assignMatterTeamMock).toHaveBeenCalledWith({
        matterId: "matter-42",
        teamId: "team-1",
        expectedUpdatedAt: "2026-12-10T00:00:00Z",
      }),
    );

    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["matters", "matter-42", "workspace"],
      }),
    );
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ["matter-workspace", "matter-42"],
    });
  });
});
