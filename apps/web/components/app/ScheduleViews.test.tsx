import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ScheduleViews } from "./ScheduleViews";

describe("ScheduleViews", () => {
  it("links the three views of the schedule and marks the one being read", () => {
    render(<ScheduleViews current="hearings" />);
    const nav = screen.getByRole("navigation", { name: "Schedule views" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Calendar", "/app/calendar"],
      ["Hearings", "/app/hearings"],
      ["Cause list", "/app/cause-list"],
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "page", null]);
  });

  it.each(["calendar", "hearings", "cause-list"] as const)("marks exactly one view for %s", (current) => {
    render(<ScheduleViews current={current} />);
    expect(
      within(screen.getByTestId("schedule-views"))
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page"),
    ).toHaveLength(1);
  });
});
