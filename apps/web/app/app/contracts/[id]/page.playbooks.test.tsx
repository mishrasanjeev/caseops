/**
 * Uday 29 Nov 2026: the "Compare against tenant playbook" dropdown listed
 * playbooks that no screen could create, so it opened empty with no reason.
 * It now says why it is empty and, for contracts:manage_rules, creates a
 * playbook with its rules, which then appears in the dropdown. The detail
 * page also writes value / status / currency / owner / linked matter.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  fetchWorkspace: vi.fn(),
  useCapability: vi.fn(),
  listTenantPlaybooks: vi.fn(),
  listAll: vi.fn(),
  fetchPlaybook: vi.fn(),
  createPlaybook: vi.fn(),
  updatePlaybook: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  CONTRACT_ATTACHMENT_ROLE_OPTIONS: [{ value: "other", label: "Other" }],
  CONTRACT_TYPE_OPTIONS: [{ value: "agreement", label: "Agreement" }, { value: "other", label: "Other" }],
  fetchContractWorkspace: m.fetchWorkspace,
  uploadContractAttachment: vi.fn(),
  extractContractClauses: vi.fn(),
  extractContractClausesByParty: vi.fn(),
  extractContractObligations: vi.fn(),
  installDefaultPlaybook: vi.fn(),
  comparePlaybook: vi.fn(),
  listTenantContractPlaybooks: m.listTenantPlaybooks,
  compareContractAgainstTenantPlaybook: vi.fn(),
  fetchContractAttachmentRedline: vi.fn(),
  createContractLegalReference: vi.fn(),
  updateContractLegalReference: vi.fn(),
  acceptContractTermSuggestion: vi.fn(),
  rejectContractTermSuggestion: vi.fn(),
  updateContractAttachmentMetadata: vi.fn(),
  listCompanyUsers: vi.fn().mockResolvedValue({ users: [] }),
  createContractObligation: vi.fn(),
  listMatters: vi.fn().mockResolvedValue({ matters: [], next_cursor: null }),
}));
vi.mock("@/lib/api/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/contracts")>()),
  listAllTenantPlaybooks: m.listAll,
  fetchTenantPlaybook: m.fetchPlaybook,
  createTenantPlaybook: m.createPlaybook,
  updateTenantPlaybook: m.updatePlaybook,
  createTenantPlaybookRule: m.createRule,
  updateTenantPlaybookRule: m.updateRule,
}));
vi.mock("@/lib/capabilities", () => ({ useCapability: (cap: string) => m.useCapability(cap) }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "c1" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ContractDetailPage from "@/app/app/contracts/[id]/page";

const playbook = (overrides: Record<string, unknown> = {}) => ({
  id: "pb1", company_id: "co1", name: "Vendor MSA playbook", description: null, contract_type_key: null,
  jurisdiction: null, party_perspective: null, is_archived: false, rule_count: 0, active_rule_count: 0,
  created_at: "2026-11-29T00:00:00Z", updated_at: "2026-11-29T00:00:00Z", ...overrides,
});

function renderPage(children: ReactNode = <ContractDetailPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

async function openClausesTab() {
  expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: /Clauses/i }));
  await waitFor(() => expect(m.listTenantPlaybooks).toHaveBeenCalled());
}

describe("contract detail: tenant playbooks and commercial terms", { timeout: 20_000 }, () => {
  beforeEach(() => {
    Object.values(m).forEach((fn) => fn.mockReset());
    m.listTenantPlaybooks.mockResolvedValue([]);
    m.useCapability.mockReturnValue(false);
    m.fetchWorkspace.mockResolvedValue({
      contract: {
        id: "c1", contract_code: "CT-1", title: "Vendor MSA", contract_type: "Agreement",
        contract_type_key: "agreement", contract_type_notes: null, counterparty_name: "Acme Corp",
        status: "negotiation", effective_on: null, expires_on: null, renewal_on: null, auto_renewal: false,
        jurisdiction: null, summary: null, currency: "INR", total_value_minor: 125_000_000,
        owner_membership_id: null, linked_matter_id: null, updated_at: "2026-11-29T00:00:00Z",
      },
      owner: null, available_owners: [], linked_matter: null,
      attachments: [], clauses: [], obligations: [], playbook_rules: [], legal_references: [], term_suggestions: [],
    });
  });

  it("explains an empty dropdown and who can create a playbook", async () => {
    renderPage();
    await openClausesTab();
    expect(await screen.findByTestId("tenant-playbook-empty")).toHaveTextContent(
      /No tenant playbooks yet.*Ask a team member with playbook-management access/,
    );
    expect(screen.getByRole("combobox", { name: "Tenant playbook" })).toBeDisabled();
    expect(screen.getByTestId("tenant-playbook-compare-button")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Create a playbook/ })).toBeNull();
  });

  it("lists a playbook without active rules as unavailable for comparison", async () => {
    m.listTenantPlaybooks.mockResolvedValue([playbook()]);
    renderPage();
    await openClausesTab();
    const option = await screen.findByRole("option", { name: "Vendor MSA playbook (no active rules)" });
    expect(option).toBeDisabled();
    expect(screen.queryByTestId("tenant-playbook-empty")).toBeNull();
  });

  it("creates a playbook with a rule and offers it in the compare dropdown", async () => {
    const user = userEvent.setup();
    m.useCapability.mockImplementation((cap: string) => cap === "contracts:manage_rules");
    const created = { ...playbook(), rules: [] };
    const rule = {
      id: "r1", playbook_id: "pb1", rule_name: "Liability cap", clause_type: "limitation_of_liability",
      expected_position: "Aggregate cap of 12 months' fees.", fallback_text: null, rationale: null,
      keyword_pattern: "twelve months", severity: "high", is_archived: false,
      created_at: "2026-11-29T00:00:00Z", updated_at: "2026-11-29T00:00:00Z",
    };
    m.listAll.mockResolvedValue([]);
    m.createPlaybook.mockImplementation(async () => {
      m.listAll.mockResolvedValue([playbook()]);
      m.fetchPlaybook.mockResolvedValue(created);
      return created;
    });
    m.createRule.mockImplementation(async () => {
      const withRule = playbook({ rule_count: 1, active_rule_count: 1, updated_at: "2026-11-29T00:01:00Z" });
      m.listAll.mockResolvedValue([withRule]);
      m.listTenantPlaybooks.mockResolvedValue([withRule]);
      m.fetchPlaybook.mockResolvedValue({ ...withRule, rules: [rule] });
      return rule;
    });

    renderPage();
    await openClausesTab();
    expect(await screen.findByTestId("tenant-playbook-empty")).toHaveTextContent(/Create a playbook/);
    await user.click(screen.getByRole("button", { name: "Create a playbook" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));
    const createForm = within(dialog.getByRole("form", { name: "New playbook" }));
    expect(createForm.getByRole("button", { name: "Create playbook" })).toBeDisabled();
    fireEvent.change(createForm.getByLabelText("Playbook name"), { target: { value: "  Vendor MSA playbook " } });
    await user.click(createForm.getByRole("button", { name: "Create playbook" }));
    await waitFor(() => expect(m.createPlaybook).toHaveBeenCalledWith({ name: "Vendor MSA playbook", description: null }));

    const ruleForm = within(await dialog.findByRole("form", { name: "Add rule" }));
    expect(dialog.getByText(/No rules yet/)).toBeInTheDocument();
    const addRule = ruleForm.getByRole("button", { name: "Add rule" });
    expect(addRule).toBeDisabled();
    fireEvent.change(ruleForm.getByLabelText("Rule name"), { target: { value: "Liability cap" } });
    fireEvent.change(ruleForm.getByLabelText("Clause type"), { target: { value: "limitation_of_liability" } });
    fireEvent.change(ruleForm.getByLabelText("Expected position"), { target: { value: "Aggregate cap of 12 months' fees." } });
    fireEvent.change(ruleForm.getByLabelText("Expected wording (optional)"), { target: { value: "twelve months" } });
    await user.selectOptions(ruleForm.getByLabelText("Severity"), "high");
    await user.click(addRule);
    await waitFor(() => expect(m.createRule).toHaveBeenCalledWith("pb1", {
      rule_name: "Liability cap", clause_type: "limitation_of_liability",
      expected_position: "Aggregate cap of 12 months' fees.", keyword_pattern: "twelve months",
      fallback_text: null, severity: "high",
    }));
    expect(await dialog.findByText("Rules (1 active)")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    const option = await screen.findByRole("option", { name: "Vendor MSA playbook (1 active rule)" });
    expect(option).toBeEnabled();
    await user.selectOptions(screen.getByRole("combobox", { name: "Tenant playbook" }), "pb1");
    expect(screen.getByTestId("tenant-playbook-compare-button")).toBeEnabled();
  });

  it("archives a playbook and a rule through the management dialog", async () => {
    const user = userEvent.setup();
    m.useCapability.mockImplementation((cap: string) => cap === "contracts:manage_rules");
    const active = playbook({ rule_count: 1, active_rule_count: 1 });
    m.listTenantPlaybooks.mockResolvedValue([active]);
    m.listAll.mockResolvedValue([active]);
    m.fetchPlaybook.mockResolvedValue({ ...active, rules: [{
      id: "r1", playbook_id: "pb1", rule_name: "Liability cap", clause_type: "limitation_of_liability",
      expected_position: "Cap.", fallback_text: null, rationale: null, keyword_pattern: null, severity: "medium",
      is_archived: false, created_at: "2026-11-29T00:00:00Z", updated_at: "2026-11-29T00:00:00Z",
    }] });
    m.updatePlaybook.mockResolvedValue({ ...active, is_archived: true, rules: [] });
    m.updateRule.mockResolvedValue({});
    renderPage();
    await openClausesTab();
    await user.click(await screen.findByRole("button", { name: "Manage playbooks" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));
    await user.click(await dialog.findByRole("button", { name: "Archive rule Liability cap" }));
    await waitFor(() => expect(m.updateRule).toHaveBeenCalledWith("pb1", "r1", { is_archived: true }));
    await user.click(dialog.getByRole("button", { name: "Archive playbook" }));
    await waitFor(() => expect(m.updatePlaybook).toHaveBeenCalledWith("pb1", { is_archived: true }));
  });

  it("shows and edits commercial terms on the overview with contracts:edit", async () => {
    m.useCapability.mockImplementation((cap: string) => cap === "contracts:edit");
    renderPage();
    expect(await screen.findByText("Vendor MSA")).toBeInTheDocument();
    expect(screen.getByText("₹12,50,000")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit commercial terms" }));
    expect(screen.getByLabelText("Status")).toHaveValue("negotiation");
    expect(screen.getByLabelText("Contract value")).toHaveValue("1250000");
  });

  it("AISH-06 (BUG-006): clarifies workspace-wide scope, switches to the contract Playbook tab, and prioritizes matching contract_type_key playbooks", async () => {
    const user = userEvent.setup();
    m.listTenantPlaybooks.mockResolvedValue([
      playbook({ id: "pb-nda", name: "NDA Only Playbook", contract_type_key: "nda", rule_count: 2, active_rule_count: 2 }),
      playbook({ id: "pb-all", name: "Universal Firm Playbook", contract_type_key: null, rule_count: 1, active_rule_count: 1 }),
      playbook({ id: "pb-match", name: "Agreement Standard", contract_type_key: "agreement", rule_count: 3, active_rule_count: 3 }),
    ]);

    renderPage();
    await openClausesTab();

    expect(screen.getByTestId("tenant-playbook-compare-scope")).toHaveTextContent(
      /Workspace-wide playbooks apply across contracts.*use the Playbook tab/i,
    );

    const select = screen.getByTestId("tenant-playbook-select") as HTMLSelectElement;
    // Mismatched contract-type playbooks are never auto-selected.
    expect(select.value).toBe("__none");

    const optgroups = Array.from(select.querySelectorAll("optgroup"));
    expect(optgroups.map((g) => g.label)).toEqual([
      "Applicable to this contract",
      "Other contract types",
    ]);
    // Matching contract type comes first, then universal "All contract types".
    expect(
      Array.from(optgroups[0].querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual([
      "Agreement Standard · Agreement (3 active rules)",
      "Universal Firm Playbook (1 active rule)",
    ]);
    expect(
      Array.from(optgroups[1].querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual([
      "NDA Only Playbook · NDA (other type, 2 active rules)",
    ]);

    // Button switches directly to the contract's own Playbook tab.
    await user.click(screen.getByTestId("switch-to-contract-playbook-tab"));
    expect(screen.getByRole("tab", { name: /Playbook/i })).toHaveAttribute(
      "data-state",
      "active",
    );
  });
});
