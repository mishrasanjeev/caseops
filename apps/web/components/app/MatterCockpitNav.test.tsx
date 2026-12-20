import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { path } = vi.hoisted(() => ({ path: { current: "/app/matters/m-1/strategy" } }));

vi.mock("next/navigation", () => ({
  usePathname: () => path.current,
}));

import { MatterCockpitNav } from "@/components/app/MatterCockpitNav";

const DAILY = ["Overview", "Hearings", "Documents", "Drafts", "Tasks & deadlines", "Billing"];
const ALL_HREFS = [
  "/app/matters/m-1",
  "/app/matters/m-1/hearings",
  "/app/matters/m-1/documents",
  "/app/matters/m-1/drafts",
  "/app/matters/m-1/tasks",
  "/app/matters/m-1/billing",
  "/app/matters/m-1/notices",
  "/app/matters/m-1/communications",
  "/app/matters/m-1/outside-counsel",
  "/app/matters/m-1/recommendations",
  "/app/matters/m-1/strategy",
  "/app/matters/m-1/predictive-intelligence",
  "/app/matters/m-1/litigation-intelligence",
  "/app/matters/m-1/knowledge-graph",
  "/app/matters/m-1/timeline",
  "/app/matters/m-1/statutes",
  "/app/research?tab=answer&matter=m-1",
  "/app/matters/m-1/audit",
];

// Its visible word is "More"; its full name tells it apart from the sidebar's More group.
const more = () => screen.getByRole("button", { name: "More matter pages" });

describe("MatterCockpitNav", () => {
  beforeEach(() => {
    path.current = "/app/matters/m-1/strategy";
  });

  it("uses LW-S11 labels in sentence case for AI recommendations strategy and audit", () => {
    render(<MatterCockpitNav matterId="m-1" />);
    // The page being read shows as a tab; the rest are listed under More.
    expect(screen.getByRole("link", { name: "Strategy plan" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(more());

    expect(screen.getByRole("link", { name: "AI recommendations" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/recommendations",
    );
    expect(screen.getByRole("link", { name: "Research" })).toHaveAttribute(
      "href",
      "/app/research?tab=answer&matter=m-1",
    );
    expect(
      screen.getByRole("link", { name: "Predictive intelligence" }),
    ).toHaveAttribute("href", "/app/matters/m-1/predictive-intelligence");
    expect(screen.getByRole("link", { name: "Intelligence review" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/litigation-intelligence",
    );
    expect(screen.getByRole("link", { name: "Tasks & deadlines" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/tasks",
    );
    expect(screen.getByRole("link", { name: "Knowledge graph" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/knowledge-graph",
    );
    expect(screen.getByRole("link", { name: "Matter audit" })).toHaveAttribute(
      "href",
      "/app/matters/m-1/audit",
    );
  });

  // UX rework rule R1 (5 Dec 2026): six tabs and More, not seventeen tabs.
  it("shows six tabs and More on a daily page, with the other pages one click away", () => {
    path.current = "/app/matters/m-1";
    render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(DAILY);
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(more()).toHaveTextContent("More");
    expect(within(nav).queryByRole("link", { name: "Notices" })).toBeNull();

    fireEvent.click(more());
    expect(more()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(more().getAttribute("aria-controls")!)!;
    expect(
      within(panel).getAllByRole("group").map((group) => [
        group.getAttribute("aria-label"),
        within(group).getAllByRole("link").map((link) => link.textContent),
      ]),
    ).toEqual([
      ["Correspondence", ["Notices", "Communications", "Outside counsel"]],
      ["Analysis", ["AI recommendations", "Strategy plan", "Predictive intelligence", "Intelligence review", "Knowledge graph"]],
      ["Record", ["Timeline", "Statutes", "Research", "Matter audit"]],
    ]);

    fireEvent.click(more());
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Matter audit" })).toBeNull();
  });

  it("keeps every page's link in the nav whether or not More is open, each exactly once on a daily page", () => {
    path.current = "/app/matters/m-1/billing";
    const { container } = render(<MatterCockpitNav matterId="m-1" />);

    const hrefs = [...container.querySelectorAll('nav[aria-label="Matter cockpit tabs"] a[href]')].map((link) =>
      link.getAttribute("href"),
    );
    expect(hrefs).toEqual(ALL_HREFS);
    expect(more()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps More closed on one of its pages and shows that page as a seventh tab", () => {
    path.current = "/app/matters/m-1/notices";
    const view = render(<MatterCockpitNav matterId="m-1" />);
    const nav = screen.getByRole("navigation", { name: "Matter cockpit tabs" });

    // Closed: the page is not pushed down, and the strip still says where the person is.
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual([...DAILY, "Notices"]);
    const current = within(nav).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.textContent)).toEqual(["Notices"]);
    expect(screen.getByTestId("matter-tabs-current")).toBe(current[0]);

    // Opening it lists all twelve as always, and the choice lasts for this page only.
    fireEvent.click(more());
    expect(more()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(more().getAttribute("aria-controls")!)!;
    expect(within(panel).getAllByRole("link")).toHaveLength(12);
    path.current = "/app/matters/m-1/audit";
    view.rerender(<MatterCockpitNav matterId="m-1" />);
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("matter-tabs-current")).toHaveTextContent("Matter audit");
    expect(screen.getByTestId("matter-tabs-current")).toHaveAttribute("href", "/app/matters/m-1/audit");

    // A daily page has no seventh tab.
    path.current = "/app/matters/m-1/hearings";
    view.rerender(<MatterCockpitNav matterId="m-1" />);
    expect(screen.queryByTestId("matter-tabs-current")).toBeNull();
    expect(screen.getByRole("link", { name: "Hearings" })).toHaveAttribute("aria-current", "page");
  });

  it("marks a page nested under a tab as that tab", () => {
    path.current = "/app/matters/m-1/drafts/d-9";
    render(<MatterCockpitNav matterId="m-1" />);

    expect(screen.getByRole("link", { name: "Drafts" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });
});
