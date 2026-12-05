import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, matchesMock, searchMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  matchesMock: vi.fn(),
  searchMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));
vi.mock("@/lib/api/ip-journal-search", async (original) => ({
  ...(await original<typeof import("@/lib/api/ip-journal-search")>()),
  searchIpJournals: searchMock,
  fetchIpJournalMatches: matchesMock,
}));

import IpJournalSearchPage from "@/app/app/ip/journal-search/page";
import {
  journalFileHref,
  journalMatchResponseSchema,
  journalSearchResponseSchema,
} from "@/lib/api/ip-journal-search";

const SOURCE_URL =
  "https://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal?FileName=ipo-docs%5Csynthetic.pdf";

const GRANT = {
  id: "notice-1",
  source: "patent_design" as const,
  notice_kind: "patent_grant" as const,
  application_number: "201911990021",
  patent_number: "699001",
  design_number: null,
  title: null,
  parties: [],
  office: "DELHI",
  event_date: "2026-11-27",
  classification: null,
  summary: "1 699001 201911990021 31/07/2019 SYNTHETIC SYSTEM Synthetic Group 05/02/2021 DELHI",
  journal_number: "48/2026",
  journal_date: "2026-11-27",
  journal_page: "155237",
  pdf_page_start: 325,
  pdf_page_end: 325,
  source_url: SOURCE_URL,
};

const PUBLICATION = {
  ...GRANT,
  id: "notice-2",
  notice_kind: "patent_publication" as const,
  patent_number: null,
  application_number: "202611990001",
  title: "SYNTHETIC OCCUPANCY SENSING SYSTEM",
  parties: ["Synthetic University", "Synthetic Research Private Limited"],
  office: null,
  classification: "H02N 2/18",
  summary: "A synthetic system comprises a sensor.",
  journal_page: "152563",
  pdf_page_start: 40,
  pdf_page_end: 41,
};

function response(items: unknown[], overrides: Record<string, unknown> = {}) {
  return journalSearchResponseSchema.parse({
    items,
    has_more: false,
    limit: 25,
    offset: 0,
    coverage: {
      files_read: 4,
      earliest_journal_date: "2026-11-20",
      latest_journal_date: "2026-11-27",
      files_pending: 2,
    },
    ...overrides,
  });
}

function matches(items: unknown[], overrides: Record<string, unknown> = {}) {
  return journalMatchResponseSchema.parse({
    items, has_more: false, limit: 25, offset: 0, tracked_numbers: 0, records_truncated: false,
    ...overrides,
  });
}

function withClient(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("IP journal search", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    searchMock.mockReset();
    capabilityMock.mockReturnValue(true);
    matchesMock.mockReset();
    matchesMock.mockResolvedValue(matches([]));
  });

  it("lists stored notices about the member's own records, with a link to each record", async () => {
    const user = userEvent.setup();
    matchesMock.mockResolvedValue(matches([
      {
        record_kind: "patent_application", record_id: "application-1", docket_id: "docket-1",
        record_title: "Synthetic substrate application", matched_on: "application_number",
        matched_value: "202611990001", notice: PUBLICATION,
      },
    ], { tracked_numbers: 3 }));
    render(withClient(<IpJournalSearchPage />));

    const card = await screen.findByTestId("journal-your-records");
    expect(within(card).getByText(/Nothing is recorded on the record/)).toBeVisible();
    const row = await within(card).findByTestId("journal-match-notice-2");
    expect(within(row).getByRole("link", { name: "Synthetic substrate application" })).toHaveAttribute(
      "href", "/app/ip/patents/applications/application-1",
    );
    expect(row).toHaveTextContent("matched on application number 202611990001");
    expect(within(row).getByText("Application published")).toBeVisible();
    expect(row).toHaveTextContent("48/2026, 27 Nov 2026, page 152563");
    expect(matchesMock).toHaveBeenCalledWith("patent", 0, expect.anything());

    // Switching to designs asks again; an empty answer says what was compared.
    matchesMock.mockResolvedValue(matches([], { tracked_numbers: 1 }));
    await user.selectOptions(within(card).getByLabelText("Records"), "design");
    expect(await within(card).findByTestId("journal-your-records-empty")).toHaveTextContent(
      "No stored journal notice prints any of the 1 official number on your design records.",
    );
    expect(matchesMock).toHaveBeenLastCalledWith("design", 0, expect.anything());
  });

  it("says when no record has a number to compare, and when the list is incomplete", async () => {
    render(withClient(<IpJournalSearchPage />));
    expect(await screen.findByTestId("journal-your-records-empty")).toHaveTextContent(
      "None of your patent applications carries an Indian official number to compare yet.",
    );
    matchesMock.mockResolvedValue(matches([], { tracked_numbers: 2000, records_truncated: true }));
    const { unmount } = render(withClient(<IpJournalSearchPage />));
    expect(await screen.findByText(/so this list is incomplete/)).toBeVisible();
    unmount();
  });

  it("explains itself before a search and sends nothing until asked", () => {
    render(withClient(<IpJournalSearchPage />));
    expect(screen.getByRole("heading", { name: "Journal search" })).toBeVisible();
    expect(screen.getByText("Search the stored journals")).toBeVisible();
    expect(screen.getByText(/not the record's status on the register today/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Search journals" })).toBeDisabled();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("shows each result with its numbers, parties and journal citation", async () => {
    const user = userEvent.setup();
    searchMock.mockResolvedValue(response([GRANT, PUBLICATION]));
    render(withClient(<IpJournalSearchPage />));

    await user.type(screen.getByLabelText("Number, name or title"), "  synthetic  ");
    await user.click(screen.getByRole("button", { name: "Search journals" }));

    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(1));
    expect(searchMock.mock.calls[0][0]).toEqual({
      q: "synthetic", source: "patent_design", kind: null,
      publishedFrom: null, publishedTo: null, offset: 0,
    });
    // What the archive covers is stated with the results.
    expect(await screen.findByTestId("journal-coverage")).toHaveTextContent(
      "Searches Patent and Design Journal issues dated 20 Nov 2026 to 27 Nov 2026. 2 journal files are still waiting to be read.",
    );

    const grant = screen.getByTestId("journal-result-notice-1");
    expect(within(grant).getByText("Patent granted")).toBeVisible();
    expect(grant).toHaveTextContent("Patent 699001");
    expect(grant).toHaveTextContent("Application 201911990021");
    expect(grant).toHaveTextContent("Grant published27 Nov 2026");
    expect(grant).toHaveTextContent("48/2026, 27 Nov 2026, page 155237 (PDF page 325)");
    const link = within(grant).getByRole("link", { name: "Open the journal file on IP India" });
    expect(link).toHaveAttribute("href", `${SOURCE_URL}#page=325`);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");

    const publication = screen.getByTestId("journal-result-notice-2");
    expect(within(publication).getByRole("heading", { name: "SYNTHETIC OCCUPANCY SENSING SYSTEM" })).toBeVisible();
    expect(publication).toHaveTextContent("Synthetic University; Synthetic Research Private Limited");
    expect(publication).toHaveTextContent("(PDF pages 40 to 41)");
    expect(screen.getByText("Results 1 to 2")).toBeVisible();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("sends the chosen journal, notice and dates, and pages through results", async () => {
    const user = userEvent.setup();
    searchMock.mockResolvedValue(response([PUBLICATION], { has_more: true }));
    render(withClient(<IpJournalSearchPage />));

    await user.type(screen.getByLabelText("Number, name or title"), "occupancy");
    await user.selectOptions(screen.getByLabelText("Notice"), "patent_publication");
    await user.type(screen.getByLabelText("Journal dated from"), "2026-11-01");
    await user.type(screen.getByLabelText("Journal dated to"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Search journals" }));
    await screen.findByTestId("journal-result-notice-2");
    expect(searchMock.mock.calls[0][0]).toEqual({
      q: "occupancy", source: "patent_design", kind: "patent_publication",
      publishedFrom: "2026-11-01", publishedTo: "2026-11-30", offset: 0,
    });

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(2));
    expect(searchMock.mock.calls[1][0]).toMatchObject({ q: "occupancy", offset: 25 });
  });

  it("drops the notice filter for the Trade Marks Journal and refuses reversed dates", async () => {
    const user = userEvent.setup();
    searchMock.mockResolvedValue(response([]));
    render(withClient(<IpJournalSearchPage />));

    await user.type(screen.getByLabelText("Number, name or title"), "astra");
    await user.selectOptions(screen.getByLabelText("Notice"), "patent_grant");
    await user.selectOptions(screen.getByLabelText("Journal"), "trademark");
    expect(screen.queryByLabelText("Notice")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Journal dated from"), "2026-12-01");
    await user.type(screen.getByLabelText("Journal dated to"), "2026-11-01");
    expect(screen.getByRole("alert")).toHaveTextContent("The end date is before the start date.");
    expect(screen.getByRole("button", { name: "Search journals" })).toBeDisabled();

    await user.clear(screen.getByLabelText("Journal dated to"));
    await user.click(screen.getByRole("button", { name: "Search journals" }));
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(1));
    expect(searchMock.mock.calls[0][0]).toMatchObject({ source: "trademark", kind: null });
    // An empty result is not read as "never published".
    expect(await screen.findByText("Nothing found in the stored journals")).toBeVisible();
    expect(screen.getByText(/That does not mean it was never published/)).toBeVisible();
  });

  it("says so when no issue has been read yet", async () => {
    const user = userEvent.setup();
    searchMock.mockResolvedValue(response([], {
      coverage: { files_read: 0, earliest_journal_date: null, latest_journal_date: null, files_pending: 0 },
    }));
    render(withClient(<IpJournalSearchPage />));
    await user.type(screen.getByLabelText("Number, name or title"), "anything");
    await user.click(screen.getByRole("button", { name: "Search journals" }));
    expect(await screen.findByTestId("journal-coverage")).toHaveTextContent(
      "No Patent and Design Journal issue has been read into the archive yet, so nothing can be found here.",
    );
  });

  it("shows a retry when the search fails, and nothing without IP access", async () => {
    const user = userEvent.setup();
    searchMock.mockRejectedValue(new Error("down"));
    const { unmount } = render(withClient(<IpJournalSearchPage />));
    await user.type(screen.getByLabelText("Number, name or title"), "anything");
    await user.click(screen.getByRole("button", { name: "Search journals" }));
    expect(await screen.findByRole("button", { name: /retry|try again/i })).toBeVisible();
    unmount();

    capabilityMock.mockReturnValue(false);
    render(withClient(<IpJournalSearchPage />));
    expect(screen.getByText("IP access required")).toBeVisible();
    expect(screen.queryByLabelText("Number, name or title")).not.toBeInTheDocument();
  });

  it("links only to IP India's journal portal", () => {
    expect(journalFileHref({ source_url: SOURCE_URL, pdf_page_start: 7 })).toBe(`${SOURCE_URL}#page=7`);
    for (const source_url of [
      "https://example.com/IPOJournal/Journal/ViewJournal?FileName=x.pdf",
      "http://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal?FileName=x.pdf",
      "https://search.ipindia.gov.in/other/x.pdf",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(journalFileHref({ source_url, pdf_page_start: 1 })).toBeNull();
    }
  });
});
