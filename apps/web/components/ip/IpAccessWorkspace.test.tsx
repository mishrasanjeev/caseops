import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  applyIpAccessChangeMock,
  fetchIpAccessPanelMock,
  listCompanyUsersMock,
  listTeamsMock,
  previewIpAccessChangeMock,
} = vi.hoisted(() => ({
  applyIpAccessChangeMock: vi.fn(),
  fetchIpAccessPanelMock: vi.fn(),
  listCompanyUsersMock: vi.fn(),
  listTeamsMock: vi.fn(),
  previewIpAccessChangeMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/endpoints")>()),
  applyIpAccessChange: applyIpAccessChangeMock,
  fetchIpAccessPanel: fetchIpAccessPanelMock,
  listCompanyUsers: listCompanyUsersMock,
  listTeams: listTeamsMock,
  previewIpAccessChange: previewIpAccessChangeMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { IpAccessWorkspace } from "@/components/ip/IpAccessWorkspace";
import type { IpDocket } from "@/lib/api/endpoints";

const docket = {
  id: "ip-1",
  title: "CASEOPS",
  access_policy_version: 3,
} as IpDocket;

const panel = {
  docket_id: "ip-1",
  docket_title: "CASEOPS",
  restricted: true,
  access_policy_version: 3,
  linked_matter_id: "matter-1",
  grants: [],
  walls: [],
  active_internal_membership_count: 1,
  queued_delivery_count: 2,
  excluded_persistence: ["portal_access", "access_reviews", "emergency_access"],
};

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("IpAccessWorkspace", () => {
  beforeEach(() => {
    fetchIpAccessPanelMock.mockReset().mockResolvedValue(panel);
    listCompanyUsersMock.mockReset().mockResolvedValue({
      company_id: "company-1",
      company_slug: "firm",
      users: [
        {
          membership_id: "membership-2",
          full_name: "Priya Reviewer",
          email: "priya@example.test",
          role: "member",
          membership_active: true,
          user_id: "user-2",
          user_active: true,
          created_at: "2026-08-16T00:00:00Z",
        },
      ],
    });
    listTeamsMock.mockReset().mockResolvedValue({ teams: [], team_scoping_enabled: true });
    previewIpAccessChangeMock.mockReset().mockResolvedValue({
      docket_id: "ip-1",
      access_policy_version: 3,
      action: "grant",
      preview_token: "preview-token",
      affected_memberships: [
        {
          membership_id: "membership-2",
          label: "Priya Reviewer",
          before_visible: false,
          after_visible: true,
          linked_matter_visible: false,
        },
      ],
      visibility_gain_count: 1,
      visibility_loss_count: 0,
      queued_delivery_recheck_count: 2,
      document_count: 4,
      linked_matter_id: "matter-1",
      linked_matter_mismatch: true,
      warnings: ["Linked Matter visibility differs; permissions will not be copied."],
      requires_step_up: true,
    });
    applyIpAccessChangeMock.mockReset().mockResolvedValue({
      action: "grant",
      invalidation_operation_id: "operation-1",
      visibility_gain_count: 1,
      visibility_loss_count: 0,
      queued_delivery_recheck_count: 2,
      panel: { ...panel, access_policy_version: 4 },
    });
  });

  it("shows progress while an access preview is being calculated", async () => {
    previewIpAccessChangeMock.mockImplementation(() => new Promise(() => undefined));
    render(withClient(<IpAccessWorkspace docket={docket} onChanged={vi.fn()} />));

    const workspace = await screen.findByTestId("ip-access-workspace");
    await within(workspace).findByText("Restricted");
    fireEvent.change(within(workspace).getByLabelText("Reason for change"), {
      target: { value: "Conflict clearance completed." },
    });
    fireEvent.change(within(workspace).getByLabelText("Person or team"), {
      target: { value: "membership-2" },
    });
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview grant" }));

    expect(await within(workspace).findByRole("status")).toHaveTextContent(
      "Calculating the affected people, documents, and queued deliveries",
    );
    expect(
      within(workspace).getAllByRole("button", { name: "Previewing access change..." }),
    ).toHaveLength(2);
  });

  it("previews and confirms an independently versioned grant on a narrow viewport", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
    const onChanged = vi.fn().mockResolvedValue(undefined);
    render(withClient(<IpAccessWorkspace docket={docket} onChanged={onChanged} />));

    const workspace = await screen.findByTestId("ip-access-workspace");
    expect(await within(workspace).findByText("Restricted")).toBeVisible();
    expect(within(workspace).getByText("v3")).toBeVisible();
    expect(within(workspace).getByText(/Linked Matter permissions are never copied/i)).toBeVisible();

    fireEvent.change(within(workspace).getByLabelText("Reason for change"), {
      target: { value: "Conflict clearance completed." },
    });
    fireEvent.change(within(workspace).getByLabelText("Person or team"), {
      target: { value: "membership-2" },
    });
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview grant" }));

    await waitFor(() =>
      expect(previewIpAccessChangeMock).toHaveBeenCalledWith("ip-1", {
        action: "grant",
        expectedAccessPolicyVersion: 3,
        reason: "Conflict clearance completed.",
        subjectType: "membership",
        subjectId: "membership-2",
        effectiveFrom: null,
        expiresAt: null,
      }),
    );
    const preview = await within(workspace).findByTestId("ip-access-preview");
    expect(within(preview).getByText("Gains: 1")).toBeVisible();
    expect(within(preview).getByText("Queued deliveries: 2")).toBeVisible();
    expect(within(preview).getByText(/permissions will not be copied/i)).toBeVisible();

    fireEvent.click(within(preview).getByRole("button", { name: "Apply access change" }));
    await waitFor(() => expect(applyIpAccessChangeMock).toHaveBeenCalledTimes(1));
    expect(applyIpAccessChangeMock).toHaveBeenCalledWith(
      "ip-1",
      expect.objectContaining({ expectedAccessPolicyVersion: 3, subjectId: "membership-2" }),
      "preview-token",
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it("BUG-020 offers an Edit (pencil) action on active grants only, validates window & reason, previews update_grant, and applies with step-up token", async () => {
    const activeGrant = {
      id: "grant-active-1",
      subject_type: "membership" as const,
      subject_id: "membership-2",
      subject_label: "Priya Reviewer",
      access_level: "member" as const,
      reason: "Initial review assignment",
      effective_from: "2026-12-01T09:00:00Z",
      expires_at: "2026-12-20T09:00:00Z",
      revoked_at: null,
      granted_by_membership_id: "membership-1",
      revoked_by_membership_id: null,
      record_version: 1,
      created_at: "2026-12-01T09:00:00Z",
    };
    const revokedGrant = {
      ...activeGrant,
      id: "grant-revoked-2",
      subject_label: "Former Reviewer",
      revoked_at: "2026-12-02T09:00:00Z",
    };
    fetchIpAccessPanelMock.mockResolvedValue({
      ...panel,
      grants: [activeGrant, revokedGrant],
    });
    previewIpAccessChangeMock.mockResolvedValue({
      docket_id: "ip-1",
      access_policy_version: 3,
      action: "update_grant",
      preview_token: "update-preview-token",
      affected_memberships: [],
      visibility_gain_count: 0,
      visibility_loss_count: 0,
      queued_delivery_recheck_count: 1,
      document_count: 4,
      linked_matter_id: "matter-1",
      linked_matter_mismatch: false,
      warnings: [],
      requires_step_up: true,
    });
    applyIpAccessChangeMock.mockResolvedValue({
      action: "update_grant",
      invalidation_operation_id: "op-2",
      visibility_gain_count: 0,
      visibility_loss_count: 0,
      queued_delivery_recheck_count: 1,
      panel: { ...panel, access_policy_version: 4, grants: [activeGrant, revokedGrant] },
    });

    const onChanged = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(withClient(<IpAccessWorkspace docket={docket} onChanged={onChanged} />));

    const workspace = await screen.findByTestId("ip-access-workspace");
    // Active grant has pencil edit IconButton (Tooltip); revoked grant does not.
    const editBtn = await within(workspace).findByRole("button", { name: "Edit grant for Priya Reviewer" });
    expect(editBtn).toHaveAccessibleName("Edit grant for Priya Reviewer");
    expect(within(workspace).queryByRole("button", { name: "Edit grant for Former Reviewer" })).not.toBeInTheDocument();

    fireEvent.click(editBtn);
    const editForm = await within(workspace).findByTestId("ip-access-grant-edit-grant-active-1");
    expect(within(editForm).getByLabelText("Reason for change")).toHaveValue("Initial review assignment");

    // Inverted effective_from / expires_at blocks preview.
    fireEvent.change(within(editForm).getByLabelText("Effective from"), { target: { value: "2026-12-25T10:00" } });
    fireEvent.change(within(editForm).getByLabelText("Expires at"), { target: { value: "2026-12-20T10:00" } });
    expect(within(editForm).getByRole("alert")).toHaveTextContent("Expires at must be later than Effective from.");
    expect(within(editForm).getByRole("button", { name: "Preview grant update" })).toBeDisabled();

    // Valid window & reason triggers update_grant preview -> apply flow.
    fireEvent.change(within(editForm).getByLabelText("Expires at"), { target: { value: "2026-12-30T10:00" } });
    fireEvent.change(within(editForm).getByLabelText("Reason for change"), { target: { value: "Extended external review window" } });
    fireEvent.click(within(editForm).getByRole("button", { name: "Preview grant update" }));

    await waitFor(() => expect(previewIpAccessChangeMock).toHaveBeenCalledWith("ip-1", {
      action: "update_grant",
      expectedAccessPolicyVersion: 3,
      reason: "Extended external review window",
      grantId: "grant-active-1",
      effectiveFrom: new Date("2026-12-25T10:00").toISOString(),
      expiresAt: new Date("2026-12-30T10:00").toISOString(),
    }));

    const preview = await within(workspace).findByTestId("ip-access-preview");
    fireEvent.click(within(preview).getByRole("button", { name: "Apply access change" }));
    await waitFor(() => expect(applyIpAccessChangeMock).toHaveBeenCalledWith(
      "ip-1",
      expect.objectContaining({ action: "update_grant", grantId: "grant-active-1" }),
      "update-preview-token",
    ));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));

    // Unauthorized users (canManage=false) do not see edit or revoke buttons.
    rerender(withClient(<IpAccessWorkspace docket={docket} onChanged={onChanged} canManage={false} />));
    expect(within(workspace).queryByRole("button", { name: "Edit grant for Priya Reviewer" })).not.toBeInTheDocument();
    expect(within(workspace).queryByRole("button", { name: "Preview revoke access for Priya Reviewer" })).not.toBeInTheDocument();
  });

  it("handles panel load failure retry, team wall preview, policy toggle, revocation, cancel, and mutation errors", async () => {
    const { toast } = await import("sonner");
    fetchIpAccessPanelMock.mockRejectedValueOnce(new Error("Access panel unavailable"));
    listTeamsMock.mockResolvedValue({
      teams: [
        { id: "team-1", name: "IP Litigation", member_count: 4, is_active: true },
        { id: "team-2", name: "Retired Team", member_count: 1, is_active: false },
      ],
      team_scoping_enabled: true,
    });
    const activeGrant = {
      id: "grant-1",
      subject_type: "membership" as const,
      subject_id: "membership-2",
      subject_label: "Priya Reviewer",
      access_level: "member" as const,
      reason: "Review assignment",
      effective_from: null,
      expires_at: null,
      revoked_at: null,
      granted_by_membership_id: "membership-1",
      revoked_by_membership_id: null,
      record_version: 1,
      created_at: "2026-12-01T09:00:00Z",
    };
    const activeWall = {
      id: "wall-1",
      subject_type: "team" as const,
      subject_id: "team-1",
      subject_label: "IP Litigation",
      reason: "Conflict wall",
      effective_from: "2026-12-01T09:00:00Z",
      expires_at: "2026-12-31T09:00:00Z",
      revoked_at: null,
      created_by_membership_id: "membership-1",
      revoked_by_membership_id: null,
      record_version: 1,
      created_at: "2026-12-01T09:00:00Z",
    };
    fetchIpAccessPanelMock.mockResolvedValue({
      ...panel,
      grants: [activeGrant],
      walls: [activeWall],
    });

    render(withClient(<IpAccessWorkspace docket={docket} onChanged={vi.fn()} />));
    const workspace = await screen.findByTestId("ip-access-workspace");
    expect(await within(workspace).findByText("Access panel unavailable")).toBeVisible();
    fireEvent.click(within(workspace).getByRole("button", { name: "Retry" }));
    await within(workspace).findByText("IP Litigation");

    // Toggle edit form open, blur empty reason, click Cancel, and toggle closed by clicking pencil twice
    const editBtn = within(workspace).getByRole("button", { name: "Edit grant for Priya Reviewer" });
    fireEvent.click(editBtn);
    const editForm = within(workspace).getByTestId("ip-access-grant-edit-grant-1");
    const editReason = within(editForm).getByLabelText("Reason for change");
    fireEvent.change(editReason, { target: { value: "no" } });
    fireEvent.blur(editReason);
    fireEvent.click(within(editForm).getByRole("button", { name: "Cancel" }));
    expect(within(workspace).queryByTestId("ip-access-grant-edit-grant-1")).not.toBeInTheDocument();
    fireEvent.click(editBtn);
    expect(within(workspace).getByTestId("ip-access-grant-edit-grant-1")).toBeVisible();
    fireEvent.click(editBtn);
    expect(within(workspace).queryByTestId("ip-access-grant-edit-grant-1")).not.toBeInTheDocument();

    // Switch to Team + ethical wall + valid effective/expiry window
    fireEvent.change(within(workspace).getByLabelText("Reason for change"), {
      target: { value: "Conflict wall required for litigation team." },
    });
    fireEvent.change(within(workspace).getByLabelText("Change"), { target: { value: "add_wall" } });
    fireEvent.change(within(workspace).getByLabelText("Subject type"), { target: { value: "team" } });
    expect(within(workspace).queryByRole("option", { name: /Retired Team/ })).not.toBeInTheDocument();
    fireEvent.change(within(workspace).getByLabelText("Person or team"), { target: { value: "team-1" } });
    fireEvent.change(within(workspace).getByLabelText("Effective from"), { target: { value: "2026-12-10T10:00" } });
    fireEvent.change(within(workspace).getByLabelText("Expires at"), { target: { value: "2026-12-20T10:00" } });

    // Preview policy toggle -> cancel preview
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview default access" }));
    await waitFor(() =>
      expect(previewIpAccessChangeMock).toHaveBeenCalledWith("ip-1", {
        action: "set_restricted",
        expectedAccessPolicyVersion: 3,
        reason: "Conflict wall required for litigation team.",
        restricted: false,
      }),
    );
    const previewBox = await within(workspace).findByTestId("ip-access-preview");
    fireEvent.click(within(previewBox).getByRole("button", { name: "Cancel" }));
    expect(within(workspace).queryByTestId("ip-access-preview")).not.toBeInTheDocument();

    // Revoke grant & revoke wall
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview revoke access for Priya Reviewer" }));
    await waitFor(() =>
      expect(previewIpAccessChangeMock).toHaveBeenCalledWith("ip-1", expect.objectContaining({
        action: "revoke_grant",
        grantId: "grant-1",
      })),
    );
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview revoke access for IP Litigation" }));
    await waitFor(() =>
      expect(previewIpAccessChangeMock).toHaveBeenCalledWith("ip-1", expect.objectContaining({
        action: "revoke_wall",
        wallId: "wall-1",
      })),
    );

    // Apply error toast
    applyIpAccessChangeMock.mockRejectedValueOnce(new Error("MFA step-up required"));
    const previewBox2 = await within(workspace).findByTestId("ip-access-preview");
    fireEvent.click(within(previewBox2).getByRole("button", { name: "Apply access change" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("MFA step-up required"));

    // Preview error toast
    previewIpAccessChangeMock.mockRejectedValueOnce(new Error("Stale access policy version"));
    fireEvent.click(within(workspace).getByRole("button", { name: "Preview ethical wall" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Stale access policy version"));
  });
});

