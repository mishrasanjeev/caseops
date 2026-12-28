import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ResearchAnswerRecord } from "@/lib/api/research-answers";

const { createMock, fetchMock, listMock, polishMock, saveMock, capabilityMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  fetchMock: vi.fn(),
  listMock: vi.fn(),
  polishMock: vi.fn(),
  saveMock: vi.fn(),
  capabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/research-answers", async (load) => ({
  ...(await load<typeof import("@/lib/api/research-answers")>()),
  createResearchAnswer: createMock,
  fetchResearchAnswer: fetchMock,
  listResearchAnswers: listMock,
  polishResearchText: polishMock,
  saveResearchAnswerToMatter: saveMock,
}));
vi.mock("@/lib/capabilities", () => ({ useCapability: (name: string) => capabilityMock(name) }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "ans-1" }) }));
vi.mock("@/components/app/MatterPicker", () => ({
  OPERATIONAL_MATTER_STATUSES: new Set(["active"]),
  MatterName: ({ matterId }: { matterId: string }) => <span>{matterId}</span>,
  MatterPicker: ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
    <input aria-label="Save to matter" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

import ResearchAnswerPage from "@/app/app/research/answers/[id]/page";

import { ResearchAnswerPanel, ResearchAnswerStatus } from "./ResearchAnswerPanel";
import {
  REPEALED_SOURCE_STATUS,
  ResearchAnswerView,
  researchAnswerToHtml,
  researchAnswerToText,
} from "./ResearchAnswerView";

const action = {
  state: "available" as const, label: "Open source", open_url: "https://official.example.test/138.pdf",
  source_reference: "https://official.example.test/138.pdf", reason: null, opens_new_tab: true,
  target_type: "authority_document" as const, target_id: "doc-1",
};

function answered(overrides: Partial<ResearchAnswerRecord> = {}): ResearchAnswerRecord {
  return {
    id: "ans-1",
    status: "answered",
    query: "Section 138 notice period and procedure?",
    error_code: null,
    message: null,
    analysis_version: "caseops-research-answer-v1-2026-11-24",
    created_at: "2026-11-24T10:00:00Z",
    completed_at: "2026-11-24T10:01:00Z",
    context_matter: null,
    saved_matter: null,
    saved_at: null,
    answer: {
      short_answer: { text: "A complaint lies once notice and payment periods pass [1][2].", citations: [1, 2], unsupported: false },
      key_points: [{ text: "Notice within thirty days of information [2].", citations: [2], unsupported: false }],
      facts_insufficient: true,
      missing_facts: ["Date the payee learnt of the dishonour."],
      assumptions: ["No payment has been made."],
      sections: [
        { key: "applicable_law", title: "Applicable law", paragraphs: [{ text: "Section 138 creates the offence [1].", citations: [1], unsupported: false }], steps: [], timeline: [] },
        { key: "time_limits", title: "Time limits and timeline", paragraphs: [], steps: [], timeline: [
          { period: "30 days", starts: "Information of dishonour", detail: { text: "Demand notice [2].", citations: [2], unsupported: false } },
        ] },
        { key: "ingredients", title: "Essential legal ingredients", paragraphs: [{ text: "A legally enforceable debt.", citations: [], unsupported: true }], steps: [], timeline: [] },
        { key: "procedure", title: "Procedure", paragraphs: [], steps: [{ text: "Send the demand notice [2].", citations: [2], unsupported: false }], timeline: [] },
      ],
      authorities: [
        { source: 1, disposition: "supporting", proposition: "Creates the offence.", relevance: "Governing provision.", passage: null, passage_verified: false, paragraph: null, cited_inline: true },
        { source: 2, disposition: "supporting", proposition: "Notice timing.", relevance: "Same facts.", passage: "held the notice must be issued within thirty days", passage_verified: true, paragraph: "14", cited_inline: true },
      ],
      matter_facts: [],
      question_focus: [],
      coverage_gaps: [],
      verification: { removed_citation_markers: 1, unverified_passages: 0, uncited_paragraphs: 1, removed_unverified_mentions: 1, unlinked_authorities: 0, notes: ["1 passage(s) were withheld because they named a case that is not in the verified source set."] },
      law_checked_as_of: "2026-11-24",
      sources_retrieved_from: "2026-11-01T00:00:00Z",
      sources_retrieved_to: "2026-11-01T00:00:00Z",
      disclaimer: "Source-bounded research support, not legal advice.",
    },
    sources: [
      { number: 1, kind: "statute_section", id: "sec-138", title: "Section 138, Negotiable Instruments Act, 1881", citation: "NI Act, Section 138", court: null, bench: null, decision_date: null, weight: "Statutory provision (verified text)", source_action: { ...action, target_type: "statute_section", target_id: "sec-138" }, in_app_href: "/app/statutes/ni-act-1881/sections/Section%20138", focus_engagement: null, treatment_signal: null, retrieved_at: null, repealed: false },
      { number: 2, kind: "judgment", id: "doc-1", title: "Cheque dishonour <notice> limitation", citation: "2026:DHC:1380", court: "High Court of Delhi", bench: "Justice A. Rao", decision_date: "2026-05-01", weight: "Binding within High Court of Delhi's jurisdiction; persuasive elsewhere", source_action: action, in_app_href: null, focus_engagement: "cites", treatment_signal: { worst_treatment: "distinguished", adverse_count: 2 }, retrieved_at: "2026-11-01T00:00:00Z", repealed: false },
    ],
    suggestions: [],
    ...overrides,
  };
}

function withClient(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ResearchAnswerView", () => {
  it("shows Short answer, then Detailed research, then Authorities, in that order", () => {
    render(<ResearchAnswerView record={answered()} />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    expect(headings).toEqual(["Short answer", "Detailed research", "Relevant judicial authorities & sources"]);
    const sections = within(screen.getByTestId("research-detailed")).getAllByRole("heading", { level: 4 }).map((node) => node.textContent);
    expect(sections).toEqual(["1. Applicable law", "2. Time limits and timeline", "3. Essential legal ingredients", "4. Procedure"]);
    expect(screen.getByTestId("research-law-checked")).toHaveTextContent("Law checked as of");
    expect(screen.getByTestId("research-missing-facts")).toHaveTextContent("Date the payee learnt of the dishonour.");
    expect(screen.getByTestId("research-citation-pending")).toHaveTextContent("Citation pending");
    expect(screen.queryByText("No source attached. Verify before relying.")).not.toBeInTheDocument();
    expect(screen.getByTestId("research-verification-notes")).toHaveTextContent("withheld");
  });

  it("links every inline marker to the authority card and moves keyboard focus there", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<ResearchAnswerView record={answered()} />);
    const markers = screen.getAllByTestId("research-citation-marker");
    const cards = screen.getAllByTestId("research-authority-card");
    const cardIds = new Set(cards.map((card) => `#${card.id}`));
    for (const marker of markers) expect(cardIds.has(marker.getAttribute("href") ?? "")).toBe(true);
    const short = within(screen.getByTestId("research-short-answer")).getAllByTestId("research-citation-marker");
    fireEvent.click(short[1]);
    expect(document.activeElement).toBe(cards[1]);
    fireEvent.click(within(cards[1]).getByRole("button", { name: "Back to the answer" }));
    expect(document.activeElement).toBe(short[1]);
  });

  it("shows record-owned authority identity, verified pinpoints and no inferred treatment", () => {
    render(<ResearchAnswerView record={answered()} />);
    const judgment = screen.getAllByTestId("research-authority-card")[1];
    expect(judgment).toHaveTextContent("2026:DHC:1380 · High Court of Delhi · Justice A. Rao");
    expect(judgment).toHaveTextContent("Para 14 (located in the source text)");
    expect(judgment).toHaveTextContent("Verified passage");
    expect(judgment).toHaveTextContent("Treatment history not verified in full.");
    expect(judgment).toHaveTextContent("2 citing judgment(s) may treat it adversely");
    expect(within(judgment).getByTestId("citation-treatment-badge")).toHaveTextContent("Distinguished");
    const statute = screen.getAllByTestId("research-authority-card")[0];
    expect(within(statute).getByRole("link", { name: /Open section in CaseOps/ })).toHaveAttribute("target", "_blank");
  });

  it("renders a clickable in-app Source button instead of a Blocked badge for readable indexed judgments (BUG-081)", () => {
    const base = answered();
    const record = answered({
      sources: base.sources.map((source) =>
        source.number === 2
          ? {
              ...source,
              in_app_href: "/app/research/authorities/doc-1",
              source_action: {
                state: "blocked",
                label: "Open source",
                open_url: null,
                source_reference: "DLHC010459842019_1_2023-02-14.pdf",
                reason: "This source is recorded as a file name, not a web link.",
                opens_new_tab: true,
                target_type: "authority_document",
                target_id: "doc-1",
              },
            }
          : source,
      ),
    });
    render(<ResearchAnswerView record={record} />);
    const judgment = screen.getAllByTestId("research-authority-card")[1];
    expect(within(judgment).queryByTestId("source-action-blocked")).not.toBeInTheDocument();
    const sourceLink = within(judgment).getByTestId("research-authority-source-link");
    expect(sourceLink).toHaveAttribute("href", "/app/research/authorities/doc-1");
    expect(sourceLink).toHaveTextContent("Source");
  });

  it("exports Copy text and Download HTML in the same section order, escaped", () => {
    const record = answered();
    const text = researchAnswerToText(record);
    const order = ["A. SHORT ANSWER", "B. DETAILED RESEARCH", "C. RELEVANT JUDICIAL AUTHORITIES & SOURCES"].map((label) => text.indexOf(label));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain("Paragraph: para 14");
    expect(text).toContain("[no source attached]");
    const html = researchAnswerToHtml(record);
    expect(html).toContain("&lt;notice&gt;");
    expect(html).not.toContain("<notice>");
    expect(html.indexOf("A. SHORT ANSWER")).toBeLessThan(html.indexOf("C. RELEVANT"));
  });

  it("labels a repealed provision as repealed law on its card and in exports, and only that one", () => {
    const base = answered();
    const record = answered({
      sources: base.sources.map((source) =>
        source.number === 1
          ? { ...source, id: "sec-482", title: "Section 482, Code of Criminal Procedure, 1973", citation: "CrPC, Section 482", repealed: true }
          : source,
      ),
    });
    render(<ResearchAnswerView record={record} />);
    const [statute, judgment] = screen.getAllByTestId("research-authority-card");
    expect(within(statute).getByTestId("research-source-repealed")).toHaveTextContent("Repealed law");
    expect(statute).toHaveTextContent(REPEALED_SOURCE_STATUS);
    expect(within(judgment).queryByTestId("research-source-repealed")).toBeNull();
    expect(judgment).not.toHaveTextContent("Repealed law");
    const text = researchAnswerToText(record);
    expect(text.split(`Status: ${REPEALED_SOURCE_STATUS}`)).toHaveLength(2);
    expect(text.indexOf("[1] Section 482")).toBeLessThan(text.indexOf(`Status: ${REPEALED_SOURCE_STATUS}`));
    expect(text.indexOf(`Status: ${REPEALED_SOURCE_STATUS}`)).toBeLessThan(text.indexOf("[2] "));
    expect(researchAnswerToHtml(record)).toContain("Status: Repealed law.");
  });

  it("does not label a current provision", () => {
    render(<ResearchAnswerView record={answered()} />);
    expect(screen.queryByTestId("research-source-repealed")).toBeNull();
    expect(researchAnswerToText(answered())).not.toContain("Repealed law");
  });
});

describe("ResearchAnswerPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capabilityMock.mockReturnValue(true);
    listMock.mockResolvedValue({ items: [] });
  });

  it("queues a question, polls until answered, then renders actions and the three parts", async () => {
    createMock.mockResolvedValue(answered({ status: "queued", answer: null, sources: [] }));
    fetchMock.mockResolvedValueOnce(answered({ status: "running", answer: null, sources: [] })).mockResolvedValue(answered());
    render(withClient(<ResearchAnswerPanel initialQuestion="" contextMatterId={null} />));
    fireEvent.change(screen.getByLabelText("Legal question"), { target: { value: "Section 138 notice period and procedure?" } });
    fireEvent.submit(screen.getByRole("form", { name: "Ask a research question" }));
    expect(await screen.findByTestId("research-answer-pending")).toBeVisible();
    await waitFor(() => expect(screen.getByTestId("research-answer")).toBeVisible(), { timeout: 6000 });
    expect(createMock).toHaveBeenCalledWith(
      { query: "Section 138 notice period and procedure?", contextMatterId: null },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByTestId("research-answer-actions")).toBeVisible();
    // The Short Answer comes before every action control.
    const short = screen.getByTestId("research-short-answer");
    const actions = screen.getByTestId("research-answer-actions");
    expect(short.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 10_000);

  it("explains an abstained answer instead of showing a model response", async () => {
    createMock.mockResolvedValue(answered({ status: "abstained", error_code: "no_sources", message: "CaseOps found no indexed statute section or judgment for this question.", answer: null, sources: [] }));
    render(withClient(<ResearchAnswerPanel initialQuestion="What is the limitation for an unindexed remedy?" contextMatterId={null} />));
    fireEvent.submit(screen.getByRole("form", { name: "Ask a research question" }));
    expect(await screen.findByTestId("research-answer-unavailable")).toHaveTextContent("found no indexed");
    expect(screen.queryByTestId("research-answer")).not.toBeInTheDocument();
  });

  it("saves an answered research record to the chosen matter", async () => {
    // The server echoes the launch matter as the answer's context matter.
    createMock.mockResolvedValue(answered({ context_matter: { id: "matter-9", title: "Cheque complaint" } }));
    saveMock.mockResolvedValue(answered({ saved_matter: { id: "matter-9", title: "Cheque complaint" }, saved_at: "2026-11-24T10:02:00Z" }));
    render(withClient(<ResearchAnswerPanel initialQuestion="Section 138 notice period and procedure?" contextMatterId="matter-9" backToMatterHref="/app/matters/matter-9" />));
    expect(screen.getByTestId("research-context-matter")).toHaveTextContent("Matter documents are not read.");
    expect(screen.getByTestId("research-banner-back-to-matter")).toHaveAttribute("href", "/app/matters/matter-9");
    fireEvent.submit(screen.getByRole("form", { name: "Ask a research question" }));
    await screen.findByTestId("research-answer-actions");
    expect(screen.getByLabelText("Save to matter")).toHaveValue("matter-9");
    await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Save research to a matter" })); });
    expect(saveMock).toHaveBeenCalledWith("ans-1", "matter-9");
    expect(await screen.findByTestId("research-saved-matter")).toHaveTextContent("Cheque complaint");
  });

  it("does not offer generation to a role without the AI capability", () => {
    capabilityMock.mockImplementation((name: string) => name !== "recommendations:generate");
    render(withClient(<ResearchAnswerPanel initialQuestion="" contextMatterId={null} />));
    expect(screen.queryByRole("form", { name: "Ask a research question" })).not.toBeInTheDocument();
    expect(screen.getByText(/cannot generate AI research answers/)).toBeVisible();
  });
});

// BUG-001 (Ram, 2026-11-26): the answer page put each block under its own
// width cap (65ch of three font sizes, max-w-3xl, none), so the document
// hugged the left of an uncapped <main> with ragged right edges.
describe("research answer layout contract", () => {
  const record = () => {
    const base = answered();
    return answered({
      answer: { ...base.answer!, matter_facts: [{ label: "Cheque amount", value: "Rs 5 lakh" }] },
    });
  };
  const classes = (element: Element) => (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  const cappedIn = (root: Element) => [...root.querySelectorAll("[class]")]
    .filter((element) => classes(element).some((name) => name.startsWith("max-w-")))
    .map((element) => `${element.tagName.toLowerCase()}.${classes(element).join(".")}`);

  it("sets no per-block width cap inside the document, so every block shares the column's edges", () => {
    const { container } = render(<ResearchAnswerView record={record()} />);
    expect(cappedIn(container)).toEqual([]);
  });

  it("spaces parts, blocks and lines with one gap scale and no vertical sibling margins", () => {
    const { container } = render(<ResearchAnswerView record={record()} />);
    const article = screen.getByTestId("research-answer");
    const main = screen.getByTestId("research-answer-main");
    // BUG-002: one gap-8 between the parts whether they stack or sit side by side.
    expect(article).toHaveClass("grid", "grid-cols-1", "gap-8");
    expect(main.parentElement).toBe(article);
    expect(main).toHaveClass("flex", "flex-col", "gap-8");
    for (const id of ["research-short-answer", "research-detailed"]) {
      const part = screen.getByTestId(id);
      expect(part.parentElement).toBe(main);
      expect(part).toHaveClass("flex", "flex-col", "gap-4");
    }
    const authorities = screen.getByTestId("research-authorities");
    expect(authorities.parentElement).toBe(article);
    expect(authorities).toHaveClass("flex", "flex-col", "gap-4");
    for (const section of ["applicable_law", "time_limits", "ingredients", "procedure"]) {
      expect(screen.getByTestId(`research-section-${section}`)).toHaveClass("flex", "flex-col", "gap-2");
    }
    expect(screen.getAllByTestId("research-authority-card")[0].parentElement).toHaveClass("flex", "flex-col", "gap-4");
    const margins = [...container.querySelectorAll("[class]")]
      .flatMap((element) => classes(element).filter((name) => /^-?m[tby]-/.test(name)));
    expect(margins).toEqual([]);
  });

  it("gives part headings, numbered sub-sections and authority titles three distinct sizes", () => {
    render(<ResearchAnswerView record={record()} />);
    const size = (element: Element) => classes(element).filter((name) => /^text-(xs|sm|base|lg|xl|2xl)$/.test(name)).join();
    const parts = screen.getAllByRole("heading", { level: 3 });
    const subSections = within(screen.getByTestId("research-detailed")).getAllByRole("heading", { level: 4 });
    const authorityTitles = within(screen.getByTestId("research-authorities")).getAllByRole("heading", { level: 4 });
    expect(new Set(parts.map(size))).toEqual(new Set(["text-xl"]));
    expect(new Set(subSections.map(size))).toEqual(new Set(["text-base"]));
    expect(new Set(authorityTitles.map(size))).toEqual(new Set(["text-sm"]));
  });

  it("renders the permanent page's header, document and actions inside one reading column", async () => {
    capabilityMock.mockReturnValue(true);
    fetchMock.mockResolvedValue(record());
    render(withClient(<ResearchAnswerPage />));
    const column = await screen.findByTestId("research-answer-column");
    await waitFor(() => expect(within(column).getByTestId("research-answer")).toBeVisible());
    // BUG-002: the column fills the page width (the header's edges), uncapped.
    expect(column).toHaveClass("w-full", "flex", "flex-col", "gap-8");
    expect(classes(column).filter((name) => name.startsWith("max-w-") || name === "mx-auto")).toEqual([]);
    expect(within(column).getByRole("heading", { level: 1, name: "Research answer" })).toBeVisible();
    expect(within(column).getByTestId("research-answer-actions")).toBeVisible();
    expect(cappedIn(within(column).getByTestId("research-answer"))).toEqual([]);
    expect(cappedIn(within(column).getByTestId("research-answer-actions"))).toEqual([]);
  });

  it("renders the answer below the question card on /app/research, never as a card inside the card", async () => {
    capabilityMock.mockReturnValue(true);
    listMock.mockResolvedValue({ items: [] });
    createMock.mockResolvedValue(record());
    render(withClient(<ResearchAnswerPanel initialQuestion="Section 138 notice period and procedure?" contextMatterId={null} />));
    fireEvent.submit(screen.getByRole("form", { name: "Ask a research question" }));
    const document = await screen.findByTestId("research-answer");
    const card = screen.getByTestId("research-answer-panel");
    expect(card).not.toContainElement(document);
    expect(card).not.toContainElement(screen.getByTestId("research-answer-actions"));
    const column = screen.getByTestId("research-answer-column");
    expect(column).toContainElement(document);
    // BUG-002: same edges as the question card above it, no centred cap.
    expect(column).toHaveClass("w-full");
    expect(classes(column).filter((name) => name.startsWith("max-w-") || name === "mx-auto")).toEqual([]);
  });

  it("uses a clean full-width single-column layout stacking authorities directly below detailed research (BUG-079)", () => {
    render(<ResearchAnswerView record={record()} />);
    const article = screen.getByTestId("research-answer");
    expect(classes(article)).toContain("grid-cols-1");
    expect(classes(article)).not.toContain("xl:grid-cols-[minmax(0,1fr)_minmax(20rem,34%)]");
    const order = [...article.children].map((child) => child.getAttribute("data-testid"));
    expect(order).toEqual(["research-answer-main", "research-authorities"]);
    const card = screen.getAllByTestId("research-authority-card")[0];
    expect(card).toHaveClass("@container");
    expect(card.querySelector("dl")).toHaveClass("@md:grid-cols-[10rem_1fr]");
  });
});

// BUG-003 (Ram, 2026-11-26): a pending answer must say what it is doing, for
// how long, and what to expect, and survive leaving the page and coming back.
describe("ResearchAnswerStatus pending state", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts mm:ss from the record's creation time, names the step and sets the expectation", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-24T10:01:05Z"));
    const running = answered({ status: "running", answer: null, sources: [] });
    const first = render(<ResearchAnswerStatus record={running} />);
    expect(screen.getByTestId("research-answer-elapsed")).toHaveTextContent("01:05");
    expect(screen.getByTestId("research-answer-step")).toHaveTextContent("Retrieving statutes and judgments");
    expect(screen.getByTestId("research-answer-expectation")).toHaveTextContent("Research answers usually take one to two minutes.");
    expect(screen.getByRole("link", { name: "its permanent link" })).toHaveAttribute("href", "/app/research/answers/ans-1");
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(screen.getByTestId("research-answer-elapsed")).toHaveTextContent("01:08");
    first.unmount();

    // Navigating away and back mounts a new component: the count still
    // comes from created_at, not from the new mount.
    vi.setSystemTime(new Date("2026-11-24T10:03:30Z"));
    render(<ResearchAnswerStatus record={running} onPermalinkPage />);
    expect(screen.getByTestId("research-answer-elapsed")).toHaveTextContent("03:30");
    expect(screen.getByTestId("research-answer-expectation")).toHaveTextContent("taking longer than usual");
    expect(screen.queryByRole("link", { name: "its permanent link" })).not.toBeInTheDocument();
  });

  it("reads an API timestamp without a zone as UTC and names the queued step", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-24T10:00:42Z"));
    render(<ResearchAnswerStatus record={answered({ status: "queued", answer: null, sources: [], created_at: "2026-11-24T10:00:00.123456" })} />);
    expect(screen.getByTestId("research-answer-elapsed")).toHaveTextContent("00:41");
    expect(screen.getByTestId("research-answer-step")).toHaveTextContent("Queued");
    const stages = screen.getByTestId("research-answer-stages");
    expect(stages).toHaveTextContent("Queued — starting analysis worker");
    expect(stages).toHaveTextContent("Retrieving statutes and judgments");
    expect(stages).toHaveTextContent("Drafting and verifying citations");
  });
});

describe("Nov 26 focus, coverage and abstention guidance", () => {
  it("shows what the question was researched as and what the sources did not cover", () => {
    const record = answered();
    record.answer!.question_focus = ["Section 138, Negotiable Instruments Act, 1881"];
    record.answer!.coverage_gaps = ["Territorial jurisdiction is not addressed by the retrieved sources."];
    render(<ResearchAnswerView record={record} />);
    expect(screen.getByTestId("research-question-focus")).toHaveTextContent(
      "Researched as: Section 138, Negotiable Instruments Act, 1881",
    );
    expect(screen.getByTestId("research-coverage-gaps")).toHaveTextContent("Territorial jurisdiction");
    const text = researchAnswerToText(record);
    expect(text).toContain("Researched as: Section 138, Negotiable Instruments Act, 1881");
    expect(text).toContain("This answer does not cover:");
  });

  it("turns an abstention into usable next questions that fill the question box", () => {
    const onUse = vi.fn();
    const suggestion = "What are the essential ingredients, time limits and procedure under Section 9, Arbitration and Conciliation Act, 1996?";
    const record = answered({
      status: "abstained", error_code: "needs_detail", answer: null, sources: [],
      message: "CaseOps could not tell which law this question is about. Name the Act and section.",
      suggestions: [suggestion],
    });
    render(<ResearchAnswerStatus record={record} onUseSuggestion={onUse} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Name the Act and section");
    fireEvent.click(screen.getByRole("button", { name: /Section 9, Arbitration/ }));
    expect(onUse).toHaveBeenCalledWith(suggestion);
  });

  it("links suggestions back to Research with the matter on the permanent page", () => {
    const record = answered({
      status: "abstained", error_code: "no_sources", answer: null, sources: [],
      context_matter: { id: "m-1", title: "Supplier cheque complaint" },
      message: "No verified source.", suggestions: ["How does Section 9 apply?"],
    });
    render(<ResearchAnswerStatus record={record} onPermalinkPage />);
    expect(screen.getByRole("link", { name: "How does Section 9 apply?" })).toHaveAttribute(
      "href", "/app/research?tab=answer&q=How%20does%20Section%209%20apply%3F&matter=m-1",
    );
  });
});

describe("focus engagement on authority cards", () => {
  it("says whether each judgment cites the provision researched, and flags context-only ones", () => {
    const record = answered();
    record.sources[1] = { ...record.sources[1], focus_engagement: "context_only" };
    render(<ResearchAnswerView record={record} />);
    const badge = screen.getByTestId("research-focus-engagement");
    expect(badge).toHaveAttribute("data-engagement", "context_only");
    expect(badge).toHaveTextContent("Related context only: does not cite the provision researched");
  });

  it("keeps the elapsed counter out of the screen-reader status announcements", () => {
    render(<ResearchAnswerStatus record={answered({ status: "running", answer: null, sources: [] })} />);
    expect(screen.getByTestId("research-answer-elapsed")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("Wave 3 reading typography, inline verification, URL hydration and cancelable generation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capabilityMock.mockReturnValue(true);
    listMock.mockResolvedValue({ items: [] });
  });

  it("sets prose in larger Geist reading type (Option A) and offers Verify inline buttons without breaking the document grid", () => {
    const { container } = render(<ResearchAnswerView record={answered()} />);
    const shortParagraph = screen
      .getByTestId("research-short-answer")
      .querySelector("p");
    expect(shortParagraph).not.toBeNull();
    expect(shortParagraph).toHaveClass("text-base", "leading-[1.7]");
    expect(shortParagraph?.className ?? "").not.toMatch(/font-serif/);

    const verifyStatute = screen.getByTestId("research-verify-inline-1");
    const verifyJudgment = screen.getByTestId("research-verify-inline-2");
    expect(verifyStatute).toHaveTextContent("Verify inline");
    expect(verifyJudgment).toHaveTextContent("Verify inline");

    fireEvent.click(verifyJudgment);
    // Portal renders outside research-answer, preserving zero max-w-* and zero m[tby]-* inside research-answer.
    const article = screen.getByTestId("research-answer");
    const articleClasses = [...article.querySelectorAll("[class]")].flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
    );
    expect(articleClasses.filter((c) => c.startsWith("max-w-"))).toEqual([]);
    expect(articleClasses.filter((c) => /^-?m[tby]-/.test(c))).toEqual([]);
    expect(container.querySelectorAll("[data-testid='research-answer']")).toHaveLength(1);
  });

  it("aborts an in-flight createResearchAnswer request when Stop is clicked while preserving pending testids", async () => {
    let capturedSignal: AbortSignal | undefined;
    createMock.mockImplementation(
      (_input: unknown, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    render(
      withClient(
        <ResearchAnswerPanel
          initialQuestion="Section 138 notice period and procedure?"
          contextMatterId={null}
        />,
      ),
    );

    fireEvent.submit(screen.getByRole("form", { name: "Ask a research question" }));

    expect(await screen.findByTestId("research-answer-pending")).toBeVisible();
    expect(screen.getByTestId("research-answer-elapsed")).toBeInTheDocument();
    expect(screen.getByTestId("research-answer-stages")).toBeInTheDocument();

    const stopButton = screen.getByTestId("research-answer-stop");
    expect(stopButton).toHaveTextContent("Stop");
    expect(capturedSignal?.aborted).toBe(false);

    fireEvent.click(stopButton);

    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() =>
      expect(screen.queryByTestId("research-answer-pending")).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Legal question")).not.toBeDisabled();
    expect(screen.getByLabelText("Legal question")).toHaveValue(
      "Section 138 notice period and procedure?",
    );
  });

  it("hydrates a persisted answer via fetchResearchAnswer when initialAnswerId is supplied", async () => {
    fetchMock.mockResolvedValue(answered({ id: "ans-persisted-7" }));
    render(
      withClient(
        <ResearchAnswerPanel
          initialQuestion=""
          contextMatterId={null}
          initialAnswerId="ans-persisted-7"
        />,
      ),
    );
    expect(await screen.findByTestId("research-answer")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      "ans-persisted-7",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(createMock).not.toHaveBeenCalled();
  });

  it("opens Auto Polish review dialog for question and research note, preserves citations, and applies or discards edits", async () => {
    polishMock
      .mockResolvedValueOnce({
        original_text: "pls chek sec 138 of NI Act 1881",
        polished_text: "Please check Section 138 of the Negotiable Instruments Act, 1881.",
        changes_summary: ["Improved grammar and capitalization"],
        preserved_citations: ["Section 138", "Negotiable Instruments Act, 1881"],
        citations_preserved: true,
        provider: "deterministic",
        model: "caseops-polish-v1",
      })
      .mockResolvedValueOnce({
        original_text: "draft note under sec 11(6) Arbitration Act 1996",
        polished_text: "Draft note under Section 11(6) of the Arbitration Act, 1996.",
        changes_summary: ["Clarified phrasing"],
        preserved_citations: ["Section 11(6)"],
        citations_preserved: true,
        provider: "deterministic",
        model: "caseops-polish-v1",
      })
      .mockRejectedValueOnce(new Error("Polish service temporarily busy"));

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      withClient(
        <ResearchAnswerPanel
          initialQuestion="pls chek sec 138 of NI Act 1881"
          contextMatterId={null}
        />,
      ),
    );

    // 1. Question Auto Polish -> Discard first, then Apply
    fireEvent.click(screen.getByTestId("research-question-auto-polish"));
    expect(await screen.findByTestId("research-polish-review-dialog")).toBeVisible();
    expect(screen.getByTestId("research-polish-original")).toHaveTextContent("pls chek sec 138");
    expect(screen.getByTestId("research-polish-suggested")).toHaveTextContent(
      "Please check Section 138 of the Negotiable Instruments Act, 1881.",
    );
    expect(screen.getByText("Improved grammar and capitalization")).toBeVisible();
    fireEvent.click(screen.getByTestId("research-polish-apply"));
    await waitFor(() =>
      expect(screen.queryByTestId("research-polish-review-dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Legal question")).toHaveValue(
      "Please check Section 138 of the Negotiable Instruments Act, 1881.",
    );

    // 2. Research note editor -> Auto Polish -> Apply + Copy note
    fireEvent.click(screen.getByTestId("research-toggle-note-editor"));
    const noteBox = screen.getByTestId("research-note-editor-input");
    fireEvent.change(noteBox, {
      target: { value: "draft note under sec 11(6) Arbitration Act 1996" },
    });
    fireEvent.click(screen.getByTestId("research-editor-auto-polish"));
    expect(await screen.findByTestId("research-polish-review-dialog")).toBeVisible();
    fireEvent.click(screen.getByTestId("research-polish-apply"));
    await waitFor(() =>
      expect(noteBox).toHaveValue("Draft note under Section 11(6) of the Arbitration Act, 1996."),
    );
    fireEvent.click(screen.getByRole("button", { name: /Copy note/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    // 3. Polish error displays alert message
    fireEvent.click(screen.getByTestId("research-question-auto-polish"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Polish service temporarily busy|Could not polish/i,
    );
  });
});
