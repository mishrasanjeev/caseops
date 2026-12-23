import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createDraftMock,
  fetchTemplateRecommendationsMock,
  listDraftingTemplatesMock,
  pushMock,
  searchParamsState,
  useMatterWorkspaceMock,
} = vi.hoisted(() => ({
  createDraftMock: vi.fn(),
  fetchTemplateRecommendationsMock: vi.fn(),
  listDraftingTemplatesMock: vi.fn(),
  pushMock: vi.fn(),
  searchParamsState: { value: new URLSearchParams() },
  useMatterWorkspaceMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "matter-7" }),
  useRouter: () => ({ push: pushMock }),
  useSearchParams: () => searchParamsState.value,
}));

vi.mock("@/lib/api/endpoints", () => ({
  createDraft: createDraftMock,
  fetchTemplateRecommendations: fetchTemplateRecommendationsMock,
  listDraftingTemplates: listDraftingTemplatesMock,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: (id: string) => useMatterWorkspaceMock(id),
}));

vi.mock("@/components/drafting/DraftingStepper", () => ({
  DraftingStepper: ({
    matterId,
    templateType,
    solo,
  }: {
    matterId: string;
    templateType: string;
    solo?: boolean;
  }) => (
    <div
      data-testid="mock-drafting-stepper"
      data-matter-id={matterId}
      data-template-type={templateType}
      data-solo={String(Boolean(solo))}
    />
  ),
}));

import NewDraftPage from "@/app/app/matters/[id]/drafts/new/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const TEMPLATES = [
  {
    template_type: "writ_petition",
    display_name: "Writ Petition",
    summary: "Art. 226 writ petition",
    statutory_basis: ["Art. 226"],
  },
  {
    template_type: "vakalatnama",
    display_name: "Vakalatnama",
    summary: "Advocate authority memo",
    statutory_basis: [],
  },
];

describe("NewDraftPage", () => {
  beforeEach(() => {
    searchParamsState.value = new URLSearchParams();
    createDraftMock.mockReset();
    listDraftingTemplatesMock.mockReset();
    fetchTemplateRecommendationsMock.mockReset();
    pushMock.mockReset();
    useMatterWorkspaceMock.mockReset();
    useMatterWorkspaceMock.mockReturnValue({
      data: { matter: { forum_level: "high_court", practice_area: "Constitutional" } },
    });
  });

  it("renders DraftingStepper with solo flag when URL carries a valid snake_case type", () => {
    searchParamsState.value = new URLSearchParams("type=writ_petition&solo=1");
    render(withClient(<NewDraftPage />));

    const stepper = screen.getByTestId("mock-drafting-stepper");
    expect(stepper).toHaveAttribute("data-matter-id", "matter-7");
    expect(stepper).toHaveAttribute("data-template-type", "writ_petition");
    expect(stepper).toHaveAttribute("data-solo", "true");
    expect(screen.getByRole("link", { name: /All templates/i })).toHaveAttribute(
      "href",
      "/app/matters/matter-7/drafts/new",
    );
  });

  it("renders template grid with forum/practice recommendations and ignores invalid type param", async () => {
    searchParamsState.value = new URLSearchParams("type=NOT-VALID!!");
    listDraftingTemplatesMock.mockResolvedValue(TEMPLATES);
    fetchTemplateRecommendationsMock.mockResolvedValue({
      forum_level: "high_court",
      practice_area: "Constitutional",
      recommendations: [
        { template_type: "writ_petition", relevance: "primary", reason: "High Court constitutional relief" },
        { template_type: "unknown_future_type", relevance: "secondary", reason: "Ignored" },
      ],
    });

    render(withClient(<NewDraftPage />));

    expect(await screen.findByTestId("suggested-templates")).toBeInTheDocument();
    expect(screen.getByText(/Suggested for high court · Constitutional/i)).toBeInTheDocument();
    expect(screen.getByTestId("suggested-template-writ_petition")).toHaveTextContent(
      "High Court constitutional relief",
    );
    expect(screen.getAllByText("Writ Petition").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Vakalatnama")).toBeInTheDocument();
  });

  it("renders error state cleanly when template fetch fails and hides suggestions when none match", async () => {
    useMatterWorkspaceMock.mockReturnValue({ data: { matter: { forum_level: "", practice_area: null } } });
    listDraftingTemplatesMock.mockRejectedValue(new Error("Drafting API offline"));

    render(withClient(<NewDraftPage />));
    expect(await screen.findByText("Could not load drafting templates")).toBeInTheDocument();
    expect(screen.queryByTestId("suggested-templates")).not.toBeInTheDocument();
  });

  it("BUG-08: ScratchDraftEditor rejects numeric-only and symbol-only title/body inline without calling createDraft", () => {
    searchParamsState.value = new URLSearchParams("mode=scratch");
    render(withClient(<NewDraftPage />));

    fireEvent.change(screen.getByTestId("scratch-draft-title"), {
      target: { value: "1234567890" },
    });
    fireEvent.change(screen.getByTestId("scratch-draft-body"), {
      target: { value: "@@@@@@@@@@" },
    });
    fireEvent.click(screen.getByTestId("scratch-draft-save"));

    expect(screen.getByTestId("scratch-draft-title-error")).toBeInTheDocument();
    expect(screen.getByTestId("scratch-draft-body-error")).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();
  });
});
