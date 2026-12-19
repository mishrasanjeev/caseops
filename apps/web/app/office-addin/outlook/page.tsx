"use client";

import {
  CalendarClock,
  Download,
  FileWarning,
  FolderCheck,
  MailCheck,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type OutlookFileEmailResponse,
  fetchOfficeAddinManifestXml,
  fileOutlookEmailToMatter,
} from "@/lib/api/workflows-office-dms";
import { formatLegalDate } from "@/lib/dates";
import { saveBlob } from "@/lib/download";

interface OfficeOutlookWindow {
  Office?: {
    context?: {
      mailbox?: {
        item?: {
          subject?: string;
          from?: { emailAddress?: string; displayName?: string };
          attachments?: Array<{ name?: string }>;
        };
      };
    };
  };
}

export default function CaseOpsOutlookTaskpanePage() {
  const [outlookDetected, setOutlookDetected] = useState<boolean>(false);
  const [matterId, setMatterId] = useState<string>("mat-comm-2026-01");
  const [subject, setSubject] = useState<string>(
    "Urgent Cause List Notice — Commercial Appeal Listed for Hearing on 22-12-2026",
  );
  const [sender, setSender] = useState<string>("registry.hc@courts.example.in");
  const [attachmentsCsv, setAttachmentsCsv] = useState<string>(
    "CauseList_Order_22_12_2026.pdf, Annexures_Bundle.zip",
  );
  const [bodyText, setBodyText] = useState<string>(
    "Take notice that the matter is listed for hearing before Bench IV on 22-12-2026.\nStatutory counter-affidavit reply due deadline is 29-12-2026.\nPlease prepare convenience compilation and file vakalatnama.",
  );

  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filedResult, setFiledResult] = useState<OutlookFileEmailResponse | null>(
    null,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const item = (window as unknown as OfficeOutlookWindow).Office?.context
      ?.mailbox?.item;
    if (item) {
      setOutlookDetected(true);
      if (item.subject) setSubject(item.subject);
      if (item.from?.emailAddress) setSender(item.from.emailAddress);
      if (item.attachments && item.attachments.length > 0) {
        setAttachmentsCsv(
          item.attachments
            .map((a) => a.name ?? "attachment.bin")
            .join(", "),
        );
      }
    }
  }, []);

  async function handleDownloadManifest() {
    setErrorMsg(null);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://caseops.ai";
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
          "Could not file email to Matter (verify Matter ID and ethical-wall permissions).",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-4 bg-slate-50 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-900">
              CaseOps for Microsoft Outlook
            </span>
            <Badge tone={outlookDetected ? "success" : "brand"}>
              {outlookDetected
                ? "Office.js Mailbox Live"
                : "Browser Triage Mode"}
            </Badge>
          </div>
          <p className="text-xs text-slate-600">
            1-Click File Email to Matter, Extract Hearing &amp; Limitation Dates, Attachment Risk Triage
          </p>
        </div>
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
      </header>

      {statusMsg && (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
        >
          {errorMsg}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-sm">
            Active Email &amp; Target Matter
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="outlook-matter-id">Target CaseOps Matter ID</Label>
              <Input
                id="outlook-matter-id"
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="outlook-sender">Sender Address</Label>
              <Input
                id="outlook-sender"
                value={sender}
                onChange={(e) => setSender(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="outlook-subject">Email Subject</Label>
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
            <Label htmlFor="outlook-body">Email Body</Label>
            <textarea
              id="outlook-body"
              rows={5}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2.5 text-xs text-slate-900"
            />
          </div>

          <Button
            type="button"
            disabled={busy || !matterId.trim() || !subject.trim()}
            onClick={handleFileToMatter}
            data-testid="outlook-file-email-btn"
          >
            <MailCheck className="h-4 w-4" aria-hidden />
            1-Click File Email to Matter &amp; Extract Dates
          </Button>
        </CardContent>
      </Card>

      {filedResult && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="outlook-filed-result">
          <Card>
            <CardHeader>
              <CardTitle as="h3" className="flex items-center gap-1.5 text-sm">
                <CalendarClock className="h-4 w-4" aria-hidden />
                Extracted Hearing &amp; Limitation Dates
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {filedResult.extracted_deadlines.map((dl, idx) => (
                <div
                  key={`${dl.kind}-${idx}`}
                  className="rounded border border-slate-200 bg-slate-50 p-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{dl.title}</span>
                    <Badge tone={dl.priority === "high" ? "warning" : "brand"}>
                      {dl.display_date_dmy ?? formatLegalDate(dl.date_iso)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-slate-600">{dl.source_excerpt}</p>
                </div>
              ))}

              <div className="pt-2">
                <p className="text-xs font-semibold text-slate-700">
                  Extracted Counsel Action Items
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
                  {filedResult.action_items.map((act, idx) => (
                    <li key={idx}>{act}</li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h3" className="flex items-center gap-1.5 text-sm">
                <FileWarning className="h-4 w-4" aria-hidden />
                Filing Ledger &amp; Attachment Risk Summary
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="rounded border border-emerald-200 bg-emerald-50 p-2 text-emerald-900">
                <p className="flex items-center gap-1 font-semibold">
                  <FolderCheck className="h-3.5 w-3.5" aria-hidden />
                  Logged Communication: {filedResult.communication_id}
                </p>
                <p>Matter Note: {filedResult.matter_note_id}</p>
              </div>
              {filedResult.attachment_summaries.map((att, idx) => (
                <div
                  key={`${att.filename}-${idx}`}
                  className="rounded border border-slate-200 bg-white p-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">
                      {att.filename}
                    </span>
                    <Badge
                      tone={
                        att.risk_flag === "clean_legal_format"
                          ? "success"
                          : "warning"
                      }
                    >
                      {att.risk_flag}
                    </Badge>
                  </div>
                  <p className="mt-1 text-slate-600">{att.note}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
