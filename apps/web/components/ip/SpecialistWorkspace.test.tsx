import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn(), push: vi.fn(), capability: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiRequest: mocks.api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/capabilities", () => ({ useCapability: mocks.capability }));

import { specialistRecordSchema, type SpecialistContract } from "@/lib/api/ip-specialist";
import { SpecialistDetail, SpecialistForm, SpecialistIndex } from "./SpecialistWorkspace";

const id = "10000000-0000-4000-8000-000000000001";
const clientId = "10000000-0000-4000-8000-000000000002";
const record = specialistRecordSchema.parse({ id, docket_id: "10000000-0000-4000-8000-000000000003",
  asset_id: "10000000-0000-4000-8000-000000000004", contract_version: "OTHER-IP-2026-09-09.1",
  version: 1, lifecycle_version: 0, lifecycle_status: "draft", is_active: true, created_at: "2026-09-09T00:00:00Z",
  facts: { title: "Lamp representation", client_id: clientId, jurisdiction_as_supplied: "India as supplied",
    details: { domain: "design", applicant: "Client applicant", article: "Lamp casing",
      classification_as_supplied: null, novelty_statement: null, representation_description: null, publication_instruction: "unknown" } } });
const contract: SpecialistContract = { domain: "design", label: "Designs", contract_version: "OTHER-IP-2026-09-09.1",
  contract_path: "docs/ip-implementation/child-prds/design-2026-09-09.md", child_prd_sha256: "a".repeat(64),
  intake_available: true, blockers: ["release_evidence_missing"], observation_kinds: ["representation_set"],
  fields: [{ key: "applicant", label: "Applicant", kind: "text", required: true, max_length: 500, options: [] },
    { key: "article", label: "Article", kind: "text", required: true, max_length: 500, options: [] }] };

function mount(component: React.ReactNode) {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={query}>{component}</QueryClientProvider>);
  return query;
}

describe("Specialist IP typed intake", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.capability.mockReturnValue(true);
    mocks.api.mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
      if (path === "/api/ip/specialist/contracts") return [contract];
      if (path === "/api/clients/") return { clients: [{ id: clientId, name: "Client applicant", is_active: true }] };
      if (path.startsWith("/api/ip/specialist/records?")) return { records: [{ id, domain: "design", title: record.facts.title, version: 1, lifecycle_status: "draft" }], next_cursor: null };
      if (path.endsWith("/corrections") && options?.method === "POST") return { ...record, version: 2, facts: (options.body as { facts: unknown }).facts };
      if (path === `/api/ip/specialist/records/${id}`) return record;
      if (path === "/api/ip/specialist/records" && options?.method === "POST") return { ...record, facts: options.body };
      throw new Error(`Unexpected request: ${path}`);
    });
  });

  it("creates through the canonical nested schema and navigates without error feedback", async () => {
    mount(<SpecialistIndex />);
    await waitFor(() => expect(screen.getByRole("button", { name: "New intake" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "New intake" }));
    await screen.findByRole("option", { name: "Client applicant" });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New design" } });
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: clientId } });
    fireEvent.change(screen.getByLabelText("Jurisdiction as supplied"), { target: { value: "India" } });
    fireEvent.change(screen.getByLabelText("Applicant"), { target: { value: "Applicant" } });
    fireEvent.change(screen.getByLabelText("Article"), { target: { value: "Casing" } });
    fireEvent.click(screen.getByRole("button", { name: "Save intake" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`/app/ip/specialist/${id}`));
    expect(mocks.api).toHaveBeenCalledWith("/api/ip/specialist/records", expect.objectContaining({ method: "POST", body: expect.objectContaining({
      title: "New design", client_id: clientId, details: expect.objectContaining({ domain: "design", applicant: "Applicant", article: "Casing" }),
    }) }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("BUG-015 offers only active clients and says where to add one when none is active", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => path === "/api/clients/"
      ? Promise.resolve({ clients: [{ id: "old", name: "Former client", is_active: false }] })
      : original(path, options));
    mount(<SpecialistIndex />);
    await waitFor(() => expect(screen.getByRole("button", { name: "New intake" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "New intake" }));
    const client = await screen.findByLabelText("Client");
    await waitFor(() => expect(client).toBeDisabled());
    expect(screen.queryByRole("option", { name: "Former client" })).not.toBeInTheDocument();
    expect(client).toHaveAccessibleDescription(/belongs to an active client/);
    expect(screen.getByRole("link", { name: "Add or reactivate one in Clients" })).toHaveAttribute("href", "/app/clients");
  });

  it("BUG-015 says the client list is loading while the intake form waits for it", async () => {
    const original = mocks.api.getMockImplementation()!;
    let release: (value: unknown) => void = () => undefined;
    mocks.api.mockImplementation((path, options) => path === "/api/clients/"
      ? new Promise((resolve) => { release = resolve; })
      : original(path, options));
    mount(<SpecialistIndex />);
    await waitFor(() => expect(screen.getByRole("button", { name: "New intake" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "New intake" }));
    const client = await screen.findByLabelText("Client");
    expect(client).toBeDisabled();
    expect(screen.getByRole("option", { name: "Loading clients…" })).toBeInTheDocument();
    release({ clients: [{ id: clientId, name: "Client applicant", is_active: true }] });
    await waitFor(() => expect(client).toBeEnabled());
    expect(screen.getByRole("option", { name: "Select a client" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Client applicant" })).toBeInTheDocument();
  });

  it("keeps unavailable intake disabled without hiding retained records", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => path === "/api/ip/specialist/contracts" ? Promise.resolve([{ ...contract, intake_available: false }]) : original(path, options));
    mount(<SpecialistIndex />);
    expect(await screen.findByRole("link", { name: "Lamp representation" })).toBeVisible();
    expect(screen.getByRole("button", { name: "New intake" })).toBeDisabled();
    expect(screen.getByText("Intake unavailable")).toBeVisible();
  });

  it("renders boolean contract fields as labelled, shrink-resistant controls", async () => {
    const booleanContract = { ...contract, domain: "copyright" as const,
      fields: [...contract.fields, { key: "ownership_disputed", label: "Ownership disputed", kind: "boolean" as const,
        required: false, max_length: null, options: [] }] };
    mount(<SpecialistForm contract={booleanContract} onSaved={vi.fn()} onCancel={vi.fn()} />);
    const checkbox = await screen.findByRole("checkbox", { name: "Ownership disputed" });
    expect(checkbox).toHaveClass("h-4", "w-4", "shrink-0");
    expect(checkbox.closest("label")).toHaveTextContent("Ownership disputed");
  });

  it("waits for authoritative hydration and freezes the edit concurrency token across a background read", async () => {
    let resolve!: (value: unknown) => void;
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => path === `/api/ip/specialist/records/${id}` ? new Promise((done) => { resolve = done; }) : original(path, options));
    const query = mount(<SpecialistDetail recordId={id} />);
    expect(screen.queryByRole("button", { name: "Correct intake" })).not.toBeInTheDocument();
    await waitFor(() => expect(resolve).toBeDefined());
    resolve(record);
    fireEvent.click(await screen.findByRole("button", { name: "Correct intake" }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsaved transcription" } });
    query.setQueryData(["ip", "specialist-record", id], { ...record, version: 2, facts: { ...record.facts, title: "Concurrent title" } });
    await screen.findByRole("heading", { name: "Concurrent title" });
    expect(screen.getByLabelText("Title")).toHaveValue("Unsaved transcription");
    fireEvent.change(screen.getByLabelText("Correction reason"), { target: { value: "Correct transcription" } });
    fireEvent.click(screen.getByRole("button", { name: "Save intake" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(`/api/ip/specialist/records/${id}/corrections`, expect.objectContaining({
      body: expect.objectContaining({ expected_version: 1, expected_lifecycle_version: 0, facts: expect.objectContaining({ title: "Unsaved transcription" }) }),
    })));
  });

  it("B4-ADJ-22 disables empty evidence choices with the in-product path", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith("/api/ip/documents?docket_id=")) return Promise.resolve({ items: [], total: 0 });
      if (path === "/api/ip/document-taxonomy") return Promise.resolve({ taxonomy_version: "v1", entries: [{ key: "old", label: "Retired", is_active: false, version: 1 }] });
      if (path.includes("/observations?")) return Promise.resolve({ observations: [], next_cursor: null });
      return original(path, options);
    });
    mount(<SpecialistDetail recordId={id} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Evidence" }));
    const type = await screen.findByLabelText("Document type");
    await waitFor(() => expect(type).toHaveAccessibleDescription(/No document type is active/));
    expect(type).toBeDisabled();
    const sourceVersion = await screen.findByLabelText("Source version");
    await waitFor(() => expect(sourceVersion).toBeDisabled());
    expect(sourceVersion).toHaveAccessibleDescription("No retained source version on this record yet. Upload the evidence above first.");
    expect(screen.getByRole("button", { name: "Record observation" })).toBeDisabled();
  });

  it("preserves rejected edits and displays the failure", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path, options) => path.endsWith("/corrections") ? Promise.reject(new Error("Source access changed")) : original(path, options));
    mount(<SpecialistDetail recordId={id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Correct intake" }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Retained draft" } });
    fireEvent.change(screen.getByLabelText("Correction reason"), { target: { value: "Transcription correction" } });
    fireEvent.click(screen.getByRole("button", { name: "Save intake" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Source access changed");
    expect(screen.getByLabelText("Title")).toHaveValue("Retained draft");
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("BUG-007 validates SpecialistLifecycle inputs inline and trims values before preview", async () => {
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.endsWith("/lifecycle/preview")) {
        return Promise.resolve({
          docket_id: record.docket_id,
          from_status: "draft",
          to_status: "closed",
          expected_lifecycle_version: 0,
          impacts: [],
          blocker_codes: [],
          requires_exception_acknowledgement: false,
          reopen_without_child_resurrection: false,
        });
      }
      return original(path, options);
    });

    mount(<SpecialistDetail recordId={id} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Lifecycle" }));

    const effective = await screen.findByLabelText("Effective date and time");
    const reason = screen.getByLabelText("Lifecycle reason");
    const evidence = screen.getByLabelText("Instruction or evidence reference");
    const previewButton = screen.getByRole("button", { name: "Preview closure" });

    expect(previewButton).toBeDisabled();

    fireEvent.change(reason, { target: { value: "@@@@####" } });
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(reason).toHaveAccessibleDescription(/must contain letters/i);

    fireEvent.change(evidence, { target: { value: "123456" } });
    expect(evidence).toHaveAttribute("aria-invalid", "true");
    expect(evidence).toHaveAccessibleDescription(/must contain at least one letter/i);
    expect(previewButton).toBeDisabled();

    fireEvent.change(effective, { target: { value: "2026-09-12T09:00" } });
    fireEvent.change(reason, { target: { value: "  Client closed design record.  " } });
    fireEvent.change(evidence, { target: { value: "  instruction:design-close-1  " } });
    expect(previewButton).toBeEnabled();

    fireEvent.click(previewButton);
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        `/api/ip/dockets/${record.docket_id}/lifecycle/preview`,
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({
            reason: "Client closed design record.",
            evidence_ref: "instruction:design-close-1",
          }),
        }),
      ),
    );
  });

  it("covers index filters, pagination, select fields, permission guard, version switcher, evidence upload/observations/download, and lifecycle confirmation", async () => {
    const docId = "10000000-0000-4000-8000-000000000050";
    const verId = "10000000-0000-4000-8000-000000000051";
    const obsId = "10000000-0000-4000-8000-000000000052";
    const sha = "b".repeat(64);
    const v2Record = { ...record, version: 2 };
    const doc = {
      id: docId,
      docket_id: record.docket_id,
      title: "Design Drawings",
      document_type: "representation",
      retirement: null,
      links: [{ target_type: "docket", target_id: record.docket_id }],
      versions: [{ id: verId, version: 1, sha256_hex: sha, state: "active", display_name: "drawings.pdf" }],
    };
    const obs = {
      id: obsId,
      sequence: 1,
      kind: "representation_set",
      occurred_on: "2026-09-09",
      account: "Initial filed drawings",
      supersedes_id: null,
      source: { document_id: docId, document_version_id: verId, content_sha256: sha, locator: "Sheet 1" },
      recorded_at: "2026-09-09T01:00:00Z",
      legal_effect: "not_determined",
    };

    // Permission denied branch
    mocks.capability.mockReturnValue(false);
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SpecialistIndex />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/not available with your current permissions/i);
    unmount();

    mocks.capability.mockReturnValue(true);
    let uploadOutcome = "duplicate";
    const original = mocks.api.getMockImplementation()!;
    mocks.api.mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
      if (path === "/api/ip/specialist/contracts") {
        return [
          {
            ...contract,
            fields: [
              ...contract.fields,
              { key: "publication_instruction", label: "Publication instruction", kind: "select", required: false, max_length: null, options: ["unknown", "defer"] },
            ],
          },
        ];
      }
      if (path.startsWith("/api/ip/specialist/records?")) {
        return {
          records: [{ id, domain: "design", title: record.facts.title, version: 2, lifecycle_status: "draft" }],
          next_cursor: path.includes("cursor=") ? null : "10000000-0000-4000-8000-000000000099",
        };
      }
      if (path === `/api/ip/specialist/records/${id}`) return v2Record;
      if (path === `/api/ip/specialist/records/${id}/versions/1`) return record;
      if (path.startsWith(`/api/ip/documents?docket_id=`)) return { items: [doc], total: 1 };
      if (path === `/api/ip/documents/${docId}`) return doc;
      if (path === "/api/ip/document-taxonomy") {
        return { taxonomy_version: "v1", entries: [{ key: "representation", label: "Representation", is_active: true, version: 1 }] };
      }
      if (path.startsWith("/api/ip/documents/upload") || path === "/api/ip/documents") {
        return { outcome: uploadOutcome, document: doc };
      }
      if (path.includes("/observations") && options?.method === "POST") return obs;
      if (path.includes("/observations")) {
        return { observations: [obs], next_cursor: path.includes("cursor=") ? null : 2 };
      }
      if (path.includes("/workflows")) return { records: [], next_cursor: null };
      if (path.endsWith("/lifecycle/preview")) {
        return {
          docket_id: record.docket_id,
          from_status: "draft",
          to_status: "closed",
          expected_lifecycle_version: 0,
          impacts: [{ record_id: id, impact_kind: "specialist_record", current_state: "draft", proposed_outcome: "closed" }],
          blocker_codes: ["open_deadline"],
          requires_exception_acknowledgement: true,
          reopen_without_child_resurrection: false,
        };
      }
      if (path === `/api/ip/dockets/${record.docket_id}/lifecycle` && options?.method === "POST") {
        return { lifecycle_version: 1, status: "closed", is_active: false };
      }
      return original(path, options);
    });

    // Index: include closed + pagination + select field + cancel
    const q1 = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const view1 = render(<QueryClientProvider client={q1}><SpecialistIndex /></QueryClientProvider>);
    expect(await screen.findByRole("link", { name: "Lamp representation" })).toBeVisible();
    fireEvent.click(screen.getByLabelText("Include closed records"));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(expect.stringContaining("include_closed=true"), expect.any(Object)));
    const nextPageBtn = await screen.findByRole("button", { name: "Next page" });
    await waitFor(() => expect(nextPageBtn).toBeEnabled());
    fireEvent.click(nextPageBtn);
    const firstPageBtn = await screen.findByRole("button", { name: "First page" });
    await waitFor(() => expect(firstPageBtn).toBeEnabled());
    fireEvent.click(firstPageBtn);
    fireEvent.click(screen.getByRole("button", { name: "New intake" }));
    expect(await screen.findByLabelText("Publication instruction")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    view1.unmount();

    // Detail: historical version, Workflows tab, Evidence upload/observation/correction/pagination/download, Lifecycle commit
    const q2 = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={q2}><SpecialistDetail recordId={id} /></QueryClientProvider>);
    const versionInput = await screen.findByLabelText("Intake version");
    fireEvent.change(versionInput, { target: { value: "1" } });
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(`/api/ip/specialist/records/${id}/versions/1`, expect.any(Object)));
    fireEvent.change(versionInput, { target: { value: "2" } });

    // Workflows tab
    fireEvent.click(screen.getByRole("tab", { name: "Workflows" }));
    expect(await screen.findByRole("region", { name: "Domain workflows" })).toBeVisible();

    // Evidence tab
    fireEvent.click(screen.getByRole("tab", { name: "Evidence" }));
    const uploadForm = await screen.findByRole("form", { name: "Upload specialist evidence" });
    const fileInput = screen.getByLabelText("Evidence file");
    const file = new File(["pdf"], "drawings.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByLabelText("Document type")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "representation" } });
    fireEvent.submit(uploadForm);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Duplicate evidence was detected/i);
    uploadOutcome = "created";
    fireEvent.submit(uploadForm);
    await waitFor(() => expect(screen.queryByText(/Duplicate evidence was detected/i)).not.toBeInTheDocument());

    // Record observation + correct observation + cancel correction + pagination
    const obsForm = screen.getByRole("form", { name: "Record source observation" });
    fireEvent.change(screen.getByLabelText("Observation type"), { target: { value: "representation_set" } });
    fireEvent.change(screen.getByLabelText("Event date as recorded"), { target: { value: "2026-09-09" } });
    fireEvent.change(screen.getByLabelText("Source version"), { target: { value: verId } });
    fireEvent.change(screen.getByLabelText("Source page or locator"), { target: { value: "Sheet 2" } });
    fireEvent.change(screen.getByLabelText("Source account"), { target: { value: "Second sheet recorded" } });
    fireEvent.submit(obsForm);
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(expect.stringContaining("/observations"), expect.objectContaining({ method: "POST" })));

    fireEvent.click(await screen.findByRole("button", { name: "Correct observation" }));
    expect(screen.getByText(/Correction of a retained observation/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cancel correction" }));

    const earlierBtn = await screen.findByRole("button", { name: "Earlier" });
    await waitFor(() => expect(earlierBtn).toBeEnabled());
    fireEvent.click(earlierBtn);
    const newestBtn = await screen.findByRole("button", { name: "Newest" });
    await waitFor(() => expect(newestBtn).toBeEnabled());
    fireEvent.click(newestBtn);

    // SourceDownload error path when sha doesn't match
    mocks.api.mockImplementationOnce(async () => ({ ...doc, versions: [] }));
    fireEvent.click(await screen.findByRole("button", { name: "Source version" }));
    expect(await screen.findByText(/exact source version is no longer available/i)).toBeVisible();

    // Lifecycle tab: blur handlers + preview with blocker + acknowledge + confirm + transition
    fireEvent.click(screen.getByRole("tab", { name: "Lifecycle" }));
    const eff = await screen.findByLabelText("Effective date and time");
    const rsn = screen.getByLabelText("Lifecycle reason");
    const ev = screen.getByLabelText("Instruction or evidence reference");
    fireEvent.blur(eff);
    fireEvent.blur(rsn);
    fireEvent.blur(ev);
    fireEvent.change(eff, { target: { value: "2026-09-12T09:00" } });
    fireEvent.change(rsn, { target: { value: "Client closed design record." } });
    fireEvent.change(ev, { target: { value: "instruction:design-close-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview closure" }));
    const exceptionBox = await screen.findByLabelText(/Reviewed exception:/i);
    fireEvent.click(exceptionBox);
    fireEvent.click(screen.getByLabelText(/I confirm this lifecycle change/i));
    fireEvent.click(screen.getByRole("button", { name: "Confirm lifecycle change" }));
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(`/api/ip/dockets/${record.docket_id}/lifecycle`, expect.objectContaining({ method: "POST" })));
  });
});

