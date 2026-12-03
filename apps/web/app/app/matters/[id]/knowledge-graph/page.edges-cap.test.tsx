import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const { fetchLegalKnowledgeGraphMock } = vi.hoisted(() => ({
  fetchLegalKnowledgeGraphMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchLegalKnowledgeGraph: fetchLegalKnowledgeGraphMock,
  materializeLegalKnowledgeGraph: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m-1" }) }));

import LegalKnowledgeGraphPage from "@/app/app/matters/[id]/knowledge-graph/page";

// Cap (12) + 5: the Relationships card showed twelve edges and said nothing.
const EDGES = Array.from({ length: 17 }, (_, index) => ({
  id: `edge-${index + 1}`,
  edge_type: "derived_from" as const,
  label: `Relationship ${String(index + 1).padStart(2, "0")}`,
  from_node_id: "node-matter",
  to_node_id: "node-matter",
  source_type: "matter" as const,
  source_id: "m-1",
  source_quote: null,
  confidence_label: null,
  limitation_note: "Source-backed relationship.",
  created_at: "2026-05-12T09:30:00Z",
}));

describe("LegalKnowledgeGraphPage relationships", () => {
  it("states the relationship count and reaches every relationship", async () => {
    fetchLegalKnowledgeGraphMock.mockResolvedValue({
      matter_id: "m-1",
      generated_at: "2026-05-12T09:30:00Z",
      run_id: "run-1",
      disclaimer: "Legal knowledge graph materialization is source-backed decision support, not legal advice.",
      limitation_note: "Matter-scoped graph.",
      summary: {
        status: "completed" as const,
        source_record_count: 1,
        node_count: 1,
        edge_count: EDGES.length,
        by_node_type: { matter: 1 },
        by_edge_type: { derived_from: EDGES.length },
        missing_data: [],
      },
      nodes: [
        {
          id: "node-matter",
          node_key: "matter:m-1",
          node_type: "matter" as const,
          label: "Acme v Beta",
          description: "Matter root",
          source_type: "matter" as const,
          source_id: "m-1",
          source_quote: null,
          confidence_label: null,
          review_status: null,
          limitation_note: "Matter root node.",
          created_at: "2026-05-12T09:30:00Z",
        },
      ],
      edges: EDGES,
    });
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LegalKnowledgeGraphPage />
      </QueryClientProvider>,
    );

    const card = within(await screen.findByTestId("legal-knowledge-graph-edges"));
    expect(card.getByText("Relationship 01")).toBeInTheDocument();
    expect(card.getByTestId("legal-knowledge-graph-edges-cap-count")).toHaveTextContent(
      "Showing 12 of 17 relationships.",
    );
    expect(card.queryByText("Relationship 13")).not.toBeInTheDocument();

    await user.click(card.getByRole("button", { name: "Show all 17" }));

    for (const edge of EDGES) expect(card.getByText(edge.label)).toBeInTheDocument();
  });
});
