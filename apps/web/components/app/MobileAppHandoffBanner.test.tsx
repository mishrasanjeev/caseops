import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MobileAppHandoffBanner,
  buildAndroidAppIntentUrl,
} from "@/components/app/MobileAppHandoffBanner";
import {
  clearStoredPortalNextPath,
  readStoredPortalNextPath,
  safePlatformNextPath,
  safePortalNextPath,
  storePortalNextPath,
} from "@/lib/safe-next-path";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/matters/11111111-1111-1111-1111-111111111111/hearings",
  useSearchParams: () => new URLSearchParams("tab=upcoming"),
}));

describe("MobileAppHandoffBanner & deep-link next-path helpers", () => {
  const originalUa = navigator.userAgent;

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: originalUa,
      configurable: true,
    });
    window.sessionStorage.clear();
  });

  it("builds a verified Android Intent URI with automatic web fallback", () => {
    const uri = buildAndroidAppIntentUrl(
      "/app/matters/11111111-1111-1111-1111-111111111111/hearings",
      "https://caseops.ai",
    );
    expect(uri).toBe(
      "intent://caseops.ai/app/matters/11111111-1111-1111-1111-111111111111/hearings" +
        "#Intent;scheme=https;package=ai.caseops.mobile;" +
        "S.browser_fallback_url=https%3A%2F%2Fcaseops.ai%2Fapp%2Fmatters%2F11111111-1111-1111-1111-111111111111%2Fhearings;end",
    );
    expect(buildAndroidAppIntentUrl("/app", "https://caseops.ai")).toContain(
      "intent://caseops.ai/app#Intent;",
    );
    expect(buildAndroidAppIntentUrl("/portal/matters/123", "https://caseops.ai")).toContain(
      "intent://caseops.ai/app#Intent;",
    );
  });

  it("renders nothing on desktop browsers so desktop viewports are never shifted", () => {
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
      configurable: true,
    });
    const { container } = render(<MobileAppHandoffBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("renders Open App handoff banner on Android browsers and remembers dismissal", async () => {
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36",
      configurable: true,
    });
    const user = userEvent.setup();
    render(<MobileAppHandoffBanner />);
    const openLink = await screen.findByTestId("mobile-app-handoff-open");
    expect(openLink).toHaveAttribute(
      "href",
      expect.stringContaining("package=ai.caseops.mobile;S.browser_fallback_url="),
    );
    expect(openLink.getAttribute("href")).toContain(
      "/app/matters/11111111-1111-1111-1111-111111111111/hearings?tab=upcoming",
    );

    await user.click(screen.getByTestId("mobile-app-handoff-dismiss"));
    expect(screen.queryByTestId("mobile-app-handoff-banner")).not.toBeInTheDocument();
  });

  it("validates portal and platform next paths while refusing auth/token routes and open redirects", () => {
    expect(safePortalNextPath("/portal/matters/11111111-1111-1111-1111-111111111111")).toBe(
      "/portal/matters/11111111-1111-1111-1111-111111111111",
    );
    expect(safePortalNextPath("/portal/oc/matters/11111111-1111-1111-1111-111111111111")).toBe(
      "/portal/oc/matters/11111111-1111-1111-1111-111111111111",
    );
    expect(safePortalNextPath("/portal/verify?token=secret")).toBeNull();
    expect(safePortalNextPath("/portal/sign-in")).toBeNull();
    expect(safePortalNextPath("//evil.example/portal/matters/1")).toBeNull();
    expect(safePortalNextPath("/app/matters/1")).toBeNull();

    storePortalNextPath("/portal/matters/11111111-1111-1111-1111-111111111111");
    expect(readStoredPortalNextPath()).toBe(
      "/portal/matters/11111111-1111-1111-1111-111111111111",
    );
    clearStoredPortalNextPath();
    expect(readStoredPortalNextPath()).toBeNull();

    expect(safePlatformNextPath("/platform/leads")).toBe("/platform/leads");
    expect(safePlatformNextPath("/platform/sign-in")).toBe("/platform/reports");
    expect(safePlatformNextPath("https://evil.example/platform/leads")).toBe(
      "/platform/reports",
    );
  });
});
