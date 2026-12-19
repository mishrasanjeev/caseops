import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { readNativeLinkConfigMock } = vi.hoisted(() => ({
  readNativeLinkConfigMock: vi.fn(),
}));

vi.mock("./native-link-config.cjs", () => ({
  readNativeLinkConfig: readNativeLinkConfigMock,
}));

import { loadNativeLinkPolicy } from "@/lib/native-link-policy.server";
import {
  DISABLED_NATIVE_LINK_POLICY,
  LOCAL_NATIVE_LINK_POLICY,
} from "@/lib/native-link-policy.cjs";

describe("loadNativeLinkPolicy", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    readNativeLinkConfigMock.mockReset();
    delete process.env.NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE;
    delete process.env.CASEOPS_NATIVE_LINK_CONFIG_FILE;
    delete process.env.CASEOPS_NATIVE_LINK_CONFIG_SHA256;
    delete process.env.NEXT_PUBLIC_APP_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns DISABLED_NATIVE_LINK_POLICY when unconfigured outside local acceptance", () => {
    expect(loadNativeLinkPolicy()).toBe(DISABLED_NATIVE_LINK_POLICY);
    expect(readNativeLinkConfigMock).not.toHaveBeenCalled();
  });

  it("reads configured native link policy when env vars are set", () => {
    const customPolicy = { enabled: true };
    readNativeLinkConfigMock.mockReturnValue({ projections: { policy: customPolicy } });
    process.env.CASEOPS_NATIVE_LINK_CONFIG_FILE = "/app/native-links/production.json";
    process.env.CASEOPS_NATIVE_LINK_CONFIG_SHA256 = "a".repeat(64);

    expect(loadNativeLinkPolicy()).toBe(customPolicy);
    expect(readNativeLinkConfigMock).toHaveBeenCalledWith(process.env);
  });

  it("returns LOCAL_NATIVE_LINK_POLICY for valid isolated HTTPS loopback origin", () => {
    process.env.NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE = "1";
    process.env.NEXT_PUBLIC_APP_URL = "https://127.0.0.1:3443";

    expect(loadNativeLinkPolicy()).toBe(LOCAL_NATIVE_LINK_POLICY);
  });

  it("refuses local acceptance when config is also set, protocol is non-https, host is non-loopback, path is present, or port is out of range", () => {
    process.env.NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE = "1";

    // Non-https
    process.env.NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3443";
    expect(() => loadNativeLinkPolicy()).toThrow("ISOLATED_LOCAL_NATIVE_POLICY_REQUIRED");

    // Non-loopback host
    process.env.NEXT_PUBLIC_APP_URL = "https://caseops.ai:3443";
    expect(() => loadNativeLinkPolicy()).toThrow("ISOLATED_LOCAL_NATIVE_POLICY_REQUIRED");

    // Non-root path
    process.env.NEXT_PUBLIC_APP_URL = "https://localhost:3443/app";
    expect(() => loadNativeLinkPolicy()).toThrow("ISOLATED_LOCAL_NATIVE_POLICY_REQUIRED");

    // Privileged port < 1024
    process.env.NEXT_PUBLIC_APP_URL = "https://localhost:443";
    expect(() => loadNativeLinkPolicy()).toThrow("ISOLATED_LOCAL_NATIVE_POLICY_REQUIRED");

    // Configured alongside local acceptance
    process.env.NEXT_PUBLIC_APP_URL = "https://localhost:8443";
    process.env.CASEOPS_NATIVE_LINK_CONFIG_FILE = "/tmp/prod.json";
    expect(() => loadNativeLinkPolicy()).toThrow("ISOLATED_LOCAL_NATIVE_POLICY_REQUIRED");
  });
});
