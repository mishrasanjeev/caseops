"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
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
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import {
  CONTRACT_TYPE_OPTIONS,
  createContract,
  type ContractTypeKey,
} from "@/lib/api/endpoints";
import { uploadContractAttachment } from "@/lib/api/endpoints-contracts";
import { cn } from "@/lib/cn";
import { CONTRACT_CURRENCIES, parseContractValueInput } from "@/lib/contract-commercial";
import {
  hasLetter,
  meaningfulTextError,
  validCalendarDateError,
} from "@/lib/field-validation";

const CONTRACT_CODE_RE = /^[A-Za-z0-9\-_/]+$/;

const schema = z
  .object({
    title: z.string().superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Title", {
        required: true,
        minLength: 3,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
    contract_code: z.string().superRefine((value, ctx) => {
      const trimmed = value.trim();
      if (!trimmed) {
        ctx.addIssue({ code: "custom", message: "Contract code is required." });
        return;
      }
      if (trimmed.length < 2) {
        ctx.addIssue({ code: "custom", message: "At least 2 characters." });
        return;
      }
      if (trimmed.length > 80) {
        ctx.addIssue({ code: "custom", message: "Keep it short and unique (max 80 characters)." });
        return;
      }
      if (!CONTRACT_CODE_RE.test(trimmed)) {
        ctx.addIssue({
          code: "custom",
          message: "Letters, digits, hyphen, underscore, slash only.",
        });
        return;
      }
      if (!hasLetter(trimmed)) {
        ctx.addIssue({
          code: "custom",
          message: "Contract code must include at least one letter (cannot be only numbers or symbols).",
        });
      }
    }),
    contract_type_key: z.enum([
      "agreement",
      "nda",
      "addendum",
      "purchase_order",
      "master_services_agreement",
      "statement_of_work",
      "lease",
      "employment",
      "settlement",
      "amendment",
      "other",
    ]),
    contract_type_notes: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = meaningfulTextError(value, "Other type label", {
          minLength: 2,
          maxLength: 1000,
        });
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    counterparty_name: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = meaningfulTextError(value, "Counterparty", {
          minLength: 2,
          maxLength: 255,
        });
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    status: z.enum(["draft", "under_review", "negotiation", "executed", "expired", "terminated"]),
    effective_on: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = validCalendarDateError(value, "Effective date");
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    expires_on: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = validCalendarDateError(value, "Expiry date");
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    jurisdiction: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = meaningfulTextError(value, "Jurisdiction", {
          minLength: 2,
          maxLength: 255,
        });
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    summary: z
      .string()
      .optional()
      .or(z.literal(""))
      .superRefine((value, ctx) => {
        const err = meaningfulTextError(value, "Summary", {
          minLength: 2,
          maxLength: 4000,
        });
        if (err) ctx.addIssue({ code: "custom", message: err });
      }),
    currency: z.enum(CONTRACT_CURRENCIES),
    total_value: z.string().superRefine((value, ctx) => {
      const parsed = parseContractValueInput(value);
      if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
    }),
  })
  .superRefine((values, ctx) => {
    const eff = values.effective_on?.trim();
    const exp = values.expires_on?.trim();
    if (
      eff &&
      exp &&
      !validCalendarDateError(eff, "Effective date") &&
      !validCalendarDateError(exp, "Expiry date") &&
      exp < eff
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["expires_on"],
        message: "Expiry date cannot be before the effective date.",
      });
    }
  });

type FormValues = z.infer<typeof schema>;

const CORE_FIELDS = [
  "title",
  "contract_code",
  "contract_type_key",
  "contract_type_notes",
  "counterparty_name",
] as const satisfies readonly (keyof FormValues)[];

const DETAIL_FIELDS = [
  "effective_on",
  "expires_on",
  "status",
  "total_value",
  "currency",
  "jurisdiction",
  "summary",
] as const satisfies readonly (keyof FormValues)[];

export function NewContractDialog() {
  const [open, setOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const detailsId = `new-contract-details-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const router = useRouter();
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      title: "",
      contract_code: "",
      contract_type_key: "master_services_agreement",
      contract_type_notes: "",
      counterparty_name: "",
      status: "draft",
      effective_on: "",
      expires_on: "",
      jurisdiction: "India",
      summary: "",
      currency: "INR",
      total_value: "",
    },
  });

  const getValues = form.getValues;
  useEffect(() => {
    if (!open) return;
    const starting = form.formState.defaultValues ?? {};
    setDetailsOpen(
      DETAIL_FIELDS.some((field) => getValues(field) !== (starting[field] ?? "")),
    );
  }, [open, form.formState.defaultValues, getValues]);

  const [focusDetail, setFocusDetail] = useState<(typeof DETAIL_FIELDS)[number] | null>(null);
  const setFocus = form.setFocus;
  useEffect(() => {
    if (!focusDetail || !detailsOpen) return;
    setFocus(focusDetail);
    setFocusDetail(null);
  }, [detailsOpen, focusDetail, setFocus]);

  const mutation = useMutation({
    mutationFn: async (
      values: FormValues,
    ): Promise<{ contract: unknown; uploadError: unknown | null }> => {
      const selectedType = CONTRACT_TYPE_OPTIONS.find(
        (option) => option.value === values.contract_type_key,
      );
      const typeNotes = values.contract_type_notes?.trim() || null;
      const created = await createContract({
        title: values.title.trim(),
        contractCode: values.contract_code.trim().toUpperCase(),
        contractType:
          values.contract_type_key === "other" && typeNotes
            ? typeNotes
            : selectedType?.label ?? "Agreement",
        contractTypeKey: values.contract_type_key,
        contractTypeNotes: typeNotes,
        counterpartyName: values.counterparty_name?.trim() || null,
        status: values.status,
        effectiveOn: values.effective_on?.trim() || null,
        expiresOn: values.expires_on?.trim() || null,
        jurisdiction: values.jurisdiction?.trim() || null,
        summary: values.summary?.trim() || null,
        currency: values.currency,
        totalValueMinor: (() => {
          const parsed = parseContractValueInput(values.total_value);
          return parsed.ok ? parsed.minor : null;
        })(),
      });
      const createdId = (created as { id?: string })?.id;
      if (selectedFile && createdId) {
        try {
          await uploadContractAttachment({
            contractId: createdId,
            file: selectedFile,
          });
        } catch (uploadError) {
          return { contract: created, uploadError };
        }
      }
      return { contract: created, uploadError: null };
    },
    onSuccess: async ({ contract, uploadError }) => {
      const id = (contract as { id?: string })?.id;
      await queryClient.invalidateQueries({ queryKey: ["contracts", "list"] });
      if (id) {
        await queryClient.invalidateQueries({
          queryKey: ["contracts", id, "workspace"],
        });
      }
      if (uploadError) {
        toast.error(
          `Contract created, but document upload failed: ${apiErrorMessage(uploadError, "Upload the file from the contract workspace.")}`,
        );
      } else {
        toast.success("Contract created");
      }
      form.reset();
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setDetailsOpen(false);
      setOpen(false);
      if (id) router.push(`/app/contracts/${id}`);
    },
    onError: (err) => {
      const message = apiErrorMessage(err, "Could not create contract.");
      if (err instanceof ApiError && err.status === 409 && /code/i.test(message)) {
        form.setError("contract_code", { message });
      }
      toast.error(message);
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-contract-trigger">
          <Plus className="h-4 w-4" aria-hidden /> New contract
        </Button>
      </DialogTrigger>
      {/* Ram-BUG-004 (2026-04-22): on narrow viewports the dialog
          rendered with the form taller than the screen and the
          submit/cancel buttons fell below the fold with no scroll
          affordance. Cap the height at 90vh + scroll the body so
          the footer is always reachable. The grid-cols-2 fields
          below also stack vertically on mobile via the
          grid-cols-1 sm: prefix added at the same time. */}
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create a new contract</DialogTitle>
          <DialogDescription>
            Set up the contract record and optionally attach the document right
            away so CaseOps can extract clauses, obligations, and run playbook
            comparisons.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit(
            (values) => mutation.mutate(values),
            (errors) => {
              const firstDetail = DETAIL_FIELDS.find((field) => errors[field]);
              if (!firstDetail) return;
              setDetailsOpen(true);
              const hasCoreError = CORE_FIELDS.some((field) => errors[field]);
              if (!hasCoreError) {
                setFocusDetail(firstDetail);
              }
            },
          )}
          noValidate
          aria-label="New contract"
        >
          {/* Rule R1: 5 core controls visible immediately. */}
          <Field
            id="contract-title"
            label="Title"
            error={form.formState.errors.title?.message}
          >
            <Input
              id="contract-title"
              placeholder="MSA with Acme India"
              aria-invalid={Boolean(form.formState.errors.title)}
              {...form.register("title")}
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              id="contract-code"
              label="Code"
              error={form.formState.errors.contract_code?.message}
            >
              <Input
                id="contract-code"
                placeholder="C-ACME-001"
                aria-invalid={Boolean(form.formState.errors.contract_code)}
                {...form.register("contract_code")}
              />
            </Field>
            <Field
              id="contract-type"
              label="Type"
              error={form.formState.errors.contract_type_key?.message}
            >
              <Select
                value={form.watch("contract_type_key")}
                onValueChange={(value) =>
                  form.setValue("contract_type_key", value as ContractTypeKey, {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger id="contract-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONTRACT_TYPE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          {form.watch("contract_type_key") === "other" ? (
            <Field
              id="contract-type-notes"
              label="Other type label"
              error={form.formState.errors.contract_type_notes?.message}
            >
              <Input
                id="contract-type-notes"
                placeholder="Distribution agreement"
                aria-invalid={Boolean(form.formState.errors.contract_type_notes)}
                {...form.register("contract_type_notes")}
              />
            </Field>
          ) : null}

          <Field
            id="counterparty"
            label="Counterparty (optional)"
            error={form.formState.errors.counterparty_name?.message}
          >
            <Input
              id="counterparty"
              placeholder="Acme India Pvt Ltd"
              aria-invalid={Boolean(form.formState.errors.counterparty_name)}
              {...form.register("counterparty_name")}
            />
          </Field>

          <Field id="new-contract-file" label="Contract document (optional)">
            <input
              ref={fileInputRef}
              id="new-contract-file"
              data-testid="new-contract-file"
              type="file"
              accept=".pdf,.doc,.docx,.txt,.rtf"
              onChange={(event) =>
                setSelectedFile(event.target.files?.[0] ?? null)
              }
              className="flex w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)] file:mr-3 file:rounded file:border-0 file:bg-[var(--color-bg-2)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
            />
          </Field>

          <div>
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              data-testid="new-contract-more-details"
              onClick={() => setDetailsOpen((current) => !current)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={cn("h-4 w-4 transition-transform", detailsOpen ? "" : "-rotate-90")}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Effective and expiry dates, status, contract value, jurisdiction, and summary. All optional.
            </p>
          </div>

          <div
            id={detailsId}
            hidden={!detailsOpen}
            data-testid="new-contract-details"
            className={cn("flex flex-col gap-4", !detailsOpen && "hidden")}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                id="effective-on"
                label="Effective on"
                error={form.formState.errors.effective_on?.message}
              >
                <Controller
                  control={form.control}
                  name="effective_on"
                  render={({ field }) => (
                    <Input
                      id="effective-on"
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={Boolean(form.formState.errors.effective_on)}
                    />
                  )}
                />
              </Field>
              <Field
                id="expires-on"
                label="Expires on"
                error={form.formState.errors.expires_on?.message}
              >
                <Controller
                  control={form.control}
                  name="expires_on"
                  render={({ field }) => (
                    <Input
                      id="expires-on"
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={Boolean(form.formState.errors.expires_on)}
                    />
                  )}
                />
              </Field>
            </div>

            <Field
              id="contract-status"
              label="Status"
              error={form.formState.errors.status?.message}
            >
              <Select
                value={form.watch("status")}
                onValueChange={(value) =>
                  form.setValue("status", value as FormValues["status"], {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger id="contract-status" data-testid="new-contract-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="under_review">Under review</SelectItem>
                  <SelectItem value="negotiation">Negotiation</SelectItem>
                  <SelectItem value="executed">Executed</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="terminated">Terminated</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <Field
                id="contract-value"
                label="Contract value (optional)"
                error={form.formState.errors.total_value?.message}
              >
                <Input
                  id="contract-value"
                  className="tabular"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="2,50,000.50"
                  aria-invalid={Boolean(form.formState.errors.total_value)}
                  {...form.register("total_value")}
                />
              </Field>
              <Field
                id="contract-currency"
                label="Currency"
                error={form.formState.errors.currency?.message}
              >
                <Select
                  value={form.watch("currency")}
                  onValueChange={(value) =>
                    form.setValue("currency", value as FormValues["currency"], {
                      shouldValidate: true,
                    })
                  }
                >
                  <SelectTrigger id="contract-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTRACT_CURRENCIES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field
              id="jurisdiction"
              label="Jurisdiction"
              error={form.formState.errors.jurisdiction?.message}
            >
              <Input
                id="jurisdiction"
                aria-invalid={Boolean(form.formState.errors.jurisdiction)}
                {...form.register("jurisdiction")}
              />
            </Field>

            <Field
              id="contract-summary"
              label="Summary (optional)"
              error={form.formState.errors.summary?.message}
            >
              <Textarea
                id="contract-summary"
                rows={3}
                aria-invalid={Boolean(form.formState.errors.summary)}
                {...form.register("summary")}
              />
            </Field>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="new-contract-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Creating…
                </>
              ) : (
                "Create contract"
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
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={errorId} className="text-xs text-[var(--color-danger-500,#c53030)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
