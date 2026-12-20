import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchWorkspaceMock,
  useCapabilityMock,
  extractClausesMock,
  extractByPartyMock,
  listTenantPlaybooksMock,
  tenantCompareMock,
  redlineMock,
  listCompanyUsersMock,
  createObligationMock,
  updateObligationMock,
  replaceAttachmentMock,
  updateTermSuggestionMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  fetchWorkspaceMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  extractClausesMock: vi.fn(),
  extractByPartyMock: vi.fn(),
  listTenantPlaybooksMock: vi.fn(),
  tenantCompareMock: vi.fn(),
  redlineMock: vi.fn(),
  listCompanyUsersMock: vi.fn(),
  createObligationMock: vi.fn(),
  updateObligationMock: vi.fn(),
  replaceAttachmentMock: vi.fn(),
  updateTermSuggestionMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  CONTRACT_ATTACHMENT_ROLE_OPTIONS: [
    { value: "primary_contract", label: "Primary contract" },
    { value: "amendment", label: "Amendment" },
    { value: "supporting_document", label: "Supporting document" },
    { value: "other", label: "Other" },
  ],
  CONTRACT_TYPE_OPTIONS: [
    { value: "agreement", label: "Agreement" },
    { value: "master_services_agreement", label: "Master services agreement" },
    { value: "other", label: "Other" },
  ],
  fetchContractWorkspace: fetchWorkspaceMock,
  uploadContractAttachment: vi.fn(),
  extractContractClauses: extractClausesMock,
  extractContractClausesByParty: extractByPartyMock,
  extractContractObligations: vi.fn(),
  installDefaultPlaybook: vi.fn(),
  comparePlaybook: vi.fn(),
  listTenantContractPlaybooks: listTenantPlaybooksMock,
  compareContractAgainstTenantPlaybook: tenantCompareMock,
  fetchContractAttachmentRedline: redlineMock,
  updateContractMetadata: vi.fn(),
  createContractLegalReference: vi.fn(),
  updateContractLegalReference: vi.fn(),
  createContractTermSuggestion: vi.fn(),
  acceptContractTermSuggestion: vi.fn(),
  rejectContractTermSuggestion: vi.fn(),
  updateContractAttachmentMetadata: vi.fn(),
  listCompanyUsers: listCompanyUsersMock,
  createContractObligation: createObligationMock,
}));

vi.mock("@/lib/api/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/contracts")>()),
  updateContractObligation: updateObligationMock,
  replaceContractAttachment: replaceAttachmentMock,
  updateContractTermSuggestionFull: updateTermSuggestionMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "c1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import ContractDetailPage from "@/app/app/contracts/[id]/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ContractDetailPage", () => {
  beforeEach(() => {
    fetchWorkspaceMock.mockReset();
    useCapabilityMock.mockReset();
    extractClausesMock.mockReset();
    extractByPartyMock.mockReset();
    listTenantPlaybooksMock.mockReset();
    tenantCompareMock.mockReset();
    redlineMock.mockReset();
    listCompanyUsersMock.mockReset();
    createObligationMock.mockReset();
    updateObligationMock.mockReset();
    replaceAttachmentMock.mockReset();
    updateTermSuggestionMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    listTenantPlaybooksMock.mockResolvedValue([]);
    useCapabilityMock.mockImplementation(() => false);
    fetchWorkspaceMock.mockResolvedValue({
      contract: {
        id: "c1",
        contract_code: "CT-1",
        title: "Vendor MSA",
        contract_type: "Master services agreement",
        contract_type_key: "master_services_agreement",
        contract_type_notes: null,
        counterparty_name: "Acme Corp",
        status: "draft",
        effective_on: null,
        expires_on: null,
        renewal_on: null,
        auto_renewal: false,
        jurisdiction: null,
        summary: null,
      },
      attachments: [],
      clauses: [],
      obligations: [],
      playbook_rules: [],
      legal_references: [],
      term_suggestions: [],
    });
  });

  it("saves a pending obligation with an active owner and shows the refreshed record", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockImplementation((cap) => cap === "contracts:edit");
    const record = {
      id: "o1", contract_id: "c1", title: "Send the notice", description: "Use the address in the contract.",
      owner_membership_id: "m1", owner_name: "Ria Shah", due_on: "2027-01-16",
      status: "pending", priority: "high", completed_at: null, created_at: "2026-11-22T05:00:00Z",
    };
    const member = {
      membership_id: "m1", full_name: "Ria Shah", email: "ria@example.test", role: "member",
      membership_active: true, user_active: true,
    };
    listCompanyUsersMock.mockResolvedValue({ users: [member, {
      ...member, membership_id: "m2", full_name: "Inactive colleague", user_active: false,
    }] });
    const workspace = await fetchWorkspaceMock();
    createObligationMock.mockRejectedValueOnce(new Error("Save refused"));
    createObligationMock.mockImplementationOnce(async () => {
      fetchWorkspaceMock.mockResolvedValue({ ...workspace, obligations: [record] });
      return record;
    });

    render(withClient(<ContractDetailPage />));
    await user.click(await screen.findByRole("tab", { name: /^Obligations \(0\)$/ }));
    await user.click(screen.getByRole("button", { name: /^Add obligation$/ }));
    const form = screen.getByRole("form", { name: /^Add obligation$/ });
    const fields = within(form);
    await fields.findByRole("option", { name: /^Ria Shah — ria@example\.test$/ });
    expect(fields.queryByRole("option", { name: /Inactive colleague/ })).not.toBeInTheDocument();
    await user.type(fields.getByLabelText(/^Obligation title$/), record.title);
    await user.type(fields.getByLabelText(/^Obligation details$/), record.description);
    await user.type(fields.getByLabelText(/^Due date$/), record.due_on);
    await user.selectOptions(fields.getByLabelText(/^Priority$/), record.priority);
    await user.selectOptions(fields.getByLabelText(/^Owner$/), "m1");
    await user.click(fields.getByRole("button", { name: /^Save obligation$/ }));
    await fields.findByRole("alert");
    expect(fields.getByLabelText(/^Obligation title$/)).toHaveValue(record.title);
    expect(fields.getByLabelText(/^Owner$/)).toHaveValue("m1");
    expect(screen.queryByRole("heading", { name: /^Send the notice$/ })).not.toBeInTheDocument();

    await user.click(fields.getByRole("button", { name: /^Save obligation$/ }));
    expect(createObligationMock).toHaveBeenCalledTimes(2);
    expect(createObligationMock).toHaveBeenLastCalledWith("c1", {
      title: record.title, description: record.description, due_on: record.due_on,
      owner_membership_id: "m1", priority: "high", status: "pending",
    });
    await waitFor(() => expect(form).not.toBeInTheDocument());
    const row = (await screen.findByRole("heading", { name: /^Send the notice$/ })).closest("li");
    expect(row).not.toBeNull();
    const saved = within(row!);
    expect(saved.getByText("Ria Shah")).toBeVisible();
    expect(saved.getByText("16-01-2027")).toBeVisible();
    expect(saved.getByText("Pending")).toBeVisible();
    expect(saved.getByText("High")).toBeVisible();
  });

  it("has no obligation creation control for readers", async () => {
    const user = userEvent.setup();
    render(withClient(<ContractDetailPage />));
    await user.click(await screen.findByRole("tab", { name: /^Obligations \(0\)$/ }));
    expect(screen.getByText("No obligations recorded yet")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Add obligation$/ })).not.toBeInTheDocument();
    expect(listCompanyUsersMock).not.toHaveBeenCalled();
    expect(createObligationMock).not.toHaveBeenCalled();
  });

  async function openRedline(redline: Record<string, unknown>) {
    const workspace = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...workspace,
      attachments: [
        {
          id: "d1",
          original_filename: "counterparty.docx",
          content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          size_bytes: 4096,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: null,
          notes: null,
          created_at: "2026-05-01T00:00:00Z",
        },
      ],
    });
    redlineMock.mockResolvedValue({
      attachment_id: "d1",
      attachment_name: "counterparty.docx",
      paragraph_count: 3,
      insertion_count: 0,
      deletion_count: 0,
      move_count: 0,
      uninterpreted_revision_count: 0,
      author_counts: {},
      changes: [],
      ...redline,
    });
    const user = userEvent.setup();
    render(withClient(<ContractDetailPage />));
    await user.click(await screen.findByRole("tab", { name: /Attachments/ }));
    await user.click(await screen.findByTestId("contract-attachment-redline-d1"));
    await user.click(screen.getByRole("tab", { name: "Redline" }));
    await waitFor(() =>
      expect(redlineMock).toHaveBeenCalledWith({ contractId: "c1", attachmentId: "d1" }),
    );
  }

  it("never calls a redline with only uninterpreted revisions clean", async () => {
    await openRedline({ uninterpreted_revision_count: 2 });
    expect(
      (await screen.findByTestId("contract-redline-uninterpreted")).textContent,
    ).toContain("2 tracked revisions are not shown here");
    expect(screen.queryByText("Clean document")).not.toBeInTheDocument();
  });

  it("labels moved text and counts one move once", async () => {
    await openRedline({
      move_count: 1,
      author_counts: { Counsel: 2 },
      changes: [
        {
          index: 1, kind: "move_from", author: "Counsel", timestamp: null,
          text: "Indemnity survives termination.", paragraph_index: 0,
          context_before: "", context_after: "",
        },
        {
          index: 2, kind: "move_to", author: "Counsel", timestamp: null,
          text: "Indemnity survives termination.", paragraph_index: 2,
          context_before: "", context_after: "",
        },
      ],
    });
    expect(await screen.findByText(/Moved from · paragraph 1/)).toBeInTheDocument();
    expect(screen.getByText(/Moved to · paragraph 3/)).toBeInTheDocument();
    expect(screen.getByText("moved passage", { exact: false }).textContent).toBe("1 moved passage");
    expect(screen.queryByText("Clean document")).not.toBeInTheDocument();
    expect(screen.queryByTestId("contract-redline-uninterpreted")).not.toBeInTheDocument();
  });

  it("shows a clean state only when nothing was found or skipped", async () => {
    await openRedline({});
    expect(await screen.findByText("Clean document")).toBeInTheDocument();
  });

  it("renders the contract header and the Clauses tab label after fetch", async () => {
    render(withClient(<ContractDetailPage />));
    await waitFor(() => expect(fetchWorkspaceMock).toHaveBeenCalledWith("c1"));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Clauses/i })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Legal refs/i })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Terms/i })).toBeInTheDocument();
  });

  it("reserves automatic height for all seven consolidated contract tabs", async () => {
    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    const tablist = screen.getByRole("tablist");
    expect(tablist).toHaveClass(
      "h-auto", "w-full", "min-w-0", "flex-wrap", "justify-start", "gap-1",
    );
    expect(tablist).not.toHaveClass("h-10");
    expect(within(tablist).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Overview", "Attachments (0)", "Clauses (0)", "Obligations (0)",
      "Terms", "Playbook (0)", "Redline",
    ]);
    expect(fetchWorkspaceMock).toHaveBeenCalledWith("c1");
  });

  it("renders statutory & legal references in Clauses, term suggestions, and collapsed-by-default attachment metadata", async () => {
    fetchWorkspaceMock.mockResolvedValue({
      contract: {
        id: "c1",
        contract_code: "CT-1",
        title: "Vendor MSA",
        contract_type: "Legacy MSA",
        contract_type_key: null,
        contract_type_notes: null,
        counterparty_name: "Acme Corp",
        status: "under_review",
        effective_on: "2026-05-01",
        expires_on: null,
        renewal_on: null,
        auto_renewal: false,
        jurisdiction: "India",
        summary: null,
      },
      attachments: [
        {
          id: "a1",
          original_filename: "msa.pdf",
          content_type: "application/pdf",
          size_bytes: 4096,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: "2026-05-01",
          notes: "Signed source",
          created_at: "2026-05-01T00:00:00Z",
        },
        {
          id: "a2",
          original_filename: "amendment.pdf",
          content_type: "application/pdf",
          size_bytes: 2048,
          processing_status: "indexed",
          attachment_role: "amendment",
          parent_attachment_id: "a1",
          document_date: "2026-05-05",
          notes: "Pricing amendment",
          created_at: "2026-05-05T00:00:00Z",
        },
      ],
      clauses: [],
      obligations: [],
      playbook_rules: [],
      legal_references: [
        {
          id: "lr1",
          company_id: "co1",
          contract_id: "c1",
          act_name: "Indian Contract Act, 1872",
          section_label: "Section 73",
          clause_label: "Damages",
          authority_id: null,
          statute_id: null,
          source: "ai_suggested",
          confidence: 0.82,
          evidence_attachment_id: "a1",
          evidence_attachment_name: "msa.pdf",
          evidence_quote: "loss naturally arose in usual course",
          status: "suggested",
          created_by_membership_id: "m1",
          reviewed_by_membership_id: null,
          reviewed_at: null,
          created_at: "2026-05-01T00:00:00Z",
          updated_at: "2026-05-01T00:00:00Z",
        },
      ],
      term_suggestions: [
        {
          id: "ts1",
          company_id: "co1",
          contract_id: "c1",
          source_attachment_id: "a1",
          source_attachment_name: "msa.pdf",
          suggested_effective_on: "2026-05-15",
          suggested_expires_on: null,
          suggested_renewal_on: null,
          suggested_duration_months: 12,
          evidence_json: { quote: "commences on 15 May 2026" },
          status: "suggested",
          created_by_membership_id: "m1",
          reviewed_by_membership_id: null,
          reviewed_at: null,
          created_at: "2026-05-01T00:00:00Z",
          updated_at: "2026-05-01T00:00:00Z",
        },
      ],
    });
    useCapabilityMock.mockImplementation((cap: string) => cap === "contracts:edit");

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Attachments/i }));
    expect(screen.getByRole("heading", { name: "Primary contract" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Amendment" })).toBeInTheDocument();
    expect(screen.getByText("Signed source")).toBeInTheDocument();
    expect(screen.getByText("01-05-2026")).toBeInTheDocument();
    expect(screen.getByText(/linked to msa.pdf/i)).toBeInTheDocument();

    // Collapsed by default; expands on demand via Edit metadata toggle
    expect(screen.queryByTestId("save-contract-attachment-metadata-a1")).not.toBeInTheDocument();
    const toggleBtn = screen.getByTestId("toggle-contract-attachment-metadata-a1");
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("save-contract-attachment-metadata-a1")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Clauses/i }));
    expect(
      screen.getByRole("heading", { name: "Statutory & legal references" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Indian Contract Act, 1872")).toBeInTheDocument();
    expect(screen.getByText("loss naturally arose in usual course")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Terms/i }));
    expect(screen.getByText("15-05-2026")).toBeInTheDocument();
    expect(screen.getByText("12 months")).toBeInTheDocument();
  });

  it("runs party-perspective extraction and surfaces ambiguous + dropped items", async () => {
    fetchWorkspaceMock.mockResolvedValue({
      contract: {
        id: "c1",
        contract_code: "CT-1",
        title: "Vendor MSA",
        contract_type: "Master services agreement",
        contract_type_key: "master_services_agreement",
        contract_type_notes: null,
        counterparty_name: "Acme Corp",
        status: "draft",
        effective_on: null,
        expires_on: null,
        renewal_on: null,
        auto_renewal: false,
        jurisdiction: null,
        summary: null,
      },
      attachments: [
        {
          id: "a1",
          original_filename: "msa.pdf",
          content_type: "application/pdf",
          size_bytes: 4096,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: null,
          notes: null,
          created_at: "2026-05-01T00:00:00Z",
        },
      ],
      clauses: [],
      obligations: [],
      playbook_rules: [],
      legal_references: [],
      term_suggestions: [],
    });
    useCapabilityMock.mockImplementation((cap: string) => cap === "ai:generate");
    extractByPartyMock.mockResolvedValue({
      contract_id: "c1",
      represented_party: "first",
      first_party_name: "Acme India Pvt Ltd",
      second_party_name: "Beta Software Inc.",
      represented_items: [
        {
          category: "indemnity",
          summary: "Supplier indemnifies Customer for IP",
          assigned_party: "first",
          source: {
            attachment_id: "a1",
            locator: "Clause 12",
            snippet: "Supplier indemnifies Customer for IP infringement",
          },
        },
      ],
      counterparty_items: [
        {
          category: "payment",
          summary: "Customer pays Supplier in 30 days",
          assigned_party: "second",
          source: {
            attachment_id: "a1",
            locator: "Clause 4",
            snippet: "Customer shall pay Supplier within thirty days",
          },
        },
      ],
      ambiguous_items: [
        {
          category: "termination",
          summary: "Either party may invoke step-in rights",
          ambiguity_reason: "Either party reference is unresolved",
          source: {
            attachment_id: "a1",
            locator: "Clause 19",
            snippet: "Either party may invoke step-in rights",
          },
        },
      ],
      dropped_source_unverified_count: 2,
      provider: "mock",
      model: "mock-party-extract",
    });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Clauses/i }));
    await userEvent.type(
      screen.getByTestId("party-first-name"),
      "Acme India Pvt Ltd",
    );
    await userEvent.type(
      screen.getByTestId("party-second-name"),
      "Beta Software Inc.",
    );
    await userEvent.type(
      screen.getByTestId("party-first-aliases"),
      "Acme, Supplier",
    );
    await userEvent.click(screen.getByTestId("party-extract-button"));

    await waitFor(() => expect(extractByPartyMock).toHaveBeenCalledTimes(1));
    const callArg = extractByPartyMock.mock.calls[0][0];
    expect(callArg.firstPartyAliases).toEqual(["Acme", "Supplier"]);
    expect(callArg.representedParty).toBe("first");

    expect(
      await screen.findByText(/Represented party — Acme India Pvt Ltd/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Counterparty — Beta Software Inc\./i),
    ).toBeInTheDocument();
    expect(screen.getByTestId("party-extract-ambiguous")).toBeInTheDocument();
    expect(screen.getByText(/Either party reference is unresolved/i)).toBeInTheDocument();
    expect(screen.getByTestId("party-extract-dropped")).toHaveTextContent(
      /2 items dropped/i,
    );
  });

  it("runs tenant playbook compare and renders matched/missing/deviation findings", async () => {
    fetchWorkspaceMock.mockResolvedValue({
      contract: {
        id: "c1",
        contract_code: "CT-1",
        title: "Vendor MSA",
        contract_type: "Master services agreement",
        contract_type_key: "master_services_agreement",
        contract_type_notes: null,
        counterparty_name: "Acme Corp",
        status: "draft",
        effective_on: null,
        expires_on: null,
        renewal_on: null,
        auto_renewal: false,
        jurisdiction: null,
        summary: null,
      },
      attachments: [],
      clauses: [],
      obligations: [],
      playbook_rules: [],
      legal_references: [],
      term_suggestions: [],
    });
    useCapabilityMock.mockImplementation(() => true);
    listTenantPlaybooksMock.mockResolvedValue([
      {
        id: "pb1",
        company_id: "co1",
        name: "Vendor MSA playbook",
        description: null,
        contract_type_key: "master_services_agreement",
        jurisdiction: "India",
        party_perspective: "first",
        is_archived: false,
        rule_count: 3,
        active_rule_count: 3,
        created_at: "2026-05-24T00:00:00Z",
        updated_at: "2026-05-24T00:00:00Z",
      },
    ]);
    tenantCompareMock.mockResolvedValue({
      contract_id: "c1",
      playbook_id: "pb1",
      playbook_name: "Vendor MSA playbook",
      findings: [
        {
          rule_id: "r1",
          rule_name: "Liability cap (12 months)",
          clause_type: "limitation_of_liability",
          severity: "high",
          status: "matched",
          expected_position: "12-month aggregate cap.",
          fallback_text: null,
          rationale: null,
          source: {
            clause_id: "cl1",
            clause_type: "limitation_of_liability",
            snippet: "Aggregate liability shall not exceed fees paid in the prior twelve months.",
          },
          note: null,
        },
        {
          rule_id: "r2",
          rule_name: "Confidentiality (mutual)",
          clause_type: "confidentiality",
          severity: "medium",
          status: "missing",
          expected_position: "Mutual confidentiality obligations.",
          fallback_text: "Insert a mutual NDA paragraph.",
          rationale: null,
          source: null,
          note: null,
        },
      ],
      summary: {
        total_rules: 2,
        matched: 1,
        missing: 1,
        deviation: 0,
        needs_review: 0,
      },
    });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Clauses/i }));
    await waitFor(() => expect(listTenantPlaybooksMock).toHaveBeenCalled());

    const select = screen.getByTestId("tenant-playbook-select");
    await userEvent.selectOptions(select, "pb1");
    await userEvent.click(screen.getByTestId("tenant-playbook-compare-button"));

    await waitFor(() => expect(tenantCompareMock).toHaveBeenCalledTimes(1));
    expect(tenantCompareMock.mock.calls[0][0]).toEqual({
      contractId: "c1",
      playbookId: "pb1",
    });

    expect(await screen.findByTestId("tpc-summary-matched")).toHaveTextContent(
      /matched: 1/i,
    );
    expect(screen.getByTestId("tpc-summary-missing")).toHaveTextContent(
      /missing: 1/i,
    );
    expect(screen.getByText(/Liability cap \(12 months\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Insert a mutual NDA paragraph\./i)).toBeInTheDocument();
  });

  it("shows a clean clause extraction toast without exposing model names (BUG-050) and wraps clauses in a hidden-scrollbar container (BUG-055)", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockImplementation((cap: string) => cap === "contracts:edit");
    const base = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...base,
      attachments: [
        {
          id: "a1",
          original_filename: "msa.pdf",
          content_type: "application/pdf",
          size_bytes: 2048,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: null,
          notes: null,
          created_at: "2026-05-01T00:00:00Z",
        },
      ],
      clauses: [
        {
          id: "cl1",
          title: "Limitation of Liability",
          clause_type: "limitation_of_liability",
          clause_text: "Capped at 12 months fees.",
          risk_level: "high",
          notes: null,
          created_at: "2026-05-01T00:00:00Z",
        },
      ],
    });
    extractClausesMock.mockResolvedValue({
      contract_id: "c1",
      inserted: 3,
      removed: 0,
      provider: "openai",
      model: "gpt-5.1",
    });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Clauses/i }));

    const scrollBox = screen.getByTestId("contract-clauses-scroll-container");
    expect(scrollBox).toHaveClass("max-h-[32rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");

    await user.click(screen.getByTestId("contract-extract-clauses"));
    await waitFor(() =>
      expect(toastSuccessMock).toHaveBeenCalledWith("Extracted 3 clauses successfully."),
    );
    expect(toastSuccessMock.mock.calls[0][0]).not.toMatch(/gpt-5\.1|via/i);
  });

  it("confirms before replacing an attachment in place via Re-upload (BUG-057)", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockImplementation((cap: string) => cap === "documents:upload");
    const base = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...base,
      attachments: [
        {
          id: "a1",
          original_filename: "wrong-contract.pdf",
          content_type: "application/pdf",
          size_bytes: 2048,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: null,
          notes: "Primary",
          created_at: "2026-05-01T00:00:00Z",
        },
      ],
    });
    replaceAttachmentMock.mockResolvedValue({ id: "a1", original_filename: "right-contract.pdf" });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Attachments/i }));

    await user.click(screen.getByTestId("contract-attachment-reupload-a1"));
    const replacement = new File(["%PDF-1.4 corrected"], "right-contract.pdf", {
      type: "application/pdf",
    });
    await user.upload(screen.getByTestId("contract-attachment-replace-input"), replacement);

    // Must not replace until confirmed
    const confirmDialog = await screen.findByTestId("confirm-replace-attachment");
    expect(confirmDialog).toHaveTextContent(/Replace "wrong-contract\.pdf"\?/);
    expect(confirmDialog).toHaveTextContent(/right-contract\.pdf/);
    expect(replaceAttachmentMock).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("confirm-replace-attachment-confirm"));
    await waitFor(() =>
      expect(replaceAttachmentMock).toHaveBeenCalledWith({
        contractId: "c1",
        attachmentId: "a1",
        file: replacement,
      }),
    );
  });

  it("sorts obligations High -> Medium -> Low (BUG-058) and edits existing obligations inline with validation (BUG-059, BUG-060)", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockImplementation((cap: string) => cap === "contracts:edit");
    listCompanyUsersMock.mockResolvedValue({
      users: [
        {
          membership_id: "m1",
          full_name: "Ria Shah",
          email: "ria@example.test",
          role: "member",
          membership_active: true,
          user_active: true,
        },
      ],
    });
    const base = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...base,
      obligations: [
        {
          id: "ob-low",
          contract_id: "c1",
          title: "Low priority archive",
          description: "Archive signed copies.",
          owner_membership_id: "m1",
          owner_name: "Ria Shah",
          due_on: "2026-08-01",
          status: "pending",
          priority: "low",
          completed_at: null,
          created_at: "2026-05-01T00:00:00Z",
        },
        {
          id: "ob-high",
          contract_id: "c1",
          title: "High priority payment",
          description: "Pay milestone invoice.",
          owner_membership_id: "m1",
          owner_name: "Ria Shah",
          due_on: "2026-09-01",
          status: "pending",
          priority: "high",
          completed_at: null,
          created_at: "2026-05-02T00:00:00Z",
        },
        {
          id: "ob-med",
          contract_id: "c1",
          title: "Medium priority notice",
          description: "Send 60-day notice.",
          owner_membership_id: null,
          owner_name: null,
          due_on: "2026-07-01",
          status: "in_progress",
          priority: "medium",
          completed_at: null,
          created_at: "2026-05-03T00:00:00Z",
        },
      ],
    });
    updateObligationMock.mockResolvedValue({ id: "ob-low", status: "completed" });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Obligations \(3\)$/ }));

    const list = screen.getByTestId("contract-obligations-list");
    const headings = within(list).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([
      "High priority payment",
      "Medium priority notice",
      "Low priority archive",
    ]);

    // Click Edit on an obligation, test validation, then save updated details
    await user.click(screen.getByTestId("edit-obligation-ob-low"));
    const editForm = within(screen.getByRole("form", { name: "Edit obligation" }));
    const titleInput = editForm.getByLabelText("Obligation title");
    await user.clear(titleInput);
    await user.type(titleInput, "123456789");
    expect(editForm.getByText(/Obligation title must contain letters/i)).toBeInTheDocument();
    expect(editForm.getByRole("button", { name: /Save obligation/i })).toBeDisabled();

    await user.clear(titleInput);
    await user.type(titleInput, "Completed archive handover");
    await user.selectOptions(editForm.getByLabelText("Status"), "completed");
    await user.selectOptions(editForm.getByLabelText("Priority"), "high");
    await user.click(editForm.getByRole("button", { name: /Save obligation/i }));

    await waitFor(() =>
      expect(updateObligationMock).toHaveBeenCalledWith("c1", "ob-low", {
        title: "Completed archive handover",
        description: "Archive signed copies.",
        due_on: "2026-08-01",
        owner_membership_id: "m1",
        status: "completed",
        priority: "high",
      }),
    );
  });

  it("sorts per-contract playbook rules by severity inside a hidden-scrollbar list (BUG-061)", async () => {
    const user = userEvent.setup();
    const base = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...base,
      playbook_rules: [
        { id: "p1", rule_name: "Low notice rule", clause_type: "notices", expected_position: "Email notice.", severity: "low" },
        { id: "p2", rule_name: "High cap rule", clause_type: "limitation_of_liability", expected_position: "12m cap.", severity: "high" },
        { id: "p3", rule_name: "Medium term rule", clause_type: "termination", expected_position: "60 days.", severity: "medium" },
      ],
    });

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Playbook \(3\)$/ }));

    const list = screen.getByTestId("contract-playbook-rules-list");
    expect(list).toHaveClass("max-h-[26rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("High cap rule"),
      expect.stringContaining("Medium term rule"),
      expect.stringContaining("Low notice rule"),
    ]);
  });

  it("shows all 6 prefilled fields when editing a term suggestion and validates inputs (BUG-062, BUG-063)", async () => {
    const user = userEvent.setup();
    useCapabilityMock.mockImplementation((cap: string) => cap === "contracts:edit");
    const base = await fetchWorkspaceMock();
    fetchWorkspaceMock.mockResolvedValue({
      ...base,
      attachments: [
        {
          id: "a1",
          original_filename: "msa.pdf",
          content_type: "application/pdf",
          size_bytes: 2048,
          processing_status: "indexed",
          attachment_role: "primary_contract",
          parent_attachment_id: null,
          document_date: null,
          notes: null,
          created_at: "2026-05-01T00:00:00Z",
        },
        {
          id: "a2",
          original_filename: "amendment.pdf",
          content_type: "application/pdf",
          size_bytes: 1024,
          processing_status: "indexed",
          attachment_role: "amendment",
          parent_attachment_id: "a1",
          document_date: null,
          notes: null,
          created_at: "2026-05-02T00:00:00Z",
        },
      ],
      term_suggestions: [
        {
          id: "ts1",
          company_id: "co1",
          contract_id: "c1",
          source_attachment_id: "a1",
          source_attachment_name: "msa.pdf",
          suggested_effective_on: "2026-06-01",
          suggested_expires_on: "2027-05-31",
          suggested_renewal_on: "2027-04-01",
          suggested_duration_months: 12,
          evidence_json: { quote: "Commences on 1 June 2026.", page: 2 },
          status: "suggested",
          created_by_membership_id: "m1",
          reviewed_by_membership_id: null,
          reviewed_at: null,
          created_at: "2026-05-01T00:00:00Z",
          updated_at: "2026-05-01T10:00:00Z",
        },
      ],
    });
    updateTermSuggestionMock.mockResolvedValue({});

    render(withClient(<ContractDetailPage />));
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Terms$/ }));
    await user.click(screen.getByTestId("edit-term-suggestion-ts1"));

    const editForm = within(screen.getByRole("form", { name: "Edit term suggestion" }));
    expect(editForm.getByLabelText("Suggested effective date")).toHaveValue("01-06-2026");
    expect(editForm.getByLabelText("Suggested expiry date")).toHaveValue("31-05-2027");
    expect(editForm.getByLabelText("Suggested renewal date")).toHaveValue("01-04-2027");
    expect(editForm.getByLabelText("Suggested duration (months)")).toHaveValue("12");
    expect(editForm.getByLabelText("Source document")).toHaveValue("a1");
    expect(editForm.getByLabelText("Source evidence")).toHaveValue("Commences on 1 June 2026.");

    // BUG-062: invalid duration rejected inline
    await user.clear(editForm.getByLabelText("Suggested duration (months)"));
    await user.type(editForm.getByLabelText("Suggested duration (months)"), "0");
    expect(editForm.getByText(/positive whole number/i)).toBeInTheDocument();
    expect(editForm.getByRole("button", { name: /Save suggestion/i })).toBeDisabled();

    // Fix duration, change source document and source evidence, save
    await user.clear(editForm.getByLabelText("Suggested duration (months)"));
    await user.type(editForm.getByLabelText("Suggested duration (months)"), "24");
    await user.selectOptions(editForm.getByLabelText("Source document"), "a2");
    await user.clear(editForm.getByLabelText("Source evidence"));
    await user.type(editForm.getByLabelText("Source evidence"), "Extended by Amendment 1.");

    await user.click(editForm.getByRole("button", { name: /Save suggestion/i }));
    await waitFor(() =>
      expect(updateTermSuggestionMock).toHaveBeenCalledWith({
        contractId: "c1",
        suggestionId: "ts1",
        expected_updated_at: "2026-05-01T10:00:00Z",
        suggested_effective_on: "2026-06-01",
        suggested_expires_on: "2027-05-31",
        suggested_renewal_on: "2027-04-01",
        suggested_duration_months: 24,
        source_attachment_id: "a2",
        evidence_json: { quote: "Extended by Amendment 1.", page: 2 },
      }),
    );
  });
});
