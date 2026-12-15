import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock } = vi.hoisted(() => ({ apiRequestMock: vi.fn() }));

vi.mock("./client", async (load) => ({
  ...(await load<typeof import("./client")>()),
  apiRequest: apiRequestMock,
}));

import { searchAuthorities } from "./endpoints";

// Owner decision D3 (8 December 2026): judgments and orders under 3,000
// characters are left out of a search unless the lawyer asks for them. The
// server's default is "left out", so an ordinary search sends nothing new.
describe("searchAuthorities request", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ results: [] });
  });

  function sentBody(call: number): Record<string, unknown> {
    const [path, init] = apiRequestMock.mock.calls[call] as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/api/authorities/search");
    return init.body;
  }

  it("sends an ordinary search with the body it has always had", async () => {
    await searchAuthorities({ query: "section 138" });
    await searchAuthorities({ query: "section 138", includeShort: false });

    const ordinary = {
      query: "section 138",
      mode: "keyword",
      limit: 10,
      offset: 0,
      language: "en",
      forum_level: null,
      court_name: null,
      document_type: null,
    };
    expect(sentBody(0)).toEqual(ordinary);
    expect(sentBody(1)).toEqual(ordinary);
  });

  it("asks for short orders only when told to", async () => {
    await searchAuthorities({ query: "section 138", includeShort: true, language: "any" });

    expect(sentBody(0)).toEqual({
      query: "section 138",
      mode: "keyword",
      limit: 10,
      offset: 0,
      language: "any",
      forum_level: null,
      court_name: null,
      document_type: null,
      include_short: true,
    });
  });

  it("BUG-05: forwards act_section only when non-empty", async () => {
    await searchAuthorities({
      query: "A customer purchased a defective phone",
      mode: "contextual",
      actSection: "Section 138 NI Act",
    });

    expect(sentBody(0)).toEqual({
      query: "A customer purchased a defective phone",
      mode: "contextual",
      limit: 10,
      offset: 0,
      language: "en",
      forum_level: null,
      court_name: null,
      document_type: null,
      act_section: "Section 138 NI Act",
    });
  });
});
