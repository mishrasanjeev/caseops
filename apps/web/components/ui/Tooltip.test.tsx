import { render, screen } from "@testing-library/react";
import { useContext } from "react";
import { describe, expect, it } from "vitest";

import {
  Tooltip,
  TooltipProvider,
  TooltipProviderContext,
} from "@/components/ui/Tooltip";

function ProviderFlagProbe() {
  const hasProvider = useContext(TooltipProviderContext);
  return <span data-testid="has-tooltip-provider">{String(hasProvider)}</span>;
}

describe("Tooltip and TooltipProvider", () => {
  it("renders standalone without an outer TooltipProvider (unit-test fallback)", () => {
    render(
      <>
        <ProviderFlagProbe />
        <Tooltip label="Refresh list">
          <button type="button">R</button>
        </Tooltip>
      </>,
    );
    expect(screen.getByTestId("has-tooltip-provider")).toHaveTextContent("false");
    expect(screen.getByRole("button", { name: "Refresh list" })).toBeInTheDocument();
  });

  it("sets TooltipProviderContext once inside TooltipProvider so nested Tooltips share it", () => {
    render(
      <TooltipProvider>
        <ProviderFlagProbe />
        <Tooltip label="Edit row">
          <button type="button">E</button>
        </Tooltip>
        <Tooltip label="Delete row">
          <button type="button">D</button>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(screen.getByTestId("has-tooltip-provider")).toHaveTextContent("true");
    expect(screen.getByRole("button", { name: "Edit row" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete row" })).toBeInTheDocument();
  });
});
