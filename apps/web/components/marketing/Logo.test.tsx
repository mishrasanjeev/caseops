import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Logo } from "@/components/marketing/Logo";

describe("Logo", () => {
  it("renders a link to the homepage by default for marketing surfaces", () => {
    render(<Logo />);
    const link = screen.getByRole("link", { name: "CaseOps home" });
    expect(link).toHaveAttribute("href", "/");
    expect(link).toHaveTextContent("CaseOps");
  });

  it("renders a non-interactive brand mark when interactive is false (BUG-012)", () => {
    const { container } = render(<Logo onInk interactive={false} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(container.querySelector("a")).toBeNull();
    expect(screen.getByText("CaseOps")).toBeVisible();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
