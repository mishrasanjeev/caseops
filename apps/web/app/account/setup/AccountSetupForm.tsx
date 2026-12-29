"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  PasswordComplexityChecklist,
  passwordPolicyField,
} from "@/components/account/PasswordComplexityChecklist";
import { Logo } from "@/components/marketing/Logo";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Label } from "@/components/ui/Label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { completeAccountSetup } from "@/lib/api/auth";
import { apiErrorMessage } from "@/lib/api/config";
import { storeSession } from "@/lib/session";

export const ACCOUNT_SETUP_TOKEN_STORAGE_KEY = "caseops.account.setup.token.v1";

function readStoredSetupToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return (window.sessionStorage.getItem(ACCOUNT_SETUP_TOKEN_STORAGE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

function writeStoredSetupToken(value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(ACCOUNT_SETUP_TOKEN_STORAGE_KEY, value);
  } catch {
    // Storage may be blocked in restricted contexts; keep the token in memory.
  }
}

function clearStoredSetupToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(ACCOUNT_SETUP_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures.
  }
}

// Mirrors backend `_complete_account_token` / `enforce_password_policy`
// so the user gets immediate 6-rule feedback before submitting.
const schema = z
  .object({
    password: passwordPolicyField,
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match.",
  });

type FormValues = z.infer<typeof schema>;

export function AccountSetupForm() {
  const router = useRouter();
  const params = useSearchParams();
  // The token is read from the URL into component state, backed up in
  // sessionStorage so a page refresh after URL scrubbing still works, and
  // scrubbed from browser history immediately. We never render it back,
  // log it, or send it to analytics/error tracking.
  const [token, setToken] = useState(() => (params.get("token") ?? "").trim());

  const clearToken = useCallback(() => {
    clearStoredSetupToken();
    setToken("");
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (token) {
      writeStoredSetupToken(token);
      const current = new URLSearchParams(window.location.search);
      if (!current.has("token")) return;
      current.delete("token");
      const cleanQuery = current.toString();
      const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
      return;
    }
    const stored = readStoredSetupToken();
    if (stored) {
      setToken(stored);
    }
  }, [token]);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const passwordValue = form.watch("password") ?? "";

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      completeAccountSetup({ token, password: values.password }),
    onSuccess: (session) => {
      clearStoredSetupToken();
      storeSession(session);
      toast.success(
        `Welcome to CaseOps, ${session.user.full_name.split(" ")[0]}.`,
      );
      router.replace("/app");
    },
    onError: (err) => {
      const message = apiErrorMessage(
        err,
        "We could not complete account setup. The link may be invalid, expired, or already used. Ask your admin to resend the invite.",
      );
      toast.error(message);
    },
  });

  return (
    <main className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      <header className="flex items-center justify-between px-6 py-5 md:px-10">
        <Logo />
        <Link
          href="/sign-in"
          onClick={clearStoredSetupToken}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Sign in instead
        </Link>
      </header>

      <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 pb-16">
        <Card boxed>
          <CardHeader>
            <CardTitle as="h1" className="text-lg">
              Set up your CaseOps account
            </CardTitle>
            <CardDescription>
              Choose a password to finish setting up your account. Setup links
              expire 24 hours after they're sent and can only be used once.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!token ? (
              <MissingTokenState
                title="This setup link is missing a token."
                body="The link in your email may have been broken by your email client. Ask your admin to resend the invite, or paste the full URL from the email into your browser address bar."
              />
            ) : mutation.isError ? (
              <SubmitErrorState
                error={mutation.error}
                onDismiss={() => mutation.reset()}
                onLeave={clearToken}
              />
            ) : (
              <form
                method="post"
                className="flex flex-col gap-4"
                onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
                noValidate
                aria-label="Set up your account"
              >
                <FieldGroup
                  id="password"
                  label="New password"
                  error={form.formState.errors.password?.message}
                  extraDescribedBy="account-setup-password-requirements"
                >
                  {({ invalid, describedBy }) => (
                    <PasswordInput
                      id="password"
                      autoComplete="new-password"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="account-setup-password"
                      {...form.register("password")}
                    />
                  )}
                </FieldGroup>

                <PasswordComplexityChecklist
                  id="account-setup-password-requirements"
                  password={passwordValue}
                />

                <FieldGroup
                  id="confirm-password"
                  label="Confirm password"
                  error={form.formState.errors.confirmPassword?.message}
                >
                  {({ invalid, describedBy }) => (
                    <PasswordInput
                      id="confirm-password"
                      autoComplete="new-password"
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      data-testid="account-setup-confirm"
                      {...form.register("confirmPassword")}
                    />
                  )}
                </FieldGroup>

                <Button
                  type="submit"
                  size="lg"
                  disabled={mutation.isPending}
                  className="mt-2 w-full"
                  data-testid="account-setup-submit"
                >
                  {mutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Activating
                      account…
                    </>
                  ) : (
                    "Activate account"
                  )}
                </Button>

                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={clearToken}
                    className="text-xs font-medium text-[var(--color-mute)] underline-offset-4 hover:text-[var(--color-ink)] hover:underline"
                    data-testid="account-setup-clear-token"
                  >
                    Cancel and clear setup link
                  </button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </section>
    </main>
  );
}

function MissingTokenState({ title, body }: { title: string; body: string }) {
  return (
    <div
      className="flex flex-col gap-3 text-sm text-[var(--color-ink-2)]"
      role="alert"
      data-testid="account-setup-missing-token"
    >
      <p className="font-medium text-[var(--color-ink)]">{title}</p>
      <p className="leading-relaxed text-[var(--color-mute)]">{body}</p>
      <div className="mt-1">
        <Link
          href="/sign-in"
          className="text-sm font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      </div>
    </div>
  );
}

function SubmitErrorState({
  error,
  onDismiss,
  onLeave,
}: {
  error: unknown;
  onDismiss: () => void;
  onLeave: () => void;
}) {
  const message = apiErrorMessage(
    error,
    "We could not complete account setup. The link may be invalid, expired, or already used. Ask your admin to resend the invite.",
  );
  return (
    <div
      className="flex flex-col gap-3 text-sm text-[var(--color-ink-2)]"
      role="alert"
      data-testid="account-setup-submit-error"
    >
      <p className="font-medium text-[var(--color-ink)]">
        We could not complete account setup.
      </p>
      <p className="leading-relaxed text-[var(--color-mute)]">{message}</p>
      <div className="mt-1 flex items-center gap-3">
        <button
          type="button"
          onClick={onDismiss}
          className="text-sm font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline"
          data-testid="account-setup-error-retry"
        >
          Try again
        </button>
        <Link
          href="/sign-in"
          onClick={onLeave}
          className="text-sm font-medium text-[var(--color-mute)] underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      </div>
    </div>
  );
}

function FieldGroup({
  id,
  label,
  error,
  extraDescribedBy,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  extraDescribedBy?: string;
  children: (state: { invalid: boolean; describedBy: string | undefined }) => React.ReactNode;
}) {
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [extraDescribedBy, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ invalid: Boolean(error), describedBy })}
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
