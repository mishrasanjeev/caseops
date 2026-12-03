import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { CappedList } from "@/components/ui/CappedList";

const rows = Array.from({ length: 13 }, (_, index) => `Row ${index + 1}`);

function renderList(items: string[], serverLimit?: number) {
  return render(
    <CappedList items={items} cap={8} noun="entries" serverLimit={serverLimit} testId="cap">
      {(visible) => (
        <ul>
          {visible.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </CappedList>,
  );
}

describe("CappedList", () => {
  it("states the count and reveals every row beyond the cap", async () => {
    const user = userEvent.setup();
    renderList(rows);

    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByTestId("cap-count")).toHaveTextContent("Showing 8 of 13 entries.");
    expect(screen.queryByText("Row 13")).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show all 13" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);

    expect(screen.getAllByRole("listitem")).toHaveLength(13);
    for (const row of rows) expect(screen.getByText(row)).toBeInTheDocument();
    expect(screen.getByTestId("cap-count")).toHaveTextContent("Showing 13 of 13 entries.");

    await user.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("renders no control when the list fits under the cap", () => {
    renderList(rows.slice(0, 8));

    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.queryByTestId("cap")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says the list is the latest slice when the response reaches the server limit", () => {
    renderList(rows, 13);

    expect(screen.getByTestId("cap-count")).toHaveTextContent(
      "Showing 8 of the latest 13 entries. Older entries are not listed.",
    );
  });

  it("uses the caller's note for a server limit not ordered by recency", () => {
    render(
      <CappedList
        items={rows}
        cap={8}
        noun="matters"
        serverLimit={13}
        limitNote="Only the 13 largest matters are returned."
        testId="cap"
      >
        {(visible) => visible.map((item) => <p key={item}>{item}</p>)}
      </CappedList>,
    );

    expect(screen.getByTestId("cap-count")).toHaveTextContent(
      "Showing 8 of 13 matters. Only the 13 largest matters are returned.",
    );
    expect(screen.getByTestId("cap-count")).not.toHaveTextContent(/latest|older/i);
  });

  it("does not claim older rows exist below the server limit", () => {
    renderList(rows, 50);

    expect(screen.getByTestId("cap-count")).toHaveTextContent("Showing 8 of 13 entries.");
    expect(screen.getByTestId("cap-count")).not.toHaveTextContent(/latest|older/i);
  });
});
