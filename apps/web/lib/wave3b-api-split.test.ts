import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as endpointsBarrel from "@/lib/api/endpoints";
import * as endpointsAdmin from "@/lib/api/endpoints-admin";
import * as endpointsAuth from "@/lib/api/endpoints-auth";
import * as endpointsBilling from "@/lib/api/endpoints-billing";
import * as endpointsCalendar from "@/lib/api/endpoints-calendar";
import * as endpointsClients from "@/lib/api/endpoints-clients";
import * as endpointsComms from "@/lib/api/endpoints-comms";
import * as endpointsContracts from "@/lib/api/endpoints-contracts";
import * as endpointsDrafting from "@/lib/api/endpoints-drafting";
import * as endpointsIntelligence from "@/lib/api/endpoints-intelligence";
import * as endpointsIpPortfolio from "@/lib/api/endpoints-ip-portfolio";
import * as endpointsIpProsecution from "@/lib/api/endpoints-ip-prosecution";
import * as endpointsMatters from "@/lib/api/endpoints-matters";
import * as endpointsPlatform from "@/lib/api/endpoints-platform";
import * as endpointsResearch from "@/lib/api/endpoints-research";
import * as endpointsShared from "@/lib/api/endpoints-shared";
import * as endpointsTeam from "@/lib/api/endpoints-team";
import * as schemasBarrel from "@/lib/api/schemas";
import * as schemasAdmin from "@/lib/api/schemas-admin";
import * as schemasBilling from "@/lib/api/schemas-billing";
import * as schemasCalendar from "@/lib/api/schemas-calendar";
import * as schemasComms from "@/lib/api/schemas-comms";
import * as schemasContracts from "@/lib/api/schemas-contracts";
import * as schemasCore from "@/lib/api/schemas-core";
import * as schemasDrafting from "@/lib/api/schemas-drafting";
import * as schemasIntelligence from "@/lib/api/schemas-intelligence";
import * as schemasIp from "@/lib/api/schemas-ip";
import * as schemasMatters from "@/lib/api/schemas-matters";

const webRoot = path.resolve(__dirname, "..");
const apiDir = path.join(webRoot, "lib/api");

function collectRelativeModuleEdges(filePath: string): string[] {
  const sourceText = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edges: string[] = [];
  for (const stmt of sf.statements) {
    if (
      (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const spec = stmt.moduleSpecifier.text;
      if (spec.startsWith("./")) {
        edges.push(spec.slice(2));
      }
    }
  }
  return edges;
}

function makeAbortAwareFetchMock() {
  const observedSignals: Array<AbortSignal | undefined> = [];
  const fetchMock = vi.fn(
    (_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal ?? undefined;
        observedSignals.push(sig);
        sig?.addEventListener("abort", () => {
          reject(sig.reason ?? new DOMException("Aborted", "AbortError"));
        });
      }),
  );
  return { fetchMock, observedSignals };
}

describe("Wave 3B API and schema monolith split", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps all split schema and endpoint modules flat inside lib/api with zero subdirectories", () => {
    const entries = readdirSync(apiDir, { withFileTypes: true });
    expect(entries.filter((entry) => entry.isDirectory())).toEqual([]);

    const files = entries.map((entry) => entry.name);
    expect(files).toContain("schemas.ts");
    expect(files).toContain("endpoints.ts");
    expect(files.filter((name) => /^schemas-[a-z-]+\.ts$/.test(name)).length).toBeGreaterThanOrEqual(8);
    expect(files.filter((name) => /^endpoints-[a-z-]+\.ts$/.test(name)).length).toBeGreaterThanOrEqual(10);
  });

  it("preserves exact barrel export completeness and reference identity across schemas and endpoints", () => {
    // Schemas barrel re-exports every runtime schema from every domain module with === identity.
    const schemaModules: Array<Record<string, unknown>> = [
      schemasCore,
      schemasMatters,
      schemasIntelligence,
      schemasDrafting,
      schemasIp,
      schemasContracts,
      schemasCalendar,
      schemasComms,
      schemasAdmin,
      schemasBilling,
    ];
    for (const mod of schemaModules) {
      for (const [name, value] of Object.entries(mod)) {
        expect((schemasBarrel as Record<string, unknown>)[name], `schemas.${name}`).toBe(value);
      }
    }
    // providerOperationResponseClasses remains declared inline in lib/api/schemas.ts.
    expect(schemasBarrel.providerOperationResponseClasses).toContain("timeout");
    expect(schemasBarrel.providerOperationRecord).toBeDefined();

    // Endpoints barrel re-exports every runtime export from every domain module with === identity.
    const endpointModules: Array<Record<string, unknown>> = [
      endpointsAuth,
      endpointsMatters,
      endpointsIntelligence,
      endpointsClients,
      endpointsDrafting,
      endpointsContracts,
      endpointsBilling,
      endpointsCalendar,
      endpointsComms,
      endpointsResearch,
      endpointsTeam,
      endpointsAdmin,
      endpointsPlatform,
      endpointsIpPortfolio,
      endpointsIpProsecution,
    ];
    for (const mod of endpointModules) {
      for (const [name, value] of Object.entries(mod)) {
        expect((endpointsBarrel as Record<string, unknown>)[name], `endpoints.${name}`).toBe(value);
      }
    }
    expect(endpointsBarrel.downloadApiFile).toBe(endpointsShared.downloadApiFile);
    expect(typeof endpointsBarrel.fetchEveryIpDocket).toBe("function");
  });

  it("has zero circular imports across all schemas*.ts and endpoints*.ts modules", () => {
    const splitFiles = readdirSync(apiDir)
      .filter((name) => /^(schemas|endpoints)(-[a-z-]+)?\.ts$/.test(name) && !name.endsWith(".test.ts"))
      .map((name) => name.replace(/\.ts$/, ""));

    const graph = new Map<string, string[]>();
    const splitSet = new Set(splitFiles);
    for (const mod of splitFiles) {
      const edges = collectRelativeModuleEdges(path.join(apiDir, `${mod}.ts`)).filter((target) =>
        splitSet.has(target),
      );
      graph.set(mod, edges);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[] = [];

    function dfs(node: string, trail: string[]) {
      if (visiting.has(node)) {
        cycles.push([...trail, node].join(" -> "));
        return;
      }
      if (visited.has(node)) return;
      visiting.add(node);
      for (const next of graph.get(node) ?? []) {
        dfs(next, [...trail, node]);
      }
      visiting.delete(node);
      visited.add(node);
    }

    for (const mod of splitFiles) {
      dfs(mod, []);
    }
    expect(cycles).toEqual([]);
  });

  it("routes WorkspaceSearch directly through lean domain modules instead of the endpoints barrel", () => {
    const source = readFileSync(path.join(webRoot, "components/app/WorkspaceSearch.tsx"), "utf8");
    expect(source).toContain('@/lib/api/endpoints-clients"');
    expect(source).toContain('@/lib/api/endpoints-matters"');
    expect(source).not.toMatch(/from\s+["']@\/lib\/api\/endpoints["']/);
  });

  it("forwards AbortSignal across representative GET endpoints in split domain modules", async () => {
    const { fetchMock, observedSignals } = makeAbortAwareFetchMock();
    vi.stubGlobal("fetch", fetchMock);

    const calls: Array<{ label: string; invoke: (signal: AbortSignal) => Promise<unknown> }> = [
      { label: "fetchAuthContext", invoke: (signal) => endpointsAuth.fetchAuthContext(undefined, { signal }) },
      { label: "fetchForumCatalog", invoke: (signal) => endpointsMatters.fetchForumCatalog({ signal }) },
      { label: "listMatterTasks", invoke: (signal) => endpointsMatters.listMatterTasks("m-1", { includeCompleted: true, signal }) },
      { label: "listMatterDeadlines", invoke: (signal) => endpointsMatters.listMatterDeadlines("m-1", { includeDone: false, signal }) },
      { label: "fetchClient", invoke: (signal) => endpointsClients.fetchClient("c-1", { signal }) },
      { label: "listDrafts", invoke: (signal) => endpointsDrafting.listDrafts("m-1", { signal }) },
      { label: "listTenantContractPlaybooks", invoke: (signal) => endpointsContracts.listTenantContractPlaybooks({ signal }) },
      { label: "fetchBillingPlans", invoke: (signal) => endpointsBilling.fetchBillingPlans({ signal }) },
      { label: "fetchCalendarEvents", invoke: (signal) => endpointsCalendar.fetchCalendarEvents({ from: "2026-12-01", to: "2026-12-31" }, { signal }) },
      { label: "fetchNotificationPreferences", invoke: (signal) => endpointsComms.fetchNotificationPreferences({ signal }) },
      { label: "previewNotificationRecovery", invoke: (signal) => endpointsComms.previewNotificationRecovery("intent-1", { signal }) },
      { label: "listCourts", invoke: (signal) => endpointsResearch.listCourts({ forumLevel: "high_court" }, { signal }) },
      { label: "listCompanyUsers", invoke: (signal) => endpointsTeam.listCompanyUsers({ signal }) },
      { label: "getTenantAIPolicy", invoke: (signal) => endpointsAdmin.getTenantAIPolicy({ signal }) },
      { label: "fetchPlatformOverview", invoke: (signal) => endpointsPlatform.fetchPlatformOverview({ signal }) },
      { label: "fetchIpDocuments", invoke: (signal) => endpointsIpPortfolio.fetchIpDocuments({ includeHistory: true, signal }) },
      { label: "getIpPortfolioImport", invoke: (signal) => endpointsIpPortfolio.getIpPortfolioImport("job-1", { signal }) },
      { label: "fetchIpProsecutionWorkspace", invoke: (signal) => endpointsIpProsecution.fetchIpProsecutionWorkspace("d-1", { signal }) },
      { label: "fetchPredictiveIntelligence", invoke: (signal) => endpointsIntelligence.fetchPredictiveIntelligence("m-1", { signal }) },
    ];

    for (const { label, invoke } of calls) {
      const controller = new AbortController();
      const pending = invoke(controller.signal);
      const signalSeen = observedSignals[observedSignals.length - 1];
      expect(signalSeen, `${label} should forward AbortSignal to fetch`).toBeDefined();
      expect(signalSeen?.aborted, `${label} should start un-aborted`).toBe(false);
      controller.abort(new DOMException(`Cancelled ${label}`, "AbortError"));
      expect(signalSeen?.aborted, `${label} should propagate abort`).toBe(true);
      await expect(pending, `${label} should reject on abort`).rejects.toThrow();
    }
  });

  it("keeps no-signal GET calls and MutationFunctionContext calls backwards-compatible", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ users: [], playbooks: [], items: [], total: 0 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const users = await endpointsTeam.listCompanyUsers();
    expect(users).toEqual({ users: [], playbooks: [], items: [], total: 0 });

    const playbooks = await endpointsContracts.listTenantContractPlaybooks();
    expect(playbooks).toEqual([]);

    const direct = await endpointsShared.apiGetRequest<{ total: number }>("/api/example");
    expect(direct.total).toBe(0);

    // Simulates TanStack Query v5 passing MutationFunctionContext as the 2nd argument.
    await endpointsIpPortfolio.getIpPortfolioImport("job-1", { client: {} });
    await endpointsComms.previewNotificationRecovery("intent-1", { client: {} });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
