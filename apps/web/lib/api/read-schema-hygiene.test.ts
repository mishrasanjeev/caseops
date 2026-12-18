import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(__dirname, "../..");
const API_DIR = path.join(WEB_ROOT, "lib/api");

describe("Frontend API read-schema hygiene & error-formatting guardrails", () => {
  it("keeps QueryErrorState routed through apiErrorMessage instead of raw err.message", () => {
    const source = readFileSync(
      path.join(WEB_ROOT, "components/ui/QueryErrorState.tsx"),
      "utf8",
    );
    expect(source).toContain("apiErrorMessage(");
    expect(source).not.toMatch(/if\s*\(\s*err\s+instanceof\s+Error\s*&&\s*err\.message\s*\)\s*return\s+err\.message/);
  });

  it("forbids importing field-validation write-hygiene helpers into any lib/api module other than ip-patents write commands", () => {
    const apiFiles = readdirSync(API_DIR).filter(
      (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
    );
    const importers = apiFiles.filter((name) =>
      readFileSync(path.join(API_DIR, name), "utf8").includes("field-validation"),
    );
    // Only ip-patents.ts currently validates outbound mutation payloads in lib/api,
    // and its persisted read schemas (patentFamilySchema, patentApplicationSchema,
    // patentPartySchema) must NEVER reuse those write-time hygiene schemas.
    expect(importers).toEqual(["ip-patents.ts"]);

    const patentsSource = readFileSync(path.join(API_DIR, "ip-patents.ts"), "utf8");
    expect(patentsSource).toContain("facts: persistedPatentFamilyFactsSchema");
    expect(patentsSource).toContain("facts: persistedPatentApplicationFactsSchema");
    expect(patentsSource).toContain("fact: persistedPatentPartyFactSchema");
    const patentPartyBlock = patentsSource.match(
      /export const patentPartySchema\s*=\s*z\.object\(\{[\s\S]*?\}\)\.strict\(\);/,
    )?.[0];
    expect(patentPartyBlock).toBeTruthy();
    expect(patentPartyBlock).not.toContain("meaningfulText(");
  });
});
