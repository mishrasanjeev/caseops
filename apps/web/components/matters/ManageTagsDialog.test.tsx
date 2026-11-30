import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock, deleteMock, renameMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  deleteMock: vi.fn(),
  renameMock: vi.fn(),
}));
vi.mock("@/lib/api/endpoints", () => ({
  createMatterTag: createMock,
  deleteMatterTag: deleteMock,
  renameMatterTag: renameMock,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ManageTagsDialog } from "@/components/matters/ManageTagsDialog";

const tags = [
  { id: "t-1", name: "Consumer", slug: "consumer" },
  { id: "t-2", name: "Arbitration", slug: "arbitration" },
];

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ManageTagsDialog tags={tags} />
    </QueryClientProvider>,
  );
}

describe("ManageTagsDialog", () => {
  beforeEach(() => {
    deleteMock.mockReset().mockResolvedValue(undefined);
    renameMock.mockReset().mockResolvedValue({ ...tags[0], name: "Consumer disputes" });
  });

  it("renames a tag", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByTestId("manage-tags-open"));
    await user.click(await screen.findByRole("button", { name: "Rename Consumer" }));
    const field = screen.getByLabelText("New name for Consumer");
    await user.clear(field);
    await user.type(field, "Consumer disputes");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(renameMock).toHaveBeenCalledWith({ tagId: "t-1", name: "Consumer disputes" }));
  });

  it("asks before deleting and says the tag leaves every matter", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByTestId("manage-tags-open"));
    await user.click(await screen.findByRole("button", { name: "Delete Arbitration" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/removed from every matter/);
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(deleteMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete Arbitration" }));
    await user.click(screen.getByRole("button", { name: "Delete tag" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith("t-2"));
  });

  it("creates a tag without opening a matter", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValue({ id: "t-9", name: "Trident", slug: "trident" });
    renderDialog();
    await user.click(screen.getByTestId("manage-tags-open"));
    await user.type(await screen.findByLabelText("New tag name"), " Trident ");
    await user.click(screen.getByRole("button", { name: /Create tag/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledWith({ name: "Trident" }));
  });
});
