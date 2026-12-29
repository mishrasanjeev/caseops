import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, NetworkError } from "@/lib/api/config";
import type { AssistantSessionExport, AssistantTurn, AssistantTurnPage } from "@/lib/api/workspace-assistant";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const api = vi.hoisted(() => ({
  archiveAssistantSession: vi.fn(),
  askWorkspaceAssistant: vi.fn(),
  confirmAssistantAction: vi.fn(),
  createAssistantSession: vi.fn(),
  deleteAssistantSession: vi.fn(),
  deleteAssistantSessionAttachment: vi.fn(),
  exportAssistantSession: vi.fn(),
  getAssistantSession: vi.fn(),
  listAssistantSessionAttachments: vi.fn(),
  listAssistantSessions: vi.fn(),
  listAssistantTurns: vi.fn(),
  openAssistantCitation: vi.fn(),
  previewAssistantAction: vi.fn(),
  replaceAssistantScopes: vi.fn(),
  searchAssistantScopes: vi.fn(),
  streamWorkspaceAssistant: vi.fn(),
  uploadAssistantSessionAttachment: vi.fn(),
}));

vi.mock("@/lib/api/workspace-assistant", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/workspace-assistant")>(),
  ...api,
}));

const productGuideApi = vi.hoisted(() => ({
  askProductGuide: vi.fn(),
}));
vi.mock("@/lib/api/product-guide", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/product-guide")>(),
  ...productGuideApi,
}));

const blobApi = vi.hoisted(() => ({ apiBlobDataRequest: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/client")>(),
  ...blobApi,
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: toastMocks,
}));

const researchMocks = vi.hoisted(() => ({
  fetchAuthorityDocumentView: vi.fn(),
  fetchStatuteSection: vi.fn(),
}));
vi.mock("@/lib/api/endpoints-research", () => researchMocks);

const matterDocMocks = vi.hoisted(() => ({
  fetchMatterAttachmentBlob: vi.fn(),
}));
vi.mock("@/lib/api/endpoints-matters", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/endpoints-matters")>(),
  ...matterDocMocks,
}));

function transcriptResponse(format: "pdf" | "txt", options: { accessChanged?: boolean } = {}) {
  const type = format === "pdf" ? "application/pdf" : "text/plain";
  return {
    blob: new Blob([format === "pdf" ? "%PDF-1.7 transcript" : "CaseOps - Ask this Workspace conversation"], { type }),
    status: 200,
    headers: new Headers({
      "content-type": format === "pdf" ? "application/pdf" : "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="caseops-conversation-ask-tm-42-20261202.${format}"`,
      "x-caseops-access-changed": options.accessChanged ? "1" : "0",
    }),
  };
}

import { WorkspaceAssistant } from "@/components/assistant/WorkspaceAssistant";

function renderAssistant() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <WorkspaceAssistant />
    </QueryClientProvider>,
  );
}

const SCOPE = {
  scope_type: "matter" as const,
  scope_id: "matter-1",
  label: "TM-42 · Aster mark",
  secondary_text: "Matter TM-42 · Active",
  href: "/app/matters/matter-1",
  resource_version: "2026-08-27T12:00:00",
};

const SESSION = {
  id: "session-1",
  title: "Ask · TM-42 · Aster mark",
  status: "active" as const,
  version: 1,
  policy_version: 2,
  scope_state: "current" as const,
  scopes: [{ ...SCOPE, ordinal: 0 }],
  retention_expires_at: "2026-10-11T12:00:00Z",
  archived_at: null,
  created_at: "2026-08-27T12:00:00Z",
  updated_at: "2026-08-27T12:00:00Z",
};

const USER_TURN = {
  id: "turn-1",
  sequence: 1,
  role: "user" as const,
  status: "completed" as const,
  render_status: "visible" as const,
  content: "What is the matter status?",
  citations: [],
  model: null,
  suggested_searches: [],
  proposed_actions: [],
  created_at: "2026-08-27T12:01:00Z",
};

const ASSISTANT_TURN = {
  id: "turn-2",
  sequence: 2,
  role: "assistant" as const,
  status: "completed" as const,
  render_status: "visible" as const,
  content: "The matter is Active.",
  citations: [
    {
      id: "citation-1",
      ordinal: 0,
      source_type: "matter",
      source_id: "matter-1",
      source_version: "2026-08-27T12:00:00",
      source_sha256: "a".repeat(64),
      source_url: "/app/matters/matter-1",
      label: "TM-42 · Aster mark",
      excerpt: "Matter status Active",
      verified_at: "2026-08-27T12:01:00Z",
    },
  ],
  model: {
    run_id: "run-1",
    provider: "mock",
    model: "caseops-mock-1",
    purpose: "assistant",
    prompt_tokens: 40,
    completion_tokens: 12,
    latency_ms: 1,
    status: "ok",
  },
  suggested_searches: [],
  proposed_actions: [
    {
      proposal_id: "proposal-1",
      action_type: "task" as const,
      label: "Prepare a task proposal",
      href: null,
      target_type: "matter",
      target_id: "matter-1",
      target_version: "2026-08-27T12:00:00",
      target_label: "TM-42 · Aster mark",
      instruction: "Create a task",
      requires_confirmation: true,
      execution_available: false,
      unavailable_reason: "Action unavailable in this fixture",
    },
  ],
  created_at: "2026-08-27T12:01:01Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function historyTurns(count: number, first = 1) {
  return Array.from({ length: count }, (_, index) => ({
    ...USER_TURN,
    id: `history-${first + index}`,
    sequence: first + index,
    role: (first + index) % 2 ? "user" as const : "assistant" as const,
    content: `Private message ${first + index}`,
  }));
}

function historySnapshot(items: AssistantTurn[]): AssistantTurnPage {
  return { items, limit: 200, offset: 0, has_more: false };
}

function hiddenTurn(sequence = 52): AssistantTurn {
  return {
    ...ASSISTANT_TURN, id: `hidden-${sequence}`, sequence,
    render_status: "permission_changed", content: "This answer is hidden because source access changed.",
    citations: [], proposed_actions: [], suggested_searches: [], model: null,
  };
}

function downloadSpies() {
  const prior = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const priorRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  const create = vi.fn((_blob: Blob) => "blob:assistant-export");
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  const names: string[] = [];
  const attached: boolean[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
    attached.push(document.body.contains(this));
  });
  return { create, revoke, names, attached, restore() {
    click.mockRestore();
    if (prior) Object.defineProperty(URL, "createObjectURL", prior);
    else Reflect.deleteProperty(URL, "createObjectURL");
    if (priorRevoke) Object.defineProperty(URL, "revokeObjectURL", priorRevoke);
    else Reflect.deleteProperty(URL, "revokeObjectURL");
  } };
}

/** One page of the conversation list, as the server sends it. */
function listPage(items: unknown[], total = items.length, has_more = false, offset = 0) {
  return { items, limit: 25, offset, has_more, total };
}

/**
 * The page reads its working list and its earlier (archived) list separately.
 * `listed(active)` answers the first and leaves the second empty.
 */
function listed(active: unknown, earlier: unknown = listPage([])) {
  api.listAssistantSessions.mockImplementation(async (options?: { status?: string }) =>
    options?.status === "archived" ? earlier : active);
}

async function openStoredConversation(user: ReturnType<typeof userEvent.setup>) {
  renderAssistant();
  await user.click(await screen.findByRole("button", { name: SESSION.title }));
  await screen.findByRole("textbox", { name: "Ask this workspace" });
}

describe("WorkspaceAssistant", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    for (const mock of Object.values(api)) mock.mockReset();
    blobApi.apiBlobDataRequest.mockReset();
    productGuideApi.askProductGuide.mockReset();
    toastMocks.error.mockReset();
    toastMocks.success.mockReset();
    researchMocks.fetchAuthorityDocumentView.mockReset();
    researchMocks.fetchStatuteSection.mockReset();
    matterDocMocks.fetchMatterAttachmentBlob.mockReset();
    router.push.mockReset();
    listed({ items: [], limit: 25, offset: 0, has_more: false });
    api.listAssistantSessionAttachments.mockResolvedValue({ items: [] });
    api.searchAssistantScopes.mockResolvedValue({ query: "TM-42", items: [SCOPE], truncated: false });
    api.createAssistantSession.mockResolvedValue(SESSION);
    api.getAssistantSession.mockResolvedValue(SESSION);
    api.listAssistantTurns.mockResolvedValue({ items: [USER_TURN, ASSISTANT_TURN], limit: 50, offset: 0, has_more: false });
    api.openAssistantCitation.mockResolvedValue({ citation_id: "citation-1", source_url: "/app/matters/matter-1" });
    api.askWorkspaceAssistant.mockResolvedValue({
      session: { ...SESSION, version: 2 },
      user_turn: USER_TURN,
      assistant_turn: ASSISTANT_TURN,
    });
    researchMocks.fetchAuthorityDocumentView.mockResolvedValue({
      id: "auth-1",
      title: "Perkins Eastman Architects DPC v. HSCC (India) Ltd.",
      citation: "(2020) 20 SCC 760",
      neutral_citation: "(2020) 20 SCC 760",
      court_name: "Supreme Court of India",
      decision_date: "2019-11-26",
      legal_review_status: "verified",
      text_state: "available",
      pages: [
        {
          page_number: 1,
          text: "Unilateral appointment of a sole arbitrator by an interested party is impermissible under Section 12(5).",
        },
      ],
    });
  });

  // UX rework Phase 4 (5 Dec 2026): the common case takes one click.
  it("starts a conversation over the whole workspace in one click, through the same permitted-record search", async () => {
    const whole = {
      scope_type: "tenant" as const,
      scope_id: "company-1",
      label: "Aster Legal workspace",
      secondary_text: "All records you are permitted to see",
      href: "/app",
      resource_version: "current",
    };
    api.searchAssistantScopes.mockResolvedValue({ query: "workspace", items: [SCOPE, whole], truncated: false });
    api.createAssistantSession.mockResolvedValue({ ...SESSION, title: "Ask · Aster Legal workspace", scopes: [{ ...whole, ordinal: 0 }] });
    const user = userEvent.setup();
    renderAssistant();

    await user.click(screen.getByRole("button", { name: "Use the whole workspace" }));

    await waitFor(() =>
      expect(api.createAssistantSession).toHaveBeenCalledWith("Ask · Aster Legal workspace", [whole]),
    );
    // The scope comes from the server's own answer, never made up in the browser.
    expect(api.searchAssistantScopes).toHaveBeenCalledExactlyOnceWith("workspace");
    expect(screen.getByTestId("assistant-active-scope")).toHaveTextContent("Aster Legal workspace");
    expect(await screen.findByRole("textbox", { name: "Ask this workspace" })).toBeVisible();
  });

  it("does not start anything when the whole workspace is not offered to this person", async () => {
    api.searchAssistantScopes.mockResolvedValue({ query: "workspace", items: [SCOPE], truncated: false });
    const user = userEvent.setup();
    renderAssistant();

    await user.click(screen.getByRole("button", { name: "Use the whole workspace" }));

    expect(
      await screen.findByText("The whole workspace is not offered to you here. Find a matter, a client or a document instead."),
    ).toBeVisible();
    expect(api.createAssistantSession).not.toHaveBeenCalled();
    // What the search did return is shown, so the person can pick from it.
    expect(screen.getByRole("button", { name: "Add TM-42 · Aster mark" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Use the whole workspace" })).toBeEnabled();

    // Once something is picked by hand the shortcut steps aside, so it can
    // never replace that choice.
    await user.click(screen.getByRole("button", { name: "Add TM-42 · Aster mark" }));
    expect(screen.queryByRole("button", { name: "Use the whole workspace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Start conversation" })).toBeEnabled();
  });

  it("says the assistant is turned off, beside the shortcut, when the workspace has not enabled it", async () => {
    api.searchAssistantScopes.mockRejectedValue(
      new ApiError(403, "Assistant disabled by policy.", null, "workspace_assistant_disabled"),
    );
    const user = userEvent.setup();
    renderAssistant();

    await user.click(screen.getByRole("button", { name: "Use the whole workspace" }));

    expect(
      await screen.findByText(/Ask Workspace is turned off for this workspace\./),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Use the whole workspace" })).toBeDisabled();
    expect(api.createAssistantSession).not.toHaveBeenCalled();
  });

  it("requires an explicit scope and renders exact citations without executing a proposal", async () => {
    const user = userEvent.setup();
    renderAssistant();

    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM-42");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    await user.click(await screen.findByRole("button", { name: "Add TM-42 · Aster mark" }));
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    await waitFor(() =>
      expect(api.createAssistantSession).toHaveBeenCalledWith("Ask · TM-42 · Aster mark", [SCOPE]),
    );
    expect(screen.getByTestId("assistant-active-scope")).toHaveTextContent("TM-42 · Aster mark");

    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "What is the matter status?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("The matter is Active.")).toBeVisible();
    expect(screen.getByTestId("workspace-assistant-feedback-turn-2")).toBeVisible();
    expect(screen.queryByTestId("workspace-assistant-feedback-turn-1")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" })).not.toHaveAttribute("href");
    expect(api.openAssistantCitation).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Prepare a task proposal" })).toBeDisabled();
    expect(api.askWorkspaceAssistant).toHaveBeenCalledWith(
      "session-1",
      1,
      "What is the matter status?",
    );
  });

  it("surfaces the fail-closed tenant policy state", async () => {
    const user = userEvent.setup();
    api.searchAssistantScopes.mockRejectedValue(
      new ApiError(
        403,
        "Ask this Workspace is disabled by workspace AI policy.",
        null,
        "workspace_assistant_disabled",
      ),
    );
    renderAssistant();

    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "workspace");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));

    expect(
      await screen.findByText(/Workspace AI policy has not enabled this assistant/),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Admin → AI controls" })).toHaveAttribute(
      "href",
      "/app/admin",
    );
    expect(screen.queryByRole("button", { name: "Start conversation" })).toBeDisabled();
  });

  it("previews exact task changes before a separate confirmation", async () => {
    const user = userEvent.setup();
    const availableTurn = {
      ...ASSISTANT_TURN,
      proposed_actions: [
        {
          ...ASSISTANT_TURN.proposed_actions[0],
          execution_available: true,
          unavailable_reason: null,
        },
      ],
    };
    const pending = {
      preview_id: "preview-1",
      proposal_id: "proposal-1",
      action_type: "task" as const,
      status: "pending" as const,
      session_version: 2,
      resulting_session_version: null,
      target_type: "matter",
      target_id: "matter-1",
      target_label: "TM-42 · Aster mark",
      summary: "Create one task on TM-42 · Aster mark.",
      changes: [
        { field: "Title", before: null, after: "Review registry evidence" },
        { field: "Priority", before: null, after: "high" },
      ],
      warnings: ["Nothing is written until you confirm this exact preview."],
      required_capabilities: ["matters:write"],
      preview_token: "a".repeat(64),
      expires_at: "2026-08-27T12:16:00Z",
      result_type: null,
      result_id: null,
      result_href: null,
    };
    api.askWorkspaceAssistant.mockResolvedValue({
      session: { ...SESSION, version: 2 },
      user_turn: USER_TURN,
      assistant_turn: availableTurn,
    });
    api.previewAssistantAction.mockResolvedValue(pending);
    api.confirmAssistantAction.mockResolvedValue({
      ...pending,
      status: "confirmed",
      resulting_session_version: 3,
      result_type: "matter_task",
      result_id: "task-1",
      result_href: "/app/matters/matter-1/tasks",
    });
    renderAssistant();

    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM-42");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    await user.click(await screen.findByRole("button", { name: "Add TM-42 · Aster mark" }));
    await user.click(screen.getByRole("button", { name: "Start conversation" }));
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "Create a task");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await user.click(await screen.findByRole("button", { name: "Prepare a task proposal" }));
    expect(api.previewAssistantAction).not.toHaveBeenCalled();
    const title = screen.getByRole("textbox", { name: "Task title" });
    await user.clear(title);
    await user.type(title, "Review registry evidence");
    await user.click(screen.getByRole("combobox", { name: "Priority" }));
    await user.click(screen.getByRole("option", { name: "High" }));
    await user.click(screen.getByRole("button", { name: "Review changes" }));

    await waitFor(() =>
      expect(api.previewAssistantAction).toHaveBeenCalledWith(
        "session-1",
        2,
        "turn-2",
        "proposal-1",
        expect.objectContaining({ title: "Review registry evidence", priority: "high" }),
      ),
    );
    expect(await screen.findByText("Create one task on TM-42 · Aster mark.")).toBeVisible();
    expect(api.confirmAssistantAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm action" }));
    await waitFor(() =>
      expect(api.confirmAssistantAction).toHaveBeenCalledWith(
        "session-1",
        "preview-1",
        2,
        "a".repeat(64),
      ),
    );
    expect(await screen.findByText("Action confirmed")).toBeVisible();
    expect(screen.getByRole("link", { name: /Open result/ })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/tasks",
    );
  });

  it("removes cached history and session labels when a later scope search reports disabled policy", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    await openStoredConversation(user);
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeVisible();
    api.searchAssistantScopes.mockRejectedValue(new ApiError(403, "Assistant disabled by policy.", null, "workspace_assistant_disabled"));
    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "workspace");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    expect(await screen.findByText(/Workspace AI policy has not enabled this assistant/)).toBeVisible();
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SESSION.title })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
  });

  it("shows permission-changed history and clears the active scope through archival", async () => {
    const user = userEvent.setup();
    const changed = { ...SESSION, scope_state: "permission_changed" as const, scopes: [] };
    const hidden = {
      ...ASSISTANT_TURN,
      render_status: "permission_changed" as const,
      content: "This answer is hidden because access changed.",
      citations: [],
    };
    listed({ items: [SESSION], limit: 25, offset: 0, has_more: false });
    api.getAssistantSession.mockResolvedValue(changed);
    api.listAssistantTurns.mockResolvedValue({ items: [USER_TURN, hidden], limit: 50, offset: 0, has_more: false });
    api.archiveAssistantSession.mockResolvedValue({ ...changed, status: "archived", version: 2 });
    renderAssistant();

    await user.click(await screen.findByRole("button", { name: /Ask · TM-42/ }));
    expect(await screen.findByText(/Scope permissions changed/)).toBeVisible();
    expect(screen.getByText("This answer is hidden because access changed.")).toBeVisible();
    expect(screen.queryByRole("link", { name: /TM-42 · Aster mark/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear scope" }));
    await waitFor(() => expect(api.archiveAssistantSession).toHaveBeenCalledWith("session-1", 1));
    expect(screen.getByText("No scope selected")).toBeVisible();
  });

  it("opens only the exact reauthorized destination after the POST resolves", async () => {
    const user = userEvent.setup();
    const opened = deferred<{ citation_id: string; source_url: string }>();
    listed({ items: [SESSION] });
    api.openAssistantCitation.mockReturnValue(opened.promise);
    await openStoredConversation(user);
    const source = screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" });
    await user.click(source);
    expect(api.openAssistantCitation).toHaveBeenCalledExactlyOnceWith("session-1", "citation-1");
    expect(source).toBeDisabled();
    expect(router.push).not.toHaveBeenCalled();
    const destination = "/app/matters/matter-1?view=documents&source=retained%2Fversion#evidence";
    await act(async () => opened.resolve({ citation_id: "citation-1", source_url: destination }));
    expect(router.push).toHaveBeenCalledExactlyOnceWith(destination);
  });

  it.each([
    new ApiError(401, "Your session has expired.", null),
    new ApiError(403, "This source is no longer permitted.", null),
    new ApiError(409, "Citation access or source version changed. Ask again before opening it.", null),
    new ApiError(503, "Private verification is no longer current.", null, "private_manifest_changed"),
    new Error("The citation destination is unavailable. Reopen the conversation and try again."),
  ])("never falls back to a cached source after $message", async (error) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.openAssistantCitation.mockRejectedValue(error);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" }));
    expect((await screen.findByRole("alert")).textContent).toBe(error.message);
    expect(router.push).not.toHaveBeenCalled();
    expect(api.openAssistantCitation).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: SESSION.title })).toBeEnabled();
  });

  it.each([
    new NetworkError("The citation request timed out.", null),
    new ApiError(503, "Citation service temporarily unavailable.", null),
  ])("keeps the conversation without navigating after transient $message", async (error) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.openAssistantCitation.mockRejectedValue(error);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" }));
    expect((await screen.findByRole("alert")).textContent).toBe(error.message);
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" })).toBeEnabled();
  });

  describe("Aishwarya 2026-12-03 row 1: the question box is reachable without scrolling the conversation", () => {
    function endScrolls(spy: { mock: { contexts: unknown[]; calls: unknown[][] } }) {
      return spy.mock.contexts
        .map((element, index) => ({ element: element as Element, args: spy.mock.calls[index] }))
        .filter(({ element }) => element.getAttribute?.("data-testid") === "assistant-conversation-end");
    }

    it("reopens a long conversation at its latest message", async () => {
      const spy = vi.spyOn(Element.prototype, "scrollIntoView");
      try {
        const user = userEvent.setup();
        listed({ items: [SESSION] });
        api.listAssistantTurns.mockResolvedValue({ items: historyTurns(30), limit: 50, offset: 0, has_more: false });
        await openStoredConversation(user);
        await waitFor(() => expect(endScrolls(spy)).toHaveLength(1));
        expect(endScrolls(spy)[0].args).toEqual([{ block: "end" }]);
        // The end marker follows the question box, so "end" shows the latest
        // message directly above the box.
        const end = screen.getByTestId("assistant-conversation-end");
        const box = screen.getByRole("textbox", { name: "Ask this workspace" });
        expect(box.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const lastTurn = screen.getByText("Private message 30");
        expect(lastTurn.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      } finally {
        spy.mockRestore();
      }
    });

    it("scrolls the history in its own panel on desktop and opens it at the latest message", async () => {
      // The tester asked for history that scrolls independently of the page, with
      // the question box fixed beneath it.
      const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
        configurable: true,
        get() { return (this as HTMLElement).dataset.testid === "assistant-turns" ? 4800 : 0; },
      });
      try {
        const user = userEvent.setup();
        listed({ items: [SESSION] });
        api.listAssistantTurns.mockResolvedValue({ items: historyTurns(30), limit: 50, offset: 0, has_more: false });
        await openStoredConversation(user);
        const turns = screen.getByTestId("assistant-turns");
        expect(turns.className).toMatch(/(^|\s)xl:overflow-y-auto(\s|$)/);
        const panel = screen.getByRole("region", { name: "Workspace conversation" });
        expect(panel.className).toMatch(/(^|\s)xl:h-\[calc\(100dvh-2rem\)\](\s|$)/);
        await waitFor(() => expect(turns.scrollTop).toBe(4800));
      } finally {
        if (height) Object.defineProperty(HTMLElement.prototype, "scrollHeight", height);
      }
    });

    it("keeps the question box pinned to the bottom of the conversation panel", async () => {
      const user = userEvent.setup();
      listed({ items: [SESSION] });
      await openStoredConversation(user);
      const composer = screen.getByRole("form", { name: "Ask this workspace" });
      expect(composer.className).toMatch(/(^|\s)sticky(\s|$)/);
      expect(composer.className).toMatch(/(^|\s)bottom-0(\s|$)/);
    });

    it("scrolls to the new answer after a question, but not when loading earlier messages", async () => {
      const spy = vi.spyOn(Element.prototype, "scrollIntoView");
      try {
        const user = userEvent.setup();
        const turns = historyTurns(52);
        listed({ items: [SESSION] });
        api.listAssistantTurns.mockResolvedValueOnce({ items: turns.slice(2), limit: 50, offset: 0, has_more: true })
          .mockResolvedValueOnce(historySnapshot(turns));
        await openStoredConversation(user);
        await waitFor(() => expect(endScrolls(spy)).toHaveLength(1));
        // Earlier messages are loaded from above the oldest shown message.
        const earlier = screen.getByRole("button", { name: "Load earlier messages" });
        const firstShown = screen.getByText("Private message 3");
        expect(earlier.compareDocumentPosition(firstShown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.click(earlier);
        expect(await screen.findByText("Private message 1")).toBeInTheDocument();
        expect(endScrolls(spy)).toHaveLength(1);
        await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "What is the next hearing?");
        await user.click(screen.getByRole("button", { name: "Ask" }));
        await waitFor(() => expect(endScrolls(spy)).toHaveLength(2));
      } finally {
        spy.mockRestore();
      }
    });
  });

  it("reopens a conversation on its newest history page", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    await openStoredConversation(user);
    expect(api.listAssistantTurns).toHaveBeenCalledExactlyOnceWith(SESSION.id, { latest: true });
  });

  it.each([
    new NetworkError("The assistant request timed out.", null),
    new ApiError(503, "Assistant temporarily unavailable.", null),
  ])("keeps the conversation and typed question after transient $message", async (error) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.askWorkspaceAssistant.mockRejectedValue(error);
    await openStoredConversation(user);
    const box = screen.getByRole("textbox", { name: "Ask this workspace" });
    await user.type(box, "What is the next hearing?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect((await screen.findByRole("alert")).textContent).toBe(error.message);
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask this workspace" })).toHaveValue("What is the next hearing?");
  });

  it("reloads the recorded failure and keeps the question when the provider could not answer", async () => {
    const user = userEvent.setup();
    const message = "The workspace assistant could not complete this question. Try again.";
    listed({ items: [SESSION] });
    api.askWorkspaceAssistant.mockRejectedValue(
      new ApiError(503, message, null, "workspace_assistant_unavailable"),
    );
    await openStoredConversation(user);
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "What is the next hearing?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(api.getAssistantSession).toHaveBeenCalledTimes(2);
    expect(api.listAssistantTurns.mock.calls).toEqual([
      [SESSION.id, { latest: true }],
      [SESSION.id, { latest: true }],
    ]);
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask this workspace" })).toHaveValue("What is the next hearing?");
  });

  it("reads the newest history page after the scope changes", async () => {
    const user = userEvent.setup();
    const second = { ...SCOPE, scope_id: "matter-2", label: "TM-43 · Birch mark" };
    listed({ items: [SESSION] });
    api.searchAssistantScopes.mockResolvedValue({ query: "TM-43", items: [second], truncated: false });
    api.replaceAssistantScopes.mockResolvedValue({
      ...SESSION, version: 2, scopes: [{ ...SCOPE, ordinal: 0 }, { ...second, ordinal: 1 }],
    });
    await openStoredConversation(user);
    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM-43");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    await user.click(await screen.findByRole("button", { name: "Add TM-43 · Birch mark" }));
    await user.click(screen.getByRole("button", { name: "Apply scope" }));
    await waitFor(() => expect(api.replaceAssistantScopes).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.listAssistantTurns).toHaveBeenLastCalledWith(SESSION.id, { latest: true }));
    expect(api.listAssistantTurns).toHaveBeenCalledTimes(2);
  });

  it.each([
    new ApiError(409, "Conversation sources changed. Reopen the conversation.", null, "assistant_sources_changed"),
    new ApiError(403, "This conversation is no longer permitted.", null),
  ])("clears the conversation when the server rejects the question: $message", async (error) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.askWorkspaceAssistant.mockRejectedValue(error);
    await openStoredConversation(user);
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "What is the next hearing?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect((await screen.findByRole("alert")).textContent).toBe(error.message);
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
  });

  it.each([
    "javascript:alert(document.domain)",
    "data:text/html,unsafe",
    "//attacker.example/app/matters/matter-1",
    "https://attacker.example/app/matters/matter-1",
    "/app/../admin",
    "/native/sign-in",
    "/app/unknown-route",
  ])("rejects an unsafe successful destination before router navigation: %s", async (source_url) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.openAssistantCitation.mockResolvedValue({ citation_id: "citation-1", source_url });
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The citation destination is unavailable. Reopen the conversation and try again.",
    );
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(api.openAssistantCitation).toHaveBeenCalledTimes(1);
  });

  it("never renders a legacy source Open href alongside the audited citation", async () => {
    const user = userEvent.setup();
    const legacy = {
      ...ASSISTANT_TURN,
      proposed_actions: [
        {
          ...ASSISTANT_TURN.proposed_actions[0],
          proposal_id: "legacy-open", action_type: "navigation" as const,
          label: "Open private source", href: "/app/matters/matter-1",
          requires_confirmation: false,
        },
        {
          ...ASSISTANT_TURN.proposed_actions[0],
          proposal_id: "safe-search", action_type: "search" as const,
          href: "/app/research?query=review", requires_confirmation: false,
        },
      ],
    };
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, legacy], limit: 50, offset: 0, has_more: false });
    await openStoredConversation(user);
    expect(screen.queryByText("Open private source")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" })).not.toHaveAttribute("href");
    expect(screen.getByRole("link", { name: "Search verified legal sources" })).toHaveAttribute(
      "href", "/app/research?query=review",
    );
  });

  it("continues past 50 retained turns using one bounded reauthorized snapshot", async () => {
    const user = userEvent.setup();
    const turns = historyTurns(52);
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: turns.slice(0, 50), limit: 50, offset: 0, has_more: true })
      .mockResolvedValueOnce(historySnapshot(turns));
    await openStoredConversation(user);
    expect(screen.queryByText("Private message 52")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(await screen.findByText("Private message 52")).toBeVisible();
    expect(api.listAssistantTurns).toHaveBeenNthCalledWith(2, SESSION.id, { snapshot: true });
    expect([...screen.getByTestId("assistant-turns").querySelectorAll("article")].map((row) => row.getAttribute("data-turn-id")))
      .toEqual(turns.map((turn) => turn.id));
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).not.toBeInTheDocument();
  });

  it("replaces a revoked prefix even when later turns concern an independent source", async () => {
    const user = userEvent.setup();
    const first = [USER_TURN, ASSISTANT_TURN, ...historyTurns(48, 3)];
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: first, limit: 50, offset: 0, has_more: true })
      .mockResolvedValueOnce(historySnapshot([
        USER_TURN, hiddenTurn(2), ...first.slice(2),
        ...historyTurns(2, 51),
      ]))
      .mockResolvedValueOnce({ items: [hiddenTurn()], limit: 50, offset: 0, has_more: false });
    await openStoredConversation(user);
    expect(screen.getByText("Private message 50")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sources or permissions changed/i);
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.getByText("Private message 50")).toBeVisible();
    expect(screen.getByText("Private message 52")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Prepare a task proposal" })).not.toBeInTheDocument();
    expect(screen.getByText(hiddenTurn().content)).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "A new question");
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    api.getAssistantSession.mockResolvedValue({ ...SESSION, scope_state: "permission_changed", scopes: [] });
    await user.click(screen.getByRole("button", { name: SESSION.title }));
    expect(await screen.findByText(hiddenTurn().content)).toBeVisible();
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(api.listAssistantTurns.mock.calls).toEqual([[SESSION.id, { latest: true }], [SESSION.id, { snapshot: true }], [SESSION.id, { latest: true }]]);
  });

  it.each(["session", "user", "assistant"] as const)("invalidates cached turns for a successful ask with a changed %s", async (changed) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.askWorkspaceAssistant.mockResolvedValue({
      session: { ...SESSION, version: 2, scope_state: changed === "session" ? "permission_changed" : "current" },
      user_turn: { ...USER_TURN, id: "followup-user", sequence: 3, content: "A fresh follow-up question", render_status: changed === "user" ? "permission_changed" : "visible" },
      assistant_turn: { ...hiddenTurn(4), render_status: changed === "assistant" ? "permission_changed" : "visible", status: "abstained", content: changed === "assistant" ? hiddenTurn().content : "Fresh authorized abstention" },
    });
    await openStoredConversation(user);
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "A follow-up question");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sources or permissions changed/i);
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
  });

  it("does not download an older transcript after a continuation revokes cached source access", async () => {
    const user = userEvent.setup();
    const page = deferred<AssistantTurnPage>();
    const transcript = deferred<ReturnType<typeof transcriptResponse>>();
    const download = downloadSpies();
    try {
      listed({ items: [SESSION], limit: 25, offset: 0, has_more: false, total: 1 });
      api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, ASSISTANT_TURN], limit: 2, offset: 0, has_more: true }).mockReturnValueOnce(page.promise);
      blobApi.apiBlobDataRequest.mockReturnValue(transcript.promise);
      await openStoredConversation(user);
      await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
      await user.click(screen.getByRole("button", { name: "Download conversation as PDF" }));
      expect(blobApi.apiBlobDataRequest).toHaveBeenCalledWith(
        `/api/workspace-assistant/sessions/${SESSION.id}/export?format=pdf`,
        expect.objectContaining({ headers: { Accept: "application/pdf" } }),
      );
      await act(async () => page.resolve(historySnapshot([USER_TURN, hiddenTurn()])));
      await act(async () => transcript.resolve(transcriptResponse("pdf")));
      expect(download.create).not.toHaveBeenCalled();
    } finally { download.restore(); }
  });

  it.each(["pdf", "txt"] as const)("saves a readable %s transcript named by the server, never the JSON API object", async (format) => {
    const user = userEvent.setup();
    const download = downloadSpies();
    try {
      listed({ items: [SESSION], limit: 25, offset: 0, has_more: false, total: 1 });
      blobApi.apiBlobDataRequest.mockResolvedValue(transcriptResponse(format));
      await openStoredConversation(user);
      await user.click(screen.getByRole("button", { name: `Download conversation as ${format === "pdf" ? "PDF" : "text"}` }));
      await waitFor(() => expect(download.create).toHaveBeenCalledOnce());
      const saved = download.create.mock.calls[0][0];
      expect(saved.type).toBe(format === "pdf" ? "application/pdf" : "text/plain");
      expect(download.names).toEqual([`caseops-conversation-ask-tm-42-20261202.${format}`]);
      // The anchor was attached for the click and the URL is not revoked in the same tick.
      expect(download.attached).toEqual([true]);
      expect(download.revoke).not.toHaveBeenCalled();
      expect(api.exportAssistantSession).not.toHaveBeenCalled();
      expect(screen.getByText(ASSISTANT_TURN.content)).toBeVisible();
      expect(await screen.findByTestId("assistant-header-message")).toHaveTextContent(/downloaded/i);
    } finally { download.restore(); }
  });

  it("reloads the redacted conversation when the transcript reports changed access", async () => {
    const user = userEvent.setup();
    const download = downloadSpies();
    try {
      listed({ items: [SESSION], limit: 25, offset: 0, has_more: false, total: 1 });
      blobApi.apiBlobDataRequest.mockResolvedValue(transcriptResponse("txt", { accessChanged: true }));
      await openStoredConversation(user);
      api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, hiddenTurn(2)], limit: 50, offset: 0, has_more: false });
      await user.click(screen.getByRole("button", { name: "Download conversation as text" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/sources or permissions changed/i);
      expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
      expect(download.create).toHaveBeenCalledOnce();
    } finally { download.restore(); }
  });

  it("lists every conversation in use: the whole first page, the server total, and Show more for the rest", async () => {
    const user = userEvent.setup();
    const sessions = Array.from({ length: 30 }, (_, index) => ({
      ...SESSION,
      id: `session-${String(index + 1).padStart(2, "0")}`,
      title: `Ask · conversation ${index + 1}`,
      updated_at: new Date(Date.UTC(2026, 11, 2, 12, 0, 0) - index * 60_000).toISOString(),
    }));
    api.listAssistantSessions.mockImplementation(async (options?: { status?: string; offset?: number }) => {
      if (options?.status !== "active") return listPage([]);
      return options.offset === 25 ? listPage(sessions.slice(25), 30, false, 25) : listPage(sessions.slice(0, 25), 30, true);
    });
    renderAssistant();
    const recent = await screen.findByTestId("assistant-recent-conversations");
    // The tester saw only eight; every loaded conversation must be reachable.
    await waitFor(() => expect(within(recent).getAllByRole("button", { name: /Ask · conversation/ })).toHaveLength(25));
    expect(api.listAssistantSessions).toHaveBeenCalledWith({ status: "active" });
    expect(api.listAssistantSessions).toHaveBeenCalledWith({ status: "archived" });
    expect(within(recent).getByTestId("assistant-conversation-count")).toHaveTextContent("(25 of 30)");
    await user.click(within(recent).getByRole("button", { name: "Show more conversations" }));
    await waitFor(() => expect(within(recent).getAllByRole("button", { name: /Ask · conversation/ })).toHaveLength(30));
    expect(api.listAssistantSessions).toHaveBeenLastCalledWith({ status: "active", offset: 25 });
    expect(within(recent).getByTestId("assistant-conversation-count")).toHaveTextContent("(30)");
    expect(within(recent).queryByRole("button", { name: "Show more conversations" })).not.toBeInTheDocument();
    expect(within(recent).getByRole("button", { name: "Ask · conversation 30" })).toBeVisible();
    // No cleared conversation, so no "Earlier conversations" to open.
    expect(screen.queryByTestId("assistant-earlier-conversations")).not.toBeInTheDocument();
  });

  it("keeps cleared conversations under Earlier conversations: closed on arrival, counted, and paged to the end", async () => {
    const user = userEvent.setup();
    const cleared = Array.from({ length: 28 }, (_, index) => ({
      ...SESSION,
      id: `cleared-${String(index + 1).padStart(2, "0")}`,
      title: `Ask · cleared ${index + 1}`,
      status: "archived" as const,
      archived_at: "2026-12-02T12:00:00Z",
      updated_at: new Date(Date.UTC(2026, 11, 2, 12, 0, 0) - index * 60_000).toISOString(),
    }));
    api.listAssistantSessions.mockImplementation(async (options?: { status?: string; offset?: number }) => {
      if (options?.status !== "archived") return listPage([SESSION]);
      return options.offset === 25 ? listPage(cleared.slice(25), 28, false, 25) : listPage(cleared.slice(0, 25), 28, true);
    });
    renderAssistant();
    const toggle = await screen.findByRole("button", { name: "Earlier conversations (28)" });
    // Closed on arrival: the working list is the one in use, and holds no cleared conversation.
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Ask · cleared/ })).not.toBeInTheDocument();
    const recent = screen.getByTestId("assistant-recent-conversations");
    expect(within(recent).getAllByRole("button")).toHaveLength(1);
    expect(within(recent).getByTestId("assistant-conversation-count")).toHaveTextContent("(1)");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const earlier = screen.getByTestId("assistant-earlier-conversations");
    expect(within(earlier).getAllByRole("button", { name: /Ask · cleared/ })).toHaveLength(25);
    expect(earlier).toHaveTextContent("Conversations you cleared.");
    await user.click(within(earlier).getByRole("button", { name: "Show more earlier conversations" }));
    await waitFor(() => expect(within(earlier).getAllByRole("button", { name: /Ask · cleared/ })).toHaveLength(28));
    expect(api.listAssistantSessions).toHaveBeenLastCalledWith({ status: "archived", offset: 25 });
    expect(within(earlier).queryByRole("button", { name: "Show more earlier conversations" })).not.toBeInTheDocument();
    expect(within(earlier).getByTestId("assistant-earlier-count")).toHaveTextContent("(28)");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Ask · cleared/ })).not.toBeInTheDocument();
  });

  it("moves a conversation to Earlier conversations when it is cleared", async () => {
    const user = userEvent.setup();
    const other = { ...SESSION, id: "session-2", title: "Ask · another matter", updated_at: "2026-08-26T12:00:00Z" };
    listed(listPage([SESSION, other]));
    api.archiveAssistantSession.mockResolvedValue({ ...SESSION, status: "archived", version: 2, archived_at: "2026-08-28T12:00:00Z" });
    await openStoredConversation(user);
    expect(screen.queryByTestId("assistant-earlier-conversations")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear scope" }));
    const toggle = await screen.findByRole("button", { name: "Earlier conversations (1)" });
    const recent = screen.getByTestId("assistant-recent-conversations");
    expect(within(recent).queryByRole("button", { name: SESSION.title })).not.toBeInTheDocument();
    expect(within(recent).getByRole("button", { name: other.title })).toBeVisible();
    expect(within(recent).getByTestId("assistant-conversation-count")).toHaveTextContent("(1)");
    await user.click(toggle);
    expect(within(screen.getByTestId("assistant-earlier-conversations")).getByRole("button", { name: SESSION.title })).toBeVisible();
  });

  it("opens an earlier conversation to read only, and starts a new one from it under the same name", async () => {
    const user = userEvent.setup();
    const cleared = {
      ...SESSION, id: "session-old", title: "Ask · cleared matter", status: "archived" as const, archived_at: "2026-08-28T12:00:00Z",
    };
    const offer = {
      ...ASSISTANT_TURN,
      suggested_searches: ["limitation period"],
      proposed_actions: [{ ...ASSISTANT_TURN.proposed_actions[0], execution_available: true, unavailable_reason: null }],
    };
    listed(listPage([]), listPage([cleared]));
    api.getAssistantSession.mockResolvedValue(cleared);
    api.listAssistantTurns.mockResolvedValue({ items: [USER_TURN, offer], limit: 50, offset: 0, has_more: false });
    renderAssistant();
    // Nothing in use, one cleared: the working list is absent and Earlier is offered.
    await user.click(await screen.findByRole("button", { name: "Earlier conversations (1)" }));
    expect(screen.queryByTestId("assistant-recent-conversations")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: cleared.title }));
    expect(await screen.findByText(ASSISTANT_TURN.content)).toBeVisible();

    // The server refuses a question, a change of records and an action on it: none is offered.
    expect(screen.getByTestId("assistant-earlier-note")).toHaveTextContent(
      "This is an earlier conversation, kept to read and download. To ask something new, start a new conversation with the records selected.",
    );
    expect(screen.queryByRole("textbox", { name: "Ask this workspace" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Prepare a task proposal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "limitation period" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Matter" }));
    expect(screen.queryByRole("button", { name: "Apply scope" })).not.toBeInTheDocument();
    // Reading, downloading and deleting stay.
    expect(screen.getByRole("button", { name: /Open source: TM-42/ })).toBeEnabled();
    expect(screen.getByTestId("assistant-download-pdf")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete conversation" })).toBeEnabled();

    // With no record selected a new conversation cannot start, and says why.
    await user.click(screen.getByRole("button", { name: "Start a new conversation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Select at least one record for the new conversation.");
    expect(api.createAssistantSession).not.toHaveBeenCalled();
  });

  it("starts a new conversation from an earlier one with the same records and the same name", async () => {
    const user = userEvent.setup();
    const cleared = {
      ...SESSION, id: "session-old", title: "Ask · cleared matter", status: "archived" as const, archived_at: "2026-08-28T12:00:00Z",
    };
    const created = { ...SESSION, id: "session-new", title: cleared.title };
    listed(listPage([]), listPage([cleared]));
    api.getAssistantSession.mockResolvedValue(cleared);
    api.createAssistantSession.mockResolvedValue(created);
    renderAssistant();
    await user.click(await screen.findByRole("button", { name: "Earlier conversations (1)" }));
    await user.click(screen.getByRole("button", { name: cleared.title }));
    await user.click(await screen.findByRole("button", { name: "Start a new conversation" }));

    expect(api.createAssistantSession).toHaveBeenCalledExactlyOnceWith(
      cleared.title,
      [expect.objectContaining({ scope_type: "matter", scope_id: "matter-1" })],
    );
    // The new conversation takes questions, is listed as in use, and the earlier one stays where it was.
    expect(await screen.findByRole("textbox", { name: "Ask this workspace" })).toBeVisible();
    expect(screen.queryByTestId("assistant-earlier-note")).not.toBeInTheDocument();
    const recent = screen.getByTestId("assistant-recent-conversations");
    expect(within(recent).getAllByRole("button", { name: cleared.title })).toHaveLength(1);
    expect(within(screen.getByTestId("assistant-earlier-conversations")).getAllByRole("button", { name: cleared.title })).toHaveLength(1);
    expect(screen.getByTestId("assistant-earlier-count")).toHaveTextContent("(1)");
    expect(api.askWorkspaceAssistant).not.toHaveBeenCalled();
    expect(api.replaceAssistantScopes).not.toHaveBeenCalled();
  });

  it("removes a deleted earlier conversation from Earlier conversations and from its count", async () => {
    const user = userEvent.setup();
    const cleared = [1, 2].map((n) => ({
      ...SESSION, id: `cleared-${n}`, title: `Ask · cleared ${n}`, status: "archived" as const,
      archived_at: "2026-08-28T12:00:00Z", updated_at: `2026-08-2${n}T12:00:00Z`,
    }));
    listed(listPage([SESSION]), listPage(cleared));
    api.getAssistantSession.mockResolvedValue(cleared[0]);
    api.deleteAssistantSession.mockResolvedValue(undefined);
    renderAssistant();
    await user.click(await screen.findByRole("button", { name: "Earlier conversations (2)" }));
    await user.click(screen.getByRole("button", { name: "Ask · cleared 1" }));
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await user.click(within(await screen.findByTestId("assistant-delete-dialog")).getByRole("button", { name: "Delete conversation" }));
    expect(api.deleteAssistantSession).toHaveBeenCalledWith("cleared-1");
    const earlier = screen.getByTestId("assistant-earlier-conversations");
    await waitFor(() => expect(within(earlier).queryByRole("button", { name: "Ask · cleared 1" })).not.toBeInTheDocument());
    expect(within(earlier).getByRole("button", { name: "Ask · cleared 2" })).toBeVisible();
    expect(within(earlier).getByTestId("assistant-earlier-count")).toHaveTextContent("(1)");
    // The working list and its count are untouched.
    expect(screen.getByTestId("assistant-conversation-count")).toHaveTextContent("(1)");
  });

  it("keeps the earlier list when it lands after a conversation was started", async () => {
    const user = userEvent.setup();
    const cleared = { ...SESSION, id: "session-old", title: "Ask · cleared matter", status: "archived" as const };
    let land: (page: unknown) => void = () => undefined;
    const late = new Promise((resolve) => { land = resolve; });
    api.listAssistantSessions.mockImplementation(async (options?: { status?: string }) =>
      options?.status === "archived" ? late : listPage([]));
    renderAssistant();

    // A conversation is started before the earlier list has answered.
    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM-42");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    await user.click(await screen.findByRole("button", { name: `Add ${SCOPE.label}` }));
    await user.click(screen.getByRole("button", { name: "Start conversation" }));
    await screen.findByRole("textbox", { name: "Ask this workspace" });
    expect(screen.queryByTestId("assistant-earlier-conversations")).not.toBeInTheDocument();

    await act(async () => land(listPage([cleared])));
    expect(await screen.findByRole("button", { name: "Earlier conversations (1)" })).toBeVisible();
    expect(screen.queryByTestId("assistant-earlier-unread")).not.toBeInTheDocument();
  });

  it("removes a conversation deleted here from the list that shows it, whatever its status has become", async () => {
    const user = userEvent.setup();
    // Listed as in use; cleared in another tab since, so the opened record is archived.
    listed(listPage([SESSION]));
    api.getAssistantSession.mockResolvedValue({ ...SESSION, status: "archived", archived_at: "2026-08-28T12:00:00Z" });
    api.deleteAssistantSession.mockResolvedValue(undefined);
    await user.click(await (async () => { renderAssistant(); return screen.findByRole("button", { name: SESSION.title }); })());
    await user.click(await screen.findByRole("button", { name: "Delete conversation" }));
    await user.click(within(await screen.findByTestId("assistant-delete-dialog")).getByRole("button", { name: "Delete conversation" }));
    await waitFor(() => expect(api.deleteAssistantSession).toHaveBeenCalledWith(SESSION.id));
    // No ghost row left behind, and no earlier count conjured from nothing.
    await waitFor(() => expect(screen.queryByRole("button", { name: SESSION.title })).not.toBeInTheDocument());
    expect(screen.queryByTestId("assistant-recent-conversations")).not.toBeInTheDocument();
    expect(screen.queryByTestId("assistant-earlier-conversations")).not.toBeInTheDocument();
  });

  it("says nothing about earlier conversations when the assistant is switched off", async () => {
    api.listAssistantSessions.mockImplementation(async (options?: { status?: string }) => {
      if (options?.status === "archived") {
        throw new ApiError(403, "Assistant disabled by policy.", null, "workspace_assistant_disabled");
      }
      return listPage([]);
    });
    renderAssistant();
    await waitFor(() => expect(api.listAssistantSessions).toHaveBeenCalledWith({ status: "archived" }));
    expect(screen.queryByTestId("assistant-earlier-unread")).not.toBeInTheDocument();
  });

  it("says so when earlier conversations could not be read, rather than showing none", async () => {
    api.listAssistantSessions.mockImplementation(async (options?: { status?: string }) => {
      if (options?.status === "archived") throw new NetworkError("offline", null);
      return listPage([SESSION]);
    });
    renderAssistant();
    expect(await screen.findByTestId("assistant-earlier-unread")).toHaveTextContent(
      "Earlier conversations could not be loaded. Reload the page to see them.",
    );
    expect(within(screen.getByTestId("assistant-recent-conversations")).getByRole("button", { name: SESSION.title })).toBeVisible();
    expect(screen.queryByTestId("assistant-earlier-conversations")).not.toBeInTheDocument();
  });

  it("deletes a confirmed conversation: removes it from the list and resets the conversation pane", async () => {
    const user = userEvent.setup();
    const other = { ...SESSION, id: "session-2", title: "Ask · another matter", updated_at: "2026-08-26T12:00:00Z" };
    listed({ items: [SESSION, other], limit: 25, offset: 0, has_more: false, total: 2 });
    api.deleteAssistantSession.mockResolvedValue(undefined);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Delete conversation" }));
    const dialog = await screen.findByTestId("assistant-delete-dialog");
    expect(dialog).toHaveTextContent(/retained copy/i);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(api.deleteAssistantSession).not.toHaveBeenCalled();
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Delete conversation" }));
    await user.click(within(await screen.findByTestId("assistant-delete-dialog")).getByRole("button", { name: "Delete conversation" }));
    expect(api.deleteAssistantSession).toHaveBeenCalledWith(SESSION.id);
    await waitFor(() => expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument());
    const recent = screen.getByTestId("assistant-recent-conversations");
    expect(within(recent).queryByRole("button", { name: SESSION.title })).not.toBeInTheDocument();
    expect(within(recent).getByRole("button", { name: other.title })).toBeVisible();
    expect(within(recent).getByTestId("assistant-conversation-count")).toHaveTextContent("(1)");
    expect(screen.getByText("Select the records for this conversation")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete conversation" })).not.toBeInTheDocument();
    expect(screen.getByTestId("assistant-header-message")).toHaveTextContent(`Deleted "${SESSION.title}".`);
  });

  it("keeps the conversation and explains a refused deletion next to the header", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION], limit: 25, offset: 0, has_more: false, total: 1 });
    api.deleteAssistantSession.mockRejectedValue(new ApiError(503, "Service unavailable", {}, null));
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Delete conversation" }));
    await user.click(within(await screen.findByTestId("assistant-delete-dialog")).getByRole("button", { name: "Delete conversation" }));
    expect(await screen.findByTestId("assistant-header-message")).toHaveAttribute("role", "alert");
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeVisible();
    expect(within(screen.getByTestId("assistant-recent-conversations")).getByRole("button", { name: SESSION.title })).toBeVisible();
  });

  it("says when more records match a scope search than it shows", async () => {
    const user = userEvent.setup();
    api.searchAssistantScopes.mockResolvedValue({ query: "TM", items: [SCOPE], truncated: true });
    renderAssistant();
    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    expect(await screen.findByTestId("assistant-scope-truncated")).toHaveTextContent(/More records match/);
    expect(api.searchAssistantScopes).toHaveBeenCalledWith("TM");
  });

  it("does not restore private scope labels from a search pending across source invalidation", async () => {
    const user = userEvent.setup();
    const page = deferred<AssistantTurnPage>();
    const search = deferred<{ query: string; items: typeof SCOPE[]; truncated: boolean }>();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, ASSISTANT_TURN], limit: 2, offset: 0, has_more: true }).mockReturnValueOnce(page.promise);
    api.searchAssistantScopes.mockReturnValue(search.promise);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await user.type(screen.getByRole("textbox", { name: "Find workspace records" }), "TM-42");
    await user.click(screen.getByRole("button", { name: "Find permitted records" }));
    expect(api.searchAssistantScopes).toHaveBeenCalledOnce();
    await act(async () => page.resolve(historySnapshot([USER_TURN, hiddenTurn()])));
    await act(async () => search.resolve({ query: "TM-42", items: [{ ...SCOPE, scope_id: "late-private", label: "Late private source" }], truncated: false }));
    expect(screen.queryByRole("button", { name: "Add Late private source" })).not.toBeInTheDocument();
  });

  it("starts with 50 and reaches all 200 retained turns in one continuation", async () => {
    const user = userEvent.setup();
    const turns = historyTurns(200);
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: turns.slice(0, 50), limit: 50, offset: 0, has_more: true })
      .mockResolvedValueOnce(historySnapshot(turns));
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await screen.findByText("Private message 200");
    expect(api.listAssistantTurns.mock.calls).toEqual([[SESSION.id, { latest: true }], [SESSION.id, { snapshot: true }]]);
    expect(screen.getByTestId("assistant-turns").querySelectorAll("article")).toHaveLength(200);
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).not.toBeInTheDocument();
  });

  it("replaces rather than duplicating new answers when expanding history", async () => {
    const user = userEvent.setup();
    const turns = historyTurns(4);
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: turns.slice(0, 2), limit: 2, offset: 0, has_more: true })
      .mockResolvedValueOnce(historySnapshot(turns));
    api.askWorkspaceAssistant.mockResolvedValue({ session: { ...SESSION, version: 2 }, user_turn: turns[2], assistant_turn: turns[3] });
    await openStoredConversation(user);
    await user.type(screen.getByRole("textbox", { name: "Ask this workspace" }), "A follow-up question");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByText("Private message 4");
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await waitFor(() => expect(api.listAssistantTurns).toHaveBeenLastCalledWith(SESSION.id, { snapshot: true }));
    expect(screen.getByTestId("assistant-turns").querySelectorAll("article")).toHaveLength(4);
    expect(screen.getAllByText("Private message 4")).toHaveLength(1);
  });

  it("discards an authorized old-session citation response after switching sessions", async () => {
    const user = userEvent.setup();
    const opened = deferred<{ citation_id: string; source_url: string }>();
    const other = { ...SESSION, id: "session-2", title: "Conversation B" };
    listed({ items: [SESSION, other] });
    api.getAssistantSession.mockImplementation(async (id) => id === other.id ? other : SESSION);
    api.openAssistantCitation.mockReturnValue(opened.promise);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" }));
    await user.click(screen.getByRole("button", { name: other.title }));
    await waitFor(() => expect(api.getAssistantSession).toHaveBeenLastCalledWith(other.id));
    await act(async () => opened.resolve({ citation_id: "citation-1", source_url: "/app/matters/matter-1" }));
    expect(router.push).not.toHaveBeenCalled();
  });

  it("hides previous history even when reopening fails with a transient error", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, ASSISTANT_TURN], limit: 50, offset: 0, has_more: false })
      .mockRejectedValueOnce(new NetworkError("History refresh timed out.", null));
    await openStoredConversation(user);
    expect(screen.getByText(ASSISTANT_TURN.content)).toBeVisible();
    await user.click(screen.getByRole("button", { name: SESSION.title }));
    expect((await screen.findByRole("alert")).textContent).toBe("History refresh timed out.");
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
  });

  it("hides cached rows rather than looping on a nonadvancing continuation", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN], limit: 1, offset: 0, has_more: true })
      .mockResolvedValueOnce({ items: [], limit: 1, offset: 1, has_more: true });
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Conversation history could not be read safely. Reopen the conversation.");
    expect(screen.queryByText(USER_TURN.content)).not.toBeInTheDocument();
    expect(api.listAssistantTurns).toHaveBeenCalledTimes(2);
  });

  it.each(["resolve", "reject"] as const)("ignores an old-session next-page %s after switching", async (outcome) => {
    const user = userEvent.setup();
    const oldPage = deferred<AssistantTurnPage>();
    const other = { ...SESSION, id: "session-2", title: "Conversation B" };
    listed({ items: [SESSION, other] });
    api.getAssistantSession.mockImplementation(async (id) => id === other.id ? other : SESSION);
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN], limit: 1, offset: 0, has_more: true })
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce({ items: [{ ...USER_TURN, id: "b-turn", content: "Private B only" }], limit: 50, offset: 0, has_more: false });
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: other.title }));
    await screen.findByText("Private B only");
    await act(async () => {
      if (outcome === "resolve") oldPage.resolve(historySnapshot([{ ...USER_TURN, id: "late-a", content: "Late private A" }]));
      else oldPage.reject(new ApiError(403, "Old-session denial", null));
    });
    expect(screen.getByText("Private B only")).toBeVisible();
    expect(screen.queryByText("Late private A")).not.toBeInTheDocument();
    expect(screen.queryByText(USER_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    new ApiError(503, "History temporarily unavailable.", null),
    new NetworkError("Connection lost while loading history.", null),
  ])("clears an unverified prefix on transient $message and allows a fresh retry", async (error) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN], limit: 1, offset: 0, has_more: true })
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(historySnapshot([USER_TURN, ASSISTANT_TURN]));
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect((await screen.findByRole("alert")).textContent).toBe(error.message);
    expect(screen.queryByText(USER_TURN.content)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await screen.findByText(ASSISTANT_TURN.content);
    expect(screen.getByText(USER_TURN.content)).toBeVisible();
    expect(api.listAssistantTurns.mock.calls.slice(1)).toEqual([
      [SESSION.id, { snapshot: true }], [SESSION.id, { snapshot: true }],
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    { error: new ApiError(401, "Sign in again.", null), detail: "Sign in again." },
    { error: new ApiError(403, "History access was revoked.", null), detail: "History access was revoked." },
    { error: new ApiError(409, "The retained source changed.", null), detail: "The retained source changed." },
    { error: new ApiError(503, "Private verification is no longer current.", null, "private_manifest_changed"), detail: "Private verification is no longer current." },
    { error: new Error("Unexpected history payload."), detail: "Unexpected history payload." },
    { error: { status: 503 }, detail: "Could not load more conversation messages." },
    { error: { name: "ApiError", status: 503, detail: "Unknown failure type.", problemType: {} }, detail: "Unknown failure type." },
  ])("hides all cached private turns for a next-page $detail", async ({ error, detail }) => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValueOnce({ items: [USER_TURN, ASSISTANT_TURN], limit: 2, offset: 0, has_more: true })
      .mockRejectedValueOnce(error);
    await openStoredConversation(user);
    await user.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect((await screen.findByRole("alert")).textContent).toBe(detail);
    expect(screen.queryByText(USER_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByText(ASSISTANT_TURN.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open source:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).not.toBeInTheDocument();
  });

  it("wraps Recent Conversations in a bounded hidden-scrollbar scroll container (BUG-069)", async () => {
    listed({ items: [SESSION, { ...SESSION, id: "session-2", title: "Second matter review" }] });
    renderAssistant();

    const scrollBox = await screen.findByTestId("assistant-recent-conversations-scroll");
    expect(scrollBox.className).toContain("max-h-[24rem]");
    expect(scrollBox.className).toContain("overflow-y-auto");
    expect(scrollBox.className).toContain("overscroll-contain");
    expect(scrollBox.className).toContain("scrollbar-none");
  });

  it("searches Recent Conversations by title and linked matter, shows No results found, and restores on clear (BUG-070)", async () => {
    const user = userEvent.setup();
    const alpha = { ...SESSION, id: "s-alpha", title: "Morning briefing" };
    const beta = { ...SESSION, id: "s-beta", title: "Draft checklist" };
    listed({ items: [alpha, beta] });
    renderAssistant();

    const recent = await screen.findByTestId("assistant-recent-conversations");
    const search = within(recent).getByTestId("assistant-recent-search");
    expect(search).toBeInTheDocument();

    // Server search returns a conversation matched by linked matter code even when not in title.
    api.listAssistantSessions.mockImplementation(async (options = {}) => {
      if (options.q === "MTR-ALPHA-70") {
        return { items: [alpha], limit: 25, offset: 0, has_more: false, total: 1 };
      }
      if (options.q === "zzzz-nothing") {
        return { items: [], limit: 25, offset: 0, has_more: false, total: 0 };
      }
      return { items: [alpha, beta], limit: 25, offset: 0, has_more: false, total: 2 };
    });

    await user.type(search, "MTR-ALPHA-70");
    await waitFor(() =>
      expect(api.listAssistantSessions).toHaveBeenCalledWith({ status: "active", q: "MTR-ALPHA-70" }),
    );
    expect(within(recent).getByRole("button", { name: "Morning briefing" })).toBeVisible();
    expect(within(recent).queryByRole("button", { name: "Draft checklist" })).not.toBeInTheDocument();

    // Non-matching search shows "No results found" without removing the search input.
    await user.clear(search);
    await user.type(search, "zzzz-nothing");
    await waitFor(() =>
      expect(within(recent).getByTestId("assistant-recent-no-results")).toHaveTextContent(
        "No results found",
      ),
    );

    // Clearing restores the full Recent Conversations list without modifying or deleting any item.
    await user.click(within(recent).getByTestId("assistant-recent-search-clear"));
    expect(within(recent).getByRole("button", { name: "Morning briefing" })).toBeVisible();
    expect(within(recent).getByRole("button", { name: "Draft checklist" })).toBeVisible();
    expect(api.archiveAssistantSession).not.toHaveBeenCalled();
    expect(api.deleteAssistantSession).not.toHaveBeenCalled();
  });

  it("never exposes internal AI provider or model identifiers in assistant turn output (BUG-071)", async () => {
    const user = userEvent.setup();
    const turnWithModel = {
      ...ASSISTANT_TURN,
      model: {
        ...ASSISTANT_TURN.model!,
        provider: "openai",
        model: "gpt-5.1",
      },
    };
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValue({
      items: [USER_TURN, turnWithModel],
      limit: 50,
      offset: 0,
      has_more: false,
    });
    await openStoredConversation(user);

    await screen.findByText(turnWithModel.content);
    expect(screen.queryByText(/gpt-5\.1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/openai/i)).not.toBeInTheDocument();
  });

  it("submits Hybrid Legal Mode turns on Enter over SSE stream and cancels cleanly via Stop", async () => {
    const user = userEvent.setup();
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValue({
      items: [USER_TURN, ASSISTANT_TURN],
      limit: 50,
      offset: 0,
      has_more: false,
    });
    api.streamWorkspaceAssistant.mockImplementation((_sessionId, _version, _question, options) => {
      options?.onStatus?.({ phase: "public_law", message: "Checking verified precedents" });
      options?.onDelta?.("Partial streamed citation ");
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    await openStoredConversation(user);
    await user.click(screen.getByTestId("assistant-hybrid-law-toggle"));
    const box = screen.getByRole("textbox", { name: "Ask this workspace" });
    await user.type(box, "Compare Section 138 NI Act notice requirements{Enter}");

    const stopBtn = await screen.findByTestId("assistant-stop-stream");
    expect(stopBtn).toBeVisible();
    expect(screen.getByRole("button", { name: "Working" })).toBeDisabled();

    await user.click(stopBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("assistant-stop-stream")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("syncs ?session= when opening a conversation, hydrates available ?session= on mount, and prefills ?q= once while preserving ?matterId=", async () => {
    const secondSession = {
      ...SESSION,
      id: "session-2",
      title: "Ask · Series B SHA Audit",
    };
    listed({ items: [SESSION, secondSession] });
    api.getAssistantSession.mockImplementation(async (id: string) =>
      id === "session-2" ? secondSession : SESSION,
    );
    window.history.replaceState(
      null,
      "",
      "/app/assistant?session=session-2&q=Draft%20counter%20arguments&matterId=matter-1",
    );

    renderAssistant();

    const box = await screen.findByRole("textbox", { name: "Ask this workspace" });
    await waitFor(() => {
      expect(api.getAssistantSession).toHaveBeenCalledWith("session-2");
      expect(box).toHaveValue("Draft counter arguments");
    });
    expect(window.location.search).toContain("session=session-2");
    expect(window.location.search).toContain("matterId=matter-1");
    expect(window.location.search).not.toContain("q=");
  });

  it("renders sibling Preview inline button only on verifiable citations, calls openAssistantCitation first, and opens SourceVerificationDrawer", async () => {
    const user = userEvent.setup();
    const authorityCitationTurn: AssistantTurn = {
      ...ASSISTANT_TURN,
      citations: [
        ASSISTANT_TURN.citations[0],
        {
          id: "citation-auth-1",
          ordinal: 1,
          source_type: "authority",
          source_id: "auth-1",
          source_version: "2026-08-27T12:00:00",
          source_sha256: "b".repeat(64),
          source_url: "/app/research/authorities/auth-1",
          label: "Perkins Eastman v. HSCC",
          excerpt: "impermissible under Section 12(5)",
          verified_at: "2026-08-27T12:01:00Z",
        },
      ],
    };
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValue({
      items: [USER_TURN, authorityCitationTurn],
      limit: 50,
      offset: 0,
      has_more: false,
    });
    api.openAssistantCitation.mockResolvedValue({
      citation_id: "citation-auth-1",
      source_url: "/app/research/authorities/auth-1",
    });

    await openStoredConversation(user);

    // Non-document matter overview citation keeps Open source without Preview inline
    expect(
      screen.getByRole("button", { name: "Open source: TM-42 · Aster mark" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Preview inline: TM-42 · Aster mark" }),
    ).toBeNull();

    // Verifiable authority citation renders both Open source (unchanged) and Preview inline
    expect(
      screen.getByRole("button", { name: "Open source: Perkins Eastman v. HSCC" }),
    ).toBeVisible();
    const previewBtn = screen.getByRole("button", {
      name: "Preview inline: Perkins Eastman v. HSCC",
    });
    expect(previewBtn).toBeVisible();

    await user.click(previewBtn);

    await waitFor(() => {
      expect(api.openAssistantCitation).toHaveBeenCalledExactlyOnceWith(
        "session-1",
        "citation-auth-1",
      );
      expect(researchMocks.fetchAuthorityDocumentView).toHaveBeenCalledWith(
        "auth-1",
        expect.anything(),
      );
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(
      await screen.findByTestId("source-verification-highlight"),
    ).toHaveTextContent("impermissible under Section 12(5)");
  });

  it("fires toast.error, never opens SourceVerificationDrawer, and removes both citation buttons when openAssistantCitation rejects on Preview inline", async () => {
    const user = userEvent.setup();
    const docCitationTurn: AssistantTurn = {
      ...ASSISTANT_TURN,
      citations: [
        {
          id: "citation-doc-1",
          ordinal: 0,
          source_type: "matter_document",
          source_id: "att-9",
          source_version: "2026-08-27T12:00:00",
          source_sha256: "c".repeat(64),
          source_url: "/app/matters/matter-1/documents/att-9",
          label: "Executed_SPA.pdf",
          excerpt: "Clause 14 Indemnity",
          verified_at: "2026-08-27T12:01:00Z",
        },
      ],
    };
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValue({
      items: [USER_TURN, docCitationTurn],
      limit: 50,
      offset: 0,
      has_more: false,
    });
    api.openAssistantCitation.mockRejectedValue(
      new ApiError(403, "This source is no longer permitted.", null),
    );

    await openStoredConversation(user);

    const previewBtn = screen.getByRole("button", {
      name: "Preview inline: Executed_SPA.pdf",
    });
    await user.click(previewBtn);

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalledWith(
        "This source is no longer permitted.",
      );
    });
    expect(matterDocMocks.fetchMatterAttachmentBlob).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Open source: Executed_SPA.pdf" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Preview inline: Executed_SPA.pdf" }),
    ).not.toBeInTheDocument();
  });

  it("supports User Guide / Need Help mode without scope and renders step-by-step answers and errors (R-ENH-001)", async () => {
    const user = userEvent.setup();
    productGuideApi.askProductGuide
      .mockResolvedValueOnce({
        status: "answered",
        version_status: "current",
        content_version: "2026-12-28",
        catalog_fingerprint: "fp-1",
        question: "How do I create a matter?",
        answer: "Open Matters and click New matter to record parties, forum, and status.",
        steps: ["Go to Matters", "Click New matter and complete required fields"],
        sources: [
          {
            id: "guide-matters",
            title: "Creating and managing matters",
            summary: "Matter creation steps",
            href: "/app/matters",
          },
        ],
        quick_actions: [
          {
            kind: "command",
            id: "cmd-matters",
            title: "Open Matters",
            summary: "View matter list",
            href: "/app/matters",
            required_capabilities: [],
          },
        ],
        suggested_questions: ["How do I track court hearings?"],
        permission: null,
      })
      .mockRejectedValueOnce(new Error("Guide unavailable"));

    renderAssistant();
    await user.click(await screen.findByTestId("assistant-mode-guide"));
    expect(await screen.findByTestId("assistant-guide-panel")).toBeVisible();

    await user.type(
      screen.getByTestId("product-guide-ask-input"),
      "How do I create a matter?",
    );
    await user.click(screen.getByTestId("product-guide-ask-submit"));

    const card = await screen.findByTestId("product-guide-answer-card");
    expect(card).toHaveTextContent("Open Matters and click New matter");
    expect(card).toHaveTextContent("Go to Matters");
    expect(productGuideApi.askProductGuide).toHaveBeenCalledWith("How do I create a matter?");

    // Error handling when askProductGuide fails
    await user.type(
      screen.getByTestId("product-guide-ask-input"),
      "How do I export billing?",
    );
    await user.click(screen.getByTestId("product-guide-ask-submit"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Guide unavailable|Could not search/i);
  });

  it("uploads persisted session attachments and removes them through ConfirmDialog (A-BUG-005)", async () => {
    const user = userEvent.setup();
    const persistedAttachment = {
      id: "att-sess-1",
      session_id: "session-1",
      filename: "Vendor_Service_Agreement.pdf",
      content_type: "application/pdf",
      size_bytes: 4096,
      sha256_hex: "b".repeat(64),
      page_count: 1,
      char_count: 520,
      created_at: "2026-12-28T10:00:00Z",
    };
    listed({ items: [SESSION] });
    api.listAssistantTurns.mockResolvedValue({
      items: [USER_TURN, ASSISTANT_TURN],
      limit: 50,
      offset: 0,
      has_more: false,
    });
    api.uploadAssistantSessionAttachment.mockResolvedValue(persistedAttachment);
    api.deleteAssistantSessionAttachment.mockResolvedValue({ items: [] });

    await openStoredConversation(user);

    const fileInput = screen.getByTestId("assistant-ephemeral-upload");
    const pdf = new File(["%PDF-1.4 agreement"], "Vendor_Service_Agreement.pdf", {
      type: "application/pdf",
    });
    await user.upload(fileInput, pdf);

    const chips = await screen.findByTestId("assistant-ephemeral-chips");
    expect(chips).toHaveTextContent("Vendor_Service_Agreement.pdf");
    expect(api.uploadAssistantSessionAttachment).toHaveBeenCalledWith("session-1", pdf);

    // Clicking Remove opens ConfirmDialog rather than deleting silently
    await user.click(
      within(chips).getByRole("button", { name: /Remove Vendor_Service_Agreement\.pdf/i }),
    );
    const confirmDialog = await screen.findByTestId("assistant-remove-attachment-dialog");
    expect(confirmDialog).toBeVisible();
    await user.click(within(confirmDialog).getByRole("button", { name: /Remove attachment/i }));

    await waitFor(() =>
      expect(api.deleteAssistantSessionAttachment).toHaveBeenCalledWith("session-1", "att-sess-1"),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("assistant-ephemeral-chips")).not.toBeInTheDocument(),
    );
  });
});
