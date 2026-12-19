import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DraftTemplateCard } from "@/components/drafting/DraftTemplateCard";
import type { DraftTemplateSummary } from "@/lib/api/endpoints";

const BASE_TEMPLATE: DraftTemplateSummary = {
  template_type: "writ_petition",
  display_name: "Writ Petition (Art. 226)",
  summary: "Constitutional writ petition before a High Court.",
  statutory_basis: ["Article 226, Constitution of India", "High Court Writ Rules"],
  required_fields: [],
} as unknown as DraftTemplateSummary;

describe("DraftTemplateCard", () => {
  it("renders title, summary, statutory basis badges, and both solo + standard drafting links", () => {
    render(<DraftTemplateCard matterId="m-10" template={BASE_TEMPLATE} />);

    expect(screen.getByRole("heading", { level: 3, name: "Writ Petition (Art. 226)" })).toBeInTheDocument();
    expect(screen.getByText("Constitutional writ petition before a High Court.")).toBeInTheDocument();
    expect(screen.getByText("Article 226, Constitution of India")).toBeInTheDocument();
    expect(screen.getByText("High Court Writ Rules")).toBeInTheDocument();

    expect(screen.getByTestId("start-solo-writ_petition")).toHaveAttribute(
      "href",
      "/app/matters/m-10/drafts/new?type=writ_petition&solo=1",
    );
    expect(screen.getByTestId("start-draft-writ_petition")).toHaveAttribute(
      "href",
      "/app/matters/m-10/drafts/new?type=writ_petition",
    );
  });

  it("omits statutory basis container when statutory_basis is empty", () => {
    render(
      <DraftTemplateCard
        matterId="m-11"
        template={{ ...BASE_TEMPLATE, template_type: "vakalatnama", statutory_basis: [] }}
      />,
    );

    expect(screen.queryByText("Article 226, Constitution of India")).not.toBeInTheDocument();
    expect(screen.getByTestId("start-draft-vakalatnama")).toHaveAttribute(
      "href",
      "/app/matters/m-11/drafts/new?type=vakalatnama",
    );
  });
});
