import { describe, expect, it } from "vitest";

import {
  buildDraftEntitySeeds,
  discoverRepeatedEntitiesFromBody,
  formatDraftEntitySyncNotice,
  syncEditedEntitiesInDraftBody,
} from "@/lib/draft-entity-sync";

const WRIT_PETITION_BODY = [
  "IN THE HIGH COURT OF DELHI AT NEW DELHI",
  "W.P.(C) No. 4821/2026",
  "CNR No.: DLHC010482102026",
  "Filing No.: F-2026-9910",
  "Filing Date: 14-03-2026",
  "",
  "IN THE MATTER OF:",
  "ZENITH HEALTHCARE PVT. LTD.",
  "...Petitioner",
  "VERSUS",
  "APEX LOGISTICS PRIVATE LIMITED",
  "...Respondent",
  "",
  "| Field | Particulars |",
  "| --- | --- |",
  "| Client Name | Zenith Healthcare Private Limited |",
  "| Opposing Party | Apex Logistics Pvt. Ltd. |",
  "| Court Name | High Court of Delhi |",
  "| Matter Number | W.P.(C) No. 4821/2026 |",
  "| CNR Number | DLHC010482102026 |",
  "| Filing Number | F-2026-9910 |",
  "| Filing Date | 14-03-2026 |",
  "| Client Address | 42 Connaught Place, New Delhi 110001 |",
  "| Advocate | Adv. Rajesh Sharma |",
  "| Law Firm | Veritas Chambers LLP |",
  "| Contact Email | rajesh.sharma@veritaschambers.in |",
  "| Contact Phone | +91 9811223344 |",
  "",
  "1. That Zenith  Healthcare  Pvt. Ltd., having its registered office at 42 Connaught Place, New Delhi 110001, approaches the High Court of Delhi under Article 226.",
  "2. That Apex Logistics Pvt. Ltd. failed to honour the supply contract; compare unrelated third party Apex Pharma LLP which is not a party.",
  "3. That this Writ Petition W.P.(C) No. 4821/2026 (CNR DLHC010482102026, Filing No. F-2026-9910 dated 14-03-2026) is filed through Advocate Rajesh Sharma of Veritas Chambers LLP.",
  "",
  "VERIFICATION",
  "Verified on behalf of Zenith Healthcare Pvt. Ltd. on 14-03-2026.",
  "",
  "Advocate for Petitioner: Adv. Rajesh Sharma",
  "Veritas Chambers LLP | rajesh.sharma@veritaschambers.in | +91 9811223344",
].join("\n");

const DEFAULT_SEEDS = buildDraftEntitySeeds({
  matter: {
    client_name: "Zenith Healthcare Pvt. Ltd.",
    opposing_party: "Apex Logistics Pvt. Ltd.",
    court_name: "High Court of Delhi",
    case_number: "W.P.(C) No. 4821/2026",
    cnr_number: "DLHC010482102026",
    responsible_lawyer_name: "Adv. Rajesh Sharma",
    responsible_lawyer_email: "rajesh.sharma@veritaschambers.in",
  },
  companyName: "Veritas Chambers LLP",
  contextManifest: {
    filing_number: "F-2026-9910",
    filing_date: "14-03-2026",
    client_address: "42 Connaught Place, New Delhi 110001",
    advocate_phone: "+91 9811223344",
  },
});

describe("syncEditedEntitiesInDraftBody (BUG-12)", () => {
  it("matches client name across capitalization, spacing, and Pvt. Ltd. / Private Limited variants while preserving exact user text", () => {
    const edited = WRIT_PETITION_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith MedTech Solutions LLP",
    );
    const result = syncEditedEntitiesInDraftBody(
      WRIT_PETITION_BODY,
      edited,
      DEFAULT_SEEDS,
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({
      kind: "client_name",
      label: "client name",
      updatedValue: "Zenith MedTech Solutions LLP",
      totalOccurrencesUpdated: 4,
    });
    expect(result.body.match(/Zenith MedTech Solutions LLP/g)).toHaveLength(4);
    expect(result.body).not.toMatch(/Zenith\s+Healthcare/i);
    // Unrelated entities remain completely untouched.
    expect(result.body).toContain("Apex Logistics Pvt. Ltd.");
    expect(result.body).toContain("Apex Pharma LLP");
    expect(formatDraftEntitySyncNotice(result)).toBe(
      "Updated 4 occurrences of client name in draft body (matter and client records unchanged).",
    );
  });

  it("propagates Opposing Party edits without touching a similarly named unrelated entity", () => {
    const edited = WRIT_PETITION_BODY.replace(
      "APEX LOGISTICS PRIVATE LIMITED",
      "Meridian Freight Services Pvt. Ltd.",
    );
    const result = syncEditedEntitiesInDraftBody(
      WRIT_PETITION_BODY,
      edited,
      DEFAULT_SEEDS,
    );

    expect(result.replacementsApplied).toBe(2);
    expect(result.body.match(/Meridian Freight Services Pvt\. Ltd\./g)).toHaveLength(3);
    expect(result.body).not.toMatch(/Apex Logistics/i);
    // Different entity with similar prefix MUST remain untouched.
    expect(result.body).toContain("Apex Pharma LLP");
  });

  it("propagates Advocate Name across Adv. and Advocate abbreviation variants", () => {
    const edited = WRIT_PETITION_BODY.replace(
      "| Advocate | Adv. Rajesh Sharma |",
      "| Advocate | Adv. Meera Nair |",
    );
    const result = syncEditedEntitiesInDraftBody(
      WRIT_PETITION_BODY,
      edited,
      DEFAULT_SEEDS,
    );

    expect(result.replacementsApplied).toBe(2);
    expect(result.body.match(/Adv\. Meera Nair/g)).toHaveLength(3);
    expect(result.body).not.toMatch(/Rajesh Sharma/i);
  });

  it("propagates Law Firm Name, Matter Number, CNR Number, Court Name, Filing Number, Filing Date, Client Address, and Advocate Contact Details", () => {
    const cases: Array<{
      name: string;
      search: string;
      replace: string;
      expectedCount: number;
    }> = [
      {
        name: "Law Firm Name",
        search: "| Law Firm | Veritas Chambers LLP |",
        replace: "| Law Firm | LexBridge Partners LLP |",
        expectedCount: 3,
      },
      {
        name: "Matter Number",
        search: "W.P.(C) No. 4821/2026",
        replace: "W.P.(C) No. 7710/2026",
        expectedCount: 3,
      },
      {
        name: "CNR Number",
        search: "CNR No.: DLHC010482102026",
        replace: "CNR No.: DLHC010998872026",
        expectedCount: 3,
      },
      {
        name: "Court Name",
        search: "| Court Name | High Court of Delhi |",
        replace: "| Court Name | High Court of Judicature at Bombay |",
        expectedCount: 3,
      },
      {
        name: "Filing Number",
        search: "Filing No.: F-2026-9910",
        replace: "Filing No.: F-2026-4455",
        expectedCount: 3,
      },
      {
        name: "Filing Date",
        search: "Filing Date: 14-03-2026",
        replace: "Filing Date: 28-04-2026",
        expectedCount: 4,
      },
      {
        name: "Client Address",
        search: "| Client Address | 42 Connaught Place, New Delhi 110001 |",
        replace: "| Client Address | 18 Nariman Point, Mumbai 400021 |",
        expectedCount: 2,
      },
      {
        name: "Advocate Email",
        search: "| Contact Email | rajesh.sharma@veritaschambers.in |",
        replace: "| Contact Email | meera.nair@lexbridge.in |",
        expectedCount: 2,
      },
      {
        name: "Advocate Phone",
        search: "| Contact Phone | +91 9811223344 |",
        replace: "| Contact Phone | +91 9820011223 |",
        expectedCount: 2,
      },
    ];

    for (const tc of cases) {
      const edited = WRIT_PETITION_BODY.replace(tc.search, tc.replace);
      const result = syncEditedEntitiesInDraftBody(
        WRIT_PETITION_BODY,
        edited,
        DEFAULT_SEEDS,
      );
      expect(result.replacementsApplied, tc.name).toBe(tc.expectedCount - 1);
      const insertedVal = tc.replace
        .replace(/^\|[^|]+\|\s*/, "")
        .replace(/\s*\|$/, "")
        .replace(/^[A-Za-z .]+:\s*/, "");
      expect(
        result.body.split(insertedVal).length - 1,
        `${tc.name} occurrences`,
      ).toBe(tc.expectedCount);
    }
  });

  it("synchronizes across subsequent revisions (Rev 1 -> Rev 2 -> Rev 3) even when the new name is no longer in Matter metadata", () => {
    const rev1 = WRIT_PETITION_BODY;
    // Revision 2 renames Zenith Healthcare -> Zenith BioLabs Pvt. Ltd.
    const rev2Input = rev1.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith BioLabs Pvt. Ltd.",
    );
    const rev2 = syncEditedEntitiesInDraftBody(rev1, rev2Input, DEFAULT_SEEDS);
    expect(rev2.body.match(/Zenith BioLabs Pvt\. Ltd\./g)).toHaveLength(4);

    // Revision 3 edits Zenith BioLabs Pvt. Ltd. -> Nova Diagnostics India LLP
    // while Matter metadata STILL holds the untouched original "Zenith Healthcare Pvt. Ltd.".
    const rev3Input = rev2.body.replace(
      "Zenith BioLabs Pvt. Ltd.",
      "Nova Diagnostics India LLP",
    );
    const rev3 = syncEditedEntitiesInDraftBody(
      rev2.body,
      rev3Input,
      DEFAULT_SEEDS,
    );
    expect(rev3.replacementsApplied).toBe(3);
    expect(rev3.body.match(/Nova Diagnostics India LLP/g)).toHaveLength(4);
    expect(rev3.body).not.toContain("Zenith BioLabs");
  });

  it("works template-agnostically on any future custom template with zero external seeds", () => {
    const customTemplateBody = [
      "COMMERCIAL ARBITRATION STATEMENT OF CLAIM",
      "Claimant: Horizon Infra Projects Ltd.",
      "Arbitral Tribunal: Justice K. Menon Sole Arbitrator",
      "Contract Reference: EPC-2025-882",
      "",
      "1. Horizon Infra Projects Limited entered into contract EPC-2025-882 for highway works.",
      "2. The Claimant, Horizon Infra Projects Ltd., submits this claim before Justice K. Menon Sole Arbitrator.",
      "3. All notices under EPC-2025-882 were duly served.",
    ].join("\n");

    const discovered = discoverRepeatedEntitiesFromBody(customTemplateBody);
    expect(discovered.map((d) => d.value)).toContain("Horizon Infra Projects Ltd.");
    expect(discovered.map((d) => d.value)).toContain("EPC-2025-882");

    const edited = customTemplateBody
      .replace("Claimant: Horizon Infra Projects Ltd.", "Claimant: Horizon Mobility Infra LLP")
      .replace("Contract Reference: EPC-2025-882", "Contract Reference: EPC-2026-999");

    const result = syncEditedEntitiesInDraftBody(customTemplateBody, edited, []);
    expect(result.changes).toHaveLength(2);
    expect(result.body.match(/Horizon Mobility Infra LLP/g)).toHaveLength(3);
    expect(result.body.match(/EPC-2026-999/g)).toHaveLength(3);
    expect(result.body).not.toContain("Horizon Infra Projects");
    expect(result.body).not.toContain("EPC-2025-882");
  });

  it("refuses ambiguous conflicting edits and never mutates input seed objects", () => {
    const seedsSnapshot = JSON.stringify(DEFAULT_SEEDS);
    const conflicting = WRIT_PETITION_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith Alpha LLP",
    ).replace(
      "Verified on behalf of Zenith Healthcare Pvt. Ltd.",
      "Verified on behalf of Zenith Beta LLP",
    );
    const result = syncEditedEntitiesInDraftBody(
      WRIT_PETITION_BODY,
      conflicting,
      DEFAULT_SEEDS,
    );
    expect(result.replacementsApplied).toBe(0);
    expect(result.body).toBe(conflicting);
    expect(JSON.stringify(DEFAULT_SEEDS)).toBe(seedsSnapshot);
  });
});
