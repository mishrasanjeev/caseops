import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";

describe("ExternalSourceLink", () => {
  it("opens an absolute web address in a new tab without a referrer", () => {
    render(<ExternalSourceLink href="https://ipindia.gov.in/journal.pdf">Official PDF</ExternalSourceLink>);
    const link = screen.getByRole("link", { name: "Official PDF" });
    expect(link).toHaveAttribute("href", "https://ipindia.gov.in/journal.pdf");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  });

  it("renders a stored file name or script URL as text with the reason, never as a link", () => {
    const { container, rerender } = render(
      <ExternalSourceLink href="DLHC010459842019_1_2023-02-14.pdf" fallback="Source">
        Open source
      </ExternalSourceLink>,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(screen.getByTestId("external-link-unavailable")).toHaveTextContent(
      "Source(Not a web address)",
    );

    rerender(<ExternalSourceLink href="javascript:alert(1)">Open source</ExternalSourceLink>);
    expect(container.querySelector("a")).toBeNull();
    expect(screen.getByTestId("external-link-unavailable")).toHaveAttribute(
      "data-reason",
      "Unsupported link type",
    );
  });
});
