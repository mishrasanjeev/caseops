"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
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
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import { apiErrorMessage } from "@/lib/api/config";
import { createMatterInvoice } from "@/lib/api/endpoints";
import { parseGstin } from "@/lib/client-identifiers";
import {
  addressTextError,
  meaningfulTextError,
  personOrOrgNameError,
  placeNameError,
  sacHsnError,
  validCalendarDateError,
} from "@/lib/field-validation";

const schema = z.object({
  invoice_number: z
    .string()
    .max(80, "Keep it under 80.")
    .regex(/^[A-Za-z0-9\-_/]+$/, "Letters, digits, hyphen, underscore, slash only.")
    .optional()
    .or(z.literal("")),
  issued_on: z.string().superRefine((value, ctx) => {
    const err = validCalendarDateError(value, "Invoice date", { required: true });
    if (err) ctx.addIssue({ code: "custom", message: err });
  }),
  due_on: z
    .string()
    .optional()
    .or(z.literal(""))
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Due date");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  client_name: z
    .string()
    .max(255)
    .optional()
    .superRefine((value, ctx) => {
      const err = personOrOrgNameError(value, "Client billing name", {
        required: false,
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  client_billing_address: z
    .string()
    .max(4000)
    .optional()
    .superRefine((value, ctx) => {
      const err = addressTextError(value, "Client billing address", {
        required: false,
        minLength: 2,
        maxLength: 4000,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  client_gstin: z
    .string()
    .max(32)
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const parsed = parseGstin(value);
      if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
    }),
  place_of_supply: z
    .string()
    .max(120)
    .optional()
    .superRefine((value, ctx) => {
      const err = placeNameError(value, "Place of supply", {
        required: false,
        minLength: 2,
        maxLength: 120,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  sac_hsn: z
    .string()
    .max(32)
    .optional()
    .superRefine((value, ctx) => {
      const err = sacHsnError(value);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  tds_deducted_rupees: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().or(z.literal("")),
  payment_adjustment_rupees: z.string().regex(/^-?\d+(\.\d{1,2})?$/).optional().or(z.literal("")),
  notes: z
    .string()
    .max(4000)
    .optional()
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Notes", {
        required: false,
        minLength: 2,
        maxLength: 4000,
        allowMultiline: true,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  include_uninvoiced_time_entries: z.boolean(),
  manual_items: z
    .array(
      z.object({
        description: z.string().superRefine((value, ctx) => {
          const err = meaningfulTextError(value, "Line item description", {
            required: true,
            minLength: 2,
            maxLength: 500,
          });
          if (err) ctx.addIssue({ code: "custom", message: err });
        }),
        amount_rupees: z
          .string()
          .regex(/^\d+(\.\d{1,2})?$/, "Amount as a number (e.g. 10000)."),
      }),
    )
    .max(40, "Too many manual items."),
}).refine(
  // Mirrors InvoiceCreateRequest: a due date before the issue date is refused.
  (values) => !values.due_on || values.due_on >= values.issued_on,
  { path: ["due_on"], message: "Due date cannot be earlier than the issue date." },
);

type FormValues = z.infer<typeof schema>;

function rupeesToMinor(rupees: string | undefined | null): number {
  if (!rupees) return 0;
  const value = Number.parseFloat(rupees);
  if (Number.isNaN(value)) return 0;
  return Math.round(value * 100);
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function NewInvoiceDialog({ matterId }: { matterId: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      invoice_number: "",
      issued_on: todayIso(),
      due_on: "",
      client_name: "",
      client_billing_address: "",
      client_gstin: "",
      place_of_supply: "",
      sac_hsn: "",
      tds_deducted_rupees: "",
      payment_adjustment_rupees: "",
      notes: "",
      include_uninvoiced_time_entries: true,
      manual_items: [],
    },
  });
  const manualItems = useFieldArray({ control: form.control, name: "manual_items" });
  // Ram-BUG-008 pre-flight: watch the two billable sources so we
  // can disable the create button until at least one is present.
  const includeTimeEntries = form.watch("include_uninvoiced_time_entries");
  const manualItemsValues = form.watch("manual_items") ?? [];

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      createMatterInvoice({
        matterId,
        invoiceNumber: values.invoice_number?.trim() || null,
        issuedOn: values.issued_on,
        dueOn: values.due_on?.trim() || null,
        clientName: values.client_name?.trim() || null,
        clientBillingName: values.client_name?.trim() || null,
        clientBillingAddress: values.client_billing_address?.trim() || null,
        clientGstin: values.client_gstin?.trim() || null,
        placeOfSupply: values.place_of_supply?.trim() || null,
        sacHsn: values.sac_hsn?.trim() || null,
        tdsDeductedMinor: rupeesToMinor(values.tds_deducted_rupees),
        paymentAdjustmentMinor: rupeesToMinor(values.payment_adjustment_rupees),
        notes: values.notes?.trim() || null,
        includeUninvoicedTimeEntries: values.include_uninvoiced_time_entries,
        manualItems: values.manual_items.map((item) => ({
          description: item.description.trim(),
          amount_minor: rupeesToMinor(item.amount_rupees),
        })),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      });
      // BUG-016: the dialog creates a draft (createMatterInvoice sends status
      // "draft"); the copy must not claim the invoice was issued.
      toast.success("Draft invoice created");
      form.reset({
        invoice_number: "",
        issued_on: todayIso(),
        due_on: "",
        client_name: "",
        client_billing_address: "",
        client_gstin: "",
        place_of_supply: "",
        sac_hsn: "",
        tds_deducted_rupees: "",
        payment_adjustment_rupees: "",
        notes: "",
        include_uninvoiced_time_entries: true,
        manual_items: [],
      });
      setOpen(false);
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not create invoice."),
      );
    },
  });

  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-invoice-trigger">
          <Plus className="h-4 w-4" aria-hidden /> New invoice
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create a draft invoice</DialogTitle>
          <DialogDescription>
            Uninvoiced billable time on this matter rolls in by default. Add
            manual items for fixed fees or disbursements. Review the draft PDF,
            then issue it from the invoice list.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          aria-label="New invoice"
        >
          <FormField
            id="invoice-number"
            label="Invoice number (optional)"
            error={errors.invoice_number?.message}
          >
            <Input
              id="invoice-number"
              placeholder="Auto from billing profile"
              aria-invalid={Boolean(errors.invoice_number) || undefined}
              aria-describedby={errors.invoice_number ? "invoice-number-error" : undefined}
              {...form.register("invoice_number")}
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField
              id="issued-on"
              label="Invoice date"
              error={errors.issued_on?.message}
            >
              <Controller
                control={form.control}
                name="issued_on"
                render={({ field }) => (
                  <Input
                    id="issued-on"
                    type="date"
                    aria-invalid={Boolean(errors.issued_on) || undefined}
                    aria-describedby={errors.issued_on ? "issued-on-error" : undefined}
                    name={field.name}
                    value={field.value ?? ""}
                    onChange={(e) => field.onChange(e.target.value)}
                    onBlur={field.onBlur}
                    ref={field.ref}
                  />
                )}
              />
            </FormField>
            <FormField
              id="due-on"
              label="Due on (optional)"
              error={errors.due_on?.message}
            >
              <Controller
                control={form.control}
                name="due_on"
                render={({ field }) => (
                  <Input
                    id="due-on"
                    type="date"
                    aria-invalid={Boolean(errors.due_on) || undefined}
                    aria-describedby={errors.due_on ? "due-on-error" : undefined}
                    name={field.name}
                    value={field.value ?? ""}
                    onChange={(e) => field.onChange(e.target.value)}
                    onBlur={field.onBlur}
                    ref={field.ref}
                  />
                )}
              />
            </FormField>
          </div>

          <FormField
            id="client-name"
            label="Client billing name (optional)"
            error={errors.client_name?.message}
          >
            <Input
              id="client-name"
              aria-invalid={Boolean(errors.client_name) || undefined}
              aria-describedby={errors.client_name ? "client-name-error" : undefined}
              {...form.register("client_name")}
            />
          </FormField>

          <FormField
            id="client-address"
            label="Client billing address"
            error={errors.client_billing_address?.message}
          >
            <Textarea
              id="client-address"
              rows={2}
              aria-invalid={Boolean(errors.client_billing_address) || undefined}
              aria-describedby={errors.client_billing_address ? "client-address-error" : undefined}
              {...form.register("client_billing_address")}
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField
              id="client-gstin"
              label="Client GSTIN"
              error={errors.client_gstin?.message}
            >
              <Input
                id="client-gstin"
                aria-invalid={Boolean(errors.client_gstin) || undefined}
                aria-describedby={errors.client_gstin ? "client-gstin-error" : undefined}
                {...form.register("client_gstin")}
              />
            </FormField>
            <FormField
              id="place-of-supply"
              label="Place of supply"
              error={errors.place_of_supply?.message}
            >
              <Input
                id="place-of-supply"
                aria-invalid={Boolean(errors.place_of_supply) || undefined}
                aria-describedby={errors.place_of_supply ? "place-of-supply-error" : undefined}
                {...form.register("place_of_supply")}
              />
            </FormField>
            <FormField
              id="sac-hsn"
              label="SAC/HSN"
              error={errors.sac_hsn?.message}
            >
              <Input
                id="sac-hsn"
                aria-invalid={Boolean(errors.sac_hsn) || undefined}
                aria-describedby={errors.sac_hsn ? "sac-hsn-error" : undefined}
                {...form.register("sac_hsn")}
              />
            </FormField>
            <FormField
              id="tds"
              label="TDS deducted INR"
              error={errors.tds_deducted_rupees?.message}
            >
              <Input
                id="tds"
                inputMode="decimal"
                placeholder="0"
                aria-invalid={Boolean(errors.tds_deducted_rupees) || undefined}
                aria-describedby={errors.tds_deducted_rupees ? "tds-error" : undefined}
                {...form.register("tds_deducted_rupees")}
              />
            </FormField>
            <FormField
              id="payment-adjustment"
              label="Payment adjustment INR"
              error={errors.payment_adjustment_rupees?.message}
            >
              <Input
                id="payment-adjustment"
                inputMode="decimal"
                placeholder="0"
                aria-invalid={Boolean(errors.payment_adjustment_rupees) || undefined}
                aria-describedby={
                  errors.payment_adjustment_rupees ? "payment-adjustment-error" : undefined
                }
                {...form.register("payment_adjustment_rupees")}
              />
            </FormField>
          </div>

          <label className="flex items-start gap-2 text-sm text-[var(--color-ink-2)]">
            <input
              type="checkbox"
              className="mt-0.5"
              {...form.register("include_uninvoiced_time_entries")}
            />
            <span>Include uninvoiced billable time on this matter.</span>
          </label>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <Label>Manual line items</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => manualItems.append({ description: "", amount_rupees: "" })}
                data-testid="new-invoice-add-item"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add item
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              {manualItems.fields.map((field, idx) => {
                const itemErr = errors.manual_items?.[idx];
                return (
                  <div key={field.id} className="flex flex-col gap-1">
                    <div className="flex items-start gap-2">
                      <Input
                        placeholder="Court fees"
                        aria-label={`Line ${idx + 1} description`}
                        aria-invalid={Boolean(itemErr?.description) || undefined}
                        {...form.register(`manual_items.${idx}.description` as const)}
                      />
                      <Input
                        className="w-32"
                        inputMode="decimal"
                        placeholder="Amount"
                        aria-label={`Line ${idx + 1} amount`}
                        aria-invalid={Boolean(itemErr?.amount_rupees) || undefined}
                        {...form.register(`manual_items.${idx}.amount_rupees` as const)}
                      />
                      <IconButton label={`Remove line ${idx + 1}`}
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => manualItems.remove(idx)}
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </IconButton>
                    </div>
                    {itemErr?.description?.message ? (
                      <p className="text-xs text-[var(--color-danger-500,#c53030)]" role="alert">
                        {itemErr.description.message}
                      </p>
                    ) : null}
                    {itemErr?.amount_rupees?.message ? (
                      <p className="text-xs text-[var(--color-danger-500,#c53030)]" role="alert">
                        {itemErr.amount_rupees.message}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          <FormField
            id="invoice-notes"
            label="Notes (optional)"
            error={errors.notes?.message}
          >
            <Textarea
              id="invoice-notes"
              rows={3}
              aria-invalid={Boolean(errors.notes) || undefined}
              aria-describedby={errors.notes ? "invoice-notes-error" : undefined}
              {...form.register("notes")}
            />
          </FormField>

          {/* Ram-BUG-008 (2026-04-22): pre-flight gate so the user
              can't submit an invoice with zero billable sources.
              Backend rejected this with a 400 ("Add billable
              uninvoiced time entries or manual items before
              creating an invoice."), but the user only saw it as a
              toast AFTER hitting the API — slow and confusing.
              Disabling the button + showing the rule inline is the
              "disable the button, not the error" fix per
              feedback_fix_vs_mitigation.md. */}
          {!includeTimeEntries && manualItemsValues.length === 0 ? (
            <p
              className="rounded-md border border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] px-3 py-2 text-xs text-[var(--color-warn-700)]"
              role="note"
            >
              Add at least one manual line item, or enable
              <em> Include uninvoiced time entries</em>, before creating
              this draft invoice.
            </p>
          ) : null}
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
              disabled={
                mutation.isPending ||
                (!includeTimeEntries && manualItemsValues.length === 0)
              }
              data-testid="new-invoice-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Creating draft…
                </>
              ) : (
                "Create draft invoice"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FormField({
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
