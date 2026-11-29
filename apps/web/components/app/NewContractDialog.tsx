"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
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
import { apiErrorMessage } from "@/lib/api/config";
import {
  CONTRACT_TYPE_OPTIONS,
  createContract,
  type ContractTypeKey,
} from "@/lib/api/endpoints";
import { CONTRACT_CURRENCIES, parseContractValueInput } from "@/lib/contract-commercial";

const schema = z.object({
  title: z.string().min(3, "At least 3 characters."),
  contract_code: z
    .string()
    .min(2, "At least 2 characters.")
    .max(40, "Keep it short and unique.")
    .regex(/^[A-Za-z0-9\-_/]+$/, "Letters, digits, hyphen, underscore, slash only."),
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
  contract_type_notes: z.string().max(1000).optional().or(z.literal("")),
  counterparty_name: z.string().min(2).max(255).optional().or(z.literal("")),
  status: z.enum(["draft", "under_review", "negotiation", "executed", "expired", "terminated"]),
  effective_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  jurisdiction: z.string().max(120).optional().or(z.literal("")),
  summary: z.string().max(2000).optional().or(z.literal("")),
  currency: z.enum(CONTRACT_CURRENCIES),
  total_value: z.string().superRefine((value, ctx) => {
    const parsed = parseContractValueInput(value);
    if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
  }),
});

type FormValues = z.infer<typeof schema>;

export function NewContractDialog() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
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

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const selectedType = CONTRACT_TYPE_OPTIONS.find(
        (option) => option.value === values.contract_type_key,
      );
      const typeNotes = values.contract_type_notes?.trim() || null;
      return createContract({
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
        effectiveOn: values.effective_on || null,
        expiresOn: values.expires_on || null,
        jurisdiction: values.jurisdiction?.trim() || null,
        summary: values.summary?.trim() || null,
        currency: values.currency,
        totalValueMinor: (() => {
          const parsed = parseContractValueInput(values.total_value);
          return parsed.ok ? parsed.minor : null;
        })(),
      });
    },
    onSuccess: async (contract) => {
      await queryClient.invalidateQueries({ queryKey: ["contracts", "list"] });
      toast.success("Contract created");
      form.reset();
      setOpen(false);
      const id = (contract as { id?: string })?.id;
      if (id) router.push(`/app/contracts/${id}`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not create contract."));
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
            Set up the contract record. You can upload the actual document
            after and let CaseOps extract clauses, obligations, and run the
            playbook comparison.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          aria-label="New contract"
        >
          <Field
            id="contract-title"
            label="Title"
            error={form.formState.errors.title?.message}
          >
            <Input
              id="contract-title"
              placeholder="MSA with Acme India"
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
                {...form.register("contract_code")}
              />
            </Field>
            <Field id="contract-type" label="Type">
              <Select
                value={form.watch("contract_type_key")}
                onValueChange={(value) =>
                  form.setValue("contract_type_key", value as ContractTypeKey)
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
            <Field id="contract-type-notes" label="Other type label">
              <Input
                id="contract-type-notes"
                placeholder="Distribution agreement"
                {...form.register("contract_type_notes")}
              />
            </Field>
          ) : null}

          <Field id="counterparty" label="Counterparty (optional)">
            <Input
              id="counterparty"
              placeholder="Acme India Pvt Ltd"
              {...form.register("counterparty_name")}
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id="effective-on" label="Effective on">
              <Input
                id="effective-on"
                type="date"
                {...form.register("effective_on")}
              />
            </Field>
            <Field id="expires-on" label="Expires on">
              <Input
                id="expires-on"
                type="date"
                {...form.register("expires_on")}
              />
            </Field>
          </div>

          <Field id="contract-status" label="Status">
            <Select
              value={form.watch("status")}
              onValueChange={(value) =>
                form.setValue("status", value as FormValues["status"])
              }
            >
              <SelectTrigger id="contract-status">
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem]">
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
            <Field id="contract-currency" label="Currency">
              <Select
                value={form.watch("currency")}
                onValueChange={(value) =>
                  form.setValue("currency", value as FormValues["currency"])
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

          <Field id="jurisdiction" label="Jurisdiction">
            <Input id="jurisdiction" {...form.register("jurisdiction")} />
          </Field>

          <Field id="contract-summary" label="Summary (optional)">
            <Textarea id="contract-summary" rows={3} {...form.register("summary")} />
          </Field>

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
