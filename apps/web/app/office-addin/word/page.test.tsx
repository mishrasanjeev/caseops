import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchManifest: vi.fn(),
  runReview: vi.fn(),
  runCitations: vi.fn(),
  runProofread: vi.fn(),
  saveBlob: vi.fn(),
}));

vi.mock("@/lib/api/workflows-office-dms", () => ({
  fetchOfficeAddinManifestXml: mocks.fetchManifest,
  runWordPlaybookReview: mocks.runReview,
  runWordCitationVerify: mocks.runCitations,
  runWordProofread: mocks.runProofread,
}));

vi.mock("@/lib/download", () => ({
  saveBlob: mocks.saveBlob,
}));

import CaseOpsWordTaskpanePage from "./page";

describe("CaseOpsWordTaskpanePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchManifest.mockResolvedValue("<OfficeApp />");
    mocks.runReview.mockResolvedValue({
      contract_type: "msa",
      party_stance: "customer",
      risk_score: 60,
      total_findings: 1,
      findings: [
        {
          clause_id: "limitation_of_liability",
          clause_heading: "Limitation of Liability & Super-Cap",
          severity: "high",
          original_excerpt: "Vendor shall have unlimited liability for all consequential damages.",
          replacement_text: "Aggregate liability capped at 12 months fees.",
          rationale: "Contract Act s.73 foreseeability guardrail.",
          ooxml_tracked_change: "<pkg:package />",
        },
      ],
      combined_package_ooxml: "<pkg:package />",
    });
    mocks.runCitations.mockResolvedValue({
      total_checked: 1,
      badge_counts: { repealed_code_caution: 1 },
      items: [
        {
          item_id: "stat_1",
          kind: "statute_reference",
          raw_reference: "Section 420 IPC",
          badge: "repealed_code_caution",
          crosswalk_replacement: "BNS Section 318(4)",
          detail: "Crosswalk maps IPC 420 to BNS Section 318(4).",
        },
      ],
    });
    mocks.runProofread.mockResolvedValue({
      total_issues: 2,
      defined_terms_found: ["Agreement"],
      section_numbers_found: ["1", "1.1", "14.1"],
      issues: [
        {
          issue_id: "broken_xref_1",
          category: "broken_cross_reference",
          severity: "high",
          token: "Clause 14.3",
          message: "Clause 14.3 does not exist.",
          suggested_fix: "Clause 14.1",
        },
        {
          issue_id: "date_fmt_1",
          category: "ambiguous_date_format",
          severity: "high",
          token: "12/25/2026",
          message: "US MM/DD/YYYY date detected.",
          suggested_fix: "25-12-2026",
        },
      ],
      auto_corrected_preview: "Corrected 25-12-2026 and Clause 14.1.",
    });
  });

  it("runs Word playbook OOXML review, citation crosswalk verification, proofreader, and manifest download", async () => {
    const user = userEvent.setup();
    render(<CaseOpsWordTaskpanePage />);

    await user.click(screen.getByTestId("download-word-manifest"));
    await waitFor(() => {
      expect(mocks.fetchManifest).toHaveBeenCalledTimes(1);
      expect(mocks.saveBlob).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByTestId("run-word-review-btn"));
    expect(await screen.findByTestId("word-redline-findings")).toBeInTheDocument();
    expect(
      screen.getByText("Limitation of Liability & Super-Cap"),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("word-tab-citations"));
    await user.click(screen.getByTestId("run-word-citations-btn"));
    expect(
      await screen.findByText("Crosswalk: BNS Section 318(4)"),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("word-tab-proofread"));
    await user.click(screen.getByTestId("run-word-proofread-btn"));
    expect(await screen.findByText("Clause 14.3")).toBeInTheDocument();
    expect(screen.getByText(/25-12-2026/)).toBeInTheDocument();
  });

  it("syncs active Word selection via Office.js and replaces only the matched clause range rather than document.body", async () => {
    const user = userEvent.setup();
    const rangeInsertOoxml = vi.fn();
    const bodyInsertOoxml = vi.fn();
    (window as unknown as { Word?: unknown }).Word = {
      InsertLocation: { replace: "Replace" },
      run: async (
        cb: (ctx: {
          document: {
            getSelection: () => { text: string; load: () => void };
            body: {
              text: string;
              load: () => void;
              insertOoxml: typeof bodyInsertOoxml;
              search: () => {
                items: Array<{ insertOoxml: typeof rangeInsertOoxml }>;
                load: () => void;
              };
            };
          };
          sync: () => Promise<void>;
        }) => Promise<void>,
      ) => {
        await cb({
          document: {
            getSelection: () => ({
              text: "Vendor shall have unlimited liability for all consequential damages.",
              load: () => {},
            }),
            body: {
              text: "Full MSA document body.",
              load: () => {},
              insertOoxml: bodyInsertOoxml,
              search: () => ({
                items: [{ insertOoxml: rangeInsertOoxml }],
                load: () => {},
              }),
            },
          },
          sync: async () => {},
        });
      },
    };

    try {
      render(<CaseOpsWordTaskpanePage />);

      await waitFor(() => {
        expect(screen.getByLabelText("Contract or brief text")).toHaveValue(
          "Vendor shall have unlimited liability for all consequential damages.",
        );
      });

      await user.click(screen.getByTestId("run-word-review-btn"));
      const insertBtn = await screen.findByTestId(
        "insert-ooxml-limitation_of_liability",
      );
      await user.click(insertBtn);

      await waitFor(() => {
        expect(rangeInsertOoxml).toHaveBeenCalledWith(
          "<pkg:package />",
          "Replace",
        );
      });
      expect(bodyInsertOoxml).not.toHaveBeenCalled();
    } finally {
      delete (window as unknown as { Word?: unknown }).Word;
    }
  });
});
