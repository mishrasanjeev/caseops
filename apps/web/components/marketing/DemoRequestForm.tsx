"use client";

import { ArrowRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { z } from "zod";
import { Button } from "@/components/ui/Button";
import { demoAdmissionSchema, demoRoles } from "@/lib/demo-admission";
import type { DemoSegment, DemoSource } from "@/lib/demo-admission";
import { fetchJsonWithTimeout } from "@/lib/api/client";

type DemoFieldKey = "nameError" | "emailError" | "companyError" | "roleError" | "notesError";
type DemoFieldErrors = Partial<Record<DemoFieldKey, string>>;

function mapFieldErrors(issues: z.core.$ZodIssue[]): DemoFieldErrors {
  const next: DemoFieldErrors = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (field === "contact_name" && !next.nameError) {
      next.nameError = "Enter your full name (at least 2 characters).";
    } else if (field === "contact_email" && !next.emailError) {
      next.emailError = "Enter a valid work email address.";
    } else if (field === "role" && !next.roleError) {
      next.roleError = "Select your role.";
    } else if (field === "company_name" && !next.companyError) {
      next.companyError = "Firm or company name must be 255 characters or fewer.";
    } else if (field === "notes" && !next.notesError) {
      next.notesError = "Notes must be 1,000 characters or fewer.";
    }
  }
  return next;
}

export function DemoRequestForm({ source, segment = "solo", intent = "demo", selectedPlan = null }: {
  source: DemoSource; segment?: DemoSegment; intent?: "demo" | "pilot" | "pricing"; selectedPlan?: string | null;
}) {
  const baseId = useId();
  const [state, setState] = useState<"idle" | "saving" | "saved" | "unconfirmed">("idle");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<DemoFieldErrors>({});
  const [savedId, setSavedId] = useState<string | null>(null);
  const [chosenSegment, setChosenSegment] = useState(segment);
  const snapshot = useRef<z.infer<typeof demoAdmissionSchema> | null>(null);
  useEffect(() => { if (!snapshot.current) setChosenSegment(segment); }, [segment]);
  const fieldClass =
    "min-w-0 w-full rounded-md border border-[var(--color-rule)] bg-[var(--color-surface)] px-3 py-2 text-sm font-normal text-[var(--color-ink)] placeholder:text-[var(--color-mute-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 aria-[invalid=true]:border-red-600";

  function clearFieldError(field: DemoFieldKey) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "saving" || state === "saved") return;
    if (!snapshot.current) {
      const data = new FormData(event.currentTarget);
      const parsed = demoAdmissionSchema.safeParse({
        contact_name: data.get("contact_name"), contact_email: data.get("contact_email"),
        company_name: data.get("company_name") || null, role: data.get("role"),
        segment: data.get("segment") || segment, selected_plan: chosenSegment === segment ? selectedPlan : null,
        notes: data.get("notes") || null, source, intent,
        idempotency_key: crypto.randomUUID(), privacy_notice_version: "2026-10-21",
      });
      if (!parsed.success) {
        setFieldErrors(mapFieldErrors(parsed.error.issues));
        setError("Review the request fields and try again.");
        return;
      }
      setFieldErrors({});
      snapshot.current = parsed.data;
    }
    setState("saving");
    setError(null);
    try {
      const response = await fetchJsonWithTimeout("/api/demo-request", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(snapshot.current), credentials: "omit", referrerPolicy: "no-referrer",
      }, 20_000);
      const body = response.data as { error?: string; accepted?: boolean; status?: string; id?: string };
      if (!response.ok) {
        if ([400, 422].includes(response.status)) { snapshot.current = null; setState("idle"); }
        else setState("unconfirmed");
        setError(typeof body.error === "string" ? body.error : "Could not confirm this request.");
        return;
      }
      if (body.accepted !== true || body.status !== "demo_requested" || body.id !== snapshot.current.idempotency_key) {
        throw new Error("Unconfirmed admission");
      }
      setSavedId(body.id);
      setState("saved");
    } catch {
      setState("unconfirmed");
      setError("Could not confirm the saved request. Retry the same request; do not submit different details.");
    }
  }

  const nameId = `${baseId}-contact-name`;
  const emailId = `${baseId}-contact-email`;
  const emailHintId = `${baseId}-contact-email-hint`;
  const companyId = `${baseId}-company-name`;
  const roleId = `${baseId}-role`;
  const segmentId = `${baseId}-segment`;
  const notesId = `${baseId}-notes`;
  const notesHintId = `${baseId}-notes-hint`;

  return <form aria-label="Request a demo" onSubmit={submit} noValidate className="grid min-w-0 gap-4 text-[var(--color-ink)]">
    <fieldset disabled={state !== "idle"} className="grid min-w-0 gap-4 disabled:opacity-80">
      <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={nameId} className="text-sm font-medium text-[var(--color-ink)]">Full name</label>
          <input
            id={nameId}
            name="contact_name"
            autoComplete="name"
            placeholder="Asha Rao"
            minLength={2}
            maxLength={255}
            required
            data-fragment-focus-input="true"
            aria-invalid={fieldErrors.nameError ? true : undefined}
            aria-describedby={fieldErrors.nameError ? `${nameId}-error` : undefined}
            onChange={() => clearFieldError("nameError")}
            className={fieldClass}
          />
          {fieldErrors.nameError ? (
            <p id={`${nameId}-error`} className="text-xs text-red-700">{fieldErrors.nameError}</p>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={emailId} className="text-sm font-medium text-[var(--color-ink)]">Work email</label>
          <input
            id={emailId}
            name="contact_email"
            type="email"
            autoComplete="email"
            placeholder="asha@firm.in"
            maxLength={320}
            required
            aria-invalid={fieldErrors.emailError ? true : undefined}
            aria-describedby={fieldErrors.emailError ? `${emailHintId} ${emailId}-error` : emailHintId}
            onChange={() => clearFieldError("emailError")}
            className={fieldClass}
          />
          <p id={emailHintId} className="text-xs text-[var(--color-mute)]">Used only to follow up on this conversation.</p>
          {fieldErrors.emailError ? (
            <p id={`${emailId}-error`} className="text-xs text-red-700">{fieldErrors.emailError}</p>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={companyId} className="text-sm font-medium text-[var(--color-ink)]">Firm / company (optional)</label>
          <input
            id={companyId}
            name="company_name"
            autoComplete="organization"
            placeholder="Rao Legal LLP"
            maxLength={255}
            aria-invalid={fieldErrors.companyError ? true : undefined}
            aria-describedby={fieldErrors.companyError ? `${companyId}-error` : undefined}
            onChange={() => clearFieldError("companyError")}
            className={fieldClass}
          />
          {fieldErrors.companyError ? (
            <p id={`${companyId}-error`} className="text-xs text-red-700">{fieldErrors.companyError}</p>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={roleId} className="text-sm font-medium text-[var(--color-ink)]">Role</label>
          <select
            id={roleId}
            name="role"
            aria-label="Role"
            defaultValue=""
            required
            aria-invalid={fieldErrors.roleError ? true : undefined}
            aria-describedby={fieldErrors.roleError ? `${roleId}-error` : undefined}
            onChange={() => clearFieldError("roleError")}
            className={fieldClass}
          >
            <option value="" disabled>Select role</option>
            {demoRoles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {fieldErrors.roleError ? (
            <p id={`${roleId}-error`} className="text-xs text-red-700">{fieldErrors.roleError}</p>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={segmentId} className="text-sm font-medium text-[var(--color-ink)]">Practice / team</label>
          <select
            id={segmentId}
            name="segment"
            aria-label="Practice / team"
            value={chosenSegment}
            onChange={(event) => setChosenSegment(event.target.value as DemoSegment)}
            className={fieldClass}
          >
            <option value="solo">Solo practice</option><option value="firm">Law firm</option><option value="gc">In-house legal team</option>
          </select>
        </div>
      </div>

      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={notesId} className="text-sm font-medium text-[var(--color-ink)]">What would you like to discuss? (optional)</label>
        <textarea
          id={notesId}
          name="notes"
          placeholder="Workflows, court coverage, team size, or rollout timeline."
          maxLength={1000}
          rows={3}
          aria-invalid={fieldErrors.notesError ? true : undefined}
          aria-describedby={fieldErrors.notesError ? `${notesHintId} ${notesId}-error` : notesHintId}
          onChange={() => clearFieldError("notesError")}
          className={fieldClass}
        />
        <p id={notesHintId} className="text-xs text-[var(--color-mute)]">Keep examples general — do not share client names or case details.</p>
        {fieldErrors.notesError ? (
          <p id={`${notesId}-error`} className="text-xs text-red-700">{fieldErrors.notesError}</p>
        ) : null}
      </div>
    </fieldset>
    <p className="text-xs leading-relaxed text-[var(--color-mute)]">
      Do not include client names, case details or confidential documents. Submitting asks us to contact you about this request.
      Access is limited to authorized platform administrators. A proposed 90-day expiry for new, unconverted requests awaits policy review; you can request earlier deletion using your reference.
      No tracking cookies or client analytics. <Link href="/demo/privacy" className="underline">Request privacy notice</Link>.
    </p>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    {state === "saved" ? <p role="status" className="break-all text-sm">Request saved. Reference: {savedId}. Scheduling, scope and commercial terms will be confirmed separately.</p> : null}
    <Button type="submit" disabled={state === "saving" || state === "saved"} className="w-full">
      {state === "saving" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRight className="h-4 w-4" aria-hidden />}
      {state === "saving" ? "Saving request..." : state === "unconfirmed" ? "Retry the same request" : "Request a conversation"}
    </Button>
  </form>;
}
