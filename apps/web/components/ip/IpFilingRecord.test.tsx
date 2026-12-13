import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readiness: vi.fn(),
  list: vi.fn(),
  documents: vi.fn(),
  prepare: vi.fn(),
  confirm: vi.fn(),
  correct: vi.fn(),
  phase: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/endpoints", () => ({
  fetchIpWorkspaceReadiness: mocks.readiness,
  fetchIpFilingTransactions: mocks.list,
  fetchIpDocumentsForDocket: mocks.documents,
  recordIpFilingPreparation: mocks.prepare,
  recordIpFilingConfirmation: mocks.confirm,
  correctIpFilingTransaction: mocks.correct,
  updateTrademarkApplicationPhase: mocks.phase,
}));

import { IpFilingRecord } from "@/components/ip/IpFilingRecord";
import type {
  IpDocket,
  IpFeatureReadiness,
  IpFilingTransaction,
  IpIdentifier,
  TrademarkApplication,
} from "@/lib/api/endpoints";

function feature(featureId: string, overrides: Partial<IpFeatureReadiness> = {}): IpFeatureReadiness {
  return {
    feature_id: featureId,
    available: true,
    reason: "available",
    blocked_reasons: [],
    owner: "product-ip",
    required_capabilities: [],
    missing_capabilities: [],
    entitlement_key: "ip_filing_operations",
    entitled: true,
    rollout_flag: "ip_filing_operations_enabled",
    rollout_enabled: true,
    rollout_expires_at: null,
    manual_fallback_feature_id: null,
    ...overrides,
  } as IpFeatureReadiness;
}

function readiness(prepare: Partial<IpFeatureReadiness> = {}, confirm: Partial<IpFeatureReadiness> = {}) {
  return { features: [feature("filing_prepare", prepare), feature("filing_confirm", confirm)] };
}

const docket = {
  id: "docket-1",
  is_active: true,
  lifecycle_version: 4,
  current_particulars: { form_key: "TM-A", form_version: "2026.1" },
} as unknown as IpDocket;

// Closing a docket clears is_active and leaves the application's filing phase
// as it was (transition_ip_docket_lifecycle), so pre-filing stays reachable.
const closedDocket = { ...docket, is_active: false, lifecycle_version: 5 } as IpDocket;

function application(overrides: Partial<TrademarkApplication> = {}): TrademarkApplication {
  return {
    id: "app-1",
    docket_id: "docket-1",
    asset_id: "asset-1",
    office: "Trade Marks Registry Mumbai",
    jurisdiction: "IN",
    filing_phase: "pre_filing",
    is_active: true,
    lifecycle_version: 0,
    source_pending_identifier_allocation: false,
    version: 3,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const confirmedNumber = {
  id: "identifier-1",
  identifier_kind: "application",
  application_id: "app-1",
  effective_until: null,
  reconciliation_status: "confirmed",
  raw_value: "TM/2026/00421",
} as unknown as IpIdentifier;

let serial = 0;
function tx(kind: IpFilingTransaction["transaction_kind"], related: string | null = null): IpFilingTransaction {
  serial += 1;
  return {
    id: `tx-${serial}`,
    company_id: "company",
    docket_id: "docket-1",
    application_id: "app-1",
    transaction_kind: kind,
    attempt_key: "attempt-1",
    idempotency_key: `key-${serial}`,
    related_transaction_id: related,
    filing_event_id: null,
    external_reference: `TMR/${serial}`,
    evidence_reference: `evidence ${serial}`,
    occurred_at: "2026-12-01T05:30:00Z",
    authorized_confirmation: null,
    details_json: {},
    recorded_by_membership_id: "member",
    created_at: `2026-12-01T06:${String(serial).padStart(2, "0")}:00Z`,
  };
}

function renderRecord(
  props: { docket?: IpDocket; app?: TrademarkApplication; identifiers?: IpIdentifier[]; canWrite?: boolean } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onChanged = vi.fn(async () => undefined);
  const view = render(
    <QueryClientProvider client={client}>
      <IpFilingRecord
        docket={props.docket ?? docket}
        application={props.app ?? application()}
        identifiers={props.identifiers ?? []}
        canWrite={props.canWrite ?? true}
        onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { ...view, onChanged, client };
}

function fill(scope: HTMLElement, label: string, value: string) {
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
}

const docketDoc = {
  id: "doc-receipt-1",
  taxonomy_key: "filing_receipt",
  taxonomy_label: "Filing receipt",
  title: "E-filing receipt",
  confidentiality: "internal" as const,
  is_privileged: false,
  current_version: 1,
  created_by_membership_id: "member",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  links: [],
  retirement: null,
  versions: [{
    id: "ver-receipt-1",
    version: 1,
    original_filename: "receipt.pdf",
    display_name: "ACME_Trademark_ASTER_receipt_2026-12-01_1.pdf",
    content_type: "application/pdf",
    size_bytes: 1200,
    sha256_hex: "a".repeat(64),
    processing_status: "indexed",
    extracted_char_count: 100,
    extraction_error: null,
    ocr_quality_score: 0.98,
    low_ocr_quality: false,
    ai_eligible: true,
    state: "draft" as const,
    uploaded_by_membership_id: "member",
    locked_by_membership_id: null,
    locked_at: null,
    created_at: "2026-12-01T00:00:00Z",
  }],
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.readiness.mockResolvedValue(readiness());
  mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [] });
  mocks.documents.mockResolvedValue({ items: [docketDoc], total: 1 });
});

describe("IpFilingRecord (IPLF-039I, UJ-32)", () => {
  it("renders nothing while the filing switch is off, so the phase control keeps Filed", async () => {
    mocks.readiness.mockResolvedValue(readiness({ rollout_enabled: false, available: false }, { rollout_enabled: false, available: false }));
    const { container } = renderRecord();
    await waitFor(() => expect(mocks.readiness).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("asks a draft application to move to pre-filing first, without loading transactions", async () => {
    const { findByText } = renderRecord({ app: application({ filing_phase: "draft" }) });
    expect(await findByText(/Move this application to pre-filing to record its filing/)).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("records the submission with the attempt, versions and an offset time", async () => {
    mocks.prepare.mockResolvedValue({ application: application(), transaction: tx("submitted"), event: null, idempotent_replay: false });
    const { findByRole, getByTestId, onChanged } = renderRecord();
    fireEvent.click(await findByRole("button", { name: "Record submission" }));
    const form = await findByRole("form", { name: "Record submission" });
    const submit = within(form).getByRole("button", { name: "Record submission" });
    expect(submit).toBeDisabled();
    fill(form, "Office filing reference", "TMR/EFILE/1");
    await waitFor(() => expect(within(form).getByLabelText("Evidence")).toBeEnabled());
    fill(form, "Evidence", "doc-receipt-1");
    fill(form, "Submitted on", "2026-12-01T11:00");
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.prepare).toHaveBeenCalledTimes(1));
    const sent = mocks.prepare.mock.calls[0][0];
    expect(sent).toMatchObject({
      applicationId: "app-1",
      transactionKind: "submitted",
      expectedLifecycleVersion: 4,
      expectedApplicationVersion: 3,
      attemptKey: "attempt-1",
      relatedTransactionId: null,
      externalReference: "TMR/EFILE/1",
      evidenceReference: "doc-receipt-1",
      occurredAt: new Date("2026-12-01T11:00").toISOString(),
    });
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(getByTestId("ip-filing-record-app-1")).toBeInTheDocument();
  });

  it("offers the acknowledgement next and keeps payment as a secondary step", async () => {
    const submitted = tx("submitted");
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    const { findByTestId, getByRole } = renderRecord();
    expect(await findByTestId("ip-filing-stage")).toHaveTextContent("Awaiting the office acknowledgement");
    expect(getByRole("button", { name: "Record acknowledgement" })).toBeInTheDocument();
    expect(getByRole("button", { name: "Record fee payment" })).toBeInTheDocument();
    expect((await findByTestId("ip-filing-entry-submitted"))).toHaveTextContent(submitted.external_reference);
  });

  it("records the office's pending number first, then accepts with the new application version", async () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", submitted.id);
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted, ack] });
    mocks.phase.mockResolvedValue(application({ version: 4, source_pending_identifier_allocation: true }));
    mocks.confirm.mockResolvedValue({
      application: application({ filing_phase: "filed", version: 5 }),
      transaction: tx("accepted", ack.id),
      event: {},
      idempotent_replay: false,
    });
    const { findByRole } = renderRecord();
    fireEvent.click(await findByRole("button", { name: "Record acceptance" }));
    const form = await findByRole("form", { name: "Record acceptance" });
    expect(within(form).getByLabelText("Form version (one per line)")).toHaveValue("TM-A 2026.1");
    fill(form, "Office acceptance reference", "TMR/ACCEPT/1");
    await waitFor(() => expect(within(form).getByLabelText("Evidence")).toBeEnabled());
    fill(form, "Evidence", "doc-receipt-1");
    fill(form, "Authorised confirmation", "Accepted by the office.");
    fill(form, "Filing documents (one per line)", "Filed form PDF\nClass schedule");
    fill(form, "Fee evidence or no-fee basis (one per line)", "Fee receipt 9");
    fill(form, "Approval reference", "Partner memo 3");
    const submit = within(form).getByRole("button", { name: "Record acceptance" });
    // IP-ID-04: without a confirmed number the office's pending allocation is required.
    expect(within(form).getByTestId("ip-filing-missing")).toHaveTextContent("the application number or its pending status");
    expect(submit).toBeDisabled();
    fireEvent.click(within(form).getByRole("checkbox", { name: /pending allocation/ }));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.phase).toHaveBeenCalledWith({
      applicationId: "app-1",
      expectedVersion: 3,
      filingPhase: "pre_filing",
      sourcePendingIdentifierAllocation: true,
    });
    expect(mocks.phase.mock.invocationCallOrder[0]).toBeLessThan(mocks.confirm.mock.invocationCallOrder[0]);
    expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
      transactionKind: "accepted",
      expectedApplicationVersion: 4,
      relatedTransactionId: ack.id,
      attemptKey: "attempt-1",
      authorizedConfirmation: "Accepted by the office.",
      documentRefs: ["Filed form PDF", "Class schedule"],
      formRefs: ["TM-A 2026.1"],
      feeEvidenceRefs: ["Fee receipt 9"],
      approvalReference: "Partner memo 3",
    });
  });

  it("accepts directly when the application number is already confirmed", async () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", submitted.id);
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted, ack] });
    mocks.confirm.mockResolvedValue({
      application: application({ filing_phase: "filed", version: 4 }),
      transaction: tx("accepted", ack.id),
      event: {},
      idempotent_replay: false,
    });
    const { findByRole } = renderRecord({ identifiers: [confirmedNumber] });
    fireEvent.click(await findByRole("button", { name: "Record acceptance" }));
    const form = await findByRole("form", { name: "Record acceptance" });
    expect(within(form).getByText(/TM\/2026\/00421/)).toBeInTheDocument();
    expect(within(form).queryByRole("checkbox")).toBeNull();
    await waitFor(() => expect(within(form).getByLabelText("Evidence")).toBeEnabled());
    for (const [label, value] of [
      ["Office acceptance reference", "TMR/ACCEPT/2"],
      ["Evidence", "doc-receipt-1"],
      ["Authorised confirmation", "Accepted by the office."],
      ["Filing documents (one per line)", "Filed form PDF"],
      ["Fee evidence or no-fee basis (one per line)", "No fee: govt exemption 4"],
      ["Approval reference", "Partner memo 4"],
    ]) fill(form, label, value);
    fireEvent.click(within(form).getByRole("button", { name: "Record acceptance" }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.phase).not.toHaveBeenCalled();
    expect(mocks.confirm.mock.calls[0][0].expectedApplicationVersion).toBe(3);
  });

  it("names why a role cannot confirm instead of offering a dead-end button", async () => {
    const submitted = tx("submitted");
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    mocks.readiness.mockResolvedValue(
      readiness({}, {
        available: false,
        reason: "missing_capability",
        blocked_reasons: ["missing_capability"],
        missing_capabilities: ["ip:filing_confirm"],
      }),
    );
    const { findByTestId, queryByRole, getByRole } = renderRecord();
    expect(await findByTestId("ip-filing-unavailable")).toHaveTextContent("Your role cannot use it.");
    expect(queryByRole("button", { name: "Record acknowledgement" })).toBeNull();
    // Preparation stays available to the same member.
    expect(getByRole("button", { name: "Record fee payment" })).toBeInTheDocument();
  });

  it("shows the accepted record read-only once the application is Filed", async () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", submitted.id);
    const accepted = tx("accepted", ack.id);
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted, ack, accepted] });
    const { findByTestId, queryAllByRole } = renderRecord({ app: application({ filing_phase: "filed" }) });
    expect(await findByTestId("ip-filing-stage")).toHaveTextContent("Filed");
    expect(queryAllByRole("button")).toHaveLength(0);
  });

  it("keeps a partial record readable, with no next step, once the application left pre-filing", async () => {
    const submitted = tx("submitted");
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    const { findByTestId, queryAllByRole } = renderRecord({ app: application({ filing_phase: "filed" }) });
    expect(await findByTestId("ip-filing-stage")).toHaveTextContent("Left pre-filing without a recorded acceptance");
    expect(await findByTestId("ip-filing-entry-submitted")).toBeInTheDocument();
    expect(queryAllByRole("button")).toHaveLength(0);
  });

  it("shows nothing for a legacy Filed application with no filing record", async () => {
    const { container } = renderRecord({ app: application({ filing_phase: "filed" }) });
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  // The server refuses every step on a closed docket (ip_filing_docket_terminal)
  // or application (ip_filing_application_terminal): keep the record readable
  // and offer no step there.
  it("keeps a closed docket's record readable and offers no filing step", async () => {
    const submitted = tx("submitted");
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    const { findByTestId, queryAllByRole, queryByRole } = renderRecord({ docket: closedDocket });
    expect(await findByTestId("ip-filing-entry-submitted")).toHaveTextContent(submitted.external_reference);
    expect(await findByTestId("ip-filing-stage")).toHaveTextContent("Record closed; no filing step can be recorded");
    expect(queryAllByRole("button")).toHaveLength(0);
    expect(queryByRole("form")).toBeNull();
  });

  it("offers no filing step for a closed application on an open docket", async () => {
    const submitted = tx("submitted");
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    const { findByTestId, queryAllByRole } = renderRecord({ app: application({ is_active: false }) });
    expect(await findByTestId("ip-filing-stage")).toHaveTextContent("Record closed; no filing step can be recorded");
    expect(queryAllByRole("button")).toHaveLength(0);
  });

  it("shows nothing on a closed docket with no filing recorded, never a Record submission prompt", async () => {
    const { container, queryByText } = renderRecord({ docket: closedDocket });
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(queryByText(/Record the submission/)).toBeNull();
  });

  it("does not ask a draft application on a closed docket to move to pre-filing", async () => {
    const { container } = renderRecord({ docket: closedDocket, app: application({ filing_phase: "draft" }) });
    await waitFor(() => expect(mocks.readiness).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("removes an open form once a reload shows the docket closed", async () => {
    const view = renderRecord();
    fireEvent.click(await view.findByRole("button", { name: "Record submission" }));
    expect(await view.findByRole("form", { name: "Record submission" })).toBeInTheDocument();
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [tx("submitted")] });
    view.rerender(
      <QueryClientProvider client={view.client}>
        <IpFilingRecord
          docket={closedDocket}
          application={application()}
          identifiers={[]}
          canWrite
          onChanged={view.onChanged}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(view.queryByRole("form")).toBeNull());
    expect(view.queryAllByRole("button")).toHaveLength(0);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("BUG-008 explains when no docket documents exist, validates references & chronological timestamps, and corrects pre-acceptance transactions via the pencil button", async () => {
    mocks.documents.mockResolvedValueOnce({ items: [], total: 0 });
    const submitted = { ...tx("submitted"), occurred_at: "2026-12-05T10:00:00Z", evidence_reference: "doc-receipt-1" };
    mocks.list.mockResolvedValue({ application_id: "app-1", transactions: [submitted] });
    const first = renderRecord();

    fireEvent.click(await first.findByRole("button", { name: "Record fee payment" }));
    const emptyForm = await first.findByRole("form", { name: "Record fee payment" });
    expect(
      await within(emptyForm).findByText(
        "No documents uploaded to this trademark docket yet. Upload a document in the Documents tab to attach evidence.",
      ),
    ).toBeVisible();
    expect(within(emptyForm).getByLabelText("Evidence")).toBeDisabled();

    // Invalid reference and payment earlier than submission are rejected inline.
    fill(emptyForm, "Payment reference", "@@@@####");
    expect(within(emptyForm).getByLabelText("Payment reference")).toHaveAttribute("aria-invalid", "true");
    fill(emptyForm, "Payment reference", "123456789");
    expect(within(emptyForm).getByLabelText("Payment reference")).toHaveAttribute("aria-invalid", "true");
    fill(emptyForm, "Payment reference", "TM-MUM-2026-008451");
    expect(within(emptyForm).getByLabelText("Payment reference")).not.toHaveAttribute("aria-invalid");
    fill(emptyForm, "Paid on", "2026-12-04T09:00");
    expect(within(emptyForm).getByRole("alert")).toHaveTextContent(
      "Payment date cannot be earlier than the office submission date.",
    );
    expect(within(emptyForm).getByRole("button", { name: "Record fee payment" })).toBeDisabled();
    first.unmount();

    // Now render with an uploaded document and test editing the recorded submission transaction.
    mocks.documents.mockResolvedValue({ items: [docketDoc], total: 1 });
    const editedSubmitted = { ...submitted, external_reference: "TM-MUM-2026-008451", correction_count: 1, correction_reason: "Fixed office receipt typo" };
    mocks.correct.mockResolvedValue({ application: application(), transaction: editedSubmitted, event: null, idempotent_replay: false });
    const second = renderRecord();

    const entry = await second.findByTestId("ip-filing-entry-submitted");
    // Ledger displays date AND time.
    expect(entry.querySelector("time")?.textContent).toMatch(/\d{2}:\d{2}/);

    fireEvent.click(within(entry).getByRole("button", { name: "Edit submitted to the office transaction" }));
    const editForm = await second.findByTestId(`ip-filing-edit-form-${submitted.id}`);
    fill(editForm, "Office filing reference", "TM-MUM-2026-008451");
    fill(editForm, "Correction reason", "Fixed office receipt typo");
    const saveBtn = within(editForm).getByRole("button", { name: "Save correction" });
    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);

    await waitFor(() => expect(mocks.correct).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: "app-1",
      transactionId: submitted.id,
      lifecycleVersion: 4,
      applicationVersion: 3,
      externalReference: "TM-MUM-2026-008451",
      evidenceReference: "doc-receipt-1",
      correctionReason: "Fixed office receipt typo",
    })));
  });
});
