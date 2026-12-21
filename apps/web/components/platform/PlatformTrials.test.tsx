import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformApi } from "@/lib/platform/client";

import { PlatformTrials } from "./PlatformTrials";

vi.mock("@/lib/platform/client", () => ({
  platformApi: {
    trials: vi.fn(),
    extendTrial: vi.fn(),
  },
  consoleErrorMessage: () => "The request was not accepted. Check the supplied details or request a fresh link.",
}));

const TRIAL_ROW = {
  company_id: "comp-trial-1",
  company_name: "Mehta Chambers",
  company_slug: "mehta-chambers",
  company_type: "law_firm",
  is_active: true,
  subscription_id: "sub-trial-1",
  subscription_status: "trialing",
  plan_code: "trial",
  trial_start: "2026-12-07T00:00:00Z",
  trial_end: "2026-12-28T00:00:00Z",
  trial_expired: false,
  extension_days_used: 30,
  extension_days_remaining: 60,
  max_extension_days: 90,
  can_extend: true,
};

const CAPPED_ROW = {
  ...TRIAL_ROW,
  company_id: "comp-trial-2",
  company_name: "Capped Advocates",
  company_slug: "capped-advocates",
  trial_expired: true,
  extension_days_used: 90,
  extension_days_remaining: 0,
  can_extend: false,
};

describe("PlatformTrials", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(platformApi.trials).mockResolvedValue({
      items: [TRIAL_ROW, CAPPED_ROW],
      generated_at: "2026-12-21T10:00:00Z",
      next_cursor: null,
      has_more: false,
    });
    vi.mocked(platformApi.extendTrial).mockResolvedValue({
      ...TRIAL_ROW,
      trial_end: "2027-02-26T00:00:00Z",
      extension_days_used: 90,
      extension_days_remaining: 0,
      can_extend: false,
    });
  });

  it("lets a report console user extend a trial up to the remaining 3-month cap and disables presets above remaining allowance", async () => {
    const user = userEvent.setup();
    render(<PlatformTrials />);

    expect(await screen.findByText("Mehta Chambers")).toBeVisible();
    expect(screen.getByText("Capped Advocates")).toBeVisible();
    expect(screen.getByRole("button", { name: "3-month cap reached" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Extend trial" }));

    expect(screen.getByRole("button", { name: "+3 months (90 days)" })).toBeDisabled();
    const sixtyBtn = screen.getByRole("button", { name: "+2 months (60 days)" });
    expect(sixtyBtn).toBeEnabled();
    await user.click(sixtyBtn);
    expect(screen.getByLabelText(/Additional days/i)).toHaveValue(60);

    await user.type(screen.getByLabelText("Reason"), "Enterprise partner pilot");
    await user.click(screen.getByRole("button", { name: "Confirm trial extension" }));

    await waitFor(() =>
      expect(platformApi.extendTrial).toHaveBeenCalledWith("comp-trial-1", {
        extension_days: 60,
        reason: "Enterprise partner pilot",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      /Extended trial for Mehta Chambers by 60 days/i,
    );
  });

  it("filters trial workspaces by query", async () => {
    const user = userEvent.setup();
    render(<PlatformTrials />);
    await screen.findByText("Mehta Chambers");

    await user.type(screen.getByLabelText("Search workspace name or address"), "mehta");
    await user.click(screen.getByRole("button", { name: "Filter" }));

    await waitFor(() =>
      expect(platformApi.trials).toHaveBeenLastCalledWith(
        { q: "mehta", cursor: null, limit: 25 },
        expect.any(AbortSignal),
      ),
    );
  });
});
