import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import DocumentsHubPage from "./page";

describe("DocumentsHubPage", () => {
  it("renders the Documents heading, hub section bar, and all 6 document destinations", () => {
    render(<DocumentsHubPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Documents" })).toBeInTheDocument();
    const nav = screen.getByTestId("documents-hub-views");
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const grid = screen.getByTestId("documents-hub-grid");
    expect(within(grid).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/app/drafting",
      "/app/contracts",
      "/app/vaults",
      "/app/knowledge",
      "/app/drive",
      "/app/shared-spaces",
    ]);
  });
});
