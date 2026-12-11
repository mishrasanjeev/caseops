import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities", () => ({
  useCapability: () => true,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import AdminPage from "@/app/app/admin/page";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("AdminPage External Portal Access — OC multi-task invite & grant revocation (§3, §13)", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/tenant-ai-policy")) {
        return jsonResponse({ company_id: "c1", predictive_bench_strategy_enabled: false });
      }
      if (url.includes("/api/admin/ai-token-governance")) {
        return jsonResponse({
          company_id: "c1",
          period_start: "2026-12-01T00:00:00Z",
          period_end: "2027-01-01T00:00:00Z",
          firm_quota_tokens: 100000,
          user_quota_tokens: 25000,
          warning_threshold_percent: 90,
          firm_used_tokens: 0,
          firm_remaining_tokens: 100000,
          firm_state: "ok",
          top_users: [],
          usage_by_matter: [],
          usage_by_purpose_model: [],
        });
      }
      if (url.includes("/api/matters/ethical-walls")) {
        return jsonResponse({ walls: [], truncated: false });
      }
      if (url.includes("/api/matters/")) {
        return jsonResponse({
          matters: [
            {
              id: "matter-1",
              matter_code: "OC-001",
              title: "State v Mehta",
              client_name: "Client",
              opposing_party: "State",
              status: "active",
              lifecycle_version: 1,
              practice_area: "Commercial",
              forum_level: "high_court",
              court_name: "Delhi High Court",
              judge_name: null,
              description: null,
              next_hearing_on: null,
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-01T00:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/admin/portal/matter-grants/grant-1/revoke")) {
        return jsonResponse({
          id: "grant-1",
          portal_user_id: "pu-1",
          portal_user_name: "Adv. Rohan",
          portal_user_email: "rohan@counsel.in",
          role: "outside_counsel",
          matter_id: "matter-1",
          matter_title: "State v Mehta",
          matter_code: "OC-001",
          granted_at: "2026-12-01T00:00:00Z",
          revoked_at: "2026-12-10T00:00:00Z",
          row_version: 2,
          active: false,
        });
      }
      if (url.includes("/api/admin/portal/matter-grants")) {
        return jsonResponse({
          grants: [
            {
              id: "grant-1",
              portal_user_id: "pu-1",
              portal_user_name: "Adv. Rohan",
              portal_user_email: "rohan@counsel.in",
              role: "outside_counsel",
              matter_id: "matter-1",
              matter_title: "State v Mehta",
              matter_code: "OC-001",
              granted_at: "2026-12-01T00:00:00Z",
              revoked_at: null,
              row_version: 1,
              active: true,
            },
          ],
        });
      }
      if (url.includes("/api/admin/portal/invitations")) {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        return jsonResponse(
          {
            portal_user: {
              id: "pu-1",
              company_id: "c1",
              email: body.email,
              full_name: body.full_name,
              role: body.role,
              last_signed_in_at: null,
            },
            grants: [],
            tasks: (body.tasks ?? []).map((t: { title: string }, i: number) => ({
              id: `t-${i}`,
              title: t.title,
            })),
          },
          201,
        );
      }
      return jsonResponse({});
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function renderAdmin() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <AdminPage />
      </QueryClientProvider>,
    );
  }

  it("§3 enforces the Can Upload permission guard and sends multiple assigned tasks with the invite", async () => {
    const user = userEvent.setup();
    renderAdmin();

    await user.type(screen.getByTestId("portal-invite-name"), "Adv. Rohan");
    await user.type(screen.getByTestId("portal-invite-email"), "rohan@counsel.in");
    await user.selectOptions(screen.getByTestId("portal-invite-role"), "outside_counsel");
    await waitFor(() => expect(screen.getByLabelText("Matter grant")).not.toBeDisabled());
    await user.selectOptions(screen.getByLabelText("Matter grant"), "matter-1");

    await user.click(screen.getByTestId("portal-invite-add-task"));
    await user.type(screen.getByTestId("portal-invite-task-title-0"), "Draft");
    await user.click(screen.getByTestId("portal-invite-add-task"));
    await user.type(screen.getByTestId("portal-invite-task-title-1"), "Prepare Points");

    // Turning off Can Upload while tasks require documents MUST show alert and disable submit
    await user.click(screen.getByTestId("portal-invite-can-upload"));
    expect(screen.getByTestId("portal-invite-upload-guard")).toBeInTheDocument();
    expect(screen.getByTestId("portal-invite-submit")).toBeDisabled();

    // Re-enable Can Upload -> submit enabled and sends both tasks
    await user.click(screen.getByTestId("portal-invite-can-upload"));
    expect(screen.queryByTestId("portal-invite-upload-guard")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("portal-invite-submit"));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes("/api/admin/portal/invitations")),
      ).toBe(true),
    );
    const inviteCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("/api/admin/portal/invitations"),
    )!;
    const payload = JSON.parse(String(inviteCall[1].body));
    expect(payload.tasks.map((t: { title: string }) => t.title)).toEqual([
      "Draft",
      "Prepare Points",
    ]);
  });

  it("§13 lists active portal grants and revokes only after ConfirmDialog confirmation", async () => {
    const user = userEvent.setup();
    renderAdmin();

    await user.click(screen.getByTestId("portal-grants-toggle"));
    expect(await screen.findByTestId("portal-grant-row-grant-1")).toBeInTheDocument();

    await user.click(screen.getByTestId("portal-grant-revoke-grant-1"));
    expect(screen.getByTestId("portal-grant-revoke-dialog")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Revoke access" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/api/admin/portal/matter-grants/grant-1/revoke"),
        ),
      ).toBe(true),
    );
  });
});
