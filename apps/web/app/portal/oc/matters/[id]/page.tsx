"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  Receipt,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { CourtName } from "@/components/matters/CourtName";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, apiFieldErrors } from "@/lib/api/config";
import {
  fetchPortalOcInvoices,
  fetchPortalOcMatter,
  fetchPortalOcTimeEntries,
  fetchPortalOcWorkProduct,
  submitPortalOcInvoice,
  submitPortalOcTimeEntry,
  uploadPortalOcWorkProduct,
} from "@/lib/api/portal";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { gstinError, panError } from "@/lib/tax-identifiers";
import { codeLabel, MATTER_STATUS_LABELS } from "@/lib/display-labels";

export default function PortalOcMatterDetailPage() {
  const params = useParams<{ id: string }>();
  const matterId = params?.id ?? "";

  const matterQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId],
    queryFn: () => fetchPortalOcMatter(matterId),
    enabled: matterId.length > 0,
    retry: 0,
  });

  if (matterQuery.isError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-6 py-10">
        <QueryErrorState
          error={matterQuery.error}
          title="We could not load this matter"
        />
        <Link href="/portal/oc">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back to your matters
          </Button>
        </Link>
      </main>
    );
  }

  const matter = matterQuery.data;
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-6 py-10">
      <PageHeader
        eyebrow={matter?.matter_code ?? "Matter"}
        title={matter?.title ?? "Matter"}
        description={
          matter
            ? [matter.court_name, matter.practice_area].filter(Boolean).join(" · ")
            : "Loading…"
        }
        actions={
          <Link href="/portal/oc">
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back
            </Button>
          </Link>
        }
      />

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="work-product">
            <FileText className="mr-1 h-3.5 w-3.5" /> Work product
          </TabsTrigger>
          <TabsTrigger value="invoices">
            <Receipt className="mr-1 h-3.5 w-3.5" /> Invoices
          </TabsTrigger>
          <TabsTrigger value="time">
            <Clock className="mr-1 h-3.5 w-3.5" /> Time
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <OverviewCard matter={matter} />
        </TabsContent>

        <TabsContent value="work-product">
          <WorkProductCard matterId={matterId} />
        </TabsContent>

        <TabsContent value="invoices">
          <InvoicesCard matterId={matterId} />
        </TabsContent>

        <TabsContent value="time">
          <TimeEntriesCard matterId={matterId} />
        </TabsContent>
      </Tabs>
    </main>
  );
}

function OverviewCard({
  matter,
}: {
  matter:
    | {
        title: string;
        matter_code: string | null;
        status: string;
        practice_area: string | null;
        forum_level: string | null;
        court_name: string | null;
        court_website_url?: string | null;
        next_hearing_on: string | null;
      }
    | undefined;
}) {
  if (!matter) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Status</CardTitle>
        <CardDescription>
          You see only what your firm has shared with you on this matter.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm md:grid-cols-2">
        <Row label="Status" value={<Badge tone="brand">{codeLabel(matter.status, MATTER_STATUS_LABELS)}</Badge>} />
        <Row label="Practice area" value={matter.practice_area ?? "—"} />
        <Row
          label="Court"
          value={
            <CourtName
              name={matter.court_name}
              websiteUrl={matter.court_website_url}
              testId="portal-matter-court"
            />
          }
        />
        <Row label="Forum level" value={matter.forum_level ?? "—"} />
        <Row
          label="Next hearing"
          value={
            matter.next_hearing_on
              ? formatLegalDate(matter.next_hearing_on)
              : "Not scheduled"
          }
        />
      </CardContent>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-2">
      <span className="text-xs uppercase tracking-wide text-[var(--color-mute)]">
        {label}
      </span>
      <span className="text-sm text-[var(--color-ink)]">{value}</span>
    </div>
  );
}

function WorkProductCard({ matterId }: { matterId: string }) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);

  const itemsQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "work-product"],
    queryFn: () => fetchPortalOcWorkProduct(matterId),
    enabled: matterId.length > 0,
  });
  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadPortalOcWorkProduct(matterId, file),
    onSuccess: async () => {
      setPickedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "work-product"], exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "work-product"],
        exact: true,
      });
      toast.success("Work product uploaded.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not upload."));
    },
  });
  const items = itemsQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upload work product</CardTitle>
          <CardDescription>
            Briefs, opinions, exhibits. Files are virus-scanned. Other
            outside counsel on this matter can&apos;t see your uploads
            unless the firm enables cross-counsel visibility.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            <input
              ref={fileInputRef}
              type="file"
              data-testid="portal-oc-work-product-file"
              className="text-sm text-[var(--color-ink-2)] file:mr-2 file:rounded-md file:border file:border-[var(--color-line)] file:bg-[var(--color-surface)] file:px-3 file:py-1.5 file:text-sm file:text-[var(--color-ink)]"
              onChange={(e) => setPickedFile(e.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              disabled={!pickedFile || uploadMutation.isPending}
              onClick={() => pickedFile && uploadMutation.mutate(pickedFile)}
              data-testid="portal-oc-work-product-submit"
            >
              <Upload className="mr-1 h-3.5 w-3.5" />
              {uploadMutation.isPending ? "Uploading…" : "Upload"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your uploads</CardTitle>
        </CardHeader>
        <CardContent>
          {itemsQuery.isError ? (
            <QueryErrorState
              error={itemsQuery.error}
              title="Could not load uploads"
              onRetry={() => itemsQuery.refetch()}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No uploads yet"
              description="Drop a brief or opinion in the form above. Files are scanned before they appear on the firm side."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((it) => (
                <li
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-wp-${it.id}`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--color-ink)]">
                      {it.original_filename}
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      {(it.size_bytes / 1024).toFixed(1)} KB ·{" "}
                      {new Date(it.created_at).toLocaleString()}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function InvoicesCard({ matterId }: { matterId: string }) {
  const queryClient = useQueryClient();
  const today = todayLocalDateInput();
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState(today);
  const [dueOn, setDueOn] = useState("");
  const [lineDescription, setLineDescription] = useState("");
  const [lineAmountMinor, setLineAmountMinor] = useState<string>("");
  const [notes, setNotes] = useState("");
  // ENH-001: the counsel is the supplier on its own invoice; these print on
  // the PDF the firm downloads. Prefilled from the latest submission.
  const [supplier, setSupplier] = useState({ firm: "", address: "", gstin: "", pan: "" });
  const supplierTouched = useRef(false);
  // The GSTIN and PAN print as the supplier's tax identifiers, so their format
  // is checked as the API checks it, and the API's own 422 lands on the field.
  const [blurred, setBlurred] = useState({ gstin: false, pan: false });
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const invoicesQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "invoices"],
    queryFn: () => fetchPortalOcInvoices(matterId),
    enabled: matterId.length > 0,
  });
  useEffect(() => {
    const latest = invoicesQuery.data?.invoices[0];
    if (!latest || supplierTouched.current) return;
    setSupplier({
      firm: latest.counsel_firm_name ?? "",
      address: latest.counsel_address ?? "",
      gstin: latest.counsel_gstin ?? "",
      pan: latest.counsel_pan ?? "",
    });
  }, [invoicesQuery.data]);
  const editSupplier = (field: keyof typeof supplier, value: string) => {
    supplierTouched.current = true;
    setSupplier((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const clientErrors = {
    gstin: gstinError(supplier.gstin),
    pan: panError(supplier.pan, supplier.gstin),
  };
  const identifierError = (field: "gstin" | "pan") =>
    serverErrors[field] ?? (blurred[field] ? clientErrors[field] : null);
  const submitMutation = useMutation({
    mutationFn: () =>
      submitPortalOcInvoice(matterId, {
        invoice_number: invoiceNumber.trim(),
        issued_on: issuedOn,
        due_on: dueOn || null,
        currency: "INR",
        line_items: [
          {
            description: lineDescription.trim(),
            amount_minor: Number(lineAmountMinor || 0),
          },
        ],
        notes: notes.trim() || null,
        counsel_firm_name: supplier.firm.trim() || null,
        counsel_address: supplier.address.trim() || null,
        counsel_gstin: supplier.gstin.trim() || null,
        counsel_pan: supplier.pan.trim() || null,
      }),
    onSuccess: async () => {
      setInvoiceNumber("");
      setLineDescription("");
      setLineAmountMinor("");
      setNotes("");
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "invoices"], exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "invoices"],
        exact: true,
      });
      toast.success("Invoice submitted. The firm will review.");
    },
    onError: (err) => {
      setServerErrors(
        apiFieldErrors(err, {
          counsel_firm_name: "firm",
          counsel_address: "address",
          counsel_gstin: "gstin",
          counsel_pan: "pan",
        }),
      );
      toast.error(apiErrorMessage(err, "Could not submit invoice."));
    },
  });
  const submitInvoice = () => {
    if (clientErrors.gstin || clientErrors.pan) {
      setBlurred({ gstin: true, pan: true });
      return;
    }
    submitMutation.mutate();
  };
  const invoices = invoicesQuery.data?.invoices ?? [];
  // Mirrors PortalOcInvoiceSubmitPayload (and the firm's own invoice rule).
  const dueError =
    dueOn && issuedOn && dueOn < issuedOn
      ? "Due date cannot be earlier than the issue date."
      : null;
  const canSubmit =
    invoiceNumber.trim().length > 0 &&
    !dueError &&
    lineDescription.trim().length > 0 &&
    Number(lineAmountMinor || 0) > 0 &&
    !submitMutation.isPending;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Submit an invoice</CardTitle>
          <CardDescription>
            Lands in the firm&apos;s billing inbox as &quot;needs review&quot;.
            They approve before any payment side-effects fire.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="oc-inv-number">Invoice number</Label>
              <Input
                id="oc-inv-number"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="OC-2026-001"
                data-testid="portal-oc-invoice-number"
              />
            </div>
            <div>
              <Label htmlFor="oc-inv-issued">Issued on</Label>
              <Input
                id="oc-inv-issued"
                type="date"
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.target.value)}
                data-testid="portal-oc-invoice-issued"
              />
            </div>
            <div>
              <Label htmlFor="oc-inv-due">Due on (optional)</Label>
              <Input
                id="oc-inv-due"
                type="date"
                value={dueOn}
                min={issuedOn || undefined}
                onChange={(e) => setDueOn(e.target.value)}
                aria-invalid={dueError ? true : undefined}
                aria-describedby={dueError ? "oc-inv-due-error" : undefined}
                data-testid="portal-oc-invoice-due"
              />
              {dueError ? (
                <p
                  id="oc-inv-due-error"
                  className="mt-1 text-xs text-[var(--color-danger-text)]"
                  data-testid="portal-oc-invoice-due-error"
                >
                  {dueError}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-line-amount">
                Amount (paise / smallest unit)
              </Label>
              <Input
                id="oc-inv-line-amount"
                type="number"
                min={0}
                value={lineAmountMinor}
                onChange={(e) => setLineAmountMinor(e.target.value)}
                placeholder="500000"
                data-testid="portal-oc-invoice-amount"
              />
            </div>
          </div>
          <div>
            <Label htmlFor="oc-inv-line-desc">Line item description</Label>
            <Input
              id="oc-inv-line-desc"
              value={lineDescription}
              onChange={(e) => setLineDescription(e.target.value)}
              placeholder="Drafting brief — bail application"
              data-testid="portal-oc-invoice-description"
            />
          </div>
          <fieldset className="grid gap-3 rounded-md border border-[var(--color-line)] p-3 md:grid-cols-2">
            <legend className="px-1 text-sm font-medium text-[var(--color-ink-2)]">
              Your billing details (printed as the supplier on the invoice)
            </legend>
            <div>
              <Label htmlFor="oc-inv-firm">Firm name</Label>
              <Input
                id="oc-inv-firm"
                value={supplier.firm}
                maxLength={255}
                onChange={(e) => editSupplier("firm", e.target.value)}
                aria-invalid={serverErrors.firm ? true : undefined}
                aria-describedby={serverErrors.firm ? "oc-inv-firm-error" : undefined}
                data-testid="portal-oc-invoice-firm"
              />
              {serverErrors.firm ? (
                <p
                  id="oc-inv-firm-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-firm-error"
                >
                  {serverErrors.firm}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-address">Firm address</Label>
              <Input
                id="oc-inv-address"
                value={supplier.address}
                maxLength={1000}
                onChange={(e) => editSupplier("address", e.target.value)}
                aria-invalid={serverErrors.address ? true : undefined}
                aria-describedby={serverErrors.address ? "oc-inv-address-error" : undefined}
                data-testid="portal-oc-invoice-address"
              />
              {serverErrors.address ? (
                <p
                  id="oc-inv-address-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-address-error"
                >
                  {serverErrors.address}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-gstin">GSTIN (optional)</Label>
              <Input
                id="oc-inv-gstin"
                value={supplier.gstin}
                maxLength={32}
                onChange={(e) => editSupplier("gstin", e.target.value)}
                onBlur={() => setBlurred((current) => ({ ...current, gstin: true }))}
                aria-invalid={identifierError("gstin") ? true : undefined}
                aria-describedby={identifierError("gstin") ? "oc-inv-gstin-error" : undefined}
                data-testid="portal-oc-invoice-gstin"
              />
              {identifierError("gstin") ? (
                <p
                  id="oc-inv-gstin-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-gstin-error"
                >
                  {identifierError("gstin")}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-pan">PAN (optional)</Label>
              <Input
                id="oc-inv-pan"
                value={supplier.pan}
                maxLength={16}
                onChange={(e) => editSupplier("pan", e.target.value)}
                onBlur={() => setBlurred((current) => ({ ...current, pan: true }))}
                aria-invalid={identifierError("pan") ? true : undefined}
                aria-describedby={identifierError("pan") ? "oc-inv-pan-error" : undefined}
                data-testid="portal-oc-invoice-pan"
              />
              {identifierError("pan") ? (
                <p
                  id="oc-inv-pan-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-pan-error"
                >
                  {identifierError("pan")}
                </p>
              ) : null}
            </div>
          </fieldset>
          <div>
            <Label htmlFor="oc-inv-notes">Notes (optional)</Label>
            <Textarea
              id="oc-inv-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={submitInvoice}
              data-testid="portal-oc-invoice-submit"
            >
              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              {submitMutation.isPending ? "Submitting…" : "Submit invoice"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your submissions</CardTitle>
        </CardHeader>
        <CardContent>
          {invoicesQuery.isError ? (
            <QueryErrorState
              error={invoicesQuery.error}
              title="Could not load invoices"
              onRetry={() => invoicesQuery.refetch()}
            />
          ) : invoices.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="No invoices yet"
              description="Submit your first invoice above. The firm will see it in their billing inbox."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {invoices.map((inv) => (
                <li
                  key={inv.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-invoice-${inv.id}`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--color-ink)]">
                      {inv.invoice_number} ·{" "}
                      {(inv.total_amount_minor / 100).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      {inv.currency}
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      Issued {inv.issued_on}
                      {inv.due_on ? ` · Due ${inv.due_on}` : ""}
                    </span>
                  </div>
                  <Badge tone="neutral">{codeLabel(inv.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function TimeEntriesCard({ matterId }: { matterId: string }) {
  const queryClient = useQueryClient();
  const today = todayLocalDateInput();
  const [workDate, setWorkDate] = useState(today);
  const [description, setDescription] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<string>("");
  const [rateAmountMinor, setRateAmountMinor] = useState<string>("");

  const entriesQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "time-entries"],
    queryFn: () => fetchPortalOcTimeEntries(matterId),
    enabled: matterId.length > 0,
  });
  const submitMutation = useMutation({
    mutationFn: () =>
      submitPortalOcTimeEntry(matterId, {
        work_date: workDate,
        description: description.trim(),
        duration_minutes: Number(durationMinutes || 0),
        billable: true,
        rate_currency: "INR",
        rate_amount_minor: rateAmountMinor ? Number(rateAmountMinor) : null,
      }),
    onSuccess: async () => {
      setDescription("");
      setDurationMinutes("");
      setRateAmountMinor("");
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "time-entries"], exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "time-entries"],
        exact: true,
      });
      toast.success("Time entry logged.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not log time entry."));
    },
  });
  const entries = entriesQuery.data?.entries ?? [];
  const canSubmit =
    description.trim().length > 0 &&
    Number(durationMinutes || 0) > 0 &&
    !submitMutation.isPending;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Log time</CardTitle>
          <CardDescription>
            Posts a time entry against this matter. The firm reviews and
            attaches it to an invoice; nothing auto-bills.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="oc-te-date">Work date</Label>
              <Input
                id="oc-te-date"
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                data-testid="portal-oc-time-date"
              />
            </div>
            <div>
              <Label htmlFor="oc-te-duration">Duration (minutes)</Label>
              <Input
                id="oc-te-duration"
                type="number"
                min={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                placeholder="90"
                data-testid="portal-oc-time-duration"
              />
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="oc-te-desc">Description</Label>
              <Input
                id="oc-te-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Reviewed client documents"
                data-testid="portal-oc-time-description"
              />
            </div>
            <div>
              <Label htmlFor="oc-te-rate">
                Hourly rate (paise / smallest unit, optional)
              </Label>
              <Input
                id="oc-te-rate"
                type="number"
                min={0}
                value={rateAmountMinor}
                onChange={(e) => setRateAmountMinor(e.target.value)}
                placeholder="500000"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => submitMutation.mutate()}
              data-testid="portal-oc-time-submit"
            >
              <Clock className="mr-1 h-3.5 w-3.5" />
              {submitMutation.isPending ? "Logging…" : "Log time"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your entries</CardTitle>
        </CardHeader>
        <CardContent>
          {entriesQuery.isError ? (
            <QueryErrorState
              error={entriesQuery.error}
              title="Could not load entries"
              onRetry={() => entriesQuery.refetch()}
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No time entries"
              description="Log your first time entry above."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {entries.map((te) => (
                <li
                  key={te.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-te-${te.id}`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--color-ink)]">
                      {te.work_date} · {te.duration_minutes} min
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      {te.description}
                    </span>
                  </div>
                  {te.total_amount_minor ? (
                    <Badge tone="neutral">
                      {(te.total_amount_minor / 100).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      {te.rate_currency}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
