"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, ExternalLink, Loader2, Mail, MessageCircle, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  PasswordComplexityChecklist,
  passwordPolicyField,
} from "@/components/account/PasswordComplexityChecklist";
import { Logo } from "@/components/marketing/Logo";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import {
  checkPasswordResetStatus,
  completePasswordResetChallenge,
  fetchPasswordResetOptions,
  startPasswordReset,
  type PasswordResetStartResponse,
} from "@/lib/api/auth";
import { apiErrorMessage } from "@/lib/api/config";
import { externalHref } from "@/lib/safe-href";
import { storeSession } from "@/lib/session";

const EMAIL_SUCCESS_COPY =
  "If an active CaseOps account exists for this email, we sent a 6-digit code and a one-click reset link.";
const WHATSAPP_OUTBOUND_SUCCESS_COPY =
  "If that WhatsApp number is verified on an active account, we sent a 6-digit reset code on WhatsApp.";
const GENERIC_ERROR = "We could not start your password reset. Please try again.";

const optionalWorkspaceSlug = z
  .string()
  .trim()
  .toLowerCase()
  .max(80, "Workspace address must be 80 characters or fewer.")
  .refine(
    (value) => value === "" || (value.length >= 2 && /^[a-z0-9-]+$/.test(value)),
    "Lowercase letters, digits, and hyphens only.",
  );

const emailRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid work email."),
  companySlug: optionalWorkspaceSlug,
});

const whatsappRequestSchema = z.object({
  phoneNumber: z
    .string()
    .trim()
    .min(8, "Enter your verified WhatsApp mobile number.")
    .max(24, "Enter a valid mobile number."),
  companySlug: optionalWorkspaceSlug,
});

const completeChallengeSchema = z
  .object({
    code: z.string().trim(),
    password: passwordPolicyField,
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match.",
  });

type EmailRequestValues = z.infer<typeof emailRequestSchema>;
type WhatsAppRequestValues = z.infer<typeof whatsappRequestSchema>;
type CompleteChallengeValues = z.infer<typeof completeChallengeSchema>;
type ResetChannel = "email" | "whatsapp";

function safeInitialSlug(value: string | null): string {
  const cleaned = (value ?? "").trim().toLowerCase().slice(0, 80);
  return /^[a-z0-9-]*$/.test(cleaned) ? cleaned : "";
}

function safeInitialEmail(value: string | null): string {
  return (value ?? "").trim().toLowerCase().slice(0, 254);
}

export function ForgotPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const initialSlug = safeInitialSlug(params.get("company_slug"));
  const initialEmail = safeInitialEmail(params.get("email"));
  const [channel, setChannel] = useState<ResetChannel>("email");
  const [activeChallenge, setActiveChallenge] = useState<PasswordResetStartResponse | null>(null);
  const [inboundVerified, setInboundVerified] = useState(false);

  const optionsQuery = useQuery({
    queryKey: ["password-reset-options"],
    queryFn: fetchPasswordResetOptions,
    retry: false,
    staleTime: 60_000,
  });

  const emailForm = useForm<EmailRequestValues>({
    resolver: zodResolver(emailRequestSchema),
    defaultValues: {
      email: initialEmail,
      companySlug: initialSlug,
    },
  });

  const whatsappForm = useForm<WhatsAppRequestValues>({
    resolver: zodResolver(whatsappRequestSchema),
    defaultValues: {
      phoneNumber: "",
      companySlug: initialSlug,
    },
  });

  const completeForm = useForm<CompleteChallengeValues>({
    resolver: zodResolver(completeChallengeSchema),
    defaultValues: {
      code: "",
      password: "",
      confirmPassword: "",
    },
  });
  const newPasswordValue = completeForm.watch("password") ?? "";

  const isInboundWhatsappPending = Boolean(
    activeChallenge &&
      activeChallenge.channel === "whatsapp" &&
      activeChallenge.verification_mode === "inbound_whatsapp" &&
      activeChallenge.challenge_id &&
      activeChallenge.poll_key &&
      !inboundVerified,
  );

  const statusQuery = useQuery({
    queryKey: [
      "password-reset-status",
      activeChallenge?.challenge_id ?? "",
      activeChallenge?.poll_key ?? "",
    ],
    queryFn: () =>
      checkPasswordResetStatus({
        challengeId: activeChallenge?.challenge_id ?? "",
        pollKey: activeChallenge?.poll_key ?? "",
      }),
    enabled: isInboundWhatsappPending,
    refetchInterval: isInboundWhatsappPending ? 3000 : false,
    retry: false,
  });

  useEffect(() => {
    if (statusQuery.data?.status === "verified" && !inboundVerified) {
      setInboundVerified(true);
      toast.success("WhatsApp verified! Choose your new password below.");
    }
  }, [statusQuery.data, inboundVerified]);

  const startEmailMutation = useMutation({
    mutationFn: (values: EmailRequestValues) =>
      startPasswordReset({
        channel: "email",
        email: values.email,
        ...(values.companySlug ? { companySlug: values.companySlug } : {}),
      }),
    onSuccess: (data) => {
      setActiveChallenge({ ...data, channel: "email" });
      setInboundVerified(false);
      toast.success(EMAIL_SUCCESS_COPY);
    },
    onError: () => {
      toast.error(GENERIC_ERROR);
    },
  });

  const startWhatsappMutation = useMutation({
    mutationFn: (values: WhatsAppRequestValues) =>
      startPasswordReset({
        channel: "whatsapp",
        phoneNumber: values.phoneNumber,
        ...(values.companySlug ? { companySlug: values.companySlug } : {}),
      }),
    onSuccess: (data) => {
      setActiveChallenge({ ...data, channel: "whatsapp" });
      setInboundVerified(false);
      if (data.verification_mode === "inbound_whatsapp") {
        toast.success("Tap 'Open WhatsApp' and send the pre-filled message to verify.");
      } else {
        toast.success(WHATSAPP_OUTBOUND_SUCCESS_COPY);
      }
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, GENERIC_ERROR));
    },
  });

  const completeMutation = useMutation({
    mutationFn: (values: CompleteChallengeValues) => {
      if (!activeChallenge?.challenge_id || !activeChallenge.poll_key) {
        throw new Error("Start a password reset first.");
      }
      const needsCode = activeChallenge.verification_mode !== "inbound_whatsapp";
      if (needsCode && !/^[0-9]{6}$/.test(values.code)) {
        throw new Error("Enter the 6-digit code we sent you.");
      }
      return completePasswordResetChallenge({
        challengeId: activeChallenge.challenge_id,
        pollKey: activeChallenge.poll_key,
        password: values.password,
        ...(needsCode ? { code: values.code } : {}),
      });
    },
    onSuccess: (session) => {
      storeSession(session);
      toast.success(
        `Password updated! Welcome back, ${session.user.full_name.split(" ")[0]}.`,
      );
      router.replace("/app");
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(
          err,
          "Could not reset your password. Check the code or request a new one.",
        ),
      );
    },
  });

  const switchChannel = (next: ResetChannel) => {
    setChannel(next);
    setActiveChallenge(null);
    setInboundVerified(false);
    startEmailMutation.reset();
    startWhatsappMutation.reset();
    completeMutation.reset();
    completeForm.reset();
  };

  const showEmailSuccess = channel === "email" && startEmailMutation.isSuccess;
  const showEmailError = channel === "email" && startEmailMutation.isError;
  const showWhatsappError = channel === "whatsapp" && startWhatsappMutation.isError;
  const whatsappUnavailable = optionsQuery.data?.whatsapp_enabled === false;
  const needsCodeInput =
    Boolean(activeChallenge?.challenge_id && activeChallenge?.poll_key) &&
    activeChallenge?.verification_mode !== "inbound_whatsapp";
  const showCompletePasswordStep = Boolean(
    activeChallenge?.challenge_id &&
      activeChallenge?.poll_key &&
      (needsCodeInput || inboundVerified),
  );
  const waHref = externalHref(activeChallenge?.whatsapp_url);

  return (
    <main className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      <header className="flex items-center justify-between px-6 py-5 md:px-10">
        <Logo />
        <Link
          href="/sign-in"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to sign in
        </Link>
      </header>

      <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 pb-16">
        <Card boxed>
          <CardHeader>
            <CardTitle as="h1" className="text-lg">
              Reset your password
            </CardTitle>
            <CardDescription>
              Pick Email or WhatsApp — no workspace address required unless you belong to multiple
              workspaces.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div
              className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--color-bg-2)] p-1"
              role="tablist"
              aria-label="Password reset method"
            >
              <button
                type="button"
                role="tab"
                aria-selected={channel === "email"}
                onClick={() => switchChannel("email")}
                data-testid="reset-method-email"
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition ${
                  channel === "email"
                    ? "bg-white text-[var(--color-ink)] shadow-xs"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                }`}
              >
                <Mail className="h-4 w-4" aria-hidden />
                Email
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={channel === "whatsapp"}
                onClick={() => switchChannel("whatsapp")}
                data-testid="reset-method-whatsapp"
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition ${
                  channel === "whatsapp"
                    ? "bg-white text-[var(--color-ink)] shadow-xs"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                }`}
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                WhatsApp
              </button>
            </div>

            {channel === "email" ? (
              <form
                method="post"
                className="flex flex-col gap-4"
                onSubmit={emailForm.handleSubmit((values) => startEmailMutation.mutate(values))}
                noValidate
                aria-label="Request a password reset"
              >
                {showEmailSuccess ? (
                  <p
                    className="rounded-md border border-[var(--color-success-300,#9ae6b4)] bg-[var(--color-success-50,#f0fff4)] px-3 py-2 text-sm leading-relaxed text-[var(--color-success-700,#276749)]"
                    role="status"
                    data-testid="forgot-password-success"
                  >
                    {EMAIL_SUCCESS_COPY}
                  </p>
                ) : null}

                {showEmailError ? (
                  <p
                    className="rounded-md border border-[var(--color-danger-200,#fed7d7)] bg-[var(--color-danger-50,#fff5f5)] px-3 py-2 text-sm leading-relaxed text-[var(--color-danger-700,#9b2c2c)]"
                    role="alert"
                    data-testid="forgot-password-error"
                  >
                    {GENERIC_ERROR}
                  </p>
                ) : null}

                <FieldGroup
                  id="email"
                  label="Work email"
                  error={emailForm.formState.errors.email?.message}
                >
                  {({ invalid, describedBy }) => (
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@firm.in"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="forgot-password-email"
                      {...emailForm.register("email")}
                    />
                  )}
                </FieldGroup>

                <FieldGroup
                  id="company-slug"
                  label="Workspace address"
                  hint="Optional — leave blank if you only use one workspace."
                  error={emailForm.formState.errors.companySlug?.message}
                >
                  {({ invalid, describedBy }) => (
                    <Input
                      id="company-slug"
                      autoComplete="organization"
                      placeholder="aster-legal (optional)"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="forgot-password-company-slug"
                      {...emailForm.register("companySlug")}
                    />
                  )}
                </FieldGroup>

                <Button
                  type="submit"
                  size="lg"
                  disabled={startEmailMutation.isPending}
                  className="mt-1 w-full"
                  data-testid="forgot-password-submit"
                >
                  {startEmailMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Sending...
                    </>
                  ) : showEmailSuccess ? (
                    "Resend code & link"
                  ) : (
                    "Send reset code & link"
                  )}
                </Button>
              </form>
            ) : (
              <form
                method="post"
                className="flex flex-col gap-4"
                onSubmit={whatsappForm.handleSubmit((values) =>
                  startWhatsappMutation.mutate(values),
                )}
                noValidate
                aria-label="Reset password with WhatsApp"
              >
                {whatsappUnavailable ? (
                  <p
                    className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-ink-2)]"
                    role="status"
                  >
                    WhatsApp password reset is not configured on this server yet. Please switch to
                    the Email tab.
                  </p>
                ) : null}

                {showWhatsappError ? (
                  <p
                    className="rounded-md border border-[var(--color-danger-200,#fed7d7)] bg-[var(--color-danger-50,#fff5f5)] px-3 py-2 text-sm leading-relaxed text-[var(--color-danger-700,#9b2c2c)]"
                    role="alert"
                    data-testid="forgot-password-whatsapp-error"
                  >
                    {apiErrorMessage(startWhatsappMutation.error, GENERIC_ERROR)}
                  </p>
                ) : null}

                <FieldGroup
                  id="whatsapp-phone"
                  label="Verified WhatsApp number"
                  hint="Enter your 10-digit Indian mobile or international number (+91...)."
                  error={whatsappForm.formState.errors.phoneNumber?.message}
                >
                  {({ invalid, describedBy }) => (
                    <Input
                      id="whatsapp-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="+91 98123 45678"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="forgot-password-whatsapp-phone"
                      {...whatsappForm.register("phoneNumber")}
                    />
                  )}
                </FieldGroup>

                <FieldGroup
                  id="whatsapp-company-slug"
                  label="Workspace address"
                  hint="Optional — leave blank if you only use one workspace."
                  error={whatsappForm.formState.errors.companySlug?.message}
                >
                  {({ invalid, describedBy }) => (
                    <Input
                      id="whatsapp-company-slug"
                      autoComplete="organization"
                      placeholder="aster-legal (optional)"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      {...whatsappForm.register("companySlug")}
                    />
                  )}
                </FieldGroup>

                <Button
                  type="submit"
                  size="lg"
                  disabled={startWhatsappMutation.isPending || whatsappUnavailable}
                  className="mt-1 w-full"
                  data-testid="forgot-password-whatsapp-submit"
                >
                  {startWhatsappMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Starting WhatsApp
                      reset...
                    </>
                  ) : activeChallenge?.channel === "whatsapp" ? (
                    "Start a new WhatsApp check"
                  ) : (
                    "Continue with WhatsApp"
                  )}
                </Button>
              </form>
            )}

            {isInboundWhatsappPending && activeChallenge ? (
              <div
                data-testid="forgot-password-whatsapp-inbound"
                className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-ink)]">
                    Step 2: Confirm on WhatsApp
                  </span>
                  <Badge tone="brand">Checking automatically</Badge>
                </div>
                <p className="text-[var(--color-ink-2)]">
                  Tap the button below to open WhatsApp and send the pre-filled message
                  {activeChallenge.whatsapp_display_number
                    ? ` to ${activeChallenge.whatsapp_display_number}`
                    : ""}
                  . This page updates automatically right after you hit Send.
                </p>
                {activeChallenge.whatsapp_code ? (
                  <div className="inline-flex w-fit items-center rounded border border-[var(--color-line)] bg-white px-3 py-1.5 text-sm font-semibold tabular-nums text-[var(--color-ink)]">
                    RESET {activeChallenge.whatsapp_code}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {waHref ? (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--button-primary-bg)] px-4 text-sm font-medium text-[var(--button-primary-text)] shadow-[var(--shadow-soft)] transition-all hover:bg-[var(--button-primary-bg-hover)]"
                      data-testid="forgot-password-open-whatsapp"
                    >
                      Open WhatsApp & tap Send
                      <ExternalLink className="h-4 w-4" aria-hidden />
                    </a>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={statusQuery.isFetching}
                    onClick={() => void statusQuery.refetch()}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${statusQuery.isFetching ? "animate-spin" : ""}`}
                      aria-hidden
                    />
                    Check now
                  </Button>
                </div>
              </div>
            ) : null}

            {showCompletePasswordStep ? (
              <form
                method="post"
                className="flex flex-col gap-4 border-t border-[var(--color-line)] pt-4"
                onSubmit={completeForm.handleSubmit((values) => completeMutation.mutate(values))}
                noValidate
                aria-label="Set a new password"
                data-testid="forgot-password-complete-form"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                  {inboundVerified ? (
                    <>
                      <CheckCircle2
                        className="h-4 w-4 text-[var(--color-success-600,#2f855a)]"
                        aria-hidden
                      />
                      WhatsApp verified — choose your new password
                    </>
                  ) : (
                    <>Enter your 6-digit code and new password</>
                  )}
                </div>

                {needsCodeInput ? (
                  <FieldGroup
                    id="reset-code"
                    label="6-digit reset code"
                    hint={
                      channel === "email"
                        ? "Check your inbox (or click the reset link in the email instead)."
                        : "Enter the 6-digit code sent to your WhatsApp."
                    }
                    error={completeForm.formState.errors.code?.message}
                  >
                    {({ invalid, describedBy }) => (
                      <Input
                        id="reset-code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="123456"
                        className="tabular-nums"
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy}
                        data-testid="forgot-password-code"
                        {...completeForm.register("code", {
                          onChange: (event) => {
                            event.target.value = String(event.target.value).replace(/\D/g, "");
                          },
                        })}
                      />
                    )}
                  </FieldGroup>
                ) : null}

                <FieldGroup
                  id="new-password"
                  label="New password"
                  error={completeForm.formState.errors.password?.message}
                >
                  {({ invalid, describedBy }) => (
                    <PasswordInput
                      id="new-password"
                      autoComplete="new-password"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="forgot-password-new-password"
                      {...completeForm.register("password")}
                    />
                  )}
                </FieldGroup>

                <PasswordComplexityChecklist
                  id="forgot-password-requirements"
                  password={newPasswordValue}
                />

                <FieldGroup
                  id="confirm-new-password"
                  label="Confirm password"
                  error={completeForm.formState.errors.confirmPassword?.message}
                >
                  {({ invalid, describedBy }) => (
                    <PasswordInput
                      id="confirm-new-password"
                      autoComplete="new-password"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="forgot-password-confirm-password"
                      {...completeForm.register("confirmPassword")}
                    />
                  )}
                </FieldGroup>

                <Button
                  type="submit"
                  size="lg"
                  disabled={completeMutation.isPending}
                  className="w-full"
                  data-testid="forgot-password-complete-submit"
                >
                  {completeMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Updating password...
                    </>
                  ) : (
                    "Reset password & sign in"
                  )}
                </Button>
              </form>
            ) : null}

            <Link
              href="/sign-in"
              className="text-center text-sm font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline"
            >
              Back to sign in
            </Link>
          </CardContent>
        </Card>
      </section>
    </main>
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
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ invalid: Boolean(error), describedBy })}
      {hint ? (
        <p id={hintId} className="text-xs text-[var(--color-mute)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          className="text-xs text-[var(--color-danger-500,#c53030)]"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
