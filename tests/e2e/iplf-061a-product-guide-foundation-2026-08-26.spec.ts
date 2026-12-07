import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-061a-product-guide-foundation-2026-08-26.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-061a-product-guide-foundation-2026-08-26.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-061a-product-guide-foundation-2026-08-26.body.cjs calls it.
import "../../docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-061a-product-guide-foundation-2026-08-26.body.cjs") => require("./iplf-061a-product-guide-foundation-2026-08-26.body.cjs");

test("IPLF-061A serves one versioned guide index and permission-aware command contract", async ({
  page,
}) => body().iplf061aServesOneVersionedGuide({ page }));
