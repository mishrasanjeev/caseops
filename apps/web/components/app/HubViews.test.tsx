import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

import DocumentsHubPage from "@/app/app/documents/page";
import SettingsHubPage from "@/app/app/settings/page";
import {
  ClientsViews,
  DocumentsViews,
  MattersViews,
  NoticesViews,
  ResearchViews,
  SettingsViews,
} from "@/components/app/HubViews";

describe("R5 hub views and hub landing pages", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(true);
  });

  it("renders DocumentsHubPage with Documents heading, hub tabs, and all 6 document areas", () => {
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

  it("renders SettingsHubPage and hides admin and platform groups when capabilities are absent", () => {
    capabilityMock.mockReturnValue(false);
    render(<SettingsHubPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-group-personal")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-group-admin")).toBeNull();
    expect(screen.queryByTestId("settings-group-platform")).toBeNull();
    const nav = screen.getByTestId("settings-hub-views");
    expect(within(nav).queryByRole("link", { name: "Admin" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Platform admin" })).toBeNull();
  });

  it("renders every hub view strip with accurate aria-current", () => {
    const { rerender } = render(<MattersViews current="case-tracking" />);
    expect(
      within(screen.getByTestId("matters-hub-views")).getByRole("link", { name: "Case tracking" }),
    ).toHaveAttribute("aria-current", "page");

    rerender(<NoticesViews current="mailbox" />);
    expect(
      within(screen.getByTestId("notices-hub-views")).getByRole("link", { name: "Mailbox" }),
    ).toHaveAttribute("aria-current", "page");

    rerender(<ResearchViews current="statutes" />);
    expect(
      within(screen.getByTestId("research-hub-views")).getByRole("link", { name: "Statutes" }),
    ).toHaveAttribute("aria-current", "page");

    rerender(<DocumentsViews current="contracts" />);
    expect(
      within(screen.getByTestId("documents-hub-views")).getByRole("link", { name: "Contracts" }),
    ).toHaveAttribute("aria-current", "page");

    rerender(<ClientsViews current="outside-counsel" />);
    expect(
      within(screen.getByTestId("clients-hub-views")).getByRole("link", {
        name: "Outside counsel",
      }),
    ).toHaveAttribute("aria-current", "page");

    rerender(<SettingsViews current="workflows" />);
    expect(
      within(screen.getByTestId("settings-hub-views")).getByRole("link", { name: "Workflows" }),
    ).toHaveAttribute("aria-current", "page");
  });
});
