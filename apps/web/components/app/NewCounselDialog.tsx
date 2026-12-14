"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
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
  createOutsideCounselProfile,
  updateOutsideCounselProfile,
} from "@/lib/api/endpoints";
import type { OutsideCounsel } from "@/lib/api/schemas";
import {
  csvJurisdictionsError,
  csvPracticeAreasError,
  emailError,
  meaningfulTextError,
  personOrOrgNameError,
  phoneError,
  placeNameError,
} from "@/lib/field-validation";

// The API accepts at most 12 of each; extra entries are refused, never dropped.
const MAX_LIST_ENTRIES = 12;

function tooManyEntries(count: number): string {
  return `Enter at most ${MAX_LIST_ENTRIES}, separated by commas; ${count} were entered.`;
}

function splitCsv(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

function validateJurisdictionsCsv(value: string | undefined, ctx: z.RefinementCtx) {
  const count = splitCsv(value).length;
  if (count > MAX_LIST_ENTRIES) {
    ctx.addIssue({ code: "custom", message: tooManyEntries(count) });
    return;
  }
  const err = csvJurisdictionsError(value);
  if (err) ctx.addIssue({ code: "custom", message: err });
}

function validatePracticeAreasCsv(value: string | undefined, ctx: z.RefinementCtx) {
  const count = splitCsv(value).length;
  if (count > MAX_LIST_ENTRIES) {
    ctx.addIssue({ code: "custom", message: tooManyEntries(count) });
    return;
  }
  const err = csvPracticeAreasError(value);
  if (err) ctx.addIssue({ code: "custom", message: err });
}

const schema = z.object({
  name: z
    .string()
    .max(255)
    .superRefine((value, ctx) => {
      const err = personOrOrgNameError(value, "Firm or individual name", {
        required: true,
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  primary_contact_name: z
    .string()
    .max(255)
    .optional()
    .superRefine((value, ctx) => {
      const err = personOrOrgNameError(value, "Primary contact", {
        required: false,
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  primary_contact_email: z
    .string()
    .max(320)
    .optional()
    .superRefine((value, ctx) => {
      const err = emailError(value, "Email", false);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  primary_contact_phone: z
    .string()
    .max(40)
    .optional()
    .superRefine((value, ctx) => {
      const err = phoneError(value, "Phone", false);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  firm_city: z
    .string()
    .max(255)
    .optional()
    .superRefine((value, ctx) => {
      const err = placeNameError(value, "City", {
        required: false,
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  jurisdictions: z.string().max(400).optional().superRefine(validateJurisdictionsCsv),
  practice_areas: z.string().max(400).optional().superRefine(validatePracticeAreasCsv),
  // Hari-BUG-018/023 (2026-04-22): values MUST match db.models.OutsideCounselPanelStatus.
  panel_status: z.enum(["active", "preferred", "inactive"]),
  internal_notes: z
    .string()
    .max(4000)
    .optional()
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Internal notes", {
        required: false,
        minLength: 2,
        maxLength: 4000,
        allowMultiline: true,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
});

type FormValues = z.infer<typeof schema>;

function CounselFormBody({
  form,
  isPending,
  onSubmit,
  onCancel,
  submitLabel,
  pendingLabel,
  submitTestId,
  ariaLabel,
  idPrefix,
}: {
  form: ReturnType<typeof useForm<FormValues>>;
  isPending: boolean;
  onSubmit: (values: FormValues) => void;
  onCancel: () => void;
  submitLabel: string;
  pendingLabel: string;
  submitTestId: string;
  ariaLabel: string;
  idPrefix: string;
}) {
  const err = form.formState.errors;
  const fid = (suffix: string) => (idPrefix ? `${idPrefix}-${suffix}` : suffix);
  const nameId = idPrefix ? `${idPrefix}-name` : "counsel-name";
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={form.handleSubmit(onSubmit)}
      noValidate
      aria-label={ariaLabel}
    >
      <FormField
        id={nameId}
        label="Firm or individual name"
        error={err.name?.message}
      >
        <Input
          id={nameId}
          placeholder="Khaitan & Co."
          aria-invalid={err.name ? true : undefined}
          {...form.register("name")}
        />
      </FormField>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField
          id={fid("contact-name")}
          label="Primary contact"
          error={err.primary_contact_name?.message}
        >
          <Input
            id={fid("contact-name")}
            placeholder="Neha Bhatia"
            aria-invalid={err.primary_contact_name ? true : undefined}
            {...form.register("primary_contact_name")}
          />
        </FormField>
        <FormField
          id={fid("contact-email")}
          label="Email"
          error={err.primary_contact_email?.message}
        >
          <Input
            id={fid("contact-email")}
            type="email"
            placeholder="neha@firm.in"
            aria-invalid={err.primary_contact_email ? true : undefined}
            {...form.register("primary_contact_email")}
          />
        </FormField>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField
          id={fid("contact-phone")}
          label="Phone"
          error={err.primary_contact_phone?.message}
        >
          <Input
            id={fid("contact-phone")}
            placeholder="+91 98765 43210"
            aria-invalid={err.primary_contact_phone ? true : undefined}
            {...form.register("primary_contact_phone")}
          />
        </FormField>
        <FormField
          id={fid("firm-city")}
          label="City"
          error={err.firm_city?.message}
        >
          <Input
            id={fid("firm-city")}
            placeholder="Mumbai"
            aria-invalid={err.firm_city ? true : undefined}
            {...form.register("firm_city")}
          />
        </FormField>
      </div>

      <FormField
        id={fid("jurisdictions")}
        label="Jurisdictions (comma-separated)"
        error={err.jurisdictions?.message}
      >
        <Input
          id={fid("jurisdictions")}
          placeholder="Delhi High Court, Bombay High Court, United Kingdom"
          aria-invalid={err.jurisdictions ? true : undefined}
          aria-describedby={
            err.jurisdictions
              ? `${fid("jurisdictions")}-error ${fid("jurisdictions")}-hint`
              : `${fid("jurisdictions")}-hint`
          }
          {...form.register("jurisdictions")}
        />
        <p id={`${fid("jurisdictions")}-hint`} className="text-xs text-[var(--color-mute)]">
          For a foreign filing associate, list the countries or offices it
          files in, by name or code: for example United Kingdom or GB, US,
          EM (EUIPO), WO (WIPO), EP (EPO). Codes that are also Indian state
          or court abbreviations (such as SC, MH, TN, CH) count only as the
          country name written out: Switzerland, not CH.
        </p>
      </FormField>

      <FormField
        id={fid("practice-areas")}
        label="Practice areas (comma-separated)"
        error={err.practice_areas?.message}
      >
        <Input
          id={fid("practice-areas")}
          placeholder="Arbitration, IP, White-collar"
          aria-invalid={err.practice_areas ? true : undefined}
          aria-describedby={err.practice_areas ? `${fid("practice-areas")}-error` : undefined}
          {...form.register("practice_areas")}
        />
      </FormField>

      <FormField id={fid("panel-status")} label="Panel status">
        <Select
          value={form.watch("panel_status")}
          onValueChange={(value) =>
            form.setValue("panel_status", value as FormValues["panel_status"])
          }
        >
          <SelectTrigger id={fid("panel-status")}>
            <SelectValue placeholder="Pick panel status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="preferred">Preferred</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField
        id={fid("internal-notes")}
        label="Internal notes (optional)"
        error={err.internal_notes?.message}
      >
        <Textarea
          id={fid("internal-notes")}
          rows={3}
          aria-invalid={err.internal_notes ? true : undefined}
          aria-describedby={err.internal_notes ? `${fid("internal-notes")}-error` : undefined}
          {...form.register("internal_notes")}
        />
      </FormField>

      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={isPending}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={isPending}
          data-testid={submitTestId}
        >
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {pendingLabel}
            </>
          ) : (
            submitLabel
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewCounselDialog() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      primary_contact_name: "",
      primary_contact_email: "",
      primary_contact_phone: "",
      firm_city: "",
      jurisdictions: "",
      practice_areas: "",
      panel_status: "active",
      internal_notes: "",
    },
  });

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      createOutsideCounselProfile({
        name: values.name.trim(),
        primaryContactName: values.primary_contact_name?.trim() || null,
        primaryContactEmail: values.primary_contact_email?.trim() || null,
        primaryContactPhone: values.primary_contact_phone?.trim() || null,
        firmCity: values.firm_city?.trim() || null,
        jurisdictions: splitCsv(values.jurisdictions),
        practiceAreas: splitCsv(values.practice_areas),
        panelStatus: values.panel_status,
        internalNotes: values.internal_notes?.trim() || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["outside-counsel", "workspace"],
      });
      toast.success("Counsel added to panel");
      form.reset();
      setOpen(false);
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not create counsel profile."),
      );
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-counsel-trigger">
          <UserPlus className="h-4 w-4" aria-hidden /> Add counsel
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add outside counsel to the panel</DialogTitle>
          <DialogDescription>
            Capture the working contact and panel status. Assignments and spend
            are logged separately from the matter page or the counsel row.
          </DialogDescription>
        </DialogHeader>

        <CounselFormBody
          form={form}
          isPending={mutation.isPending}
          onSubmit={(values) => mutation.mutate(values)}
          onCancel={() => setOpen(false)}
          submitLabel="Add to panel"
          pendingLabel="Adding…"
          submitTestId="new-counsel-submit"
          ariaLabel="Add outside counsel"
          idPrefix=""
        />
      </DialogContent>
    </Dialog>
  );
}

export function EditCounselDialog({
  counsel,
  open,
  onOpenChange,
}: {
  counsel: OutsideCounsel | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      primary_contact_name: "",
      primary_contact_email: "",
      primary_contact_phone: "",
      firm_city: "",
      jurisdictions: "",
      practice_areas: "",
      panel_status: "active",
      internal_notes: "",
    },
  });

  useEffect(() => {
    if (counsel && open) {
      form.reset({
        name: counsel.name,
        primary_contact_name: counsel.primary_contact_name ?? "",
        primary_contact_email: counsel.primary_contact_email ?? "",
        primary_contact_phone: counsel.primary_contact_phone ?? "",
        firm_city: counsel.firm_city ?? "",
        jurisdictions: counsel.jurisdictions.join(", "),
        practice_areas: counsel.practice_areas.join(", "),
        panel_status: counsel.panel_status,
        internal_notes: counsel.internal_notes ?? "",
      });
    }
  }, [counsel, open, form]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      if (!counsel) throw new Error("No counsel selected.");
      return updateOutsideCounselProfile({
        counselId: counsel.id,
        patch: {
          name: values.name.trim(),
          primaryContactName: values.primary_contact_name?.trim() || null,
          primaryContactEmail: values.primary_contact_email?.trim() || null,
          primaryContactPhone: values.primary_contact_phone?.trim() || null,
          firmCity: values.firm_city?.trim() || null,
          jurisdictions: splitCsv(values.jurisdictions),
          practiceAreas: splitCsv(values.practice_areas),
          panelStatus: values.panel_status,
          internalNotes: values.internal_notes?.trim() || null,
        },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["outside-counsel"] });
      toast.success("Counsel profile updated");
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update counsel profile."));
    },
  });

  if (!counsel) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg max-h-[90vh] overflow-y-auto"
        data-testid="edit-counsel-dialog"
      >
        <DialogHeader>
          <DialogTitle>Edit outside counsel profile</DialogTitle>
          <DialogDescription>
            Update details for {counsel.name}. Existing assignments, tasks, invoices,
            and spend records stay linked to this profile.
          </DialogDescription>
        </DialogHeader>

        <CounselFormBody
          form={form}
          isPending={mutation.isPending}
          onSubmit={(values) => mutation.mutate(values)}
          onCancel={() => onOpenChange(false)}
          submitLabel="Save changes"
          pendingLabel="Saving…"
          submitTestId="edit-counsel-submit"
          ariaLabel="Edit outside counsel"
          idPrefix="edit-counsel"
        />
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
