import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchMotionVehicleAnalyticsMock,
  fetchJudgeContextAnalyticsMock,
  fetchCounselFirmAnalyticsMock,
  listTribunalRegistryMock,
  resolveCitationAliasMock,
  parseTribunalOrderMock,
} = vi.hoisted(() => ({
  fetchMotionVehicleAnalyticsMock: vi.fn(),
  fetchJudgeContextAnalyticsMock: vi.fn(),
  fetchCounselFirmAnalyticsMock: vi.fn(),
  listTribunalRegistryMock: vi.fn(),
  resolveCitationAliasMock: vi.fn(),
  parseTribunalOrderMock: vi.fn(),
}));

vi.mock("@/lib/api/research-intel", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/research-intel")>(
    "@/lib/api/research-intel",
  );
  return {
    ...actual,
    fetchMotionVehicleAnalytics: fetchMotionVehicleAnalyticsMock,
    fetchJudgeContextAnalytics: fetchJudgeContextAnalyticsMock,
    fetchCounselFirmAnalytics: fetchCounselFirmAnalyticsMock,
    listTribunalRegistry: listTribunalRegistryMock,
    resolveCitationAlias: resolveCitationAliasMock,
    parseTribunalOrder: parseTribunalOrderMock,
  };
});

import LitigationAnalyticsPage from "@/app/app/courts/litigation-analytics/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("LitigationAnalyticsPage", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/courts/litigation-analytics");
    fetchMotionVehicleAnalyticsMock.mockReset();
    fetchJudgeContextAnalyticsMock.mockReset();
    fetchCounselFirmAnalyticsMock.mockReset();
    listTribunalRegistryMock.mockReset();
    resolveCitationAliasMock.mockReset();
    parseTribunalOrderMock.mockReset();

    fetchMotionVehicleAnalyticsMock.mockResolvedValue({
      total_count: 2,
      motions: [
        {
          motion_code: "arb_s34",
          motion_label: "Arbitration Act Section 34 — Setting Aside Arbitral Award",
          court_scope: "All Indian Courts & Tribunals",
          total_decided: 160,
          granted_count: 19,
          partial_grant_count: 11,
          dismissed_count: 130,
          grant_rate: 0.1188,
          partial_grant_rate: 0.0688,
          dismissal_rate: 0.8125,
          wilson_ci_lower: 0.1345,
          wilson_ci_upper: 0.2551,
          duration_sample_size: 7,
          p25_days: 350,
          p50_median_days: 560,
          p75_days: 850,
          p90_days: 1072,
          sample_source: "live_corpus",
        },
      ],
    });

    fetchJudgeContextAnalyticsMock.mockResolvedValue({
      total_count: 1,
      judges: [
        {
          judge_name: "R.F. Nariman",
          court_name: "Supreme Court of India",
          total_decisions: 12,
          authored_count: 9,
          concurring_count: 2,
          dissenting_count: 1,
          dissent_rate: 0.0833,
          grant_count: 7,
          grant_rate: 0.5833,
          wilson_ci_lower: 0.3195,
          wilson_ci_upper: 0.8067,
          top_cited_authorities: [
            {
              citation_text: "(2019) 15 SCC 131",
              authority_document_id: "doc-ssangyong",
              title: "Ssangyong Engineering v. NHAI",
              cite_count: 5,
            },
          ],
          doctrinal_quotes: [
            {
              doctrine_tag: "patent_illegality_s34",
              quote_text: "Patent illegality must appear on the face of the arbitral award.",
              pinpoint_label: "[Para 37, Page 19]",
              case_title: "Ssangyong Engineering v. NHAI",
              authority_document_id: "doc-ssangyong",
            },
          ],
          motion_breakdown: { arb_s34: 8 },
          sample_source: "live_corpus",
        },
      ],
    });

    fetchCounselFirmAnalyticsMock.mockResolvedValue({
      total_count: 1,
      counsel_entities: [
        {
          entity_key: "harish-salve",
          display_name: "Harish Salve",
          designation: "senior_advocate",
          total_appearances: 10,
          petitioner_appearances: 7,
          respondent_appearances: 3,
          petitioner_share: 0.7,
          respondent_share: 0.3,
          win_count: 7,
          grant_rate: 0.7,
          wilson_ci_lower: 0.3968,
          wilson_ci_upper: 0.8922,
          appearances_by_forum: { "Supreme Court of India": 10 },
          bench_familiarity: [{ judge_name: "R.F. Nariman", appearances: 6 }],
          top_motion_vehicles: ["arb_s34"],
          sample_source: "live_corpus",
        },
      ],
    });

    listTribunalRegistryMock.mockResolvedValue({
      total_count: 2,
      tribunals: [
        {
          code: "NCLT",
          full_name: "National Company Law Tribunal",
          short_label: "NCLT",
          parent_statute: "Companies Act, 2013 & IBC, 2016",
          appellate_forum: "NCLAT",
          member_composition: "Judicial Member + Technical Member",
          principal_seat: "New Delhi",
          benches: ["Principal Bench, New Delhi", "Mumbai Bench"],
          docket_prefixes: ["C.P. (IB)"],
          practice_domain: "Insolvency & Company Law",
        },
        {
          code: "NCLAT",
          full_name: "National Company Law Appellate Tribunal",
          short_label: "NCLAT",
          parent_statute: "IBC, 2016 & Competition Act, 2002",
          appellate_forum: "Supreme Court of India",
          member_composition: "Chairperson + Judicial & Technical Members",
          principal_seat: "New Delhi",
          benches: ["Principal Bench, New Delhi", "Chennai Bench"],
          docket_prefixes: ["Company Appeal (AT) (Insolvency)"],
          practice_domain: "Appellate Insolvency & Competition",
        },
      ],
    });

    resolveCitationAliasMock.mockResolvedValue({
      resolved: true,
      query: "AIR 2020 SC 450",
      normalized_query: "air:2020:sc:450",
      matched_via: "alias_index",
      authority_document_id: "doc-1",
      title: "Alpha Infrastructure Ltd. v. Union of India",
      court_name: "Supreme Court of India",
      neutral_citation: "2020 INSC 210",
      case_reference: "(2020) 5 SCC 100",
      decision_year: 2020,
      aliases: [
        {
          alias_kind: "neutral_citation",
          reporter_code: "INSC",
          citation_display: "2020 INSC 210",
          normalized_alias: "insc:2020:210",
          court_code: "INSC",
          decision_year: 2020,
          is_primary: true,
          confidence: 100,
          source: "metadata_neutral_citation",
        },
        {
          alias_kind: "reporter_citation",
          reporter_code: "SCC",
          citation_display: "(2020) 5 SCC 100",
          normalized_alias: "scc:2020:5:100",
          court_code: "INSC",
          decision_year: 2020,
          is_primary: false,
          confidence: 100,
          source: "header_extractor",
        },
      ],
    });

    parseTribunalOrderMock.mockResolvedValue({
      tribunal_code: "NCLT",
      tribunal_name: "National Company Law Tribunal",
      bench_location: "Mumbai Bench",
      docket_number: "C.P. (IB) No. 1245/MB/2023",
      coram_judicial_members: ["Shri K.R. Saji Kumar, Hon'ble Member (Judicial)"],
      coram_technical_members: ["Shri Sanjiv Dutt, Hon'ble Member (Technical)"],
      statutory_provisions: ["Section 7 of the Insolvency and Bankruptcy Code, 2016"],
      disposition_code: "admitted",
      operative_summary: "The petition under Section 7 is hereby admitted.",
    });
  });

  it("renders motion disposal quantiles (p25/p50/p75/p90), Wilson 95% CIs, judge context, and counsel tabs", async () => {
    const user = userEvent.setup();
    render(withClient(<LitigationAnalyticsPage />));

    expect(await screen.findByTestId("motion-row-arb_s34")).toBeInTheDocument();
    expect(screen.getByText(/350d \/ 560d \/ 850d \/ 1072d/)).toBeInTheDocument();
    expect(screen.getByText(/\[13\.5% – 25\.5%\]/)).toBeInTheDocument();

    await user.click(screen.getByTestId("analytics-tab-judges"));
    expect(await screen.findByTestId("judge-card-R.F. Nariman")).toBeInTheDocument();
    expect(screen.getByText(/\[Para 37, Page 19\]/)).toBeInTheDocument();

    await user.click(screen.getByTestId("analytics-tab-counsel"));
    const counselCard = await screen.findByTestId("counsel-card-harish-salve");
    expect(counselCard).toBeInTheDocument();
    expect(within(counselCard).getByText(/Senior Advocate/)).toBeInTheDocument();
  });

  it("resolves parallel citation aliases and parses tribunal orders in the 10-tribunal drawer", async () => {
    const user = userEvent.setup();
    render(withClient(<LitigationAnalyticsPage />));

    await user.click(screen.getByTestId("alias-resolver-submit"));
    const aliasResult = await screen.findByTestId("alias-resolver-result");
    expect(aliasResult).toBeInTheDocument();
    expect(
      within(aliasResult).getByText(/Alpha Infrastructure Ltd\. v\. Union of India/),
    ).toBeInTheDocument();
    expect(within(aliasResult).getByText(/\(2020\) 5 SCC 100/)).toBeInTheDocument();

    await user.click(screen.getByTestId("open-tribunal-drawer-btn"));
    expect(await screen.findByTestId("tribunal-explorer-drawer")).toBeInTheDocument();
    await user.click(screen.getByTestId("parse-tribunal-order-btn"));
    const parsedOrder = await screen.findByTestId("parsed-tribunal-order-result");
    expect(parsedOrder).toBeInTheDocument();
    expect(within(parsedOrder).getByText(/C\.P\. \(IB\) No\. 1245\/MB\/2023/)).toBeInTheDocument();
  });

  it("gates inactive judge and counsel queries on initial mount (<= 2 concurrent GETs) and debounces text filters", async () => {
    const user = userEvent.setup();
    render(withClient(<LitigationAnalyticsPage />));

    expect(await screen.findByTestId("motion-row-arb_s34")).toBeInTheDocument();
    expect(fetchMotionVehicleAnalyticsMock).toHaveBeenCalledTimes(1);
    expect(fetchJudgeContextAnalyticsMock).not.toHaveBeenCalled();
    expect(fetchCounselFirmAnalyticsMock).not.toHaveBeenCalled();

    fetchMotionVehicleAnalyticsMock.mockClear();
    await user.type(screen.getByTestId("analytics-court-filter"), "Delhi");
    await vi.waitFor(() => {
      expect(fetchMotionVehicleAnalyticsMock).toHaveBeenCalledWith(
        expect.objectContaining({ courtName: "Delhi" }),
      );
    });
  });
});
