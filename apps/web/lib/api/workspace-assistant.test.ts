import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", async (load) => ({
  ...(await load<typeof import("@/lib/api/client")>()),
  apiRequest: request,
}));

import {
  askWorkspaceAssistant,
  citationProvenanceBadge,
  extractAssistantAttachment,
  listAssistantTurns,
  openAssistantCitation,
  safeAssistantCitationHref,
  streamWorkspaceAssistant,
} from "@/lib/api/workspace-assistant";
import { ApiError } from "@/lib/api/config";

describe("assistant history and citation contracts", () => {
  beforeEach(() => {
    request.mockReset();
  });

  it("preserves bounded page arguments and returned continuation metadata", async () => {
    const page = { items: [], limit: 25, offset: 50, has_more: true };
    request.mockResolvedValue(page);
    expect(await listAssistantTurns("session-1", { limit: 25, offset: 50 })).toBe(page);
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/workspace-assistant/sessions/session-1/turns?limit=25&offset=50");
  });

  it("keeps the first-page defaults", async () => {
    await listAssistantTurns("session-1");
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/workspace-assistant/sessions/session-1/turns?limit=50&offset=0");
  });

  it("requests an explicit bounded snapshot from the start of history", async () => {
    const page = { items: [], limit: 200, offset: 0, has_more: false };
    request.mockResolvedValue(page);
    expect(await listAssistantTurns("session-1", { snapshot: true })).toBe(page);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/workspace-assistant/sessions/session-1/turns?limit=50&offset=0&snapshot=true",
    );
  });

  it("requests the newest page for a reopened conversation", async () => {
    await listAssistantTurns("session-1", { latest: true });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/workspace-assistant/sessions/session-1/turns?limit=50&offset=0&latest=true",
    );
  });

  it.each([{ latest: true, offset: 50 }, { latest: true, snapshot: true }])(
    "rejects a latest page combined with an offset or snapshot: %j", (options) => {
      expect(() => listAssistantTurns("session-1", options)).toThrow("Invalid assistant history page.");
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each([{ limit: 51 }, { limit: 0 }, { limit: 1.5 }, { offset: -1 }, { offset: 10001 }, { offset: NaN }])(
    "rejects invalid page arguments before requesting: %j", (options) => {
      expect(() => listAssistantTurns("session-1", options)).toThrow("Invalid assistant history page.");
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("uses the authenticated citation-open POST and returns the original destination unchanged", async () => {
    const result = { citation_id: "citation-1", source_url: "/app/matters/matter-1?version=exact%2Fretained#source" };
    request.mockResolvedValue(result);
    expect(await openAssistantCitation("session-1", "citation-1")).toBe(result);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/workspace-assistant/sessions/session-1/citations/citation-1/open", { method: "POST" },
    );
  });

  it.each([
    "/app",
    "/app/clients",
    "/app/matters",
    "/app/matters/12345678-1234-1234-1234-123456789abc",
    "/app/matters/matter-1?version=exact%2Fretained#source",
    "/app/matters/12345678-1234-1234-1234-123456789abc/hearings",
    "/app/matters/12345678-1234-1234-1234-123456789abc/tasks",
    "/app/matters/12345678-1234-1234-1234-123456789abc/documents",
    "/app/matters/12345678-1234-1234-1234-123456789abc/documents?attachment=att-99&page=4",
    "/app/matters/12345678-1234-1234-1234-123456789abc/statutes",
    "/app/statutes/statute-negotiable-instruments-act-1881",
    "/app/research/authorities/12345678-1234-1234-1234-123456789abc",
    // BUG-003 (2 Dec 2026): every Matter tab a module source cites.
    ...["timeline", "notices", "drafts", "recommendations", "strategy", "predictive-intelligence",
      "litigation-intelligence", "knowledge-graph", "communications", "billing", "audit"]
      .map((tab) => `/app/matters/12345678-1234-1234-1234-123456789abc/${tab}`),
    "/app/research?tab=answer&matter=12345678-1234-1234-1234-123456789abc",
    "/app/ip?docket=docket-1&view=overview",
    "/app/ip?docket=docket-1&view=proceedings",
    "/app/ip/documents",
  ])("preserves the current backend workspace destination unchanged: %s", async (source_url) => {
    expect(safeAssistantCitationHref(source_url)).toBe(source_url);
    const result = { citation_id: "citation-1", source_url };
    request.mockResolvedValue(result);
    expect(await openAssistantCitation("session-1", "citation-1")).toBe(result);
  });

  it.each([
    null, undefined, {}, "", " /app", "/app ",
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,unsafe",
    "blob:https://caseops.ai/unsafe", "file:///app/matters/matter-1",
    "https://attacker.example/app", "https://caseops.ai/app/matters/matter-1",
    "//attacker.example/app", "///attacker.example/app", "/\\attacker.example/app",
    "/app\n/matters/matter-1", "/app\u0000/matters/matter-1",
    "/app/%2f%2fattacker.example", "/app/%5c%5cattacker.example",
    "/app/../admin", "/app/%2e%2e/admin", "/app/matters/../clients",
    "/native/sign-in", "/app/unknown-route", "/application", "/app/" + "x".repeat(2048),
    "/app/matters/matter-1/outside-counsel", "/app/matters/matter-1/billing/extra",
    "/app/matters/matter-1/tasks/extra", "/app/research/extra",
    "/app/matters/matter-1/../../admin", "/app/clients/matter-1/tasks",
  ])("refuses malformed or out-of-contract destinations without fallback: %j", async (source_url) => {
    expect(() => safeAssistantCitationHref(source_url)).toThrow(
      "The citation destination is unavailable. Reopen the conversation and try again.",
    );
    request.mockResolvedValue({ citation_id: "citation-1", source_url });
    await expect(openAssistantCitation("session-1", "citation-1")).rejects.toThrow(
      "The citation destination is unavailable. Reopen the conversation and try again.",
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("propagates the exact source-revocation error without fallback or retry", async () => {
    const error = new ApiError(409, "Citation access or source version changed. Ask again before opening it.", null);
    request.mockRejectedValue(error);
    await expect(openAssistantCitation("session-1", "citation-1")).rejects.toBe(error);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/workspace-assistant/sessions/session-1/citations/citation-1/open", { method: "POST" },
    );
  });

  it.each([null, {}, { citation_id: "wrong", source_url: "/app/matters/other" },
    { citation_id: "citation-1", source_url: null }, { citation_id: "citation-1", source_url: " " }])(
    "refuses a malformed successful open response: %j", async (response) => {
      request.mockResolvedValue(response);
      await expect(openAssistantCitation("session-1", "citation-1")).rejects.toThrow(
        "The citation destination is unavailable. Reopen the conversation and try again.",
      );
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it("maps source types to human-readable provenance badges without snake_case", () => {
    expect(citationProvenanceBadge("matter")).toBe("Workspace");
    expect(citationProvenanceBadge("matter_document")).toBe("Workspace");
    expect(citationProvenanceBadge("authority_document")).toBe("Judgment");
    expect(citationProvenanceBadge("statute_section")).toBe("Statute");
    expect(citationProvenanceBadge("ephemeral_attachment")).toBe("Uploaded File");
  });

  it("sends hybrid public-law and ephemeral attachment payloads on askWorkspaceAssistant", async () => {
    const response = { session: {}, user_turn: {}, assistant_turn: {} };
    request.mockResolvedValue(response);
    await askWorkspaceAssistant("session-1", 3, "How does Section 138 apply?", {
      include_public_law: true,
      ephemeral_attachments: [{ filename: "notice.txt", content_text: "Demand notice dated 01-04-2026." }],
    });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/workspace-assistant/sessions/session-1/ask",
      {
        method: "POST",
        body: {
          expected_version: 3,
          question: "How does Section 138 apply?",
          include_public_law: true,
          ephemeral_attachments: [{ filename: "notice.txt", content_text: "Demand notice dated 01-04-2026." }],
        },
        timeoutMs: 75_000,
      },
    );
  });

  it("posts multipart FormData to extractAssistantAttachment", async () => {
    const extracted = {
      filename: "agreement.pdf",
      char_count: 142,
      page_count: 3,
      content_text: "[Page 1]\nClause 1",
    };
    request.mockResolvedValue(extracted);
    const file = new File(["%PDF-1.4"], "agreement.pdf", { type: "application/pdf" });
    expect(await extractAssistantAttachment(file)).toBe(extracted);
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0] as [string, { method: string; body: FormData; timeoutMs: number }];
    expect(url).toBe("/api/workspace-assistant/extract-attachment");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.body.get("file")).toBe(file);
  });

  it("parses SSE status, delta, turn, and result frames in streamWorkspaceAssistant", async () => {
    const encoder = new TextEncoder();
    const assistantTurn = {
      id: "turn-2",
      sequence: 2,
      role: "assistant" as const,
      status: "completed" as const,
      render_status: "visible" as const,
      content: "[Workspace Record] Dishonoured cheque.",
      citations: [],
      model: null,
      suggested_searches: [],
      proposed_actions: [],
      created_at: "2026-12-17T00:00:00Z",
    };
    const askResult = {
      session: {
        id: "session-1",
        title: "Hybrid session",
        status: "active" as const,
        version: 2,
        policy_version: 1,
        scope_state: "current" as const,
        scopes: [],
        retention_expires_at: "2027-01-17T00:00:00Z",
        archived_at: null,
        created_at: "2026-12-17T00:00:00Z",
        updated_at: "2026-12-17T00:00:00Z",
      },
      user_turn: { ...assistantTurn, id: "turn-1", sequence: 1, role: "user" as const, content: "Explain Section 138" },
      assistant_turn: assistantTurn,
    };
    const frames = [
      `event: status\ndata: ${JSON.stringify({ phase: "workspace_retrieval", message: "Verifying workspace permissions & retrieving records" })}\n\n`,
      `event: status\ndata: ${JSON.stringify({ phase: "public_law_retrieval", message: "Searching verified judgments & statutes" })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: "[Workspace Record] " })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: "Dishonoured cheque." })}\n\n`,
      `event: turn\ndata: ${JSON.stringify(assistantTurn)}\n\n`,
      `event: result\ndata: ${JSON.stringify(askResult)}\n\n`,
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) {
          controller.enqueue(encoder.encode(frame));
        }
        controller.close();
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const statuses: string[] = [];
    const deltas: string[] = [];
    const turns: unknown[] = [];
    try {
      const result = await streamWorkspaceAssistant("session-1", 1, "Explain Section 138", {
        include_public_law: true,
        onStatus: (s) => statuses.push(s.message),
        onDelta: (d) => deltas.push(d),
        onTurn: (t) => turns.push(t),
      });
      expect(result).toEqual(askResult);
      expect(statuses).toEqual([
        "Verifying workspace permissions & retrieving records",
        "Searching verified judgments & statutes",
      ]);
      expect(deltas.join("")).toBe("[Workspace Record] Dishonoured cheque.");
      expect(turns).toEqual([assistantTurn]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("covers scope search, session CRUD, action preview/confirm, export/transcript path, and delete", async () => {
    const {
      archiveAssistantSession,
      assistantTranscriptPath,
      confirmAssistantAction,
      createAssistantSession,
      deleteAssistantSession,
      deleteAssistantSessionAttachment,
      exportAssistantSession,
      getAssistantSession,
      listAssistantSessionAttachments,
      listAssistantSessions,
      previewAssistantAction,
      replaceAssistantScopes,
      searchAssistantScopes,
      uploadAssistantSessionAttachment,
    } = await import("@/lib/api/workspace-assistant");

    request.mockResolvedValue({ ok: true });
    await searchAssistantScopes("  contract  ", 10);
    expect(request).toHaveBeenLastCalledWith("/api/workspace-assistant/scope-options?q=contract&limit=10", { timeoutMs: 15_000 });

    await listAssistantSessions({ status: "archived", cursor: "cur-1", offset: 5, limit: 10, include_total: true, q: "  tax  " });
    expect(request).toHaveBeenLastCalledWith(
      "/api/workspace-assistant/sessions?limit=10&cursor=cur-1&offset=5&status=archived&include_total=true&q=tax",
    );
    await listAssistantSessions();
    expect(request).toHaveBeenLastCalledWith("/api/workspace-assistant/sessions?limit=25&offset=0");

    await createAssistantSession("Session A", [{ scope_type: "matter", scope_id: "m-1" }]);
    await getAssistantSession("s-1");
    await replaceAssistantScopes("s-1", 2, [{ scope_type: "matter", scope_id: "m-2" }]);
    await archiveAssistantSession("s-1", 3);
    await previewAssistantAction("s-1", 3, "t-1", "p-1", { kind: "create_task", title: "Follow up" } as never);
    await confirmAssistantAction("s-1", "prev-1", 3, "tok-1");
    await exportAssistantSession("s-1");
    await deleteAssistantSession("s-1");
    await listAssistantSessionAttachments("s/1");
    const attachmentFile = new File(["pdf bytes"], "agreement.pdf", { type: "application/pdf" });
    await uploadAssistantSessionAttachment("s/1", attachmentFile);
    await deleteAssistantSessionAttachment("s/1", "att/1");
    expect(assistantTranscriptPath("s/1", "pdf")).toBe("/api/workspace-assistant/sessions/s%2F1/export?format=pdf");
    expect(request).toHaveBeenCalledTimes(14);
  });

  it("covers streamWorkspaceAssistant HTTP errors, SSE error frames, turn-only reconstruction, null/empty fallback, AbortError, and NetworkError", async () => {
    const { NetworkError } = await import("@/lib/api/config");
    const encoder = new TextEncoder();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    try {
      // 1. Non-OK JSON response with detail + problem_type URL
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Quota reached", type: "https://caseops.ai/problems/quota-exceeded" }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await expect(streamWorkspaceAssistant("s-1", 1, "Q")).rejects.toMatchObject({
        status: 429,
        message: "Quota reached",
        problemType: "quota_exceeded",
      });

      // 2. Non-OK non-JSON body
      fetchSpy.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
      await expect(streamWorkspaceAssistant("s-1", 1, "Q")).rejects.toBeInstanceOf(ApiError);

      // 3. Null response.body falls back to askWorkspaceAssistant
      const fallbackResp = { session: { id: "s-1" }, user_turn: {}, assistant_turn: {} };
      request.mockResolvedValueOnce(fallbackResp);
      fetchSpy.mockResolvedValueOnce({ ok: true, status: 200, body: null } as unknown as Response);
      expect(await streamWorkspaceAssistant("s-1", 1, "Q")).toBe(fallbackResp);

      // 4. SSE error event frame (without trailing blank line, exercising final buffer flush)
      const errStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(`event: error\ndata: ${JSON.stringify({ status: 409, detail: "Version mismatch", problem_type: "version_conflict" })}`),
          );
          controller.close();
        },
      });
      fetchSpy.mockResolvedValueOnce(new Response(errStream, { status: 200 }));
      await expect(streamWorkspaceAssistant("s-1", 1, "Q")).rejects.toMatchObject({
        status: 409,
        message: "Version mismatch",
        problemType: "version_conflict",
      });

      // 5. Turn-only stream without result frame -> reconstructs session + user turn
      const turnPayload = {
        id: "t-2",
        sequence: 2,
        role: "assistant",
        status: "completed",
        render_status: "visible",
        content: "Answer",
        citations: [],
        model: null,
        suggested_searches: [],
        proposed_actions: [],
        created_at: "2026-12-19T00:00:00Z",
      };
      const turnStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: turn\ndata: ${JSON.stringify(turnPayload)}\n\n`));
          controller.close();
        },
      });
      fetchSpy.mockResolvedValueOnce(new Response(turnStream, { status: 200 }));
      request.mockResolvedValueOnce({ id: "s-1", version: 2 });
      request.mockResolvedValueOnce({ items: [], limit: 50, offset: 0, has_more: false });
      const reconstructed = await streamWorkspaceAssistant("s-1", 1, "Fallback question");
      expect(reconstructed.assistant_turn.id).toBe("t-2");
      expect(reconstructed.user_turn.content).toBe("Fallback question");

      // 6. Empty stream -> falls back to askWorkspaceAssistant
      const emptyStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      });
      fetchSpy.mockResolvedValueOnce(new Response(emptyStream, { status: 200 }));
      request.mockResolvedValueOnce(fallbackResp);
      expect(await streamWorkspaceAssistant("s-1", 1, "Q")).toBe(fallbackResp);

      // 7. AbortError is rethrown directly
      const abortErr = new DOMException("Aborted", "AbortError");
      fetchSpy.mockRejectedValueOnce(abortErr);
      await expect(streamWorkspaceAssistant("s-1", 1, "Q")).rejects.toBe(abortErr);

      // 8. Unexpected non-Api/non-Abort error becomes NetworkError
      fetchSpy.mockRejectedValueOnce(new TypeError("Socket hang up"));
      await expect(streamWorkspaceAssistant("s-1", 1, "Q")).rejects.toBeInstanceOf(NetworkError);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

