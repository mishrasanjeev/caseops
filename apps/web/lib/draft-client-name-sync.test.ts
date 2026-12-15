import { describe, expect, it } from "vitest";

import { syncEditedClientNameInDraftBody } from "@/lib/draft-client-name-sync";

const AFFIDAVIT_BODY = [
  "IN THE HIGH COURT OF DELHI AT NEW DELHI",
  "IN THE MATTER OF:",
  "ZENITH HEALTHCARE PVT. LTD.",
  "...Petitioner",
  "",
  "AFFIDAVIT",
  "1. That Zenith Healthcare Pvt. Ltd. is a company duly incorporated under the Companies Act, 2013.",
  "2. That the cause of action arose on 12-03-2025.",
  "",
  "VERIFICATION",
  "Verified at New Delhi on behalf of ZENITH HEALTHCARE PVT. LTD. that the contents above are true.",
  "",
  "For Zenith Healthcare Pvt. Ltd.",
  "Authorized Signatory",
].join("\n");

describe("syncEditedClientNameInDraftBody (BUG-10)", () => {
  it("replaces all remaining case-insensitive occurrences when paragraph 1 client name is shortened", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company",
      "1. That Zenith Healthcare Pvt. is a company",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt.");
    expect(result.body).not.toMatch(/Zenith Healthcare Pvt\. Ltd\./i);
    expect(result.body.match(/Zenith Healthcare Pvt\./g)).toHaveLength(4);
    expect(result.body).toContain("IN THE MATTER OF:\nZenith Healthcare Pvt.\n...Petitioner");
    expect(result.body).toContain("on behalf of Zenith Healthcare Pvt. that");
    expect(result.body).toContain("For Zenith Healthcare Pvt.\nAuthorized Signatory");
  });

  it("works when the clientName argument is uppercase and the user edits the heading", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith Healthcare Pvt.",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "ZENITH HEALTHCARE PVT. LTD.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt.");
    expect(result.body.match(/Zenith Healthcare Pvt\./g)).toHaveLength(4);
  });

  it("propagates word replacements inside the client name", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company",
      "1. That Zenith Health Solutions Pvt. Ltd. is a company",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Zenith Health Solutions Pvt. Ltd.");
    expect(result.body.match(/Zenith Health Solutions Pvt\. Ltd\./g)).toHaveLength(4);
  });

  it("propagates full replacement of the client name", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "For Zenith Healthcare Pvt. Ltd.",
      "For Apex Pharma LLP",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Apex Pharma LLP");
    expect(result.body.match(/Apex Pharma LLP/g)).toHaveLength(4);
  });

  it("propagates casing-only changes to remaining non-matching occurrences without double counting", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith Healthcare Pvt. Ltd.",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    // Only the verification block was still ALL CAPS; the other two already matched.
    expect(result.replacementsApplied).toBe(1);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt. Ltd.");
    expect(result.body).not.toContain("ZENITH HEALTHCARE PVT. LTD.");
    expect(result.body.match(/Zenith Healthcare Pvt\. Ltd\./g)).toHaveLength(4);
  });

  it("propagates client name edit while preserving unrelated edits in another paragraph", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company",
      "1. That Zenith Healthcare Pvt. is a company",
    ).replace("12-03-2025", "18-04-2025");

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt.");
    expect(result.body).toContain("18-04-2025");
    expect(result.body.match(/Zenith Healthcare Pvt\./g)).toHaveLength(4);
  });

  it("propagates client name edit when another word on the same line is also edited", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company duly incorporated under the Companies Act, 2013.",
      "1. That Zenith Healthcare Pvt. is a company duly incorporated under the Companies Act, 1956.",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(3);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt.");
    expect(result.body).toContain("Companies Act, 1956.");
    expect(result.body.match(/Zenith Healthcare Pvt\./g)).toHaveLength(4);
  });

  it("updates remaining occurrences when two occurrences were manually changed to the same name", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith Healthcare Pvt.",
    ).replace(
      "For Zenith Healthcare Pvt. Ltd.",
      "For Zenith Healthcare Pvt.",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result.replacementsApplied).toBe(2);
    expect(result.updatedName).toBe("Zenith Healthcare Pvt.");
    expect(result.body.match(/Zenith Healthcare Pvt\./g)).toHaveLength(4);
  });

  it("leaves the draft untouched when editing a non-client sentence", () => {
    const edited = AFFIDAVIT_BODY.replace("12-03-2025", "19-03-2025");

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
  });

  it("leaves the draft untouched when the client name appears only once", () => {
    const singleBody = "1. That Zenith Healthcare Pvt. Ltd. is the applicant.";
    const edited = "1. That Zenith Healthcare Pvt. is the applicant.";

    const result = syncEditedClientNameInDraftBody(
      singleBody,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
  });

  it("does not trigger when inserting prose right after the client name", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company",
      "1. That Zenith Healthcare Pvt. Ltd., acting through its director, is a company",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
  });

  it("does not trigger when the paragraph containing the client name is deleted or completely rewritten", () => {
    const deletedPara = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company duly incorporated under the Companies Act, 2013.\n",
      "",
    );
    expect(
      syncEditedClientNameInDraftBody(
        AFFIDAVIT_BODY,
        deletedPara,
        "Zenith Healthcare Pvt. Ltd.",
      ),
    ).toEqual({
      body: deletedPara,
      replacementsApplied: 0,
      updatedName: null,
    });

    const rewrittenPara = AFFIDAVIT_BODY.replace(
      "1. That Zenith Healthcare Pvt. Ltd. is a company duly incorporated under the Companies Act, 2013.",
      "1. The Applicant is a duly incorporated entity under Indian law.",
    );
    expect(
      syncEditedClientNameInDraftBody(
        AFFIDAVIT_BODY,
        rewrittenPara,
        "Zenith Healthcare Pvt. Ltd.",
      ),
    ).toEqual({
      body: rewrittenPara,
      replacementsApplied: 0,
      updatedName: null,
    });
  });

  it("does not guess when multiple occurrences are edited to conflicting names", () => {
    const edited = AFFIDAVIT_BODY.replace(
      "ZENITH HEALTHCARE PVT. LTD.",
      "Zenith Healthcare Pvt.",
    ).replace(
      "For Zenith Healthcare Pvt. Ltd.",
      "For Zenith Pharma Ltd.",
    );

    const result = syncEditedClientNameInDraftBody(
      AFFIDAVIT_BODY,
      edited,
      "Zenith Healthcare Pvt. Ltd.",
    );

    expect(result).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
  });

  it("does not double-replace when the updated name extends the original word", () => {
    const original = "Heading: Acme Corp\nBody: Acme Corp submits this reply.\nFor Acme Corp";
    const edited = "Heading: Acme Corporation\nBody: Acme Corp submits this reply.\nFor Acme Corp";

    const result = syncEditedClientNameInDraftBody(original, edited, "Acme Corp");

    expect(result.replacementsApplied).toBe(2);
    expect(result.updatedName).toBe("Acme Corporation");
    expect(result.body).toBe(
      "Heading: Acme Corporation\nBody: Acme Corporation submits this reply.\nFor Acme Corporation",
    );
  });

  it("returns unchanged for null, empty, or too-short client names", () => {
    const edited = AFFIDAVIT_BODY.replace("Zenith Healthcare Pvt. Ltd.", "Zenith Healthcare Pvt.");
    expect(syncEditedClientNameInDraftBody(AFFIDAVIT_BODY, edited, null)).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
    expect(syncEditedClientNameInDraftBody(AFFIDAVIT_BODY, edited, "AB")).toEqual({
      body: edited,
      replacementsApplied: 0,
      updatedName: null,
    });
  });
});
