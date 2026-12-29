"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Eye, Loader2, Mail, Paperclip, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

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
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  getNoticeEmailRecipients,
  previewNoticeEmail,
  sendNoticeEmail,
  type NoticeEmailPreviewResponse,
  type NoticeEmailRecipientOption,
  type NoticeEmailSendResponse,
} from "@/lib/api/notices";

export type SendNoticeEmailTarget = {
  id: string;
  subject: string;
  matterId?: string | null;
  hasFile?: boolean;
  filename?: string | null;
};

function formatAttachmentSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SendNoticeEmailDialog({
  target,
  onOpenChange,
  onSent,
}: {
  target: SendNoticeEmailTarget | null;
  onOpenChange: (open: boolean) => void;
  onSent?: (result: NoticeEmailSendResponse) => Promise<void> | void;
}) {
  const open = target !== null;
  const [recipientEmail, setRecipientEmail] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedMatterId, setSelectedMatterId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [includeAttachment, setIncludeAttachment] = useState(true);
  const [preview, setPreview] = useState<NoticeEmailPreviewResponse | null>(null);
  const [sentResult, setSentResult] = useState<NoticeEmailSendResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const recipientsQuery = useQuery({
    queryKey: ["notices", target?.id, "email-recipients"],
    queryFn: () => getNoticeEmailRecipients(target!.id),
    enabled: Boolean(target?.id),
    retry: false,
  });

  const hydratedTargetRef = useRef<string | null>(null);

  useEffect(() => {
    hydratedTargetRef.current = null;
    if (!target) {
      setRecipientEmail("");
      setRecipientName("");
      setSelectedClientId(null);
      setSelectedMatterId(null);
      setSubject("");
      setBody("");
      setIncludeAttachment(true);
      setPreview(null);
      setSentResult(null);
      setFormError(null);
      return;
    }
    setSelectedMatterId(target.matterId ?? null);
    setIncludeAttachment(Boolean(target.hasFile ?? true));
    setPreview(null);
    setSentResult(null);
    setFormError(null);
  }, [target]);

  useEffect(() => {
    const data = recipientsQuery.data;
    if (!data || !target) return;
    if (hydratedTargetRef.current === target.id) return;
    hydratedTargetRef.current = target.id;
    setSubject((current) => (current.trim() ? current : data.default_subject));
    setBody((current) => (current.trim() ? current : data.default_body));
    setIncludeAttachment(data.has_file);
    if (data.recipients[0]) {
      const first = data.recipients[0];
      setRecipientEmail((current) => (current.trim() ? current : first.email));
      setRecipientName((current) => (current.trim() ? current : first.name ?? ""));
      setSelectedClientId((current) => current ?? first.client_id ?? null);
      setSelectedMatterId((current) => current ?? first.matter_id ?? null);
    }
  }, [recipientsQuery.data, target]);

  const invalidatePreview = () => {
    setPreview(null);
    setFormError(null);
  };

  const applySuggestedRecipient = (option: NoticeEmailRecipientOption) => {
    setRecipientEmail(option.email);
    setRecipientName(option.name ?? "");
    setSelectedClientId(option.client_id ?? null);
    setSelectedMatterId(option.matter_id ?? target?.matterId ?? null);
    invalidatePreview();
  };

  const previewMutation = useMutation({
    mutationFn: () =>
      previewNoticeEmail(target!.id, {
        recipient_email: recipientEmail.trim(),
        recipient_name: recipientName.trim() || null,
        subject: subject.trim() || null,
        body: body.trim() || null,
        include_attachment: includeAttachment,
        matter_id: selectedMatterId,
        client_id: selectedClientId,
      }),
    onSuccess: (response) => {
      setFormError(null);
      setPreview(response);
      setSubject(response.subject);
      setBody(response.body);
    },
    onError: (err) => {
      setFormError(apiErrorMessage(err, "Could not prepare the email preview."));
    },
  });

  const sendMutation = useMutation({
    mutationFn: () => {
      if (!target || !preview) {
        throw new Error("Preview the email before sending.");
      }
      return sendNoticeEmail(target.id, {
        recipient_email: preview.recipient_email,
        recipient_name: preview.recipient_name,
        subject: preview.subject,
        body: preview.body,
        include_attachment: preview.include_attachment,
        matter_id: preview.matter_id,
        client_id: selectedClientId,
        preview_token: preview.preview_token,
      });
    },
    onSuccess: async (result) => {
      setFormError(null);
      setSentResult(result);
      toast.success(`Notice email sent to ${result.recipient_email}.`);
      await onSent?.(result);
    },
    onError: (err) => {
      setFormError(apiErrorMessage(err, "Could not send the notice email."));
    },
  });

  const hasFile = recipientsQuery.data?.has_file ?? Boolean(target?.hasFile);
  const filename = recipientsQuery.data?.filename ?? target?.filename ?? null;
  const suggestedRecipients = recipientsQuery.data?.recipients ?? [];
  const busy = previewMutation.isPending || sendMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!busy) onOpenChange(nextOpen); }}>
      <DialogContent className="max-w-2xl" data-testid="send-notice-email-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-[var(--color-brand-600)]" aria-hidden />
            Send notice via email
          </DialogTitle>
          <DialogDescription>
            Review the exact recipient, subject, message, and attachment before sending.
            Delivery is logged against the notice and linked matter activity.
          </DialogDescription>
        </DialogHeader>

        {recipientsQuery.isPending ? (
          <div className="flex items-center gap-2 py-6 text-sm text-[var(--color-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading suggested recipients…
          </div>
        ) : sentResult ? (
          <div className="space-y-4 py-2" data-testid="notice-email-sent-confirmation">
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm text-[var(--color-ink)]">
              <div className="flex items-center gap-2 font-semibold text-[var(--color-ink)]">
                <CheckCircle2 className="h-4 w-4 text-[var(--color-success-600)]" aria-hidden />
                Email sent to {sentResult.recipient_email}
              </div>
              <p className="mt-1.5 text-sm text-[var(--color-ink-2)]">{sentResult.detail}</p>
              {sentResult.attachment_filename ? (
                <p className="mt-1 text-xs text-[var(--color-mute)]">
                  Attachment delivered: {sentResult.attachment_filename}
                </p>
              ) : null}
              {sentResult.matter_id ? (
                <div className="mt-3">
                  <Link
                    href={`/app/matters/${encodeURIComponent(sentResult.matter_id)}/communications`}
                    className="text-sm font-medium text-[var(--color-brand-600)] hover:underline"
                    onClick={() => onOpenChange(false)}
                  >
                    View matter communications log
                  </Link>
                </div>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                onClick={() => onOpenChange(false)}
                data-testid="notice-email-done"
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            {recipientsQuery.isError ? (
              <p role="alert" className="text-sm text-[var(--color-danger)]">
                {apiErrorMessage(
                  recipientsQuery.error,
                  "Could not load suggested recipients. You can still enter an email address below.",
                )}
              </p>
            ) : null}

            {suggestedRecipients.length > 0 ? (
              <div className="space-y-1.5" data-testid="notice-email-suggested-recipients">
                <p className="text-xs font-medium text-[var(--color-mute)]">
                  Linked client recipients
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestedRecipients.map((option) => {
                    const selected =
                      recipientEmail.trim().toLowerCase() === option.email.toLowerCase();
                    return (
                      <Button
                        key={`${option.email}-${option.matter_id ?? ""}`}
                        type="button"
                        size="sm"
                        variant={selected ? "selected" : "outline"}
                        onClick={() => applySuggestedRecipient(option)}
                        data-testid={`notice-email-recipient-chip-${option.email}`}
                      >
                        {option.name ? `${option.name} (${option.email})` : option.email}
                      </Button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                No linked client email was found on this notice. Enter the recipient email address below.
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="notice-email-recipient">Recipient email</Label>
                <Input
                  id="notice-email-recipient"
                  type="email"
                  className="mt-1.5"
                  value={recipientEmail}
                  placeholder="client@example.com"
                  onChange={(event) => {
                    setRecipientEmail(event.target.value);
                    setSelectedClientId(null);
                    invalidatePreview();
                  }}
                  disabled={busy}
                  data-testid="notice-email-recipient-input"
                />
              </div>
              <div>
                <Label htmlFor="notice-email-recipient-name">Recipient name (optional)</Label>
                <Input
                  id="notice-email-recipient-name"
                  className="mt-1.5"
                  value={recipientName}
                  placeholder="Client or authorised representative"
                  onChange={(event) => {
                    setRecipientName(event.target.value);
                    invalidatePreview();
                  }}
                  disabled={busy}
                  data-testid="notice-email-recipient-name-input"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="notice-email-subject">Subject</Label>
              <Input
                id="notice-email-subject"
                className="mt-1.5"
                value={subject}
                onChange={(event) => {
                  setSubject(event.target.value);
                  invalidatePreview();
                }}
                disabled={busy}
                data-testid="notice-email-subject-input"
              />
            </div>

            <div>
              <Label htmlFor="notice-email-body">Email message</Label>
              <Textarea
                id="notice-email-body"
                className="mt-1.5 min-h-[140px]"
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                  invalidatePreview();
                }}
                disabled={busy}
                data-testid="notice-email-body-input"
              />
            </div>

            {hasFile ? (
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-[var(--color-ink)]">
                <input
                  type="checkbox"
                  checked={includeAttachment}
                  onChange={(event) => {
                    setIncludeAttachment(event.target.checked);
                    invalidatePreview();
                  }}
                  disabled={busy}
                  data-testid="notice-email-include-attachment"
                />
                <Paperclip className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                <span>Attach notice document{filename ? ` (${filename})` : ""}</span>
              </label>
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                No document is attached to this notice; the email will be sent with the message text only.
              </p>
            )}

            {preview ? (
              <div
                className="space-y-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm"
                data-testid="notice-email-preview-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-ink)]">
                    Reviewed email preview
                  </span>
                  <span className="text-xs text-[var(--color-mute)]">
                    To: {preview.recipient_name ? `${preview.recipient_name} <${preview.recipient_email}>` : preview.recipient_email}
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--color-ink)]">
                  Subject: {preview.subject}
                </p>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] p-3 font-sans text-xs leading-relaxed text-[var(--color-ink-2)]">
                  {preview.body}
                </pre>
                {preview.include_attachment && preview.attachment_filename ? (
                  <p className="text-xs text-[var(--color-mute)]">
                    Attachment: {preview.attachment_filename}
                    {preview.attachment_size_bytes
                      ? ` (${formatAttachmentSize(preview.attachment_size_bytes)})`
                      : ""}
                  </p>
                ) : null}
              </div>
            ) : null}

            {formError ? (
              <p
                role="alert"
                className="text-sm text-[var(--color-danger)]"
                data-testid="notice-email-error"
              >
                {formError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                Cancel
              </Button>
              {!preview ? (
                <Button
                  type="button"
                  onClick={() => previewMutation.mutate()}
                  disabled={busy || !recipientEmail.trim()}
                  data-testid="notice-email-preview-submit"
                >
                  {previewMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Preparing preview…
                    </>
                  ) : (
                    <>
                      <Eye className="h-4 w-4" aria-hidden />
                      Preview email
                    </>
                  )}
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => sendMutation.mutate()}
                  disabled={busy}
                  data-testid="notice-email-confirm-send"
                >
                  {sendMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Sending…
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" aria-hidden />
                      Confirm &amp; send email
                    </>
                  )}
                </Button>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
