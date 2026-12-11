import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMatterTimelineMock, workspaceData } = vi.hoisted(() => ({
  fetchMatterTimelineMock: vi.fn(),
  workspaceData: {
    current: {
      matter: { id: "m1", matter_code: "X", title: "T", status: "active" },
      hearings: [
        {
          id: "h-upcoming",
          hearing_on: "2028-06-10",
          purpose: "Arguments",
          status: "scheduled",
          forum_name: "Delhi High Court",
        },
        {
          id: "h-completed",
          hearing_on: "2026-05-01",
          purpose: "Interim hearing",
          status: "completed",
          outcome_note: "Stay continued.",
        },
        {
          id: "h-cancelled",
          hearing_on: "2026-05-15",
          purpose: "Cancelled mention",
          status: "cancelled",
          outcome_note: "Removed from board.",
        },
      ],
      attachments: [],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown,
  },
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterTimeline: fetchMatterTimelineMock,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceData.current }),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m1" }),
}));

import MatterTimelinePage from "@/app/app/matters/[id]/timeline/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("MatterTimelinePage", () => {
  beforeEach(() => {
    fetchMatterTimelineMock.mockReset();
    fetchMatterTimelineMock.mockResolvedValue({
      matter_id: "m1",
      sort: "asc",
      generated_at: "2026-05-05T00:00:00Z",
      next_cursor: null,
      items: [
        {
          id: "court_order:o1",
          event_type: "court_order",
          event_date: "2026-05-03",
          title: "Interim stay granted",
          summary: "Stay granted until next listing.",
          source_type: "matter_court_order",
          source_id: "o1",
          badges: ["interim", "stay:granted"],
          links: { matter: "/app/matters/m1", document: "/app/matters/m1/documents/a1/view" },
          order_kind: "interim_order",
          is_interim_order: true,
          stay_status: "granted",
          linked_attachment_id: "a1",
          metadata: { bench_name: "Division Bench" },
        },
        {
          id: "ip_event:ipe1",
          event_type: "ip_event",
          event_date: "2026-05-05",
          title: "CASEOPS: filed to examined",
          summary: "Registry examination report received.",
          status: "confirmed",
          source_type: "ip_docket_event",
          source_id: "ipe1",
          badges: ["official_action", "litigation"],
          links: { matter: "/app/matters/m1", ip_docket: "/app/ip?docket=ip1" },
          metadata: { ip_docket_id: "ip1" },
        },
        {
          id: "document:a1",
          event_type: "document",
          event_date: "2026-05-04",
          title: "interim-order.pdf",
          summary: "application/pdf",
          status: "indexed",
          source_type: "matter_attachment",
          source_id: "a1",
          badges: ["indexed"],
          links: { matter: "/app/matters/m1", document: "/app/matters/m1/documents/a1/view" },
          metadata: {
            document_type: "order_judgment",
            lifecycle_stage: "orders",
            document_date: "2026-05-03",
            sequence_index: 40,
          },
        },
      ],
    });
  });

  it("B4-ADJ-15 reads timeline pages past the first and says when more exist", async () => {
    const event = (index: number) => ({
      id: `activity:${index}`,
      event_type: "activity",
      event_date: "2026-05-01",
      title: `Event ${index}`,
      summary: null,
      source_type: "matter_activity",
      source_id: `a${index}`,
      badges: [],
      links: {},
      metadata: {},
    });
    fetchMatterTimelineMock.mockImplementation(async ({ cursor }: { cursor?: string | null }) => ({
      matter_id: "m1",
      sort: "asc",
      generated_at: "2026-05-05T00:00:00Z",
      next_cursor: cursor ? null : "c2",
      items: cursor ? [event(201)] : [event(1), event(2)],
    }));
    render(withClient(<MatterTimelinePage />));
    expect(await screen.findByText("Showing the first 2 events in this order. More events exist.")).toBeVisible();
    expect(screen.queryByText("Event 201")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load more events" }));
    expect(await screen.findByText("Event 201")).toBeVisible();
    expect(screen.getByTestId("timeline-count")).toHaveTextContent("3 events.");
    expect(fetchMatterTimelineMock).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c2", limit: 200 }));
  });

  it("shows a failed timeline read with retry instead of an empty timeline", async () => {
    fetchMatterTimelineMock.mockRejectedValueOnce(new Error("Timeline service unavailable"));
    render(withClient(<MatterTimelinePage />));
    expect(await screen.findByText("Could not load the timeline")).toBeVisible();
    expect(screen.queryByText("No timeline events")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Interim stay granted")).toBeVisible();
  });

  it("renders hearing split, timeline rows, and stay/interim badges", async () => {
    render(withClient(<MatterTimelinePage />));

    expect(screen.getByText(/Upcoming hearings/i)).toBeInTheDocument();
    expect(screen.getByText(/Completed hearings/i)).toBeInTheDocument();
    expect(screen.getByText(/Cancelled hearings/i)).toBeInTheDocument();
    expect(screen.getByText("Arguments")).toBeInTheDocument();
    expect(screen.getByText("Interim hearing")).toBeInTheDocument();
    expect(screen.getByText("Cancelled mention")).toBeInTheDocument();
    expect(screen.getByText("Removed from board.")).toBeInTheDocument();
    expect(await screen.findByText("Interim stay granted")).toBeInTheDocument();
    expect(screen.getByText("Interim order")).toBeInTheDocument();
    expect(screen.getByText("Stay granted")).toBeInTheDocument();
    expect(screen.getAllByText("Linked document")[0]).toHaveAttribute(
      "href",
      "/app/matters/m1/documents/a1/view",
    );
    expect(screen.getByText("Order / judgment")).toBeInTheDocument();
    expect(screen.getByText("Orders")).toBeInTheDocument();
    expect(screen.getByText("Seq 40")).toBeInTheDocument();
    expect(screen.getByText("CASEOPS: filed to examined")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open IP record" })).toHaveAttribute(
      "href",
      "/app/ip?docket=ip1",
    );
  });

  it("requests latest-first sorting when the sort toggle changes", async () => {
    render(withClient(<MatterTimelinePage />));
    await waitFor(() =>
      expect(fetchMatterTimelineMock).toHaveBeenCalledWith(
        expect.objectContaining({ sort: "asc" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Latest first" }));

    await waitFor(() =>
      expect(fetchMatterTimelineMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "desc" }),
      ),
    );
  });

  it("BUG-017: auto-categorizes past non-cancelled hearings under Completed hearings with DD-MM-YYYY dates", async () => {
    const prev = workspaceData.current;
    workspaceData.current = {
      ...(prev as object),
      hearings: [
        {
          id: "h-past-open",
          hearing_on: "2024-02-14",
          purpose: "Past unclosed listing",
          status: "scheduled",
          forum_name: "Bombay High Court",
          judge_name: "Justice S. Rao",
        },
        {
          id: "h-cancelled-future",
          hearing_on: "2028-09-09",
          purpose: "Cancelled future mention",
          status: "cancelled",
          forum_name: "Bombay High Court",
        },
      ],
    };
    try {
      render(withClient(<MatterTimelinePage />));
      expect(screen.getByText("14-02-2024 - Bombay High Court · Justice S. Rao")).toBeInTheDocument();
      expect(screen.getByText("09-09-2028 - Bombay High Court")).toBeInTheDocument();
      expect(screen.getByText("No upcoming hearings.")).toBeInTheDocument();
      expect(screen.getByText("Past unclosed listing")).toBeInTheDocument();
      expect(screen.getByText("Cancelled future mention")).toBeInTheDocument();
    } finally {
      workspaceData.current = prev;
    }
  });
});
