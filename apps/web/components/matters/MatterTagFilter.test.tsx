import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { MatterTagFilter, tagFilterLabel } from "@/components/matters/MatterTagFilter";

const tags = [
  { id: "t-1", name: "Consumer", slug: "consumer" },
  { id: "t-2", name: "Arbitration", slug: "arbitration" },
];

function Harness({ initial = [] as string[], onChange = vi.fn() }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <MatterTagFilter
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      tags={tags}
      isPending={false}
      isError={false}
      onRetry={vi.fn()}
    />
  );
}

describe("MatterTagFilter", () => {
  it("labels the trigger by what is selected", () => {
    expect(tagFilterLabel([], tags)).toBe("All tags");
    expect(tagFilterLabel(["t-2"], tags)).toBe("Arbitration");
    expect(tagFilterLabel(["t-2", "t-1"], tags)).toBe("2 tags");
  });

  it("selects several tags without closing, then clears them", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Tag filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Consumer" }));
    // The menu stays open for a second choice.
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Arbitration" }));
    expect(onChange).toHaveBeenLastCalledWith(["t-1", "t-2"]);
    expect(screen.getByRole("menuitemcheckbox", { name: "Consumer" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Consumer" }));
    expect(onChange).toHaveBeenLastCalledWith(["t-2"]);
    await user.click(screen.getByRole("menuitem", { name: "Clear tags" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("explains an empty tag list instead of opening an empty menu", async () => {
    const user = userEvent.setup();
    render(
      <MatterTagFilter value={[]} onChange={vi.fn()} tags={[]} isPending={false} isError={false} onRetry={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Tag filter" }));
    expect(await screen.findByTestId("matter-tag-filter-empty")).toHaveTextContent(
      /No tags yet\. Owners and admins create them under Manage tags/,
    );
  });

  it("offers a retry when the tag list fails to load", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <MatterTagFilter value={[]} onChange={vi.fn()} tags={[]} isPending={false} isError onRetry={onRetry} />,
    );
    await user.click(screen.getByRole("button", { name: "Tag filter" }));
    await user.click(await screen.findByRole("menuitem", { name: /Could not load tags/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
