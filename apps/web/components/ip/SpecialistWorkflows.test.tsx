import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiRequest: mocks.api }));
vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

import { specialistRecordSchema } from "@/lib/api/ip-specialist";
import { obligationSchema, workflowKey, workflowRecordSchema } from "@/lib/api/ip-specialist-workflows";
import { ContractWork, WorkflowForm } from "./SpecialistWorkflows";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source = { document_id: id(5), document_version_id: id(6), content_sha256: "a".repeat(64), locator: "Clause 9" };
const record = specialistRecordSchema.parse({ id: id(1), docket_id: id(2), asset_id: id(3), contract_version: "OTHER-IP-2026-09-10.2",
  version: 1, lifecycle_version: 0, lifecycle_status: "draft", is_active: true, created_at: "2026-09-10T00:00:00Z",
  facts: { title: "Instrument", client_id: id(4), jurisdiction_as_supplied: "As supplied", details: {
    domain: "licensing", grantor: "Owner", grantee: "Licensee", affected_rights_as_supplied: "Work", territory: "As supplied",
  } },
});
const workflow = workflowRecordSchema.parse({ id: id(7), record_id: record.id, version: 2, lifecycle_version: 0,
  canonical_proceeding_id: null, canonical_title_interest_id: id(8), recorded_at: "2026-09-10T00:00:00Z", facts: {
    kind: "licence", title: "Reviewed licence", source_set: { id: id(9), version: 1 }, occurred_on: "2026-09-10", account: "Retained agreement",
    grantor: "Owner", grantee: "Licensee", transaction: "licence", exclusivity: "nonexclusive", rights: "Reproduction", territory: "As supplied",
    field_of_use: "Clause 1", sublicensing: "Clause 2", quality_control: "Clause 3", prosecution_control: "Clause 4", enforcement_control: "Clause 5",
    renewal_terms: "Clause 6", termination_terms: "Clause 7", notice_terms: "Clause 8", effective_from: "2026-01-01", interpretation: "reviewed", review_reason: "Reviewed clauses", status: "active",
  } });
const work = obligationSchema.parse({ id: id(10), task_id: id(11), deadline_id: id(12), due_on: "2026-10-01", kind: "notice", title: "Notice due", status: "open", source, cost_item_id: null });
const base = `/api/ip/specialist/records/${record.id}/workflows/${workflow.id}/obligations`;
const receipt = { id: id(13), obligation_id: work.id, action: "complete", occurred_on: "2026-09-10", account: "Notice delivered with retained receipt", source, cost_item_id: null, recorded_at: "2026-09-10T01:00:00Z" };

function mount(canWrite = true, options = [{ label: "Receipt / Version 1", source }]) {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={query}><ContractWork record={record} workflow={workflow} canWrite={canWrite}
    options={options} /></QueryClientProvider>);
  return query;
}

// A worker's first accessible-role query builds its ARIA lookup cold, which by
// itself measured 170-370 ms. Inside findByRole that cost is charged to the 1 s
// polling deadline and, under full-suite CPU contention, can expire it after the
// button has rendered. Poll the precise visible label, then keep the role and
// visibility assertion as a synchronous check.
async function openPerformanceHistory() {
  await screen.findByText("Performance history");
  const button = screen.getByRole("button", { name: "Performance history" });
  expect(button).toBeVisible();
  fireEvent.click(button);
}

async function fillPerformance() {
  await openPerformanceHistory();
  const form = await screen.findByRole("form", { name: "Record contract performance" });
  fireEvent.change(within(form).getByLabelText("Performance date"), { target: { value: receipt.occurred_on } });
  fireEvent.change(within(form).getByLabelText("Performance evidence account"), { target: { value: receipt.account } });
  fireEvent.change(within(form).getByLabelText("Source document version"), { target: { value: source.document_version_id } });
  fireEvent.change(within(form).getByLabelText("Page or locator"), { target: { value: source.locator } });
  return form;
}

describe("Contract obligations and performance", () => {
  beforeEach(() => {
    let completed = false;
    mocks.api.mockReset();
    mocks.api.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.endsWith("/cost-options")) return { records: [], next_cursor: null };
      if (path === base && !options?.method) return { records: [{ ...work, status: completed ? "completed" : "open" }], next_cursor: null };
      if (path === `${base}/${work.id}/performance` && options?.method === "POST") { completed = true; return receipt; }
      if (path === `${base}/${work.id}/performance`) return { records: completed ? [receipt] : [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
  });

  it("completes an obligation, reloads its status and shows exact retained performance without an alert", async () => {
    mount();
    const form = await fillPerformance();
    fireEvent.submit(form);
    expect(await screen.findByText("01-10-2026 / Completed")).toBeVisible();
    expect(within(screen.getByRole("list", { name: "Performance evidence" })).getByText(receipt.account)).toBeVisible();
    expect(screen.queryByRole("form", { name: "Record contract performance" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledWith(`${base}/${work.id}/performance`, expect.objectContaining({ method: "POST",
      body: { action: "complete", occurred_on: receipt.occurred_on, account: receipt.account, source, replacement_cost_item_id: null, expected_lifecycle_version: 0, expected_status: "open" },
    }));
  });

  it("B4-ADJ-22 says where to add evidence instead of an enabled empty source select", async () => {
    mount(true, []);
    await openPerformanceHistory();
    const form = await screen.findByRole("form", { name: "Record contract performance" });
    const version = within(form).getByLabelText("Source document version");
    expect(version).toBeDisabled();
    expect(version).toHaveAccessibleDescription("No retained evidence on this record yet. Upload it on the Evidence tab first.");
    expect(within(form).getByRole("button", { name: "Record performance" })).toBeDisabled();
    const obligation = screen.getByRole("form", { name: "Contractual obligation" });
    expect(within(obligation).getByLabelText("Source document version")).toBeDisabled();
    expect(within(obligation).getByRole("button", { name: "Create obligation" })).toBeDisabled();
  });

  it("retains rejected performance inputs and unchanged evidence", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => options?.method === "POST" ? Promise.reject(new Error("Contract source retired")) : original(path, options));
    mount();
    fireEvent.submit(await fillPerformance());
    expect(await screen.findByRole("alert")).toHaveTextContent("Contract source retired");
    expect(screen.getByLabelText("Performance evidence account")).toHaveValue(receipt.account);
    expect(screen.getByText("01-10-2026 / Open")).toBeVisible();
    expect(screen.getByText("No performance evidence recorded.")).toBeVisible();
    expect(screen.queryByText("Performance evidence retained.")).not.toBeInTheDocument();
  });

  it("does not offer creation before authoritative discovery or after discovery fails", async () => {
    let reject!: (error: Error) => void;
    mocks.api.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
    mount();
    expect(screen.queryByRole("button", { name: "Create obligation" })).not.toBeInTheDocument();
    await waitFor(() => expect(reject).toBeDefined());
    reject(new Error("Obligation access unavailable"));
    expect(await screen.findByText("Could not load obligations")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Create obligation" })).not.toBeInTheDocument();
  });

  it("retains read-only history without exposing operational commands on a terminal parent", async () => {
    mount(false);
    await openPerformanceHistory();
    expect(await screen.findByText("No performance evidence recorded.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Record performance" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create obligation" })).not.toBeInTheDocument();
  });

  it("records sourced nonbillable cost evidence without a client-invented identifier", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => path.endsWith("/cost-evidence") && options?.method === "POST"
      ? Promise.resolve({ id: id(14), description: "Receipt amount" }) : original(path, options));
    mount();
    const summary = await screen.findByText("Nonbillable cost evidence");
    fireEvent.click(summary);
    const form = screen.getByRole("form", { name: "Record cost evidence" });
    fireEvent.change(within(form).getByLabelText("Amount in minor currency units"), { target: { value: "25000" } });
    fireEvent.change(within(form).getByLabelText("Currency code"), { target: { value: "inr" } });
    fireEvent.change(within(form).getByLabelText("Cost description"), { target: { value: "Receipt amount" } });
    fireEvent.change(within(form).getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.change(within(form).getByLabelText("Page or locator"), { target: { value: source.locator } });
    fireEvent.submit(form);
    expect(await screen.findByText("Cost evidence retained.")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledWith(base.replace(/\/obligations$/, "/cost-evidence"), expect.objectContaining({ body: {
      description: "Receipt amount", amount_minor: 25000, currency: "INR", cost_nature: "actual", source, expected_lifecycle_version: 0,
    } }));
  });

  it("B4-ADJ-22 keeps a source set from being created without retained evidence", async () => {
    const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={query}><WorkflowForm record={record} kind="source_set" options={[]}
      onSaved={vi.fn()} onCancel={vi.fn()} /></QueryClientProvider>);
    const version = screen.getByLabelText("Source document version");
    expect(version).toBeDisabled();
    expect(version).toHaveAccessibleDescription(/Upload it on the Evidence tab first/);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Retained instrument" } });
    expect(screen.getByRole("button", { name: "Create workflow" })).toBeDisabled();
  });

  it("pages reference choices independently, preserves edits and explicitly selects the exact new source revision", async () => {
    const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const sourceSet = workflowRecordSchema.parse({ id: id(9), record_id: record.id, version: 2, lifecycle_version: 0,
      canonical_proceeding_id: null, canonical_title_interest_id: null, recorded_at: "2026-09-10T00:00:00Z",
      facts: { kind: "source_set", purpose: "instrument", title: "Older retained instrument", members: [{ role: "Agreement", source }] } });
    query.setQueryData([...workflowKey(record.id), "list", undefined], { records: Array.from({ length: 10 }, (_, n) => ({
      ...sourceSet, id: id(20 + n), facts: { ...sourceSet.facts, purpose: "proceeding_evidence", title: `Proceeding ${n}` },
    })), next_cursor: id(29) });
    const onSaved = vi.fn();
    mocks.api.mockImplementation(async (path, options) => {
      if (path.endsWith(`?limit=10&cursor=${id(29)}`)) return { records: [sourceSet], next_cursor: null };
      if (path.endsWith("/revisions") && options?.method === "POST") return { ...workflow, version: 3, facts: options.body.facts };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<QueryClientProvider client={query}><WorkflowForm record={record} kind="licence" initial={workflow} options={[]}
      onSaved={onSaved} onCancel={vi.fn()} /></QueryClientProvider>);
    expect(mocks.api).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsaved revised licence" } });
    fireEvent.change(screen.getByLabelText("Revision reason"), { target: { value: "Replace with retained amendment" } });
    fireEvent.click(screen.getByRole("button", { name: "Next reference page" }));
    expect(await screen.findByRole("option", { name: "Older retained instrument / Version 2" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Unsaved revised licence");
    expect(screen.getByLabelText("Source set")).toHaveValue(`${id(9)}:1`);
    expect(screen.getByRole("option", { name: "Retained source set / Version 1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Source set"), { target: { value: `${id(9)}:2` } });
    fireEvent.click(screen.getByRole("button", { name: "First reference page" }));
    expect(screen.getByLabelText("Source set")).toHaveValue(`${id(9)}:2`);
    expect(screen.getByLabelText("Title")).toHaveValue("Unsaved revised licence");
    fireEvent.submit(screen.getByRole("form", { name: "Revise domain workflow" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(onSaved.mock.calls[0][0]).toEqual(expect.objectContaining({ version: 3,
      facts: expect.objectContaining({ title: "Unsaved revised licence", source_set: { id: id(9), version: 2 } }),
    }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.api.mock.calls.filter(([, options]) => !options?.method)).toHaveLength(1);
  });

  it("retains edits and permits cancellation when independent reference discovery fails", async () => {
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    query.setQueryData([...workflowKey(record.id), "list", undefined], { records: [], next_cursor: id(29) });
    const cancel = vi.fn();
    mocks.api.mockRejectedValue(new Error("Reference access was revoked"));
    render(<QueryClientProvider client={query}><WorkflowForm record={record} kind="licence" initial={workflow} options={[]}
      onSaved={vi.fn()} onCancel={cancel} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Retained local edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Next reference page" }));
    expect(await screen.findByText("Could not load reference choices")).toBeVisible();
    expect(screen.getByLabelText("Title")).toHaveValue("Retained local edit");
    expect(screen.getByRole("button", { name: "Save revision" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Revise domain workflow" }));
    expect(mocks.api.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("renders SpecialistWorkflows shell, creates source sets with members, switches versions, paginates, creates obligations, and voids cost evidence", async () => {
    const { SpecialistWorkflows } = await import("./SpecialistWorkflows");
    const doc = {
      id: source.document_id,
      docket_id: record.docket_id,
      title: "Receipt",
      retirement: null,
      links: [{ target_type: "docket", target_id: record.docket_id }],
      versions: [{ id: source.document_version_id, version: 1, sha256_hex: source.content_sha256, state: "active" }],
    };
    const closedWorkflow = workflowRecordSchema.parse({
      ...workflow,
      id: id(88),
      facts: { ...workflow.facts, status: "terminated", termination_on: "2026-09-10", title: "Terminated licence" },
    });
    mocks.api.mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith(`/api/ip/documents?docket_id=`)) return { items: [doc], total: 1 };
      if (path === `/api/ip/specialist/records/${record.id}/workflows/${closedWorkflow.id}/versions/1`) return { ...closedWorkflow, version: 1 };
      if (path.endsWith("/workflows") && options?.method === "POST") return workflow;
      if (path.includes("/workflows?") || path.endsWith("/workflows")) {
        return { records: [closedWorkflow], next_cursor: path.includes("cursor=") ? null : id(91) };
      }
      if (path.includes("/cost-options")) {
        return {
          records: [{ id: id(40), description: "Official filing fee" }],
          next_cursor: path.includes("cursor=") ? null : id(92),
        };
      }
      if (path.endsWith("/cost-evidence") && options?.method === "POST") return { id: id(41), description: "Voided" };
      if (path.includes("/cost-evidence/") && path.endsWith("/void") && options?.method === "POST") {
        return { id: id(40), description: "Official filing fee" };
      }
      if (path.includes("/obligations") && !path.includes("/performance") && options?.method === "POST") return work;
      if (path.includes("/obligations") && !path.includes("/performance")) {
        return { records: [work], next_cursor: path.includes("cursor=") ? null : id(93) };
      }
      if (path.includes("/performance")) {
        return { records: [receipt], next_cursor: path.includes("cursor=") ? null : id(94) };
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    const onEvidence = vi.fn();
    const q = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const view = render(
      <QueryClientProvider client={q}>
        <SpecialistWorkflows record={record} canWrite onEvidence={onEvidence} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Terminated licence")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
    expect(onEvidence).toHaveBeenCalledOnce();

    // Open terminated workflow (renders read-only WorkflowFactsView) & switch historical version
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(await screen.findByText("Retained agreement")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Version"), { target: { value: "1" } });
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(`/api/ip/specialist/records/${record.id}/workflows/${closedWorkflow.id}/versions/1`, expect.any(Object)),
    );

    // Paginate workflows list
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "First page" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "First page" }));

    // Create new source_set workflow: add/remove member, toggle confidentiality & publication fields
    fireEvent.click(screen.getByRole("button", { name: "New workflow" }));
    fireEvent.change(await screen.findByLabelText("Purpose"), { target: { value: "proceeding_evidence" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Exhibit A" } });
    fireEvent.change(screen.getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.change(screen.getByLabelText("Page or locator"), { target: { value: "Page 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add source member" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove member 2" }));
    fireEvent.change(screen.getByLabelText("Confidentiality"), { target: { value: "publication_authorized" } });
    fireEvent.change(screen.getByLabelText("Publication instruction"), { target: { value: "Publish after filing" } });
    fireEvent.change(screen.getByLabelText("Publication on as supplied"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    view.unmount();

    // ContractWork: create obligation, paginate obligations/performance/cost-options, void cost evidence
    mount();
    await screen.findByText("Notice due");
    fireEvent.click(screen.getByRole("button", { name: "Next obligations" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "First obligations" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "First obligations" }));

    await openPerformanceHistory();
    await screen.findByText(receipt.account);
    fireEvent.click(screen.getByRole("button", { name: "Next evidence" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "First evidence" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "First evidence" }));

    const obForm = screen.getByRole("form", { name: "Contractual obligation" });
    fireEvent.change(within(obForm).getByLabelText("Kind"), { target: { value: "royalty" } });
    fireEvent.change(within(obForm).getByLabelText("Title"), { target: { value: "Q3 royalty statement" } });
    fireEvent.change(within(obForm).getByLabelText("Contractual due date as supplied"), { target: { value: "2026-10-15" } });
    fireEvent.change(within(obForm).getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.change(within(obForm).getByLabelText("Page or locator"), { target: { value: "Clause 4" } });
    fireEvent.click(within(obForm).getByRole("button", { name: "obligation: next cost options" }));
    await waitFor(() => expect(within(obForm).getByRole("button", { name: "obligation: first cost options" })).toBeEnabled());
    fireEvent.click(within(obForm).getByRole("button", { name: "obligation: first cost options" }));
    fireEvent.change(within(obForm).getByLabelText("Cost evidence"), { target: { value: id(40) } });
    fireEvent.submit(obForm);
    expect(await screen.findByText(/Contractual task and calendar obligation saved/i)).toBeVisible();

    // Void cost evidence
    fireEvent.click(screen.getByText("Nonbillable cost evidence"));
    const costForm = screen.getByRole("form", { name: "Record cost evidence" });
    fireEvent.change(within(costForm).getByLabelText("Action"), { target: { value: "void" } });
    fireEvent.change(within(costForm).getByLabelText("Void reason"), { target: { value: "Duplicate entry" } });
    fireEvent.change(within(costForm).getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.change(within(costForm).getByLabelText("Page or locator"), { target: { value: "Receipt 2" } });
    // Submit without selecting cost item triggers validation error
    fireEvent.submit(costForm);
    expect(await screen.findByText(/Select the cost evidence to void/i)).toBeVisible();
    await waitFor(() => expect(within(costForm).getByLabelText("Cost evidence")).toBeEnabled());
    fireEvent.change(within(costForm).getByLabelText("Cost evidence"), { target: { value: id(40) } });
    fireEvent.submit(costForm);
    expect(await screen.findByText("Cost evidence retained.")).toBeVisible();
  });

  it("supports design variant parent, rights_claim competing claims, and licence review issues in WorkflowForm", async () => {
    const designRec = specialistRecordSchema.parse({
      ...record,
      facts: {
        title: "Lamp design",
        client_id: id(4),
        jurisdiction_as_supplied: "IN",
        details: { domain: "design", applicant: "Owner", article: "Lamp", classification_as_supplied: null, novelty_statement: null, representation_description: null, publication_instruction: "unknown" },
      },
    });
    const otherDesign = workflowRecordSchema.parse({
      id: id(60), record_id: designRec.id, version: 1, lifecycle_version: 0,
      canonical_proceeding_id: null, canonical_title_interest_id: null, recorded_at: "2026-09-10T00:00:00Z",
      facts: { kind: "design_application", title: "Base lamp", source_set: { id: id(9), version: 1 }, occurred_on: "2026-09-01", account: "Filed", registry: "IP India", jurisdiction: "IN", identifier_as_supplied: "DES-2026-1", stage: "filed", publication: "not_recorded", period_action: "none" },
    });
    const otherClaim = workflowRecordSchema.parse({
      id: id(61), record_id: designRec.id, version: 1, lifecycle_version: 0,
      canonical_proceeding_id: null, canonical_title_interest_id: null, recorded_at: "2026-09-10T00:00:00Z",
      facts: { kind: "rights_claim", title: "Prior claim", source_set: { id: id(9), version: 1 }, occurred_on: "2026-09-01", account: "Claimed", claimant: "Other Co", interest: "ownership", rights: "All", territory: "IN", effective_from: "2026-01-01", review: "unreviewed" },
    });
    const q = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    q.setQueryData([...workflowKey(designRec.id), "list", undefined], { records: [otherDesign, otherClaim], next_cursor: null });
    const opts = [{ label: "Doc / Version 1", source }];

    // Design application with variant parent
    const r1 = render(<QueryClientProvider client={q}><WorkflowForm record={designRec} kind="design_application" options={opts} onSaved={vi.fn()} onCancel={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText("Variant parent"), { target: { value: otherDesign.id } });
    expect(screen.getByLabelText("Source document version")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.change(screen.getByLabelText("Variant parent"), { target: { value: "" } });
    r1.unmount();

    // Rights claim with predecessor & competing claim toggle
    const r2 = render(<QueryClientProvider client={q}><WorkflowForm record={designRec} kind="rights_claim" options={opts} onSaved={vi.fn()} onCancel={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText("Predecessor claim"), { target: { value: otherClaim.id } });
    const comp = screen.getByLabelText("Prior claim");
    fireEvent.click(comp);
    expect(comp).toBeChecked();
    fireEvent.click(comp);
    expect(comp).not.toBeChecked();
    r2.unmount();

    // Licence with review issues add/edit/remove
    q.setQueryData([...workflowKey(record.id), "list", undefined], { records: [], next_cursor: null });
    render(<QueryClientProvider client={q}><WorkflowForm record={record} kind="licence" options={opts} onSaved={vi.fn()} onCancel={vi.fn()} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Add review issue" }));
    fireEvent.change(screen.getByLabelText("Clause"), { target: { value: "Clause 12" } });
    fireEvent.change(screen.getByLabelText("Source document version"), { target: { value: source.document_version_id } });
    fireEvent.click(screen.getByRole("button", { name: "Remove issue 1" }));
    expect(screen.queryByLabelText("Clause")).not.toBeInTheDocument();
  });
});

