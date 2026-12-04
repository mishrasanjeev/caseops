import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";
import type { Team, TeamDeletionImpact } from "@/lib/api/endpoints";

// Aishwarya 2026-12-03 row 3: Delete on a team that has members removed it at
// once. Delete must open a confirmation that names the team and its members,
// Cancel must leave it, and only the confirm button may send the DELETE.

const mocks = vi.hoisted(() => ({
  listTeams: vi.fn(), createTeam: vi.fn(), deleteTeam: vi.fn(), setTeamScoping: vi.fn(),
  getTeamDeletionImpact: vi.fn(), listCompanyUsers: vi.fn(), addTeamMember: vi.fn(),
  removeTeamMember: vi.fn(), updateTeamMemberLead: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock("@/lib/api/endpoints", () => mocks);
vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

import TeamsAdminPage from "@/app/app/admin/teams/page";

const team: Team = {
  id: "c3333333-3333-4333-8333-333333333333",
  company_id: "d4444444-4444-4444-8444-444444444444",
  name: "Litigation Partners",
  slug: "litigation-partners",
  kind: "team",
  description: "Commercial suits and writs.",
  is_active: true,
  member_count: 2,
  members: [
    {
      id: "e5555555-5555-4555-8555-555555555555", team_id: "c3333333-3333-4333-8333-333333333333",
      membership_id: "f6666666-6666-4666-8666-666666666666", member_name: "Asha Rao",
      member_email: "asha@nova-legal.example", is_lead: true, created_at: "2026-12-01T09:00:00Z",
    },
    {
      id: "a7777777-7777-4777-8777-777777777777", team_id: "c3333333-3333-4333-8333-333333333333",
      membership_id: "b8888888-8888-4888-8888-888888888888", member_name: "Vikram Iyer",
      member_email: "vikram@nova-legal.example", is_lead: false, created_at: "2026-12-01T09:05:00Z",
    },
  ],
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:05:00Z",
};

const clearImpact: TeamDeletionImpact = {
  team_id: team.id, team_name: team.name, member_count: 2, team_scoping_enabled: false,
  scoped_matter_count: 0, live_ethical_wall_count: 0, live_access_grant_count: 0,
  shared_ip_queue_count: 0, shared_ip_view_count: 0, can_delete: true, blocked_by: [],
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}><TeamsAdminPage /></QueryClientProvider>);
  return userEvent.setup();
}

async function openDeleteDialog(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("Litigation Partners");
  await user.click(screen.getByTestId("team-delete-litigation-partners"));
  // The row button only asks; it never sends the DELETE itself.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(mocks.deleteTeam).not.toHaveBeenCalled();
  await screen.findByText('Delete team "Litigation Partners"?');
  return within(screen.getByRole("alertdialog", { name: 'Delete team "Litigation Partners"?' }));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.listTeams.mockResolvedValue({ team_scoping_enabled: false, teams: [team] });
  mocks.getTeamDeletionImpact.mockResolvedValue(clearImpact);
});
afterEach(() => cleanup());

describe("Teams delete confirmation", () => {
  it("names the team and its member count, and Cancel keeps the team", async () => {
    const user = mount();
    const dialog = await openDeleteDialog(user);
    expect(mocks.deleteTeam).not.toHaveBeenCalled();
    await dialog.findByText(/2 members/);
    expect(dialog.getByText(/This cannot be undone/)).toBeVisible();
    expect(mocks.getTeamDeletionImpact).toHaveBeenCalledWith(team.id, expect.anything());
    // The safe choice has focus, so Enter on open does not delete.
    expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();

    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mocks.deleteTeam).not.toHaveBeenCalled();
    expect(screen.getByText("Litigation Partners")).toBeVisible();
  });

  it("deletes only after Delete team is confirmed, then refreshes the list", async () => {
    mocks.deleteTeam.mockResolvedValue(undefined);
    const user = mount();
    const dialog = await openDeleteDialog(user);
    const confirm = dialog.getByRole("button", { name: "Delete team" });
    await waitFor(() => expect(confirm).toBeEnabled());
    mocks.listTeams.mockResolvedValue({ team_scoping_enabled: false, teams: [] });
    await user.click(confirm);
    expect(mocks.deleteTeam).toHaveBeenCalledExactlyOnceWith(team.id);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByText(/No teams yet/);
    expect(mocks.success).toHaveBeenCalledWith("Team deleted.");
  });

  it("keeps the dialog open with the server's refusal and leaves the team listed", async () => {
    mocks.deleteTeam.mockRejectedValue(
      new ApiError(409, "Deleting Litigation Partners would lift 1 ethical wall that exclude this team.", {}),
    );
    const user = mount();
    const dialog = await openDeleteDialog(user);
    const confirm = dialog.getByRole("button", { name: "Delete team" });
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click(confirm);
    await dialog.findByText(/would lift 1 ethical wall/);
    expect(dialog.getByRole("alert")).toHaveTextContent("would lift 1 ethical wall");
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(mocks.error).not.toHaveBeenCalled();
    // The consequences are read again, so the dialog never shows a stale list.
    await waitFor(() => expect(mocks.getTeamDeletionImpact).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Litigation Partners")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mocks.deleteTeam).toHaveBeenCalledTimes(1);
  });

  it("states why a scoped team cannot be deleted and offers no delete", async () => {
    mocks.listTeams.mockResolvedValue({ team_scoping_enabled: true, teams: [team] });
    mocks.getTeamDeletionImpact.mockResolvedValue({
      ...clearImpact, team_scoping_enabled: true, scoped_matter_count: 3,
      live_ethical_wall_count: 1, can_delete: false, blocked_by: ["scoped_matters", "ethical_walls"],
    });
    const user = mount();
    const dialog = await openDeleteDialog(user);
    await dialog.findByText(/3 matters are assigned to this team/);
    expect(dialog.getByText(/open them to the rest of the firm/)).toBeVisible();
    expect(dialog.getByText(/1 ethical wall excludes this team/)).toBeVisible();
    expect(dialog.getByRole("button", { name: "Delete team" })).toBeDisabled();
    expect(mocks.deleteTeam).not.toHaveBeenCalled();
  });

  it("does not offer delete when the consequences cannot be read", async () => {
    mocks.getTeamDeletionImpact.mockRejectedValue(new ApiError(503, "Service unavailable", {}));
    const user = mount();
    const dialog = await openDeleteDialog(user);
    await dialog.findByText(/Could not check what this team controls/);
    expect(dialog.getByRole("button", { name: "Delete team" })).toBeDisabled();
    expect(mocks.deleteTeam).not.toHaveBeenCalled();
  });
});
