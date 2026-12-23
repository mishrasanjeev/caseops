import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getVaultDocumentDetailMock = vi.fn();
const fetchAuthorityDocumentViewMock = vi.fn();
const fetchStatuteSectionMock = vi.fn();
const fetchMatterAttachmentBlobMock = vi.fn();

vi.mock("@/lib/api/vaults-knowledge", () => ({
  getVaultDocumentDetail: (...args: unknown[]) =>
    getVaultDocumentDetailMock(...args),
}));

vi.mock("@/lib/api/endpoints-research", () => ({
  fetchAuthorityDocumentView: (...args: unknown[]) =>
    fetchAuthorityDocumentViewMock(...args),
  fetchStatuteSection: (...args: unknown[]) =>
    fetchStatuteSectionMock(...args),
}));

vi.mock("@/lib/api/endpoints-matters", () => ({
  fetchMatterAttachmentBlob: (...args: unknown[]) =>
    fetchMatterAttachmentBlobMock(...args),
}));

import {
  renderHighlightedLegalText,
  SourceVerificationDrawer,
} from "@/components/research/SourceVerificationDrawer";

function withQuery(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("SourceVerificationDrawer", () => {
  beforeEach(() => {
    getVaultDocumentDetailMock.mockReset();
    fetchAuthorityDocumentViewMock.mockReset();
    fetchStatuteSectionMock.mockReset();
    fetchMatterAttachmentBlobMock.mockReset();
  });

  it("jumps directly to the cited Vault document page, highlights the verbatim quote, and supports page navigation", async () => {
    getVaultDocumentDetailMock.mockResolvedValue({
      id: "doc-1",
      filename: "master-supply-agreement.pdf",
      page_count: 3,
      extracted_text: "",
      pages: [
        { page_number: 1, text: "Preamble and definitions.", char_start: 0, char_end: 25, headings: [] },
        {
          page_number: 2,
          text: "Clause 14.2 Change of Control: Either party may terminate upon 30 days written notice.",
          char_start: 26,
          char_end: 112,
          headings: [],
        },
        { page_number: 3, text: "Governing law: New Delhi.", char_start: 113, char_end: 138, headings: [] },
      ],
    });

    const onClose = vi.fn();
    render(
      withQuery(
        <SourceVerificationDrawer
          target={{
            kind: "vault_document",
            vaultId: "v-1",
            documentId: "doc-1",
            filename: "master-supply-agreement.pdf",
            pageNumber: 2,
            quote: "Either party may terminate upon 30 days written notice.",
            columnLabel: "Change of control",
          }}
          onClose={onClose}
        />,
      ),
    );

    expect(
      await screen.findByTestId("source-verification-page-indicator"),
    ).toHaveTextContent("Page 2 of 3");
    expect(screen.getByTestId("source-verification-highlight")).toHaveTextContent(
      "Either party may terminate upon 30 days written notice.",
    );
    expect(
      screen.getByTestId("source-verification-open-full-page"),
    ).toHaveAttribute("href", "/app/vaults?vault=v-1&doc=doc-1&page=2&view=full");
    expect(screen.getByTestId("source-verification-page-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("source-verification-scroll-body")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("source-verification-scroll-body")
        .contains(screen.getByTestId("source-verification-page-toolbar")),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByTestId("source-verification-page-indicator"),
    ).toHaveTextContent("Page 3 of 3");
    expect(
      screen.getByTestId("source-verification-open-full-page"),
    ).toHaveAttribute("href", "/app/vaults?vault=v-1&doc=doc-1&page=3&view=full");

    fireEvent.click(screen.getByTestId("source-verification-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("verifies cited authorities and provisional statute sections with caution notices", async () => {
    fetchAuthorityDocumentViewMock.mockResolvedValue({
      id: "auth-9",
      title: " Simplex Infrastructure Ltd. v. Union of India ",
      court_name: "Supreme Court of India",
      decision_date: "2018-12-05",
      neutral_citation: "2018 INSC 1142",
      case_reference: "(2019) 2 SCC 455",
      legal_review_status: "verified",
      text_state: "available",
      text_withheld_reason: null,
      summary: null,
      pages: [
        { page_number: 1, text: "Facts of the arbitration petition." },
        {
          page_number: 2,
          text: "The statutory period of three months plus thirty days is strict and non-extendable.",
        },
      ],
    });

    const { rerender } = render(
      withQuery(
        <SourceVerificationDrawer
          target={{
            kind: "authority",
            authorityId: "auth-9",
            quote: "three months plus thirty days is strict",
            returnHref: "/app/research?mode=answer&answer=a-1",
          }}
          onClose={() => {}}
        />,
      ),
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("source-verification-page-indicator"),
      ).toHaveTextContent("Page 2 of 2"),
    );
    expect(screen.getByTestId("source-verification-highlight")).toHaveTextContent(
      "three months plus thirty days is strict",
    );
    expect(
      screen.getByTestId("source-verification-open-full-page"),
    ).toHaveAttribute(
      "href",
      "/app/research/authorities/auth-9?from=%2Fapp%2Fresearch%3Fmode%3Danswer%26answer%3Da-1",
    );

    // Switch target to a provisional statute section
    fetchStatuteSectionMock.mockResolvedValue({
      statute: {
        id: "st-34",
        short_name: "Arbitration Act, 1996",
        long_name: "Arbitration and Conciliation Act, 1996",
      },
      section: {
        id: "sec-34",
        statute_id: "st-34",
        section_number: "34",
        section_label: "Application for setting aside arbitral award",
        section_text:
          "An application for setting aside may not be made after three months have elapsed.",
        is_provisional: true,
        verification_status: "unverified",
        legal_status: "in_force",
        quarantine_reason: null,
      },
      parent_section: null,
      child_sections: [],
    });

    rerender(
      withQuery(
        <SourceVerificationDrawer
          target={{
            kind: "statute_section",
            statuteId: "st-34",
            sectionNumber: "34",
            quote: "after three months have elapsed",
          }}
          onClose={() => {}}
        />,
      ),
    );

    expect(
      await screen.findByTestId("source-verification-statute-caution"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("source-verification-highlight"),
    ).toHaveTextContent("after three months have elapsed");
  });

  it("renders plain-text matter attachments and whitespace-normalized quote highlights", async () => {
    fetchMatterAttachmentBlobMock.mockResolvedValue(
      new Blob(["Affidavit paragraph 4:\nNotice was served on 12 May 2026."], {
        type: "text/plain",
      }),
    );

    render(
      withQuery(
        <SourceVerificationDrawer
          target={{
            kind: "matter_document",
            matterId: "m-5",
            attachmentId: "att-2",
            filename: "service-affidavit.txt",
            contentType: "text/plain",
            quote: "Affidavit paragraph 4: Notice was served",
          }}
          onClose={() => {}}
        />,
      ),
    );

    expect(
      await screen.findByTestId("source-verification-matter-text"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("source-verification-highlight")).toHaveTextContent(
      /Affidavit paragraph 4:\s+Notice was served/,
    );
    expect(renderHighlightedLegalText("Short text", "xy")).toBe("Short text");
  });
});
