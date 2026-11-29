import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { assignMock, capabilityMock, createMock, listMock, removeMock } = vi.hoisted(() => ({
  assignMock: vi.fn(),
  capabilityMock: vi.fn(),
  createMock: vi.fn(),
  listMock: vi.fn(),
  removeMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignMatterTag: assignMock,
  createMatterTag: createMock,
  listMatterTags: listMock,
  removeMatterTag: removeMock,
}));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MatterTagsSection, matterTagsBlockedReason } from "@/components/matters/MatterTagsSection";

const consumer = { id: "t-1", company_id: "c-1", name: "Consumer", slug: "consumer", color_key: null, created_at: "2026-11-29T00:00:00Z" };
const arbitration = { id: "t-2", company_id: "c-1", name: "Arbitration", slug: "arbitration", color_key: null, created_at: "2026-11-29T00:00:00Z" };

function renderSection(matter: { id: string; status: string; tags?: Array<{ id: string; name: string; slug: string }> }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MatterTagsSection matter={matter} />
    </QueryClientProvider>,
  );
}

describe("MatterTagsSection", () => {
  beforeEach(() => {
    for (const mock of [assignMock, capabilityMock, createMock, listMock, removeMock]) mock.mockReset();
    capabilityMock.mockImplementation(() => true);
    listMock.mockResolvedValue({ tags: [consumer, arbitration] });
    assignMock.mockResolvedValue(undefined);
    removeMock.mockResolvedValue(undefined);
  });

  it("lists assigned tags and offers only the unassigned ones", async () => {
    const user = userEvent.setup();
    renderSection({ id: "m-1", status: "active", tags: [consumer] });
    expect(screen.getByRole("list", { name: "Tags on this matter" })).toHaveTextContent("Consumer");
    const picker = screen.getByRole("combobox", { name: "Add an existing tag" });
    await waitFor(() => expect(picker).toBeEnabled());
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Arbitration" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Consumer" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Arbitration" }));
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith({ matterId: "m-1", tagId: "t-2" }));
  });

  it("removes a tag from the matter", async () => {
    const user = userEvent.setup();
    renderSection({ id: "m-1", status: "intake", tags: [consumer] });
    await user.click(screen.getByRole("button", { name: "Remove tag Consumer" }));
    await waitFor(() => expect(removeMock).toHaveBeenCalledWith({ matterId: "m-1", tagId: "t-1" }));
  });

  it("lets an owner or admin create a tag and attaches it to this matter", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValue({ ...arbitration, id: "t-9", name: "Trident", slug: "trident" });
    renderSection({ id: "m-1", status: "active", tags: [] });
    await user.type(screen.getByLabelText("New tag"), "  Trident ");
    await user.click(screen.getByRole("button", { name: /Create and add/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledWith({ name: "Trident" }));
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith({ matterId: "m-1", tagId: "t-9" }));
  });

  it("does not offer tag creation to members, and explains who can", async () => {
    capabilityMock.mockImplementation((capability: string) => capability !== "matter_access:manage");
    renderSection({ id: "m-1", status: "active", tags: [] });
    expect(screen.queryByLabelText("New tag")).toBeNull();
    expect(screen.getByText(/Owners and admins create new tags/)).toBeInTheDocument();
  });

  it("says the picker is empty instead of opening an empty list", async () => {
    listMock.mockResolvedValue({ tags: [consumer] });
    renderSection({ id: "m-1", status: "active", tags: [consumer] });
    const picker = screen.getByRole("combobox", { name: "Add an existing tag" });
    await waitFor(() => expect(picker).toHaveTextContent("No other tags yet"));
    expect(picker).toBeDisabled();
  });

  it("offers no tag writes on a disposed matter or without edit rights", () => {
    expect(matterTagsBlockedReason(true, "disposed")).toMatch(/disposed/);
    expect(matterTagsBlockedReason(false, "active")).toMatch(/cannot add or remove/);
    expect(matterTagsBlockedReason(true, "on_hold")).toBeNull();
    renderSection({ id: "m-1", status: "disposed", tags: [consumer] });
    expect(screen.queryByRole("button", { name: "Remove tag Consumer" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Add an existing tag" })).toBeNull();
    expect(screen.getByTestId("matter-tags-blocked")).toHaveTextContent(/disposed/);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("says a created tag was not attached, instead of 'could not create'", async () => {
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    createMock.mockResolvedValue({ ...arbitration, id: "t-9", name: "Trident", slug: "trident" });
    assignMock.mockRejectedValue(new Error("This matter is disposed."));
    renderSection({ id: "m-1", status: "active", tags: [] });
    await user.type(screen.getByLabelText("New tag"), "Trident");
    await user.click(screen.getByRole("button", { name: /Create and add/ }));
    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
        expect.stringMatching(/^Tag “Trident” was created but not added to this matter:/),
      ),
    );
    expect(screen.getByLabelText("New tag")).toHaveValue("");
  });
});
