import { beforeEach, describe, expect, it } from "vitest";

import type { BriefAnalysisResponse } from "@/lib/api/endpoints-brief-and-crosswalk";
import type { AuthSession } from "@/lib/api/schemas";
import {
  discardPersistedBriefRun,
  getPersistedBriefRun,
  listPersistedBriefRuns,
  savePersistedBriefRun,
} from "@/lib/brief-analysis-runs";
import { clearSession, storeSession } from "@/lib/session";

const MOCK_RESPONSE: BriefAnalysisResponse = {
  title: "Opposing brief on Section 34",
  generated_at: "2026-12-20T10:00:00Z",
  char_count: 1840,
  summary: {
    citations_audited: 2,
    corpus_resolved_citations: 2,
    unresolved_external_citations: 0,
    supra_or_ibid_resolved: 0,
    adverse_or_caution_signals: 1,
    overruled_or_adverse_count: 1,
    quotes_audited: 0,
    exact_quote_matches: 0,
    quote_discrepancies: 0,
    statutes_extracted: 1,
    new_code_crosswalk_matches: 0,
    counter_authorities_found: 1,
  },
  contested_propositions: [],
  cited_authorities: [],
  quote_audits: [],
  statute_references: [],
  counter_authorities: [],
};

function mockSession(companyId: string, userId: string): AuthSession {
  return {
    company: {
      id: companyId,
      name: "Aster Chambers",
      slug: "aster",
      company_type: "law_firm",
    },
    user: {
      id: userId,
      email: "counsel@aster.in",
      full_name: "Asha Rao",
    },
    membership: {
      id: `mem-${userId}`,
      role: "partner",
    },
    capabilities: ["authorities:search"],
  } as unknown as AuthSession;
}

describe("brief-analysis-runs", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("isolates persisted brief runs by company and user, caps history at 20, and purges on clearSession()", () => {
    // Unauthenticated context never writes to localStorage
    const anon = savePersistedBriefRun({
      briefText: "Written submissions on limitation",
      response: MOCK_RESPONSE,
    });
    expect(anon.id).toBeTruthy();
    expect(listPersistedBriefRuns()).toEqual([]);

    storeSession(mockSession("co-1", "u-1"));
    const first = savePersistedBriefRun({
      briefText: "IN THE HIGH COURT OF DELHI\n Submissions on Section 34",
      matterId: "m-1",
      courtFilter: "Delhi High Court",
      sourceLabel: "opposing-submissions.pdf",
      response: MOCK_RESPONSE,
    });

    expect(getPersistedBriefRun(first.id)?.title).toBe("opposing-submissions.pdf");
    expect(getPersistedBriefRun(first.id)?.matterId).toBe("m-1");
    expect(getPersistedBriefRun("missing")).toBeNull();

    // Another tenant/user sees zero runs from co-1:u-1
    storeSession(mockSession("co-2", "u-9"));
    expect(listPersistedBriefRuns()).toEqual([]);
    savePersistedBriefRun({
      id: "co2-run",
      briefText: "Counter affidavit",
      response: MOCK_RESPONSE,
    });
    expect(listPersistedBriefRuns()).toHaveLength(1);

    // Switch back to co-1:u-1 and test 20-item bound + discard
    storeSession(mockSession("co-1", "u-1"));
    for (let i = 0; i < 24; i += 1) {
      savePersistedBriefRun({
        id: `run-${i}`,
        briefText: `Brief body ${i}`,
        response: MOCK_RESPONSE,
      });
    }
    const capped = listPersistedBriefRuns();
    expect(capped).toHaveLength(20);
    expect(capped[0]?.id).toBe("run-23");

    const afterDiscard = discardPersistedBriefRun("run-23");
    expect(afterDiscard).toHaveLength(19);
    expect(getPersistedBriefRun("run-23")).toBeNull();

    // Sign-out purges all brief_runs keys across localStorage
    clearSession();
    expect(
      Object.keys(window.localStorage).filter((k) =>
        k.startsWith("caseops.brief_runs.v1:"),
      ),
    ).toEqual([]);
  });
});
