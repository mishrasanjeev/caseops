import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchStatutePointInTimeMock,
  listRegulatoryCircularsMock,
  fetchCircularSupersessionChainMock,
} = vi.hoisted(() => ({
  fetchStatutePointInTimeMock: vi.fn(),
  listRegulatoryCircularsMock: vi.fn(),
  fetchCircularSupersessionChainMock: vi.fn(),
}));

vi.mock("@/lib/api/research-intel", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/research-intel")>(
    "@/lib/api/research-intel",
  );
  return {
    ...actual,
    fetchStatutePointInTime: fetchStatutePointInTimeMock,
    listRegulatoryCirculars: listRegulatoryCircularsMock,
    fetchCircularSupersessionChain: fetchCircularSupersessionChainMock,
  };
});

import PointInTimeStatutesPage from "@/app/app/statutes/point-in-time/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("PointInTimeStatutesPage", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/statutes/point-in-time");
    fetchStatutePointInTimeMock.mockReset();
    listRegulatoryCircularsMock.mockReset();
    fetchCircularSupersessionChainMock.mockReset();

    fetchStatutePointInTimeMock.mockResolvedValue({
      statute_id: "arbitration-1996",
      statute_short_name: "Arbitration Act",
      statute_long_name: "Arbitration and Conciliation Act, 1996",
      section_number: "Section 11",
      as_of_date: "2020-01-15",
      compare_to_date: "2016-06-01",
      resolution_status: "in_force_on_date",
      active_version: {
        id: "ver-2019",
        statute_id: "arbitration-1996",
        statute_section_id: null,
        section_number: "Section 11",
        version_label: "2019 Amendment (Act 33 of 2019)",
        effective_from: "2019-08-30",
        effective_to: null,
        amending_act_title: "Arbitration and Conciliation (Amendment) Act, 2019 (Act 33 of 2019)",
        gazette_notification_ref: "CG-DL-E-09082019-210412",
        section_text: "Appointment shall be made by the arbitral institution designated by the Supreme Court.",
        change_summary: "Introduced graded arbitral institution appointment.",
        source_url: "https://legislative.gov.in/acts/arbitration-and-conciliation-act-1996",
        is_current: true,
      },
      compared_version: {
        id: "ver-2015",
        statute_id: "arbitration-1996",
        statute_section_id: null,
        section_number: "Section 11",
        version_label: "2015 Amendment (Act 3 of 2016)",
        effective_from: "2015-10-23",
        effective_to: "2019-08-29",
        amending_act_title: "Arbitration and Conciliation (Amendment) Act, 2015 (Act 3 of 2016)",
        gazette_notification_ref: "CG-DL-E-01012016-167421",
        section_text: "Confine to the examination of the existence of an arbitration agreement.",
        change_summary: "Inserted sub-section (6A).",
        source_url: "https://legislative.gov.in/acts/arbitration-and-conciliation-act-1996",
        is_current: false,
      },
      redline: {
        tokens: [
          { op: "unchanged", text: "Appointment" },
          { op: "removed", text: "Chief Justice" },
          { op: "added", text: "arbitral institution designated" },
        ],
        added_word_count: 3,
        removed_word_count: 2,
        unchanged_word_count: 1,
        similarity_ratio: 0.64,
      },
      timeline: [
        {
          id: "ver-2015",
          statute_id: "arbitration-1996",
          statute_section_id: null,
          section_number: "Section 11",
          version_label: "2015 Amendment (Act 3 of 2016)",
          effective_from: "2015-10-23",
          effective_to: "2019-08-29",
          amending_act_title: "Arbitration and Conciliation (Amendment) Act, 2015",
          gazette_notification_ref: "CG-DL-E-01012016-167421",
          section_text: "2015 text",
          change_summary: "Inserted 6A",
          source_url: "https://legislative.gov.in/acts/arbitration-and-conciliation-act-1996",
          is_current: false,
        },
        {
          id: "ver-2019",
          statute_id: "arbitration-1996",
          statute_section_id: null,
          section_number: "Section 11",
          version_label: "2019 Amendment (Act 33 of 2019)",
          effective_from: "2019-08-30",
          effective_to: null,
          amending_act_title: "Arbitration and Conciliation (Amendment) Act, 2019",
          gazette_notification_ref: "CG-DL-E-09082019-210412",
          section_text: "2019 text",
          change_summary: "Institutional framework",
          source_url: "https://legislative.gov.in/acts/arbitration-and-conciliation-act-1996",
          is_current: true,
        },
      ],
      available_sections: ["Section 11", "Section 34", "Section 36"],
      available_statutes: [
        {
          statute_id: "arbitration-1996",
          short_name: "Arbitration Act",
          long_name: "Arbitration and Conciliation Act, 1996",
        },
        {
          statute_id: "ibc-2016",
          short_name: "IBC",
          long_name: "Insolvency and Bankruptcy Code, 2016",
        },
      ],
    });

    listRegulatoryCircularsMock.mockResolvedValue({
      total_count: 2,
      circulars: [
        {
          id: "circ-rbi-old",
          regulator_code: "RBI",
          circular_number: "RBI/2015-16/100",
          title: "Master Circular on Wilful Defaulters",
          document_kind: "master_circular",
          issue_date: "2015-07-01",
          effective_from: "2015-07-01",
          legal_status: "superseded",
          superseded_by_ref: "RBI/DoR/2024-25/122",
          supersedes_refs: [],
          related_statute_codes: ["ibc-2016"],
          summary: "2015 Wilful Defaulters Master Circular.",
          body_text: "Body text",
          source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=9907",
          content_sha256: "abc123",
        },
        {
          id: "circ-rbi-new",
          regulator_code: "RBI",
          circular_number: "RBI/DoR/2024-25/122",
          title: "Master Direction on Treatment of Wilful Defaulters, 2024",
          document_kind: "master_direction",
          issue_date: "2024-07-30",
          effective_from: "2024-10-28",
          legal_status: "in_force",
          superseded_by_ref: null,
          supersedes_refs: ["RBI/2015-16/100"],
          related_statute_codes: ["ibc-2016"],
          summary: "Codifies SBI v. Rajesh Agarwal natural justice rules.",
          body_text: "Body text",
          source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12702",
          content_sha256: "def456",
        },
      ],
    });

    fetchCircularSupersessionChainMock.mockResolvedValue({
      focus_circular: {
        id: "circ-rbi-old",
        regulator_code: "RBI",
        circular_number: "RBI/2015-16/100",
        title: "Master Circular on Wilful Defaulters",
        document_kind: "master_circular",
        issue_date: "2015-07-01",
        effective_from: "2015-07-01",
        legal_status: "superseded",
        superseded_by_ref: "RBI/DoR/2024-25/122",
        supersedes_refs: [],
        related_statute_codes: ["ibc-2016"],
        summary: "2015 Wilful Defaulters Master Circular.",
        body_text: "Body text",
        source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=9907",
        content_sha256: "abc123",
      },
      ancestors: [],
      successors: [],
      currently_in_force: {
        id: "circ-rbi-new",
        regulator_code: "RBI",
        circular_number: "RBI/DoR/2024-25/122",
        title: "Master Direction on Treatment of Wilful Defaulters, 2024",
        document_kind: "master_direction",
        issue_date: "2024-07-30",
        effective_from: "2024-10-28",
        legal_status: "in_force",
        superseded_by_ref: null,
        supersedes_refs: ["RBI/2015-16/100"],
        related_statute_codes: ["ibc-2016"],
        summary: "Codifies SBI v. Rajesh Agarwal natural justice rules.",
        body_text: "Body text",
        source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12702",
        content_sha256: "def456",
      },
      chain: [
        {
          id: "circ-rbi-old",
          regulator_code: "RBI",
          circular_number: "RBI/2015-16/100",
          title: "Master Circular on Wilful Defaulters",
          document_kind: "master_circular",
          issue_date: "2015-07-01",
          effective_from: "2015-07-01",
          legal_status: "superseded",
          superseded_by_ref: "RBI/DoR/2024-25/122",
          supersedes_refs: [],
          related_statute_codes: ["ibc-2016"],
          summary: "2015 Wilful Defaulters Master Circular.",
          body_text: "Body text",
          source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=9907",
          content_sha256: "abc123",
        },
        {
          id: "circ-rbi-new",
          regulator_code: "RBI",
          circular_number: "RBI/DoR/2024-25/122",
          title: "Master Direction on Treatment of Wilful Defaulters, 2024",
          document_kind: "master_direction",
          issue_date: "2024-07-30",
          effective_from: "2024-10-28",
          legal_status: "in_force",
          superseded_by_ref: null,
          supersedes_refs: ["RBI/2015-16/100"],
          related_statute_codes: ["ibc-2016"],
          summary: "Codifies SBI v. Rajesh Agarwal natural justice rules.",
          body_text: "Body text",
          source_url: "https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12702",
          content_sha256: "def456",
        },
      ],
    });
  });

  it("renders DD-MM-YYYY point-in-time statutory text, DateInput fields, Gazette metadata, and <ins>/<del> redline diff", async () => {
    render(withClient(<PointInTimeStatutesPage />));

    const activeCard = await screen.findByTestId("pit-active-version-card");
    expect(activeCard).toBeInTheDocument();
    expect(screen.getByText(/CG-DL-E-09082019-210412/)).toBeInTheDocument();
    expect(within(activeCard).getByText(/15-01-2020/)).toBeInTheDocument();

    const compareDateInput = screen.getByTestId("pit-compare-date");
    expect(compareDateInput).toHaveAttribute("data-date-input", "date");
    expect(compareDateInput).toHaveValue("01-06-2016");

    const redlineBox = screen.getByTestId("pit-redline-tokens");
    expect(redlineBox.querySelector("ins")?.textContent).toBe("arbitral institution designated");
    expect(redlineBox.querySelector("del")?.textContent).toBe("Chief Justice");
  });

  it("explores regulatory circulars by regulator and renders supersession chains", async () => {
    const user = userEvent.setup();
    render(withClient(<PointInTimeStatutesPage />));

    await user.click(screen.getByTestId("pit-tab-circulars"));
    expect(await screen.findByTestId("circular-card-circ-rbi-old")).toBeInTheDocument();
    expect(screen.getByText(/01-07-2015/)).toBeInTheDocument();

    await user.click(screen.getByTestId("regulator-pill-RBI"));
    expect(listRegulatoryCircularsMock).toHaveBeenCalledWith(
      expect.objectContaining({ regulatorCode: "RBI" }),
    );

    await user.click(screen.getByTestId("inspect-chain-circ-rbi-old"));
    expect(
      await screen.findByTestId("circular-supersession-chain-card"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Currently operative instrument: RBI\/DoR\/2024-25\/122/),
    ).toBeInTheDocument();
  });

  it("gates inactive circulars tab on initial mount (<= 2 concurrent GETs) and debounces circular text search", async () => {
    const user = userEvent.setup();
    render(withClient(<PointInTimeStatutesPage />));

    expect(await screen.findByTestId("pit-active-version-card")).toBeInTheDocument();
    expect(fetchStatutePointInTimeMock).toHaveBeenCalledTimes(1);
    expect(listRegulatoryCircularsMock).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("pit-tab-circulars"));
    expect(await screen.findByTestId("circular-card-circ-rbi-old")).toBeInTheDocument();
    expect(listRegulatoryCircularsMock).toHaveBeenCalledTimes(1);

    listRegulatoryCircularsMock.mockClear();
    await user.type(screen.getByTestId("circular-search-input"), "Wilful");
    await vi.waitFor(() => {
      expect(listRegulatoryCircularsMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Wilful" }),
      );
    });
  });
});
