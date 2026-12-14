import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EXTRACTED_CLAUSE_TYPES, TenantPlaybookManager } from "./TenantPlaybookManager";
import type { TenantPlaybookDetail, TenantPlaybookRule } from "@/lib/api/contracts";

const mocks = vi.hoisted(() => ({
  listAll: vi.fn(),
  fetchPlaybook: vi.fn(),
  createPlaybook: vi.fn(),
  updatePlaybook: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/contracts", () => ({
  listAllTenantPlaybooks: mocks.listAll,
  fetchTenantPlaybook: mocks.fetchPlaybook,
  createTenantPlaybook: mocks.createPlaybook,
  updateTenantPlaybook: mocks.updatePlaybook,
  createTenantPlaybookRule: mocks.createRule,
  updateTenantPlaybookRule: mocks.updateRule,
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

function makeRule(overrides: Partial<TenantPlaybookRule> = {}): TenantPlaybookRule {
  return {
    id: "r1",
    playbook_id: "pb1",
    rule_name: "Liability cap",
    clause_type: "limitation_of_liability",
    expected_position: "Aggregate liability capped at 12 months' fees.",
    fallback_text: "Cap at 24 months' fees.",
    rationale: null,
    keyword_pattern: "twelve months",
    severity: "high",
    is_archived: false,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function makeDetail(rules: TenantPlaybookRule[] = []): TenantPlaybookDetail {
  return {
    id: "pb1",
    name: "Standard MSA Playbook",
    description: "Preferred Indian commercial positions.",
    is_archived: false,
    rule_count: rules.length,
    active_rule_count: rules.filter((r) => !r.is_archived).length,
    updated_at: "2026-12-01T00:00:00Z",
    rules,
  };
}

function renderManager() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TenantPlaybookManager />
    </QueryClientProvider>,
  );
}

describe("TenantPlaybookManager (BUG-052, BUG-053, BUG-054, BUG-056, BUG-061)", { timeout: 20_000 }, () => {
  beforeEach(() => {
    Object.values(mocks).forEach((fn) => fn.mockReset());
  });

  it("enforces field-specific validation on Playbook and Rule forms (BUG-052)", async () => {
    const user = userEvent.setup();
    mocks.listAll.mockResolvedValue([]);
    renderManager();

    await user.click(screen.getByTestId("tenant-playbook-manage"));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));
    const createForm = within(await dialog.findByRole("form", { name: "New playbook" }));

    // Numeric-only and symbol-only playbook name & description are rejected with inline errors
    fireEvent.change(createForm.getByLabelText("Playbook name"), { target: { value: "13232323231132" } });
    fireEvent.change(createForm.getByLabelText("Description (optional)"), { target: { value: "@@@@####" } });
    expect(createForm.getByText(/Playbook name must contain letters/i)).toBeInTheDocument();
    expect(createForm.getByText(/Description must contain letters/i)).toBeInTheDocument();
    expect(createForm.getByRole("button", { name: "Create playbook" })).toBeDisabled();
    expect(mocks.createPlaybook).not.toHaveBeenCalled();

    // Valid name with numbers and punctuation passes
    const detail = makeDetail([]);
    mocks.createPlaybook.mockResolvedValue(detail);
    mocks.listAll.mockResolvedValue([detail]);
    mocks.fetchPlaybook.mockResolvedValue(detail);

    fireEvent.change(createForm.getByLabelText("Playbook name"), { target: { value: "MSA Playbook 2026" } });
    fireEvent.change(createForm.getByLabelText("Description (optional)"), {
      target: { value: "Requires 30 days' written notice." },
    });
    expect(createForm.getByRole("button", { name: "Create playbook" })).toBeEnabled();
    await user.click(createForm.getByRole("button", { name: "Create playbook" }));

    const addRuleForm = within(await dialog.findByRole("form", { name: "Add rule" }));

    // BUG-053: Expected wording is a multi-line textarea with resize-y
    const wordingField = addRuleForm.getByLabelText("Expected wording (optional)");
    expect(wordingField.tagName).toBe("TEXTAREA");
    expect(wordingField).toHaveAttribute("rows", "3");
    expect(wordingField).toHaveClass("resize-y");

    // BUG-054: Clause type is a styled white-background <select> with no <datalist>
    const clauseTypeSelect = addRuleForm.getByLabelText("Clause type");
    expect(clauseTypeSelect.tagName).toBe("SELECT");
    expect(clauseTypeSelect).toHaveClass("bg-white");
    expect(document.querySelector("datalist")).toBeNull();
    const optionValues = Array.from(clauseTypeSelect.querySelectorAll("option"))
      .map((opt) => opt.getAttribute("value"))
      .filter(Boolean);
    expect(optionValues).toEqual([...EXTRACTED_CLAUSE_TYPES]);

    // Invalid rule fields show specific inline errors and keep submit disabled
    fireEvent.change(addRuleForm.getByLabelText("Rule name"), { target: { value: "999999" } });
    fireEvent.change(addRuleForm.getByLabelText("Expected position"), { target: { value: "@@@@###" } });
    fireEvent.change(wordingField, { target: { value: "123456" } });
    fireEvent.change(addRuleForm.getByLabelText("Fallback position (optional)"), { target: { value: "$$$$" } });

    expect(addRuleForm.getByText(/Rule name must contain letters/i)).toBeInTheDocument();
    expect(addRuleForm.getByText(/Expected position must contain letters/i)).toBeInTheDocument();
    expect(addRuleForm.getByText(/Expected wording must contain letters/i)).toBeInTheDocument();
    expect(addRuleForm.getByText(/Fallback position must contain letters/i)).toBeInTheDocument();
    expect(addRuleForm.getByRole("button", { name: "Add rule" })).toBeDisabled();
    expect(mocks.createRule).not.toHaveBeenCalled();
  });

  it("supports inline editing of existing active rules (BUG-056)", async () => {
    const user = userEvent.setup();
    const activeRule = makeRule({
      id: "r-active",
      rule_name: "Notice period",
      clause_type: "termination",
      expected_position: "60 days' prior written notice.",
      keyword_pattern: "60 days",
      fallback_text: "30 days' prior written notice.",
      severity: "medium",
    });
    const archivedRule = makeRule({
      id: "r-archived",
      rule_name: "Old archived rule",
      is_archived: true,
      severity: "low",
    });
    const detail = makeDetail([activeRule, archivedRule]);
    mocks.listAll.mockResolvedValue([detail]);
    mocks.fetchPlaybook.mockResolvedValue(detail);
    mocks.updateRule.mockResolvedValue({
      ...activeRule,
      rule_name: "Updated notice period",
      clause_type: "notices",
      severity: "high",
    });

    renderManager();
    await user.click(screen.getByTestId("tenant-playbook-manage"));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));

    // Active rule has Edit + Archive; archived rule only has Restore (no Edit)
    expect(await dialog.findByRole("button", { name: "Edit rule Notice period" })).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "Edit rule Old archived rule" })).toBeNull();

    await user.click(dialog.getByRole("button", { name: "Edit rule Notice period" }));
    const editForm = within(await dialog.findByRole("form", { name: "Edit rule" }));
    expect(editForm.getByLabelText("Rule name")).toHaveValue("Notice period");
    expect(editForm.getByLabelText("Clause type")).toHaveValue("termination");
    expect(editForm.getByLabelText("Expected wording (optional)")).toHaveValue("60 days");
    expect(editForm.getByLabelText("Fallback position (optional)")).toHaveValue("30 days' prior written notice.");
    expect(editForm.getByLabelText("Severity")).toHaveValue("medium");

    fireEvent.change(editForm.getByLabelText("Rule name"), { target: { value: "Updated notice period" } });
    fireEvent.change(editForm.getByLabelText("Clause type"), { target: { value: "notices" } });
    fireEvent.change(editForm.getByLabelText("Expected wording (optional)"), { target: { value: "registered post" } });
    await user.selectOptions(editForm.getByLabelText("Severity"), "high");

    await user.click(editForm.getByRole("button", { name: "Save rule" }));
    await waitFor(() =>
      expect(mocks.updateRule).toHaveBeenCalledWith("pb1", "r-active", {
        rule_name: "Updated notice period",
        clause_type: "notices",
        expected_position: "60 days' prior written notice.",
        keyword_pattern: "registered post",
        fallback_text: "30 days' prior written notice.",
        severity: "high",
      }),
    );
  });

  it("sorts rules High -> Medium -> Low inside a bounded hidden-scrollbar container (BUG-061)", async () => {
    const user = userEvent.setup();
    const rules: TenantPlaybookRule[] = [
      makeRule({ id: "r1", rule_name: "Low rule A", severity: "low", created_at: "2026-12-01T00:01:00Z" }),
      makeRule({ id: "r2", rule_name: "Medium rule A", severity: "medium", created_at: "2026-12-01T00:02:00Z" }),
      makeRule({ id: "r3", rule_name: "High rule A", severity: "high", created_at: "2026-12-01T00:03:00Z" }),
      makeRule({ id: "r4", rule_name: "Low rule B", severity: "low", created_at: "2026-12-01T00:04:00Z" }),
      makeRule({ id: "r5", rule_name: "High rule B", severity: "high", created_at: "2026-12-01T00:05:00Z" }),
      makeRule({ id: "r6", rule_name: "Medium rule B", severity: "medium", created_at: "2026-12-01T00:06:00Z" }),
    ];
    const detail = makeDetail(rules);
    mocks.listAll.mockResolvedValue([detail]);
    mocks.fetchPlaybook.mockResolvedValue(detail);

    renderManager();
    await user.click(screen.getByTestId("tenant-playbook-manage"));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));

    const list = await dialog.findByTestId("tenant-playbook-rules-list");
    expect(list).toHaveClass("max-h-[26rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");

    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(6);
    expect(items.map((el) => el.textContent)).toEqual([
      expect.stringContaining("High rule A"),
      expect.stringContaining("High rule B"),
      expect.stringContaining("Medium rule A"),
      expect.stringContaining("Medium rule B"),
      expect.stringContaining("Low rule A"),
      expect.stringContaining("Low rule B"),
    ]);
  });

  it("AISH-06 (BUG-006): explains workspace-wide scope, shows contract-type badges, and supports scoping playbooks by contract type", async () => {
    const user = userEvent.setup();
    const generalPb = { ...makeDetail([]), id: "pb-all", name: "Firm General Playbook", contract_type_key: null };
    const ndaPb = { ...makeDetail([]), id: "pb-nda", name: "Mutual NDA Standard", contract_type_key: "nda" };
    mocks.listAll.mockResolvedValue([generalPb, ndaPb]);
    mocks.fetchPlaybook.mockResolvedValue(generalPb);
    mocks.createPlaybook.mockResolvedValue({ ...ndaPb, id: "pb-created", name: "Employment Playbook", contract_type_key: "employment" });
    mocks.updatePlaybook.mockResolvedValue({ ...generalPb, contract_type_key: "lease", updated_at: "2026-12-02T00:00:00Z" });

    renderManager();
    await user.click(screen.getByTestId("tenant-playbook-manage"));
    const dialog = within(await screen.findByRole("dialog", { name: "Tenant contract playbooks" }));

    expect(dialog.getByTestId("tenant-playbook-scope-banner")).toHaveTextContent(
      /Workspace-wide playbooks are shared across contracts in your firm/i,
    );
    expect(await dialog.findByTestId("tenant-playbook-scope-pb-all")).toHaveTextContent("All contract types");
    expect(dialog.getByTestId("tenant-playbook-scope-pb-nda")).toHaveTextContent("NDA");

    // Edit existing playbook's contract_type_key
    const editForm = within(await dialog.findByRole("form", { name: "Playbook details" }));
    await user.selectOptions(editForm.getByLabelText("Contract type"), "lease");
    await user.click(editForm.getByRole("button", { name: "Save playbook" }));
    await waitFor(() =>
      expect(mocks.updatePlaybook).toHaveBeenCalledWith("pb-all", { contract_type_key: "lease" }),
    );

    // Create a new playbook scoped to a specific contract type
    await user.click(dialog.getByRole("button", { name: /New playbook/i }));
    const createForm = within(await dialog.findByRole("form", { name: "New playbook" }));
    fireEvent.change(createForm.getByLabelText("Playbook name"), { target: { value: "Employment Playbook" } });
    await user.selectOptions(createForm.getByLabelText("Contract type (optional)"), "employment");
    await user.click(createForm.getByRole("button", { name: "Create playbook" }));
    await waitFor(() =>
      expect(mocks.createPlaybook).toHaveBeenCalledWith({
        name: "Employment Playbook",
        description: null,
        contract_type_key: "employment",
      }),
    );
  });
});
