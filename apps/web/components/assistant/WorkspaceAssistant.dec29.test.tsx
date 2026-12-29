/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  urlState,
  setUrlParamsMock,
  askProductGuideMock,
  listSessionsMock,
} = vi.hoisted(() => ({
  urlState: { current: { session: "", q: "", mode: "guide/" } },
  setUrlParamsMock: vi.fn(),
  askProductGuideMock: vi.fn(),
  listSessionsMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/use-url-query-state", () => ({
  useUrlQueryParams: () => [urlState.current, setUrlParamsMock],
}));

vi.mock("@/lib/api/product-guide", () => ({
  askProductGuide: askProductGuideMock,
}));

vi.mock("@/lib/api/workspace-assistant", async (load) => {
  const actual = await load<typeof import("@/lib/api/workspace-assistant")>();
  return {
    ...actual,
    listAssistantSessions: listSessionsMock,
  };
});

import { WorkspaceAssistant } from "@/components/assistant/WorkspaceAssistant";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("WorkspaceAssistant WEB-001 guide mode URL sync & step rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    urlState.current = { session: "", q: "", mode: "guide/" };
    listSessionsMock.mockResolvedValue({ items: [], total: 0, has_more: false });
    askProductGuideMock.mockResolvedValue({
      status: "answered",
      version_status: "current",
      content_version: "2026.12.25.1",
      catalog_fingerprint: "a".repeat(64),
      question: "How do I upload a document to a matter?",
      answer: "Upload PDFs or DOCX files directly from a matter's Documents tab.\n\nStep-by-step:\n1. Open Matters",
      steps: [
        "Open Matters from the left navigation.",
        "Select the required matter.",
        "Open Documents.",
        "Click Upload.",
        "Select the file and upload it.",
      ],
      sources: [
        {
          id: "documents",
          title: "Upload a document to a matter",
          summary: "Document upload workflow",
          href: "/app/guide#documents",
        },
      ],
      quick_actions: [
        {
          kind: "command",
          id: "matters",
          title: "Matters",
          summary: "Open Matters",
          href: "/app/matters",
          required_capabilities: [],
        },
      ],
      permission: null,
      suggested_questions: [],
    });
  });

  it("activates User Guide mode when URL mode has a trailing slash (?mode=guide/) and renders non-duplicated numbered steps", async () => {
    const user = userEvent.setup();
    wrap(<WorkspaceAssistant />);

    expect(await screen.findByTestId("assistant-guide-panel")).toBeVisible();

    await user.type(
      screen.getByTestId("product-guide-ask-input"),
      "How do I upload a document to a matter?",
    );
    await user.click(screen.getByTestId("product-guide-ask-submit"));

    const card = await screen.findByTestId("product-guide-answer-card");
    expect(card).toHaveTextContent(
      "Upload PDFs or DOCX files directly from a matter's Documents tab.",
    );
    expect(card).not.toHaveTextContent("Step-by-step:");
    const stepsList = screen.getByTestId("product-guide-answer-steps");
    const items = stepsList.querySelectorAll("li");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Open Matters from the left navigation.");
    expect(items[4]).toHaveTextContent("Select the file and upload it.");
  });

  it("syncs assistantMode when URL mode changes dynamically after mount", async () => {
    urlState.current = { session: "", q: "", mode: "" };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <WorkspaceAssistant />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("assistant-guide-panel")).not.toBeInTheDocument();

    urlState.current = { session: "", q: "", mode: "guide" };
    rerender(
      <QueryClientProvider client={client}>
        <WorkspaceAssistant />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("assistant-guide-panel")).toBeVisible());
  });
});
