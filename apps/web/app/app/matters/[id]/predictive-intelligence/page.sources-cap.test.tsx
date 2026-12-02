import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const { fetchPredictiveIntelligenceMock } = vi.hoisted(() => ({
  fetchPredictiveIntelligenceMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchPredictiveIntelligence: fetchPredictiveIntelligenceMock,
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m-1" }) }));

import PredictiveIntelligencePage from "@/app/app/matters/[id]/predictive-intelligence/page";

// Copied from page.test.tsx; only the calibrated signal's evidence changes below.
const SUPPORTED_RESPONSE = {
  matter_id: "m-1",
  mode: "predictive" as const,
  tenant_policy_enabled: true,
  generated_at: "2026-05-11T06:30:00Z",
  run_id: "run-1",
  bench_summary: {
    matter_id: "m-1",
    bench_judge_ids: ["j-1"],
    evidence_quality: "thin",
    disclaimer:
      "Predictive intelligence is statistical decision support based on indexed sources only, not legal advice.",
    signals: [
      {
        signal_type: "interim_relief_likelihood",
        label: "Interim relief likelihood",
        status: "supported" as const,
        estimate_label: "higher historical positive source-label band",
        sample_size: 7,
        confidence: {
          label: "low" as const,
          sample_size: 7,
          confidence_band_low: 0.17,
          confidence_band_high: 0.64,
          method: "classified_source_outcome_frequency_wilson_95",
          limitations: ["Source-frequency band only."],
        },
        evidence: [
          {
            id: "e-1",
            source_type: "authority_document",
            source_id: "auth-1",
            title: "Alpha v Beta",
            source_reference: "2026 TEST 1",
            excerpt: "The court granted interim relief on source-backed grounds.",
            source_date: "2026-01-03",
            weight: 1,
          },
          {
            id: "e-2",
            source_type: "matter_court_order",
            source_id: "order-1",
            title: "Interim order",
            source_reference: "fixture:order",
            excerpt: "Interim order recorded from the matter file.",
            source_date: "2026-01-04",
            weight: 1,
          },
        ],
        features: [
          {
            feature_key: "classified_outcome_distribution",
            label: "Classified outcome distribution",
            direction: "supports" as const,
            weight: 1,
            explanation:
              "Stored classifications were grouped by source-backed outcome labels.",
            evidence_ids: ["e-1"],
          },
        ],
        missing_data: [],
        limitation_note:
          "This signal reflects only the indexed source sample available to CaseOps.",
        human_review_required: true,
        decision_support_label: "decision support, not legal advice",
        disclaimer:
          "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
      },
      {
        signal_type: "stay_likelihood",
        label: "Stay likelihood",
        status: "insufficient_evidence" as const,
        estimate_label: null,
        sample_size: 2,
        confidence: {
          label: "insufficient" as const,
          sample_size: 2,
          confidence_band_low: null,
          confidence_band_high: null,
          method: "insufficient_source_sample",
          limitations: ["Minimum sample size is 5."],
        },
        evidence: [],
        features: [],
        missing_data: ["At least five source-linked stay classifications."],
        limitation_note:
          "This signal reflects only the indexed source sample available to CaseOps.",
        human_review_required: true,
        decision_support_label: "decision support, not legal advice",
        disclaimer:
          "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
      },
    ],
  },
  bench_context: {
    matter_id: "m-1",
    status: "supported" as const,
    scope: {
      court_name: "High Court of Delhi",
      forum_level: "high_court",
      bench_name: "Justice Source",
      judge_ids: ["j-1"],
      judge_names: ["Justice Source"],
      matter_type: "Commercial",
      year_start: 2024,
      year_end: 2026,
    },
    sample_size: 7,
    evidence_quality: "thin",
    confidence: {
      label: "low" as const,
      sample_size: 7,
      confidence_band_low: 0.17,
      confidence_band_high: 0.64,
      method: "classified_source_outcome_frequency_wilson_95",
      limitations: ["Source-frequency band only."],
    },
    observed_distribution: [
      {
        signal_type: "bench_party_side_tendency",
        label: "Bench/party-side tendency",
        sample_size: 7,
        positive_count: 4,
        negative_count: 2,
        neutral_count: 1,
        year_start: 2024,
        year_end: 2026,
      },
    ],
    evidence: [
      {
        id: "bench-e-1",
        source_type: "authority_document",
        source_id: "auth-1",
        title: "Alpha v Beta",
        source_reference: "2026 TEST 1",
        excerpt: "Bench context is traceable to indexed source evidence.",
        source_date: "2026-01-03",
        weight: 1,
      },
    ],
    missing_data: [],
    limitation_note:
      "Bench context is derived from indexed source classifications and cited judgments/orders.",
    human_review_required: true,
    decision_support_label: "decision support, not legal advice",
    disclaimer:
      "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
  },
  calibrated_signals: [
    {
      signal_type: "interim_relief_likelihood",
      label: "Interim relief likelihood",
      status: "supported" as const,
      scope: {
        scope_type: "judge",
        scope_key: "judge:j-1|signal:interim_relief_likelihood",
        court_name: "High Court of Delhi",
        forum_level: "high_court",
        judge_id: "j-1",
        matter_type: "Commercial",
        party_side: null,
        year_start: 2024,
        year_end: 2026,
      },
      sample_size: 7,
      observed_rate: 0.57,
      positive_count: 4,
      negative_count: 2,
      neutral_count: 1,
      confidence: {
        label: "low" as const,
        sample_size: 7,
        confidence_band_low: 0.17,
        confidence_band_high: 0.64,
        method: "calibrated_classified_source_frequency_wilson_95",
        limitations: ["Observed rates are historical indexed-source distributions only."],
      },
      calibration_level: "low" as const,
      evidence_quality: "thin",
      evidence: [
        {
          id: "cal-e-1",
          source_type: "authority_document",
          source_id: "auth-1",
          title: "Alpha v Beta",
          source_reference: "2026 TEST 1",
          excerpt: "The court granted interim relief on source-backed grounds.",
          source_date: "2026-01-03",
          weight: 1,
        },
      ],
      missing_data: [],
      limitation_note:
        "Calibrated signal is an observed historical pattern for source-backed decision support, not legal advice.",
      aggregate_snapshot_id: "snap-1",
      generated_at: "2026-05-11T06:00:00Z",
      human_review_required: true,
      decision_support_label: "decision support, not legal advice",
      disclaimer:
        "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
    },
  ],
  matter_risk_summary: {
    matter_id: "m-1",
    status: "supported" as const,
    risk_band: "mixed source-context band",
    confidence: {
      label: "low" as const,
      sample_size: 7,
      confidence_band_low: 0.17,
      confidence_band_high: 0.64,
      method: "classified_source_outcome_frequency_wilson_95",
      limitations: [],
    },
    signals: [],
    features: [
      {
        feature_key: "classified_outcome_distribution",
        label: "Classified outcome distribution",
        direction: "neutral" as const,
        weight: 1,
        explanation: "The supporting and weakening labels are mixed.",
        evidence_ids: ["e-1"],
      },
    ],
    evidence: [
      {
        id: "risk-e-1",
        source_type: "authority_document",
        source_id: "auth-1",
        title: "Alpha v Beta",
        source_reference: "2026 TEST 1",
        excerpt: "Risk context is traceable to the source sample.",
        source_date: "2026-01-03",
        weight: 1,
      },
    ],
    missing_data: [],
    limitation_note:
      "This risk context reflects only the indexed source sample available to CaseOps.",
    human_review_required: true,
    decision_support_label: "decision support, not legal advice",
    disclaimer:
      "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
  },
  hearing_prep_scorecard: {
    matter_id: "m-1",
    status: "insufficient_evidence" as const,
    overall_band: null,
    confidence: {
      label: "insufficient" as const,
      sample_size: 0,
      confidence_band_low: null,
      confidence_band_high: null,
      method: "insufficient_source_sample",
      limitations: [],
    },
    observable_metrics: [
      {
        feature_key: "response_consistency",
        label: "Response consistency",
        direction: "unknown" as const,
        weight: 0,
        explanation: "Requires transcript turns to compare repeated answers.",
        evidence_ids: [],
      },
      {
        feature_key: "source_support_rate",
        label: "Source support rate",
        direction: "unknown" as const,
        weight: 0,
        explanation: "Requires answers linked to source material.",
        evidence_ids: [],
      },
    ],
    evidence: [],
    missing_data: ["No source-linked mock-hearing transcript turns are available."],
    prohibited_inferences: [
      "medical_or_mental_health_diagnosis",
      "personality_assessment",
    ],
    limitation_note: "Observable answer consistency only.",
    human_review_required: true,
    decision_support_label: "decision support, not legal advice",
    disclaimer:
      "Predictive intelligence is decision support based on indexed sources only, not legal advice.",
  },
  disclaimer:
    "Predictive intelligence is statistical decision support based on indexed sources only, not legal advice.",
};
// Cap (3) + 5: each calibrated signal listed three source links and hid the rest.
const EVIDENCE = Array.from({ length: 8 }, (_, index) => ({
  id: `cal-e-${index + 1}`,
  source_type: "authority_document",
  source_id: `auth-${index + 1}`,
  title: `Calibrated source ${String(index + 1).padStart(2, "0")}`,
  source_reference: `Calibrated source ${String(index + 1).padStart(2, "0")}`,
  excerpt: "Source-backed excerpt.",
  source_date: "2026-01-03",
  weight: 1,
}));

describe("PredictiveIntelligencePage calibrated signal sources", () => {
  it("states the source count and reaches every source link", async () => {
    fetchPredictiveIntelligenceMock.mockResolvedValue({
      ...SUPPORTED_RESPONSE,
      calibrated_signals: SUPPORTED_RESPONSE.calibrated_signals.map((signal) => ({
        ...signal,
        evidence: EVIDENCE,
      })),
    });
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PredictiveIntelligencePage />
      </QueryClientProvider>,
    );

    const row = within(
      await screen.findByTestId("predictive-calibrated-signal-interim_relief_likelihood"),
    );
    expect(row.getByText("Calibrated source 01")).toBeInTheDocument();
    expect(
      row.getByTestId("predictive-signal-sources-cap-interim_relief_likelihood-count"),
    ).toHaveTextContent("Showing 3 of 8 sources.");
    expect(row.queryByText("Calibrated source 04")).not.toBeInTheDocument();

    await user.click(row.getByRole("button", { name: "Show all 8" }));

    for (const item of EVIDENCE) expect(row.getByText(item.title)).toBeInTheDocument();
  });
});
