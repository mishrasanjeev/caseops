import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

describe("next dev server config", () => {
  it("allows the loopback origins used by local Playwright runs", () => {
    expect(nextConfig.allowedDevOrigins).toEqual(
      expect.arrayContaining(["127.0.0.1", "localhost"]),
    );
  });
});

describe("page metadata", () => {
  // Next streams a page's title in after the page for every user agent that
  // `htmlLimitedBots` does not match. A browser served that way can show a
  // page with no <title> for a third of a second after a link is followed
  // (see next.config.ts), so no browser may be left unmatched.
  it.each([
    ["Chrome on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"],
    ["Safari on iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1"],
    ["Firefox on Linux", "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0"],
    ["Chrome on Android", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"],
  ])("sends the title with the page head to %s", (_name, userAgent) => {
    expect(nextConfig.htmlLimitedBots?.test(userAgent)).toBe(true);
  });
});
