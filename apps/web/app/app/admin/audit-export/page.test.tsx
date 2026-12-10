import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({ capabilityMock: vi.fn() }));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import AuditExportPage from "@/app/app/admin/audit-export/page";

// PG-107 (2026-05-01): TenantAIPolicyCard uses React Query, so the
// admin page now needs a QueryClientProvider in tests. Wrap render so
// existing tests don't have to change.
function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Audit trail export page (P0-001 cookie-auth regression)", () => {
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

  it("downloads via credentials:'include' (no Authorization header)", async () => {
    const user = userEvent.setup();
    const { toast } = await import("sonner");
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    renderWithQuery(<AuditExportPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Audit trail export" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to admin" })).toHaveAttribute("href", "/app/admin");
    await user.click(screen.getByTestId("download-audit-export"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/admin/audit/export"),
        ),
      ).toBe(true),
    );
    const auditCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes("/api/admin/audit/export"),
    );
    expect(auditCall).toBeDefined();
    const [, init] = auditCall!;
    expect(init.credentials).toBe("include");
    expect(init.headers?.Authorization).toBeUndefined();
    // The default format is JSONL, and the file is handed to the browser.
    // Until 5 December 2026 the download helper did not know ".jsonl", so
    // this step threw and the page reported an error instead of saving.
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("Audit trail downloaded.");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("saves the CSV export too", async () => {
    auditResponse = async () =>
      new Response("when,who\n", {
        status: 200,
        headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="audit-export.csv"' },
      });
    const user = userEvent.setup();
    const { toast } = await import("sonner");
    vi.mocked(toast.error).mockClear();
    renderWithQuery(<AuditExportPage />);
    await user.selectOptions(screen.getByLabelText("Format"), "csv");
    await user.click(screen.getByRole("button", { name: "Download audit trail (CSV)" }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    const [request] = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/admin/audit/export"))!;
    expect(String(request)).toContain("format=csv");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("surfaces an actionable error on 401 instead of throwing 'session expired'", async () => {
    auditResponse = async () => jsonResponse({ detail: "no" }, 401);
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    renderWithQuery(<AuditExportPage />);
    await user.click(screen.getByTestId("download-audit-export"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/sign in again/i),
      ),
    );
  });

  it("surfaces an actionable error on 403 in plain words, with who to ask", async () => {
    auditResponse = async () => jsonResponse({ detail: "denied" }, 403);
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    renderWithQuery(<AuditExportPage />);
    await user.click(screen.getByTestId("download-audit-export"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Your role cannot export the audit trail. Ask the workspace owner.",
      ),
    );
  });

  it("fails the export at the deadline and cancels a body that stalls after headers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const cancel = vi.fn();
      auditResponse = async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) { controller.enqueue(new TextEncoder().encode("row\n")); },
            cancel,
          }),
          { status: 200, headers: { "content-type": "application/jsonl" } },
        );
      const { toast } = await import("sonner");
      vi.mocked(toast.error).mockClear();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(<AuditExportPage />);
      await user.click(screen.getByTestId("download-audit-export"));
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/admin/audit/export"))).toBe(true),
      );
      await vi.advanceTimersByTimeAsync(120_000);
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("did not respond within 120 seconds")),
      );
      expect(cancel).toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a truncated export body instead of saving a partial file", async () => {
    let pulls = 0;
    auditResponse = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            if (pulls === 1) controller.enqueue(new TextEncoder().encode("row\n"));
            else controller.error(new TypeError("terminated: other side closed"));
          },
        }),
        { status: 200, headers: { "content-type": "application/jsonl" } },
      );
    const { toast } = await import("sonner");
    vi.mocked(toast.error).mockClear();
    const user = userEvent.setup();
    renderWithQuery(<AuditExportPage />);
    await user.click(screen.getByTestId("download-audit-export"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The download was interrupted. Try again."),
    );
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("tells a person who may not export so, in plain words, and offers no form", async () => {
    capabilityMock.mockImplementation((cap: string) => cap !== "audit:export");
    renderWithQuery(<AuditExportPage />);
    expect(screen.getByTestId("audit-export-not-allowed")).toHaveTextContent(
      "Your role cannot export the audit trail. Ask the workspace owner to export it for you.",
    );
    expect(screen.queryByTestId("download-audit-export")).not.toBeInTheDocument();
    // No setting name reaches the page.
    expect(document.body.textContent).not.toMatch(/audit:export/);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/admin/audit/export"))).toBe(false);
  });

  it("refreshes the session and retries automatically when the export hits an expired-token 401", async () => {
    window.localStorage.setItem("caseops.session.context", "{}");
    const baseImpl = fetchMock.getMockImplementation()!;
    let exportAttempts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/auth/refresh")) {
        return jsonResponse({
          access_token: "fresh-token",
          token_type: "bearer",
          company: { id: "c1", slug: "co", name: "Co", company_type: "law_firm", tenant_key: "t", is_active: true, created_at: "2026-01-01T00:00:00Z" },
          user: { id: "u1", email: "a@b.c", full_name: "A", is_active: true, created_at: "2026-01-01T00:00:00Z" },
          membership: { id: "m1", role: "owner", is_active: true, created_at: "2026-01-01T00:00:00Z" },
        });
      }
      if (url.includes("/api/admin/audit/export")) {
        exportAttempts += 1;
        if (exportAttempts === 1) {
          return new Response(JSON.stringify({ type: "invalid_token", detail: "Expired" }), {
            status: 401,
            headers: { "content-type": "application/problem+json" },
          });
        }
        return new Response("row\n", {
          status: 200,
          headers: {
            "content-type": "application/jsonl",
            "content-disposition": 'attachment; filename="audit-export.jsonl"',
          },
        });
      }
      return baseImpl(input, init);
    });

    const user = userEvent.setup();
    const { toast } = await import("sonner");
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();

    renderWithQuery(<AuditExportPage />);
    await user.click(screen.getByTestId("download-audit-export"));

    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(exportAttempts).toBe(2);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/refresh"))).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Audit trail downloaded.");
    expect(toast.error).not.toHaveBeenCalled();
    window.localStorage.clear();
  });
});

// QG-AUTH-004 lint-style guard: the audit export page MUST NOT depend on
// getStoredToken() for the audit export path. We assert the absence at
// the source level so a future regression that re-imports it is caught
// by vitest, not by a real user.
describe("Audit trail export page QG-AUTH-004 — no getStoredToken dependency", () => {
  it("page source does not import getStoredToken", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(
      path.resolve(__dirname, "page.tsx"),
      "utf-8",
    );
    expect(src).not.toMatch(/getStoredToken/);
  });
});
