import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProductGallery } from "./ProductGallery";

describe("ProductGallery", () => {
  it("switches between Cockpit, Drafting, and Hearings & cause list product surface tabs", () => {
    render(<ProductGallery />);

    const cockpitTab = screen.getByRole("tab", { name: /matter cockpit/i });
    const draftingTab = screen.getByRole("tab", { name: /drafting/i });
    const hearingTab = screen.getByRole("tab", { name: /hearings & cause list/i });

    expect(cockpitTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/Arbitral award challenge — Acme Pvt Ltd/i)).toBeInTheDocument();

    fireEvent.click(draftingTab);
    expect(draftingTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/caseops\.ai \/ app \/ matters \/ arbitral-award-challenge \/ drafts \/ v3/i)).toBeInTheDocument();

    fireEvent.click(hearingTab);
    expect(hearingTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/caseops\.ai \/ app \/ cause-list/i)).toBeInTheDocument();
    expect(screen.getByText(/From tracked listing to printable court list/i)).toBeInTheDocument();
  });
});
