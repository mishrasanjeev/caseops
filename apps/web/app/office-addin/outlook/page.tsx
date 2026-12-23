"use client";

import {
  CalendarClock,
  Download,
  ExternalLink,
  FileWarning,
  FolderCheck,
  MailCheck,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import { listMatters } from "@/lib/api/endpoints";
import type { Matter } from "@/lib/api/schemas";
import {
  type OutlookFileEmailResponse,
  fetchOfficeAddinManifestXml,
  fileOutlookEmailToMatter,
} from "@/lib/api/workflows-office-dms";
import { formatLegalDate } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { saveBlob } from "@/lib/download";

interface OfficeAsyncResult {
  status?: string;
  value?: string;
}

interface OfficeOutlookWindow {
  Office?: {
    CoercionType?: { Text?: string };
    context?: {
      mailbox?: {
        item?: {
          subject?: string;
          from?: { emailAddress?: string; displayName?: string };
          attachments?: Array<{ name?: string }>;
          body?: {
            getAsync?: (
              coercionType: string,
              callback: (result: OfficeAsyncResult) => void,
            ) => void;
          };
        };
      };
    };
  };
}

export default function CaseOpsOutlookTaskpanePage() {
  const [outlookDetected, setOutlookDetected] = useState<boolean>(false);
  const [matterId, setMatterId] = useState<string>("mat-comm-2026-01");
  const [matterSearch, setMatterSearch] = useState<string>("");
  const [availableMatters, setAvailableMatters] = useState<Matter[]>([]);
  const [authRequired, setAuthRequired] = useState<boolean>(false);

  const [subject, setSubject] = useState<string>(
    "Urgent Cause List Notice — Commercial Appeal Listed for Hearing on 22-12-2026",
  );
  const [sender, setSender] = useState<string>("");
  const [attachmentsCsv, setAttachmentsCsv] = useState<string>(
    "CauseList_Order_22_12_2026.pdf, Annexures_Bundle.zip",
  );
  const [bodyText, setBodyText] = useState<string>(
    "Take notice that the matter is listed for hearing before Bench IV on 22-12-2026.\nStatutory counter-affidavit reply due deadline is 29-12-2026.\nPlease prepare convenience compilation and file vakalatnama.",
  );

  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filedResult, setFiledResult] =
    useState<OutlookFileEmailResponse | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as OfficeOutlookWindow;
    const item = win.Office?.context?.mailbox?.item;
    if (item) {
      setOutlookDetected(true);
      setSubject(item.subject ?? "");
      setSender(item.from?.emailAddress ?? "");
      setAttachmentsCsv(
        item.attachments && item.attachments.length > 0
          ? item.attachments.map((a) => a.name ?? "attachment.bin").join(", ")
          : "",
      );
      if (typeof item.body?.getAsync === "function") {
        setBodyText("");
        const coercion = win.Office?.CoercionType?.Text ?? "text";
        item.body.getAsync(coercion, (res) => {
          if (
            res?.status === "succeeded" ||
            res?.status === "Succeeded" ||
            typeof res?.value === "string"
          ) {
            setBodyText(res.value ?? "");
          }
        });
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const handle = window.setTimeout(async () => {
      try {
        const page = await listMatters({
          q: matterSearch.trim() || undefined,
          limit: 25,
        });
        if (cancelled) return;
        setAvailableMatters(page.matters);
        setAuthRequired(false);
        if (page.matters.length > 0) {
          setMatterId((prev) =>
            prev === "mat-comm-2026-01" ? page.matters[0].id : prev,
          );
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/401|unauthori|sign in/i.test(msg)) {
          setAuthRequired(true);
        }
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [matterSearch]);

  async function handleDownloadManifest() {
    setErrorMsg(null);
    try {
      const origin =
        typeof window !== "undefined"
          ? window.location.origin
          : "https://caseops.ai";
      const xml = await fetchOfficeAddinManifestXml(origin);
      saveBlob(
        new Blob([xml], { type: "application/xml" }),
        "caseops-office-addin-manifest.xml",
      );
      setStatusMsg("Downloaded unified Word & Outlook manifest.xml");
    } catch (err) {
      setErrorMsg(apiErrorMessage(err, "Could not download manifest.xml."));
    }
  }

  async function handleFileToMatter() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const attachmentNames = attachmentsCsv
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const res = await fileOutlookEmailToMatter({
        matter_id: matterId.trim(),
        subject: subject.trim(),
        sender: sender.trim(),
        body_text: bodyText,
        attachment_names: attachmentNames,
      });
      setFiledResult(res);
      setStatusMsg(
        `Filed email to Matter ${res.matter_id} on ${res.filed_at_dmy} (${res.extracted_deadlines.length} date(s) extracted).`,
      );
    } catch (err) {
      setErrorMsg(
        apiErrorMessage(
          err,
          "Could not file email to Matter (verify Matter selection and permissions).",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-3 bg-[var(--color-bg)] p-3 text-[var(--color-ink)]">
      <header className="space-y-2 rounded-lg border border-[var(--color-line)] bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[var(--color-ink)]">
            CaseOps for Microsoft Outlook
          </span>
          <Badge tone={outlookDetected ? "success" : "brand"}>
            {outlookDetected ? "Mailbox live" : "Taskpane preview"}
          </Badge>
        </div>
        <p className="text-xs text-[var(--color-mute)]">
          File email to a Matter, extract hearing &amp; statutory dates, and
          screen attachment formats.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleDownloadManifest}
            data-testid="download-outlook-manifest"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            manifest.xml
          </Button>
          {authRequired ? (
            <Link
              href="/sign-in"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] underline"
            >
              Sign in to CaseOps
              <ExternalLink className="h-3 w-3" aria-hidden />
            </Link>
          ) : null}
        </div>
      </header>

      {statusMsg && (
        <div
          role="status"
          className="rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-3 py-2 text-xs text-[var(--color-success-700)]"
        >
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-md border border-[var(--color-danger-200)] bg-[var(--color-danger-50)] px-3 py-2 text-xs text-[var(--color-danger-700)]"
        >
          {errorMsg}
        </div>
      )}

      <Card boxed>
        <CardHeader>
          <CardTitle as="h2" className="text-sm">
            Target Matter &amp; active email
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {availableMatters.length > 0 ? (
            <div className="space-y-1.5">
              <Label htmlFor="outlook-matter-search">Search Matters</Label>
              <Input
                id="outlook-matter-search"
                placeholder="Search by code, title, or client..."
                value={matterSearch}
                onChange={(e) => setMatterSearch(e.target.value)}
              />
              <Label htmlFor="outlook-matter-select">Target Matter</Label>
              <select
                id="outlook-matter-select"
                data-testid="outlook-matter-select"
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
              >
                {availableMatters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {[m.matter_code, m.title, m.client_name]
                      .filter(Boolean)
                      .join(" · ")}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <Label htmlFor="outlook-matter-id">Target Matter</Label>
              <Input
                id="outlook-matter-id"
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                placeholder="Select or enter Matter reference"
              />
            </div>
          )}

          <div>
            <Label htmlFor="outlook-sender">Sender address</Label>
            <Input
              id="outlook-sender"
              value={sender}
              placeholder="e.g. counsel@firm.in"
              onChange={(e) => setSender(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="outlook-subject">Email subject</Label>
            <Input
              id="outlook-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="outlook-attachments">
              Attachments (comma-separated)
            </Label>
            <Input
              id="outlook-attachments"
              value={attachmentsCsv}
              onChange={(e) => setAttachmentsCsv(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="outlook-body">Email body</Label>
            <textarea
              id="outlook-body"
              rows={4}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="mt-1 w-full rounded-md border border-[var(--color-line)] bg-white p-2.5 text-xs text-[var(--color-ink)]"
            />
          </div>

          <Button
            type="button"
            className="w-full"
            disabled={busy || !matterId.trim() || !subject.trim()}
            onClick={handleFileToMatter}
            data-testid="outlook-file-email-btn"
          >
            <MailCheck className="h-4 w-4" aria-hidden />
            File email to Matter &amp; extract dates
          </Button>
        </CardContent>
      </Card>

      {filedResult && (
        <div className="space-y-3" data-testid="outlook-filed-result">
          <Card boxed>
            <CardHeader>
              <CardTitle as="h3" className="flex items-center gap-1.5 text-sm">
                <CalendarClock className="h-4 w-4" aria-hidden />
                Extracted hearing &amp; limitation dates
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {filedResult.extracted_deadlines.map((dl, idx) => (
                <div
                  key={`${dl.kind}-${idx}`}
                  className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--color-ink)]">
                      {dl.title}
                    </span>
                    <Badge tone={dl.priority === "high" ? "warning" : "brand"}>
                      {dl.display_date_dmy ?? formatLegalDate(dl.date_iso)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[var(--color-mute)]">
                    {dl.source_excerpt}
                  </p>
                </div>
              ))}

              <div className="pt-2">
                <p className="text-xs font-semibold text-[var(--color-ink-2)]">
                  Extracted counsel action items
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[var(--color-ink-2)]">
                  {filedResult.action_items.map((act, idx) => (
                    <li key={idx}>{act}</li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>

          <Card boxed>
            <CardHeader>
              <CardTitle as="h3" className="flex items-center gap-1.5 text-sm">
                <FileWarning className="h-4 w-4" aria-hidden />
                Filing ledger &amp; attachment screening
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="rounded border border-[var(--color-success-300)] bg-[var(--color-success-50)] p-2 text-[var(--color-success-700)]">
                <p className="flex items-center gap-1 font-semibold">
                  <FolderCheck className="h-3.5 w-3.5" aria-hidden />
                  Logged communication: {filedResult.communication_id}
                </p>
                <p>Matter note: {filedResult.matter_note_id}</p>
              </div>
              {filedResult.attachment_summaries.map((att, idx) => (
                <div
                  key={`${att.filename}-${idx}`}
                  className="rounded border border-[var(--color-line)] bg-white p-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--color-ink)]">
                      {att.filename}
                    </span>
                    <Badge
                      tone={
                        att.risk_flag === "clean_legal_format"
                          ? "success"
                          : "warning"
                      }
                    >
                      {enumLabel(att.risk_flag)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[var(--color-mute)]">{att.note}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
