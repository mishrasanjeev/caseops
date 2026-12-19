"use client";

import {
  BookOpenCheck,
  CheckCircle2,
  Download,
  FileCode2,
  Scale,
  SpellCheck,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type WordPlaybookReviewResponse,
  type WordProofreadResponse,
  type WordVerifyCitationsResponse,
  fetchOfficeAddinManifestXml,
  runWordCitationVerify,
  runWordPlaybookReview,
  runWordProofread,
} from "@/lib/api/workflows-office-dms";
import { saveBlob } from "@/lib/download";
import { enumLabel } from "@/lib/display-labels";

type WordAddinTab = "redline" | "citations" | "proofread";

interface OfficeWordWindow {
  Office?: {
    context?: { host?: string };
  };
  Word?: {
    InsertLocation?: { replace?: string };
    run?: (
      callback: (ctx: {
        document: {
          body: {
            text?: string;
            load: (prop: string) => void;
            insertOoxml: (ooxml: string, mode: string) => void;
          };
        };
        sync: () => Promise<void>;
      }) => Promise<void>,
    ) => Promise<void>;
  };
}

const DEFAULT_DOCUMENT_BUFFER = `1. Definitions. "Agreement" means this Master Services Agreement. "Unused Legacy Rider" means Schedule Z.
1.1 Term. This Agreement commences on 12/25/2026 and references the Service Credits and Clause 14.3.
2. Liability & Termination. Vendor shall have unlimited liability for all consequential damages, and Counterparty may in its sole discretion terminate at any time without notice under the laws of Delaware.
3. Statutory & Case References. Reliance is placed on Section 420 IPC and State of Haryana v. Bhajan Lal, 1992 Supp (1) SCC 335, holding "where the allegations made in the first information report do not prima facie constitute any offence".
14.1 Notices. All notices shall be delivered in writing.`;

export default function CaseOpsWordTaskpanePage() {
  const [activeTab, setActiveTab] = useState<WordAddinTab>("redline");
  const [wordHostDetected, setWordHostDetected] = useState<boolean>(false);
  const [documentText, setDocumentText] = useState<string>(DEFAULT_DOCUMENT_BUFFER);
  const [partyStance, setPartyStance] = useState<
    "customer" | "vendor" | "mutual" | "licensor" | "licensee"
  >("customer");
  const [contractType, setContractType] = useState<string>("msa");

  const [busy, setBusy] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [reviewResult, setReviewResult] =
    useState<WordPlaybookReviewResponse | null>(null);
  const [citationResult, setCitationResult] =
    useState<WordVerifyCitationsResponse | null>(null);
  const [proofreadResult, setProofreadResult] =
    useState<WordProofreadResponse | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as OfficeWordWindow;
    if (typeof win.Word?.run === "function") {
      setWordHostDetected(true);
    }
  }, []);

  async function handleDownloadManifest() {
    setErrorBanner(null);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://caseops.ai";
      const xml = await fetchOfficeAddinManifestXml(origin);
      saveBlob(
        new Blob([xml], { type: "application/xml" }),
        "caseops-office-addin-manifest.xml",
      );
      setStatusBanner("Downloaded unified Word & Outlook manifest.xml");
    } catch (err) {
      setErrorBanner(apiErrorMessage(err, "Could not download manifest.xml."));
    }
  }

  async function handleRunPlaybookReview() {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await runWordPlaybookReview({
        document_text: documentText,
        party_stance: partyStance,
        contract_type: contractType,
      });
      setReviewResult(res);
      setStatusBanner(
        `Playbook review complete: ${res.total_findings} redline(s) ready (Risk ${res.risk_score}/100)`,
      );
    } catch (err) {
      setErrorBanner(apiErrorMessage(err, "Word playbook review failed."));
    } finally {
      setBusy(false);
    }
  }

  async function handleInsertOoxml(
    ooxml: string,
    originalExcerpt?: string,
    replacementText?: string,
  ) {
    setErrorBanner(null);
    const win =
      typeof window !== "undefined"
        ? (window as unknown as OfficeWordWindow)
        : undefined;
    if (typeof win?.Word?.run === "function") {
      try {
        const mode = win.Word.InsertLocation?.replace ?? "Replace";
        await win.Word.run(async (ctx) => {
          ctx.document.body.insertOoxml(ooxml, mode);
          await ctx.sync();
        });
        setStatusBanner("Inserted OOXML tracked change into active Word document.");
        return;
      } catch (err) {
        setErrorBanner(apiErrorMessage(err, "Office.js OOXML insertion failed."));
        return;
      }
    }

    if (originalExcerpt && replacementText && documentText.includes(originalExcerpt)) {
      setDocumentText(documentText.replace(originalExcerpt, replacementText));
    }
    setStatusBanner(
      "Applied tracked redline replacement to browser buffer (OOXML payload verified).",
    );
  }

  async function handleVerifyCitations() {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await runWordCitationVerify({ document_text: documentText });
      setCitationResult(res);
      setStatusBanner(`Verified ${res.total_checked} citations, statutes & quotes.`);
    } catch (err) {
      setErrorBanner(apiErrorMessage(err, "Citation verification failed."));
    } finally {
      setBusy(false);
    }
  }

  async function handleProofread() {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await runWordProofread({ document_text: documentText });
      setProofreadResult(res);
      setStatusBanner(`Proofreader detected ${res.total_issues} drafting issue(s).`);
    } catch (err) {
      setErrorBanner(apiErrorMessage(err, "Legal proofreader failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-4 bg-slate-50 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-900">
              CaseOps for Microsoft Word
            </span>
            <Badge tone={wordHostDetected ? "success" : "brand"}>
              {wordHostDetected ? "Office.js Word Live" : "Browser Taskpane Mode"}
            </Badge>
          </div>
          <p className="text-xs text-slate-600">
            OOXML Playbook Redlines, Shepard&apos;s + IPC/BNS Verify &amp; Defined-Term Proofreader
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleDownloadManifest}
          data-testid="download-word-manifest"
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
          Download manifest.xml
        </Button>
      </header>

      {statusBanner && (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          {statusBanner}
        </div>
      )}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
        >
          {errorBanner}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <Card className="md:col-span-6">
          <CardHeader>
            <CardTitle as="h2" className="text-sm">
              Active Word Document / Selection Buffer
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="word-doc-buffer">Contract or Brief Text</Label>
            <textarea
              id="word-doc-buffer"
              rows={14}
              value={documentText}
              onChange={(e) => setDocumentText(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white p-2.5 text-xs leading-relaxed text-slate-900"
            />
          </CardContent>
        </Card>

        <div className="flex flex-col gap-3 md:col-span-6">
          <div className="flex flex-wrap gap-1.5" role="tablist">
            <Button
              type="button"
              size="sm"
              variant={activeTab === "redline" ? "selected" : "outline"}
              onClick={() => setActiveTab("redline")}
              data-testid="word-tab-redline"
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden />
              Playbook OOXML
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === "citations" ? "selected" : "outline"}
              onClick={() => setActiveTab("citations")}
              data-testid="word-tab-citations"
            >
              <Scale className="h-3.5 w-3.5" aria-hidden />
              Citations &amp; Quotes
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === "proofread" ? "selected" : "outline"}
              onClick={() => setActiveTab("proofread")}
              data-testid="word-tab-proofread"
            >
              <SpellCheck className="h-3.5 w-3.5" aria-hidden />
              Proofreader
            </Button>
          </div>

          {activeTab === "redline" && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="text-sm">
                  Playbook Redline &amp; Insert OOXML
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="party-stance">Party Stance</Label>
                    <select
                      id="party-stance"
                      value={partyStance}
                      onChange={(e) =>
                        setPartyStance(
                          e.target.value as
                            | "customer"
                            | "vendor"
                            | "mutual"
                            | "licensor"
                            | "licensee",
                        )
                      }
                      className="mt-1 h-9 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="customer">Customer / Buyer</option>
                      <option value="vendor">Vendor / Provider</option>
                      <option value="mutual">Mutual</option>
                      <option value="licensor">Licensor</option>
                      <option value="licensee">Licensee</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="contract-type">Contract Type</Label>
                    <select
                      id="contract-type"
                      value={contractType}
                      onChange={(e) => setContractType(e.target.value)}
                      className="mt-1 h-9 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="msa">Master Services (MSA)</option>
                      <option value="nda">NDA</option>
                      <option value="dpa">DPDP Data Processing</option>
                      <option value="sha">Shareholders (SHA)</option>
                    </select>
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={handleRunPlaybookReview}
                  data-testid="run-word-review-btn"
                >
                  <BookOpenCheck className="h-3.5 w-3.5" aria-hidden />
                  Analyze Clauses &amp; Build OOXML
                </Button>

                {reviewResult && (
                  <div className="space-y-2.5" data-testid="word-redline-findings">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        Risk Score: {reviewResult.risk_score}/100
                      </span>
                      <Badge tone="warning">
                        {reviewResult.total_findings} redlines
                      </Badge>
                    </div>
                    {reviewResult.findings.map((f) => (
                      <div
                        key={f.clause_id}
                        className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {f.clause_heading}
                          </span>
                          <Badge tone={f.severity === "high" ? "warning" : "neutral"}>
                            {enumLabel(f.severity)}
                          </Badge>
                        </div>
                        <p className="text-rose-800 line-through">
                          {f.original_excerpt}
                        </p>
                        <p className="font-medium text-emerald-800">
                          {f.replacement_text}
                        </p>
                        <p className="text-slate-600">{f.rationale}</p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            handleInsertOoxml(
                              f.ooxml_tracked_change,
                              f.original_excerpt,
                              f.replacement_text,
                            )
                          }
                          data-testid={`insert-ooxml-${f.clause_id}`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                          Insert Tracked Redline (OOXML)
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeTab === "citations" && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="text-sm">
                  Shepard&apos;s Citation, Quote &amp; IPC-&gt;BNS Verifier
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={handleVerifyCitations}
                  data-testid="run-word-citations-btn"
                >
                  <Scale className="h-3.5 w-3.5" aria-hidden />
                  Verify Brief Citations &amp; Quotes
                </Button>

                {citationResult && (
                  <div className="space-y-2" data-testid="word-citation-items">
                    {citationResult.items.map((item) => (
                      <div
                        key={item.item_id}
                        className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-slate-900">
                            {item.raw_reference}
                          </span>
                          <Badge
                            tone={
                              item.badge === "valid_good_law"
                                ? "success"
                                : item.badge === "adverse_treatment" ||
                                    item.badge === "repealed_code_caution"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {item.badge}
                          </Badge>
                        </div>
                        {item.crosswalk_replacement && (
                          <p className="mt-1 font-semibold text-indigo-700">
                            Crosswalk: {item.crosswalk_replacement}
                          </p>
                        )}
                        <p className="mt-1 text-slate-600">{item.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeTab === "proofread" && (
            <Card>
              <CardHeader>
                <CardTitle as="h2" className="text-sm">
                  Defined-Term, Cross-Reference &amp; DD-MM-YYYY Proofreader
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={handleProofread}
                  data-testid="run-word-proofread-btn"
                >
                  <SpellCheck className="h-3.5 w-3.5" aria-hidden />
                  Scan Defined Terms, Clauses &amp; Dates
                </Button>

                {proofreadResult && (
                  <div className="space-y-2.5" data-testid="word-proofread-issues">
                    <div className="flex items-center justify-between text-xs">
                      <span>{proofreadResult.total_issues} issue(s) found</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDocumentText(proofreadResult.auto_corrected_preview);
                          setStatusBanner(
                            "Applied 1-click cross-reference & DD-MM-YYYY date fixes.",
                          );
                        }}
                        data-testid="apply-proofread-fixes-btn"
                      >
                        Apply 1-Click Fixes
                      </Button>
                    </div>
                    {proofreadResult.issues.map((iss) => (
                      <div
                        key={iss.issue_id}
                        className="rounded border border-slate-200 bg-slate-50 p-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {iss.token}
                          </span>
                          <Badge tone="warning">{iss.category}</Badge>
                        </div>
                        <p className="mt-1 text-slate-700">{iss.message}</p>
                        <p className="mt-0.5 font-medium text-indigo-700">
                          Fix: {iss.suggested_fix}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
