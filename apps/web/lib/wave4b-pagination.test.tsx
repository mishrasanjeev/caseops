import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiDownloadRequestMock, apiRequestMock } = vi.hoisted(() => ({
  apiDownloadRequestMock: vi.fn(),
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiDownloadRequest: apiDownloadRequestMock,
  apiRequest: apiRequestMock,
}));

import { listClients } from "@/lib/api/endpoints-clients";
import {
  fetchIpDocketAudit,
  fetchIpDocuments,
  fetchIpDocumentsForDocket,
  fetchIpPortfolio,
  fetchIpWatchWorkspace,
} from "@/lib/api/endpoints-ip-portfolio";
import {
  fetchMatterHearingFollowUp,
  fetchMatterHearingPortfolio,
  listMatterAuditEvents,
} from "@/lib/api/endpoints-matters";
import {
  fetchIpJournalMatches,
  searchIpJournals,
} from "@/lib/api/ip-journal-search";
import { fetchNoticeSummary, listNotices } from "@/lib/api/notices";
import {
  matterAuditList,
  matterHearingFollowUp,
  matterHearingPortfolio,
} from "@/lib/api/schemas-matters";
import {
  listAssistantSessions,
  listAssistantTurns,
} from "@/lib/api/workspace-assistant";
import { mergeWatchPages, nextWatchOffset } from "@/lib/ip/watch-pages";
import type { IpWatchWorkspace } from "@/lib/api/endpoints-ip-types";

describe("Wave 4B keyset pagination and opt-in totals API client contracts", () => {
  beforeEach(() => {
    apiDownloadRequestMock.mockReset();
    apiRequestMock.mockReset();
  });

  it("serializes cursor and include_total on fetchMatterHearingPortfolio while preserving legacy URLs", async () => {
    apiRequestMock.mockResolvedValue({
      company_id: "c-1",
      matters: [],
      total_count: null,
      limit: 50,
      truncated: true,
      next_cursor: "hp-cursor-2",
      date: null,
      today: "2026-12-10",
    });

    const page = await fetchMatterHearingPortfolio({
      upcoming: true,
      limit: 50,
      cursor: "hp-cursor-1",
      include_total: false,
    });

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/matters/hearing-portfolio?upcoming=true&limit=50&cursor=hp-cursor-1&include_total=false",
    );
    expect(page.total_count).toBeNull();
    expect(page.next_cursor).toBe("hp-cursor-2");

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      company_id: "c-1",
      matters: [],
      total_count: 12,
      limit: 50,
      truncated: false,
    });
    const legacy = await fetchMatterHearingPortfolio({ upcoming: true, limit: 50 });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/matters/hearing-portfolio?upcoming=true&limit=50",
    );
    expect(legacy.total_count).toBe(12);
    expect(legacy.next_cursor).toBeUndefined();
  });

  it("serializes queue, cursor, and include_total on fetchMatterHearingFollowUp and parses nullable counts", async () => {
    apiRequestMock.mockResolvedValue({
      company_id: "c-1",
      overdue_matters: [],
      missing_date_matters: [],
      overdue_count: null,
      missing_date_count: null,
      limit: 50,
      offset: 0,
      truncated: true,
      next_cursor: "hf-cursor-2",
    });

    const page = await fetchMatterHearingFollowUp({
      queue: "overdue",
      limit: 50,
      cursor: "hf-cursor-1",
      include_total: false,
    });

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/matters/hearing-follow-up?limit=50&cursor=hf-cursor-1&include_total=false&queue=overdue",
    );
    expect(page.overdue_count).toBeNull();
    expect(page.missing_date_count).toBeNull();
    expect(page.next_cursor).toBe("hf-cursor-2");

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      company_id: "c-1",
      overdue_matters: [],
      missing_date_matters: [],
      overdue_count: 3,
      missing_date_count: 4,
      limit: 50,
      offset: 50,
      truncated: false,
    });
    await fetchMatterHearingFollowUp({ queue: "missing_date", offset: 50, limit: 50 });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/matters/hearing-follow-up?limit=50&offset=50&queue=missing_date",
    );
  });

  it("serializes include_total on listNotices only when defined", async () => {
    apiRequestMock.mockResolvedValue({
      notices: [],
      total: null,
      next_cursor: "notice-cursor-2",
    });

    const page2 = await listNotices({
      matter_id: "m-1",
      limit: 50,
      cursor: "notice-cursor-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/notices/?matter_id=m-1&limit=50&cursor=notice-cursor-1&include_total=false",
    );
    expect(page2.total).toBeNull();

    apiRequestMock.mockClear();
    await listNotices({ limit: 50, include_total: true });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/notices/?limit=50&include_total=true",
    );

    apiRequestMock.mockClear();
    await listNotices({ limit: 50 });
    expect(apiRequestMock).toHaveBeenCalledWith("/api/notices/?limit=50");

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      received_count: 55,
      sent_count: 12,
      pending_reply_count: 4,
      overdue_reply_count: 1,
      due_today_reply_count: 1,
      due_this_week_reply_count: 2,
      statuses: ["Escalated", "Open"],
    });
    const summary = await fetchNoticeSummary({ matter_id: "m-1", source_kind: "standalone" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/notices/summary?matter_id=m-1&source_kind=standalone",
    );
    expect(summary.received_count).toBe(55);
  });

  it("serializes include_total on fetchIpPortfolio and accepts nullable counts", async () => {
    apiRequestMock.mockResolvedValue({
      rows: [],
      counts: null,
      filters: {},
      limit: 50,
      next_cursor: "ip-port-2",
    });

    const page = await fetchIpPortfolio(
      { query: "aster" },
      { limit: 50, cursor: "ip-port-1", include_total: false },
    );
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/portfolio?query=aster&limit=50&cursor=ip-port-1&include_total=false",
    );
    expect(page.counts).toBeNull();

    apiRequestMock.mockClear();
    await fetchIpPortfolio({ query: "aster" }, { limit: 50 });
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ip/portfolio?query=aster&limit=50");
  });

  it("serializes cursor and include_total on listMatterAuditEvents and fetchIpDocketAudit", async () => {
    apiRequestMock.mockResolvedValue({
      matter_id: "m-1",
      events: [],
      total: null,
      limit: 50,
      offset: 0,
      next_cursor: "audit-next",
    });

    const matterAudit = await listMatterAuditEvents("m-1", {
      limit: 50,
      cursor: "audit-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/matters/m-1/audit-events?limit=50&cursor=audit-1&include_total=false",
    );
    expect(matterAudit.total).toBeNull();
    expect(matterAudit.next_cursor).toBe("audit-next");

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      ip_docket_id: "d-1",
      events: [],
      total: null,
      limit: 25,
      offset: 0,
      next_cursor: "docket-audit-2",
    });

    const controller = new AbortController();
    const docketAudit = await fetchIpDocketAudit(
      "d-1/unsafe",
      { limit: 25, cursor: "docket-audit-1", include_total: false },
      { signal: controller.signal },
    );
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/dockets/d-1%2Funsafe/audit?limit=25&cursor=docket-audit-1&include_total=false",
      { signal: controller.signal },
    );
    expect(docketAudit.total).toBeNull();
    expect(docketAudit.next_cursor).toBe("docket-audit-2");

    apiRequestMock.mockClear();
    await fetchIpDocketAudit("d-1");
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ip/dockets/d-1/audit");
  });

  it("supports per-list cursors and include_total on fetchIpWatchWorkspace without breaking legacy offset", async () => {
    apiRequestMock.mockResolvedValue({
      limit: 50,
      offset: 0,
      profiles: [],
      profile_total: null,
      paused_profile_total: null,
      next_profiles_cursor: "p-2",
      hits: [],
      hit_total: null,
      next_hits_cursor: "h-2",
      hit_profiles: [],
      publications: [],
      publication_total: null,
      next_publications_cursor: "pub-2",
      ingestion_runs: [],
      ingestion_run_total: null,
      ingestion_run_limit: 20,
      handoffs: [],
      intake_profile_count: null,
    });

    const cursorPage = await fetchIpWatchWorkspace("d-1", {
      limit: 50,
      profiles_cursor: "p-1",
      hits_cursor: "h-1",
      publications_cursor: "pub-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/watch?limit=50&profiles_cursor=p-1&hits_cursor=h-1&publications_cursor=pub-1&include_total=false&docket_id=d-1",
    );
    expect(cursorPage.next_profiles_cursor).toBe("p-2");
    expect(cursorPage.next_hits_cursor).toBe("h-2");
    expect(cursorPage.next_publications_cursor).toBe("pub-2");

    apiRequestMock.mockClear();
    await fetchIpWatchWorkspace(null, { offset: 100 });
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ip/watch?limit=100&offset=100");

    // mergeWatchPages and nextWatchOffset preserve page 1 totals when page 2 omits totals.
    const page1: IpWatchWorkspace = {
      limit: 100,
      offset: 0,
      profiles: [],
      profile_total: 250,
      paused_profile_total: 2,
      hits: [],
      hit_total: 120,
      hit_profiles: [],
      publications: [],
      publication_total: 80,
      ingestion_runs: [],
      ingestion_run_total: 5,
      ingestion_run_limit: 20,
      handoffs: [],
      intake_profile_count: 10,
    };
    const merged = mergeWatchPages([page1, cursorPage]);
    expect(merged?.profile_total).toBe(250);
    expect(merged?.hit_total).toBe(120);
    expect(merged?.publication_total).toBe(80);
    expect(merged?.intake_profile_count).toBe(10);
    expect(nextWatchOffset([page1, { ...cursorPage, limit: 100 }])).toBe(200);
  });

  it("supports cursor and next_cursor in searchIpJournals and fetchIpJournalMatches while preserving legacy offset", async () => {
    apiRequestMock.mockResolvedValue({
      items: [],
      has_more: true,
      limit: 25,
      offset: 0,
      next_cursor: "js-cursor-2",
      coverage: {
        files_read: 4,
        earliest_journal_date: "2026-01-01",
        latest_journal_date: "2026-12-01",
        files_pending: 0,
      },
    });

    const searchPage = await searchIpJournals({
      q: "aster",
      source: "patent_design",
      cursor: "js-cursor-1",
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/journal-search?q=aster&source=patent_design&limit=25&cursor=js-cursor-1",
      { signal: undefined },
    );
    expect(searchPage.next_cursor).toBe("js-cursor-2");

    apiRequestMock.mockClear();
    await searchIpJournals({ q: "aster", source: "trademark" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/journal-search?q=aster&source=trademark&limit=25&offset=0",
      { signal: undefined },
    );

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      items: [],
      has_more: true,
      limit: 25,
      offset: 0,
      next_cursor: "jm-cursor-2",
      tracked_numbers: 10,
      records_truncated: false,
    });

    const matchCursorPage = await fetchIpJournalMatches("patent", { cursor: "jm-cursor-1" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/journal-matches?scope=patent&limit=25&cursor=jm-cursor-1",
      { signal: undefined },
    );
    expect(matchCursorPage.next_cursor).toBe("jm-cursor-2");

    apiRequestMock.mockClear();
    await fetchIpJournalMatches("design", 25);
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/journal-matches?scope=design&limit=25&offset=25",
      { signal: undefined },
    );
  });

  it("supports cursor and include_total in workspace assistant sessions and turns", async () => {
    apiRequestMock.mockResolvedValue({
      items: [],
      limit: 25,
      offset: 0,
      has_more: true,
      total: null,
      next_cursor: "sess-cursor-2",
    });

    const sessions = await listAssistantSessions({
      status: "active",
      cursor: "sess-cursor-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/workspace-assistant/sessions?limit=25&cursor=sess-cursor-1&status=active&include_total=false",
    );
    expect(sessions.total).toBeNull();
    expect(sessions.next_cursor).toBe("sess-cursor-2");

    apiRequestMock.mockClear();
    await listAssistantSessions({ status: "archived" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/workspace-assistant/sessions?limit=25&offset=0&status=archived",
    );

    apiRequestMock.mockClear();
    apiRequestMock.mockResolvedValue({
      items: [],
      limit: 50,
      offset: 0,
      has_more: true,
      next_cursor: "turn-cursor-2",
    });
    const turns = await listAssistantTurns("s-1", { cursor: "turn-cursor-1" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/workspace-assistant/sessions/s-1/turns?limit=50&cursor=turn-cursor-1",
    );
    expect(turns.next_cursor).toBe("turn-cursor-2");

    apiRequestMock.mockClear();
    expect(() => listAssistantTurns("s-1", { cursor: "c1", offset: 10 })).toThrow(
      "Invalid assistant history page.",
    );
    expect(() => listAssistantTurns("s-1", { cursor: "c1", latest: true })).toThrow(
      "Invalid assistant history page.",
    );
    expect(() => listAssistantTurns("s-1", { cursor: "c1", snapshot: true })).toThrow(
      "Invalid assistant history page.",
    );
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("serializes cursor on listClients and omits it when absent", async () => {
    apiRequestMock.mockResolvedValue({ clients: [], next_cursor: "cli-cursor-2" });

    await listClients({ q: "Acme", limit: 20, cursor: "cli-cursor-1" });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/clients/?q=Acme&limit=20&cursor=cli-cursor-1",
    );

    apiRequestMock.mockClear();
    await listClients({ cursor: null });
    expect(apiRequestMock).toHaveBeenCalledWith("/api/clients/");
  });

  it("serializes cursor, limit, and include_total on fetchIpDocuments and fetchIpDocumentsForDocket", async () => {
    apiRequestMock.mockResolvedValue({
      items: [],
      total: null,
      next_cursor: "doc-cursor-2",
    });

    const docs = await fetchIpDocuments({
      includeHistory: true,
      limit: 50,
      cursor: "doc-cursor-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/documents?include_history=true&limit=50&cursor=doc-cursor-1&include_total=false",
    );
    expect(docs.total).toBeNull();
    expect(docs.next_cursor).toBe("doc-cursor-2");

    apiRequestMock.mockClear();
    await fetchIpDocuments();
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ip/documents");

    apiRequestMock.mockClear();
    await fetchIpDocumentsForDocket("docket-1", {
      limit: 25,
      cursor: "doc-cursor-1",
      include_total: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/documents?docket_id=docket-1&limit=25&cursor=doc-cursor-1&include_total=false",
    );

    apiRequestMock.mockClear();
    await fetchIpDocumentsForDocket("docket-1", { includeHistory: true });
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/ip/documents?docket_id=docket-1&include_history=true",
    );
  });

  it("accepts nullable totals and optional next_cursor in updated matter Zod schemas", () => {
    expect(
      matterHearingPortfolio.parse({
        company_id: "c-1",
        matters: [],
        total_count: null,
        limit: 50,
        truncated: false,
        next_cursor: null,
      }),
    ).toMatchObject({ total_count: null, next_cursor: null });

    expect(
      matterHearingFollowUp.parse({
        company_id: "c-1",
        overdue_matters: [],
        missing_date_matters: [],
        overdue_count: null,
        missing_date_count: null,
        limit: 50,
        truncated: true,
        next_cursor: "tok",
      }),
    ).toMatchObject({ overdue_count: null, missing_date_count: null, next_cursor: "tok" });

    expect(
      matterAuditList.parse({
        matter_id: "m-1",
        events: [],
        total: null,
        limit: 50,
        offset: 0,
        next_cursor: "audit-tok",
      }),
    ).toMatchObject({ total: null, next_cursor: "audit-tok" });
  });
});
