import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createMock,
  fetchCoreMock,
  fetchIpNiceClassesMock,
  fetchWorkspaceMock,
  pleadingWorkspaceMock,
  saveMock,
  transitionMock,
} = vi.hoisted(() => ({
  createMock: vi.fn(),
  fetchCoreMock: vi.fn(),
  fetchIpNiceClassesMock: vi.fn(),
  fetchWorkspaceMock: vi.fn(),
  pleadingWorkspaceMock: vi.fn(),
  saveMock: vi.fn(),
  transitionMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createIpOppositionProceeding: createMock,
  fetchIpCoreRecords: fetchCoreMock,
  fetchIpNiceClasses: fetchIpNiceClassesMock,
  fetchIpOppositionWorkspace: fetchWorkspaceMock,
  saveIpOppositionWorkspace: saveMock,
  transitionIpOppositionStage: transitionMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/ip/IpOppositionApplicantWorkflow", () => ({
  IpOppositionApplicantWorkflow: () => <div data-testid="applicant-workflow-stub" />,
}));

vi.mock("@/components/ip/IpOppositionOpponentWorkflow", () => ({
  IpOppositionOpponentWorkflow: () => <div data-testid="opponent-workflow-stub" />,
}));

vi.mock("@/components/ip/IpOppositionSharedWorkflow", () => ({
  IpOppositionSharedWorkflow: () => <div data-testid="shared-workflow-stub" />,
}));
vi.mock("@/components/ip/IpOppositionSpecializedPaths", () => ({
  IpOppositionSpecializedPaths: () => <div data-testid="specialized-paths-stub" />,
}));

vi.mock("@/components/ip/IpPleadingWorkspace", () => ({
  IpPleadingWorkspace: (props: unknown) => {
    pleadingWorkspaceMock(props);
    return <div data-testid="pleading-workspace-stub" />;
  },
}));

import { IpOppositionWorkspace } from "@/components/ip/IpOppositionWorkspace";

function niceCatalogue() {
  return {
    edition: "NCL 13-2026",
    in_force_from: "2026-01-01",
    source_url: "https://nclpub.wipo.int/enfr/?version=20260101",
    source_data_url: "https://www.wipo.int/classifications/data/nice/20260101.zip",
    retrieved_on: "2026-10-31",
    headings_sha256: "a".repeat(64),
    attribution: "Nice Classification, 13th edition, version 2026 (NCL 13-2026). Copyright World Intellectual Property Organization (WIPO).",
    classes: Array.from({ length: 45 }, (_, index) => ({
      number: index + 1,
      kind: index + 1 <= 34 ? "goods" : "services",
      heading: `Class ${index + 1} heading.`,
      note: null,
    })),
  };
}

async function chooseNiceClass(user: ReturnType<typeof userEvent.setup>, name: string, number: number) {
  const input = screen.getByRole("combobox", { name });
  await waitFor(() => expect(input).toBeEnabled());
  await user.click(input);
  await user.type(input, String(number));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: new RegExp(`^Class ${number}, `) }));
}

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const docket = {
  id: "docket-1",
  company_id: "company-1",
  matter_id: "matter-1",
  record_type: "trademark",
  title: "ASTER",
  primary_identifier: "TM-APP-100",
  status: "active",
  is_active: true,
  lifecycle_version: 3,
  lifecycle_effective_at: null,
  lifecycle_reason: null,
  lifecycle_outcome: null,
  lifecycle_source: null,
  lifecycle_evidence_ref: null,
  successor_docket_id: null,
  restricted: false,
  access_policy_version: 0,
  current_version: 1,
  current_particulars: {
    id: "particulars-1",
    docket_id: "docket-1",
    version: 1,
    form_key: "TM-A",
    form_version: "2026.1",
    mark_kind: "word",
    representation_json: { text: "ASTER" },
    classes_json: [{ class_number: 9, specification: "Software" }],
    use_priority_json: null,
    parties_json: [],
    agent_json: null,
    filing_manifest_json: [],
    readiness_status: "ready",
    readiness_errors_json: [],
    finalized_at: null,
    created_at: "2026-08-23T00:00:00Z",
  },
  notice_links: [],
  evidence_candidates: [],
  deadline_coverages: [],
  deadline_incidents: [],
  title_interests: [],
  related_right_obligations: [],
  cost_items: [],
  created_at: "2026-08-23T00:00:00Z",
  updated_at: "2026-08-23T00:00:00Z",
};

const proceeding = {
  id: "opposition-1",
  docket_id: "docket-1",
  application_id: "application-1",
  proceeding_kind: "opposition",
  side: "applicant",
  office: "Trade Marks Registry Delhi",
  jurisdiction: "IN",
  stage: "draft",
  origin_kind: "registry_event",
  stage_template_version: "opposition-applicant-v1",
  source_pending_identifier_allocation: false,
  version: 2,
  created_at: "2026-08-23T00:00:00Z",
  updated_at: "2026-08-23T00:00:00Z",
};

const identifierBase = {
  id: "identifier-1",
  docket_id: "docket-1",
  normalized_value: "TMAPP100",
  office: "Trade Marks Registry Delhi",
  jurisdiction: "IN",
  source: "registry",
  effective_from: "2026-08-20",
  effective_until: null,
  is_primary: true,
  reconciliation_status: "confirmed",
  supersedes_identifier_id: null,
  superseded_by_identifier_id: null,
  correction_reason: null,
  created_at: "2026-08-20T00:00:00Z",
};

const event = {
  id: "profile-event-2",
  company_id: "company-1",
  docket_id: "docket-1",
  sequence: 2,
  application_id: null,
  proceeding_id: "opposition-1",
  event_kind: "opposition_profile",
  source: "manual",
  source_reference: "https://registry.example/opposition/200",
  effective_at: "2026-08-23T08:00:00Z",
  entered_at: "2026-08-23T08:00:00Z",
  responsible_membership_id: "membership-1",
  entered_by_membership_id: "membership-1",
  reason: "Lawyer confirmed the profile.",
  evidence_refs_json: ["evidence:notice"],
  document_refs_json: ["document:notice"],
  resulting_stage: null,
  resulting_deadline_refs_json: [],
  before_phase: "draft",
  after_phase: null,
  candidate_status: "confirmed",
  supersedes_event_id: "profile-event-1",
  correction_reason: "Corrected source facts.",
  reconciles_event_id: null,
  reconciliation_decision: null,
  payload_json: { opposition_profile_revision: true },
  created_at: "2026-08-23T08:00:00Z",
};

const workspace = {
  proceeding,
  profile: {
    applicable_rule_version: "trade-marks-rules-2017@2026-08-23",
    forum: "Trade Marks Registry Delhi",
    client_instruction_state: "not_required",
    client_instruction_reference: null,
    limitation_date: null,
    source_notice_reference: "notice:200",
    source_notice_document_ref: "document:notice",
    grounds: [{
      category: "bad_faith",
      lawyer_detail: "Counsel confirmed the pleaded bad-faith ground.",
      classification_source: "ai_assisted",
    }],
    challenged_scope: [{ class_number: 9, goods_services_segment: "Computer software" }],
    relied_on_rights: [],
    service: {
      method: "registry email",
      destination: "applicant@example.com",
      served_on: "2026-08-20",
      acknowledgement: null,
      defect: null,
      reservice_on: null,
      starts_response_period: true,
      evidence_refs: ["evidence:service"],
    },
    lawyer_confirmed_by_membership_id: "membership-1",
  },
  profile_event: event,
  profile_revision_count: 2,
  parties: [
    { id: "party-1", role: "applicant", party_name: "Applicant Ltd", source: "notice", effective_from: "2026-08-20", effective_until: null },
    { id: "party-2", role: "opponent", party_name: "Opponent LLP", source: "notice", effective_from: "2026-08-20", effective_until: null },
  ],
  application_identifiers: [{ ...identifierBase, application_id: "application-1", proceeding_id: null, identifier_kind: "application", raw_value: "TM-APP-100" }],
  opposition_identifiers: [{ ...identifierBase, id: "identifier-2", application_id: null, proceeding_id: "opposition-1", identifier_kind: "opposition", raw_value: "OPP-200" }],
  linked_matter_id: "matter-1",
  stage_events: [],
  ready_for_stage_progression: true,
  readiness_gaps: [],
};

describe("IpOppositionWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchCoreMock.mockResolvedValue({
      assets: [],
      applications: [{
        id: "application-1",
        docket_id: "docket-1",
        asset_id: "asset-1",
        office: "Trade Marks Registry Delhi",
        jurisdiction: "IN",
        filing_phase: "filed",
        is_active: true,
        lifecycle_version: 1,
        source_pending_identifier_allocation: false,
        version: 1,
        created_at: "2026-08-20T00:00:00Z",
        updated_at: "2026-08-20T00:00:00Z",
      }],
      proceedings: [proceeding],
      identifiers: workspace.application_identifiers,
    });
    fetchWorkspaceMock.mockResolvedValue(workspace);
    fetchIpNiceClassesMock.mockResolvedValue(niceCatalogue());
    saveMock.mockResolvedValue(workspace);
    transitionMock.mockResolvedValue({ proceeding, event });
  });

  it("B2-BUG-007 uses available-width fields and a full-row readable creation action", async () => {
    render(withClient(
      <IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />,
    ));
    const application = await screen.findByLabelText("Trademark application");
    expect(application.closest("form")).toHaveClass("grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]");
    const create = screen.getByRole("button", { name: "Create opposition" });
    expect(create).toHaveClass("h-auto", "min-h-10", "whitespace-normal");
    expect(create.parentElement).toHaveClass("col-span-full");
    expect(await screen.findByLabelText("Applicable rule version")).toBeVisible();
    expect((await screen.findByLabelText("Ground 1 lawyer detail")).parentElement).toHaveClass(
      "grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]",
    );
    expect(createMock).not.toHaveBeenCalled();
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it.each([null, `TM-${"long-source-".repeat(15)}`])(
    "shows the complete current application caption outside its field label (%s)", async (number) => {
      fetchCoreMock.mockResolvedValue({
        assets: [], applications: [{ id: "application-1", docket_id: docket.id, asset_id: "asset-1",
          office: "IP India", jurisdiction: "IN", filing_phase: "pre_filing", is_active: true,
          lifecycle_version: 1, source_pending_identifier_allocation: number === null, version: 1,
          created_at: "2026-08-20T00:00:00Z", updated_at: "2026-08-20T00:00:00Z" }],
        proceedings: [proceeding],
        identifiers: number ? [{ ...workspace.application_identifiers[0], raw_value: number }] : [],
      });
      render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));
      const select = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Trademark application" });
      await waitFor(() => expect(select).toHaveValue("application-1"));
      const caption = `${number ?? "Application number pending"} · IP India`;
      expect(select.selectedOptions[0].textContent).toBe(caption);
      expect(select).toHaveAccessibleName("Trademark application");
      expect(select).toHaveAccessibleDescription(caption);
      const detail = document.getElementById(select.getAttribute("aria-describedby")!);
      expect(detail).toBeVisible();
      expect(detail).toHaveAttribute("data-selected-option-value", "application-1");
      expect(detail).toHaveTextContent(caption);
      expect(detail?.closest("label")).toBeNull();
      expect(createMock).not.toHaveBeenCalled();
    },
  );

  it("binds the selected proceeding's complete caption to its current record ID", async () => {
    render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));
    const select = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Opposition proceeding" });
    await waitFor(() => expect(select).toHaveValue(proceeding.id));
    expect(select).toHaveAccessibleDescription(`applicant · draft · ${proceeding.office}`);
    expect(document.getElementById(select.getAttribute("aria-describedby")!))
      .toHaveAttribute("data-selected-option-value", proceeding.id);
  });

  it("shows distinct registry identifiers and saves every optimistic fence", async () => {
    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
      />,
    ));

    expect(await screen.findByText("TM-APP-100")).toBeVisible();
    expect(screen.getByText("OPP-200")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open profile source" })).toHaveAttribute(
      "href",
      "https://registry.example/opposition/200",
    );
    expect(screen.getByDisplayValue("Counsel confirmed the pleaded bad-faith ground.")).toBeVisible();
    expect(screen.getByLabelText("Ground 1 classification source")).toHaveValue("ai_assisted");
    expect(screen.getByRole("button", { name: "Applicant" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Opponent" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "Save profile revision" }));
    await waitFor(() => expect(saveMock).toHaveBeenCalledOnce());
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        docketId: "docket-1",
        proceedingId: "opposition-1",
        lifecycleVersion: 3,
        proceedingVersion: 2,
        expectedProfileEventId: "profile-event-2",
        responsibleMembershipId: "membership-1",
        grounds: [expect.objectContaining({ classification_source: "ai_assisted" })],
        challengedScope: [{ class_number: 9, goods_services_segment: "Computer software" }],
      }),
      expect.any(Object),
    );
  });

  it("keeps stage progression disabled when readiness is incomplete", async () => {
    fetchWorkspaceMock.mockResolvedValue({
      ...workspace,
      ready_for_stage_progression: false,
      readiness_gaps: ["confirmed_opposition_identifier_required", "service_fact_required"],
      opposition_identifiers: [],
    });
    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
      />,
    ));

    expect(await screen.findByText("confirmed opposition identifier required")).toBeVisible();
    expect(screen.getByText("service fact required")).toBeVisible();
    expect(screen.getByRole("button", { name: "Apply stage" })).toBeDisabled();
  });

  it("opens the exact deep-linked proceeding and Draft", async () => {
    const requestedProceeding = {
      ...proceeding,
      id: "opposition-2",
      side: "opponent",
      stage: "notice_filed",
    };
    fetchCoreMock.mockResolvedValue({
      assets: [],
      applications: [],
      proceedings: [proceeding, requestedProceeding],
      identifiers: [],
    });
    fetchWorkspaceMock.mockImplementation(({ proceedingId }: { proceedingId: string }) =>
      Promise.resolve({
        ...workspace,
        proceeding: proceedingId === requestedProceeding.id ? requestedProceeding : proceeding,
      }),
    );

    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
        initialProceedingId="opposition-2"
        initialDraftId="draft-from-review"
      />,
    ));

    await waitFor(() => expect(fetchWorkspaceMock).toHaveBeenCalledWith({
      docketId: "docket-1",
      proceedingId: "opposition-2",
    }));
    const proceedingSelect = await screen.findByRole("combobox", {
      name: /^Opposition proceeding$/,
    });
    expect(proceedingSelect).toHaveValue("opposition-2");
    expect(screen.getAllByLabelText("Opposition proceeding", { exact: true })).toEqual([
      proceedingSelect,
    ]);
    await waitFor(() => expect(pleadingWorkspaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proceedingId: "opposition-2",
        initialDraftId: "draft-from-review",
      }),
    ));
  });

  it("opens the deep-linked pleading while opposition profile data is still loading", async () => {
    let resolveWorkspace: ((value: typeof workspace) => void) | undefined;
    fetchWorkspaceMock.mockReturnValue(new Promise((resolve) => {
      resolveWorkspace = resolve;
    }));

    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
        initialProceedingId="opposition-1"
        initialDraftId="draft-from-review"
      />,
    ));

    expect(
      await screen.findByRole("combobox", { name: /^Opposition proceeding$/ }),
    ).toHaveValue("opposition-1");
    await waitFor(() => expect(pleadingWorkspaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proceedingId: "opposition-1",
        initialDraftId: "draft-from-review",
      }),
    ));
    expect(screen.getByTestId("pleading-workspace-stub")).toBeVisible();
    expect(screen.queryByText("TM-APP-100")).not.toBeInTheDocument();

    resolveWorkspace?.(workspace);
    expect(await screen.findByText("TM-APP-100")).toBeVisible();
  });

  it("starts the exact deep-linked pleading before the proceeding catalog finishes", async () => {
    fetchCoreMock.mockReturnValue(new Promise(() => {}));

    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
        initialProceedingId="opposition-from-link"
        initialDraftId="draft-from-review"
        focusDraftOnly
      />,
    ));

    await waitFor(() => expect(pleadingWorkspaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proceedingId: "opposition-from-link",
        initialDraftId: "draft-from-review",
      }),
    ));
    expect(screen.getByTestId("pleading-workspace-stub")).toBeVisible();
    expect(fetchWorkspaceMock).not.toHaveBeenCalled();
  });

  it("keeps a focused Draft link isolated after the proceeding catalog resolves", async () => {
    render(withClient(
      <IpOppositionWorkspace
        docket={docket}
        canWrite
        canReview
        currentMembershipId="membership-1"
        initialProceedingId="opposition-1"
        initialDraftId="draft-from-review"
        focusDraftOnly
      />,
    ));

    expect(
      await screen.findByRole("combobox", { name: /^Opposition proceeding$/ }),
    ).toHaveValue("opposition-1");
    await waitFor(() => expect(pleadingWorkspaceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        proceedingId: "opposition-1",
        initialDraftId: "draft-from-review",
      }),
    ));
    expect(screen.getByText("Focused draft")).toBeVisible();
    expect(fetchWorkspaceMock).not.toHaveBeenCalled();
  });

  it("refreshes both represented-side workflows after a stage transition", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(
      <QueryClientProvider client={client}>
        <IpOppositionWorkspace
          docket={docket}
          canWrite
          canReview
          currentMembershipId="membership-1"
        />
      </QueryClientProvider>,
    );

    fireEvent.change(await screen.findByLabelText("Reason"), {
      target: { value: "Counsel approved the next opposition stage." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply stage" }));
    await waitFor(() => expect(transitionMock).toHaveBeenCalledOnce());
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["ip", "opposition-opponent-workflow", "docket-1", "opposition-1"],
    }));
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["ip", "opposition-applicant-workflow", "docket-1", "opposition-1"],
    });
  });

  it("BUG-002 asks for a Nice class for each challenged segment before saving", async () => {
    const user = userEvent.setup();
    fetchWorkspaceMock.mockResolvedValue({ ...workspace, profile: { ...workspace.profile, challenged_scope: [] } });
    render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));

    const segment = await screen.findByLabelText("Scope 1 goods and services");
    await user.type(segment, "Downloadable legal software");
    const save = screen.getByRole("button", { name: "Save profile revision" });
    expect(save).toBeDisabled();
    expect(screen.getByText("Choose the Nice class of this segment.")).toBeVisible();
    expect(screen.queryByRole("spinbutton", { name: "Scope 1 class" })).not.toBeInTheDocument();

    await chooseNiceClass(user, "Scope 1 class", 9);
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(saveMock).toHaveBeenCalledOnce());
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({ challengedScope: [{ class_number: 9, goods_services_segment: "Downloadable legal software" }] }),
      expect.any(Object),
    );
  });

  it("BUG-002 shows a refused challenged class under that segment's class field", async () => {
    const { ApiError } = await import("@/lib/api/config");
    saveMock.mockRejectedValue(new ApiError(422, "Challenged scope › Class number: Class 9 is outside the opposed application.", {
      errors: [{ loc: ["body", "challenged_scope", 0, "class_number"], type: "value_error",
        msg: "Class 9 is outside the opposed application." }],
    }));
    render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));

    fireEvent.click(await screen.findByRole("button", { name: "Save profile revision" }));
    const field = screen.getByRole("combobox", { name: "Scope 1 class" });
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    const described = (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain("Class 9 is outside the opposed application.");
  });

  it("BUG-14 validates opposition creation, parties/roles, grounds, scope, and stage transition inline and clears on valid input", async () => {
    render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));

    // Create opposition validation
    const oppNumber = await screen.findByLabelText("Opposition number");
    const jurisdiction = screen.getByLabelText("Jurisdiction");
    const createBtn = screen.getByRole("button", { name: "Create opposition" });
    fireEvent.change(oppNumber, { target: { value: "$%%$$#$$@!#$%5" } });
    fireEvent.change(jurisdiction, { target: { value: "XX" } });
    expect(createBtn).toBeDisabled();
    expect(oppNumber).toHaveAttribute("aria-invalid", "true");
    expect(jurisdiction).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/valid 2-letter ISO country/i)).toBeVisible();

    fireEvent.change(oppNumber, { target: { value: "OPP-2026-42" } });
    fireEvent.change(jurisdiction, { target: { value: "IN" } });
    expect(createBtn).toBeEnabled();
    expect(oppNumber).not.toHaveAttribute("aria-invalid");
    expect(jurisdiction).not.toHaveAttribute("aria-invalid");

    // Parties and roles validation: rejects gibberish symbols and duplicates
    const party1Name = await screen.findByLabelText("Party 1 name");
    const saveBtn = screen.getByRole("button", { name: "Save profile revision" });
    fireEvent.change(party1Name, { target: { value: "$%%$$#$$@!#$%5" } });
    expect(party1Name).toHaveAttribute("aria-invalid", "true");
    expect(saveBtn).toBeDisabled();
    expect(screen.getByText(/unsupported repeated special characters|must contain letters/i)).toBeVisible();

    // Fix party 1, then add duplicate applicant
    fireEvent.change(party1Name, { target: { value: "Applicant Ltd" } });
    expect(party1Name).not.toHaveAttribute("aria-invalid");
    expect(saveBtn).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Add party" }));
    fireEvent.change(screen.getByLabelText("Party 3 role"), { target: { value: "applicant" } });
    fireEvent.change(screen.getByLabelText("Party 3 name"), { target: { value: "applicant ltd" } });
    expect(screen.getByText("Duplicate party name for this role.")).toBeVisible();
    expect(saveBtn).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove party" })[2]);
    expect(saveBtn).toBeEnabled();

    // Grounds & Scope gibberish rejection
    const groundDetail = screen.getByLabelText("Ground 1 lawyer detail");
    fireEvent.change(groundDetail, { target: { value: "123456" } });
    expect(groundDetail).toHaveAttribute("aria-invalid", "true");
    expect(saveBtn).toBeDisabled();
    fireEvent.change(groundDetail, { target: { value: "Counsel confirmed pleaded ground under section 11." } });
    expect(groundDetail).not.toHaveAttribute("aria-invalid");
    expect(saveBtn).toBeEnabled();

    // Stage transition inline validation
    const stageForm = screen.getByTestId("ip-opposition-stage-form");
    const stageReason = within(stageForm).getByLabelText("Reason");
    const applyStage = within(stageForm).getByRole("button", { name: "Apply stage" });
    fireEvent.change(stageReason, { target: { value: "@@@###" } });
    expect(stageReason).toHaveAttribute("aria-invalid", "true");
    expect(applyStage).toBeDisabled();
    fireEvent.change(stageReason, { target: { value: "Counsel approved progression to notice filed." } });
    expect(stageReason).not.toHaveAttribute("aria-invalid");
    expect(applyStage).toBeEnabled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(transitionMock).not.toHaveBeenCalled();
  });

  it("handles core/workspace retries, opposition creation, opponent relied-on rights, full profile/service fields, and stage transitions", async () => {
    const { toast } = await import("sonner");
    fetchCoreMock.mockRejectedValueOnce(new Error("Core failed"));
    const retryView = render(
      withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />),
    );
    expect(await screen.findByText("Could not load opposition records")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByLabelText("Trademark application");
    retryView.unmount();

    // Workspace error retry + full applicant flow: create opposition + service + stage transition
    fetchWorkspaceMock.mockRejectedValueOnce(new Error("Workspace load error"));
    fetchWorkspaceMock.mockResolvedValue({
      ...workspace,
      stage_events: [{ ...event, id: "stage-1", before_phase: "draft", after_phase: "notice_filed", reason: "Notice logged" }],
    });
    createMock.mockResolvedValueOnce(proceeding);
    createMock.mockRejectedValueOnce(new Error("Create opp failed"));

    const appView = render(
      withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />),
    );
    expect(await screen.findByText("Could not load the opposition workspace")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Stage history")).toBeVisible();

    // Create opposition: toggle side, origin, blur/change all fields, submit success & error
    fireEvent.click(screen.getByRole("button", { name: "Opponent" }));
    fireEvent.click(screen.getByRole("button", { name: "Applicant" }));
    fireEvent.change(screen.getByLabelText("Intake source"), { target: { value: "watch_hit" } });
    const oppNum = screen.getByLabelText("Opposition number");
    fireEvent.change(oppNum, { target: { value: "OPP-2026-77" } });
    fireEvent.blur(oppNum);
    const regOffice = screen.getByLabelText("Registry office");
    fireEvent.change(regOffice, { target: { value: "Trade Marks Registry Delhi" } });
    fireEvent.blur(regOffice);
    const jur = screen.getByLabelText("Jurisdiction");
    fireEvent.change(jur, { target: { value: "IN" } });
    fireEvent.blur(jur);
    const numSrc = screen.getByLabelText("Number source");
    fireEvent.change(numSrc, { target: { value: "Journal Watch" } });
    fireEvent.blur(numSrc);
    fireEvent.click(screen.getByRole("button", { name: "Create opposition" }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Create opposition" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Create opp failed"));

    // Profile fields blur/change + service fields + ground/scope add/remove
    for (const [label, value] of [
      ["Applicable rule version", "trade-marks-rules-2017@2026-09-01"],
      ["Forum", "Trade Marks Registry Mumbai"],
      ["Notice source reference", "notice:300"],
      ["Notice document reference", "document:notice-300"],
      ["Profile source URL or reference", "https://registry.example/opposition/300"],
      ["Instruction reference", "instr:300"],
      ["Limitation date", "2026-10-15"],
      ["Evidence references", "evidence:300"],
      ["Document references", "document:300"],
      ["Revision reason", "Counsel updated profile facts."],
      ["Method", "registered post"],
      ["Destination", "counsel@example.com"],
      ["Served on", "2026-08-21"],
      ["Service evidence", "evidence:post-receipt"],
    ] as const) {
      const el = screen.getAllByLabelText(label)[0];
      fireEvent.change(el, { target: { value } });
      fireEvent.blur(el);
    }
    fireEvent.change(screen.getByLabelText("Profile source"), { target: { value: "registry" } });
    fireEvent.change(screen.getByLabelText("Client instruction"), { target: { value: "confirmed" } });
    fireEvent.click(screen.getByLabelText(/Starts response period/i));
    fireEvent.change(screen.getByLabelText("Party 1 source"), { target: { value: "notice-copy" } });
    fireEvent.blur(screen.getByLabelText("Party 1 source"));
    fireEvent.blur(screen.getByLabelText("Party 1 name"));

    fireEvent.click(screen.getByRole("button", { name: "Add ground" }));
    fireEvent.change(screen.getByLabelText("Ground 2 category"), { target: { value: "passing_off" } });
    fireEvent.change(screen.getByLabelText("Ground 2 classification source"), { target: { value: "manual" } });
    fireEvent.blur(screen.getByLabelText("Ground 2 lawyer detail"));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove ground" })[1]);

    fireEvent.click(screen.getByRole("button", { name: "Add class segment" }));
    fireEvent.blur(screen.getByLabelText("Scope 2 goods and services"));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove class segment" })[1]);

    // Stage transition: skipped + closed + submit success & error
    const stageForm = screen.getByTestId("ip-opposition-stage-form");
    fireEvent.change(within(stageForm).getByLabelText("Next stage"), { target: { value: "closed" } });
    fireEvent.change(within(stageForm).getByLabelText("Transition kind"), { target: { value: "skipped" } });
    for (const [label, value] of [
      ["Source reference", "order:close:1"],
      ["Evidence references", "evidence:order-1"],
      ["Reason", "Proceeding settled and closed."],
      ["Authority reference", "Registrar order dated 2026-08-25"],
      ["Authorized confirmation", "Partner approved closure"],
      ["Outcome", "Withdrawn by consent"],
      ["Outcome date", "2026-08-25"],
    ] as const) {
      const el = within(stageForm).getByLabelText(label);
      fireEvent.change(el, { target: { value } });
      fireEvent.blur(el);
    }
    fireEvent.click(within(stageForm).getByRole("button", { name: "Apply stage" }));
    await waitFor(() => expect(transitionMock).toHaveBeenCalledOnce());

    transitionMock.mockRejectedValueOnce(new Error("Stage transition rejected"));
    fireEvent.change(within(stageForm).getByLabelText("Next stage"), { target: { value: "notice_filed" } });
    fireEvent.change(within(stageForm).getByLabelText("Transition kind"), { target: { value: "normal" } });
    fireEvent.change(within(stageForm).getByLabelText("Source reference"), { target: { value: "order:notice:2" } });
    fireEvent.change(within(stageForm).getByLabelText("Evidence references"), { target: { value: "evidence:notice-2" } });
    fireEvent.change(within(stageForm).getByLabelText("Reason"), { target: { value: "Retry stage transition." } });
    fireEvent.click(within(stageForm).getByRole("button", { name: "Apply stage" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Stage transition rejected"));
    appView.unmount();

    // Opponent side: Relied-on rights add, edit/blur all 5 fields, remove
    const opponentProceeding = { ...proceeding, side: "opponent" as const };
    fetchCoreMock.mockResolvedValue({
      assets: [],
      applications: [],
      proceedings: [opponentProceeding],
      identifiers: [],
    });
    fetchWorkspaceMock.mockResolvedValue({
      ...workspace,
      proceeding: opponentProceeding,
      profile: { ...workspace.profile, relied_on_rights: [] },
    });
    render(withClient(<IpOppositionWorkspace docket={docket} canWrite canReview currentMembershipId="membership-1" />));
    fireEvent.click(await screen.findByRole("button", { name: "Add right" }));
    for (const [label, value] of [
      ["Right 1 mark", "ASTER PRIOR"],
      ["Right 1 identifier", "REG-9999"],
      ["Right 1 owner", "Opponent LLP"],
      ["Right 1 status", "Registered"],
      ["Right 1 goods and services", "Class 9 software"],
    ] as const) {
      const el = screen.getByLabelText(label);
      fireEvent.change(el, { target: { value } });
      fireEvent.blur(el);
    }
    fireEvent.click(screen.getByRole("button", { name: "Remove relied-on right" }));
    expect(screen.queryByLabelText("Right 1 mark")).not.toBeInTheDocument();
  });
});

