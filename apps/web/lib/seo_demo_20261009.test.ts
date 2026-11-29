import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { demoAdmissionSchema, demoSources } from "./demo-admission";

const payload = {
  contact_name: "Offline Demo Advocate",
  contact_email: "demo@example.com",
  segment: "solo",
  role: "solo_advocate",
  intent: "demo",
  source: "homepage",
  idempotency_key: "00000000-0000-4000-8000-000000000001",
  privacy_notice_version: "2026-10-09",
};

describe("seo_demo_20261009 explicit admission allowlists", () => {
  it.each(["2026-10-09", "2026-10-21"])("retains exact notice %s without promoting it to a notification grant", (privacy_notice_version) => {
    const admitted = { ...payload, privacy_notice_version };
    expect(demoAdmissionSchema.parse(admitted)).toEqual(admitted);
    expect(demoAdmissionSchema.parse(admitted)).not.toHaveProperty("notification_eligible");
  });

  it.each([undefined, "2026-10-20", "2026-10-22", "approved"])("rejects missing or unreviewed notice %s", (privacy_notice_version) => {
    expect(demoAdmissionSchema.safeParse({ ...payload, privacy_notice_version }).success).toBe(false);
  });

  it("requires a UUID admission nonce, not an arbitrary credential string", () => {
    expect(demoAdmissionSchema.safeParse(payload).success).toBe(true);
    expect(demoAdmissionSchema.safeParse({ ...payload, idempotency_key: "not-a-uuid" }).success).toBe(false);
  });

  it.each(demoSources)("admits canonical source %s without changing attribution", (source) => {
    expect(demoAdmissionSchema.parse({ ...payload, source })).toEqual({ ...payload, source });
  });

  it.each(["source", "segment", "role", "intent"] as const)(
    "rejects prototype keys in %s rather than interpreting inherited properties as enum members",
    (field) => {
      for (const value of ["constructor", "__proto__"]) {
        const parsed = demoAdmissionSchema.safeParse({ ...payload, [field]: value });
        expect(parsed.success, `${field}=${value}`).toBe(false);
        if (!parsed.success) expect(parsed.error.issues.map((issue) => issue.path)).toContainEqual([field]);
      }
    },
  );

  it.each(["url", "query", "referrer", "utm_json", "notification_eligible", "notification_policy", "notification_purpose", "automated_request", "created_at"])("rejects unreviewed attribution or server-owned field %s", (field) => {
    expect(demoAdmissionSchema.safeParse({ ...payload, [field]: "private-do-not-retain" }).success).toBe(false);
  });
});

describe("public legal-safety claims reflect bounded checks", () => {
  it.each([
    ["solo-lawyers", /no cross-statute confusion|Fact gaps render as placeholders|fact placeholders for anything not in the record/i, "not every attribution error"],
    ["law-firms", /Every substantive output is grounded|not a polished hallucination|Substantive output is grounded|catches BNS/i,
      "Generated output can contain legal or factual errors"],
    ["general-counsels", /Every line is traceable|Every duty becomes a task/i,
      "Per-line provenance is not guaranteed"],
  ] as const)("qualifies the %s claim", (page, prohibited, limitation) => {
    const source = readFileSync(path.join(process.cwd(), "app", page, "page.tsx"), "utf8");
    expect(prohibited.test(source), "Unqualified legal-safety promise").toBe(false);
    expect(source.includes(limitation), "Missing explicit legal-review limitation").toBe(true);
  });

  it.each([
    // The guide body is shared by /guide and /app/guide.
    ["components/guide/GuideContent.tsx", /is never confused|every inline citation (?:has a source|resolves)|Every\s+fact gap|CaseOps will refuse to invent facts|Missing facts render as|first pass finishes in|every piece of content|grounded in named/i,
      "Review the Act and subsection before use"],
    ["components/marketing/ProductGallery.tsx", /Every inline citation resolves|Fact gaps render as/i,
      "Check proposed citations and facts before use"],
    ["components/marketing/Features.tsx", /Every answer is grounded/i,
      "source links do not guarantee correctness"],
    ["lib/marketing-content.ts", /Every substantive answer is grounded|Weak-evidence prompts return/i,
      "A citation or refusal is not a guarantee"],
    ["components/marketing/Security.tsx", /AI that refuses to guess|Weak-evidence prompts return/i,
      "cannot detect every unsupported claim"],
  ] as const)("qualifies shared public claims in %s", (file, prohibited, limitation) => {
    const source = readFileSync(path.join(process.cwd(), file), "utf8");
    expect(prohibited.test(source), "Unqualified shared legal-safety promise").toBe(false);
    expect(source.includes(limitation), "Missing shared legal-review limitation").toBe(true);
  });
});
