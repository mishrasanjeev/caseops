"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, RefreshCw, Send, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  confirmPhoneVerification,
  fetchPhoneContact,
  removePhoneContact,
  sendPhoneTestMessage,
  setPhoneConsent,
  startPhoneVerification,
} from "@/lib/api/endpoints";
import type {
  PhoneChannel,
  PhoneContactStatusResponse,
  PhoneTestTemplate,
} from "@/lib/api/schemas";
import { externalHref } from "@/lib/safe-href";

const CHANNEL_LABEL: Record<PhoneChannel, string> = {
  sms: "Text message (SMS)",
  whatsapp: "WhatsApp",
};

// services/phone_notifications.py phone_admission reasons, in plain words.
export const PHONE_BLOCK_COPY: Record<string, string> = {
  kill_switch_active: "Paused for every workspace by CaseOps.",
  provider_disabled: "Not set up for this deployment yet.",
  provider_incomplete: "Not set up for this deployment yet.",
  mock_transport_outside_local: "Not set up for this deployment yet.",
  workspace_channel_disabled: "A workspace admin has not turned this on.",
  phone_requires_workspace_member: "Only workspace members can receive these.",
  phone_not_registered: "Add and verify your mobile number first.",
  phone_not_verified: "Verify your mobile number first.",
  phone_consent_missing: "Off. Turn it on to receive reminders here.",
  phone_opted_out: "Off. You turned this off.",
  sms_requires_indian_number: "Text messages need an Indian (+91) number.",
};

function consentText(channel: PhoneChannel): string {
  const via = channel === "sms" ? "text message" : "WhatsApp";
  return (
    `I agree to receive hearing reminders and workspace alerts from CaseOps by ${via} ` +
    "on this number. Each message carries only the Matter code, hearing date, time and " +
    "court. I can turn this off here at any time" +
    (channel === "whatsapp" ? ", or reply STOP on WhatsApp." : ".")
  );
}

interface InboundChallenge {
  code: string;
  url: string | null;
  displayNumber: string | null;
}

export function PhoneChannelPreferences(): React.JSX.Element {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["notification-phone"],
    queryFn: fetchPhoneContact,
    refetchInterval: (current) =>
      current.state.data?.verification_pending &&
      current.state.data?.verification_mode === "inbound_whatsapp"
        ? 4000
        : false,
  });
  const [phoneNumber, setPhoneNumber] = useState("");
  const [codeChannel, setCodeChannel] = useState<PhoneChannel>("sms");
  const [code, setCode] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [inboundChallenge, setInboundChallenge] = useState<InboundChallenge | null>(null);
  const [agreed, setAgreed] = useState<Record<PhoneChannel, boolean>>({
    sms: false,
    whatsapp: false,
  });

  const settle = (data: PhoneContactStatusResponse) => {
    queryClient.setQueryData(["notification-phone"], data);
    void queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
  };

  useEffect(() => {
    if (!inboundChallenge) return;
    if (query.data?.verified) {
      setInboundChallenge(null);
      setEditing(false);
      setPhoneNumber("");
      void queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
      toast.success("Mobile number verified");
    } else if (query.data && !query.data.verification_pending) {
      setInboundChallenge(null);
    }
  }, [inboundChallenge, query.data, queryClient]);

  const sendCode = useMutation({
    mutationFn: (channel: PhoneChannel) => startPhoneVerification({ phoneNumber, channel }),
    onSuccess: (data) => {
      settle(data);
      setCode("");
      if (data.verification_mode === "inbound_whatsapp" && data.verification_inbound_code) {
        setInboundChallenge({
          code: data.verification_inbound_code,
          url: data.verification_whatsapp_url ?? null,
          displayNumber: data.verification_whatsapp_display_number ?? null,
        });
        toast.success("Send the verification message on WhatsApp to finish");
      } else {
        setInboundChallenge(null);
        toast.success("Code sent");
      }
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not send the code.")),
  });
  const verify = useMutation({
    mutationFn: () => confirmPhoneVerification(code),
    onSuccess: (data) => {
      settle(data);
      setInboundChallenge(null);
      setEditing(false);
      setPhoneNumber("");
      toast.success("Mobile number verified");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "That code did not work.")),
  });
  const consent = useMutation({
    mutationFn: (input: { channel: PhoneChannel; optedIn: boolean }) =>
      setPhoneConsent({
        ...input,
        consentTextVersion: query.data?.consent_text_version,
      }),
    onSuccess: (data, input) => {
      settle(data);
      setAgreed((current) => ({ ...current, [input.channel]: false }));
      toast.success(input.optedIn ? "Reminders turned on" : "Reminders turned off");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not save this choice.")),
  });
  const [lastTest, setLastTest] = useState<Record<PhoneChannel, string | null>>({
    sms: null,
    whatsapp: null,
  });
  const sendTest = useMutation({
    mutationFn: (input: { channel: PhoneChannel; template: PhoneTestTemplate }) =>
      sendPhoneTestMessage(input),
    onSuccess: (data, input) => {
      setLastTest((current) => ({ ...current, [input.channel]: data.message }));
      toast.success(data.message);
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not send the test message.")),
  });
  const remove = useMutation({
    mutationFn: removePhoneContact,
    onSuccess: (data) => {
      settle(data);
      setLastTest({ sms: null, whatsapp: null });
      toast.success("Mobile number removed");
    },
  });

  if (query.isPending) {
    return (
      <Card>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-16 w-full" />
        </CardContent>
      </Card>
    );
  }
  if (query.isError) {
    return (
      <QueryErrorState
        title="Could not load your mobile number settings"
        error={query.error}
        onRetry={query.refetch}
      />
    );
  }

  const status = query.data;
  const channels: PhoneChannel[] = ["sms", "whatsapp"];
  const codeChannels = channels.filter(
    (channel) => status.channels[channel].tenant_enabled && status.channels[channel].provider_ready,
  );
  const selectedCodeChannel = codeChannels.includes(codeChannel) ? codeChannel : codeChannels[0];
  const showEntry = !status.verified || editing;

  return (
    <Card data-testid="phone-channel-preferences">
      <CardHeader>
        <CardTitle as="h2">Text and WhatsApp reminders</CardTitle>
        <CardDescription>
          Off unless you verify a mobile number and turn a channel on. Messages carry only the
          Matter code, hearing date, time and court.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {status.verified && !editing ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line)] bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <Smartphone className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
              <span className="tabular-nums tabular-nums text-[var(--color-ink)]">
                {status.phone_masked}
              </span>
              <Badge tone="success">Verified</Badge>
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                Change number
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => setConfirmingRemove(true)}
              >
                Remove number
              </Button>
            </div>
          </div>
        ) : null}

        {showEntry ? (
          codeChannels.length === 0 ? (
            <p className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-ink-2)]">
              Text and WhatsApp reminders are not available in this workspace yet. A workspace
              admin can turn them on under Admin, Notifications once the provider is set up.
            </p>
          ) : (
            <form
              className="grid gap-3 md:grid-cols-[minmax(0,16rem)_auto_auto] md:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                if (selectedCodeChannel) sendCode.mutate(selectedCodeChannel);
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor="phone-number">Mobile number</Label>
                <Input
                  id="phone-number"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+91 98123 45678"
                  value={phoneNumber}
                  onChange={(event) => setPhoneNumber(event.target.value)}
                  required
                />
              </div>
              {codeChannels.length > 1 ? (
                <fieldset className="flex gap-3 text-sm text-[var(--color-ink-2)]">
                  <legend className="mb-1 text-xs font-medium text-[var(--color-mute)]">
                    Send the code by
                  </legend>
                  {codeChannels.map((channel) => (
                    <label key={channel} className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="code-channel"
                        value={channel}
                        checked={selectedCodeChannel === channel}
                        onChange={() => setCodeChannel(channel)}
                      />
                      {channel === "sms" ? "SMS" : "WhatsApp"}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <Button type="submit" size="md" disabled={sendCode.isPending || !phoneNumber.trim()}>
                {sendCode.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : null}
                Send code
              </Button>
            </form>
          )
        ) : null}

        {status.verification_pending && status.verification_mode === "inbound_whatsapp" ? (
          <div
            data-testid="whatsapp-inbound-verification"
            className="flex flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-3 text-sm text-[var(--color-ink)]"
          >
            <p className="max-w-[70ch]">
              {inboundChallenge ? (
                <>
                  Send this one-time message from your WhatsApp ({status.phone_masked}) to{" "}
                  <span className="font-medium tabular-nums">
                    {inboundChallenge.displayNumber ??
                      status.verification_whatsapp_display_number ??
                      "CaseOps WhatsApp"}
                  </span>
                  :
                </>
              ) : (
                <>
                  Waiting for your verification message from {status.phone_masked} on WhatsApp
                  {status.verification_whatsapp_display_number
                    ? ` to ${status.verification_whatsapp_display_number}`
                    : ""}
                  . If you closed WhatsApp before sending it, wait a minute and click Send code
                  again.
                </>
              )}
            </p>
            {inboundChallenge ? (
              <div className="inline-flex w-fit items-center rounded border border-[var(--color-line)] bg-white px-3 py-1.5 text-sm font-semibold tabular-nums text-[var(--color-ink)]">
                VERIFY {inboundChallenge.code}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {externalHref(inboundChallenge?.url) ? (
                <a
                  href={externalHref(inboundChallenge?.url) ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--button-primary-bg)] px-3.5 text-sm font-medium text-[var(--button-primary-text)] shadow-[var(--shadow-soft)] transition-all hover:bg-[var(--button-primary-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)]"
                >
                  Open WhatsApp and send verification
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${query.isFetching ? "animate-spin" : ""}`}
                  aria-hidden
                />
                Check status
              </Button>
            </div>
            <p className="text-xs text-[var(--color-mute)]">
              This page checks automatically every few seconds once WhatsApp delivers your message.
            </p>
          </div>
        ) : status.verification_pending ? (
          <form
            className="grid gap-3 md:grid-cols-[minmax(0,10rem)_auto] md:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              verify.mutate();
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor="phone-code">
                Code sent to {status.phone_masked}
              </Label>
              <Input
                id="phone-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                className="tabular-nums tabular-nums"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                required
              />
            </div>
            <Button type="submit" size="md" disabled={verify.isPending || code.length !== 6}>
              Verify
            </Button>
          </form>
        ) : null}

        <ul className="flex flex-col divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)] bg-white">
          {channels.map((channel) => {
            const record = status.channels[channel];
            const blocked = record.blocked_reason
              ? PHONE_BLOCK_COPY[record.blocked_reason] ?? "Not available."
              : null;
            const canOptIn =
              status.verified && !record.opted_in && record.tenant_enabled && record.provider_ready;
            const consentId = `phone-consent-${channel}`;
            return (
              <li key={channel} className="flex flex-col gap-3 px-4 py-3" data-testid={`phone-channel-${channel}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[var(--color-ink)]">
                    {CHANNEL_LABEL[channel]}
                  </span>
                  <Badge tone={record.deliverable ? "success" : "neutral"}>
                    {record.deliverable ? "On" : record.opted_in ? "On, not deliverable" : "Off"}
                  </Badge>
                </div>
                {!record.deliverable && blocked ? (
                  <p className="text-xs text-[var(--color-mute)]">{blocked}</p>
                ) : null}
                {record.opted_in ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {record.deliverable ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={sendTest.isPending || consent.isPending}
                            data-testid={`phone-test-alert-${channel}`}
                            onClick={() => sendTest.mutate({ channel, template: "alert" })}
                          >
                            {sendTest.isPending &&
                            sendTest.variables?.channel === channel &&
                            sendTest.variables?.template === "alert" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Send className="h-3.5 w-3.5" aria-hidden />
                            )}
                            Send test alert
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={sendTest.isPending || consent.isPending}
                            data-testid={`phone-test-hearing-${channel}`}
                            onClick={() =>
                              sendTest.mutate({ channel, template: "hearing_reminder" })
                            }
                          >
                            {sendTest.isPending &&
                            sendTest.variables?.channel === channel &&
                            sendTest.variables?.template === "hearing_reminder" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Send className="h-3.5 w-3.5" aria-hidden />
                            )}
                            Send test reminder
                          </Button>
                        </>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={consent.isPending || sendTest.isPending}
                        onClick={() => consent.mutate({ channel, optedIn: false })}
                      >
                        Turn off
                      </Button>
                    </div>
                    {lastTest[channel] ? (
                      <p
                        className="text-xs text-[var(--color-ink-2)]"
                        data-testid={`phone-test-status-${channel}`}
                      >
                        {lastTest[channel]}
                      </p>
                    ) : null}
                  </div>
                ) : canOptIn ? (
                  <div className="flex flex-col gap-2">
                    <label htmlFor={consentId} className="flex items-start gap-2 text-sm text-[var(--color-ink-2)]">
                      <input
                        id={consentId}
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={agreed[channel]}
                        onChange={(event) =>
                          setAgreed((current) => ({ ...current, [channel]: event.target.checked }))
                        }
                      />
                      <span className="max-w-[70ch]">{consentText(channel)}</span>
                    </label>
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!agreed[channel] || consent.isPending}
                        onClick={() => consent.mutate({ channel, optedIn: true })}
                      >
                        Turn on {channel === "sms" ? "SMS" : "WhatsApp"}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {confirmingRemove ? (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setConfirmingRemove(false);
            }}
            title={`Remove ${status.phone_masked ?? "your mobile number"}?`}
            description="Text and WhatsApp hearing reminders stop at once. Adding a number again needs a new verification code."
            confirmLabel="Remove number"
            pendingLabel="Removing…"
            onConfirm={() => remove.mutateAsync()}
            errorFallback="Could not remove the number."
            testId="phone-remove-dialog"
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
