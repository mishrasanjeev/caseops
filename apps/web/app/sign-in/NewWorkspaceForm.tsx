"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Loader2, MailCheck, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import {
  sendWorkspaceOtp,
  startTrialWorkspace,
  verifyWorkspaceOtp,
} from "@/lib/api/auth";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import { meaningfulTextError, teamSlugError } from "@/lib/field-validation";
import { storeSession } from "@/lib/session";

const ASCII_PUNCTUATION_RE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const PERSON_NAME_ALLOWED_RE = /^[\p{L}\s.'’-]+$/u;
const PERSON_NAME_DISALLOWED_RE = /[\d@#$%!*?^~;<>{}[\]|\\]/;

function extractWorkspaceConflictField(err: unknown): "companySlug" | "ownerEmail" | null {
  if (!isApiErrorShape(err) || err.status !== 409) return null;
  if (err.data && typeof err.data === "object") {
    const record = err.data as Record<string, unknown>;
    const field = typeof record.field === "string" ? record.field.toLowerCase() : "";
    const code = typeof record.code === "string" ? record.code.toLowerCase() : "";
    if (
      field === "company_slug" ||
      field === "companyslug" ||
      field === "slug" ||
      code.includes("slug") ||
      code.includes("workspace_address")
    ) {
      return "companySlug";
    }
    if (
      field === "owner_email" ||
      field === "owneremail" ||
      field === "email" ||
      code.includes("email")
    ) {
      return "ownerEmail";
    }
  }
  const lowered = err.detail.toLowerCase();
  if (lowered.includes("email") || lowered.includes("account")) {
    return "ownerEmail";
  }
  if (lowered.includes("slug") || lowered.includes("address") || lowered.includes("workspace")) {
    return "companySlug";
  }
  return null;
}

const schema = z.object({
  companyName: z
    .string()
    .max(255)
    .superRefine((val, ctx) => {
      const trimmed = val.trim();
      if (!trimmed) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter your firm's name." });
        return;
      }
      const err = meaningfulTextError(trimmed, "Firm / organisation name", {
        required: true,
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
    }),
  companySlug: z
    .string()
    .superRefine((val, ctx) => {
      if (/\s/.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Workspace address must contain lowercase letters, digits, and hyphens only (no spaces).",
        });
        return;
      }
      if (val.length < 2 || val.length > 80) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Choose a workspace address of 2 to 80 characters.",
        });
        return;
      }
      if (!/^[a-z0-9-]+$/.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Workspace address must contain lowercase letters, digits, and hyphens only.",
        });
        return;
      }
      const err = teamSlugError(val);
      if (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err.replace(/^Team slug/, "Workspace address"),
        });
      }
    }),
  companyType: z.enum(["law_firm", "corporate_legal", "solo"]),
  ownerFullName: z
    .string()
    .max(255)
    .superRefine((val, ctx) => {
      const trimmed = val.trim();
      if (!trimmed) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter your full name." });
        return;
      }
      const err = meaningfulTextError(trimmed, "Full name", {
        required: true,
        minLength: 2,
        maxLength: 255,
      });
      if (err) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
        return;
      }
      if (PERSON_NAME_DISALLOWED_RE.test(trimmed) || !PERSON_NAME_ALLOWED_RE.test(trimmed)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Full name may only contain letters, spaces, periods, hyphens, and apostrophes.",
        });
      }
    }),
  ownerEmail: z.string().email("Enter a valid work email."),
  ownerPassword: z
    .string()
    .min(12, "At least 12 characters.")
    .max(128, "Max 128 characters.")
    .refine((v) => !/\s/.test(v), "Password must not contain spaces.")
    .regex(/[A-Z]/, "At least one uppercase letter.")
    .regex(/[a-z]/, "At least one lowercase letter.")
    .regex(/[0-9]/, "At least one digit.")
    .regex(ASCII_PUNCTUATION_RE, "At least one symbol."),
});

type FormValues = z.infer<typeof schema>;

type OtpState = {
  challengeId: string;
  email: string;
  verified: boolean;
  values: FormValues;
};

/**
 * Self-serve sign-up (BG-010, BUG-107). Step 1 validates registration details
 * and emails a 6-digit OTP to the entered work email. Step 2 verifies the OTP
 * and completes workspace creation without risking duplicate workspaces.
 */
export function NewWorkspaceForm() {
  const router = useRouter();
  const [otpState, setOtpState] = useState<OtpState | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const completedRef = useRef(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: {
      companyName: "",
      companySlug: "",
      companyType: "law_firm",
      ownerFullName: "",
      ownerEmail: "",
      ownerPassword: "",
    },
  });

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const sendOtpMutation = useMutation({
    mutationFn: (values: FormValues) =>
      sendWorkspaceOtp({
        companyName: values.companyName,
        companySlug: values.companySlug,
        companyType: values.companyType,
        ownerFullName: values.ownerFullName,
        ownerEmail: values.ownerEmail,
      }),
    onSuccess: (response, values) => {
      setOtpState({
        challengeId: response.challenge_id,
        email: response.email || values.ownerEmail,
        verified: false,
        values,
      });
      setOtpCode("");
      setOtpError(null);
      setResendCooldown(response.resend_after_seconds ?? 45);
      toast.success(`Verification code sent to ${response.email || values.ownerEmail}.`);
    },
    onError: (err) => {
      const message = apiErrorMessage(
        err,
        "Could not send verification code. Please check your details and try again.",
      );
      const conflictField = extractWorkspaceConflictField(err);
      if (conflictField) {
        form.setError(conflictField, { type: "server", message });
      }
      toast.error(message);
    },
  });

  const resendOtpMutation = useMutation({
    mutationFn: (values: FormValues) =>
      sendWorkspaceOtp({
        companyName: values.companyName,
        companySlug: values.companySlug,
        companyType: values.companyType,
        ownerFullName: values.ownerFullName,
        ownerEmail: values.ownerEmail,
      }),
    onSuccess: (response, values) => {
      setOtpState({
        challengeId: response.challenge_id,
        email: response.email || values.ownerEmail,
        verified: false,
        values,
      });
      setOtpCode("");
      setOtpError(null);
      setResendCooldown(response.resend_after_seconds ?? 45);
      toast.success(`A new verification code was sent to ${response.email || values.ownerEmail}.`);
    },
    onError: (err) => {
      const message = apiErrorMessage(err, "Could not resend verification code.");
      setOtpError(message);
      toast.error(message);
    },
  });

  const verifyAndCreateMutation = useMutation({
    mutationFn: async (input: { state: OtpState; code: string }) => {
      if (completedRef.current) {
        throw new Error("Workspace creation is already complete.");
      }
      if (!input.state.verified) {
        await verifyWorkspaceOtp({
          challengeId: input.state.challengeId,
          email: input.state.email,
          otpCode: input.code,
        });
        setOtpState((prev) =>
          prev && prev.challengeId === input.state.challengeId
            ? { ...prev, verified: true }
            : prev,
        );
      }
      return startTrialWorkspace({
        ...input.state.values,
        otpChallengeId: input.state.challengeId,
      });
    },
    onSuccess: ({ session }) => {
      completedRef.current = true;
      storeSession(session);
      toast.success(`Workspace created — welcome, ${session.user.full_name.split(" ")[0]}.`);
      router.replace("/app");
    },
    onError: (err) => {
      const message = apiErrorMessage(
        err,
        "Could not verify the code or create the workspace. Please try again.",
      );
      setOtpError(message);
      toast.error(message);
    },
  });

  const handleOtpSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!otpState || verifyAndCreateMutation.isPending || completedRef.current) return;
    const cleaned = otpCode.replace(/\s+/g, "");
    if (!/^[0-9]{6}$/.test(cleaned)) {
      setOtpError("Enter the 6-digit verification code sent to your work email.");
      return;
    }
    setOtpError(null);
    verifyAndCreateMutation.mutate({ state: otpState, code: cleaned });
  };

  if (otpState) {
    const busy = verifyAndCreateMutation.isPending || resendOtpMutation.isPending;
    return (
      <form
        method="post"
        key="workspace-otp-form"
        className="flex flex-col gap-4"
        onSubmit={handleOtpSubmit}
        noValidate
        aria-label="Verify your work email"
        data-testid="workspace-otp-step"
      >
        <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
          <div className="flex items-start gap-3">
            <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-brand-700)]" aria-hidden />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--color-ink)]">
                Verify your work email
              </h2>
              <p className="mt-1 text-sm text-[var(--color-mute)]">
                Enter the 6-digit verification code sent to{" "}
                <span className="font-medium text-[var(--color-ink)]">{otpState.email}</span> to
                finish creating{" "}
                <span className="font-medium text-[var(--color-ink)]">
                  {otpState.values.companyName}
                </span>
                .
              </p>
            </div>
          </div>
        </div>

        <FieldGroup
          id="workspace-otp-code"
          label="6-digit verification code"
          hint="Check your inbox (and spam folder). The code expires in 10 minutes."
          error={otpError ?? undefined}
        >
          {({ invalid, describedBy }) => (
            <Input
              id="workspace-otp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={otpCode}
              disabled={busy}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              data-testid="workspace-otp-input"
              onChange={(event) => {
                const digitsOnly = event.target.value.replace(/[^0-9]/g, "").slice(0, 6);
                setOtpCode(digitsOnly);
                if (otpError) setOtpError(null);
              }}
            />
          )}
        </FieldGroup>

        <Button
          type="submit"
          size="lg"
          disabled={busy || otpCode.length !== 6}
          className="mt-1 w-full"
          data-testid="workspace-otp-verify"
        >
          {verifyAndCreateMutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Verifying & creating workspace…
            </>
          ) : (
            "Verify & create workspace"
          )}
        </Button>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            data-testid="workspace-otp-back"
            onClick={() => {
              form.reset(otpState.values);
              setOtpState(null);
              setOtpCode("");
              setOtpError(null);
            }}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back / Edit details
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || resendCooldown > 0}
            data-testid="workspace-otp-resend"
            onClick={() => resendOtpMutation.mutate(otpState.values)}
          >
            {resendOtpMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RotateCw className="h-4 w-4" aria-hidden />
            )}
            {resendCooldown > 0 ? `Resend OTP (${resendCooldown}s)` : "Resend OTP"}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      method="post"
      key="workspace-details-form"
      className="flex flex-col gap-4"
      onSubmit={form.handleSubmit((values) => sendOtpMutation.mutate(values))}
      noValidate
      aria-label="Create workspace"
    >
      <FieldGroup
        id="new-company-name"
        label="Firm / organisation name"
        error={form.formState.errors.companyName?.message}
      >
        {({ invalid, describedBy }) => (
          <Input
            id="new-company-name"
            autoComplete="organization"
            placeholder="Aster Legal LLP"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("companyName")}
          />
        )}
      </FieldGroup>

      <FieldGroup
        id="new-company-slug"
        label="Workspace address"
        hint="Lowercase letters, digits, and hyphens. Your team types it when signing in."
        error={form.formState.errors.companySlug?.message}
      >
        {({ invalid, describedBy }) => (
          <Input
            id="new-company-slug"
            autoComplete="off"
            placeholder="aster-legal"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("companySlug")}
          />
        )}
      </FieldGroup>

      <FieldGroup
        id="new-company-type"
        label="Organisation type"
        error={form.formState.errors.companyType?.message}
      >
        {({ invalid, describedBy }) => (
          <select
            id="new-company-type"
            className="rounded-md border border-[var(--color-border,#d4d4d8)] bg-white px-3 py-2 text-sm"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("companyType")}
          >
            <option value="law_firm">Law firm</option>
            <option value="corporate_legal">Corporate legal / GC</option>
            <option value="solo">Solo practitioner</option>
          </select>
        )}
      </FieldGroup>

      <FieldGroup
        id="owner-full-name"
        label="Your full name"
        error={form.formState.errors.ownerFullName?.message}
      >
        {({ invalid, describedBy }) => (
          <Input
            id="owner-full-name"
            autoComplete="name"
            placeholder="Priya Sharma"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("ownerFullName")}
          />
        )}
      </FieldGroup>

      <FieldGroup
        id="owner-email"
        label="Your work email"
        error={form.formState.errors.ownerEmail?.message}
      >
        {({ invalid, describedBy }) => (
          <Input
            id="owner-email"
            type="email"
            autoComplete="email"
            placeholder="you@firm.in"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("ownerEmail")}
          />
        )}
      </FieldGroup>

      <FieldGroup
        id="owner-password"
        label="Password"
        hint="12+ chars, with upper, lower, digit, and symbol (no spaces)."
        error={form.formState.errors.ownerPassword?.message}
      >
        {({ invalid, describedBy }) => (
          <PasswordInput
            id="owner-password"
            autoComplete="new-password"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...form.register("ownerPassword")}
          />
        )}
      </FieldGroup>

      <Button
        type="submit"
        size="lg"
        disabled={sendOtpMutation.isPending}
        className="mt-2 w-full"
        data-testid="new-workspace-submit"
      >
        {sendOtpMutation.isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Sending verification code…
          </>
        ) : (
          "Create workspace"
        )}
      </Button>
      <p className="text-xs text-[var(--color-mute-2)]">
        We&apos;ll email a 6-digit verification code to confirm your work address before starting
        your 14-day trial. No card needed.
      </p>
    </form>
  );
}

function FieldGroup({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (state: { invalid: boolean; describedBy: string | undefined }) => React.ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ invalid: Boolean(error), describedBy })}
      {hint ? (
        <p id={hintId} className="text-xs text-[var(--color-mute-2)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-xs text-[var(--color-danger-500,#c53030)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
