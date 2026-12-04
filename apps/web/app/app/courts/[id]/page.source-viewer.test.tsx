/**
 * Aishwarya 2026-12-03 row 5: "Source Link Opens an Incorrect Court Profile
 * Page Instead of the Case Document".
 *
 * Corpus ingest stores a case's source_reference as the court PDF's bare file
 * name. The page rendered it as <a href>, which the browser resolved against
 * /app/courts/delhi-hc, so Source opened /app/courts/<file>.pdf and the court
 * profile route answered "Court not found". The fixture below is the shape the
 * API really returns for such a case (source "ecourts-hc", blocked action).
 */
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchCourtProfile: vi.fn(),
  canSearch: true,
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchCourtProfile: mocks.fetchCourtProfile,
}));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) =>
    capability === "authorities:search" ? mocks.canSearch : false,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "delhi-hc" }),
}));

import CourtProfilePage from "@/app/app/courts/[id]/page";

const FILE_NAME = "DLHC010459842019_1_2023-02-14.pdf";
const TITLE = "ASHOK KUMAR vs MUNICIPAL CORPORATION OF DELHI & ORS";
const BLOCKED = {
  state: "blocked",
  label: "Open source",
  open_url: null,
  source_reference: FILE_NAME,
  reason: "Only authenticated CaseOps paths and HTTPS sources may be opened.",
  opens_new_tab: true,
  target_type: "authority_document",
  target_id: "auth-ashok",
};
const OFFICIAL = {
  state: "available",
  label: "Open source",
  open_url: "/api/source-actions/targets/authority_document/auth-official/open",
  source_reference: "https://www.sci.gov.in/judgment/77.pdf",
  reason: null,
  opens_new_tab: true,
  target_type: "authority_document",
  target_id: "auth-official",
};

function caseRow(id: string, title: string, sourceReference: string, action: object) {
  return {
    id,
    title,
    court_name: "Delhi High Court",
    bench_name: "Hon'ble Mr. Justice Sachin Datta",
    decision_date: "2023-02-14",
    case_reference: "W.P.(C) 4521/2019",
    neutral_citation: null,
    source: id === "auth-official" ? "supreme_court_latest_orders" : "ecourts-hc",
    source_reference: sourceReference,
    source_action: action,
    practice_area: "Civil / Writ",
    statutes_or_sections: [],
    summary_preview: "The petitioner challenges the demolition notice.",
  };
}

const PROFILE = {
  court: {
    id: "delhi-hc",
    name: "Delhi High Court",
    short_name: "Delhi HC",
    forum_level: "high_court",
    jurisdiction: "Delhi",
    seat_city: "New Delhi",
    hc_catalog_key: "delhi",
    is_active: true,
    created_at: "2026-04-18T00:00:00Z",
  },
  judges: [],
  portfolio_matter_count: 0,
  authority_document_count: 2,
  recent_authorities: [
    {
      id: "auth-ashok",
      title: TITLE,
      decision_date: "2023-02-14",
      case_reference: "W.P.(C) 4521/2019",
      neutral_citation: null,
    },
  ],
  analytics: {
    disclaimer: "Descriptive historical context from indexed source records only.",
    sample_size: 2,
    analyzed_document_count: 2,
    sample_size_threshold: 5,
    sample_size_label: "insufficient",
    pattern_claims_suppressed: true,
    limitations: [],
    case_list: [
      caseRow("auth-ashok", TITLE, FILE_NAME, BLOCKED),
      caseRow(
        "auth-official",
        "Viewer Policy Proof v Union of India",
        "https://www.sci.gov.in/judgment/77.pdf",
        OFFICIAL,
      ),
    ],
    practice_area_counts: [],
    statute_counts: [],
    court_counts: [],
    practice_area_trends: [],
  },
};

function renderPage(children: ReactNode = <CourtProfilePage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

function everyHref(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("a[href]")).map(
    (anchor) => anchor.getAttribute("href") ?? "",
  );
}

describe("Court profile: Source-backed case list opens the case document", () => {
  beforeEach(() => {
    mocks.fetchCourtProfile.mockReset();
    mocks.fetchCourtProfile.mockResolvedValue(PROFILE);
    mocks.canSearch = true;
  });

  it("never renders a stored file name as a link the browser resolves inside CaseOps", async () => {
    const { container } = renderPage();
    await screen.findAllByText(TITLE);
    const hrefs = everyHref(container);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      // Every link is an absolute in-app path or an absolute web address.
      expect(href, href).toMatch(/^(\/(?!\/)|https?:\/\/)/);
      expect(href, href).not.toContain(".pdf");
    }
  });

  it("opens the viewer for that exact authority from the case list and recent authorities", async () => {
    renderPage();
    const caseList = await screen.findByTestId("court-source-case-list");
    const open = within(caseList).getByRole("link", { name: `Source document: ${TITLE}` });
    expect(open).toHaveAttribute(
      "href",
      "/app/research/authorities/auth-ashok?from=%2Fapp%2Fcourts%2Fdelhi-hc",
    );
    // No external Source control is offered for a record with nothing to open.
    const ashokRow = open.closest("li") as HTMLElement;
    expect(within(ashokRow).queryByTestId("source-action-open")).toBeNull();

    // A verified official source keeps its opaque, audited source action.
    const officialRow = within(caseList)
      .getByRole("link", { name: /Source document: Viewer Policy Proof/ })
      .closest("li") as HTMLElement;
    expect(within(officialRow).getByTestId("source-action-open")).toHaveAttribute(
      "href",
      expect.stringContaining(
        "/api/source-actions/targets/authority_document/auth-official/open",
      ),
    );

    const recent = screen.getByTestId("court-recent-authorities");
    expect(
      within(recent).getByRole("link", { name: `Source document: ${TITLE}` }),
    ).toHaveAttribute(
      "href",
      "/app/research/authorities/auth-ashok?from=%2Fapp%2Fcourts%2Fdelhi-hc",
    );
  });

  it("offers no viewer link to a role that cannot read authorities", async () => {
    mocks.canSearch = false;
    const { container } = renderPage();
    await screen.findAllByText(TITLE);
    expect(screen.queryByRole("link", { name: /Source document/ })).toBeNull();
    for (const href of everyHref(container)) {
      expect(href, href).toMatch(/^(\/(?!\/)|https?:\/\/)/);
    }
  });
});
