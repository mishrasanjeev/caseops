import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { path } = vi.hoisted(() => ({ path: { current: "/app/matters/m-1" } }));

vi.mock("next/navigation", () => ({
  usePathname: () => path.current,
}));

import { MatterCockpitNav } from "@/components/app/MatterCockpitNav";

const PRIMARY_TABS = [
  "Overview",
  "Hearings",
  "Documents",
  "Tasks",
  "Billing",
  "Insights",
  "Activity",
];

describe("MatterCockpitNav (R9 7-tab structure)", () => {
  beforeEach(() => {
    path.current = "/app/matters/m-1";
  });

  it("renders exactly 7 flat primary tabs with no More dropdown on Overview", () => {
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });
    const strip = within(nav).getByTestId("matter-tabs-primary");

    expect(within(strip).getAllByRole("link").map((link) => link.textContent)).toEqual(
      PRIMARY_TABS,
    );
    expect(within(strip).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).queryByTestId("matter-tabs-more")).toBeNull();
    expect(within(nav).queryByTestId("matter-tabs-sub")).toBeNull();
  });

  it("merges the 5 AI views under Insights with sentence-case labels and keeps every route reachable", () => {
    path.current = "/app/matters/m-1/strategy";
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    expect(screen.getByTestId("matter-tab-insights")).toHaveAttribute(
      "data-active",
      "true",
    );
    const sub = within(nav).getByTestId("matter-tabs-sub");
    expect(within(sub).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "AI recommendations",
      "Strategy plan",
      "Predictive intelligence",
      "Intelligence review",
      "Knowledge graph",
    ]);
    expect(within(sub).getByRole("link", { name: "Strategy plan" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(nav)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page"),
    ).toHaveLength(1);
    expect(within(sub).getByRole("link", { name: "AI recommendations" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/recommendations",
    );
    expect(within(sub).getByRole("link", { name: "Predictive intelligence" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/predictive-intelligence",
    );
    expect(within(sub).getByRole("link", { name: "Intelligence review" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/litigation-intelligence",
    );
    expect(within(sub).getByRole("link", { name: "Knowledge graph" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/knowledge-graph",
    );
  });

  it("merges Timeline, Notices, Communications, Outside counsel, and Matter audit under Activity", () => {
    path.current = "/app/matters/m-1/audit";
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    expect(screen.getByTestId("matter-tab-activity")).toHaveAttribute(
      "data-active",
      "true",
    );
    const sub = within(nav).getByTestId("matter-tabs-sub");
    expect(within(sub).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Timeline",
      "Notices",
      "Communications",
      "Outside counsel",
      "Matter audit",
    ]);
    expect(within(sub).getByRole("link", { name: "Matter audit" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("groups Documents and Drafts under Documents and marks nested draft routes", () => {
    path.current = "/app/matters/m-1/drafts/d-9";
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    expect(screen.getByTestId("matter-tab-documents")).toHaveAttribute(
      "data-active",
      "true",
    );
    const sub = within(nav).getByTestId("matter-tabs-sub");
    expect(within(sub).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Files",
      "Drafts",
    ]);
    expect(within(sub).getByRole("link", { name: "Drafts" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("marks Statutes cleanly under Overview when opened directly by URL", () => {
    path.current = "/app/matters/m-1/statutes";
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    expect(screen.getByTestId("matter-tab-overview")).toHaveAttribute(
      "data-active",
      "true",
    );
    const sub = within(nav).getByTestId("matter-tabs-sub");
    expect(within(sub).getByRole("link", { name: "Statutes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
