import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/Button";

// Public pages, 10 December 2026 (FT-154). A dark band on a public page turns
// the colour tokens light on ink. A button that wrote `text-white` or
// `bg-white` into its classes was unreadable there: light text on a light
// fill, and a white box where an outline belonged.

describe("Button", () => {
  it("takes the filled button's fill and text, and the outlined button's fill and border, from tokens", () => {
    render(
      <>
        <Button>Request a demo</Button>
        <Button variant="outline">See the product</Button>
      </>,
    );
    const filled = screen.getByRole("button", { name: "Request a demo" });
    expect(filled).toHaveClass("bg-[var(--button-primary-bg)]", "text-[var(--button-primary-text)]");
    expect(filled).not.toHaveClass("text-white");
    const outlined = screen.getByRole("button", { name: "See the product" });
    expect(outlined).toHaveClass("bg-[var(--button-outline-bg)]", "border-[var(--button-outline-border)]");
    expect(outlined).not.toHaveClass("bg-white");
  });
});
