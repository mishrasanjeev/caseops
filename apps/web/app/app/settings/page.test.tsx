import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

import SettingsHubPage from "./page";

describe("SettingsHubPage", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(false);
  });

  it("shows personal settings to every user and hides admin and platform groups without capabilities", () => {
    render(<SettingsHubPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    const personal = screen.getByTestId("settings-group-personal");
    expect(within(personal).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/app/workflows",
      "/app/notification-preferences",
      "/app/account/security",
      "/app/guide",
    ]);
    expect(screen.queryByTestId("settings-group-admin")).toBeNull();
    expect(screen.queryByTestId("settings-group-platform")).toBeNull();
  });

  it("shows firm administration and platform sections when capabilities are granted", () => {
    capabilityMock.mockReturnValue(true);
    render(<SettingsHubPage />);

    expect(screen.getByTestId("settings-group-admin")).toBeInTheDocument();
    expect(screen.getByTestId("settings-group-platform")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("settings-group-admin")).getByRole("link", { name: "Judge aliases" }),
    ).toHaveAttribute("href", "/app/admin/judge-aliases");
  });
});
