import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ReadingColumn } from "./ReadingColumn";

describe("ReadingColumn", () => {
  it("fills the content width with no width cap or auto margins (BUG-002)", () => {
    render(<ReadingColumn data-testid="column">Body</ReadingColumn>);
    const classes = screen.getByTestId("column").className.split(/\s+/);
    // The tester saw a narrow centred answer with empty space on both sides.
    // The column must share the question card's edges: full width, no cap.
    expect(classes).toEqual(expect.arrayContaining(["w-full", "min-w-0", "text-base"]));
    expect(classes.filter((name) => name.startsWith("max-w-"))).toEqual([]);
    expect(classes).not.toContain("mx-auto");
  });

  it("keeps callers' layout classes and attributes", () => {
    render(<ReadingColumn className="flex flex-col gap-8" aria-label="Answer">Body</ReadingColumn>);
    const column = screen.getByLabelText("Answer");
    expect(column).toHaveClass("flex", "flex-col", "gap-8", "w-full");
  });
});
