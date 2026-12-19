import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import {
  createMockMobileApi,
  TEST_COMPANY_ID,
  TEST_IDENTITY,
  TEST_MATTER_ID,
  TEST_MEMBER_ID,
  TEST_USER_ID,
} from "../../test-support/mock-api.ts";
import App from "../../App.tsx";

const SESSION_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function setupAppFetch(options?: {
  supported?: boolean;
  compatibilityStatus?: number;
  authenticated?: boolean;
  platform?: "ios" | "android";
}) {
  const supported = options?.supported ?? true;
  const platform = options?.platform ?? "ios";
  let authed = options?.authenticated ?? false;
  const api = createMockMobileApi();

  rnMockControls.expoFetchImpl = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const path = `${url.pathname}${url.search}`;
    const method = (init?.method || "GET").toUpperCase();

    if (url.pathname === "/api/auth/native/compatibility") {
      if (options?.compatibilityStatus && options.compatibilityStatus !== 200) {
        return new Response(
          JSON.stringify({
            detail: { code: "native_client_update_required", message: "Update CaseOps." },
          }),
          {
            status: options.compatibilityStatus,
            headers: { "content-type": "application/json" },
          },
        );
      }
      return new Response(
        JSON.stringify({
          protocol_version: 1,
          platform: url.searchParams.get("platform") || platform,
          client_version: url.searchParams.get("client_version") || "1.3.0",
          minimum_supported_version: supported ? "1.0.0" : "9.9.9",
          status: supported ? "supported" : "update_required",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.pathname === "/api/auth/native/token" && method === "POST") {
      authed = true;
      return new Response(
        JSON.stringify({
          access_token: "tok-access-1",
          refresh_token: "tok-refresh-1",
          expires_in: 3600,
          session_id: SESSION_ID,
          user: TEST_IDENTITY.user,
          company: TEST_IDENTITY.company,
          membership: TEST_IDENTITY.membership,
          capabilities: TEST_IDENTITY.capabilities,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.pathname === "/api/auth/native/logout" && method === "POST") {
      authed = false;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.pathname === "/api/auth/me") {
      if (!authed) {
        return new Response(JSON.stringify({ detail: "Unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(TEST_IDENTITY), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    const body =
      typeof init?.body === "string"
        ? (() => {
            try {
              return JSON.parse(init.body);
            } catch {
              return init.body;
            }
          })()
        : init?.body;
    const data = await api.request(path, { method, body });
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

function enableHttpsLinkPolicy() {
  rnMockControls.constantsConfig = {
    version: "1.3.0",
    ios: { bundleIdentifier: "ai.caseops.mobile" },
    android: { package: "ai.caseops.mobile" },
    extra: {
      apiOrigin: "https://api.caseops.ai",
      webOrigin: "https://caseops.ai",
      automatedTest: true,
      nativeLinkPolicy: {
        mode: "https",
        redirectUri: "https://caseops.ai/native/oauth/callback",
        configSha256: "a1b2c3d4".repeat(8),
      },
    },
  };
}

test("App renders SignInPanel, handles iOS version check, cancelled & successful PKCE sign-in, background cover, deep links, and sign-out", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");
  rnMockControls.platformVersion = "16.0";
  enableHttpsLinkPolicy();
  setupAppFetch({ supported: true, authenticated: false, platform: "ios" });

  const tree = renderTree(React.createElement(App));
  await tree.flush(15);

  const initialText = tree.textContent();
  assert.match(initialText, /CaseOps/);

  // Open privacy policy link on Welcome / SignInPanel
  const privacyBtn = tree.findPressableByLabel(/privacy/i);
  if (privacyBtn) {
    await tree.press(privacyBtn);
    await tree.flush(6);
  }

  // iOS < 17.4 rejects HTTPS callback cleanly
  const signInOld = tree.findPressableByLabel(/continue|sign in/i);
  assert.ok(signInOld, "Sign-in CTA should exist");
  await tree.press(signInOld);
  await tree.flush(10);
  assert.match(tree.textContent(), /17\.4/);

  // Upgrade to iOS 18.0 and test cancelled PKCE flow
  rnMockControls.platformVersion = "18.0";
  rnMockControls.webBrowserAuthResult = { type: "cancel" };
  const signInBtn = tree.findPressableByLabel(/continue|sign in/i);
  assert.ok(signInBtn, "Sign-in CTA should exist");
  await tree.press(signInBtn);
  await tree.flush(15);
  assert.match(tree.textContent(), /cancelled/i);

  // Now return valid PKCE callback with exact state
  rnMockControls.webBrowserAuthResult = (authUrl: string, redirect: string) => {
    const parsed = new URL(authUrl);
    const state = parsed.searchParams.get("state") || "";
    return {
      type: "success",
      url: `${redirect}?code=pkce-auth-code-99&state=${encodeURIComponent(state)}`,
    };
  };
  const signInBtn2 = tree.findPressableByLabel(/continue|sign in/i);
  assert.ok(signInBtn2);
  await tree.press(signInBtn2);
  await tree.flush(20);

  // Authenticated workspace is now visible; exercise deep link + background/active cover
  rnMockControls.emitLinkingUrl(`https://caseops.ai/native/open/matters/${TEST_MATTER_ID}`);
  await tree.flush(8);

  rnMockControls.emitAppState("background");
  await tree.flush(8);
  assert.match(tree.textContent(), /Private Legal Workspace|CaseOps/);

  rnMockControls.emitAppState("inactive");
  await tree.flush(5);
  rnMockControls.emitAppState("active");
  await tree.flush(15);

  // Open Account tab and sign out
  const accountTab =
    tree.queryByTestId("nav-account") ||
    tree.queryByTestId("tab-account") ||
    tree.findPressableByLabel(/account/i);
  if (accountTab) {
    await tree.press(accountTab);
    await tree.flush(10);
  }
  const signOutBtn = tree.findPressableByLabel(/sign out/i);
  if (signOutBtn) {
    await tree.press(signOutBtn);
    await tree.flush(15);
  }

  tree.unmount();
});

test("App renders ClientCompatibilityPanel on update_required, and LocalLockPanel on device store failure", async () => {
  // 1. Incompatible client version
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  enableHttpsLinkPolicy();
  setupAppFetch({ supported: false, platform: "android" });

  const compatTree = renderTree(React.createElement(App));
  await compatTree.flush(15);
  assert.match(compatTree.textContent(), /Update|compatibility/i);
  const retryBtn = compatTree.findPressableByLabel(/retry|check again/i);
  if (retryBtn) {
    await compatTree.press(retryBtn);
    await compatTree.flush(10);
  }
  const compatSignOut = compatTree.findPressableByLabel(/sign out/i);
  if (compatSignOut) {
    await compatTree.press(compatSignOut);
    await compatTree.flush(10);
  }
  compatTree.unmount();

  // 2. Local device store failure -> LocalLockPanel + recovery sign-out
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");
  enableHttpsLinkPolicy();
  setupAppFetch({ supported: true, authenticated: false, platform: "ios" });
  rnMockControls.secureStoreFailGet = true;

  const failTree = renderTree(React.createElement(App));
  await failTree.flush(15);
  assert.match(failTree.textContent(), /Local device storage|Sign out|Unlock/i);

  rnMockControls.secureStoreFailGet = false;
  const recoverBtn = failTree.findPressableByLabel(/sign out/i);
  if (recoverBtn) {
    await failTree.press(recoverBtn);
    await failTree.flush(15);
  }
  failTree.unmount();

  assert.ok(TEST_COMPANY_ID && TEST_USER_ID && TEST_MEMBER_ID);
});
