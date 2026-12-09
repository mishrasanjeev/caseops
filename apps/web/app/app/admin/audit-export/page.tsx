"use client";

import { Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { API_BASE_URL } from "@/lib/api/config";
import { fetchBlobWithTimeout } from "@/lib/api/client";
import { useCapability } from "@/lib/capabilities";
import { fileNameFromDisposition, saveBlob } from "@/lib/download";

// Moved here from the Admin page on 5 December 2026 so that page can open on
// people, roles and teams. What the export does is unchanged.

function sinceIsoOrNull(local: string): string | null {
  if (!local) return null;
  // "Since" is inclusive from the start of that calendar day.
  return `${local}T00:00:00Z`;
}

function untilIsoOrNull(local: string): string | null {
  if (!local) return null;
  // "Until" from <input type="date"> is a day, and users mean "to the
  // end of that day" — not "to the start". Snapping to 00:00:00Z
  // truncated the whole day the user selected, silently dropping
  // rows. Snap to 23:59:59Z of the picked day instead so the export
  // actually includes events on the until-date.
  return `${local}T23:59:59Z`;
}

export default function AuditExportPage() {
  const canAudit = useCapability("audit:export");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [action, setAction] = useState("");
  const [format, setFormat] = useState<"jsonl" | "csv">("jsonl");
  const [busy, setBusy] = useState(false);

  async function handleDownload() {
    // P0-001 (2026-04-24): EG-001 cookie migration removed the
    // localStorage token, but this page still bearer-fetched and
    // threw "Your session expired" even when the cookie session was
    // perfectly valid. Use credentials: "include" so the browser
    // sends the HttpOnly session cookie. GET so no CSRF header
    // needed (CSRF middleware exempts GET/HEAD/OPTIONS).
    setBusy(true);
    try {
      const params = new URLSearchParams();
      const sinceIso = sinceIsoOrNull(since);
      const untilIso = untilIsoOrNull(until);
      if (sinceIso) params.set("since", sinceIso);
      if (untilIso) params.set("until", untilIso);
      if (action.trim()) params.set("action", action.trim());
      if (format !== "jsonl") params.set("format", format);
      const url =
        `${API_BASE_URL}/api/admin/audit/export` +
        (params.toString() ? `?${params.toString()}` : "");
      const resp = await fetchBlobWithTimeout(url, {
        credentials: "include",
        headers: { Accept: "*/*" },
      });
      if (resp.status === 401) {
        throw new Error("Sign in again to export the audit trail.");
      }
      if (resp.status === 403) {
        throw new Error(
          "Your role cannot export the audit trail. Ask the workspace owner.",
        );
      }
      if (!resp.ok) {
        let detail = "Could not export the audit trail.";
        try {
          const body = JSON.parse(await resp.blob.text());
          if (body?.detail) detail = body.detail;
        } catch {
          /* ignore */
        }
        throw new Error(detail);
      }
      saveBlob(
        resp.blob,
        fileNameFromDisposition(resp.headers.get("content-disposition"), `audit-export.${format}`),
      );
      toast.success("Audit trail downloaded.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/admin"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        Back to admin
      </Link>
      <PageHeader
        eyebrow="Admin"
        title="Audit trail export"
        description="Every recorded action in this workspace: matters created, drafts moved between stages, hearing packs reviewed, access refused, and this export itself. Choose JSONL for analysis by a program or CSV for a spreadsheet. Covers the last 30 days unless you set dates. Workspace owner only."
      />
      <Card>
        <CardContent className="pt-6">
          {!canAudit ? (
            <p className="text-sm text-[var(--color-mute)]" data-testid="audit-export-not-allowed">
              Your role cannot export the audit trail. Ask the workspace
              owner to export it for you.
            </p>
          ) : (
            <form
              className="grid gap-4 md:grid-cols-4"
              onSubmit={(event) => {
                event.preventDefault();
                handleDownload();
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="audit-since">Since</Label>
                <Input
                  id="audit-since"
                  type="date"
                  value={since}
                  onChange={(e) => setSince(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="audit-until">Until</Label>
                <Input
                  id="audit-until"
                  type="date"
                  value={until}
                  onChange={(e) => setUntil(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="audit-action">Action filter (optional)</Label>
                <Input
                  id="audit-action"
                  placeholder="e.g. draft.approve"
                  value={action}
                  onChange={(e) => setAction(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="audit-format">Format</Label>
                <select
                  id="audit-format"
                  className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as "jsonl" | "csv")}
                >
                  <option value="jsonl">JSONL (structured)</option>
                  <option value="csv">CSV (spreadsheet)</option>
                </select>
              </div>
              <div className="md:col-span-4">
                <Button
                  type="submit"
                  disabled={busy}
                  data-testid="download-audit-export"
                >
                  <Download className="h-4 w-4" aria-hidden />
                  {busy
                    ? "Downloading…"
                    : `Download audit trail (${format.toUpperCase()})`}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
