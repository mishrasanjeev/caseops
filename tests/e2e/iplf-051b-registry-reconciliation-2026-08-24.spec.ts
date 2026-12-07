import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-051b-registry-reconciliation-2026-08-24.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-051b-registry-reconciliation-2026-08-24.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-051b-registry-reconciliation-2026-08-24.body.cjs") => require("./iplf-051b-registry-reconciliation-2026-08-24.body.cjs");

test("IPLF-051 reconciles immutable registry evidence without claiming a provider call", async ({
  page,
}) => body().iplf051ReconcilesImmutableRegistryEvidence({ page }));
