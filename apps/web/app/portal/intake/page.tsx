"use client";

import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Paperclip,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  submitZeroSeatBusinessIntake,
  type BusinessIntakeCategory,
  type BusinessIntakeUrgency,
  type ZeroSeatBusinessIntakeResponse,
} from "@/lib/api/enterprise-spaces";
import { formatLegalDateTime } from "@/lib/dates";

const INTAKE_TOKEN_SESSION_KEY = "caseops.portal.intake.token";
const INTAKE_WORKSPACE_SESSION_KEY = "caseops.portal.intake.workspace";
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

const CATEGORY_OPTIONS: Array<{
  value: BusinessIntakeCategory;
  label: string;
}> = [
  { value: "contract_review", label: "Contract review & commercial redline" },
  { value: "vendor_onboarding", label: "Vendor onboarding & DPA review" },
  { value: "dispute_notice", label: "Dispute, legal notice or summons" },
  { value: "regulatory_query", label: "Regulatory / statutory advisory" },
  { value: "employment", label: "Employment & HR legal request" },
];

export default function ZeroSeatBusinessIntakePortalPage() {
  const [companySlug, setCompanySlug] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [requesterEmail, setRequesterEmail] = useState("");
  const [businessUnit, setBusinessUnit] = useState("");
  const [category, setCategory] =
    useState<BusinessIntakeCategory>("contract_review");
  const [title, setTitle] = useState("");
  const [counterpartyName, setCounterpartyName] = useState("");
  const [urgency, setUrgency] = useState<BusinessIntakeUrgency>("medium");
  const [desiredBy, setDesiredBy] = useState("");
  const [contractValueInr, setContractValueInr] = useState("");
  const [intakeToken, setIntakeToken] = useState("");
  const [description, setDescription] = useState("");
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    sizeBytes: number;
    textExcerpt: string | null;
  } | null>(null);
  const [copiedReference, setCopiedReference] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ZeroSeatBusinessIntakeResponse | null>(
    null,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const workspace = params.get("workspace");
    const tok = params.get("token");
    if (workspace) {
      setCompanySlug((prev) => prev || workspace);
      try {
        window.sessionStorage.setItem(INTAKE_WORKSPACE_SESSION_KEY, workspace);
      } catch {
        // Ignore storage quota / privacy mode failures.
      }
    } else {
      try {
        const savedWorkspace = window.sessionStorage.getItem(
          INTAKE_WORKSPACE_SESSION_KEY,
        );
        if (savedWorkspace) {
          setCompanySlug((prev) => prev || savedWorkspace);
        }
      } catch {
        // Ignore storage read failures.
      }
    }
    if (tok) {
      setIntakeToken((prev) => prev || tok);
      try {
        window.sessionStorage.setItem(INTAKE_TOKEN_SESSION_KEY, tok);
      } catch {
        // Ignore storage quota / privacy mode failures.
      }
      params.delete("token");
      const cleanQuery = params.toString();
      const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
    } else {
      try {
        const savedTok = window.sessionStorage.getItem(INTAKE_TOKEN_SESSION_KEY);
        if (savedTok) {
          setIntakeToken((prev) => prev || savedTok);
        }
      } catch {
        // Ignore storage read failures.
      }
    }
  }, []);

  const handleAttachmentChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setErrorMessage("Supporting document must be 15 MB or smaller.");
      e.target.value = "";
      return;
    }
    setErrorMessage(null);
    const isSupportedText =
      file.type.startsWith("text/") || /\.(txt|md|csv)$/i.test(file.name);
    let textExcerpt: string | null = null;
    if (isSupportedText) {
      try {
        const raw = await file.text();
        textExcerpt = raw.trim().slice(0, 4000) || null;
      } catch {
        textExcerpt = null;
      }
    }
    setAttachedFile({
      name: file.name,
      sizeBytes: file.size,
      textExcerpt,
    });
  };

  const submitMutation = useMutation({
    mutationFn: () => {
      const attachmentAppendix = attachedFile
        ? `\n\n[Attached document: ${attachedFile.name} (${Math.max(1, Math.ceil(attachedFile.sizeBytes / 1024))} KB)]${attachedFile.textExcerpt ? `\n${attachedFile.textExcerpt}` : ""}`
        : "";
      return submitZeroSeatBusinessIntake(companySlug, {
        requester_name: requesterName.trim(),
        requester_email: requesterEmail.trim().toLowerCase(),
        business_unit: businessUnit.trim(),
        category,
        title: title.trim(),
        counterparty_name: counterpartyName.trim() || null,
        urgency,
        desired_by: desiredBy || null,
        contract_value_inr: contractValueInr
          ? Number.parseInt(contractValueInr, 10)
          : null,
        description: `${description.trim()}${attachmentAppendix}`,
        intake_token: intakeToken.trim() || null,
      });
    },
    onSuccess: (result) => {
      setErrorMessage(null);
      setCopiedReference(false);
      setReceipt(result);
    },
    onError: (err) => {
      setErrorMessage(
        apiErrorMessage(err, "Could not submit business legal intake request."),
      );
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (
      companySlug.trim().length < 2 ||
      requesterName.trim().length < 2 ||
      !requesterEmail.includes("@") ||
      businessUnit.trim().length < 2 ||
      title.trim().length < 3 ||
      description.trim().length < 10
    ) {
      setErrorMessage(
        "Please fill workspace handle, corporate email, department, request title, and description (at least 10 characters).",
      );
      return;
    }
    submitMutation.mutate();
  };

  const resetForm = () => {
    setReceipt(null);
    setTitle("");
    setCounterpartyName("");
    setDescription("");
    setContractValueInr("");
    setAttachedFile(null);
    setCopiedReference(false);
    setErrorMessage(null);
  };

  const copyTrackingReference = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard?.writeText(receipt.tracking_reference);
      setCopiedReference(true);
    } catch {
      setCopiedReference(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      <header className="flex items-center justify-between border-b border-[var(--color-line)] px-6 py-4 md:px-10">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold tracking-tight text-[var(--color-ink)]">
            CaseOps · Corporate legal front-door
          </span>
          <Badge tone="brand">Zero-seat business intake</Badge>
        </div>
        <Link
          href="/portal/sign-in"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Client portal sign-in
        </Link>
      </header>

      <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-10">
        {receipt ? (
          <Card boxed data-testid="intake-triage-receipt">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2
                    className="h-5 w-5 text-[var(--color-success-700)]"
                    aria-hidden
                  />
                  <CardTitle as="h1" className="text-lg">
                    Legal request submitted &amp; triaged
                  </CardTitle>
                </div>
                <Badge tone="success">Zero lawyer seats consumed</Badge>
              </div>
              <CardDescription>
                Routed directly to {receipt.company_name}&apos;s General Counsel
                intake queue on {formatLegalDateTime(receipt.submitted_at)}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 sm:grid-cols-2">
                <div>
                  <div className="text-xs text-[var(--color-mute)]">
                    Tracking reference
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <span
                      className="tabular-nums text-base font-bold text-[var(--color-ink)]"
                      data-testid="intake-tracking-reference"
                    >
                      {receipt.tracking_reference}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copyTrackingReference()}
                      data-testid="intake-copy-reference"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                      {copiedReference ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[var(--color-mute)]">
                    Routed practice area
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
                    {receipt.recommended_practice_area}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[var(--color-mute)]">
                    Automated triage priority
                  </div>
                  <div className="mt-1">
                    <Badge
                      tone={
                        receipt.assigned_priority === "urgent" ||
                        receipt.assigned_priority === "high"
                          ? "warning"
                          : "brand"
                      }
                    >
                      {receipt.assigned_priority.toUpperCase()}
                    </Badge>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[var(--color-mute)]">
                    First-response target SLA
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
                    Within {receipt.target_sla_hours} hours
                  </div>
                </div>
              </div>

              <div className="rounded-md border border-[var(--color-line)] p-3.5 text-sm">
                <div className="flex items-center gap-2 font-semibold text-[var(--color-ink)]">
                  <ShieldCheck
                    className="h-4 w-4 text-[var(--color-success-700)]"
                    aria-hidden
                  />
                  Conflict-of-interest screening
                </div>
                <p
                  className="mt-1 text-xs text-[var(--color-ink-2)]"
                  data-testid="intake-conflict-summary"
                >
                  Party screening queued for confidential review by the Legal
                  Conflicts Desk.
                </p>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={resetForm}
                data-testid="intake-submit-another"
              >
                <ClipboardCheck className="h-4 w-4" aria-hidden />
                Submit another business request
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card boxed>
            <CardHeader>
              <CardTitle as="h1" className="text-xl">
                Business-unit legal intake request
              </CardTitle>
              <CardDescription>
                Submit contract reviews, vendor onboarding, regulatory queries,
                or dispute notices directly to your legal team — no CaseOps
                seat required.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {errorMessage ? (
                <div
                  role="alert"
                  className="mb-4 rounded-md border border-[var(--color-line)] px-3.5 py-2.5 text-xs text-[var(--color-warning-700)]"
                >
                  {errorMessage}
                </div>
              ) : null}

              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="intake-company-slug">
                      Workspace handle
                    </Label>
                    <Input
                      id="intake-company-slug"
                      data-testid="intake-company-slug"
                      placeholder="e.g. aster-legal"
                      value={companySlug}
                      onChange={(e) => setCompanySlug(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="intake-business-unit">
                      Business unit / department
                    </Label>
                    <Input
                      id="intake-business-unit"
                      data-testid="intake-business-unit"
                      placeholder="e.g. Enterprise Sales APAC"
                      value={businessUnit}
                      onChange={(e) => setBusinessUnit(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="intake-requester-name">Your full name</Label>
                    <Input
                      id="intake-requester-name"
                      data-testid="intake-requester-name"
                      placeholder="e.g. Rohan Mehta"
                      value={requesterName}
                      onChange={(e) => setRequesterName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="intake-requester-email">
                      Corporate email
                    </Label>
                    <Input
                      id="intake-requester-email"
                      data-testid="intake-requester-email"
                      type="email"
                      placeholder="rohan.mehta@company.in"
                      value={requesterEmail}
                      onChange={(e) => setRequesterEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="intake-category">Request category</Label>
                    <select
                      id="intake-category"
                      data-testid="intake-category"
                      className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                      value={category}
                      onChange={(e) =>
                        setCategory(e.target.value as BusinessIntakeCategory)
                      }
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="intake-urgency">Business urgency</Label>
                    <select
                      id="intake-urgency"
                      data-testid="intake-urgency"
                      className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                      value={urgency}
                      onChange={(e) =>
                        setUrgency(e.target.value as BusinessIntakeUrgency)
                      }
                    >
                      <option value="low">Low — standard queue</option>
                      <option value="medium">Medium — this week</option>
                      <option value="high">High — quarter-end / priority</option>
                      <option value="urgent">
                        Urgent — statutory notice / escalation
                      </option>
                    </select>
                  </div>
                </div>

                <div>
                  <Label htmlFor="intake-title">Request title</Label>
                  <Input
                    id="intake-title"
                    data-testid="intake-title"
                    placeholder="e.g. Master CloudMSA Review with Zenith FinTech Pvt Ltd"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="intake-counterparty">
                      Counterparty (pre-conflict check)
                    </Label>
                    <Input
                      id="intake-counterparty"
                      data-testid="intake-counterparty"
                      placeholder="e.g. Zenith FinTech Pvt Ltd"
                      value={counterpartyName}
                      onChange={(e) => setCounterpartyName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="intake-value-inr">
                      Deal value (INR, optional)
                    </Label>
                    <Input
                      id="intake-value-inr"
                      type="number"
                      min={0}
                      placeholder="e.g. 25000000"
                      value={contractValueInr}
                      onChange={(e) => setContractValueInr(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="intake-desired-by">
                      Target completion date
                    </Label>
                    <DateInput
                      id="intake-desired-by"
                      value={desiredBy}
                      onChange={(e) => setDesiredBy(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="intake-description">
                    Background, key commercial terms &amp; specific questions
                  </Label>
                  <Textarea
                    id="intake-description"
                    data-testid="intake-description"
                    rows={4}
                    placeholder="Describe commercial context, data sharing scope, liability posture, or statutory deadline..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <Label htmlFor="intake-attachment-input">
                    Supporting document reference (optional)
                  </Label>
                  <input
                    id="intake-attachment-input"
                    data-testid="intake-attachment-input"
                    type="file"
                    accept=".pdf,.doc,.docx,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv"
                    onChange={(e) => void handleAttachmentChange(e)}
                    className="mt-1 block w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs text-[var(--color-ink)] file:mr-3 file:rounded file:border-0 file:bg-[var(--color-bg-2)] file:px-2.5 file:py-1 file:text-xs file:font-medium"
                  />
                  {attachedFile ? (
                    <div className="mt-2 space-y-1">
                      <div
                        className="flex items-center justify-between rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-1.5 text-xs text-[var(--color-ink)]"
                        data-testid="intake-attached-file"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span className="truncate font-medium">
                            {attachedFile.name}
                          </span>
                          <span className="text-[var(--color-mute)]">
                            ({Math.max(1, Math.ceil(attachedFile.sizeBytes / 1024))}{" "}
                            KB)
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label="Remove attached document"
                          onClick={() => setAttachedFile(null)}
                          className="ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                          <span>Remove</span>
                        </button>
                      </div>
                      {!attachedFile.textExcerpt ? (
                        <p className="text-[11px] text-[var(--color-mute)]">
                          Filename and size will be recorded on your request. Binary PDF/DOCX files are not uploaded through this form — share the file directly once legal opens the matter.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitMutation.isPending}
                  data-testid="intake-submit-button"
                >
                  <Send className="h-4 w-4" aria-hidden />
                  Submit request to legal intake desk
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </section>
    </main>
  );
}
