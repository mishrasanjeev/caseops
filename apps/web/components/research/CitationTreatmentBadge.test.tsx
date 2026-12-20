import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { CitationTreatmentBadge } from "@/components/research/CitationTreatmentBadge";
import { CitationTreatmentPanel } from "@/components/research/CitationTreatmentPanel";
import type { AuthorityTreatmentSummary } from "@/lib/api/citation-treatments";
import type { CitationSignalColor } from "@/lib/citation-treatment";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("CitationTreatmentBadge", () => {
  const cases: Array<[CitationSignalColor, string, string]> = [
    ["red", "RED", "Overruled"],
    ["orange", "ORANGE", "Questioned"],
    ["yellow", "YELLOW", "Distinguished"],
    ["green", "GREEN", "Followed"],
    ["blue_a", "BLUE-A", "Explained"],
    ["blue_i", "BLUE-I", "Cited only"],
    ["grey", "GREY", "Not checked"],
    ["light_blue", "LIGHT BLUE", "No phrase exists"],
  ];

  it.each(cases)(
    "renders %s (%s) with paired colour dot and explicit text label '%s'",
    (color, expectedCode, expectedLabel) => {
      render(
        <CitationTreatmentBadge
          signalColor={color}
          label={expectedLabel}
          showCodePrefix
        />,
      );
      const badge = screen.getByTestId("citation-treatment-badge");
      expect(badge).toHaveAttribute("data-signal-color", color);
      expect(badge).toHaveAttribute("data-signal-code", expectedCode);
      expect(badge).toHaveTextContent(expectedCode);
      expect(badge).toHaveTextContent(expectedLabel);
    },
  );

  it("renders mixed treatment with component colour dots so positive never cancels adverse", () => {
    render(
      <CitationTreatmentBadge
        countsByTreatment={{ overruled: 1, followed: 3 }}
        count={4}
        showCodePrefix
      />,
    );
    const badge = screen.getByTestId("citation-treatment-badge");
    expect(badge).toHaveAttribute("data-signal-color", "mixed");
    expect(badge).toHaveTextContent("MIXED");
    expect(badge).toHaveTextContent("Mixed treatment");
    expect(badge).toHaveTextContent("4");
  });

  it("renders 9 distinct geometric shape icons across all 9 treatment signals", () => {
    const allNine: CitationSignalColor[] = [
      "red",
      "orange",
      "yellow",
      "green",
      "blue_a",
      "blue_i",
      "light_blue",
      "grey",
      "mixed",
    ];
    const observedShapes = new Set<string>();
    for (const color of allNine) {
      const { unmount } = render(<CitationTreatmentBadge signalColor={color} />);
      const shape = screen.getByTestId("citation-treatment-shape");
      const shapeName = shape.getAttribute("data-signal-shape") ?? "";
      expect(shapeName).not.toBe("");
      observedShapes.add(shapeName);
      unmount();
    }
    expect(observedShapes.size).toBe(9);
  });

  it("toggles an accessible detail popover with aria-expanded, Escape dismissal, and zero max-w-* or m[tby]-* classes", () => {
    const { container } = render(
      <CitationTreatmentBadge
        countsByTreatment={{ overruled: 1, followed: 2 }}
        count={3}
      />,
    );
    const trigger = screen.getByTestId("citation-treatment-badge");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("citation-treatment-popover")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const popover = screen.getByTestId("citation-treatment-popover");
    expect(popover).toHaveTextContent("MIXED · Mixed treatment");
    expect(popover).toHaveTextContent("Overruled: 1");
    expect(popover).toHaveTextContent("Followed: 2");

    const allClasses = [...container.querySelectorAll("[class]")].flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
    );
    expect(allClasses.filter((c) => c.startsWith("max-w-"))).toEqual([]);
    expect(allClasses.filter((c) => /^-?m[tby]-/.test(c))).toEqual([]);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("citation-treatment-popover")).not.toBeInTheDocument();
  });

  it("renders a safe in-app link when href is provided and offers signal info popover", () => {
    render(
      <CitationTreatmentBadge
        signalColor="red"
        label="Overruled"
        count={2}
        href="/app/research/authorities/auth-1#citation-treatment"
      />,
    );
    expect(
      screen.getByRole("link", { name: /Citation treatment: Overruled/ }),
    ).toHaveAttribute(
      "href",
      "/app/research/authorities/auth-1#citation-treatment",
    );
    const infoToggle = screen.getByTestId("citation-treatment-details-toggle");
    expect(infoToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(infoToggle);
    expect(infoToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("citation-treatment-popover")).toHaveTextContent("RED · Overruled");
  });
});

describe("CitationTreatmentPanel", () => {
  it("explains Grey 'Not checked' honestly without claiming good law", () => {
    const emptySummary: AuthorityTreatmentSummary = {
      authority_document_id: "auth-empty",
      total_incoming: 0,
      adverse_count: 0,
      has_adverse_treatment: false,
      worst_treatment: null,
      signal_color: "grey",
      signal_label: "Not checked",
      is_mixed: false,
      present_colors: [],
      counts_by_treatment: {},
      buckets: [],
      proposition_treatments: [],
      statutory_treatments: [],
    };
    render(
      withClient(
        <CitationTreatmentPanel
          authorityId="auth-empty"
          initialSummary={emptySummary}
        />,
      ),
    );
    expect(screen.getByTestId("citation-treatment-not-checked")).toHaveTextContent(
      "does not certify that this decision is good law",
    );
    expect(screen.getByTestId("citation-treatment-legend")).toBeInTheDocument();
  });

  it("displays mixed treatment, court/bench hierarchy separately, proposition scope, and statutory scope", () => {
    const summary: AuthorityTreatmentSummary = {
      authority_document_id: "auth-mixed",
      total_incoming: 2,
      adverse_count: 1,
      has_adverse_treatment: true,
      worst_treatment: "overruled",
      signal_color: "mixed",
      signal_label: "Mixed treatment",
      is_mixed: true,
      present_colors: ["red", "green"],
      counts_by_treatment: { overruled: 1, followed: 1 },
      buckets: [
        {
          treatment: "overruled",
          signal_color: "red",
          signal_label: "Overruled",
          count: 1,
          samples: [
            {
              citing_authority_document_id: "sc-bench-5",
              citing_title: "Constitution Bench v. Union of India",
              citing_neutral_citation: "2025 INSC 101",
              citation_text: "2020 INSC 500",
              treatment: "overruled",
              signal_color: "red",
              signal_label: "Overruled",
              confidence: 0.95,
              evidence_text: "overruled on the computation of interest",
              citing_court_name: "Supreme Court of India",
              citing_forum_level: "supreme_court",
              citing_bench_name: "5-Judge Bench",
              citing_bench_strength: 5,
              citing_decision_date: "2025-03-10",
              proposition_text: "Interest calculation on back wages",
              paragraph_ref: "14",
              statute_section_id: "sec-25f",
              statutory_outcome: "read_down",
            },
          ],
        },
        {
          treatment: "followed",
          signal_color: "green",
          signal_label: "Followed",
          count: 1,
          samples: [
            {
              citing_authority_document_id: "hc-bench-2",
              citing_title: "State Workers Union v. Apex Mills",
              citing_neutral_citation: "2024:DHC:900",
              citation_text: "2020 INSC 500",
              treatment: "followed",
              signal_color: "green",
              signal_label: "Followed",
              confidence: 0.85,
              evidence_text: "followed on mandatory notice pay",
              citing_court_name: "High Court of Delhi",
              citing_forum_level: "high_court",
              citing_bench_name: "Division Bench",
              citing_bench_strength: 2,
              citing_decision_date: "2024-08-20",
              proposition_text: "Mandatory notice pay before retrenchment",
              paragraph_ref: "9",
              statute_section_id: null,
              statutory_outcome: null,
            },
          ],
        },
      ],
      proposition_treatments: [
        {
          proposition_text: "Interest calculation on back wages",
          paragraph_ref: "14",
          signal_color: "red",
          signal_label: "Overruled",
          is_mixed: false,
          present_colors: ["red"],
          treatments: ["overruled"],
          citing_count: 1,
          sample_citing_authority_id: "sc-bench-5",
          sample_citing_title: "Constitution Bench v. Union of India",
        },
        {
          proposition_text: "Mandatory notice pay before retrenchment",
          paragraph_ref: "9",
          signal_color: "green",
          signal_label: "Followed",
          is_mixed: false,
          present_colors: ["green"],
          treatments: ["followed"],
          citing_count: 1,
          sample_citing_authority_id: "hc-bench-2",
          sample_citing_title: "State Workers Union v. Apex Mills",
        },
      ],
      statutory_treatments: [
        {
          statute_section_id: "sec-25f",
          statute_name: "Industrial Disputes Act, 1947",
          section_number: "Section 25F",
          statutory_outcome: "read_down",
          signal_color: "yellow",
          signal_label: "Read down",
          citing_count: 1,
          sample_citing_authority_id: "sc-bench-5",
          sample_citing_title: "Constitution Bench v. Union of India",
        },
      ],
    };

    render(
      withClient(
        <CitationTreatmentPanel
          authorityId="auth-mixed"
          initialSummary={summary}
        />,
      ),
    );

    expect(screen.getByTestId("citation-treatment-mixed-notice")).toHaveTextContent(
      "positive treatment never cancels adverse or cautionary treatment",
    );
    const hierarchies = screen.getAllByTestId("citation-citing-hierarchy");
    expect(hierarchies[0]).toHaveTextContent("Supreme Court · Supreme Court of India · 5-judge bench · 10-03-2025");
    expect(hierarchies[1]).toHaveTextContent("High Court · High Court of Delhi · 2-judge bench · 20-08-2024");

    const propsSection = screen.getByTestId("citation-proposition-treatments");
    expect(within(propsSection).getByText("Para 14")).toBeInTheDocument();
    expect(within(propsSection).getByText("Para 9")).toBeInTheDocument();

    const statutorySection = screen.getByTestId("citation-statutory-treatments");
    expect(statutorySection).toHaveTextContent("Section 25F, Industrial Disputes Act, 1947");
    expect(statutorySection).toHaveTextContent("Read down");
  });
});
