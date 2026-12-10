import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";

// Visual restyle of 10 December 2026 (FT-150..FT-153): the shared pieces every
// product screen is drawn with.

describe("Button", () => {
  it("fills only the primary button with the action colour", () => {
    render(
      <>
        <Button>Create matter</Button>
        <Button variant="secondary">Schedule hearing</Button>
        <Button variant="outline">Cancel</Button>
        <Button variant="ghost">Dispose</Button>
      </>,
    );
    const fill = "bg-[var(--button-primary-bg)]";
    expect(screen.getByRole("button", { name: "Create matter" })).toHaveClass(fill);
    for (const name of ["Schedule hearing", "Cancel", "Dispose"]) {
      expect(screen.getByRole("button", { name })).not.toHaveClass(fill);
    }
  });

  it("draws the chosen option of a toggle as a state, in ink, never as the primary action", () => {
    render(
      <>
        <Button variant="selected" aria-pressed>Received</Button>
        <Button variant="outline" aria-pressed={false}>Sent</Button>
      </>,
    );
    const chosen = screen.getByRole("button", { name: "Received" });
    expect(chosen).toHaveClass("bg-[var(--color-ink)]");
    expect(chosen).not.toHaveClass("bg-[var(--button-primary-bg)]");
    expect(screen.getByRole("button", { name: "Sent" })).not.toHaveClass("bg-[var(--color-ink)]");
  });
});

describe("Card", () => {
  it("is a ruled section by default: a title over a rule, no box", () => {
    render(
      <Card data-testid="section">
        <CardHeader><CardTitle>Upcoming hearings</CardTitle></CardHeader>
        <CardContent>Rows</CardContent>
      </Card>,
    );
    const section = screen.getByTestId("section");
    expect(section).toHaveAttribute("data-card");
    expect(section.className).not.toMatch(/(^| )(bg-white|rounded-\S+|shadow-\S+)( |$)/);
    expect(section.className).not.toMatch(/(^| )border( |$)/);
    const header = screen.getByText("Upcoming hearings").closest("[data-card-header]");
    expect(header).toHaveClass("border-b");
  });

  it("draws a box only when asked, for a panel that stands alone or a tile to click", () => {
    render(<Card boxed data-testid="panel"><CardContent>Sign in</CardContent></Card>);
    const panel = screen.getByTestId("panel");
    expect(panel).toHaveClass("border", "bg-white");
    expect(panel.className).not.toMatch(/(^| )shadow-\S+( |$)/);
  });
});

describe("PageHeader", () => {
  it("sets the page title in the display face over a double rule", () => {
    render(<PageHeader eyebrow="Matters" title="Matter portfolio" description="Every matter." />);
    const title = screen.getByRole("heading", { level: 1, name: "Matter portfolio" });
    expect(title).toHaveClass("font-display");
    expect(title.closest("header")).toHaveClass("rule-double");
  });
});

describe("StatusBadge", () => {
  it("shows a square marker beside the word, never a filled pill", () => {
    render(<StatusBadge status="active" />);
    // The word is the status as stored; CSS capitalises it.
    const word = screen.getByText("active");
    expect(word.className).not.toMatch(/rounded-full|(^| )bg-/);
    const marker = word.querySelector("[aria-hidden]") ?? word.parentElement?.querySelector("[aria-hidden]");
    expect(marker).not.toBeNull();
    expect(marker!.className).not.toMatch(/rounded-full/);
  });

  it("never signals by colour alone: a live and a finished state differ in marker shape and in word", () => {
    const { rerender, container } = render(<StatusBadge status="active" />);
    const marker = () => container.querySelector("[aria-hidden]")!;
    expect(screen.getByText("active")).toBeInTheDocument();
    expect(marker().className).toMatch(/(^| )bg-\[var\(--color-success-600\)\]/);

    rerender(<StatusBadge status="disposed" />);
    expect(screen.getByText("Disposed")).toBeInTheDocument();
    // A finished state is an empty square: an outline, no fill.
    expect(marker().className).toMatch(/(^| )border( |$)/);
    expect(marker().className).not.toMatch(/(^| )bg-/);
  });
});
