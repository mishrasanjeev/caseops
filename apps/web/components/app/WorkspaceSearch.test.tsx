import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  capabilities,
  listClientsMock,
  listContractsMock,
  listMattersMock,
  listNoticesMock,
  pathname,
  pushMock,
  replaceMock,
  searchAssistantScopesMock,
  searchAuthoritiesMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  pathname: { current: "/app" },
  replaceMock: vi.fn(),
  capabilities: { current: [] as string[] },
  listClientsMock: vi.fn(),
  listContractsMock: vi.fn(),
  listMattersMock: vi.fn(),
  listNoticesMock: vi.fn(),
  searchAssistantScopesMock: vi.fn(),
  searchAuthoritiesMock: vi.fn(),
  pushMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
}));

vi.mock("@/lib/api/endpoints-clients", () => ({
  listClients: listClientsMock,
}));

vi.mock("@/lib/api/endpoints-contracts", () => ({
  listContracts: listContractsMock,
}));

vi.mock("@/lib/api/endpoints-matters", () => ({
  listMatters: listMattersMock,
}));

vi.mock("@/lib/api/endpoints-research", () => ({
  searchAuthorities: searchAuthoritiesMock,
}));

vi.mock("@/lib/api/notices", () => ({
  listNotices: listNoticesMock,
}));

vi.mock("@/lib/api/workspace-assistant", () => ({
  searchAssistantScopes: searchAssistantScopesMock,
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    context: {
      company: { id: "co-1" },
      user: { id: "u-1" },
      membership: { role: "member" },
      capabilities: capabilities.current,
    },
  }),
}));

vi.mock("sonner", () => ({ toast: { error: toastErrorMock } }));

import { PRODUCT_GUIDE_CATALOG } from "@/lib/product-guide";

import { matchingPages, SEARCH_RECENTS_KEY_PREFIX, WorkspaceSearch } from "./WorkspaceSearch";

function renderSearch() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WorkspaceSearch />
    </QueryClientProvider>,
  );
}

const box = () => screen.getByRole("combobox", { name: "Search the workspace" });
/** The panel once it shows the answer for the words in the box. */
async function settled(query: string) {
  const panel = await screen.findByTestId("workspace-search-results");
  await waitFor(() => {
    expect(panel).toHaveAttribute("data-query", query);
    expect(panel).toHaveAttribute("aria-busy", "false");
  });
  return panel;
}
const optionNames = () =>
  screen.getAllByRole("option").map((option) => option.textContent?.replace(/\s+/g, " ").trim());

const MATTERS = {
  matters: [
    { id: "m-1", title: "Rao v. Union of India", matter_code: "MTR-2026-014", client_name: "Rao Exports" },
    { id: "m-2", title: "Rao Exports arbitration", matter_code: "MTR-2026-031", client_name: null },
  ],
  next_cursor: null,
};
const CLIENTS = {
  clients: [
    { id: "c-1", name: "Rao Exports", primary_contact_name: "Meera Rao" },
    { id: "c-2", name: "Blue Harbour Shipping", primary_contact_name: "Anil Kumar" },
  ],
  next_cursor: null,
};
const EMPTY_CONTRACTS = { company_id: "co-1", contracts: [], next_cursor: null };
const EMPTY_AUTHORITIES = {
  results: [],
  total_after_filter: 0,
  offset: 0,
};
const EMPTY_SCOPES = { query: "", items: [], truncated: false };

describe("WorkspaceSearch", () => {
  beforeEach(() => {
    window.localStorage.clear();
    capabilities.current = ["clients:view", "workspace:admin", "authorities:search", "ai:generate"];
    listClientsMock.mockReset().mockResolvedValue(CLIENTS);
    listContractsMock.mockReset().mockResolvedValue(EMPTY_CONTRACTS);
    listMattersMock.mockReset().mockResolvedValue(MATTERS);
    listNoticesMock.mockReset().mockResolvedValue({ notices: [], total: 0, next_cursor: null });
    searchAuthoritiesMock.mockReset().mockResolvedValue(EMPTY_AUTHORITIES);
    searchAssistantScopesMock.mockReset().mockResolvedValue(EMPTY_SCOPES);
    pushMock.mockReset();
    replaceMock.mockReset();
    pathname.current = "/app";
    toastErrorMock.mockReset();
  });

  it("opens Research when Enter is pressed with no workspace matches (BUG-106)", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "  section 138 dishonour {Enter}");

    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/research?q=section%20138%20dishonour");
  });

  it("navigates directly to the top matching record on Enter instead of always Research (BUG-106)", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");
    await settled("rao");
    await user.keyboard("{Enter}");

    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/matters/m-1");
  });

  it("searches Contracts, Documents, and Authorities and navigates directly on Enter or click (BUG-106)", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    listContractsMock.mockResolvedValue({
      company_id: "co-1",
      contracts: [
        {
          id: "ctr-1",
          title: "Master Services Agreement",
          contract_code: "CTR-2026-09",
          counterparty_name: "Apex Systems",
        },
      ],
      next_cursor: null,
    });
    searchAssistantScopesMock.mockResolvedValue({
      query: "master",
      items: [
        {
          scope_type: "matter_document",
          scope_id: "doc-1",
          label: "Master_Affidavit.pdf",
          secondary_text: "Matter document · ready",
          href: "/app/matters/m-77",
          resource_version: "1",
        },
      ],
      truncated: false,
    });
    searchAuthoritiesMock.mockResolvedValue({
      results: [
        {
          authority_document_id: "auth-99",
          title: "Master Construction Co. v. State of Orissa",
          court_name: "Supreme Court of India",
          neutral_citation: "1966 INSC 21",
          case_reference: null,
        },
      ],
      total_after_filter: 1,
      offset: 0,
    });

    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "master");
    const panel = await settled("master");

    expect(within(panel).getByRole("group", { name: "Contracts" })).toBeVisible();
    expect(within(panel).getByRole("group", { name: "Documents" })).toBeVisible();
    expect(within(panel).getByRole("group", { name: "Authorities" })).toBeVisible();
    expect(listContractsMock).toHaveBeenCalledWith(
      { q: "master", limit: 5 },
      { signal: expect.any(AbortSignal) },
    );
    expect(searchAssistantScopesMock).toHaveBeenCalledWith(
      "master",
      10,
      { signal: expect.any(AbortSignal) },
    );
    expect(searchAuthoritiesMock).toHaveBeenCalledWith(
      { query: "master", mode: "keyword", limit: 5 },
      { signal: expect.any(AbortSignal) },
    );

    // Enter navigates straight to top matching Contract (not Research!).
    await user.keyboard("{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/contracts/ctr-1");

    // Clicking a Document opens that matter's Documents tab.
    pushMock.mockReset();
    await user.type(box(), "master");
    await settled("master");
    await user.click(screen.getByText("Master_Affidavit.pdf"));
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/matters/m-77/documents");

    // Clicking an Authority opens the authority viewer directly.
    pushMock.mockReset();
    await user.type(box(), "master");
    await settled("master");
    await user.click(screen.getByText("Master Construction Co. v. State of Orissa"));
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/research/authorities/auth-99");
  });

  it("asks for two characters instead of searching for one", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "a{Enter}");

    expect(toastErrorMock).toHaveBeenCalledWith("Type at least two characters to search.");
    expect(pushMock).not.toHaveBeenCalled();
    expect(listMattersMock).not.toHaveBeenCalled();
    expect(listContractsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists pages, matters and clients that match, then Research last", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");

    const results = await screen.findByRole("listbox", { name: "Search results" });
    await within(results).findByText("Rao v. Union of India");
    await within(results).findByRole("group", { name: "Clients" });
    expect(listMattersMock).toHaveBeenCalledWith({ q: "rao", limit: 5 }, { signal: expect.any(AbortSignal) });
    expect(listClientsMock).toHaveBeenCalledWith({ q: "rao", limit: 10, signal: expect.any(AbortSignal) });
    expect(optionNames()).toEqual([
      "Rao v. Union of IndiaMTR-2026-014 · Rao ExportsEnter",
      "Rao Exports arbitrationMTR-2026-031",
      "Rao ExportsMeera Rao",
      "Search judgments and statutes for “rao”",
    ]);
    expect(box()).toHaveAttribute("aria-expanded", "true");
    // Nothing is picked until the person picks it.
    expect(screen.getAllByRole("option").every((option) => option.getAttribute("aria-selected") === "false")).toBe(true);

    await user.click(within(results).getByText("Rao Exports arbitration"));
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/matters/m-2");
    expect(box()).toHaveValue("");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("offers New matter to a person who may create one, first in the list, and opens the form by its link", async () => {
    capabilities.current = ["clients:view", "matters:create"];
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "new mat");
    const panel = await settled("new mat");
    expect(within(panel).getByRole("group", { name: "Actions" })).toBeVisible();
    expect(optionNames()).toEqual([
      "New matterOpen the New matter formEnter",
      "Search judgments and statutes for “new mat”",
    ]);

    await user.keyboard("{ArrowDown}{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/matters?new=1");
    expect(box()).toHaveValue("");
  });

  it("answers New matter only to words that begin one of its own, and never to a person who cannot create", async () => {
    capabilities.current = ["clients:view", "matters:create"];
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    const user = userEvent.setup();
    renderSearch();

    for (const asked of ["matter", "create", "add case"]) {
      await user.clear(box());
      await user.type(box(), asked);
      const panel = await settled(asked);
      expect(within(panel).getByRole("option", { name: /^New matter/ })).toBeVisible();
    }
    for (const other of ["ter", "at", "new hearing"]) {
      await user.clear(box());
      await user.type(box(), other);
      const panel = await settled(other);
      expect(within(panel).queryByRole("option", { name: /^New matter/ })).toBeNull();
    }

    capabilities.current = ["clients:view"];
    await user.clear(box());
    await user.type(box(), "new matter");
    const panel = await settled("new matter");
    expect(within(panel).queryByRole("option", { name: /^New matter/ })).toBeNull();
    expect(within(panel).queryByRole("group", { name: "Actions" })).toBeNull();
  });

  it("lists the notices the register returns and opens the Notices page on the one picked", async () => {
    listNoticesMock.mockResolvedValue({
      notices: [
        {
          id: "n-1",
          subject: "Rao demand notice",
          direction: "received",
          matter_links: [{ matter_id: "m-1", matter_code: "MTR-2026-014", matter_title: "Rao v. Union of India" }],
        },
        { id: "n 2/x", subject: "Reply to Rao", direction: "sent", matter_links: [] },
      ],
      total: 7,
      next_cursor: "more",
    });
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");
    const panel = await settled("rao");
    expect(listNoticesMock).toHaveBeenCalledWith({ query: "rao", limit: 5 }, { signal: expect.any(AbortSignal) });
    expect(within(panel).getAllByRole("group").map((each) => each.getAttribute("aria-label")?.split(".")[0])).toEqual([
      "Matters",
      "Clients",
      "Notices",
    ]);
    const group = within(panel).getByRole("group", { name: "Notices. First 2 of 7 shown; type more to narrow." });
    expect(within(group).getAllByRole("option").map((option) => option.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Rao demand noticeReceived · MTR-2026-014",
      "Reply to RaoSent",
    ]);
    expect(within(panel).getByTestId("workspace-search-more-notices")).toHaveTextContent("First 2 of 7 shown");
    expect(optionNames().at(-1)).toBe("Search judgments and statutes for “rao”");

    await user.click(within(group).getByText("Reply to Rao"));
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/notices?find=n%202%2Fx");
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("replaces the address, not adds to it, when the pick leads to the page already open", async () => {
    pathname.current = "/app/notices";
    listNoticesMock.mockResolvedValue({
      notices: [{ id: "n-1", subject: "Rao demand notice", direction: "received", matter_links: [] }],
      total: 1,
      next_cursor: null,
    });
    const user = userEvent.setup();
    renderSearch();
    await user.type(box(), "rao");
    const panel = await settled("rao");
    await user.click(within(panel).getByText("Rao demand notice"));
    expect(replaceMock).toHaveBeenCalledExactlyOnceWith("/app/notices?find=n-1");
    expect(pushMock).not.toHaveBeenCalled();

    await user.type(box(), "rao");
    await settled("rao");
    await user.click(screen.getByText("Rao Exports arbitration"));
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/matters/m-2");
  });

  it("offers New notice to a person who may add one, beside New matter when both are asked for", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    capabilities.current = ["matters:create", "documents:upload"];
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "new notice");
    let panel = await settled("new notice");
    expect(within(within(panel).getByRole("group", { name: "Actions" })).getAllByRole("option")).toHaveLength(1);
    expect(optionNames()[0]).toBe("New noticeOpen the New notice formEnter");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/notices?new=1");

    await user.type(box(), "new");
    await settled("new");
    expect(optionNames().slice(0, 2)).toEqual([
      "New matterOpen the New matter formEnter",
      "New noticeOpen the New notice form",
    ]);
    capabilities.current = ["matters:create"];
    await user.clear(box());
    await user.type(box(), "new notice");
    panel = await settled("new notice");
    expect(within(panel).queryByRole("option", { name: /^New notice/ })).toBeNull();
  });

  it("says when the notices could not be searched", async () => {
    const { ApiError } = await import("@/lib/api/config");
    listNoticesMock.mockRejectedValue(new ApiError(500, "boom", null));
    const user = userEvent.setup();
    renderSearch();
    await user.type(box(), "rao");
    await settled("rao");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not search notices. Try again in a moment.");
  });

  it("names every list that could not be searched in one readable sentence", async () => {
    const { ApiError } = await import("@/lib/api/config");
    listMattersMock.mockRejectedValue(new ApiError(500, "boom", null));
    listClientsMock.mockRejectedValue(new ApiError(500, "boom", null));
    listNoticesMock.mockRejectedValue(new ApiError(500, "boom", null));
    const user = userEvent.setup();
    renderSearch();
    await user.type(box(), "rao");
    await settled("rao");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not search matters, clients or notices. Try again in a moment.",
    );
  });

  it("opens a picked result with the arrow keys and Enter, wrapping at both ends (and Research when explicitly picked)", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "billing");
    await settled("billing");
    expect(optionNames()?.slice(0, 2).map((name) => name?.replace(/(Billing|Matter billing).*/, "$1"))).toEqual([
      "Billing",
      "Matter billing",
    ]);

    await user.keyboard("{ArrowUp}");
    expect(screen.getByTestId("workspace-search-research")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/research?q=billing");

    pushMock.mockReset();
    await user.clear(box());
    await user.type(box(), "billing");
    await settled("billing");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    const picked = screen.getAllByRole("option").find((option) => option.getAttribute("aria-selected") === "true");
    expect(picked).toHaveTextContent(/^Matter billing/);
    expect(box()).toHaveAttribute("aria-activedescendant", picked?.id);

    await user.keyboard("{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/admin/matter-billing");
  });

  it("never offers a page or a list the person has no access to", async () => {
    capabilities.current = [];
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "billing");
    const results = await settled("billing");

    expect(within(results).queryByRole("group", { name: "Pages" })).toBeNull();
    expect(listClientsMock).not.toHaveBeenCalled();
    expect(searchAuthoritiesMock).not.toHaveBeenCalled();
    expect(searchAssistantScopesMock).not.toHaveBeenCalled();
    expect(within(results).queryByRole("group", { name: "Clients" })).toBeNull();
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    await user.clear(box());
    await user.type(box(), "zzqx");
    expect(await screen.findByText("No matching records found for “zzqx”.")).toBeInTheDocument();
  });

  it("keeps the picked row when matters arrive later and are listed above it", async () => {
    let release: (value: typeof MATTERS) => void = () => undefined;
    listMattersMock.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");
    await screen.findByText("Meera Rao");
    expect(screen.getByTestId("workspace-search-results")).toHaveAttribute("aria-busy", "true");
    await user.keyboard("{ArrowDown}");
    const client = screen.getAllByRole("option")[0];
    expect(client).toHaveTextContent("Rao ExportsMeera Rao");
    expect(client).toHaveAttribute("aria-selected", "true");

    release(MATTERS);
    await settled("rao");
    expect(optionNames()?.[0]).toMatch(/^Rao v\. Union of India/);
    const picked = screen.getAllByRole("option").filter((option) => option.getAttribute("aria-selected") === "true");
    expect(picked).toHaveLength(1);
    expect(picked[0]).toHaveTextContent("Rao ExportsMeera Rao");

    await user.keyboard("{Enter}");
    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/clients/c-1");
  });

  it("drops the pick when the words change, so Enter searches for what is now typed", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "bil");
    await settled("bil");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");

    // Typed on, and Enter pressed before the list has caught up.
    await user.type(box(), "l dispute{Enter}");

    expect(pushMock).toHaveBeenCalledExactlyOnceWith("/app/research?q=bill%20dispute");
  });

  it("says when a group shows only its first five, with the total where it is known", async () => {
    listMattersMock.mockResolvedValue({
      matters: Array.from({ length: 5 }, (_, index) => ({
        id: `m-${index}`,
        title: `Portfolio dispute ${index}`,
        matter_code: `MTR-${index}`,
        client_name: null,
      })),
      next_cursor: "more",
    });
    listClientsMock.mockResolvedValue({
      clients: Array.from({ length: 7 }, (_, index) => ({
        id: `c-${index}`,
        name: `Portfolio Client ${index}`,
        primary_contact_name: null,
      })),
      next_cursor: null,
    });
    capabilities.current = ["clients:view", "ip:read", "portal:manage_grants"];
    const allowed = (capability: string) => capabilities.current.includes(capability);
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "po");
    const panel = await settled("po");

    for (const group of ["Pages", "Matters", "Clients"] as const) {
      expect(within(panel).getByRole("group", { name: new RegExp(`^${group}`) }).querySelectorAll('[role="option"]'))
        .toHaveLength(5);
    }
    const pageTotal = matchingPages("po", allowed).length;
    expect(pageTotal).toBeGreaterThan(5);
    expect(screen.getByTestId("workspace-search-more-pages")).toHaveTextContent(
      `First 5 of ${pageTotal} shown. Type more to narrow.`,
    );
    expect(screen.getByTestId("workspace-search-more-matters")).toHaveTextContent("First 5 shown. Type more to narrow.");
    expect(screen.getByTestId("workspace-search-more-clients")).toHaveTextContent("First 5 of 7 shown. Type more to narrow.");
    expect(within(panel).getByRole("group", { name: "Clients. First 5 of 7 shown; type more to narrow." })).toBeInTheDocument();
  });

  it("says nothing about more when a group shows everything it found", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");
    await settled("rao");

    expect(screen.queryByText(/Type more to narrow/)).toBeNull();
  });

  it("keeps the list to options only, with its messages in a live region beside it", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "zzqx");
    const panel = await settled("zzqx");
    const list = within(panel).getByRole("listbox", { name: "Search results" });
    expect([...list.children].every((child) => ["option", "group"].includes(child.getAttribute("role") ?? ""))).toBe(true);
    expect(within(list).queryByRole("status")).toBeNull();
    expect(within(panel).getByRole("status")).toHaveTextContent("No matching records found for “zzqx”.");
    expect(box()).toHaveAttribute("aria-controls", list.id);
  });

  it("says when nothing matches and when a list could not be searched", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "zzqx");
    expect(await screen.findByText("No matching records found for “zzqx”.")).toBeInTheDocument();
    expect(screen.getByTestId("workspace-search-research")).toHaveTextContent(
      "Search judgments and statutes for “zzqx”",
    );

    listMattersMock.mockRejectedValue(new Error("down"));
    await user.clear(box());
    await user.type(box(), "harbour");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not search matters. Try again in a moment.");
    expect(screen.getByText("Blue Harbour Shipping")).toBeInTheDocument();
  });

  it("finds every page a person may open by that page's own name, listed first", () => {
    for (const command of PRODUCT_GUIDE_CATALOG.commands) {
      const found = matchingPages(command.label, () => true);
      expect(found[0]?.id, command.label).toBe(command.id);
      expect(matchingPages(`  ${command.label.toUpperCase()} `, () => true)[0]?.id).toBe(command.id);
    }
    expect(matchingPages("court date", () => true).map((command) => command.label)).toContain("Hearings");
    expect(matchingPages("billing", () => false).map((command) => command.label)).toEqual([]);
    expect(matchingPages("   ", () => true)).toEqual([]);
  });

  it("closes on Escape without clearing what was typed, and Ctrl+K or Cmd+K returns to the box", async () => {
    const user = userEvent.setup();
    renderSearch();

    await user.type(box(), "rao");
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box()).toHaveValue("rao");

    box().blur();
    expect(document.activeElement).not.toBe(box());
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(box());
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    box().blur();
    fireEvent.keyDown(window, { key: "K", metaKey: true });
    expect(document.activeElement).toBe(box());
    box().blur();
    fireEvent.keyDown(window, { key: "k" });
    expect(document.activeElement).not.toBe(box());
  });

  it("keeps results open on scrollbar blur (null relatedTarget), does not preventDefault on container mousedown, and closes on outside pointerdown (BUG-005)", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WorkspaceSearch />
        </QueryClientProvider>
        <button type="button">Outside target</button>
      </div>,
    );

    await user.type(box(), "rao");
    const panel = await settled("rao");

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    panel.dispatchEvent(mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(false);

    fireEvent.blur(box(), { relatedTarget: null });
    expect(screen.getByTestId("workspace-search-results")).toBeVisible();

    const outside = screen.getByRole("button", { name: "Outside target" });
    fireEvent.pointerDown(outside);
    expect(screen.queryByTestId("workspace-search-results")).toBeNull();

    fireEvent.focus(box());
    expect(await screen.findByTestId("workspace-search-results")).toBeVisible();
    fireEvent.blur(box(), { relatedTarget: outside });
    expect(screen.queryByTestId("workspace-search-results")).toBeNull();
  });

  it("shows zero-query Quick actions and tenant/user-scoped Recents capped at 6 with safe hrefs", async () => {
    capabilities.current = [
      "matters:create",
      "documents:upload",
      "contracts:create",
      "clients:create",
      "ai:generate",
      "authorities:search",
      "clients:view",
    ];
    const storageKey = `${SEARCH_RECENTS_KEY_PREFIX}co-1:u-1`;
    // Seed 6 valid recents plus 1 unsafe external href that must be rejected.
    window.localStorage.setItem(
      storageKey,
      JSON.stringify([
        { group: "Matters", label: "Evil link", detail: "bad", href: "https://evil.example/phish" },
        { group: "Matters", label: "Recent 1", detail: "M-1", href: "/app/matters/r-1" },
        { group: "Matters", label: "Recent 2", detail: "M-2", href: "/app/matters/r-2" },
        { group: "Matters", label: "Recent 3", detail: "M-3", href: "/app/matters/r-3" },
        { group: "Matters", label: "Recent 4", detail: "M-4", href: "/app/matters/r-4" },
        { group: "Matters", label: "Recent 5", detail: "M-5", href: "/app/matters/r-5" },
        { group: "Matters", label: "Recent 6", detail: "M-6", href: "/app/matters/r-6" },
        { group: "Matters", label: "Recent 7", detail: "M-7", href: "/app/matters/r-7" },
      ]),
    );
    const user = userEvent.setup();
    renderSearch();

    await user.click(box());
    const emptyPanel = await screen.findByTestId("workspace-search-empty-panel");
    const recentGroup = within(emptyPanel).getByRole("group", { name: "Recent" });
    expect(within(recentGroup).getAllByRole("option")).toHaveLength(6);
    expect(within(recentGroup).queryByText("Evil link")).toBeNull();
    expect(within(recentGroup).queryByText("Recent 7")).toBeNull();

    const quickGroup = within(emptyPanel).getByRole("group", { name: "Quick actions" });
    expect(within(quickGroup).getByRole("option", { name: /^New contract/ })).toBeVisible();
    expect(within(quickGroup).getByRole("option", { name: /^New client/ })).toBeVisible();
    expect(within(quickGroup).getByRole("option", { name: /^Ask Workspace/ })).toBeVisible();
    expect(within(quickGroup).getByRole("option", { name: /^Opposing brief audit/ })).toBeVisible();
    expect(within(quickGroup).getByRole("option", { name: /^Diligence vaults/ })).toBeVisible();
    expect(within(quickGroup).getByRole("option", { name: /^Agentic workflows/ })).toBeVisible();

    // Selecting a search result saves it to the top of scoped recents (max 6).
    await user.type(box(), "rao");
    const panel = await settled("rao");
    await user.click(within(panel).getByText("Rao v. Union of India"));
    expect(pushMock).toHaveBeenCalledWith("/app/matters/m-1");

    const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]") as Array<{
      label: string;
      href: string;
    }>;
    expect(stored).toHaveLength(6);
    expect(stored[0]).toMatchObject({ label: "Rao v. Union of India", href: "/app/matters/m-1" });

    // Strict word-prefix invariant: "ter" still yields zero Actions matches.
    await user.type(box(), "ter");
    const terPanel = await settled("ter");
    expect(within(terPanel).queryByRole("group", { name: "Actions" })).toBeNull();
  });
});

