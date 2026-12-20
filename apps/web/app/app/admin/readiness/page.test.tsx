import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({ capabilityMock: vi.fn() }));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import EnterpriseReadinessPage from "@/app/app/admin/readiness/page";

// PG-107 (2026-05-01): TenantAIPolicyCard uses React Query, so the
// admin page now needs a QueryClientProvider in tests. Wrap render so
// existing tests don't have to change.
function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Enterprise readiness page", () => {
  let originalFetch: typeof globalThis.fetch;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;
  const fetchMock = vi.fn();
  let auditResponse: () => Promise<Response>;

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockImplementation(() => true);
    fetchMock.mockReset();
    auditResponse = async () =>
      new Response("row\n", {
        status: 200,
        headers: {
          "content-type": "application/jsonl",
          "content-disposition": 'attachment; filename="audit-export.jsonl"',
        },
      });
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/tenant-ai-policy")) {
        return jsonResponse({
          company_id: "company-1",
          predictive_bench_strategy_enabled: false,
        });
      }
      if (url.includes("/api/admin/ai-token-governance")) {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        return jsonResponse({
          company_id: "company-1",
          period_start: "2026-05-01T00:00:00Z",
          period_end: "2026-06-01T00:00:00Z",
          firm_quota_tokens:
            init?.method === "PATCH" ? body.firm_quota_tokens : 100000,
          user_quota_tokens:
            init?.method === "PATCH" ? body.user_quota_tokens : 25000,
          warning_threshold_percent:
            init?.method === "PATCH" ? body.warning_threshold_percent : 90,
          firm_used_tokens: 75000,
          firm_remaining_tokens: 25000,
          firm_state: "warning",
          top_users: [
            {
              actor_membership_id: "membership-1",
              user_label: "Owner One",
              used_tokens: 60000,
              run_count: 4,
              state: "warning",
              remaining_tokens: 0,
            },
          ],
          usage_by_matter: [
            {
              matter_id: "matter-1",
              matter_code: "EXT-001",
              matter_title: "External access matter",
              used_tokens: 60000,
              run_count: 3,
            },
          ],
          usage_by_purpose_model: [
            {
              purpose: "matter_summary",
              provider: "mock",
              model: "caseops-mock-1",
              used_tokens: 75000,
              run_count: 5,
            },
          ],
        });
      }
      if (url.includes("/api/admin/enterprise-readiness")) {
        return jsonResponse({
          enterprise_identity: {
            provider: "enterprise_identity",
            readiness_classification: "planned",
            oidc_status: "disabled",
            saml_status: "planned",
            scim_status: "planned",
            sso_enforcement_status: "disabled",
            enabled: false,
            not_enabled_reason:
              "SSO, SAML, and SCIM are readiness-only until an IdP UAT pass is recorded.",
            last_test_status: "not_run",
            last_tested_at: null,
            required_evidence: ["IdP metadata validated"],
          },
          agent_trust_plane: {
            provider: "agent_trust_plane",
            readiness_classification: "planned",
            autonomous_execution_enabled: false,
            grant_count: 0,
            active_grant_count: 0,
            execution_count: 0,
            blocked_execution_count: 0,
            not_enabled_reason: "Autonomous scoped-agent execution is not live.",
          },
          ai_governance: {
            provider: "ai_governance",
            readiness_classification: "review-first",
            approved_policy_count: 0,
            pending_policy_count: 0,
            blocked_policy_count: 0,
            legal_disclaimer_required: true,
            regression_gates_required: true,
          },
        });
      }
      if (url.includes("/api/admin/storage-governance")) {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        return jsonResponse({
          company_id: "company-1",
          used_bytes: 1073741824,
          quota_bytes:
            init?.method === "PATCH" ? body.quota_bytes : 5368709120,
          remaining_bytes:
            init?.method === "PATCH" && body.quota_bytes !== null
              ? Math.max(body.quota_bytes - 1073741824, 0)
              : 4294967296,
          max_upload_size_bytes: 26214400,
          state: "ok",
          warning_threshold_percent: 90,
          usage_by_matter: [
            {
              matter_id: "matter-1",
              matter_code: "EXT-001",
              matter_title: "External access matter",
              used_bytes: 1073741824,
              attachment_count: 2,
            },
          ],
          largest_files: [
            {
              attachment_id: "file-1",
              matter_id: "matter-1",
              matter_code: "EXT-001",
              matter_title: "External access matter",
              original_filename: "pleading.pdf",
              size_bytes: 1048576,
            },
          ],
          archive_candidates: [],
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
              matter_code: "EXT-001",
              title: "External access matter",
              client_name: "Client",
              opposing_party: "Counterparty",
              status: "active",
              lifecycle_version: 1,
              practice_area: "Commercial",
              forum_level: "high_court",
              court_name: "Delhi High Court",
              judge_name: null,
              description: null,
              next_hearing_on: null,
              created_at: "2026-05-05T00:00:00Z",
              updated_at: "2026-05-05T00:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/admin/portal/invitations")) {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        return jsonResponse(
          {
            portal_user: {
              id: "portal-user-1",
              company_id: "company-1",
              email: body.email,
              full_name: body.full_name,
              role: body.role,
              last_signed_in_at: null,
            },
            grants: [
              {
                id: "grant-1",
                matter_id: body.matter_ids?.[0],
                role: body.role,
                scope_json: {
                  can_upload: body.can_upload,
                  can_invoice: body.can_invoice,
                  can_reply: body.can_reply,
                },
                granted_at: "2026-05-05T00:00:00Z",
                revoked_at: null,
              },
            ],
            debug_token: "debug-token",
          },
          201,
        );
      }
      if (url.includes("/api/admin/audit/export")) {
        return auditResponse();
      }
      return jsonResponse({});
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("shows where single sign-on, agent controls and AI approvals stand", async () => {
    renderWithQuery(<EnterpriseReadinessPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Enterprise readiness" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to admin" })).toHaveAttribute("href", "/app/admin");
    expect(await screen.findByText(/autonomous scoped-agent execution is not live/i)).toBeInTheDocument();
    expect(screen.getByText("SSO / SCIM")).toBeInTheDocument();
    expect(screen.getByText("Agent trust")).toBeInTheDocument();
    expect(screen.getByText("AI governance")).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/admin/enterprise-readiness"))).toBe(true),
    );
  });

  it("shows a person who is not an admin nothing of it and asks the server for none", async () => {
    capabilityMock.mockImplementation((cap: string) => cap !== "workspace:admin");
    renderWithQuery(<EnterpriseReadinessPage />);
    expect(screen.getByTestId("readiness-not-allowed")).toHaveTextContent(
      "Only a workspace owner or admin can see enterprise readiness.",
    );
    expect(screen.queryByText("SSO / SCIM")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/admin/enterprise-readiness"))).toBe(false);
  });

  it("shows a loading indicator while pending instead of fallback readiness values", async () => {
    let resolveReadiness!: (res: Response) => void;
    const baseImpl = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/admin/enterprise-readiness")) {
        return new Promise<Response>((resolve) => {
          resolveReadiness = resolve;
        });
      }
      return baseImpl(input, init);
    });

    renderWithQuery(<EnterpriseReadinessPage />);
    expect(screen.getByRole("status", { name: "Loading enterprise readiness" })).toBeInTheDocument();
    expect(screen.queryByText("SSO / SCIM")).not.toBeInTheDocument();

    resolveReadiness(
      jsonResponse({
        enterprise_identity: {
          provider: "enterprise_identity",
          readiness_classification: "planned",
          oidc_status: "disabled",
          saml_status: "planned",
          scim_status: "planned",
          sso_enforcement_status: "disabled",
          enabled: false,
          not_enabled_reason: "Pending UAT.",
          last_test_status: "not_run",
          last_tested_at: null,
          required_evidence: [],
        },
        agent_trust_plane: {
          provider: "agent_trust_plane",
          readiness_classification: "planned",
          autonomous_execution_enabled: false,
          grant_count: 1,
          active_grant_count: 0,
          execution_count: 2,
          blocked_execution_count: 0,
          not_enabled_reason: "Autonomous scoped-agent execution is not live.",
        },
        ai_governance: {
          provider: "ai_governance",
          readiness_classification: "review-first",
          approved_policy_count: 3,
          pending_policy_count: 0,
          blocked_policy_count: 0,
          legal_disclaimer_required: true,
          regression_gates_required: true,
        },
      }),
    );

    expect(await screen.findByText("SSO / SCIM")).toBeInTheDocument();
    expect(screen.getByText(/Approved 3/)).toBeInTheDocument();
  });

  it("renders an explicit error alert with retry on fetch failure instead of fallback zeros", async () => {
    const baseImpl = fetchMock.getMockImplementation()!;
    let attempts = 0;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/admin/enterprise-readiness")) {
        attempts += 1;
        if (attempts === 1) {
          return Promise.resolve(jsonResponse({ detail: "Readiness backend down." }, 500));
        }
      }
      return baseImpl(input, init);
    });

    renderWithQuery(<EnterpriseReadinessPage />);
    expect(await screen.findByText("Could not load enterprise readiness")).toBeInTheDocument();
    expect(screen.getByText("Readiness backend down.")).toBeInTheDocument();
    expect(screen.queryByText("SSO / SCIM")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("query-error-retry"));
    expect(await screen.findByText("SSO / SCIM")).toBeInTheDocument();
  });

  it("links to live Enterprise Security and Integrations consoles and gates Platform Admin on platform:admin", async () => {
    capabilityMock.mockImplementation((cap: string) => cap === "workspace:admin");
    const { rerender } = renderWithQuery(<EnterpriseReadinessPage />);

    expect(await screen.findByTestId("readiness-link-enterprise-security")).toHaveAttribute(
      "href",
      "/app/admin/enterprise-security",
    );
    expect(screen.getByTestId("readiness-link-integrations")).toHaveAttribute(
      "href",
      "/app/admin/integrations",
    );
    expect(screen.queryByTestId("readiness-link-platform-admin")).toBeNull();

    capabilityMock.mockImplementation(
      (cap: string) => cap === "workspace:admin" || cap === "platform:admin",
    );
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <EnterpriseReadinessPage />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("readiness-link-platform-admin")).toHaveAttribute(
      "href",
      "/app/platform-admin",
    );
  });
});

