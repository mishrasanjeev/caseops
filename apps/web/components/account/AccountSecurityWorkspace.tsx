"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage } from "@/lib/api/config";
import {
  completeMfaStepUp,
  disableMfa,
  fetchAccountSecurity,
  regenerateMfaRecoveryCodes,
  startMfaEnrollment,
  verifyMfaEnrollment,
} from "@/lib/api/endpoints";
import type { MFASecurityStatusResponse } from "@/lib/api/schemas";
import { formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { internalAppHref } from "@/lib/safe-href";
import { safePostLoginPath } from "@/lib/safe-next-path";

function isActiveMfaStatus(value: string | undefined): boolean {
  return value === "enrolled" || value === "active" || value === "enabled";
}

export function AccountSecurityWorkspace({
  inAppShell = false,
}: {
  inAppShell?: boolean;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = safePostLoginPath(searchParams.get("next"));
  const workspaceHref = internalAppHref(nextPath) ?? "/app";

  const [verifyCode, setVerifyCode] = useState("");
  const [stepUpCode, setStepUpCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableReason, setDisableReason] = useState("User requested MFA reset");
  const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  const status = useQuery({
    queryKey: ["account-security"],
    queryFn: fetchAccountSecurity,
  });

  const enroll = useMutation({
    mutationFn: startMfaEnrollment,
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not start MFA enrollment.")),
  });

  const verify = useMutation({
    mutationFn: verifyMfaEnrollment,
    onSuccess: (data) => {
      setRecoveryCodes(data.recovery_codes);
      setVerifyCode("");
      enroll.reset();
      queryClient.setQueryData<MFASecurityStatusResponse | undefined>(
        ["account-security"],
        (previous) =>
          previous
            ? {
                ...previous,
                mfa_status: "enrolled",
                recovery_codes_remaining: data.recovery_codes.length,
              }
            : previous,
      );
      queryClient.invalidateQueries({ queryKey: ["account-security"] });
      toast.success("MFA enrolled.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not verify MFA code.")),
  });

  const stepUp = useMutation({
    mutationFn: completeMfaStepUp,
    onSuccess: () => {
      setStepUpCode("");
      queryClient.invalidateQueries({ queryKey: ["account-security"] });
      toast.success("Step-up verified.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not verify step-up.")),
  });

  const regenerate = useMutation({
    mutationFn: regenerateMfaRecoveryCodes,
    onSuccess: (data) => {
      setRecoveryCodes(data.recovery_codes);
      queryClient.invalidateQueries({ queryKey: ["account-security"] });
      toast.success("Recovery codes regenerated.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not regenerate codes.")),
  });

  const disable = useMutation({
    mutationFn: disableMfa,
    onSuccess: () => {
      setDisableCode("");
      setConfirmDisableOpen(false);
      setRecoveryCodes([]);
      queryClient.setQueryData<MFASecurityStatusResponse | undefined>(
        ["account-security"],
        (previous) =>
          previous
            ? {
                ...previous,
                mfa_status: "disabled",
                recovery_codes_remaining: 0,
                recent_step_up_expires_at: null,
              }
            : previous,
      );
      queryClient.invalidateQueries({ queryKey: ["account-security"] });
      toast.success("MFA disabled.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not disable MFA.")),
  });

  const mfaActive = isActiveMfaStatus(status.data?.mfa_status);
  const mfaPending = status.data?.mfa_status === "pending";
  const showVerifyControls = Boolean(enroll.data) || mfaPending;
  const disableReady =
    disableCode.trim().length >= 6 && disableReason.trim().length >= 8;

  const content = (
    <>
      {!inAppShell ? (
        <div>
          <Link
            href={workspaceHref}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to workspace
          </Link>
        </div>
      ) : null}

      <PageHeader
        eyebrow="Account"
        title="Security"
        description="Manage account MFA and recent step-up authorization."
      />

      {status.isError ? (
        <QueryErrorState
          title="Could not load security status"
          error={status.error}
          onRetry={() => status.refetch()}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">MFA status</CardTitle>
              <CardDescription>
                TOTP protects platform administration and other high-risk actions.
              </CardDescription>
            </div>
            <ShieldCheck
              className="h-5 w-5 text-[var(--color-brand-700)]"
              aria-hidden
            />
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {status.isPending ? (
              <div className="flex items-center gap-2 text-[var(--color-mute)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading security status...
              </div>
            ) : null}
            {status.data ? (
              <>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-mute)]">MFA</span>
                  <span className="font-medium">
                    {codeLabel(status.data.mfa_status)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-mute)]">Required</span>
                  <span className="font-medium">
                    {status.data.mfa_required ? "Yes" : "No"}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-mute)]">Recovery codes</span>
                  <span className="font-medium">
                    {status.data.recovery_codes_remaining}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--color-mute)]">Step-up expires</span>
                  <span className="font-medium">
                    {status.data.recent_step_up_expires_at
                      ? formatLegalDateTime(status.data.recent_step_up_expires_at)
                      : "-"}
                  </span>
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>
      )}

      {status.data && !mfaActive ? (
        <Card data-testid="mfa-enroll-card">
          <CardHeader>
            <CardTitle as="h2">Enroll TOTP</CardTitle>
            <CardDescription>
              Use an authenticator app, then verify the six-digit code to activate
              MFA on your account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              type="button"
              onClick={() => enroll.mutate()}
              disabled={enroll.isPending}
            >
              {enroll.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <KeyRound className="h-4 w-4" aria-hidden />
              )}
              {enroll.data ? "Restart enrollment" : "Start enrollment"}
            </Button>

            {showVerifyControls ? (
              <div
                className={
                  enroll.data
                    ? "grid gap-4 md:grid-cols-[240px_1fr]"
                    : "space-y-3"
                }
              >
                {enroll.data ? (
                  <img
                    alt="TOTP enrollment QR code"
                    className="h-60 w-60 overflow-hidden rounded border border-[var(--color-line)] bg-white"
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(enroll.data.qr_svg)}`}
                  />
                ) : (
                  <p className="text-sm text-[var(--color-mute)]">
                    Enrollment is pending. Enter the six-digit code from your
                    authenticator app, or start enrollment again to generate a
                    fresh QR code.
                  </p>
                )}
                <div className="space-y-3">
                  {enroll.data ? (
                    <div className="tabular-nums text-sm">{enroll.data.secret}</div>
                  ) : null}
                  <Input
                    aria-label="MFA verification code"
                    placeholder="123456"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={verifyCode}
                    onChange={(event) => setVerifyCode(event.target.value)}
                  />
                  <Button
                    type="button"
                    onClick={() => verify.mutate(verifyCode)}
                    disabled={verify.isPending || verifyCode.trim().length < 6}
                  >
                    {verify.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : null}
                    Verify enrollment
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {status.data && mfaActive ? (
        <>
          <Card data-testid="mfa-step-up-card">
            <CardHeader>
              <CardTitle as="h2">Step-up verification</CardTitle>
              <CardDescription>
                Complete a recent MFA challenge for protected actions.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:flex-row">
              <Input
                aria-label="Step-up code"
                placeholder="Authenticator or recovery code"
                autoComplete="one-time-code"
                value={stepUpCode}
                onChange={(event) => setStepUpCode(event.target.value)}
              />
              <Button
                type="button"
                onClick={() =>
                  stepUp.mutate({ code: stepUpCode, purpose: "step_up" })
                }
                disabled={stepUp.isPending || stepUpCode.trim().length < 6}
              >
                Verify step-up
              </Button>
            </CardContent>
          </Card>

          <Card data-testid="mfa-recovery-codes-card">
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
              <div>
                <CardTitle as="h2">Recovery codes</CardTitle>
                <CardDescription>
                  Single-use backup codes for when your authenticator app is
                  unavailable. {status.data.recovery_codes_remaining} remaining.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => regenerate.mutate()}
                disabled={regenerate.isPending}
              >
                Regenerate recovery codes
              </Button>
            </CardHeader>
            {recoveryCodes.length > 0 ? (
              <CardContent className="space-y-4">
                <p className="text-xs text-[var(--color-mute)]">
                  Store these codes in a safe place. Each code is shown once and
                  can be used only once.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {recoveryCodes.map((code) => (
                    <div
                      key={code}
                      className="rounded border border-[var(--color-line)] p-2 tabular-nums text-sm"
                    >
                      {code}
                    </div>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => router.replace(workspaceHref)}
                  >
                    Continue to workspace
                  </Button>
                </div>
              </CardContent>
            ) : null}
          </Card>

          <Card data-testid="mfa-disable-card">
            <CardHeader>
              <CardTitle as="h2">Disable MFA</CardTitle>
              <CardDescription>
                Disabling MFA requires a valid challenge code and an audit reason
                of at least 8 characters.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Input
                aria-label="MFA disable code"
                placeholder="Authenticator or recovery code"
                autoComplete="one-time-code"
                value={disableCode}
                onChange={(event) => setDisableCode(event.target.value)}
              />
              <Input
                aria-label="MFA disable reason"
                value={disableReason}
                onChange={(event) => setDisableReason(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmDisableOpen(true)}
                disabled={disable.isPending || !disableReady}
              >
                Disable MFA
              </Button>
            </CardContent>
          </Card>

          <ConfirmDialog
            open={confirmDisableOpen}
            onOpenChange={setConfirmDisableOpen}
            title="Disable multi-factor authentication?"
            description="Turning off TOTP removes authenticator verification for protected actions and records your audit reason. You can enroll again on this page at any time."
            confirmLabel="Disable MFA"
            pendingLabel="Disabling MFA…"
            errorFallback="Could not disable MFA."
            confirmDisabled={!disableReady}
            testId="mfa-disable-confirm-dialog"
            onConfirm={() =>
              disable.mutateAsync({
                code: disableCode.trim(),
                reason: disableReason.trim(),
              })
            }
          />
        </>
      ) : null}
    </>
  );

  if (inAppShell) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-6" data-testid="account-security-in-app">
        {content}
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 p-6" data-testid="account-security-standalone">
      {content}
    </main>
  );
}
