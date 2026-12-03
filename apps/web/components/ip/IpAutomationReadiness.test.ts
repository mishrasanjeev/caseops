import { describe, expect, it } from "vitest";

import type { IpFeatureReadiness } from "@/lib/api/endpoints";

import {
  displayedBlockedReasons,
  featureGroups,
  readinessReasonText,
  readinessSummary,
} from "./IpAutomationReadiness";

function feature(overrides: Partial<IpFeatureReadiness>): IpFeatureReadiness {
  return {
    feature_id: "registry_sync",
    available: false,
    reason: "tenant_disabled",
    blocked_reasons: ["tenant_disabled"],
    owner: "product-ip",
    required_capabilities: ["ip:registry_sync"],
    missing_capabilities: [],
    entitlement_key: "ip_registry_sync",
    entitled: true,
    rollout_flag: "ip_registry_sync_enabled",
    rollout_enabled: true,
    rollout_expires_at: null,
    manual_fallback_feature_id: "manual_docketing",
    ...overrides,
  } as IpFeatureReadiness;
}

describe("IP readiness while a feature waits on a provider (December 3)", () => {
  const registry = feature({
    reason: "tenant_disabled",
    blocked_reasons: ["tenant_disabled", "provider_not_configured"],
  });

  it("names the provider gap and drops the setup step nobody in the workspace can complete", () => {
    expect(displayedBlockedReasons(registry)).toEqual(["provider_not_configured"]);
    expect(featureGroups(registry)).toEqual(["provider"]);
    const text = readinessReasonText(registry);
    expect(text).toMatch(/^Waiting on a provider\. CaseOps has no approved provider connection/);
    expect(text).not.toMatch(/Needs setup|switch it on in Workspace configuration/);
  });

  it("keeps every other gate, in group order", () => {
    const paused = feature({
      reason: "incident_kill_switch",
      blocked_reasons: ["incident_kill_switch", "missing_capability", "tenant_disabled", "provider_not_configured"],
    });
    expect(displayedBlockedReasons(paused)).toEqual([
      "provider_not_configured",
      "missing_capability",
      "incident_kill_switch",
    ]);
  });

  it("leaves features without a provider gap unchanged", () => {
    const setup = feature({
      feature_id: "deadline_automation",
      blocked_reasons: ["workspace_not_configured"],
      reason: "workspace_not_configured",
    });
    expect(displayedBlockedReasons(setup)).toEqual(["workspace_not_configured"]);
    expect(readinessReasonText(setup)).toMatch(/^Needs setup\./);
  });

  it("counts the provider group in the summary instead of setup", () => {
    const setup = feature({
      feature_id: "deadline_automation",
      blocked_reasons: ["workspace_not_configured"],
      reason: "workspace_not_configured",
    });
    expect(readinessSummary([registry, setup], true)).toBe(
      "Manual docketing is available. 2 IP features are unavailable: 1 waiting on a provider, 1 needs setup.",
    );
  });
});
