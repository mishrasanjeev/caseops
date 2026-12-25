import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import fixtures from "../../../../../../../../tests/fixtures/statutes/structured-schedule-api.json";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchStatuteSectionMock } = vi.hoisted(() => ({
  fetchStatuteSectionMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchStatuteSection: fetchStatuteSectionMock,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({
    statute_id: "ipc-1860",
    section_number: "Section%20302",
  }),
}));

import StatuteSectionDetailPage from "@/app/app/statutes/[statute_id]/sections/[section_number]/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("StatuteSectionDetailPage", () => {
  beforeEach(() => {
    fetchStatuteSectionMock.mockReset();
  });

  it.each(["ndps-1985", "specific-relief-1963"] as const)("preserves every canonical source cell for %s", async (act) => {
    const fixture = fixtures[act];
    fetchStatuteSectionMock.mockResolvedValue(fixture);
    render(withClient(<StatuteSectionDetailPage />));
    const table = await screen.findByRole("table");
    const source = fixture.section.structured_tables[0];
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(source.columns);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(source.rows.length);
    for (const row of source.rows) {
      const actual = table.querySelector(`tr[data-source-serial="${row.serial}"]`)!;
      expect(Array.from(actual.children, (cell) => cell.textContent)).toEqual(row.cells);
    }
    fireEvent.click(screen.getByText("Published text transcription"));
    expect(screen.getByTestId("statute-section-text").textContent).toBe(fixture.section.section_text);
    expect(screen.queryByText(/Verified statutory text unavailable/)).not.toBeInTheDocument();
  });

  it.each(["ipc-1860", "iea-1872"] as const)("labels the verified historical edition of %s", async (act) => {
    fetchStatuteSectionMock.mockResolvedValue(fixtures[act]);
    render(withClient(<StatuteSectionDetailPage />));
    expect(await screen.findByText(/Historical repealed-law edition/)).toBeVisible();
    expect(screen.getByTestId("statute-section-text").textContent).toBe(fixtures[act].section.section_text);
  });

  it.each(["retired", "quarantined", "unverified"])("withholds stale source tables when %s", async (status) => {
    const fixture = structuredClone(fixtures["ndps-1985"]);
    fixture.section.verification_status = status;
    fetchStatuteSectionMock.mockResolvedValue(fixture);
    render(withClient(<StatuteSectionDetailPage />));
    expect(await screen.findByText(/Verified statutory text unavailable/)).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("statute-section-text")).not.toBeInTheDocument();
  });

  it("shows the exact quarantine reason and withholds the section", async () => {
    const fixture = fixtures["ndps-1985"];
    fetchStatuteSectionMock.mockResolvedValue({
      ...fixture,
      section: {
        ...fixture.section,
        verification_status: "quarantined",
        quarantine_reason: "Credible source conflict.",
      },
    });
    render(withClient(<StatuteSectionDetailPage />));

    const card = await screen.findByTestId("statute-section-text-card");
    expect(within(card).getByText("Quarantined. The text is withheld. Credible source conflict.")).toBeVisible();
    expect(within(card).getByText("Verified statutory text unavailable")).toBeVisible();
    expect(within(card).queryByTestId("statute-section-text")).not.toBeInTheDocument();
  });

  it("renders bare text when present", async () => {
    fetchStatuteSectionMock.mockResolvedValue({
      statute: {
        id: "ipc-1860",
        short_name: "IPC",
        long_name: "Indian Penal Code, 1860",
        enacted_year: 1860,
        jurisdiction: "india",
        source_url: "https://indiacode.gov.in/handle/123456789/488475",
      },
      section: {
        id: "sec-302",
        statute_id: "ipc-1860",
        section_number: "Section 302",
        section_label: "Punishment for murder",
        section_text:
          "Whoever commits murder shall be punished with death, or imprisonment for life, and shall also be liable to fine.",
        verification_status: "verified_official",
        source_publisher: "India Code",
        source_version: 2,
        source_sha256: "a".repeat(64),
        source_action: {
          state: "available",
          label: "Open source",
          open_url: "/api/source-actions/open?url=official",
          source_reference: "https://indiacode.gov.in/handle/123456789/488475",
          reason: null,
          opens_new_tab: true,
        },
        section_url: "https://indiacode.gov.in/handle/123456789/488475",
        parent_section_id: null,
        ordinal: 6,
      },
      parent_section: null,
      child_sections: [],
    });
    render(withClient(<StatuteSectionDetailPage />));
    const heading = await screen.findByRole("heading", {
      name: /Section 302/i,
    });
    expect(heading).toBeInTheDocument();
    expect(screen.getByTestId("statute-section-text")).toHaveTextContent(
      /Whoever commits murder/i,
    );
  });

  it("withholds unverified text even if an older response includes it", async () => {
    fetchStatuteSectionMock.mockResolvedValue({
      statute: {
        id: "ipc-1860",
        short_name: "IPC",
        long_name: "Indian Penal Code, 1860",
      },
      section: {
        id: "sec-302",
        statute_id: "ipc-1860",
        section_number: "Section 302",
        section_label: "Punishment for murder",
        section_text: "Unverified legacy cache text must not render.",
        verification_status: "unverified",
        source_version: 1,
        source_action: {
          state: "unverified",
          label: "Open source",
          open_url: null,
          source_reference: null,
          reason: "Curator verification required.",
          opens_new_tab: true,
        },
        section_url: null,
        parent_section_id: null,
        ordinal: 6,
      },
      parent_section: null,
      child_sections: [],
    });
    render(withClient(<StatuteSectionDetailPage />));
    expect(await screen.findByText(/Verified statutory text unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/Unverified legacy cache text/)).not.toBeInTheDocument();
  });

  it("shows empty state when section_text is null", async () => {
    fetchStatuteSectionMock.mockResolvedValue({
      statute: {
        id: "ipc-1860",
        short_name: "IPC",
        long_name: "Indian Penal Code, 1860",
        enacted_year: 1860,
        jurisdiction: "india",
        source_url: "https://indiacode.gov.in/handle/123456789/488475",
      },
      section: {
        id: "sec-302",
        statute_id: "ipc-1860",
        section_number: "Section 302",
        section_label: "Punishment for murder",
        section_text: null,
        section_url: "https://indiacode.gov.in/handle/123456789/488475",
        parent_section_id: null,
        ordinal: 6,
      },
      parent_section: null,
      child_sections: [],
    });
    render(withClient(<StatuteSectionDetailPage />));
    expect(
      await screen.findByText(/Verified statutory text unavailable/i),
    ).toBeInTheDocument();
  });

  it("renders statutory text in a 72ch serif <div> and loads Previous/Next section links only after section data resolves (concurrency 1)", async () => {
    const endpointsResearch = await import("@/lib/api/endpoints-research");
    let releaseSection!: (val: unknown) => void;
    fetchStatuteSectionMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseSection = resolve;
        }),
    );
    const listSectionsSpy = vi
      .spyOn(endpointsResearch, "listStatuteSections")
      .mockResolvedValue({
        statute: {
          id: "ipc-1860",
          short_name: "IPC",
          long_name: "Indian Penal Code, 1860",
          enacted_year: 1860,
          jurisdiction: "india",
          source_url: null,
          legal_status: "repealed",
          verification_status: "verified_official",
          section_count: 3,
          catalog_section_count: 3,
        },
        sections: [
          { id: "sec-300", statute_id: "ipc-1860", section_number: "Section 300", section_label: "Murder" },
          { id: "sec-302", statute_id: "ipc-1860", section_number: "Section 302", section_label: "Punishment for murder" },
          { id: "sec-304", statute_id: "ipc-1860", section_number: "Section 304", section_label: "Culpable homicide" },
        ] as Awaited<ReturnType<typeof endpointsResearch.listStatuteSections>>["sections"],
        catalog_sections: [],
        verified_section_count: 3,
        catalog_section_count: 3,
        total_count: 3,
      } as unknown as Awaited<ReturnType<typeof endpointsResearch.listStatuteSections>>);

    try {
      render(withClient(<StatuteSectionDetailPage />));
      // Initial mount concurrency stays 1: listStatuteSections is gated until fetchStatuteSection resolves
      expect(fetchStatuteSectionMock).toHaveBeenCalledTimes(1);
      expect(listSectionsSpy).not.toHaveBeenCalled();

      releaseSection({
        statute: {
          id: "ipc-1860",
          short_name: "IPC",
          long_name: "Indian Penal Code, 1860",
        },
        section: {
          id: "sec-302",
          statute_id: "ipc-1860",
          section_number: "Section 302",
          section_label: "Punishment for murder",
          section_text: "Whoever commits murder shall be punished with death.",
          verification_status: "verified_official",
          source_version: 1,
          source_action: {
            state: "available",
            label: "Open source",
            open_url: "/api/source-actions/open?url=official",
            source_reference: "https://indiacode.gov.in",
            reason: null,
            opens_new_tab: true,
          },
          section_url: null,
          parent_section_id: null,
          ordinal: 2,
        },
        parent_section: null,
        child_sections: [],
      });

      const textEl = await screen.findByTestId("statute-section-text");
      expect(textEl.tagName).toBe("DIV");
      expect(textEl).toHaveClass(
        "max-w-[72ch]",
        "whitespace-pre-line",
        "text-base",
        "leading-[1.7]",
      );
      expect(textEl.className).not.toMatch(/font-serif/);

      const prevLink = await screen.findByTestId("statute-section-prev");
      const nextLink = screen.getByTestId("statute-section-next");
      expect(prevLink).toHaveAttribute(
        "href",
        "/app/statutes/ipc-1860/sections/Section%20300",
      );
      expect(nextLink).toHaveAttribute(
        "href",
        "/app/statutes/ipc-1860/sections/Section%20304",
      );
    } finally {
      listSectionsSpy.mockRestore();
    }
  });
});
