"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, FileUp, Loader2, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  applyAssistedOfficialCapture,
  parseAssistedOfficialCapture,
  type AssistedCaptureParseResponse,
  type AssistedCapturePortalKind,
} from "@/lib/api/assisted-official-capture";
import { codeLabel } from "@/lib/display-labels";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

const PORTAL_OPTIONS: Array<{
  kind: AssistedCapturePortalKind;
  label: string;
  url: string;
  domain: "ecourts" | "ipindia";
}> = [
  {
    kind: "ecourts_district_portal",
    label: "eCourts District & Taluka Courts (services.ecourts.gov.in)",
    url: "https://services.ecourts.gov.in/ecourtindia_v6/",
    domain: "ecourts",
  },
  {
    kind: "ecourts_high_court_portal",
    label: "eCourts High Court Services (hcservices.ecourts.gov.in)",
    url: "https://hcservices.ecourts.gov.in/hcservices/main.php",
    domain: "ecourts",
  },
  {
    kind: "ipindia_patent_status",
    label: "IP India Patent e-Register / Status (iprsearch.ipindia.gov.in)",
    url: "https://iprsearch.ipindia.gov.in/PublicSearch/",
    domain: "ipindia",
  },
  {
    kind: "ipindia_design_status",
    label: "IP India Design Application Status (search.ipindia.gov.in)",
    url: "https://search.ipindia.gov.in/DesignApplicationStatus/",
    domain: "ipindia",
  },
];

function strField(fields: Record<string, unknown>, key: string): string | null {
  const val = fields[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

/**
 * Secondary human-solved official capture card for CAPTCHA-gated eCourts and
 * IP India Patent/Design portals. Placed AFTER primary Case Tracking controls
 * so established desktop above-the-fold layout never shifts.
 */
export function AssistedOfficialCaptureCard({
  matterId,
}: {
  matterId?: string | null;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [portalKind, setPortalKind] = useState<AssistedCapturePortalKind>("ecourts_district_portal");
  const [pastedText, setPastedText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [parsed, setParsed] = useState<AssistedCaptureParseResponse | null>(null);
  const [selectedMatterId, setSelectedMatterId] = useState<string>(matterId ?? "");
  const [selectedDocketId, setSelectedDocketId] = useState<string>("");
  const [appliedSummary, setAppliedSummary] = useState<string | null>(null);

  const activePortal =
    PORTAL_OPTIONS.find((item) => item.kind === portalKind) ?? PORTAL_OPTIONS[0];
  const portalHref = externalHref(safeExternalHttpsUrl(activePortal.url));

  const parseMutation = useMutation({
    mutationFn: () =>
      parseAssistedOfficialCapture({
        portal_kind: portalKind,
        file,
        pasted_text: file ? null : pastedText.trim(),
      }),
    onSuccess: (res) => {
      setParsed(res);
      setAppliedSummary(null);
      if (matterId) {
        setSelectedMatterId(matterId);
      } else if (res.candidate_matters.length > 0) {
        setSelectedMatterId(res.candidate_matters[0].matter_id);
      }
      if (res.candidate_ip_dockets.length > 0) {
        setSelectedDocketId(res.candidate_ip_dockets[0].docket_id);
      }
      toast.success(
        res.parse_status === "parsed"
          ? "Official status parsed with SHA-256 verification. Review and apply below."
          : "Official capture parsed with items to review.",
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not parse official portal capture."));
    },
  });

  const applyMutation = useMutation({
    mutationFn: () => {
      if (!parsed) throw new Error("No parsed capture to apply.");
      const f = parsed.extracted_fields;
      const isEcourts = parsed.domain_scope === "ecourts";
      return applyAssistedOfficialCapture({
        portal_kind: parsed.portal_kind,
        capture_sha256: parsed.capture_sha256,
        matter_id: isEcourts ? selectedMatterId.trim() : null,
        ip_docket_id: !isEcourts ? selectedDocketId.trim() : null,
        cnr_number: strField(f, "cnr_number"),
        case_number: strField(f, "case_number"),
        case_title: strField(f, "case_title"),
        court_name: strField(f, "court_name"),
        court_number: strField(f, "court_number"),
        judge_name: strField(f, "judge_name"),
        case_status: strField(f, "case_status"),
        case_stage: strField(f, "case_stage"),
        next_hearing_on: strField(f, "next_hearing_on"),
        filing_date: strField(f, "filing_date"),
        application_number: strField(f, "application_number"),
        ip_status: strField(f, "ip_status"),
        ip_title: strField(f, "ip_title"),
        orders: parsed.orders,
        apply_next_hearing: true,
        create_tracked_case_bookmark: true,
      });
    },
    onSuccess: (res) => {
      setAppliedSummary(
        res.target_kind === "matter"
          ? `Applied to Matter (${res.updated_fields.join(", ") || "tracked record refreshed"}${res.next_hearing_outcome ? `; next hearing: ${res.next_hearing_outcome}` : ""}).`
          : `Recorded verified registry event (${res.ip_docket_event_id}) on IP Docket.`,
      );
      toast.success("Verified official capture applied.");
      void queryClient.invalidateQueries({ queryKey: ["case-tracking", "bookmarks"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not apply assisted capture."));
    },
  });

  function handleParseSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file && !pastedText.trim()) {
      toast.error("Upload a saved HTML/PDF page or paste copied status text first.");
      return;
    }
    parseMutation.mutate();
  }

  return (
    <Card data-testid="assisted-official-capture-card">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle as="h2">
            Assisted Official Capture (CAPTCHA-Gated eCourts &amp; IP India Portals)
          </CardTitle>
          <Badge tone="neutral">
            <ShieldCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
            Human-solved CAPTCHA · SHA-256 audited
          </Badge>
        </div>
        <CardDescription>
          Solve the official CAPTCHA directly on the government portal in your own browser, then
          upload the saved HTML/PDF result page or paste the visible status text. CaseOps never
          automates or bypasses CAPTCHAs.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[260px] flex-1 space-y-1">
            <Label htmlFor={`${id}-portal`}>Official portal</Label>
            <select
              id={`${id}-portal`}
              value={portalKind}
              onChange={(e) => {
                setPortalKind(e.target.value as AssistedCapturePortalKind);
                setParsed(null);
                setAppliedSummary(null);
              }}
              className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
              data-testid="assisted-capture-portal-select"
            >
              {PORTAL_OPTIONS.map((opt) => (
                <option key={opt.kind} value={opt.kind}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {portalHref ? (
            <Button
              href={portalHref}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              variant="outline"
              size="sm"
              data-testid="assisted-capture-open-portal"
            >
              Open official portal
              <ExternalLink className="h-4 w-4" aria-hidden />
            </Button>
          ) : null}
        </div>

        <form onSubmit={handleParseSubmit} className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${id}-file`}>Saved official page (.html, .htm, or .pdf)</Label>
              <input
                key={fileInputKey}
                id={`${id}-file`}
                type="file"
                accept=".html,.htm,.pdf,text/html,application/pdf"
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  setFile(picked);
                  if (picked) setPastedText("");
                }}
                className="block w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs text-[var(--color-ink)]"
                data-testid="assisted-capture-file-input"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-text`}>Or paste copied status text</Label>
              <textarea
                id={`${id}-text`}
                rows={3}
                value={pastedText}
                onChange={(e) => {
                  setPastedText(e.target.value);
                  if (e.target.value.trim()) {
                    setFile(null);
                    setFileInputKey((k) => k + 1);
                  }
                }}
                placeholder="Paste copied CNR Number, Case Number, Next Hearing Date, Judge, Status, or Patent/Design Application Status..."
                className="w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs text-[var(--color-ink)]"
                data-testid="assisted-capture-text-input"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={parseMutation.isPending}
              data-testid="assisted-capture-parse-submit"
            >
              {parseMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileUp className="h-4 w-4" aria-hidden />
              )}
              Parse official capture
            </Button>
            {file ? (
              <span className="text-xs text-[var(--color-mute)]">Selected file: {file.name}</span>
            ) : null}
          </div>
        </form>

        {parsed ? (
          <div
            className="space-y-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/40 p-3 text-xs"
            data-testid="assisted-capture-preview"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={parsed.parse_status === "parsed" ? "success" : "warning"}>
                  {parsed.parse_status === "parsed"
                    ? "Verified parse"
                    : parsed.parse_status === "needs_review"
                      ? "Needs review"
                      : "Unreadable"}
                </Badge>
                <span className="font-mono text-[11px] text-[var(--color-mute)]">
                  SHA-256: {parsed.capture_sha256.slice(0, 16)}…
                </span>
              </div>
              <span className="text-[11px] text-[var(--color-mute)]">{parsed.attribution}</span>
            </div>

            {parsed.review_items.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-4 text-amber-800">
                {parsed.review_items.map((item, idx) => (
                  <li key={`${item.field}-${idx}`}>
                    {item.field}: {item.reason}
                  </li>
                ))}
              </ul>
            ) : null}

            {Object.keys(parsed.extracted_fields).length > 0 ? (
              <dl className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                {Object.entries(parsed.extracted_fields).map(([key, val]) => (
                  <div key={key} className="rounded border border-[var(--color-line-2)] bg-white p-2">
                    <dt className="text-[10px] font-medium uppercase tracking-wide text-[var(--color-mute)]">
                      {codeLabel(key)}
                    </dt>
                    <dd className="mt-0.5 break-words font-medium text-[var(--color-ink)]">
                      {String(val)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}

            {parsed.orders.length > 0 ? (
              <div className="space-y-1">
                <p className="font-medium text-[var(--color-ink)]">
                  Extracted Orders ({parsed.orders.length})
                </p>
                <ul className="max-h-56 space-y-1 overflow-y-auto">
                  {parsed.orders.map((ord, idx) => (
                    <li
                      key={`${ord.order_date ?? "na"}-${idx}`}
                      className="rounded border border-[var(--color-line-2)] bg-white px-2 py-1"
                    >
                      {ord.order_date ? `${ord.order_date} · ` : ""}
                      {ord.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {parsed.parse_status !== "unreadable" ? (
              <div className="flex flex-wrap items-end gap-3 border-t border-[var(--color-line-2)] pt-3">
                {parsed.domain_scope === "ecourts" ? (
                  <div className="min-w-[240px] flex-1 space-y-1">
                    <Label htmlFor={`${id}-target-matter`}>Target visible Matter</Label>
                    {parsed.candidate_matters.length > 0 ? (
                      <select
                        id={`${id}-target-matter`}
                        value={selectedMatterId}
                        onChange={(e) => setSelectedMatterId(e.target.value)}
                        className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                        data-testid="assisted-capture-matter-select"
                      >
                        <option value="">Select matched Matter…</option>
                        {parsed.candidate_matters.map((m) => (
                          <option key={m.matter_id} value={m.matter_id}>
                            {m.matter_code ? `${m.matter_code} — ` : ""}
                            {m.title} ({m.match_reason})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`${id}-target-matter`}
                        type="text"
                        value={selectedMatterId}
                        onChange={(e) => setSelectedMatterId(e.target.value)}
                        placeholder="Enter Matter reference ID to update"
                        className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                        data-testid="assisted-capture-matter-input"
                      />
                    )}
                  </div>
                ) : (
                  <div className="min-w-[240px] flex-1 space-y-1">
                    <Label htmlFor={`${id}-target-docket`}>Target visible IP Docket</Label>
                    {parsed.candidate_ip_dockets.length > 0 ? (
                      <select
                        id={`${id}-target-docket`}
                        value={selectedDocketId}
                        onChange={(e) => setSelectedDocketId(e.target.value)}
                        className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                        data-testid="assisted-capture-docket-select"
                      >
                        <option value="">Select matched IP Docket…</option>
                        {parsed.candidate_ip_dockets.map((d) => (
                          <option key={d.docket_id} value={d.docket_id}>
                            {d.title} · {d.identifier_value} ({d.asset_family})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`${id}-target-docket`}
                        type="text"
                        value={selectedDocketId}
                        onChange={(e) => setSelectedDocketId(e.target.value)}
                        placeholder="Enter IP Docket reference ID to update"
                        className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                        data-testid="assisted-capture-docket-input"
                      />
                    )}
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  disabled={
                    applyMutation.isPending ||
                    (parsed.domain_scope === "ecourts"
                      ? !selectedMatterId.trim()
                      : !selectedDocketId.trim())
                  }
                  onClick={() => applyMutation.mutate()}
                  data-testid="assisted-capture-apply-submit"
                >
                  {applyMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                  )}
                  Apply verified update
                </Button>
              </div>
            ) : null}

            {appliedSummary ? (
              <p
                role="status"
                className="font-medium text-emerald-700"
                data-testid="assisted-capture-applied-status"
              >
                {appliedSummary}
              </p>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
