import { readFileSync } from "node:fs";
import path from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  capabilities: new Set<string>(["workspace:admin", "matters:edit", "ip:read", "ip:write"]),
  // AI feedback
  listAIFeedback: vi.fn(),
  reviewAIFeedback: vi.fn(),
  // Bulk update
  listMatterBulkUpdateHistory: vi.fn(),
  previewMatterBulkUpdate: vi.fn(),
  applyMatterBulkUpdate: vi.fn(),
  // Forum catalog / matters
  fetchForumCatalog: vi.fn(),
  updateMatter: vi.fn(),
  createMatter: vi.fn(),
  // IP page
  fetchIpWorkspaceReadiness: vi.fn(),
  fetchIpDockets: vi.fn(),
  fetchIpDocuments: vi.fn(),
  fetchIpDeadlineWorkspace: vi.fn(),
  fetchIpAccessPanel: vi.fn(),
  fetchIpProsecutionWorkspace: vi.fn(),
  fetchIpCoverageTransfersAwaitingMe: vi.fn(),
  fetchIpCoreRecords: vi.fn(),
  fetchIpFilingTransactions: vi.fn(),
  // WorkspaceAssistant
  listAssistantSessions: vi.fn(),
  createAssistantSession: vi.fn(),
  archiveAssistantSession: vi.fn(),
  deleteAssistantSession: vi.fn(),
  getAssistantSession: vi.fn(),
  listAssistantTurns: vi.fn(),
  searchAssistantScopes: vi.fn(),
  askWorkspaceAssistant: vi.fn(),
  replaceAssistantScopes: vi.fn(),
  openAssistantCitation: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  usePathname: () => "/app/ip",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => mocks.capabilities.has(cap),
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ context: { membership: { id: "mem-1" } } }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/api/ai-feedback", () => ({
  listAIFeedback: (...args: unknown[]) => mocks.listAIFeedback(...args),
  reviewAIFeedback: (...args: unknown[]) => mocks.reviewAIFeedback(...args),
}));

vi.mock("@/lib/api/endpoints", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/endpoints")>()),
  listMatterBulkUpdateHistory: (...args: unknown[]) => mocks.listMatterBulkUpdateHistory(...args),
  previewMatterBulkUpdate: (...args: unknown[]) => mocks.previewMatterBulkUpdate(...args),
  applyMatterBulkUpdate: (...args: unknown[]) => mocks.applyMatterBulkUpdate(...args),
  fetchForumCatalog: (...args: unknown[]) => mocks.fetchForumCatalog(...args),
  updateMatter: (...args: unknown[]) => mocks.updateMatter(...args),
  createMatter: (...args: unknown[]) => mocks.createMatter(...args),
  fetchIpWorkspaceReadiness: (...args: unknown[]) => mocks.fetchIpWorkspaceReadiness(...args),
  fetchIpDockets: (...args: unknown[]) => mocks.fetchIpDockets(...args),
  fetchIpDocuments: (...args: unknown[]) => mocks.fetchIpDocuments(...args),
  fetchIpDeadlineWorkspace: (...args: unknown[]) => mocks.fetchIpDeadlineWorkspace(...args),
  fetchIpAccessPanel: (...args: unknown[]) => mocks.fetchIpAccessPanel(...args),
  fetchIpProsecutionWorkspace: (...args: unknown[]) => mocks.fetchIpProsecutionWorkspace(...args),
  fetchIpCoverageTransfersAwaitingMe: (...args: unknown[]) =>
    mocks.fetchIpCoverageTransfersAwaitingMe(...args),
  fetchIpCoreRecords: (...args: unknown[]) => mocks.fetchIpCoreRecords(...args),
  fetchIpFilingTransactions: (...args: unknown[]) => mocks.fetchIpFilingTransactions(...args),
}));

vi.mock("@/lib/api/workspace-assistant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/workspace-assistant")>()),
  listAssistantSessions: (...args: unknown[]) => mocks.listAssistantSessions(...args),
  createAssistantSession: (...args: unknown[]) => mocks.createAssistantSession(...args),
  archiveAssistantSession: (...args: unknown[]) => mocks.archiveAssistantSession(...args),
  deleteAssistantSession: (...args: unknown[]) => mocks.deleteAssistantSession(...args),
  getAssistantSession: (...args: unknown[]) => mocks.getAssistantSession(...args),
  listAssistantTurns: (...args: unknown[]) => mocks.listAssistantTurns(...args),
  searchAssistantScopes: (...args: unknown[]) => mocks.searchAssistantScopes(...args),
  askWorkspaceAssistant: (...args: unknown[]) => mocks.askWorkspaceAssistant(...args),
  replaceAssistantScopes: (...args: unknown[]) => mocks.replaceAssistantScopes(...args),
  openAssistantCitation: (...args: unknown[]) => mocks.openAssistantCitation(...args),
}));

import AIFeedbackPage from "@/app/app/admin/ai-feedback/page";
import IpDocketPage from "@/app/app/ip/page";
import MatterBulkUpdatePage from "@/app/app/matters/bulk-update/page";
import { WorkspaceAssistant } from "@/components/assistant/WorkspaceAssistant";
import { MatterForumCard } from "@/components/matters/MatterForumCard";
import type { WorkspaceMatter } from "@/lib/api/workspace-types";
import { FORUM_LEVEL_LABELS, forumLevelLabel } from "@/lib/display-labels";

const webRoot = path.resolve(__dirname, "..");

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function wrap(children: ReactNode, client = makeClient()) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const FEEDBACK_ITEM = {
  id: "fb-1",
  submitted_by_membership_id: "mem-1",
  reviewed_by_membership_id: null,
  surface: "workspace_assistant" as const,
  target_type: "assistant_turn",
  target_id: "turn-1",
  parent_target_id: "sess-1",
  target_version: "a".repeat(64),
  target_href: null,
  feedback_type: "report" as const,
  rating: null,
  category: "unsafe_citation" as const,
  priority: "high" as const,
  comment: "Citation mismatch.",
  status: "open" as const,
  review_notes: null,
  reviewed_at: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const ASSISTANT_SCOPE = {
  scope_type: "matter" as const,
  scope_id: "matter-1",
  label: "MAT-001 · Alpha",
  secondary_text: "Matter MAT-001 · Active",
  href: "/app/matters/matter-1",
  resource_version: "2026-12-01T10:00:00Z",
};

const ASSISTANT_SESSION = {
  id: "sess-1",
  title: "Ask · MAT-001 · Alpha",
  status: "active" as const,
  version: 1,
  policy_version: 2,
  scope_state: "current" as const,
  scopes: [{ ...ASSISTANT_SCOPE, ordinal: 0 }],
  retention_expires_at: "2027-01-15T10:00:00Z",
  archived_at: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("Wave 3B Track 2 — lazy-loading, React Query migrations & display consolidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capabilities = new Set(["workspace:admin", "matters:edit", "ip:read", "ip:write"]);
    mocks.listAIFeedback.mockResolvedValue({ items: [FEEDBACK_ITEM], limit: 50, has_more: false });
    mocks.reviewAIFeedback.mockResolvedValue({
      ...FEEDBACK_ITEM,
      status: "in_review",
      updated_at: "2026-12-01T10:05:00Z",
    });
    mocks.listMatterBulkUpdateHistory.mockResolvedValue({ operations: [], total: 0 });
    mocks.fetchForumCatalog.mockResolvedValue({ entries: [] });
    mocks.fetchIpCoverageTransfersAwaitingMe.mockResolvedValue({ items: [], count: 0 });
    mocks.fetchIpCoreRecords.mockResolvedValue({
      docket_id: "ip-1",
      applications: [],
      identifiers: [],
      filings: [],
    });
    mocks.fetchIpFilingTransactions.mockResolvedValue({ items: [] });
    mocks.listAssistantSessions.mockImplementation(async (options?: { status?: string }) => ({
      items: options?.status === "archived" ? [] : [ASSISTANT_SESSION],
      limit: 25,
      offset: 0,
      has_more: false,
      total: options?.status === "archived" ? 0 : 1,
    }));
    mocks.getAssistantSession.mockResolvedValue(ASSISTANT_SESSION);
    mocks.listAssistantTurns.mockResolvedValue({ items: [], limit: 50, offset: 0, has_more: false });
    mocks.searchAssistantScopes.mockResolvedValue({
      query: "MAT-001",
      items: [ASSISTANT_SCOPE],
      truncated: false,
    });
    mocks.createAssistantSession.mockResolvedValue({
      ...ASSISTANT_SESSION,
      id: "sess-2",
      title: "Ask · MAT-001 · Alpha",
      updated_at: "2026-12-02T10:00:00Z",
    });
    mocks.archiveAssistantSession.mockResolvedValue({
      ...ASSISTANT_SESSION,
      status: "archived",
      version: 2,
      archived_at: "2026-12-02T10:00:00Z",
    });
    mocks.deleteAssistantSession.mockResolvedValue(undefined);
  });

  it("1. ForumSelector is code-split via next/dynamic in MatterForumCard and never statically imported in NewMatterDialog", () => {
    const matterForumSource = readFileSync(
      path.join(webRoot, "components/matters/MatterForumCard.tsx"),
      "utf8",
    );
    expect(matterForumSource, "components/matters/MatterForumCard.tsx").toContain(
      'import dynamic from "next/dynamic"',
    );
    expect(matterForumSource, "components/matters/MatterForumCard.tsx").toMatch(
      /dynamic\(\s*\(\)\s*=>\s*import\("@\/components\/matters\/ForumSelector"\)\.then\(\(m\)\s*=>\s*m\.ForumSelector\)/,
    );
    expect(matterForumSource, "components/matters/MatterForumCard.tsx").toContain("ssr: false");
    expect(matterForumSource, "components/matters/MatterForumCard.tsx").not.toMatch(
      /^import\s+\{[^}]*\}\s+from\s+"@\/components\/matters\/ForumSelector"/m,
    );

    // R6: NewMatterDialog uses the lightweight single Court combobox instead of ForumSelector
    // and keeps only erased `import type` references to ForumSelector.
    const newMatterSource = readFileSync(
      path.join(webRoot, "components/app/NewMatterDialog.tsx"),
      "utf8",
    );
    expect(newMatterSource, "components/app/NewMatterDialog.tsx").not.toMatch(
      /^import\s+\{[^}]*\}\s+from\s+"@\/components\/matters\/ForumSelector"/m,
    );

    render(
      wrap(
        <MatterForumCard
          matter={
            {
              id: "m-1",
              matter_code: "M-1",
              title: "High Court Appeal",
              status: "active",
              practice_area: "Commercial",
              forum_level: "high_court",
              court_name: "Delhi High Court",
              lifecycle_version: 0,
              updated_at: "2026-12-01T00:00:00Z",
            } as WorkspaceMatter
          }
        />,
      ),
    );
    expect(screen.getByText("High Court")).toBeVisible();
    expect(mocks.fetchForumCatalog).not.toHaveBeenCalled();
  });

  it("2. app/app/ip/page.tsx dynamically splits non-default sub-workspaces and skips inactive tab queries on initial render", async () => {
    const ipSource = readFileSync(path.join(webRoot, "app/app/ip/page.tsx"), "utf8");
    const lazyModules = [
      "IpAccessWorkspace",
      "IpDomainAvailability",
      "IpDeadlineGovernanceCard",
      "IpDeadlineProposalBlockers",
      "IpDocumentWorkspace",
      "IpOppositionWorkspace",
      "IpPostRegistrationWorkspace",
      "IpMatterLinksPanel",
      "IpTrademarkCreatePanel",
    ];
    for (const mod of lazyModules) {
      expect(ipSource, mod).toMatch(new RegExp(`import\\("@/components/ip/${mod}"\\)`));
      expect(ipSource, mod).not.toMatch(
        new RegExp(`^import\\s+\\{[^}]*\\}\\s+from\\s+"@/components/ip/${mod}"`, "m"),
      );
    }

    mocks.fetchIpWorkspaceReadiness.mockResolvedValue({
      timezone: "Asia/Kolkata",
      workspace_available: true,
      manual_docketing_available: true,
      features: [],
      domains: [],
    });
    mocks.fetchIpDockets.mockResolvedValue({
      dockets: [
        {
          id: "ip-1",
          company_id: "c-1",
          matter_id: null,
          record_type: "trademark",
          title: "ASTER MARK",
          primary_identifier: "TM-100",
          status: "active",
          restricted: false,
          is_active: true,
          lifecycle_version: 1,
          access_policy_version: 1,
          lifecycle_effective_at: null,
          lifecycle_reason: null,
          lifecycle_outcome: null,
          lifecycle_source: null,
          lifecycle_evidence_ref: null,
          successor_docket_id: null,
          current_version: 1,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
          current_particulars: {
            form_key: "TM-A",
            form_version: "2026.1",
            readiness_status: "ready",
            classes_json: [],
          },
          notice_links: [],
          deadline_incidents: [],
          title_interests: [],
          cost_items: [],
          related_right_obligations: [],
          evidence_candidates: [],
          deadline_coverages: [],
        },
      ],
      count: 1,
      has_more: false,
    });

    render(wrap(<IpDocketPage />));
    expect(await screen.findByTestId("ip-docket-ip-1")).toBeVisible();

    // Non-default tab sub-workspaces remain unmounted and do not trigger network reads.
    expect(mocks.fetchIpDocuments).not.toHaveBeenCalled();
    expect(mocks.fetchIpDeadlineWorkspace).not.toHaveBeenCalled();
    expect(mocks.fetchIpAccessPanel).not.toHaveBeenCalled();
    expect(mocks.fetchIpProsecutionWorkspace).not.toHaveBeenCalled();
  });

  it("3. AIFeedbackPage uses React Query for filtered queue caching and optimistic review cache updates", async () => {
    const user = userEvent.setup();
    const client = makeClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    render(wrap(<AIFeedbackPage />, client));

    expect(await screen.findByText("Citation mismatch.")).toBeVisible();
    // Uses sentence-cased enumLabel rather than hand-written underscore replacement.
    expect(screen.getByText("Workspace assistant", { selector: "span" })).toBeVisible();
    expect(screen.getByText("Unsafe citation")).toBeVisible();

    const cached = client.getQueryData<{ items: Array<{ id: string; status: string }> }>([
      "admin",
      "ai-feedback",
      { status: "open", surface: "" },
    ]);
    expect(cached?.items[0].status).toBe("open");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.reviewAIFeedback).toHaveBeenCalledTimes(1));

    await waitFor(() => {
      const updated = client.getQueryData<{ items: Array<{ id: string; status: string }> }>([
        "admin",
        "ai-feedback",
        { status: "open", surface: "" },
      ]);
      expect(updated?.items[0].status).toBe("in_review");
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["admin", "ai-feedback"],
      refetchType: "inactive",
    });
  });

  it("4. MatterBulkUpdatePage reads history via React Query and cancels/invalidates on apply", async () => {
    const client = makeClient();
    const cancelSpy = vi.spyOn(client, "cancelQueries");
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    mocks.previewMatterBulkUpdate.mockResolvedValueOnce({
      preview_token: "tok-1",
      summary: { total_rows: 1, matched_rows: 1, changed_rows: 1, unchanged_rows: 0, invalid_rows: 0 },
      rows: [{ row_number: 2, matter_code: "MAT-1", status: "changed", errors: [], changes: {} }],
    });
    mocks.applyMatterBulkUpdate.mockResolvedValueOnce({
      preview_token: "tok-1",
      operation_id: "op-99",
      total_rows: 1,
      valid_rows: 1,
      applied_rows: 1,
      skipped_rows: 0,
      failed_rows: 0,
      rows: [{ row_number: 2, matter_code: "MAT-1", status: "applied", errors: [], changes: {} }],
    });

    render(wrap(<MatterBulkUpdatePage />, client));
    await waitFor(() => expect(mocks.listMatterBulkUpdateHistory).toHaveBeenCalledTimes(1));
    expect(client.getQueryState(["matter-bulk-update", "history"])?.status).toBe("success");

    fireEvent.change(screen.getByLabelText("CSV or XLSX file"), {
      target: { files: [new File(["content"], "updates.csv", { type: "text/csv" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply reviewed changes" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Apply reviewed changes" }));

    await waitFor(() => expect(mocks.applyMatterBulkUpdate).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["matters"] });
      expect(cancelSpy).toHaveBeenCalledWith({ queryKey: ["matter-bulk-update", "history"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["matter-bulk-update", "history"] });
    });
  });

  it("5. WorkspaceAssistant caches active/archived sessions in React Query and updates cache across create, archive, and delete", async () => {
    const user = userEvent.setup();
    const client = makeClient();

    render(wrap(<WorkspaceAssistant />, client));
    expect(await screen.findByRole("button", { name: ASSISTANT_SESSION.title })).toBeVisible();

    const activeCache = client.getQueryData<{ items: Array<{ id: string }>; total: number }>([
      "workspace-assistant",
      "sessions",
      "active",
    ]);
    expect(activeCache?.items.map((r) => r.id)).toEqual(["sess-1"]);
    expect(activeCache?.total).toBe(1);

    // Open and archive the active session: cache moves it from active -> archived.
    await user.click(screen.getByRole("button", { name: ASSISTANT_SESSION.title }));
    await screen.findByRole("textbox", { name: "Ask this workspace" });
    await user.click(screen.getByRole("button", { name: "Clear scope" }));

    await waitFor(() => {
      const nextActive = client.getQueryData<{ items: Array<{ id: string }>; total: number }>([
        "workspace-assistant",
        "sessions",
        "active",
      ]);
      const nextArchived = client.getQueryData<{ items: Array<{ id: string }>; total: number }>([
        "workspace-assistant",
        "sessions",
        "archived",
      ]);
      expect(nextActive?.items).toHaveLength(0);
      expect(nextActive?.total).toBe(0);
      expect(nextArchived?.items.map((r) => r.id)).toEqual(["sess-1"]);
      expect(nextArchived?.total).toBe(1);
    });

    // Open the archived session and delete it: cache removes it from archived.
    mocks.getAssistantSession.mockResolvedValueOnce({ ...ASSISTANT_SESSION, status: "archived" });
    await user.click(screen.getByRole("button", { name: "Earlier conversations (1)" }));
    await user.click(screen.getByRole("button", { name: ASSISTANT_SESSION.title }));
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await user.click(
      within(await screen.findByTestId("assistant-delete-dialog")).getByRole("button", {
        name: "Delete conversation",
      }),
    );

    await waitFor(() => {
      const nextArchived = client.getQueryData<{ items: Array<{ id: string }>; total: number }>([
        "workspace-assistant",
        "sessions",
        "archived",
      ]);
      expect(nextArchived?.items).toHaveLength(0);
      expect(nextArchived?.total).toBe(0);
    });
  });

  it("5b. WorkspaceAssistant hides and scrubs cached conversation lists after authorization failures on stale remount", async () => {
    const client = makeClient();
    const archivedItem = {
      ...ASSISTANT_SESSION,
      id: "sess-arch-1",
      title: "Private archived matter",
      status: "archived" as const,
    };
    mocks.listAssistantSessions.mockImplementation(async (params?: { status?: string }) =>
      params?.status === "archived"
        ? { items: [archivedItem], total: 1, has_more: false }
        : { items: [ASSISTANT_SESSION], total: 1, has_more: false },
    );

    const first = render(wrap(<WorkspaceAssistant />, client));
    expect(await screen.findByRole("button", { name: ASSISTANT_SESSION.title })).toBeVisible();
    first.unmount();

    // Subsequent stale remount receives 403 capability denial: cached private titles must vanish.
    const forbidden = Object.assign(new Error("Capability required"), {
      status: 403,
      problemType: "forbidden",
    });
    mocks.listAssistantSessions.mockRejectedValue(forbidden);
    await client.invalidateQueries({ queryKey: ["workspace-assistant", "sessions"] });

    render(wrap(<WorkspaceAssistant />, client));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: ASSISTANT_SESSION.title })).toBeNull();
      expect(screen.queryByRole("button", { name: archivedItem.title })).toBeNull();
      expect(
        client.getQueryData<{ items: unknown[] }>(["workspace-assistant", "sessions", "active"])?.items,
      ).toEqual([]);
      expect(
        client.getQueryData<{ items: unknown[] }>(["workspace-assistant", "sessions", "archived"])?.items,
      ).toEqual([]);
    });
  });

  it("5c. WorkspaceAssistant replaces stale cached archived pages cleanly instead of double-counting or resurrecting deleted rows", async () => {
    const client = makeClient();
    const makeArchived = (idx: number) => ({
      ...ASSISTANT_SESSION,
      id: `arch-${idx}`,
      title: `Archived conversation ${idx}`,
      status: "archived" as const,
      updated_at: `2026-12-01T00:${String(idx).padStart(2, "0")}:00Z`,
    });
    // Simulate a previous mount that had loaded multiple pages (3 cached rows, including one deleted in another tab).
    client.setQueryData(["workspace-assistant", "sessions", "archived"], {
      items: [makeArchived(3), makeArchived(2), makeArchived(1)],
      total: 3,
      has_more: true,
    });
    // Server now returns a fresh first page where arch-1 was deleted elsewhere and total is 2.
    mocks.listAssistantSessions.mockImplementation(async (params?: { status?: string }) =>
      params?.status === "archived"
        ? { items: [makeArchived(3)], total: 2, has_more: true }
        : { items: [], total: 0, has_more: false },
    );

    render(wrap(<WorkspaceAssistant />, client));
    await waitFor(() => {
      const archived = client.getQueryData<{
        items: Array<{ id: string }>;
        total: number;
        has_more: boolean;
      }>(["workspace-assistant", "sessions", "archived"]);
      expect(archived?.items.map((r) => r.id)).toEqual(["arch-3"]);
      expect(archived?.total).toBe(2);
      expect(archived?.has_more).toBe(true);
    });
    expect(screen.getByRole("button", { name: "Earlier conversations (2)" })).toBeVisible();
  });

  it("6. forumLevelLabel consolidates forum-level labels and removes duplicate maps", () => {
    expect(forumLevelLabel("supreme_court")).toBe("Supreme Court");
    expect(forumLevelLabel("high_court")).toBe("High Court");
    expect(forumLevelLabel("lower_court")).toBe("Lower court");
    expect(forumLevelLabel("tribunal")).toBe("Tribunal");
    expect(forumLevelLabel("arbitration")).toBe("Arbitration");
    expect(forumLevelLabel("advisory")).toBe("Advisory");
    expect(forumLevelLabel("district_forum")).toBe("District forum");
    expect(forumLevelLabel(null, "Uncategorized")).toBe("Uncategorized");
    expect(forumLevelLabel("constructor")).toBe("constructor");
    expect(Object.keys(FORUM_LEVEL_LABELS)).toContain("high_court");

    for (const rel of [
      "app/app/courts/page.tsx",
      "app/app/courts/[id]/page.tsx",
      "components/app/MatterHeader.tsx",
      "components/matters/MatterForumCard.tsx",
      "app/app/matters/page.tsx",
      "app/app/matters/[id]/page.tsx",
    ]) {
      const source = readFileSync(path.join(webRoot, rel), "utf8");
      expect(source, rel).toContain("@/lib/display-labels");
      expect(source, rel).not.toMatch(/const\s+(?:FORUM_LABEL|FORUMS)\s*:\s*Record</);
    }
  });
});
