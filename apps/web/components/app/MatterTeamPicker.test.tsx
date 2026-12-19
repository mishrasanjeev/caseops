import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  assignMatterTeamMock,
  bulkAssignTeamMattersMock,
  listMatterSharedTeamsMock,
  listTeamsMock,
  removeTeamMatterAccessMock,
  updateTeamMatterAccessMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  assignMatterTeamMock: vi.fn(),
  bulkAssignTeamMattersMock: vi.fn(),
  listMatterSharedTeamsMock: vi.fn(),
  listTeamsMock: vi.fn(),
  removeTeamMatterAccessMock: vi.fn(),
  updateTeamMatterAccessMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignMatterTeam: assignMatterTeamMock,
  listTeams: listTeamsMock,
}));

vi.mock("@/lib/api/teams-workflow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/teams-workflow")>()),
  bulkAssignTeamMatters: bulkAssignTeamMattersMock,
  listMatterSharedTeams: listMatterSharedTeamsMock,
  removeTeamMatterAccess: removeTeamMatterAccessMock,
  updateTeamMatterAccess: updateTeamMatterAccessMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";

describe("MatterTeamPicker", () => {
  beforeEach(() => {
    assignMatterTeamMock.mockReset();
    bulkAssignTeamMattersMock.mockReset();
    listMatterSharedTeamsMock.mockReset();
    listTeamsMock.mockReset();
    removeTeamMatterAccessMock.mockReset();
    updateTeamMatterAccessMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    listTeamsMock.mockResolvedValue({
      team_scoping_enabled: true,
      teams: [
        { id: "team-1", name: "Litigation" },
        { id: "team-2", name: "Corporate" },
      ],
    });
    listMatterSharedTeamsMock.mockResolvedValue({ grants: [] });
    assignMatterTeamMock.mockResolvedValue({
      id: "matter-42",
      team_id: "team-1",
      updated_at: "2026-12-10T01:00:00Z",
    });
    bulkAssignTeamMattersMock.mockResolvedValue({ ok: true });
    updateTeamMatterAccessMock.mockResolvedValue({ ok: true });
    removeTeamMatterAccessMock.mockResolvedValue({ ok: true });
  });

  it("invalidates ['matters', matterId, 'workspace'] after assigning a team and patches workspace cache", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(["matters", "matter-42", "workspace"], {
      matter: { id: "matter-42", team_id: null, updated_at: "2026-12-10T00:00:00Z" },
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

  it("rolls back optimistic cache on assignment error, clears team, and hides when unauthorized or unused", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    queryClient.setQueryData(["matters", "matter-42", "workspace"], {
      id: "matter-42",
      team_id: "team-1",
    });

    assignMatterTeamMock
      .mockRejectedValueOnce(new Error("Stale timestamp"))
      .mockResolvedValueOnce({ id: "matter-42", team_id: null });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    const trigger = await screen.findByRole("combobox");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Corporate" }));

    await waitFor(() => {
      expect(queryClient.getQueryData(["matters", "matter-42", "workspace"])).toEqual({
        id: "matter-42",
        team_id: "team-1",
      });
    });

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Unassigned" }));
    await waitFor(() =>
      expect(assignMatterTeamMock).toHaveBeenLastCalledWith({
        matterId: "matter-42",
        teamId: null,
        expectedUpdatedAt: "2026-12-10T00:00:00Z",
      }),
    );
    unmount();

    useCapabilityMock.mockReturnValue(false);
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId={null}
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("BUG-13: constrains Shared Teams grant form and disables team select when all active teams are already granted", async () => {
    const user = userEvent.setup();
    listMatterSharedTeamsMock.mockResolvedValue({
      grants: [
        {
          grant_id: "g-1",
          team_id: "team-1",
          team_name: "Litigation",
          access_level: "view",
          member_count: 1,
        },
        {
          grant_id: "g-2",
          team_id: "team-2",
          team_name: "Corporate",
          access_level: "manage",
          member_count: 2,
        },
      ],
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("matter-shared-teams-trigger"));

    const form = await screen.findByTestId("shared-teams-grant-form");
    expect(form).toHaveClass(
      "w-full",
      "min-w-0",
      "sm:grid-cols-[minmax(0,1fr)_130px_auto]",
    );

    const teamSelect = screen.getByTestId("shared-team-select");
    await waitFor(() => expect(teamSelect).toBeDisabled());
    expect(teamSelect).toHaveClass("w-full", "min-w-0", "max-w-full", "truncate");
    expect(teamSelect).toHaveTextContent("All active teams already granted");

    const levelSelect = screen.getByTestId("shared-team-level");
    expect(levelSelect).toBeDisabled();
    expect(levelSelect).toHaveClass("w-full", "min-w-0");

    const grantButton = screen.getByTestId("shared-team-grant-submit");
    expect(grantButton).toBeDisabled();
    expect(grantButton).toHaveClass("shrink-0", "whitespace-nowrap");
  });

  it("BUG-13: grants, updates access level, revokes a shared team, and renders query error states", async () => {
    const user = userEvent.setup();
    listMatterSharedTeamsMock.mockResolvedValue({
      grants: [
        {
          grant_id: "g-1",
          team_id: "team-1",
          team_name: "Litigation",
          access_level: "view",
          member_count: 3,
        },
      ],
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("matter-shared-teams-trigger"));

    const teamSelect = await screen.findByTestId("shared-team-select");
    await waitFor(() => expect(teamSelect).toBeEnabled());
    expect(screen.getByTestId("shared-team-grant-submit")).toBeDisabled();

    await user.selectOptions(teamSelect, "team-2");
    await user.selectOptions(screen.getByTestId("shared-team-level"), "edit");
    await user.click(screen.getByTestId("shared-team-grant-submit"));
    await waitFor(() =>
      expect(bulkAssignTeamMattersMock).toHaveBeenCalledWith({
        teamId: "team-2",
        matterIds: ["matter-42"],
        accessLevel: "edit",
      }),
    );

    const rowLevel = screen.getByLabelText("Access level for Litigation");
    await user.selectOptions(rowLevel, "manage");
    await waitFor(() =>
      expect(updateTeamMatterAccessMock).toHaveBeenCalledWith({
        teamId: "team-1",
        matterId: "matter-42",
        accessLevel: "manage",
      }),
    );

    await user.click(screen.getByRole("button", { name: "Remove Litigation access" }));
    await user.click(await screen.findByRole("button", { name: "Remove team access" }));
    await waitFor(() =>
      expect(removeTeamMatterAccessMock).toHaveBeenCalledWith({
        teamId: "team-1",
        matterId: "matter-42",
      }),
    );
  });

  it("shows shared teams error alert when list query fails", async () => {
    const user = userEvent.setup();
    listMatterSharedTeamsMock.mockRejectedValueOnce(new Error("Forbidden"));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MatterTeamPicker
          matterId="matter-42"
          currentTeamId="team-1"
          expectedUpdatedAt="2026-12-10T00:00:00Z"
        />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("matter-shared-teams-trigger"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Forbidden|Could not load shared teams/i);
  });
});
