import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NextHearingCell } from "./NextHearingCell";

describe("NextHearingCell (R6)", () => {
  it("shows a recorded hearing date in tabular numerals without inline correction links", () => {
    render(<NextHearingCell matter={{ id: "matter", status: "active" }} date="21-09-2026" />);
    const text = screen.getByText("21-09-2026");
    expect(text).toBeVisible();
    expect(text).toHaveClass("tabular-nums");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows — instead of 'Add court details' when court or hearing details are absent", () => {
    render(
      <NextHearingCell
        matter={{ id: "reported", case_number: "OA/672/2025", status: "active" }}
        date="—"
      />,
    );
    expect(screen.getByText("—")).toBeVisible();
    expect(screen.queryByText(/Add court details/i)).toBeNull();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("falls back to — when given an empty date string", () => {
    render(<NextHearingCell matter={{ id: "matter", status: "active" }} date="   " />);
    expect(screen.getByText("—")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
