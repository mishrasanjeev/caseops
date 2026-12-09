import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatusBadge } from "@/components/ui/StatusBadge";

describe("StatusBadge", () => {
  it("renders disposed and legacy closed matter statuses as Disposed, a state and not the action verb", () => {
    const { rerender } = render(<StatusBadge status="disposed" />);
    expect(screen.getByText("Disposed")).toBeInTheDocument();
    expect(screen.queryByText("Dispose")).not.toBeInTheDocument();
    expect(screen.queryByText("Closed")).not.toBeInTheDocument();
    expect(screen.queryByText("Close")).not.toBeInTheDocument();

    rerender(<StatusBadge status="closed" />);
    expect(screen.getByText("Disposed")).toBeInTheDocument();
    expect(screen.queryByText("Dispose")).not.toBeInTheDocument();
    expect(screen.queryByText("Closed")).not.toBeInTheDocument();
    expect(screen.queryByText("Close")).not.toBeInTheDocument();
  });
});
