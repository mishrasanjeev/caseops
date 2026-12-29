"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Filter,
  CheckCircle2,
  Inbox,
  Loader2,
  Plus,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { enumLabel } from "@/lib/display-labels";
import { formatLegalDate } from "@/lib/dates";
import { MattersViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import {
  checkMatterCodeAvailable,
  createIntakeRequest,
  type IntakePriority,
  type IntakeRequest,
  type IntakeStatus,
  type MatterCodeAvailability,
  listIntakeRequests,
  promoteIntakeRequest,
  updateIntakeRequest,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import {
  emailError,
  meaningfulTextError,
  personOrOrgNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
import {
  isValidMatterCode,
  MATTER_CODE_MESSAGE,
  normalizeMatterCodeInput,
} from "@/lib/matter-code";

const STATUS_ORDER: IntakeStatus[] = [
  "new",
  "triaging",
  "in_progress",
  "completed",
  "rejected",
];

const STATUS_LABEL: Record<IntakeStatus, string> = {
  new: "New",
  triaging: "Triaging",
  in_progress: "In progress",
  completed: "Completed",
  rejected: "Rejected",
};

export default function IntakePage() {
  const canSubmit = useCapability("intake:submit");
  const canTriage = useCapability("intake:triage");
  const canPromote = useCapability("intake:promote");

  const [filter, setFilter] = useState<IntakeStatus | "all">("all");

  // Ram-BUG-002 (2026-04-22): the previous design re-fetched the
  // list with the active status filter as a query param, then
  // derived the per-status counts from the (now-filtered) list.
  // Result: clicking a tile dropped every other tile to 0 because
  // the count source was the same already-filtered subset, not the
  // full set. Fix: fetch the unfiltered set once, derive counts
  // from THAT, and apply the filter client-side. Intake is small
  // (dozens, not thousands) so a single page is fine.
  const listQuery = useQuery({
    queryKey: ["intake", "requests", "all"],
    queryFn: () => listIntakeRequests({ status: null }),
    enabled: canSubmit || canTriage || canPromote,
  });

  const allRequests = listQuery.data?.requests ?? [];
  const counts = STATUS_ORDER.reduce<Record<IntakeStatus, number>>(
    (acc, key) => {
      acc[key] = allRequests.filter((r) => r.status === key).length;
      return acc;
    },
    { new: 0, triaging: 0, in_progress: 0, completed: 0, rejected: 0 },
  );
  const visibleRequests =
    filter === "all"
      ? allRequests
      : allRequests.filter((r) => r.status === filter);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersToggleWrapRef = useRef<HTMLDivElement>(null);
  // Choosing a status answers with the queue, so on a phone the tiles close
  // and focus goes to the Filters button, not to the top of the page. On a
  // laptop the button is not shown, cannot take focus, and nothing moves.
  function chooseFilter(next: typeof filter) {
    setFilter(next);
    setFiltersOpen(false);
    filtersToggleWrapRef.current?.querySelector("button")?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Intake"
        description="Inbound requests from business units. Triage, assign, and promote to a matter when scope is clear."
        actions={canSubmit ? <NewIntakeDialog /> : null}
      />
      <MattersViews current="intake" />

      {!canSubmit ? (
        <EmptyState
          icon={Inbox}
          title="You don't have access to intake"
          description="Ask a workspace admin for access to intake."
        />
      ) : (
        <>
          {/* Below 1024 px the queue comes first and the status tiles open
              from this button. At 1024 px and wider the button is not shown
              and the tiles always are. */}
          <div className="lg:hidden" ref={filtersToggleWrapRef}>
            <Button
              type="button"
              variant="outline"
              aria-expanded={filtersOpen}
              aria-controls="intake-filters"
              onClick={() => setFiltersOpen((open) => !open)}
              data-testid="intake-filters-toggle"
            >
              <Filter className="h-4 w-4" aria-hidden />
              {filter === "all" ? "Filters" : "Filters (1)"}
            </Button>
          </div>
          <section
            id="intake-filters"
            className={`${filtersOpen ? "grid" : "hidden lg:grid"} gap-3 md:grid-cols-5`}
          >
            <StatusTile
              label="All"
              value={allRequests.length}
              active={filter === "all"}
              onClick={() => chooseFilter("all")}
            />
            {STATUS_ORDER.map((key) => (
              <StatusTile
                key={key}
                label={STATUS_LABEL[key]}
                value={counts[key]}
                active={filter === key}
                onClick={() => chooseFilter(key)}
              />
            ))}
          </section>

          {listQuery.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : listQuery.isError ? (
            <QueryErrorState
              title="Could not load intake queue"
              error={listQuery.error}
              onRetry={listQuery.refetch}
            />
          ) : visibleRequests.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title={filter === "all" ? "No intake requests" : `Nothing in ${STATUS_LABEL[filter as IntakeStatus]}`}
              description={
                filter === "all"
                  ? "Business units file requests here; the legal team triages and promotes them to matters."
                  : "Adjust the filter above to see other statuses."
              }
              action={canSubmit ? <NewIntakeDialog /> : undefined}
            />
          ) : (
            <ul className="flex flex-col gap-2" data-testid="intake-request-list">
              {visibleRequests.map((request) => (
                <IntakeRow
                  key={request.id}
                  request={request}
                  canTriage={canTriage}
                  canPromote={canPromote}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function StatusTile({
  label,
  value,
  active,
  onClick,
}: {
  label: string;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
        active
          ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)]"
          : "border-[var(--color-line)] bg-white hover:bg-[var(--color-bg-2)]"
      }`}
    >
      <span className="text-xs font-medium text-[var(--color-mute)]">
        {label}
      </span>
      <span className="tabular text-lg font-semibold text-[var(--color-ink)]">
        {value}
      </span>
    </button>
  );
}

function IntakeRow({
  request,
  canTriage,
  canPromote,
}: {
  request: IntakeRequest;
  canTriage: boolean;
  canPromote: boolean;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [triageNotes, setTriageNotes] = useState(request.triage_notes ?? "");
  const triageNotesError = meaningfulTextError(triageNotes, "Triage notes", {
    required: false,
    minLength: 2,
    maxLength: 8000,
    allowMultiline: true,
  });

  const updateMutation = useMutation({
    mutationFn: (partial: {
      status?: IntakeStatus;
      priority?: IntakePriority;
      triageNotes?: string;
    }) =>
      updateIntakeRequest({
        requestId: request.id,
        status: partial.status,
        priority: partial.priority,
        triageNotes: partial.triageNotes,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["intake", "requests"] });
      toast.success("Intake request updated.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update request.")),
  });

  const promoteMutation = useMutation({
    mutationFn: (matterCode: string) =>
      promoteIntakeRequest({ requestId: request.id, matterCode }),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ["intake", "requests"] });
      toast.success(`Promoted to matter ${updated.linked_matter_code}.`);
      setOpen(false);
      if (updated.linked_matter_id) {
        router.push(`/app/matters/${updated.linked_matter_id}`);
      }
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not promote request.")),
  });

  const priorityColor: Record<IntakePriority, string> = {
    low: "bg-[var(--color-bg-3)] text-[var(--color-ink-2)] border-[var(--color-line)]",
    medium: "bg-[var(--color-brand-50)] text-[var(--color-brand-700)] border-[var(--color-brand-200)]",
    high: "text-[var(--color-warning-700)] border-[var(--color-line)]",
    urgent: "text-[var(--color-danger-700)] border-[var(--color-line)]",
  };

  return (
    <li className="rounded-lg border border-[var(--color-line)] bg-white p-3">
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 text-left"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge status={request.status} />
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium ${priorityColor[request.priority]}`}
            >
              {enumLabel(request.priority)}
            </span>
            <span className="text-[var(--color-mute)]">
              {enumLabel(request.category)}
            </span>
            {request.linked_matter_code ? (
              <span className="tabular-nums text-[var(--color-brand-700)]">
                → {request.linked_matter_code}
              </span>
            ) : null}
          </div>
          <div className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
            {request.title}
          </div>
          <div className="text-xs text-[var(--color-mute)]">
            {request.requester_name}
            {request.business_unit ? ` · ${request.business_unit}` : ""}
            {request.desired_by ? ` · wants it by ${formatLegalDate(request.desired_by)}` : ""}
          </div>
        </div>
        <ArrowUpRight
          className={`h-4 w-4 shrink-0 text-[var(--color-mute)] transition-transform ${open ? "rotate-45" : ""}`}
          aria-hidden
        />
      </button>

      {open ? (
        <div className="mt-3 flex flex-col gap-3 border-t border-[var(--color-line-2)] pt-3">
          <p className="whitespace-pre-wrap text-sm text-[var(--color-ink-2)]">
            {request.description}
          </p>

          {canTriage || (canPromote && request.promotable) ? (
            <div className="flex flex-wrap items-center gap-2">
              {canTriage ? (
                <>
                  <Select
                    value={request.status}
                    onValueChange={(value) =>
                      updateMutation.mutate({ status: value as IntakeStatus })
                    }
                  >
                    <SelectTrigger className="w-40" aria-label="Update status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUS_ORDER.map((status) => (
                        <SelectItem key={status} value={status}>
                          {STATUS_LABEL[status]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={request.priority}
                    onValueChange={(value) =>
                      updateMutation.mutate({ priority: value as IntakePriority })
                    }
                  >
                    <SelectTrigger className="w-36" aria-label="Update priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              ) : null}
              {canPromote && request.promotable ? (
                <PromoteButton
                  busy={promoteMutation.isPending}
                  onConfirm={(code) => promoteMutation.mutate(code)}
                  errorDetail={
                    promoteMutation.isError
                      ? (promoteMutation.error instanceof ApiError
                          ? promoteMutation.error.detail
                          : "Could not promote request.")
                      : null
                  }
                />
              ) : null}
            </div>
          ) : null}

          {canTriage ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`triage-${request.id}`} className="text-xs">
                Triage notes
              </Label>
              <Textarea
                id={`triage-${request.id}`}
                rows={2}
                value={triageNotes}
                aria-invalid={Boolean(triageNotesError) || undefined}
                aria-describedby={
                  triageNotesError ? `triage-${request.id}-error` : undefined
                }
                onChange={(event) => setTriageNotes(event.target.value)}
                onBlur={() => {
                  if (triageNotesError) return;
                  if (triageNotes !== (request.triage_notes ?? "")) {
                    updateMutation.mutate({ triageNotes });
                  }
                }}
                data-testid={`intake-triage-notes-${request.id}`}
              />
              {triageNotesError ? (
                <p
                  id={`triage-${request.id}-error`}
                  role="alert"
                  className="text-xs text-[var(--color-danger-500,#c53030)]"
                >
                  {triageNotesError}
                </p>
              ) : null}
            </div>
          ) : request.triage_notes ? (
            <div className="text-xs text-[var(--color-mute)]">
              Triage notes: {request.triage_notes}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function PromoteButton({
  busy,
  onConfirm,
  errorDetail,
}: {
  busy: boolean;
  onConfirm: (matterCode: string) => void;
  errorDetail: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");

  // Strict Ledger #3 (2026-04-22): pre-submit availability check so
  // the user never reaches a failed submit on a known-dup. Debounced
  // 350ms so a typing burst issues at most one GET. The fetch is
  // tenant-scoped (server reads context.company.id), and the result
  // gives us the SAME normalised + suggestion shape the post-submit
  // error path was already showing — but BEFORE the click. The
  // post-submit error path (errorDetail / suggestNextMatterCode)
  // stays as a backstop for a race where two users grab the same
  // code in the 350ms window.
  const [availability, setAvailability] =
    useState<MatterCodeAvailability | null>(null);
  const trimmedCode = code.trim();
  const normalisedCode = normalizeMatterCodeInput(code);
  const codeFormatError =
    trimmedCode.length >= 2 && normalisedCode.includes("--")
      ? "Matter code cannot contain consecutive hyphens ('--')."
      : trimmedCode.length >= 2 && !isValidMatterCode(trimmedCode)
        ? MATTER_CODE_MESSAGE
        : null;
  useEffect(() => {
    if (!open || trimmedCode.length < 2 || codeFormatError) {
      setAvailability(null);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(() => {
      checkMatterCodeAvailable(trimmedCode)
        .then((res) => {
          if (!cancelled) setAvailability(res);
        })
        .catch(() => {
          // Network blip → don't block the submit; fall back to the
          // post-submit error path. The user will still get the
          // "already in use" toast + auto-suggest if the code IS
          // taken — we just lose the pre-emptive disable.
          if (!cancelled) setAvailability(null);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [trimmedCode, codeFormatError, open]);

  // Post-submit error path (backstop for the pre-flight race).
  const codeInUseFromError =
    errorDetail !== null && /already in use/i.test(errorDetail);
  // Pre-flight result is authoritative when available; the error
  // path is only used when the pre-flight returned null (network
  // blip) and the user still managed to submit a dup.
  const codeInUse =
    availability !== null
      ? !availability.available && availability.normalised === normalisedCode
      : codeInUseFromError;
  const suggestion =
    availability?.suggestion ??
    (codeInUseFromError ? suggestNextMatterCode(trimmedCode) : null);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={busy}>
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden />
          )}
          Promote to matter
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Promote intake to matter</DialogTitle>
          <DialogDescription>
            Pick a matter code. You can edit matter details (practice area, forum) on the matter page afterwards.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Label htmlFor="promote-matter-code">Matter code</Label>
          <Input
            id="promote-matter-code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="INT-2026-0001"
            aria-invalid={codeInUse || codeFormatError ? true : undefined}
            data-testid="intake-promote-code"
          />
          {codeFormatError ? (
            <div
              className="rounded-md border border-[var(--color-danger-500,#c53030)]/30 p-2 text-xs text-[var(--color-danger-500,#c53030)]"
              role="alert"
            >
              {codeFormatError}
            </div>
          ) : null}
          {codeInUse ? (
            <div
              className="flex flex-col gap-2 rounded-md border border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] p-2 text-xs text-[var(--color-warn-700)]"
              role="alert"
            >
              <span>
                Matter code <span className="tabular-nums">{code.trim()}</span> is already in use.
              </span>
              {suggestion ? (
                <button
                  type="button"
                  className="self-start rounded-md border border-[var(--color-warn-600)]/40 bg-white px-2 py-0.5 tabular-nums text-[var(--color-warn-700)] hover:bg-[var(--color-warn-50)]"
                  onClick={() => setCode(suggestion)}
                  data-testid="intake-promote-suggest"
                >
                  Try {suggestion}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              normalisedCode.length < 2 ||
              Boolean(codeFormatError) ||
              codeInUse
            }
            onClick={() => onConfirm(normalisedCode)}
            data-testid="intake-promote-confirm"
          >
            Create matter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/**
 * Given a matter code like `"CORP-ARB-99"`, suggest the next available
 * one by bumping the trailing numeric segment: `"CORP-ARB-100"`. If the
 * code has no trailing digits, append `-2`. Pure function — exported
 * for unit testing.
 */
export function suggestNextMatterCode(current: string): string | null {
  const trimmed = current.trim();
  if (trimmed.length < 2) return null;
  const match = /^(.*?)(\d+)$/.exec(trimmed);
  if (match) {
    const [, prefix, digits] = match;
    const next = String(Number(digits) + 1).padStart(digits.length, "0");
    return `${prefix}${next}`;
  }
  return `${trimmed}-2`;
}

const newIntakeSchema = z.object({
  title: z.string().superRefine((value, ctx) => {
    const err = meaningfulTextError(value, "Title", {
      required: true,
      minLength: 3,
      maxLength: 255,
    });
    if (err) ctx.addIssue({ code: "custom", message: err });
  }),
  category: z.enum([
    "contract_review",
    "policy_question",
    "litigation_support",
    "compliance",
    "employment",
    "ip_trademark",
    "m_and_a",
    "regulatory",
    "other",
  ]),
  priority: z.enum(["low", "medium", "high", "urgent"]),
  requester_name: z.string().superRefine((value, ctx) => {
    const err = personOrOrgNameError(value, "Requester name", {
      required: true,
      minLength: 2,
      maxLength: 255,
    });
    if (err) ctx.addIssue({ code: "custom", message: err });
  }),
  requester_email: z
    .string()
    .optional()
    .or(z.literal(""))
    .superRefine((value, ctx) => {
      const err = emailError(value, "Email", false);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  business_unit: z
    .string()
    .optional()
    .or(z.literal(""))
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Business unit", {
        required: false,
        minLength: 2,
        maxLength: 120,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  description: z.string().superRefine((value, ctx) => {
    const err = meaningfulTextError(value, "Description", {
      required: true,
      minLength: 10,
      maxLength: 8000,
      allowMultiline: true,
    });
    if (err) ctx.addIssue({ code: "custom", message: err });
  }),
  desired_by: z
    .string()
    .optional()
    .or(z.literal(""))
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Desired by");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
});
type NewIntakeValues = z.infer<typeof newIntakeSchema>;

function NewIntakeDialog() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const form = useForm<NewIntakeValues>({
    resolver: zodResolver(newIntakeSchema),
    defaultValues: {
      title: "",
      category: "contract_review",
      priority: "medium",
      requester_name: "",
      requester_email: "",
      business_unit: "",
      description: "",
      desired_by: "",
    },
  });

  const mutation = useMutation({
    mutationFn: (values: NewIntakeValues) =>
      createIntakeRequest({
        title: values.title.trim(),
        category: values.category,
        priority: values.priority,
        requesterName: values.requester_name.trim(),
        requesterEmail: values.requester_email?.trim() || null,
        businessUnit: values.business_unit?.trim() || null,
        description: values.description.trim(),
        desiredBy: values.desired_by || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["intake", "requests"] });
      toast.success("Intake request filed.");
      form.reset();
      setOpen(false);
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not file request.")),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-intake-trigger">
          <Plus className="h-4 w-4" aria-hidden /> New request
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>File a new intake request</DialogTitle>
          <DialogDescription>
            The legal team will triage and decide whether to promote this to a
            matter.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          aria-label="New intake request"
        >
          <Field id="intake-title" label="Title" error={form.formState.errors.title?.message}>
            <Input
              id="intake-title"
              placeholder="Review vendor MSA"
              aria-invalid={Boolean(form.formState.errors.title) || undefined}
              {...form.register("title")}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="intake-category" label="Category">
              <Select
                value={form.watch("category")}
                onValueChange={(value) =>
                  form.setValue("category", value as NewIntakeValues["category"])
                }
              >
                <SelectTrigger id="intake-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="contract_review">Contract review</SelectItem>
                  <SelectItem value="policy_question">Policy question</SelectItem>
                  <SelectItem value="litigation_support">Litigation support</SelectItem>
                  <SelectItem value="compliance">Compliance</SelectItem>
                  <SelectItem value="employment">Employment</SelectItem>
                  <SelectItem value="ip_trademark">IP / Trademark</SelectItem>
                  <SelectItem value="m_and_a">M&A</SelectItem>
                  <SelectItem value="regulatory">Regulatory</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id="intake-priority" label="Priority">
              <Select
                value={form.watch("priority")}
                onValueChange={(value) =>
                  form.setValue("priority", value as NewIntakeValues["priority"])
                }
              >
                <SelectTrigger id="intake-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="urgent">Urgent</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              id="intake-requester-name"
              label="Your name"
              error={form.formState.errors.requester_name?.message}
            >
              <Input
                id="intake-requester-name"
                aria-invalid={Boolean(form.formState.errors.requester_name) || undefined}
                {...form.register("requester_name")}
              />
            </Field>
            <Field
              id="intake-business-unit"
              label="Business unit (optional)"
              error={form.formState.errors.business_unit?.message}
            >
              <Input
                id="intake-business-unit"
                aria-invalid={Boolean(form.formState.errors.business_unit) || undefined}
                {...form.register("business_unit")}
              />
            </Field>
          </div>
          <Field
            id="intake-email"
            label="Email (optional)"
            error={form.formState.errors.requester_email?.message}
          >
            <Input
              id="intake-email"
              type="email"
              aria-invalid={Boolean(form.formState.errors.requester_email) || undefined}
              {...form.register("requester_email")}
            />
          </Field>
          <Field
            id="intake-desired-by"
            label="Desired by (optional)"
            error={form.formState.errors.desired_by?.message}
          >
            <Controller
              control={form.control}
              name="desired_by"
              render={({ field }) => (
                <Input
                  id="intake-desired-by"
                  type="date"
                  aria-invalid={Boolean(form.formState.errors.desired_by) || undefined}
                  name={field.name}
                  value={field.value ?? ""}
                  onChange={(e) => field.onChange(e.target.value)}
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />
          </Field>
          <Field
            id="intake-description"
            label="Describe the request"
            error={form.formState.errors.description?.message}
          >
            <Textarea
              id="intake-description"
              rows={4}
              placeholder="Attach as much context as possible — vendor name, business goal, risk concerns…"
              aria-invalid={Boolean(form.formState.errors.description) || undefined}
              {...form.register("description")}
            />
          </Field>

          <DialogFooter>
            <Button
              variant="ghost"
              type="button"
              onClick={() => setOpen(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="new-intake-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Filing…
                </>
              ) : (
                "File request"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-[var(--color-danger-500,#c53030)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// Icon placeholders retained so `lucide-react` tree-shakes identically
// when the server-side rendering pass picks them up; they are referenced
// above in PromoteButton via CheckCircle2 and the warn/reject toasts
// surface the remaining semantics.
void AlertTriangle;
void XCircle;
