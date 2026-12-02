import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GOOGLE_PLAY_BADGE_SRC } from "@/lib/google-play-badge";
import { marketingFaqs } from "@/lib/marketing-content";

import LandingPage from "./page";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-nonce": "test-nonce" })),
}));

describe("landing page product claims", () => {
  // The IP availability strip fetches a public catalogue; keep the test offline.
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); })));
  afterEach(() => vi.unstubAllGlobals());

  it("describes the shipped IP, assistant, portal, redline and court-sync workflows with their limits", async () => {
    render(await LandingPage());
    const product = document.querySelector("#product") as HTMLElement;
    const card = (name: string) =>
      screen.getByRole("heading", { level: 3, name }).closest("article") as HTMLElement;

    expect(within(product).getByRole("heading", { name: "Intake & Conflict Checks" })).toBeInTheDocument();
    expect(card("IP Workspace")).toHaveTextContent("there is no live IP India or WIPO feed");
    expect(card("IP Workspace")).toHaveTextContent("Added to a plan on request.");
    expect(card("Ask this Workspace")).toHaveTextContent("opening a citation rechecks access and is audited");
    expect(card("Ask this Workspace")).toHaveTextContent("Off until a workspace owner enables it");
    expect(card("Client & Counsel Portals")).toHaveTextContent("only the matters and IP records you share");
    expect(card("Contract & Playbooks")).toHaveTextContent("warns when a file holds changes it cannot display");
    expect(card("Case Tracking & Ops")).toHaveTextContent(
      "Supreme Court and the Delhi, Bombay, Karnataka, Madras and Telangana High Courts",
    );
    expect(card("Trust Plane")).toHaveTextContent("teams with optional team-scoped matter visibility");
    expect(product.textContent).not.toMatch(/realization|realisation/i);
    expect(document.body.innerHTML).not.toMatch(/@gmail\.com/i);
  });

  it("keeps the FAQ JSON-LD in parity with the visible FAQ, including the new limits", async () => {
    render(await LandingPage());
    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script).toHaveAttribute("nonce", "test-nonce");
    const faq = JSON.parse(script!.textContent!) as { mainEntity: { name: string }[] };
    expect(faq.mainEntity.map((item) => item.name)).toEqual(marketingFaqs.map((item) => item.q));
    for (const question of [
      "Does the IP workspace connect to IP India or WIPO?",
      "Which courts does court sync cover?",
      "Is there a mobile app?",
    ]) {
      expect(screen.getByRole("button", { name: question })).toBeInTheDocument();
    }
    const mobile = marketingFaqs.find((item) => item.q === "Is there a mobile app?");
    expect(mobile?.a).toContain("The Android app is on Google Play");
    expect(mobile?.a).toContain("The iOS app is not yet in the App Store");
    expect(mobile?.a).not.toMatch(/not yet in the App Store or Google Play/);
  });

  it("links the Android app on Google Play from the hero, the app section and the footer", async () => {
    render(await LandingPage());
    const playUrl = "https://play.google.com/store/apps/details?id=ai.caseops.mobile";
    expect(screen.getByRole("link", { name: /CaseOps for Android is now on Google Play/ })).toHaveAttribute(
      "href",
      "#mobile",
    );

    const mobile = document.querySelector("#mobile") as HTMLElement;
    // A fragment target must take focus, not only scroll position.
    expect(mobile).toHaveAttribute("tabindex", "-1");
    expect(within(mobile).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Your matters, between court and chambers.",
    );
    expect(mobile).toHaveTextContent("Sign in with your existing CaseOps account");
    expect(mobile).toHaveTextContent("The iOS app is not yet in the App Store");
    const qr = within(mobile).getByRole("img", { name: "QR code for CaseOps on Google Play" });
    expect(qr.tagName.toLowerCase()).toBe("svg");

    const badges = screen.getAllByRole("link", { name: "Get it on Google Play" });
    // Phone-width section badge, QR-panel badge, footer badge.
    expect(badges).toHaveLength(3);
    for (const badge of badges) {
      expect(badge).toHaveAttribute("href", playUrl);
      expect(within(badge).getByRole("img")).toHaveAttribute("src", GOOGLE_PLAY_BADGE_SRC);
    }
    expect(document.querySelector("footer")).toHaveTextContent(
      "Google Play and the Google Play logo are trademarks of Google LLC.",
    );
  });
});
