import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/config", () => ({ API_BASE_URL: "https://api.caseops.test" }));

import {
  apiOrExternalHref,
  authorityViewerHref,
  checkExternalHref,
  externalHref,
  internalAppHref,
  safeExternalHttpsUrl,
  safeMailtoHref,
  viewerBackHref,
} from "@/lib/safe-href";

// Real stored shapes: corpus ingest writes the court PDF's bare file name.
const CORPUS_FILE = "DLHC010459842019_1_2023-02-14.pdf";

describe("externalHref", () => {
  it("accepts only absolute http(s) addresses with a host", () => {
    expect(externalHref("https://www.sci.gov.in/judgment/77.pdf")).toBe(
      "https://www.sci.gov.in/judgment/77.pdf",
    );
    expect(externalHref("  http://ipindia.gov.in/journal  ")).toBe("http://ipindia.gov.in/journal");
  });

  it("refuses values a browser would resolve inside CaseOps or execute", () => {
    for (const value of [
      CORPUS_FILE,
      "judgments/77.pdf",
      "/app/courts/delhi-hc",
      "//evil.example/x",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://files.example/x",
      "https://user:secret@example.com/",
      "",
      "   ",
      null,
      undefined,
      42,
    ]) {
      expect(externalHref(value), String(value)).toBeNull();
    }
  });

  it("names the reason a value is not a link", () => {
    expect(checkExternalHref(CORPUS_FILE).reason).toBe("Not a web address");
    expect(checkExternalHref("javascript:alert(1)").reason).toBe("Unsupported link type");
    expect(checkExternalHref(null).reason).toBe("No link is recorded");
    expect(checkExternalHref("https://a:b@example.com").reason).toBe(
      "The link contains sign-in details",
    );
  });
});

describe("internalAppHref", () => {
  it("accepts absolute in-app paths only", () => {
    expect(internalAppHref("/app/matters/42/documents/7/view")).toBe(
      "/app/matters/42/documents/7/view",
    );
    for (const value of [
      CORPUS_FILE,
      "app/matters/42",
      "//evil.example",
      "/\\evil.example",
      "https://evil.example/app",
      "/app/x\nSet-Cookie",
      null,
    ]) {
      expect(internalAppHref(value), String(value)).toBeNull();
    }
  });
});

describe("apiOrExternalHref", () => {
  it("serves /api/ paths from the API origin and nothing relative", () => {
    expect(apiOrExternalHref("/api/case-tracking/updates/1/source")).toBe(
      "https://api.caseops.test/api/case-tracking/updates/1/source",
    );
    expect(apiOrExternalHref("https://ecourts.gov.in/order.pdf")).toBe(
      "https://ecourts.gov.in/order.pdf",
    );
    expect(apiOrExternalHref("/app/matters/1")).toBeNull();
    expect(apiOrExternalHref(CORPUS_FILE)).toBeNull();
  });
});

describe("authorityViewerHref", () => {
  it("builds the viewer route from the authority id and a safe return path", () => {
    expect(authorityViewerHref("auth-1")).toBe("/app/research/authorities/auth-1");
    expect(authorityViewerHref("a/b", "/app/courts/delhi-hc")).toBe(
      "/app/research/authorities/a%2Fb?from=%2Fapp%2Fcourts%2Fdelhi-hc",
    );
    expect(authorityViewerHref("auth-1", "https://evil.example")).toBe(
      "/app/research/authorities/auth-1",
    );
  });

  it("returns only to court or research pages", () => {
    expect(viewerBackHref("/app/courts/judges/j-1")).toBe("/app/courts/judges/j-1");
    expect(viewerBackHref("/app/research")).toBe("/app/research");
    expect(
      viewerBackHref(
        "/app/research?q=bail&mode=keyword&forum=high_court&court=Madras&type=judgment&act=Section+138&lang=mr&short=1&page=1",
      ),
    ).toBe(
      "/app/research?q=bail&mode=keyword&forum=high_court&court=Madras&type=judgment&act=Section+138&lang=mr&short=1&page=1",
    );
    expect(viewerBackHref("/app/research?mode=answer&answer=ans-42")).toBe(
      "/app/research?mode=answer&answer=ans-42",
    );
    expect(
      viewerBackHref("/app/research/brief-analysis?run=run-7&tab=counter"),
    ).toBe("/app/research/brief-analysis?run=run-7&tab=counter");
    expect(viewerBackHref("/app/admin/users")).toBeNull();
    expect(viewerBackHref("/app/courts/x?next=https://evil")).toBeNull();
    expect(viewerBackHref("/app/research?next=https://evil")).toBeNull();
    expect(viewerBackHref("/app/research?q=https://evil.example")).toBeNull();
    expect(viewerBackHref("//evil.example")).toBeNull();
  });
});

describe("safeExternalHttpsUrl", () => {
  it("accepts only absolute https URLs without credentials or control chars on HTTPS origins", () => {
    const prodOrigin = { protocol: "https:", hostname: "app.caseops.ai" };
    expect(
      safeExternalHttpsUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=1",
        prodOrigin,
      ),
    ).toBe("https://accounts.google.com/o/oauth2/v2/auth?client_id=1");
    for (const bad of [
      "http://accounts.google.com/auth",
      "http://127.0.0.1:8000/_e2e/calendar-oauth/authorize?state=1",
      "http://localhost:3000/callback",
      "javascript:alert(1)",
      "data:text/html,hi",
      "//evil.example/oauth",
      "https://user:pass@checkout.example/pay",
      "https://checkout.example/\nSet-Cookie:a=1",
      "",
      null,
    ]) {
      expect(safeExternalHttpsUrl(bad, prodOrigin), String(bad)).toBeNull();
    }
  });

  it("permits loopback http emulator targets only when the active origin is loopback http", () => {
    const loopbackOrigin = { protocol: "http:", hostname: "127.0.0.1" };
    expect(
      safeExternalHttpsUrl(
        "http://127.0.0.1:8000/_e2e/calendar-oauth/authorize?state=1",
        loopbackOrigin,
      ),
    ).toBe("http://127.0.0.1:8000/_e2e/calendar-oauth/authorize?state=1");
    expect(safeExternalHttpsUrl("http://accounts.google.com/auth", loopbackOrigin)).toBeNull();
    expect(safeExternalHttpsUrl("http://user:pass@127.0.0.1:8000/auth", loopbackOrigin)).toBeNull();
    expect(safeExternalHttpsUrl("javascript:alert(1)", loopbackOrigin)).toBeNull();
  });
});

describe("safeMailtoHref", () => {
  it("accepts plain emails and blocks header-injection characters", () => {
    expect(safeMailtoHref("counsel@asterlegal.in")).toBe("mailto:counsel@asterlegal.in");
    for (const bad of [
      "counsel@asterlegal.in?bcc=evil@attacker.test&subject=phish",
      "counsel@asterlegal.in#frag",
      "counsel@asterlegal.in\r\nBcc:evil@test.com",
      "not-an-email",
      "",
      null,
    ]) {
      expect(safeMailtoHref(bad), String(bad)).toBeNull();
    }
  });
});
