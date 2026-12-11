"use client";

import { Eye, Loader2, Paperclip, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { apiErrorMessage } from "@/lib/api/config";
import {
  previewMatterEmail,
  type MatterEmailMessage,
  type MatterEmailPreview,
} from "@/lib/api/communications-email";
import {
  uploadComposeEmailAttachment,
  type ComposeEmailMatterAttachment,
} from "@/lib/api/communications-ext";
import type { EmailTemplateRecord } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { emailError, meaningfulTextError } from "@/lib/field-validation";
import { getStoredContext } from "@/lib/session";

export type EmailSubmission = MatterEmailMessage & {
  preview_token: string;
  attachment_ids?: string[];
};

type StagedEmailAttachment = {
  attachment_id: string;
  filename: string;
  size_bytes: number | null;
  source: "uploaded" | "matter";
};

const MAX_ATTACHMENTS = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".doc", ".png", ".jpg", ".jpeg", ".txt"]);
const ATTACH_ACCEPT = ".pdf,.docx,.doc,.png,.jpg,.jpeg,.txt";

const known = new Set([
  "client_name", "hearing_date", "matter_title", "matter_code",
  "case_number", "court_name", "advocate_name",
]);
const field = "min-w-0 w-full rounded-md border border-[var(--color-line)] px-3 py-2 text-sm";

function formatAttachmentBytes(value: number | null): string {
  if (value === null || value < 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function validateComposeFile(file: File): string | null {
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return `${ext || "This file"} is not supported. Attach PDF, DOCX, DOC, PNG, JPG, or TXT files.`;
  }
  if (file.size <= 0) {
    return "Attached file cannot be empty.";
  }
  if (file.size > MAX_FILE_BYTES) {
    return "Attachments must be 20 MB or smaller.";
  }
  return null;
}

function templatePreferenceKey(): string | null {
  try {
    const context = getStoredContext();
    return context ? `caseops.email-template.${context.company.id}.${context.membership.id}` : null;
  } catch {
    return null;
  }
}

function storedTemplatePreference(key: string | null): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function ComposeEmailForm({
  matterId,
  templates,
  matterAttachments = [],
  loading,
  templateError,
  submitting,
  onSubmit,
}: {
  matterId: string;
  templates: EmailTemplateRecord[];
  matterAttachments?: ComposeEmailMatterAttachment[];
  loading: boolean;
  templateError: string | null;
  submitting: boolean;
  onSubmit: (input: EmailSubmission) => void;
}) {
  const canManage = useCapability("email_templates:manage");
  const [preferenceKey] = useState(templatePreferenceKey);
  const [preferredId, setPreferredId] = useState(() => storedTemplatePreference(preferenceKey));
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ templateId: string; subject: string; body: string } | null>(null);
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [recipient, setRecipient] = useState("");
  const [name, setName] = useState("");
  const [stagedAttachments, setStagedAttachments] = useState<StagedEmailAttachment[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [selectedMatterDocId, setSelectedMatterDocId] = useState("");
  const [touched, setTouched] = useState<{
    recipient: boolean;
    name: boolean;
    subject: boolean;
    body: boolean;
  }>({ recipient: false, name: false, subject: false, body: false });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const revision = useRef(0);
  const [preview, setPreview] = useState<{ key: string; revision: number; data: MatterEmailPreview } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preferred = loading || templateError ? undefined : templates.find(
    (template) => template.id === preferredId && template.is_active,
  );
  const { templateId, subject, body } = draft ?? {
    templateId: preferred?.id ?? "",
    subject: preferred?.subject_template ?? "",
    body: preferred?.body_template ?? "",
  };
  const attachmentIds = stagedAttachments.map((item) => item.attachment_id);
  const message: MatterEmailMessage & { attachment_ids?: string[] } = {
    template_id: templateId || null,
    subject,
    body,
    variables,
    recipient_email: recipient.trim(),
    recipient_name: name.trim() || null,
    ...(attachmentIds.length > 0 ? { attachment_ids: attachmentIds } : {}),
  };
  const key = JSON.stringify({ matterId, ...message });
  const current = preview?.key === key && preview.revision === revision.current ? preview.data : null;
  const selected = templates.find((t) => t.id === templateId);
  const declared = new Set(selected?.variables.map((v) => v.name) ?? []);
  const tokenPattern = /(?<!\{)\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}(?!\})/g;
  const text = `${subject}\n${body}`;
  const tokens = [...new Set(Array.from(text.matchAll(tokenPattern), (m) => m[1]))];
  const invalidTokens = tokens.filter((v) => !known.has(v) && !declared.has(v));
  if (/\{\{|\}\}|\{\[|\]\}|\[[A-Za-z_][A-Za-z0-9_]* not set\]/.test(text.replace(tokenPattern, ""))) {
    invalidTokens.push("Malformed or nested placeholder");
  }
  const customVariables = tokens.filter((v) => !known.has(v) && declared.has(v)).slice(0, 40);

  const recipientEmailErr = emailError(recipient, "Recipient email", true);
  const recipientNameErr = meaningfulTextError(name, "Recipient name", {
    required: false,
    minLength: 2,
    maxLength: 255,
  });
  const subjectErr = meaningfulTextError(subject, "Subject", {
    required: true,
    minLength: 2,
    maxLength: 400,
  });
  const bodyErr = meaningfulTextError(body, "Message", {
    required: true,
    minLength: 2,
    maxLength: 20000,
  });

  const shownRecipientEmailErr =
    (touched.recipient || recipient.trim().length > 0) ? recipientEmailErr : null;
  const shownRecipientNameErr =
    (touched.name || name.trim().length > 0) ? recipientNameErr : null;
  const shownSubjectErr =
    (touched.subject || subject.trim().length > 0) ? subjectErr : null;
  const shownBodyErr =
    (touched.body || body.trim().length > 0) ? bodyErr : null;

  const validMessage =
    !recipientEmailErr &&
    !recipientNameErr &&
    !subjectErr &&
    !bodyErr &&
    !invalidTokens.length;
  const ready = !!current?.preview_token && !!current.preview_expires_at
    && Date.parse(current.preview_expires_at) > Date.now()
    && !current.missing_variables.length && !current.invalid_placeholders.length && !invalidTokens.length
    && validMessage && !uploadingAttachment;

  function invalidatePreview() {
    revision.current += 1;
    setPreview(null);
    setError(null);
  }

  function savePreferredTemplate(id: string | null) {
    setPreferenceError(null);
    if (!preferenceKey || preferenceKey !== templatePreferenceKey()) return;
    try {
      if (id) window.localStorage.setItem(preferenceKey, id);
      else window.localStorage.removeItem(preferenceKey);
      // Changing a preference applies next time, without changing this draft.
      setDraft({ templateId, subject, body });
      setPreferredId(id);
    } catch {
      setPreferenceError("This browser could not save your template preference.");
    }
  }

  function unstageAttachment(attachmentId: string) {
    invalidatePreview();
    setAttachmentError(null);
    setStagedAttachments((items) =>
      items.filter((item) => item.attachment_id !== attachmentId),
    );
  }

  function stageMatterAttachment(docId: string) {
    setAttachmentError(null);
    if (!docId) return;
    if (stagedAttachments.some((item) => item.attachment_id === docId)) {
      setSelectedMatterDocId("");
      return;
    }
    if (stagedAttachments.length >= MAX_ATTACHMENTS) {
      setAttachmentError(`You can attach at most ${MAX_ATTACHMENTS} files per email.`);
      return;
    }
    const found = matterAttachments.find((doc) => doc.id === docId);
    if (!found) return;
    invalidatePreview();
    setStagedAttachments((items) => [
      ...items,
      {
        attachment_id: found.id,
        filename: found.filename,
        size_bytes: found.size_bytes,
        source: "matter",
      },
    ]);
    setSelectedMatterDocId("");
  }

  async function handleAttachFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAttachmentError(null);
    if (stagedAttachments.length >= MAX_ATTACHMENTS) {
      setAttachmentError(`You can attach at most ${MAX_ATTACHMENTS} files per email.`);
      return;
    }
    const fileValidationErr = validateComposeFile(file);
    if (fileValidationErr) {
      setAttachmentError(fileValidationErr);
      return;
    }
    setUploadingAttachment(true);
    try {
      const uploaded = await uploadComposeEmailAttachment({ matterId, file });
      invalidatePreview();
      setStagedAttachments((items) => [
        ...items.filter((item) => item.attachment_id !== uploaded.attachment_id),
        {
          attachment_id: uploaded.attachment_id,
          filename: uploaded.filename,
          size_bytes: uploaded.size_bytes,
          source: "uploaded",
        },
      ]);
    } catch (err) {
      setAttachmentError(apiErrorMessage(err, "Could not attach file. Try again."));
    } finally {
      setUploadingAttachment(false);
    }
  }

  useEffect(() => {
    invalidatePreview();
    setStagedAttachments([]);
    setAttachmentError(null);
    return () => { revision.current += 1; };
  }, [matterId]);
  useEffect(() => {
    if (!preview?.data.preview_token || !preview.data.preview_expires_at) return;
    const timer = setTimeout(() => {
      if (revision.current === preview.revision) {
        invalidatePreview();
        setError("Email preview expired. Preview the message and recipient again.");
      }
    }, Math.max(0, Date.parse(preview.data.preview_expires_at) - Date.now()));
    return () => clearTimeout(timer);
  }, [preview]);

  async function showPreview() {
    setTouched({ recipient: true, name: true, subject: true, body: true });
    if (!validMessage || previewing || uploadingAttachment) return;
    setDraft({ templateId, subject, body });
    setPreview(null);
    setError(null);
    setPreviewing(true);
    const requestedRevision = revision.current;
    try {
      const data = await previewMatterEmail(matterId, message);
      if (revision.current === requestedRevision) {
        setPreview({ key, revision: requestedRevision, data });
      }
    } catch (err) {
      if (revision.current === requestedRevision) {
        setError(apiErrorMessage(err, "Could not preview email. Try again."));
      }
    } finally {
      setPreviewing(false);
    }
  }

  const availableMatterDocs = matterAttachments.filter(
    (doc) => !stagedAttachments.some((staged) => staged.attachment_id === doc.id),
  );

  return <section className="min-w-0 border-y border-[var(--color-line)] py-4" aria-label="Compose email">
    <h2 className="mb-3 text-base font-semibold">Compose &amp; send</h2>
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched({ recipient: true, name: true, subject: true, body: true });
        if (ready && preview?.revision === revision.current
          && Date.parse(current!.preview_expires_at!) > Date.now()
          && !submitting && !previewing && !uploadingAttachment && recipient.trim()) {
          onSubmit({ ...message, preview_token: current!.preview_token! });
        }
      }}
    >
      <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-3">
        {loading ? <p role="status">Loading templates...</p> : null}
        {templateError ? <p role="alert" className="text-sm">{templateError}</p> : null}
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium">Template
            <select className={field} value={templateId} data-testid="comm-send-template" onChange={(e) => {
              const t = templates.find((item) => item.id === e.target.value);
              invalidatePreview();
              setDraft({ templateId: t?.id ?? "", subject: t?.subject_template ?? "", body: t?.body_template ?? "" });
              setVariables({});
            }}>
              <option value="">Manual message</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {canManage ? <a className="shrink-0 py-2 text-sm underline" href="/app/admin/email-templates">Manage templates</a> : null}
        </div>
        {preferenceKey && !loading && !templateError ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {selected?.is_active && selected.id !== preferredId ? (
              <Button type="button" variant="outline" onClick={() => savePreferredTemplate(selected.id)}>
                Use as default on this browser
              </Button>
            ) : null}
            {preferredId ? (
              <Button type="button" variant="outline" onClick={() => savePreferredTemplate(null)}>
                Clear browser default
              </Button>
            ) : null}
            {preferred ? <span className="min-w-0 break-words text-xs">Browser default: {preferred.name}</span> : null}
            {preferenceError ? <p role="alert" className="text-sm">{preferenceError}</p> : null}
          </div>
        ) : null}
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">Recipient email
              <input
                className={field}
                type="email"
                required
                value={recipient}
                aria-invalid={shownRecipientEmailErr ? true : undefined}
                onBlur={() => setTouched((prev) => ({ ...prev, recipient: true }))}
                onChange={(e) => { invalidatePreview(); setRecipient(e.target.value); }}
                data-testid="comm-send-recipient-email"
              />
            </label>
            {shownRecipientEmailErr ? (
              <p role="alert" data-testid="comm-send-recipient-email-error" className="text-xs text-[var(--color-danger-text)]">
                {shownRecipientEmailErr}
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">Recipient name (optional)
              <input
                className={field}
                maxLength={255}
                value={name}
                aria-invalid={shownRecipientNameErr ? true : undefined}
                onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
                onChange={(e) => { invalidatePreview(); setName(e.target.value); }}
                data-testid="comm-send-recipient-name"
              />
            </label>
            {shownRecipientNameErr ? (
              <p role="alert" data-testid="comm-send-recipient-name-error" className="text-xs text-[var(--color-danger-text)]">
                {shownRecipientNameErr}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">Subject
            <input
              className={field}
              required
              maxLength={400}
              value={subject}
              aria-invalid={shownSubjectErr ? true : undefined}
              onBlur={() => setTouched((prev) => ({ ...prev, subject: true }))}
              onChange={(e) => { invalidatePreview(); setDraft({ templateId, subject: e.target.value, body }); }}
              data-testid="comm-send-subject"
            />
          </label>
          {shownSubjectErr ? (
            <p role="alert" data-testid="comm-send-subject-error" className="text-xs text-[var(--color-danger-text)]">
              {shownSubjectErr}
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">Message
            <textarea
              className={field}
              rows={7}
              required
              maxLength={20000}
              value={body}
              aria-invalid={shownBodyErr ? true : undefined}
              onBlur={() => setTouched((prev) => ({ ...prev, body: true }))}
              onChange={(e) => { invalidatePreview(); setDraft({ templateId, subject, body: e.target.value }); }}
              data-testid="comm-send-body"
            />
          </label>
          {shownBodyErr ? (
            <p role="alert" data-testid="comm-send-body-error" className="text-xs text-[var(--color-danger-text)]">
              {shownBodyErr}
            </p>
          ) : null}
        </div>
        {customVariables.map((v) => <label key={v} className="flex min-w-0 flex-col gap-1 text-xs font-medium">{selected?.variables.find((item) => item.name === v)?.label || v}
          <input className={field} maxLength={2000} value={variables[v] ?? ""} onChange={(e) => { invalidatePreview(); setVariables((old) => ({ ...old, [v]: e.target.value })); }} data-testid={`comm-send-var-${v}`} />
        </label>)}

        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3" data-testid="comm-send-attachments">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--color-ink)]">
              Attachments ({stagedAttachments.length}/{MAX_ATTACHMENTS})
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                accept={ATTACH_ACCEPT}
                onChange={handleAttachFileChange}
                data-testid="comm-send-file-input"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploadingAttachment || stagedAttachments.length >= MAX_ATTACHMENTS}
                onClick={() => fileInputRef.current?.click()}
                data-testid="comm-send-attach-file"
              >
                {uploadingAttachment ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Paperclip className="h-3.5 w-3.5" aria-hidden />
                )}
                {uploadingAttachment ? "Uploading…" : "Attach file"}
              </Button>
              {availableMatterDocs.length > 0 ? (
                <select
                  aria-label="Attach matter document"
                  className="h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                  value={selectedMatterDocId}
                  onChange={(e) => stageMatterAttachment(e.target.value)}
                  data-testid="comm-send-attach-matter-doc"
                >
                  <option value="">Attach from matter documents…</option>
                  {availableMatterDocs.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.filename}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </div>
          {attachmentError ? (
            <p role="alert" data-testid="comm-send-attachment-error" className="text-xs text-[var(--color-danger-text)]">
              {attachmentError}
            </p>
          ) : null}
          {stagedAttachments.length > 0 ? (
            <ul className="flex flex-col gap-1.5" data-testid="comm-send-attachment-list">
              {stagedAttachments.map((att) => (
                <li
                  key={att.attachment_id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs"
                  data-testid={`comm-send-attachment-${att.attachment_id}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--color-mute)]" aria-hidden />
                    <span className="truncate font-medium text-[var(--color-ink)]">
                      {att.filename}
                    </span>
                    {att.size_bytes !== null ? (
                      <span className="shrink-0 text-[var(--color-mute)]">
                        ({formatAttachmentBytes(att.size_bytes)})
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => unstageAttachment(att.attachment_id)}
                    aria-label={`Detach ${att.filename}`}
                    data-testid={`comm-send-detach-${att.attachment_id}`}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                    Detach
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--color-mute)]">
              Optional. Attach PDF, DOCX, PNG, JPG, or TXT files (up to 20 MB total). Changing attachments requires a new preview.
            </p>
          )}
        </div>

        {invalidTokens.length ? <p role="alert" className="break-words text-sm">
          Unsupported placeholders: {invalidTokens.join(", ")}. Replace them with message text or a supported template placeholder.
        </p> : null}
        {error ? <p role="alert" className="text-sm">{error}</p> : null}
        {current ? <div className="min-w-0 space-y-2 border-t border-[var(--color-line)] pt-3" data-testid="comm-send-preview-result">
          <h3 className="text-sm font-semibold">Preview</h3>
          {current.missing_variables.length || current.invalid_placeholders.length ? <p role="alert" className="break-words text-sm">
            Not ready to send. Missing values or unsupported placeholders: {[...current.missing_variables, ...current.invalid_placeholders].join(", ")}.
            {" "}Update the matter or replace these placeholders in the message, then preview again.
          </p> : null}
          <p className="break-words text-sm font-semibold">{current.subject}</p>
          <p className="whitespace-pre-wrap break-words text-sm">{current.body}</p>
          {stagedAttachments.length > 0 ? (
            <div className="pt-1 text-xs text-[var(--color-mute)]" data-testid="comm-send-preview-attachments">
              Attached files ({stagedAttachments.length}):{" "}
              {stagedAttachments.map((att) => att.filename).join(", ")}
            </div>
          ) : null}
        </div> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={!validMessage || previewing || uploadingAttachment} onClick={showPreview} data-testid="comm-send-preview">
            {previewing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />} Preview
          </Button>
          <Button type="submit" disabled={!ready || previewing || submitting || uploadingAttachment || !recipient.trim()} data-testid="comm-send-submit">
            <Send className="h-4 w-4" aria-hidden />{submitting ? "Sending..." : "Send"}
          </Button>
        </div>
      </fieldset>
    </form>
  </section>;
}
