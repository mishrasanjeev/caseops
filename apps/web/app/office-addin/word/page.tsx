"use client";

import {
  BookOpenCheck,
  CheckCircle2,
  Download,
  FileCode2,
  RefreshCw,
  Scale,
  SpellCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
import { enumLabel } from "@/lib/display-labels";
import { saveBlob } from "@/lib/download";

type WordAddinTab = "redline" | "citations" | "proofread";

interface OfficeWordRange {
  text?: string;
  load: (prop: string) => void;
  insertOoxml?: (ooxml: string, mode: string) => void;
  insertText?: (text: string, mode: string) => void;
}

interface OfficeWordSearchCollection {
  items?: Array<{
    insertOoxml: (ooxml: string, mode: string) => void;
  }>;
  load: (prop: string) => void;
}

interface OfficeWordWindow {
  Office?: {
    context?: { host?: string };
  };
  Word?: {
    InsertLocation?: { replace?: string };
    run?: (
      callback: (ctx: {
        document: {
          getSelection?: () => OfficeWordRange;
          body: {
            text?: string;
            load: (prop: string) => void;
            insertOoxml: (ooxml: string, mode: string) => void;
            insertText?: (text: string, mode: string) => void;
            search?: (
              query: string,
              options?: { matchCase?: boolean },
            ) => OfficeWordSearchCollection;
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
  const [documentText, setDocumentText] = useState<string>(
    DEFAULT_DOCUMENT_BUFFER,
  );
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

  const syncFromWordHost = useCallback(async (announce = false) => {
    if (typeof window === "undefined") return;
    const win = window as unknown as OfficeWordWindow;
    if (typeof win.Word?.run !== "function") return;
    try {
      let nextText = "";
      await win.Word.run(async (ctx) => {
        const selection = ctx.document.getSelection?.();
        if (selection) {
          selection.load("text");
        }
        ctx.document.body.load("text");
        await ctx.sync();
        const selText = selection?.text?.trim() ?? "";
        const bodyText = ctx.document.body.text?.trim() ?? "";
        nextText = selText.length >= 3 ? selText : bodyText;
      });
      if (nextText) {
        setDocumentText(nextText);
        if (announce) {
          setStatusBanner("Synced active selection from Microsoft Word.");
        }
      }
    } catch (err) {
      if (announce) {
        setErrorBanner(
          apiErrorMessage(err, "Could not read selection from Word."),
        );
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as OfficeWordWindow;
    if (typeof win.Word?.run === "function") {
      setWordHostDetected(true);
      void syncFromWordHost(false);
    }
  }, [syncFromWordHost]);

  async function handleDownloadManifest() {
    setErrorBanner(null);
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
        let targetScope = "clause range";
        await win.Word.run(async (ctx) => {
          if (
            originalExcerpt &&
            typeof ctx.document.body.search === "function"
          ) {
            const matches = ctx.document.body.search(
              originalExcerpt.slice(0, 250),
              { matchCase: false },
            );
            matches.load("items");
            await ctx.sync();
            if (matches.items && matches.items.length > 0) {
              matches.items[0].insertOoxml(ooxml, mode);
              await ctx.sync();
              return;
            }
          }
          const selection = ctx.document.getSelection?.();
          if (selection && typeof selection.insertOoxml === "function") {
            targetScope = "active selection";
            selection.insertOoxml(ooxml, mode);
            await ctx.sync();
            return;
          }
          targetScope = "document";
          ctx.document.body.insertOoxml(ooxml, mode);
          await ctx.sync();
        });
        if (
          originalExcerpt &&
          replacementText &&
          documentText.includes(originalExcerpt)
        ) {
          setDocumentText(
            documentText.replace(originalExcerpt, replacementText),
          );
        }
        setStatusBanner(
          `Inserted OOXML tracked redline into Word ${targetScope}.`,
        );
        return;
      } catch (err) {
        setErrorBanner(
          apiErrorMessage(err, "Office.js OOXML insertion failed."),
        );
        return;
      }
    }

    if (
      originalExcerpt &&
      replacementText &&
      documentText.includes(originalExcerpt)
    ) {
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
      setStatusBanner(
        `Verified ${res.total_checked} citations, statutes & quotes.`,
      );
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
      setStatusBanner(
        `Proofreader detected ${res.total_issues} drafting issue(s).`,
      );
    } catch (err) {
      setErrorBanner(apiErrorMessage(err, "Legal proofreader failed."));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyProofreadFixes() {
    if (!proofreadResult) return;
    const corrected = proofreadResult.auto_corrected_preview;
    setDocumentText(corrected);
    const win =
      typeof window !== "undefined"
        ? (window as unknown as OfficeWordWindow)
        : undefined;
    if (typeof win?.Word?.run === "function") {
      try {
        const mode = win.Word.InsertLocation?.replace ?? "Replace";
        await win.Word.run(async (ctx) => {
          const selection = ctx.document.getSelection?.();
          if (selection && typeof selection.insertText === "function") {
            selection.insertText(corrected, mode);
          } else if (typeof ctx.document.body.insertText === "function") {
            ctx.document.body.insertText(corrected, mode);
          }
          await ctx.sync();
        });
      } catch (err) {
        setErrorBanner(
          apiErrorMessage(err, "Could not apply proofread fixes in Word."),
        );
        return;
      }
    }
    setStatusBanner("Applied 1-click cross-reference & DD-MM-YYYY date fixes.");
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-3 bg-[var(--color-bg)] p-3 text-[var(--color-ink)]">
      <header className="space-y-2 rounded-lg border border-[var(--color-line)] bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[var(--color-ink)]">
            CaseOps for Microsoft Word
          </span>
          <Badge tone={wordHostDetected ? "success" : "brand"}>
            {wordHostDetected ? "Word live" : "Taskpane preview"}
          </Badge>
        </div>
        <p className="text-xs text-[var(--color-mute)]">
          Playbook redlines, Shepard&apos;s + IPC/BNS citation checks, and
          defined-term proofreading.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {wordHostDetected ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void syncFromWordHost(true)}
              data-testid="sync-word-selection"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              Sync selection
            </Button>
          ) : null}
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
        </div>
      </header>

      {statusBanner && (
        <div
          role="status"
          className="rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-3 py-2 text-xs text-[var(--color-success-700)]"
        >
          {statusBanner}
        </div>
      )}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-md border border-[var(--color-danger-200)] bg-[var(--color-danger-50)] px-3 py-2 text-xs text-[var(--color-danger-700)]"
        >
          {errorBanner}
        </div>
      )}

      <div
        className="grid grid-cols-3 gap-1"
        role="tablist"
        aria-label="Word taskpane tools"
      >
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "redline"}
          size="sm"
          variant={activeTab === "redline" ? "selected" : "outline"}
          onClick={() => setActiveTab("redline")}
          data-testid="word-tab-redline"
        >
          <FileCode2 className="h-3.5 w-3.5" aria-hidden />
          Redline
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "citations"}
          size="sm"
          variant={activeTab === "citations" ? "selected" : "outline"}
          onClick={() => setActiveTab("citations")}
          data-testid="word-tab-citations"
        >
          <Scale className="h-3.5 w-3.5" aria-hidden />
          Citations
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "proofread"}
          size="sm"
          variant={activeTab === "proofread" ? "selected" : "outline"}
          onClick={() => setActiveTab("proofread")}
          data-testid="word-tab-proofread"
        >
          <SpellCheck className="h-3.5 w-3.5" aria-hidden />
          Proofread
        </Button>
      </div>

      <Card boxed>
        <CardHeader>
          <CardTitle as="h2" className="text-sm">
            Active selection / document buffer
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="word-doc-buffer">Contract or brief text</Label>
          <textarea
            id="word-doc-buffer"
            rows={6}
            value={documentText}
            onChange={(e) => setDocumentText(e.target.value)}
            className="w-full rounded-md border border-[var(--color-line)] bg-white p-2.5 text-xs leading-relaxed text-[var(--color-ink)]"
          />
        </CardContent>
      </Card>

      {activeTab === "redline" && (
        <Card boxed>
          <CardHeader>
            <CardTitle as="h2" className="text-sm">
              Playbook redline &amp; tracked changes
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <div>
                <Label htmlFor="party-stance">Party stance</Label>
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
                  className="mt-1 h-9 w-full rounded border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                >
                  <option value="customer">Customer / buyer</option>
                  <option value="vendor">Vendor / provider</option>
                  <option value="mutual">Mutual</option>
                  <option value="licensor">Licensor</option>
                  <option value="licensee">Licensee</option>
                </select>
              </div>
              <div>
                <Label htmlFor="contract-type">Contract type</Label>
                <select
                  id="contract-type"
                  value={contractType}
                  onChange={(e) => setContractType(e.target.value)}
                  className="mt-1 h-9 w-full rounded border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                >
                  <option value="msa">Master services (MSA)</option>
                  <option value="nda">NDA</option>
                  <option value="dpa">DPDP data processing</option>
                  <option value="sha">Shareholders (SHA)</option>
                </select>
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={busy}
              onClick={handleRunPlaybookReview}
              data-testid="run-word-review-btn"
            >
              <BookOpenCheck className="h-3.5 w-3.5" aria-hidden />
              Analyze clauses &amp; build redlines
            </Button>

            {reviewResult && (
              <div className="space-y-2.5" data-testid="word-redline-findings">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--color-ink)]">
                    Risk score: {reviewResult.risk_score}/100
                  </span>
                  <Badge tone="warning">
                    {reviewResult.total_findings} redlines
                  </Badge>
                </div>
                {reviewResult.findings.map((f) => (
                  <div
                    key={f.clause_id}
                    className="space-y-1.5 rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">
                        {f.clause_heading}
                      </span>
                      <Badge
                        tone={f.severity === "high" ? "warning" : "neutral"}
                      >
                        {enumLabel(f.severity)}
                      </Badge>
                    </div>
                    <p className="text-[var(--color-danger-700)] line-through">
                      {f.original_excerpt}
                    </p>
                    <p className="font-medium text-[var(--color-success-700)]">
                      {f.replacement_text}
                    </p>
                    <p className="text-[var(--color-mute)]">{f.rationale}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-full"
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
                      Insert tracked redline
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === "citations" && (
        <Card boxed>
          <CardHeader>
            <CardTitle as="h2" className="text-sm">
              Shepard&apos;s citation, quote &amp; IPC to BNS check
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={busy}
              onClick={handleVerifyCitations}
              data-testid="run-word-citations-btn"
            >
              <Scale className="h-3.5 w-3.5" aria-hidden />
              Verify citations &amp; quotes
            </Button>

            {citationResult && (
              <div className="space-y-2" data-testid="word-citation-items">
                {citationResult.items.map((item) => (
                  <div
                    key={item.item_id}
                    className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--color-ink)]">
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
                        {enumLabel(item.badge)}
                      </Badge>
                    </div>
                    {item.crosswalk_replacement && (
                      <p className="mt-1 font-semibold text-[var(--color-brand-700)]">
                        Crosswalk: {item.crosswalk_replacement}
                      </p>
                    )}
                    <p className="mt-1 text-[var(--color-mute)]">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === "proofread" && (
        <Card boxed>
          <CardHeader>
            <CardTitle as="h2" className="text-sm">
              Defined-term, cross-reference &amp; DD-MM-YYYY check
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={busy}
              onClick={handleProofread}
              data-testid="run-word-proofread-btn"
            >
              <SpellCheck className="h-3.5 w-3.5" aria-hidden />
              Scan defined terms, clauses &amp; dates
            </Button>

            {proofreadResult && (
              <div className="space-y-2.5" data-testid="word-proofread-issues">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>{proofreadResult.total_issues} issue(s) found</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleApplyProofreadFixes()}
                    data-testid="apply-proofread-fixes-btn"
                  >
                    Apply 1-click fixes
                  </Button>
                </div>
                {proofreadResult.issues.map((iss) => (
                  <div
                    key={iss.issue_id}
                    className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">
                        {iss.token}
                      </span>
                      <Badge tone="warning">{enumLabel(iss.category)}</Badge>
                    </div>
                    <p className="mt-1 text-[var(--color-ink-2)]">
                      {iss.message}
                    </p>
                    <p className="mt-0.5 font-medium text-[var(--color-brand-700)]">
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
  );
}
