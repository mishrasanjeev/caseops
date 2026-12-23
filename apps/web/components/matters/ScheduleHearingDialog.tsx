"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Loader2, Video } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
import { apiErrorMessage } from "@/lib/api/config";
import {
  createMatterHearing,
  fetchCourtVcDirectory,
  fetchNotificationPreferences,
} from "@/lib/api/endpoints";
import { meaningfulTextError } from "@/lib/field-validation";
import { externalHref } from "@/lib/safe-href";

type PhoneChannel = "sms" | "whatsapp";
const PHONE_CHANNEL_LABEL: Record<PhoneChannel, string> = {
  sms: "Text message (SMS)",
  whatsapp: "WhatsApp",
};

/**
 * ScheduleHearingDialog — manual hearing creation for matters without
 * a third-party court-sync feed. Originally landed on the dedicated
 * Hearings tab (BUG-004 fix, 2026-04-20). Lifted here on 2026-04-30
 * so the matter cockpit empty-state can reuse it (BUG-019/025 durable
 * closure: workflow-as-fix, not UX-as-fix).
 *
 * The component is self-contained — it owns the dialog open/close
 * state, the form fields, and the mutation. Callers control:
 * - ``matterId`` — required, target matter.
 * - ``triggerLabel`` — defaults to "Schedule hearing".
 * - ``triggerSize`` / ``triggerVariant`` — defaults match the prior
 *   inline button on the Hearings tab.
 *
 * On success, invalidates the matter workspace query so calendars,
 * upcoming-hearings cards, and the hearings tab all repaint.
 */
export function ScheduleHearingDialog({
  matterId,
  triggerLabel = "Schedule hearing",
  triggerSize = "sm",
  triggerVariant = "primary",
}: {
  matterId: string;
  triggerLabel?: string;
  triggerSize?: "sm" | "md" | "lg";
  triggerVariant?: "primary" | "secondary" | "ghost" | "outline";
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [hearingOn, setHearingOn] = useState("");
  const [forumName, setForumName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [judgeName, setJudgeName] = useState("");
  const [courtNumber, setCourtNumber] = useState("");
  const [itemNumber, setItemNumber] = useState("");
  const [hearingMode, setHearingMode] = useState<"unknown" | "physical" | "virtual" | "hybrid">("unknown");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  // Phone channels the workspace has enabled and the provider can send on.
  // Each recipient still receives them only after their own verified opt-in.
  const preferences = useQuery({
    queryKey: ["notification-preferences"],
    queryFn: fetchNotificationPreferences,
    enabled: open,
  });
  const vcDirectory = useQuery({
    queryKey: ["court-vc-directory", forumName.trim()],
    queryFn: () => fetchCourtVcDirectory(forumName.trim() || undefined),
    enabled: open,
  });
  const availablePhoneChannels = (["sms", "whatsapp"] as const).filter((channel) => {
    const tenant = preferences.data?.tenant.channels[channel];
    return Boolean(tenant?.enabled && tenant?.provider_configured);
  });
  const [skippedPhoneChannels, setSkippedPhoneChannels] = useState<PhoneChannel[]>([]);
  const phoneChannels = availablePhoneChannels.filter(
    (channel) => !skippedPhoneChannels.includes(channel),
  );

  const mutation = useMutation({
    mutationFn: () => {
      const cleanedUrl = meetingUrl.trim() || null;
      const effectiveMode =
        cleanedUrl && hearingMode === "unknown" ? "virtual" : hearingMode;
      return createMatterHearing({
        matterId,
        hearing_on: hearingOn,
        forum_name: forumName.trim(),
        purpose: purpose.trim(),
        judge_name: judgeName.trim() || null,
        court_number: courtNumber.trim() || null,
        item_number: itemNumber.trim() || null,
        hearing_mode: effectiveMode,
        meeting_url: effectiveMode === "physical" ? null : cleanedUrl,
        ...(phoneChannels.length
          ? { reminder_channels: ["in_app", "email", ...phoneChannels] }
          : {}),
      });
    },
    onSuccess: async () => {
      setOpen(false);
      setHearingOn("");
      setForumName("");
      setPurpose("");
      setJudgeName("");
      setCourtNumber("");
      setItemNumber("");
      setHearingMode("unknown");
      setMeetingUrl("");
      setFormError(null);
      setSkippedPhoneChannels([]);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "workspace"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "next-hearing-history"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "reminders"],
        }),
      ]);
      toast.success("Hearing scheduled.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not schedule hearing."));
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size={triggerSize}
          variant={triggerVariant}
          data-testid="schedule-hearing-open"
        >
          <CalendarPlus className="h-4 w-4" aria-hidden /> {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Schedule a hearing</DialogTitle>
          <DialogDescription>
            Add a listing manually. Dates imported by court sync appear
            here alongside manual entries — pick whichever fits the
            matter.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const forumErr = meaningfulTextError(forumName, "Forum / bench", {
              required: true,
              minLength: 2,
              maxLength: 255,
            });
            if (forumErr) {
              setFormError(forumErr);
              return;
            }
            const purposeErr = meaningfulTextError(purpose, "Purpose / stage", {
              required: true,
              minLength: 2,
              maxLength: 255,
            });
            if (purposeErr) {
              setFormError(purposeErr);
              return;
            }
            if (judgeName.trim()) {
              const judgeErr = meaningfulTextError(judgeName, "Judge name", {
                required: false,
                minLength: 2,
                maxLength: 255,
              });
              if (judgeErr) {
                setFormError(judgeErr);
                return;
              }
            }
            if (meetingUrl.trim()) {
              if (hearingMode === "physical") {
                setFormError("Physical hearings cannot include a video-conferencing link.");
                return;
              }
              const parsed = externalHref(meetingUrl.trim());
              if (!parsed || !parsed.startsWith("https://")) {
                setFormError("Video-conferencing link must be a valid https:// URL.");
                return;
              }
            }
            setFormError(null);
            mutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="hearing_on">Hearing date</Label>
            <Input
              id="hearing_on"
              type="date"
              required
              value={hearingOn}
              onChange={(e) => setHearingOn(e.target.value)}
              data-testid="schedule-hearing-date"
            />
          </div>
          <div>
            <Label htmlFor="forum_name">Forum / bench</Label>
            <Input
              id="forum_name"
              type="text"
              required
              minLength={2}
              maxLength={255}
              placeholder="e.g. Delhi HC, Bench: Hon'ble Mr. Justice X"
              value={forumName}
              onChange={(e) => setForumName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="purpose">Purpose / stage</Label>
            <Input
              id="purpose"
              type="text"
              required
              minLength={2}
              maxLength={255}
              placeholder="e.g. Arguments on bail, first listing, evidence"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="judge_name">Judge name (optional)</Label>
            <Input
              id="judge_name"
              type="text"
              maxLength={255}
              placeholder="Leave blank if the bench is not yet assigned"
              value={judgeName}
              onChange={(e) => setJudgeName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <Label htmlFor="schedule_court_number">Court number (optional)</Label>
              <Input
                id="schedule_court_number"
                type="text"
                maxLength={120}
                placeholder="e.g. Court 08"
                value={courtNumber}
                onChange={(e) => setCourtNumber(e.target.value)}
                data-testid="schedule-hearing-court-number"
              />
            </div>
            <div>
              <Label htmlFor="schedule_item_number">Item number (optional)</Label>
              <Input
                id="schedule_item_number"
                type="text"
                maxLength={80}
                placeholder="e.g. 14"
                value={itemNumber}
                onChange={(e) => setItemNumber(e.target.value)}
                data-testid="schedule-hearing-item-number"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <Label htmlFor="hearing_mode">Hearing mode</Label>
              <select
                id="hearing_mode"
                className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={hearingMode}
                onChange={(e) => {
                  const next = e.target.value as typeof hearingMode;
                  setHearingMode(next);
                  if (next === "physical") setMeetingUrl("");
                }}
                data-testid="schedule-hearing-mode"
              >
                <option value="unknown">Not specified</option>
                <option value="physical">Physical (in court)</option>
                <option value="virtual">Virtual (video conference)</option>
                <option value="hybrid">Hybrid (physical + VC)</option>
              </select>
            </div>
            <div>
              <Label htmlFor="meeting_url">Video-conferencing link</Label>
              <Input
                id="meeting_url"
                type="url"
                disabled={hearingMode === "physical"}
                placeholder="https://www.webex.com/..."
                value={meetingUrl}
                onChange={(e) => {
                  setMeetingUrl(e.target.value);
                  if (e.target.value.trim() && hearingMode === "unknown") {
                    setHearingMode("virtual");
                  }
                }}
                data-testid="schedule-hearing-vc-url"
              />
            </div>
          </div>
          {hearingMode !== "physical" ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-mute)]">
              <Video className="h-3.5 w-3.5 text-[var(--color-brand-600)]" aria-hidden />
              <span>Quick VC link:</span>
              <button
                type="button"
                className="rounded border border-[var(--color-line)] bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-brand-500)]"
                onClick={() => {
                  setMeetingUrl("https://www.webex.com/");
                  if (hearingMode === "unknown") setHearingMode("virtual");
                }}
                data-testid="schedule-hearing-vc-webex"
              >
                Cisco Webex
              </button>
              {vcDirectory.data?.suggested_url ? (
                <button
                  type="button"
                  className="rounded border border-[var(--color-line)] bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--color-brand-700)] hover:border-[var(--color-brand-500)]"
                  onClick={() => {
                    if (vcDirectory.data?.suggested_url) {
                      setMeetingUrl(vcDirectory.data.suggested_url);
                      if (hearingMode === "unknown") setHearingMode("virtual");
                    }
                  }}
                  data-testid="schedule-hearing-vc-suggested"
                >
                  Use court VC portal
                </button>
              ) : null}
            </div>
          ) : null}
          {availablePhoneChannels.length ? (
            <fieldset className="flex flex-col gap-1.5 text-sm text-[var(--color-ink-2)]">
              <legend className="mb-1 text-xs font-medium text-[var(--color-mute)]">
                Also remind by
              </legend>
              {availablePhoneChannels.map((channel) => (
                <label key={channel} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={phoneChannels.includes(channel)}
                    onChange={(event) =>
                      setSkippedPhoneChannels((current) =>
                        event.target.checked
                          ? current.filter((item) => item !== channel)
                          : [...current, channel],
                      )
                    }
                  />
                  {PHONE_CHANNEL_LABEL[channel]}
                </label>
              ))}
              <span className="text-xs text-[var(--color-mute)]">
                Sent only to colleagues who verified a number and opted in.
              </span>
            </fieldset>
          ) : null}
          <p
            className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]"
            role="note"
          >
            <strong className="font-medium text-[var(--color-ink-2)]">Reminders:</strong>{" "}
            the hearing will appear on this page and on the matter overview.
            Email reminders (T-24h and T-1h) are scheduled the moment the
            hearing is saved — they'll be delivered once the workspace's
            email provider is configured.
          </p>
          {formError ? (
            <p
              role="alert"
              className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
              data-testid="schedule-hearing-error"
            >
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || !hearingOn || !forumName || !purpose}
              data-testid="schedule-hearing-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                </>
              ) : (
                "Schedule"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
