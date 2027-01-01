import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { DateInput, DateTimeInput } from "./DateInput";
import { Input } from "./Input";

function ControlledDate({
  initial = "",
  min,
  max,
}: {
  initial?: string;
  min?: string;
  max?: string;
}) {
  const [iso, setIso] = useState(initial);
  return (
    <div>
      <label htmlFor="d">Hearing date</label>
      <Input
        id="d"
        type="date"
        value={iso}
        min={min}
        max={max}
        onChange={(e) => setIso(e.target.value)}
      />
      <output data-testid="iso">{iso}</output>
      <button type="button" onClick={() => setIso("2026-03-07")}>
        Load edit
      </button>
    </div>
  );
}

function ControlledDateTime({
  initial = "",
  min,
  max,
}: {
  initial?: string;
  min?: string;
  max?: string;
}) {
  const [iso, setIso] = useState(initial);
  return (
    <div>
      <label htmlFor="dt">Publish at</label>
      <Input
        id="dt"
        type="datetime-local"
        value={iso}
        min={min}
        max={max}
        onChange={(e) => setIso(e.target.value)}
      />
      <output data-testid="iso">{iso}</output>
    </div>
  );
}

describe("DateInput (wired via Input type='date')", () => {
  it("renders DD-MM-YYYY from canonical ISO value without day/month swap", () => {
    render(<ControlledDate initial="2026-05-02" />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;
    expect(input).toHaveValue("02-05-2026");
    expect(input).toHaveAttribute("data-date-input", "date");
    expect(input).toHaveAttribute("placeholder", "DD-MM-YYYY");
  });

  it("accepts typing DD-MM-YYYY and DD/MM/YYYY and emits canonical ISO", async () => {
    const user = userEvent.setup();
    render(<ControlledDate />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;

    await user.type(input, "14-12-2026");
    expect(input).toHaveValue("14-12-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-14");
    expect(input.checkValidity()).toBe(true);

    await user.clear(input);
    expect(screen.getByTestId("iso")).toHaveTextContent("");

    await user.type(input, "05/03/2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-03-05");
    await user.tab();
    expect(input).toHaveValue("05-03-2026");
  });

  it("supports dual-format YYYY-MM-DD fill/change for Playwright and Vitest compatibility", () => {
    render(<ControlledDate />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "2026-12-14" } });
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-14");
    expect(input).toHaveValue("14-12-2026");
    expect(input.checkValidity()).toBe(true);
  });

  it("BUG-004: preserves DD-MM-YYYY hyphens on manual typing and auto-formats compact 31122026 without mutating 2-digit partial input", async () => {
    const user = userEvent.setup();
    render(<ControlledDate />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;
    expect(input).toHaveAttribute("inputMode", "text");

    // 2-digit partial must stay "02" with badDate=true (no eager trailing hyphen).
    await user.type(input, "02");
    expect(input).toHaveValue("02");
    expect(input.dataset.badDate).toBe("true");

    // Typing pure digits 31122026 auto-inserts hyphens into 31-12-2026 and emits 2026-12-31.
    await user.clear(input);
    await user.type(input, "31122026");
    expect(input).toHaveValue("31-12-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-31");
    expect(input.checkValidity()).toBe(true);

    // Pasting compact 31122026 directly also formats to 31-12-2026.
    fireEvent.change(input, { target: { value: "31122026" } });
    expect(input).toHaveValue("31-12-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-31");

    // Typing 31-12-2026 with hyphens retains 31-12-2026 cleanly.
    await user.clear(input);
    await user.type(input, "31-12-2026");
    expect(input).toHaveValue("31-12-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-31");
    expect(input.checkValidity()).toBe(true);

    // Typing ISO YYYY-MM-DD character-by-character must not mangle the 4-digit year prefix.
    await user.clear(input);
    await user.type(input, "2026-08-15");
    expect(input).toHaveValue("15-08-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-08-15");
    expect(input.checkValidity()).toBe(true);
  });

  it("rejects impossible calendar dates like 31-02-2026 with bad-date and customValidity", async () => {
    const user = userEvent.setup();
    render(<ControlledDate />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;

    await user.type(input, "31-02-2026");
    expect(input).toHaveValue("31-02-2026");
    expect(input.dataset.badDate).toBe("true");
    expect(input.checkValidity()).toBe(false);
    expect(input.validationMessage).toMatch(/DD-MM-YYYY/);
    expect(screen.getByTestId("iso")).toHaveTextContent("");
  });

  it("updates display cleanly on external Edit load without day/month swap", async () => {
    const user = userEvent.setup();
    render(<ControlledDate initial="2026-12-04" />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;
    expect(input).toHaveValue("04-12-2026");

    await user.click(screen.getByRole("button", { name: "Load edit" }));
    expect(input).toHaveValue("07-03-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-03-07");
  });

  it("opens calendar popover, picks a day, enforces min/max, and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<ControlledDate initial="2026-05-10" min="2026-05-05" max="2026-05-20" />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;

    await user.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeInTheDocument();

    // Out-of-range days are disabled
    expect(screen.getByRole("button", { name: "04-05-2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "21-05-2026" })).toBeDisabled();

    // Clicking an in-range day updates canonical ISO and display, and closes popover
    await user.click(screen.getByRole("button", { name: "18-05-2026" }));
    expect(screen.queryByRole("dialog", { name: "Choose date" })).not.toBeInTheDocument();
    expect(input).toHaveValue("18-05-2026");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-05-18");

    // Typing an out-of-range valid date fails min/max customValidity
    fireEvent.change(input, { target: { value: "02-05-2026" } });
    expect(input.checkValidity()).toBe(false);
    expect(input.validationMessage).toMatch(/05-05-2026/);

    // Reopen and close with Escape
    await user.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Choose date" })).not.toBeInTheDocument();
  });

  it("emits ISO via both target.value and currentTarget.value", () => {
    const seen: Array<[string, string]> = [];
    render(
      <DateInput
        aria-label="Test date"
        onChange={(e) => seen.push([e.target.value, e.currentTarget.value])}
      />,
    );
    fireEvent.change(screen.getByLabelText("Test date"), { target: { value: "14-12-2026" } });
    expect(seen).toEqual([["2026-12-14", "2026-12-14"]]);
  });

  it("supports Clear button inside calendar popover", async () => {
    const user = userEvent.setup();
    render(<ControlledDate initial="2026-05-10" />);
    const input = screen.getByLabelText("Hearing date") as HTMLInputElement;

    await user.click(screen.getByRole("button", { name: "Open calendar" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(input).toHaveValue("");
    expect(screen.getByTestId("iso")).toHaveTextContent("");
  });

  it("preserves exact accessible name when wrapped in a <label> without leaking 'Open calendar'", () => {
    render(
      <label>
        <span>Due</span>
        <Input type="date" value="2026-12-14" onChange={() => undefined} />
      </label>,
    );
    const input = screen.getByRole("textbox", { name: "Due" });
    expect(input).toHaveValue("14-12-2026");
    expect(input).toHaveAttribute("aria-label", "Due");
  });
});

describe("DateTimeInput (wired via Input type='datetime-local')", () => {
  it("renders DD-MM-YYYY HH:MM and supports DD-MM-YYYY and ISO datetime inputs", async () => {
    const user = userEvent.setup();
    render(<ControlledDateTime initial="2026-12-14T14:30" />);
    const input = screen.getByLabelText("Publish at") as HTMLInputElement;

    expect(input).toHaveValue("14-12-2026 14:30");
    expect(input).toHaveAttribute("data-date-input", "datetime-local");

    fireEvent.change(input, { target: { value: "2026-06-05T09:15" } });
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-06-05T09:15");
    expect(input).toHaveValue("05-06-2026 09:15");

    await user.clear(input);
    await user.type(input, "20-07-2026 18:45");
    expect(screen.getByTestId("iso")).toHaveTextContent("2026-07-20T18:45");
    expect(input.checkValidity()).toBe(true);
  });

  it("supports selecting date and time from the popover", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <DateTimeInput
        aria-label="Schedule"
        value="2026-05-10T09:00"
        onChange={(e) => onChange(e.target.value)}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open calendar" }));
    await user.click(screen.getByRole("button", { name: "15-05-2026" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-05-15T09:00");

    await user.selectOptions(screen.getByLabelText("Hour"), "16");
    expect(onChange).toHaveBeenLastCalledWith("2026-05-15T16:00");

    await user.selectOptions(screen.getByLabelText("Minute"), "45");
    expect(onChange).toHaveBeenLastCalledWith("2026-05-15T16:45");

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Choose date and time" })).not.toBeInTheDocument();
  });

  it("rejects impossible date/time values", () => {
    render(<ControlledDateTime />);
    const input = screen.getByLabelText("Publish at") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "31-02-2026 25:00" } });
    expect(input.dataset.badDate).toBe("true");
    expect(input.checkValidity()).toBe(false);
  });
});
