"use client";

import { useMutation } from "@tanstack/react-query";
import { Plus, Save, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { updateContractTermSuggestionFull } from "@/lib/api/contracts";
import { createContractTermSuggestion, type ContractTermSuggestionRecord } from "@/lib/api/endpoints";
import { meaningfulTextError, validCalendarDateError } from "@/lib/field-validation";

type TermDraft = {
  effective: string;
  expiry: string;
  renewal: string;
  duration: string;
  source: string;
  quote: string;
};

type TermFieldErrors = Partial<Record<keyof TermDraft | "dates", string>>;

const blank: TermDraft = { effective: "", expiry: "", renewal: "", duration: "", source: "", quote: "" };

function initialQuote(original?: ContractTermSuggestionRecord): string {
  const raw = original?.evidence_json?.quote;
  return typeof raw === "string" ? raw : "";
}

function validateTermDraft(
  draft: TermDraft,
  attachments: Array<{ id: string; original_filename: string }>,
  originalSourceId?: string | null,
): TermFieldErrors {
  const errors: TermFieldErrors = {};

  const effErr = validCalendarDateError(draft.effective, "Suggested effective date");
  if (effErr) errors.effective = effErr;

  const expErr = validCalendarDateError(draft.expiry, "Suggested expiry date");
  if (expErr) {
    errors.expiry = expErr;
  } else if (draft.effective && draft.expiry && !effErr && draft.expiry < draft.effective) {
    errors.expiry = "Suggested expiry date cannot be before the suggested effective date.";
  }

  const renErr = validCalendarDateError(draft.renewal, "Suggested renewal date");
  if (renErr) {
    errors.renewal = renErr;
  } else if (draft.effective && draft.renewal && !effErr && draft.renewal < draft.effective) {
    errors.renewal = "Suggested renewal date cannot be before the suggested effective date.";
  }

  if (!draft.effective.trim() && !draft.expiry.trim() && !draft.renewal.trim()) {
    errors.dates = "Enter at least one suggested date (effective, expiry, or renewal).";
  }

  const durationTrimmed = draft.duration.trim();
  if (durationTrimmed !== "") {
    if (!/^[1-9]\d*$/.test(durationTrimmed)) {
      errors.duration = "Suggested duration must be a positive whole number of months (1 to 1200).";
    } else {
      const num = Number(durationTrimmed);
      if (!Number.isSafeInteger(num) || num < 1 || num > 1200) {
        errors.duration = "Suggested duration must be between 1 and 1200 months.";
      }
    }
  }

  if (draft.source) {
    const validAttachment =
      attachments.some((a) => a.id === draft.source) || draft.source === originalSourceId;
    if (!validAttachment) {
      errors.source = "Select a valid document from this contract's attachments.";
    }
  }

  const quoteErr = meaningfulTextError(draft.quote, "Source evidence", {
    minLength: 2,
    maxLength: 2000,
  });
  if (quoteErr) errors.quote = quoteErr;

  return errors;
}

export function ContractTermEntry({ contractId, attachments, onSaved, original, onClose }: {
  contractId: string;
  attachments: Array<{ id: string; original_filename: string }>;
  onSaved: () => Promise<unknown>;
  original?: ContractTermSuggestionRecord;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(Boolean(original));
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<keyof TermDraft, boolean>>>({});
  const [draft, setDraft] = useState<TermDraft>(() =>
    original
      ? {
          effective: original.suggested_effective_on ?? "",
          expiry: original.suggested_expires_on ?? "",
          renewal: original.suggested_renewal_on ?? "",
          duration: original.suggested_duration_months == null ? "" : String(original.suggested_duration_months),
          source: original.source_attachment_id ?? "",
          quote: initialQuote(original),
        }
      : blank,
  );

  function close() {
    setOpen(false);
    setDraft(blank);
    setSubmitted(false);
    setTouched({});
    onClose?.();
  }

  const errors = validateTermDraft(draft, attachments, original?.source_attachment_id);
  const hasErrors = Object.keys(errors).length > 0;
  const anyNonDateEntered = Boolean(draft.duration.trim() || draft.source || draft.quote.trim());

  const showError = (key: keyof TermDraft): string | undefined => {
    if (!errors[key]) return undefined;
    if (submitted || touched[key] || draft[key].length > 0) return errors[key];
    return undefined;
  };
  const showDatesError =
    errors.dates && (submitted || anyNonDateEntered || touched.effective || touched.expiry || touched.renewal)
      ? errors.dates
      : undefined;

  const missingOriginalAttachment = Boolean(
    original?.source_attachment_id &&
      !attachments.some((a) => a.id === original.source_attachment_id),
  );

  const mutation = useMutation({
    mutationFn: () => {
      const durationTrimmed = draft.duration.trim();
      const terms = {
        suggested_effective_on: draft.effective || null,
        suggested_expires_on: draft.expiry || null,
        suggested_renewal_on: draft.renewal || null,
        suggested_duration_months: durationTrimmed === "" ? null : Number(durationTrimmed),
      };
      const baseEvidence =
        original?.evidence_json && typeof original.evidence_json === "object"
          ? { ...original.evidence_json }
          : {};
      if (draft.quote.trim()) {
        baseEvidence.quote = draft.quote.trim();
      } else {
        delete baseEvidence.quote;
      }

      if (original) {
        return updateContractTermSuggestionFull({
          contractId,
          suggestionId: original.id,
          expected_updated_at: original.updated_at,
          ...terms,
          source_attachment_id: draft.source || null,
          evidence_json: baseEvidence,
        });
      }
      return createContractTermSuggestion({
        contractId,
        ...terms,
        source_attachment_id: draft.source || null,
        evidence_json: draft.quote.trim() ? { quote: draft.quote.trim() } : {},
      });
    },
    onSuccess: async () => {
      await onSaved();
      close();
    },
    onError: async () => {
      if (original) await onSaved();
    },
  });

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => { setOpen(true); setSubmitted(false); setTouched({}); mutation.reset(); }}>
        <Plus className="h-4 w-4" aria-hidden />Add term suggestion
      </Button>
    );
  }

  const fieldId = (key: string) => (original ? `suggest-${original.id}-${key}` : `suggest-${key}`);
  const updateField = (key: keyof TermDraft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setTouched((prev) => ({ ...prev, [key]: true }));
  };

  return (
    <form
      aria-label={original ? "Edit term suggestion" : "Add term suggestion"}
      className="flex min-w-0 flex-col gap-3 border-b border-[var(--color-line)] pb-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (hasErrors || mutation.isPending) return;
        mutation.mutate();
      }}
    >
      <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {(["effective", "expiry", "renewal"] as const).map((key) => (
          <div key={key} className="min-w-0">
            <Label htmlFor={fieldId(key)}>{`Suggested ${key} date`}</Label>
            <Input
              id={fieldId(key)}
              type="date"
              value={draft[key]}
              aria-invalid={Boolean(showError(key))}
              onBlur={() => setTouched((prev) => ({ ...prev, [key]: true }))}
              onChange={(e) => updateField(key, e.target.value)}
            />
            {showError(key) ? (
              <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
                {showError(key)}
              </p>
            ) : null}
          </div>
        ))}
        <div className="min-w-0">
          <Label htmlFor={fieldId("duration")}>Suggested duration (months)</Label>
          <Input
            id={fieldId("duration")}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="e.g. 12"
            value={draft.duration}
            aria-invalid={Boolean(showError("duration"))}
            onBlur={() => setTouched((prev) => ({ ...prev, duration: true }))}
            onChange={(e) => updateField("duration", e.target.value)}
          />
          {showError("duration") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {showError("duration")}
            </p>
          ) : null}
        </div>
        {showDatesError ? (
          <p role="alert" className="text-xs text-[var(--color-danger-500,#c53030)] sm:col-span-2">
            {showDatesError}
          </p>
        ) : null}
        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={fieldId("source")}>Source document</Label>
          <select
            id={fieldId("source")}
            className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
            value={draft.source}
            aria-invalid={Boolean(showError("source"))}
            onChange={(e) => updateField("source", e.target.value)}
          >
            <option value="">No source selected</option>
            {missingOriginalAttachment && original?.source_attachment_id ? (
              <option value={original.source_attachment_id}>
                {original.source_attachment_name ?? original.source_attachment_id}
              </option>
            ) : null}
            {attachments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.original_filename}
              </option>
            ))}
          </select>
          {showError("source") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {showError("source")}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={fieldId("quote")}>Source evidence</Label>
          <Textarea
            id={fieldId("quote")}
            rows={3}
            maxLength={2000}
            value={draft.quote}
            aria-invalid={Boolean(showError("quote"))}
            onBlur={() => setTouched((prev) => ({ ...prev, quote: true }))}
            onChange={(e) => updateField("quote", e.target.value)}
          />
          {showError("quote") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {showError("quote")}
            </p>
          ) : null}
        </div>
      </fieldset>
      {mutation.isError ? (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {apiErrorMessage(mutation.error, "Could not save term suggestion.")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={mutation.isPending || hasErrors}>
          {original ? (
            <Save className="h-4 w-4" aria-hidden />
          ) : (
            <Plus className="h-4 w-4" aria-hidden />
          )}
          {mutation.isPending ? "Saving..." : "Save suggestion"}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={mutation.isPending}
          onClick={() => (original ? close() : setOpen(false))}
        >
          <X className="h-4 w-4" aria-hidden /> Cancel
        </Button>
      </div>
    </form>
  );
}
