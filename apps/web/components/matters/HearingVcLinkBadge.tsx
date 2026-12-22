"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Loader2, Pencil, Video } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import { resolveCourtVcLink, saveCourtVcEndpoint } from "@/lib/api/dec22-enhancements";
import { formatLegalDate } from "@/lib/dates";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

/**
 * Virtual Hearing / VC Link Resolver & Manager (ENH-003).
 *
 * Resolves the active VC link for an exact court, bench, courtroom, and hearing date:
 * - Detects platform strictly from the verified URL (never guesses from court name).
 * - Clearly labels direct meeting URLs ("Join virtual hearing") vs court portals
 *   ("Open court VC portal").
 * - Displays separate official Source link, publication/verification dates, and a
 *   "Verify before joining" warning whenever the link is unverified or stale.
 * - Lets authorized users save/supersede a courtroom VC link while preserving history.
 */
export function HearingVcLinkBadge({
  hearingId,
  courtName,
  benchName,
  courtroomNumber,
  hearingDate,
  hearingMeetingUrl,
  hearingMode,
  canEdit = false,
}: {
  hearingId: string;
  courtName: string | null | undefined;
  benchName?: string | null;
  courtroomNumber?: string | null;
  hearingDate?: string | null;
  hearingMeetingUrl?: string | null;
  hearingMode?: string | null;
  canEdit?: boolean;
}) {
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [formCourt, setFormCourt] = useState(courtName ?? "");
  const [formBench, setFormBench] = useState(benchName ?? "");
  const [formRoom, setFormRoom] = useState(courtroomNumber ?? "");
  const [formUrl, setFormUrl] = useState(hearingMeetingUrl ?? "");
  const [formMeetingId, setFormMeetingId] = useState("");
  const [formSourceUrl, setFormSourceUrl] = useState("");
  const [formPortalOnly, setFormPortalOnly] = useState(false);
  const [formVerified, setFormVerified] = useState(true);

  const shouldQuery = Boolean(hearingMeetingUrl || (courtName && hearingMode !== "physical"));
  const resolveQuery = useQuery({
    queryKey: [
      "vc-link-resolve",
      courtName ?? "",
      benchName ?? "",
      courtroomNumber ?? "",
      hearingDate ?? "",
      hearingMeetingUrl ?? "",
    ],
    queryFn: () =>
      resolveCourtVcLink({
        court_name: courtName ?? undefined,
        bench_name: benchName ?? undefined,
        courtroom_number: courtroomNumber ?? undefined,
        hearing_date: hearingDate ?? undefined,
        hearing_meeting_url: hearingMeetingUrl ?? undefined,
      }),
    enabled: shouldQuery,
    staleTime: 60_000,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      saveCourtVcEndpoint({
        court_name: formCourt.trim(),
        bench_name: formBench.trim() || null,
        courtroom_number: formRoom.trim() || null,
        meeting_url: formUrl.trim(),
        meeting_id: formMeetingId.trim() || null,
        source_url: formSourceUrl.trim() || null,
        is_portal_only: formPortalOnly,
        verified: formVerified,
      }),
    onSuccess: async () => {
      setEditOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["vc-link-resolve"] });
      toast.success("Courtroom VC link saved (previous version archived).");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save courtroom VC link."));
    },
  });

  if (hearingMode === "physical") return null;

  const resolved = resolveQuery.data;
  const fallbackHref = externalHref(safeExternalHttpsUrl(hearingMeetingUrl));
  const resolvedHref = externalHref(safeExternalHttpsUrl(resolved?.meeting_url)) ?? fallbackHref;
  const sourceHref = externalHref(safeExternalHttpsUrl(resolved?.source_url));

  if (!resolvedHref && !resolved && !canEdit) return null;

  return (
    <div className="mt-2 space-y-1" data-testid={`hearing-vc-section-${hearingId}`}>
      <div className="flex flex-wrap items-center gap-2">
        {resolvedHref ? (
          <a
            href={resolvedHref}
            target="_blank"
            rel="noopener noreferrer"
            data-testid={`hearing-vc-link-${hearingId}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-brand-200)] bg-[var(--color-brand-50)] px-2.5 py-1 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-brand-100)]"
          >
            <Video className="h-3.5 w-3.5" aria-hidden />
            {resolved?.action_label ?? "Join virtual hearing"}
            <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        ) : (
          <span className="text-xs text-[var(--color-mute)]">
            VC link not available from source
          </span>
        )}

        {resolved?.platform_name && resolved.platform_name !== "Not published" ? (
          <Badge tone="neutral" data-testid={`hearing-vc-platform-${hearingId}`}>
            {resolved.platform_name}
          </Badge>
        ) : null}

        {resolved?.meeting_id ? (
          <span className="font-mono text-[11px] text-[var(--color-ink-2)]">
            Meeting ID: {resolved.meeting_id}
          </span>
        ) : null}

        {sourceHref ? (
          <a
            href={sourceHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--color-mute)] hover:text-[var(--color-brand-700)] hover:underline"
            data-testid={`hearing-vc-source-${hearingId}`}
          >
            Source: {resolved?.source_name ?? "Official court notice"}
            <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        ) : null}

        {resolved?.source_published_on ? (
          <span className="text-[11px] text-[var(--color-mute)]">
            Published {formatLegalDate(resolved.source_published_on)}
          </span>
        ) : null}

        {canEdit ? (
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--color-brand-700)] hover:underline"
            onClick={() => {
              setFormCourt(courtName ?? "");
              setFormBench(benchName ?? "");
              setFormRoom(courtroomNumber ?? "");
              setFormUrl(resolved?.meeting_url ?? hearingMeetingUrl ?? "");
              setFormMeetingId(resolved?.meeting_id ?? "");
              setFormSourceUrl(resolved?.source_url ?? "");
              setFormPortalOnly(Boolean(resolved?.is_portal_only));
              setEditOpen(true);
            }}
            data-testid={`hearing-vc-configure-${hearingId}`}
          >
            <Pencil className="h-3 w-3" aria-hidden /> Manage VC link
          </button>
        ) : null}
      </div>

      {resolved?.needs_verification_warning && resolved.warning_message ? (
        <p
          className="inline-flex items-center gap-1.5 rounded bg-[var(--color-warn-bg)] px-2 py-0.5 text-[11px] text-[var(--color-ink)]"
          data-testid={`hearing-vc-warning-${hearingId}`}
        >
          <AlertTriangle className="h-3 w-3 shrink-0 text-[var(--color-warning-600)]" aria-hidden />
          <span>{resolved.warning_message}</span>
        </p>
      ) : null}

      {editOpen ? (
        <Dialog open onOpenChange={setEditOpen}>
          <DialogContent className="max-w-md" data-testid="courtroom-vc-config-dialog">
            <DialogHeader>
              <DialogTitle>Configure courtroom VC link</DialogTitle>
              <DialogDescription>
                Save or update the virtual hearing link for this court, bench, and courtroom.
                Previous versions are preserved automatically.
              </DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!formCourt.trim() || !formUrl.trim().startsWith("https://")) {
                  toast.error("Court name and a valid https:// meeting URL are required.");
                  return;
                }
                saveMutation.mutate();
              }}
            >
              <div>
                <Label htmlFor="vc-cfg-court">Court name</Label>
                <Input
                  id="vc-cfg-court"
                  value={formCourt}
                  onChange={(e) => setFormCourt(e.target.value)}
                  required
                  data-testid="vc-cfg-court"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="vc-cfg-bench">Bench / seat</Label>
                  <Input
                    id="vc-cfg-bench"
                    value={formBench}
                    onChange={(e) => setFormBench(e.target.value)}
                    placeholder="Principal Seat"
                    data-testid="vc-cfg-bench"
                  />
                </div>
                <div>
                  <Label htmlFor="vc-cfg-room">Courtroom no.</Label>
                  <Input
                    id="vc-cfg-room"
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="Court 05"
                    data-testid="vc-cfg-room"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="vc-cfg-url">HTTPS meeting or VC portal URL</Label>
                <Input
                  id="vc-cfg-url"
                  type="url"
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://delhihighcourt.webex.com/meet/court05"
                  required
                  data-testid="vc-cfg-url"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="vc-cfg-meeting-id">Meeting ID (optional)</Label>
                  <Input
                    id="vc-cfg-meeting-id"
                    value={formMeetingId}
                    onChange={(e) => setFormMeetingId(e.target.value)}
                    placeholder="2511 456 7890"
                  />
                </div>
                <div>
                  <Label htmlFor="vc-cfg-source">Official source URL</Label>
                  <Input
                    id="vc-cfg-source"
                    type="url"
                    value={formSourceUrl}
                    onChange={(e) => setFormSourceUrl(e.target.value)}
                    placeholder="https://delhihighcourt.nic.in/..."
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-[var(--color-ink-2)]">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={formPortalOnly}
                    onChange={(e) => setFormPortalOnly(e.target.checked)}
                  />
                  Court portal (requires court login/admission)
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={formVerified}
                    onChange={(e) => setFormVerified(e.target.checked)}
                  />
                  Verified against official notice
                </label>
              </div>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setEditOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saveMutation.isPending} data-testid="vc-cfg-save">
                  {saveMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : null}
                  Save courtroom VC link
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
