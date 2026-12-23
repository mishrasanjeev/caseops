"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookMarked,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  Gavel,
  Library,
  MessageSquareWarning,
  Pickaxe,
  Plus,
  Scale,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type ClauseTier,
  createFirmClause,
  generateTableOfAuthorities,
  getCorporatePrecedentDetail,
  getMarketStandardsBenchmarks,
  importDocxToDraft,
  type InstantiatePrecedentResponse,
  instantiatePrecedentToDraft,
  listCorporatePrecedents,
  listFirmClauses,
  mineClausesFromDocument,
  type PartyStance,
  type PlaybookRedlineResponse,
  runOoxmlPlaybookRedline,
  type TableOfAuthoritiesResponse,
} from "@/lib/api/vaults-knowledge";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { safeDownloadName, saveBlob } from "@/lib/download";
import { meaningfulTextError } from "@/lib/field-validation";
import { internalAppHref } from "@/lib/safe-href";
import { useDebouncedValue, useUrlQueryParams } from "@/lib/use-url-query-state";

const KNOWLEDGE_TABS = new Set(["clauses", "precedents", "redliner", "benchmarks"]);

const SAMPLE_COUNTERPARTY_DRAFT = `INDEMNIFICATION: The Seller shall indemnify and hold harmless the Buyer against all losses whatsoever without limitation and on an unlimited, uncapped basis.

TERMINATION: The Buyer may terminate this Agreement immediately upon written notice in its sole discretion without cure period.

DISPUTE RESOLUTION & GOVERNING LAW: This Agreement shall be governed by English law and any dispute shall be referred to LCIA arbitration seated in London before a sole arbitrator appointed by the Seller, notwithstanding Perkins Eastman Architects DPC v. HSCC (India) Ltd., (2020) 20 SCC 760 and Section 12(5) of the Arbitration and Conciliation Act, 1996.

DATA BREACH NOTICE: Vendor shall use commercially reasonable efforts to notify Customer within 72 hours of a confirmed data breach under the Digital Personal Data Protection Act, 2023.

CONFIDENTIALITY: Receiving Party may freely use any Confidential Information retained in the unaided memory and residuals of its personnel.`;

const MAX_DOCX_UPLOAD_BYTES = 15 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  if (file.size > MAX_DOCX_UPLOAD_BYTES) {
    return Promise.reject(new Error("DOCX file exceeds the 15 MiB size limit."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = res.indexOf(",");
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function downloadBase64Docx(base64Data: string, filename: string) {
  let binary: string;
  try {
    binary = atob(base64Data);
  } catch {
    toast.error("The server returned malformed DOCX data.");
    return;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const targetName = safeDownloadName(
    filename.endsWith(".docx") ? filename : `${filename}.docx`,
    "redlined-contract.docx",
  );
  saveBlob(blob, targetName);
}

type ImportedDraftSummary = {
  draft_id: string;
  matter_id: string;
  title: string;
  paragraph_count: number;
  defined_terms: string[];
};

export default function FirmKnowledgeStudioPage() {
  const queryClient = useQueryClient();
  const canEditKnowledge = useCapability("contracts:edit");
  const canCreateDraft = useCapability("drafts:create");

  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "clauses",
    q: "",
  });
  const activeTab = KNOWLEDGE_TABS.has(urlParams.tab) ? urlParams.tab : "clauses";

  // --- Tab 1: Clause Bank & Deal Miner state ---
  const [clauseSearch, setClauseSearch] = useState(() =>
    urlParams.tab === "precedents" ? "" : urlParams.q,
  );
  const debouncedClauseSearch = useDebouncedValue(clauseSearch, 250);
  const [filterCategory, setFilterCategory] = useState("");
  const [filterStance, setFilterStance] = useState("");
  const [filterTier, setFilterTier] = useState("");

  const [showAddClause, setShowAddClause] = useState(false);
  const [newClauseTitle, setNewClauseTitle] = useState("");
  const [newClauseCat, setNewClauseCat] = useState("indemnification");
  const [newClauseStance, setNewClauseStance] = useState<PartyStance>("buyer");
  const [newClauseTier, setNewClauseTier] = useState<ClauseTier>("preferred");
  const [newClauseText, setNewClauseText] = useState("");
  const [newClauseNote, setNewClauseNote] = useState("");
  const [clauseFieldErrors, setClauseFieldErrors] = useState<Record<string, string>>({});

  const [minerText, setMinerText] = useState("");
  const [minerStance, setMinerStance] = useState<PartyStance>("buyer");
  const [minerResultMsg, setMinerResultMsg] = useState<string | null>(null);

  // --- Tab 2: 26 Corporate Precedents state ---
  const [precedentQuery, setPrecedentQuery] = useState(() =>
    urlParams.tab === "precedents" ? urlParams.q : "",
  );
  const debouncedPrecedentQuery = useDebouncedValue(precedentQuery, 250);
  const [selectedPrecedentKey, setSelectedPrecedentKey] = useState<string>("sha");
  const [precedentMatterId, setPrecedentMatterId] = useState("");
  const [partyAInput, setPartyAInput] = useState("");
  const [partyBInput, setPartyBInput] = useState("");
  const [cityInput, setCityInput] = useState("Mumbai");
  const [instantiatedDraft, setInstantiatedDraft] =
    useState<InstantiatePrecedentResponse | null>(null);

  // --- Tab 3: Native OOXML Word Playbook Redliner & TOA state ---
  const [redlineStance, setRedlineStance] = useState<PartyStance>("seller");
  const [redlineContractType, setRedlineContractType] = useState("spa");
  const [redlineMatterId, setRedlineMatterId] = useState("");
  const [redlineText, setRedlineText] = useState(SAMPLE_COUNTERPARTY_DRAFT);
  const [uploadedDocxBase64, setUploadedDocxBase64] = useState<string | null>(null);
  const [uploadedDocxName, setUploadedDocxName] = useState("counterparty_spa.docx");
  const [redlineReport, setRedlineReport] = useState<PlaybookRedlineResponse | null>(null);
  const [standaloneToa, setStandaloneToa] = useState<TableOfAuthoritiesResponse | null>(null);
  const [importedDraft, setImportedDraft] = useState<ImportedDraftSummary | null>(null);

  // --- Tab 4: Market Standards state ---
  const [benchmarkTypeKey, setBenchmarkTypeKey] = useState("all");

  useEffect(() => {
    if (activeTab === "precedents") {
      if (urlParams.q !== precedentQuery) setPrecedentQuery(urlParams.q);
    } else if (activeTab === "clauses") {
      if (urlParams.q !== clauseSearch) setClauseSearch(urlParams.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, urlParams.q]);

  const handleTabChange = (nextTab: string) => {
    const validTab = KNOWLEDGE_TABS.has(nextTab) ? nextTab : "clauses";
    const nextQ =
      validTab === "precedents"
        ? precedentQuery
        : validTab === "clauses"
          ? clauseSearch
          : "";
    setUrlParams({ tab: validTab, q: nextQ });
  };

  // Queries
  const clausesQuery = useQuery({
    queryKey: [
      "knowledge",
      "clauses",
      { filterCategory, filterStance, filterTier, clauseSearch: debouncedClauseSearch },
    ],
    queryFn: () =>
      listFirmClauses({
        clause_category: filterCategory || undefined,
        party_stance: filterStance || undefined,
        tier: filterTier || undefined,
        q: debouncedClauseSearch.trim() || undefined,
      }),
  });

  const precedentsQuery = useQuery({
    queryKey: ["knowledge", "precedents", { precedentQuery: debouncedPrecedentQuery }],
    queryFn: () => listCorporatePrecedents({ q: debouncedPrecedentQuery.trim() || undefined }),
  });

  useEffect(() => {
    const list = precedentsQuery.data?.precedents ?? [];
    if (list.length > 0 && !list.some((p) => p.precedent_key === selectedPrecedentKey)) {
      setSelectedPrecedentKey(list[0].precedent_key);
    }
  }, [precedentsQuery.data?.precedents, selectedPrecedentKey]);

  const precedentDetailQuery = useQuery({
    queryKey: ["knowledge", "precedent-detail", selectedPrecedentKey],
    queryFn: () => getCorporatePrecedentDetail(selectedPrecedentKey),
    enabled: Boolean(selectedPrecedentKey),
  });

  const benchmarksQuery = useQuery({
    queryKey: ["knowledge", "market-standards", benchmarkTypeKey],
    queryFn: () =>
      getMarketStandardsBenchmarks(benchmarkTypeKey === "all" ? undefined : benchmarkTypeKey),
  });

  // Mutations
  const createClauseMut = useMutation({
    mutationFn: () =>
      createFirmClause({
        title: newClauseTitle.trim(),
        clause_category: newClauseCat,
        party_stance: newClauseStance,
        tier: newClauseTier,
        clause_text: newClauseText.trim(),
        practice_note: newClauseNote.trim() || null,
      }),
    onSuccess: () => {
      setNewClauseTitle("");
      setNewClauseText("");
      setNewClauseNote("");
      setShowAddClause(false);
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "clauses"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save clause to Firm Clause Bank."));
    },
  });

  const mineClausesMut = useMutation({
    mutationFn: () =>
      mineClausesFromDocument({
        document_text: minerText.trim(),
        party_stance: minerStance,
        persist_to_bank: true,
      }),
    onSuccess: (res) => {
      setMinerResultMsg(
        `Mined and stored ${res.persisted_count} clause(s) (detected ${res.detected_contract_type_key.toUpperCase()}).`,
      );
      setMinerText("");
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "clauses"] });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "market-standards"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not mine clauses from document."));
    },
  });

  const instantiateMut = useMutation({
    mutationFn: () =>
      instantiatePrecedentToDraft(selectedPrecedentKey, {
        matter_id: precedentMatterId.trim() || null,
        party_a_name: partyAInput.trim() || null,
        party_b_name: partyBInput.trim() || null,
        governing_city: cityInput.trim() || "Mumbai",
      }),
    onSuccess: (res) => {
      setInstantiatedDraft(res);
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not instantiate precedent into Drafting Studio."),
      );
    },
  });

  const runRedlineMut = useMutation({
    mutationFn: () =>
      runOoxmlPlaybookRedline({
        contract_text: uploadedDocxBase64 ? null : redlineText,
        docx_base64: uploadedDocxBase64,
        filename: uploadedDocxName,
        party_stance: redlineStance,
        contract_type_key: redlineContractType,
      }),
    onSuccess: (res) => {
      setRedlineReport(res);
      setStandaloneToa(res.table_of_authorities);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not run OOXML playbook redline."));
    },
  });

  const runToaMut = useMutation({
    mutationFn: () =>
      generateTableOfAuthorities({
        text: uploadedDocxBase64 ? null : redlineText,
        docx_base64: uploadedDocxBase64,
      }),
    onSuccess: (res) => {
      setStandaloneToa(res);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not generate Table of Authorities."));
    },
  });

  const importDocxMut = useMutation({
    mutationFn: () =>
      importDocxToDraft({
        docx_base64: uploadedDocxBase64 ?? redlineReport?.redlined_docx_base64 ?? "",
        filename: uploadedDocxName,
        matter_id: redlineMatterId.trim() || null,
      }),
    onSuccess: (res) => {
      setImportedDraft({
        draft_id: res.draft_id,
        matter_id: res.matter_id,
        title: res.title,
        paragraph_count: res.paragraph_count,
        defined_terms: res.defined_terms,
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not import .docx into Drafting Studio."));
    },
  });

  const clauses = clausesQuery.data?.clauses ?? [];
  const precedents = precedentsQuery.data?.precedents ?? [];
  const precedentDetail = precedentDetailQuery.data;
  const benchmarks = benchmarksQuery.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Institutional Knowledge & Word Redlines"
        title="Firm knowledge, precedents & Word playbook redliner"
        description="Curate approved preferred, fallback, and walk-away clauses, instantiate 26 statutory-checked Indian corporate & M&A precedents, benchmark deal percentiles, and generate genuine Microsoft Word Track-Changes (.docx) redlines with lawyer margin rationale comments."
      />

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList aria-label="Firm knowledge studio tabs">
          <TabsTrigger value="clauses">
            <BookMarked className="mr-1.5 h-4 w-4" />
            Clause bank &amp; deal miner
          </TabsTrigger>
          <TabsTrigger value="precedents">
            <Library className="mr-1.5 h-4 w-4" />
            26 corporate &amp; M&amp;A precedents
          </TabsTrigger>
          <TabsTrigger value="redliner">
            <FileCode2 className="mr-1.5 h-4 w-4" />
            Native OOXML Word redliner
          </TabsTrigger>
          <TabsTrigger value="benchmarks">
            <BarChart3 className="mr-1.5 h-4 w-4" />
            Market standards benchmarks
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: CLAUSE BANK & DEAL MINER */}
        <TabsContent value="clauses" className="flex flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-8">
              <Card boxed>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Approved firm clause bank ({clauses.length})</CardTitle>
                      <CardDescription>
                        Filter by category, party stance, and preferred, fallback, or walk-away negotiation tier.
                      </CardDescription>
                    </div>
                    {canEditKnowledge ? (
                      <Button
                        type="button"
                        size="sm"
                        aria-pressed={showAddClause}
                        onClick={() => setShowAddClause((p) => !p)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add approved clause
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>

                {showAddClause ? (
                  <CardContent className="flex flex-col gap-3 border-b border-[var(--color-line)] bg-[var(--color-bg-2)]">
                    <div className="grid gap-2 md:grid-cols-3">
                      <div className="flex flex-col gap-1">
                        <Input
                          aria-label="New clause title"
                          aria-invalid={Boolean(clauseFieldErrors.title)}
                          placeholder="Buyer Preferred 35% Indemnity Cap"
                          value={newClauseTitle}
                          onChange={(e) => {
                            setNewClauseTitle(e.target.value);
                            setClauseFieldErrors((prev) => {
                              if (!prev.title) return prev;
                              const next = { ...prev };
                              delete next.title;
                              return next;
                            });
                          }}
                          data-testid="clause-title-input"
                        />
                        {clauseFieldErrors.title ? (
                          <p
                            className="text-xs text-[var(--color-danger-text)]"
                            data-testid="clause-title-error"
                          >
                            {clauseFieldErrors.title}
                          </p>
                        ) : null}
                      </div>
                      <select
                        aria-label="New clause stance"
                        className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                        value={newClauseStance}
                        onChange={(e) => setNewClauseStance(e.target.value as PartyStance)}
                      >
                        <option value="buyer">Buyer</option>
                        <option value="seller">Seller</option>
                        <option value="customer">Customer</option>
                        <option value="vendor">Vendor</option>
                        <option value="tenant">Tenant</option>
                        <option value="landlord">Landlord</option>
                        <option value="neutral">Neutral</option>
                      </select>
                      <select
                        aria-label="New clause tier"
                        className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                        value={newClauseTier}
                        onChange={(e) => setNewClauseTier(e.target.value as ClauseTier)}
                      >
                        <option value="preferred">Preferred Position</option>
                        <option value="fallback_1">Fallback 1</option>
                        <option value="fallback_2">Fallback 2</option>
                        <option value="walk_away">Walk-Away Floor</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Input
                        aria-label="New clause category"
                        aria-invalid={Boolean(clauseFieldErrors.category)}
                        placeholder="indemnification / limitation_of_liability / dispute_resolution"
                        value={newClauseCat}
                        onChange={(e) => {
                          setNewClauseCat(e.target.value);
                          setClauseFieldErrors((prev) => {
                            if (!prev.category) return prev;
                            const next = { ...prev };
                            delete next.category;
                            return next;
                          });
                        }}
                        data-testid="clause-category-input"
                      />
                      {clauseFieldErrors.category ? (
                        <p
                          className="text-xs text-[var(--color-danger-text)]"
                          data-testid="clause-category-error"
                        >
                          {clauseFieldErrors.category}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-1">
                      <Textarea
                        aria-label="New clause text"
                        aria-invalid={Boolean(clauseFieldErrors.clauseText)}
                        placeholder="Operative legal text..."
                        value={newClauseText}
                        onChange={(e) => {
                          setNewClauseText(e.target.value);
                          setClauseFieldErrors((prev) => {
                            if (!prev.clauseText) return prev;
                            const next = { ...prev };
                            delete next.clauseText;
                            return next;
                          });
                        }}
                        data-testid="clause-text-input"
                      />
                      {clauseFieldErrors.clauseText ? (
                        <p
                          className="text-xs text-[var(--color-danger-text)]"
                          data-testid="clause-text-error"
                        >
                          {clauseFieldErrors.clauseText}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-1">
                      <Input
                        aria-label="Practice note"
                        aria-invalid={Boolean(clauseFieldErrors.practiceNote)}
                        placeholder="Attorney practice guidance & statutory carve-out note..."
                        value={newClauseNote}
                        onChange={(e) => {
                          setNewClauseNote(e.target.value);
                          setClauseFieldErrors((prev) => {
                            if (!prev.practiceNote) return prev;
                            const next = { ...prev };
                            delete next.practiceNote;
                            return next;
                          });
                        }}
                        data-testid="clause-practice-note-input"
                      />
                      {clauseFieldErrors.practiceNote ? (
                        <p
                          className="text-xs text-[var(--color-danger-text)]"
                          data-testid="clause-practice-note-error"
                        >
                          {clauseFieldErrors.practiceNote}
                        </p>
                      ) : null}
                    </div>
                    {Object.keys(clauseFieldErrors).length > 0 ? (
                      <p
                        role="alert"
                        data-testid="clause-form-error"
                        className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
                      >
                        {Object.values(clauseFieldErrors)[0]}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setShowAddClause(false);
                          setClauseFieldErrors({});
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        disabled={createClauseMut.isPending}
                        data-testid="clause-save-btn"
                        onClick={() => {
                          const errs: Record<string, string> = {};
                          const titleErr = meaningfulTextError(newClauseTitle, "Clause name", {
                            required: true,
                            minLength: 3,
                            maxLength: 255,
                            allowMultiline: false,
                          });
                          if (titleErr) errs.title = titleErr;
                          const catErr = meaningfulTextError(newClauseCat, "Clause category", {
                            required: true,
                            minLength: 2,
                            maxLength: 80,
                            allowMultiline: false,
                          });
                          if (catErr) errs.category = catErr;
                          const textErr = meaningfulTextError(
                            newClauseText,
                            "Operative legal text",
                            {
                              required: true,
                              minLength: 10,
                              maxLength: 50000,
                              allowMultiline: true,
                            },
                          );
                          if (textErr) errs.clauseText = textErr;
                          if (newClauseNote.trim()) {
                            const noteErr = meaningfulTextError(
                              newClauseNote,
                              "Attorney practice guidance",
                              {
                                required: false,
                                minLength: 3,
                                maxLength: 5000,
                                allowMultiline: true,
                              },
                            );
                            if (noteErr) errs.practiceNote = noteErr;
                          }
                          setClauseFieldErrors(errs);
                          if (Object.keys(errs).length > 0) return;
                          createClauseMut.mutate();
                        }}
                      >
                        Save clause
                      </Button>
                    </div>
                  </CardContent>
                ) : null}

                <CardContent className="flex flex-col gap-3">
                  <div className="grid gap-2 md:grid-cols-4">
                    <Input
                      aria-label="Search clauses"
                      placeholder="Search clauses..."
                      value={clauseSearch}
                      onChange={(e) => {
                        setClauseSearch(e.target.value);
                        setUrlParams({ q: e.target.value });
                      }}
                    />
                    <select
                      aria-label="Filter category"
                      className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                      value={filterCategory}
                      onChange={(e) => setFilterCategory(e.target.value)}
                    >
                      <option value="">All categories</option>
                      <option value="indemnification">Indemnification</option>
                      <option value="limitation_of_liability">Limitation of liability</option>
                      <option value="dispute_resolution">Dispute resolution</option>
                      <option value="termination">Termination</option>
                      <option value="data_protection">Data protection (DPDP)</option>
                      <option value="confidentiality">Confidentiality</option>
                    </select>
                    <select
                      aria-label="Filter stance"
                      className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                      value={filterStance}
                      onChange={(e) => setFilterStance(e.target.value)}
                    >
                      <option value="">All stances</option>
                      <option value="buyer">Buyer</option>
                      <option value="seller">Seller</option>
                      <option value="customer">Customer</option>
                      <option value="vendor">Vendor</option>
                      <option value="neutral">Neutral</option>
                    </select>
                    <select
                      aria-label="Filter tier"
                      className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                      value={filterTier}
                      onChange={(e) => setFilterTier(e.target.value)}
                    >
                      <option value="">All tiers</option>
                      <option value="preferred">Preferred</option>
                      <option value="fallback_1">Fallback 1</option>
                      <option value="fallback_2">Fallback 2</option>
                      <option value="walk_away">Walk-away</option>
                    </select>
                  </div>

                  {clausesQuery.isPending ? (
                    <Skeleton className="h-40 w-full" />
                  ) : clausesQuery.isError ? (
                    <QueryErrorState
                      title="Could not load firm clause bank"
                      error={clausesQuery.error}
                      onRetry={() => void clausesQuery.refetch()}
                    />
                  ) : clauses.length === 0 ? (
                    <EmptyState
                      icon={BookMarked}
                      title="No clauses in this filter"
                      description="Add an approved clause or paste an executed agreement into the Deal Clause Miner on the right."
                    />
                  ) : (
                    <div className="flex flex-col gap-3">
                      {clauses.map((cl) => (
                        <div
                          key={cl.id}
                          className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[var(--color-ink)]">
                              {cl.title}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone="brand">{cl.clause_category}</Badge>
                              <Badge tone="neutral">{cl.party_stance.toUpperCase()}</Badge>
                              <Badge
                                tone={
                                  cl.tier === "preferred"
                                    ? "success"
                                    : cl.tier === "walk_away"
                                      ? "warning"
                                      : "neutral"
                                }
                              >
                                {cl.tier.replace("_", " ").toUpperCase()}
                              </Badge>
                            </div>
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--color-ink-2)]">
                            {cl.clause_text}
                          </p>
                          <div className="flex items-center justify-between text-[11px] text-[var(--color-mute)]">
                            <span>{cl.practice_note ?? cl.jurisdiction}</span>
                            <span>Updated {formatLegalDate(cl.updated_at)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="flex flex-col gap-4 lg:col-span-4">
              <Card boxed>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Pickaxe className="h-4 w-4" />
                    Deal clause miner
                  </CardTitle>
                  <CardDescription>
                    Paste an executed agreement to auto-segment clauses, classify tiers, and harvest deal metrics into Market Standards.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <select
                    aria-label="Miner party stance"
                    className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                    value={minerStance}
                    onChange={(e) => setMinerStance(e.target.value as PartyStance)}
                  >
                    <option value="buyer">Mined as buyer position</option>
                    <option value="seller">Mined as seller position</option>
                    <option value="customer">Mined as customer position</option>
                    <option value="vendor">Mined as vendor position</option>
                    <option value="neutral">Mined as neutral precedent</option>
                  </select>
                  <Textarea
                    aria-label="Executed agreement text to mine"
                    rows={7}
                    placeholder="Paste executed SPA / SHA / MSA clauses here..."
                    value={minerText}
                    onChange={(e) => setMinerText(e.target.value)}
                  />
                  <Button
                    type="button"
                    disabled={!minerText.trim() || !canEditKnowledge || mineClausesMut.isPending}
                    onClick={() => mineClausesMut.mutate()}
                  >
                    <Sparkles className="h-4 w-4" />
                    Mine &amp; bank clauses
                  </Button>
                  {minerResultMsg ? (
                    <p className="text-xs font-medium text-[var(--color-success-700)]">{minerResultMsg}</p>
                  ) : null}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* TAB 2: 26 INDIAN CORPORATE & M&A PRECEDENTS */}
        <TabsContent value="precedents" className="flex flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="flex flex-col gap-3 lg:col-span-4">
              <Card boxed>
                <CardHeader>
                  <CardTitle>26 corporate &amp; M&amp;A precedents ({precedents.length})</CardTitle>
                  <CardDescription>
                    Companies Act 2013, FEMA, DPDP 2023 &amp; stamp duty checked
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5">
                  <Input
                    aria-label="Search 26 precedents"
                    placeholder="Search SHA, SPA, Slump Sale, DPDP DPA..."
                    value={precedentQuery}
                    onChange={(e) => {
                      setPrecedentQuery(e.target.value);
                      setUrlParams({ q: e.target.value });
                    }}
                  />
                  <div className="flex max-h-[540px] flex-col gap-1.5 overflow-y-auto">
                    {precedents.map((prec) => (
                      <button
                        key={prec.precedent_key}
                        type="button"
                        aria-pressed={selectedPrecedentKey === prec.precedent_key}
                        onClick={() => {
                          setSelectedPrecedentKey(prec.precedent_key);
                          setInstantiatedDraft(null);
                        }}
                        className={`flex flex-col gap-1 rounded-md border p-2.5 text-left transition ${
                          selectedPrecedentKey === prec.precedent_key
                            ? "border-[var(--color-ink)] bg-[var(--color-bg-2)]"
                            : "border-[var(--color-line)] hover:border-[var(--color-ink-3)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[var(--color-brand-700)]">
                            {prec.short_code}
                          </span>
                          <Badge tone="neutral">{prec.practice_group}</Badge>
                        </div>
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {prec.title}
                        </span>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="flex flex-col gap-4 lg:col-span-8">
              {precedentDetail ? (
                <Card boxed>
                  <CardHeader>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-xs font-semibold text-[var(--color-brand-700)]">
                          {precedentDetail.short_code} · {precedentDetail.practice_group}
                        </span>
                        <CardTitle as="h2" className="text-lg">
                          {precedentDetail.title}
                        </CardTitle>
                        <CardDescription>{precedentDetail.summary}</CardDescription>
                      </div>
                      <Badge tone="brand">
                        Stance: {precedentDetail.default_party_stance.toUpperCase()}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-4">
                    {/* 1-Click Instantiate into Draft */}
                    <div className="space-y-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <MatterPicker
                        id="precedent-matter-id"
                        label="Target Matter (optional)"
                        emptyOptionLabel="Auto-assign Drafting Workspace Matter"
                        value={precedentMatterId}
                        onChange={(id) => setPrecedentMatterId(id)}
                      />
                      <div className="grid gap-2 md:grid-cols-4">
                        <Input
                          aria-label="Party A name"
                          placeholder="Party A (Acquirer / Customer)"
                          value={partyAInput}
                          onChange={(e) => setPartyAInput(e.target.value)}
                        />
                        <Input
                          aria-label="Party B name"
                          placeholder="Party B (Target / Counterparty)"
                          value={partyBInput}
                          onChange={(e) => setPartyBInput(e.target.value)}
                        />
                        <Input
                          aria-label="Governing city"
                          placeholder="Mumbai / New Delhi / Bengaluru"
                          value={cityInput}
                          onChange={(e) => setCityInput(e.target.value)}
                        />
                        <Button
                          type="button"
                          disabled={!canCreateDraft || instantiateMut.isPending}
                          onClick={() => instantiateMut.mutate()}
                          data-testid="instantiate-precedent-btn"
                        >
                          <FileText className="h-4 w-4" />
                          Open in drafting
                        </Button>
                      </div>
                    </div>

                    {instantiatedDraft ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-3 py-2 text-xs text-[var(--color-success-700)]">
                        <span>
                          Instantiated <strong>{instantiatedDraft.title}</strong> ({instantiatedDraft.char_count.toLocaleString()} chars) into CaseOps Drafting Studio.
                        </span>
                        <Link
                          href={
                            internalAppHref(
                              `/app/matters/${encodeURIComponent(instantiatedDraft.matter_id)}/drafts/${encodeURIComponent(instantiatedDraft.draft_id)}`,
                            ) ?? "/app/drafting"
                          }
                          className="font-semibold text-[var(--color-brand-700)] underline"
                        >
                          Go to Drafting Studio
                        </Link>
                      </div>
                    ) : null}

                    {/* Stamp Duty & Statutory Checklist */}
                    <div className="rounded-md border border-[var(--color-line)] p-3 text-xs">
                      <div className="mb-1.5 font-semibold text-[var(--color-ink)]">
                        Stamp duty &amp; statutory compliance checklist
                      </div>
                      <p className="mb-2 text-[var(--color-mute)]">
                        <strong>Stamp duty:</strong> {precedentDetail.stamp_duty_summary}
                      </p>
                      <ul className="flex flex-col gap-1.5">
                        {precedentDetail.statutory_checklist.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-success-700)]" />
                            <span>
                              <strong>{item.statute_or_regulator}:</strong> {item.requirement}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Attorney Practice Notes */}
                    <div className="rounded-md border border-[var(--color-warning-300)] bg-[var(--color-warning-50)] p-3 text-xs text-[var(--color-warning-700)]">
                      <div className="mb-1 font-semibold">Attorney practice notes</div>
                      <ul className="list-disc space-y-1 pl-4">
                        {precedentDetail.attorney_practice_notes.map((note, i) => (
                          <li key={i}>{note}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Operative Clause Sections */}
                    <div className="flex flex-col gap-2.5">
                      {precedentDetail.sections.map((sec) => (
                        <div
                          key={sec.section_number}
                          className="rounded-md border border-[var(--color-line)] p-3 text-xs"
                        >
                          <div className="mb-1 font-semibold text-[var(--color-ink)]">
                            Clause {sec.section_number}. {sec.heading}
                          </div>
                          <p className="mb-1.5 leading-relaxed text-[var(--color-ink-2)]">
                            {sec.body}
                          </p>
                          <p className="italic text-[var(--color-mute)]">
                            Practice note: {sec.practice_note}
                          </p>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Skeleton className="h-80 w-full" />
              )}
            </div>
          </div>
        </TabsContent>

        {/* TAB 3: NATIVE OOXML WORD TRACK-CHANGES REDLINER & TABLE OF AUTHORITIES */}
        <TabsContent value="redliner" className="flex flex-col gap-6">
          <Card boxed>
            <CardHeader>
              <CardTitle>Native Microsoft Word OOXML playbook redliner</CardTitle>
              <CardDescription>
                Evaluates counterparty drafts against your party stance, renders live word-level redlines and margin rationale comments, and exports a genuine Word Track-Changes (.docx) file.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-3 md:grid-cols-4">
                <select
                  aria-label="Party stance for redline"
                  className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={redlineStance}
                  onChange={(e) => setRedlineStance(e.target.value as PartyStance)}
                >
                  <option value="buyer">Representing Buyer / Acquirer</option>
                  <option value="seller">Representing Seller / Promoter</option>
                  <option value="customer">Representing Enterprise Customer</option>
                  <option value="vendor">Representing SaaS / IT Vendor</option>
                  <option value="tenant">Representing Lessee / Tenant</option>
                  <option value="landlord">Representing Lessor / Landlord</option>
                </select>
                <select
                  aria-label="Contract type for redline"
                  className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={redlineContractType}
                  onChange={(e) => setRedlineContractType(e.target.value)}
                >
                  <option value="spa">Share Purchase Agreement (SPA)</option>
                  <option value="sha">Shareholders&apos; Agreement (SHA)</option>
                  <option value="msa">Enterprise MSA / SaaS</option>
                  <option value="lease">Commercial Lease Deed</option>
                  <option value="nda">Non-Disclosure Agreement (NDA)</option>
                </select>
                <div className="flex items-center md:col-span-2">
                  <input
                    aria-label="Upload counterparty docx"
                    type="file"
                    accept=".docx"
                    className="text-xs"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      try {
                        const b64 = await fileToBase64(f);
                        setUploadedDocxBase64(b64);
                        setUploadedDocxName(f.name);
                      } catch (err) {
                        toast.error(
                          apiErrorMessage(err, "Could not read uploaded .docx file."),
                        );
                      }
                    }}
                  />
                </div>
              </div>

              {uploadedDocxBase64 ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-brand-200)] bg-[var(--color-brand-50)] px-3 py-2 text-xs text-[var(--color-brand-800)]"
                  data-testid="docx-source-mode-banner"
                >
                  <span>
                    Using uploaded .docx:{" "}
                    <strong className="font-mono">{uploadedDocxName}</strong>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setUploadedDocxBase64(null)}
                  >
                    Switch to pasted text
                  </Button>
                </div>
              ) : null}

              <Textarea
                aria-label="Counterparty contract text"
                rows={7}
                value={redlineText}
                onChange={(e) => {
                  setRedlineText(e.target.value);
                  setUploadedDocxBase64(null);
                }}
              />

              <MatterPicker
                id="redline-matter-id"
                label="Target Matter (optional)"
                emptyOptionLabel="Auto-assign Drafting Workspace Matter"
                value={redlineMatterId}
                onChange={(id) => setRedlineMatterId(id)}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  disabled={!canEditKnowledge || runRedlineMut.isPending}
                  onClick={() => runRedlineMut.mutate()}
                  data-testid="run-ooxml-redline-btn"
                >
                  <Scale className="h-4 w-4" />
                  Run playbook &amp; build OOXML redline
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={runToaMut.isPending}
                  onClick={() => runToaMut.mutate()}
                >
                  <Gavel className="h-4 w-4" />
                  Generate table of authorities
                </Button>
                {redlineReport ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      downloadBase64Docx(
                        redlineReport.redlined_docx_base64,
                        `${redlineReport.filename.replace(/\.docx$/i, "")}_${redlineReport.party_stance}_track_changes.docx`,
                      )
                    }
                    data-testid="download-ooxml-docx-btn"
                  >
                    <Download className="h-4 w-4" />
                    Download native Word Track-Changes (.docx)
                  </Button>
                ) : null}
                {(uploadedDocxBase64 || redlineReport?.redlined_docx_base64) && canCreateDraft ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={importDocxMut.isPending}
                    onClick={() => importDocxMut.mutate()}
                    data-testid="import-docx-to-draft-btn"
                  >
                    Import .docx to Drafting Studio
                  </Button>
                ) : null}
              </div>

              {importedDraft ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-3 py-2 text-xs text-[var(--color-success-700)]"
                  data-testid="imported-docx-draft-banner"
                >
                  <span>
                    Imported <strong>{importedDraft.title}</strong> ({importedDraft.paragraph_count} paragraphs, {importedDraft.defined_terms.length} defined terms) into Draft {importedDraft.draft_id.slice(0, 8)}.
                  </span>
                  <Link
                    href={
                      internalAppHref(
                        `/app/matters/${encodeURIComponent(importedDraft.matter_id)}/drafts/${encodeURIComponent(importedDraft.draft_id)}`,
                      ) ?? "/app/drafting"
                    }
                    className="font-semibold text-[var(--color-brand-700)] underline"
                  >
                    Open imported draft in Drafting Studio
                  </Link>
                </div>
              ) : null}

              {redlineReport ? (
                <div className="flex flex-col gap-4" data-testid="ooxml-redline-preview">
                  {/* OOXML Round-Trip Verification Summary */}
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs">
                    <Badge tone="warning">
                      Risk score: {redlineReport.overall_risk_score}/100
                    </Badge>
                    <Badge tone="brand">
                      Deviations: {redlineReport.deviation_count} · Missing protections:{" "}
                      {redlineReport.missing_protection_count}
                    </Badge>
                    <Badge tone="success">
                      OOXML verified: {redlineReport.ooxml_inspection.insertion_count} insertions ·{" "}
                      {redlineReport.ooxml_inspection.deletion_count} deletions ·{" "}
                      {redlineReport.ooxml_inspection.comment_count} margin comments
                    </Badge>
                  </div>

                  {/* Live Word-Level Redlines + Right-Margin Lawyer Rationale Bubbles */}
                  <div className="flex flex-col gap-3">
                    {redlineReport.findings.map((finding) => (
                      <div
                        key={finding.finding_id}
                        className="grid gap-4 rounded-md border border-[var(--color-line)] p-4 lg:grid-cols-12"
                      >
                        <div className="flex flex-col gap-2 lg:col-span-8">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--color-ink)]">
                              {finding.rule_name}
                            </span>
                            <Badge
                              tone={
                                finding.status === "compliant"
                                  ? "success"
                                  : finding.severity === "critical" || finding.severity === "high"
                                    ? "warning"
                                    : "brand"
                              }
                            >
                              {finding.status.replace("_", " ").toUpperCase()}
                            </Badge>
                          </div>
                          <div className="rounded border border-[var(--color-line)] bg-white p-3 text-xs leading-relaxed">
                            {finding.word_diff.map((tok, idx) =>
                              tok.op === "delete" ? (
                                <del
                                  key={idx}
                                  className="rounded-xs bg-[var(--color-danger-50)] px-0.5 text-[var(--color-danger-700)] ring-1 ring-[var(--color-danger-200)] line-through"
                                >
                                  {tok.text}
                                </del>
                              ) : tok.op === "insert" ? (
                                <ins
                                  key={idx}
                                  className="rounded-xs bg-[var(--color-success-50)] px-0.5 font-medium text-[var(--color-success-700)] ring-1 ring-[var(--color-success-300)] underline"
                                >
                                  {tok.text}
                                </ins>
                              ) : (
                                <span key={idx}>{tok.text}</span>
                              ),
                            )}
                          </div>
                        </div>

                        {/* Right-Margin Rationale Comment Bubble */}
                        <div className="flex flex-col justify-between gap-2 rounded-md border border-[var(--color-warning-300)] bg-[var(--color-warning-50)] p-3 text-xs text-[var(--color-warning-700)] lg:col-span-4">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <MessageSquareWarning className="h-3.5 w-3.5" />
                            {finding.comment_id
                              ? `Word Comment #${finding.comment_id} · CaseOps Legal AI`
                              : "Playbook compliance note"}
                          </div>
                          <p className="leading-relaxed">{finding.negotiation_rationale}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {standaloneToa ? (
                <Card boxed>
                  <CardHeader>
                    <CardTitle>
                      Automatic table of authorities ({standaloneToa.total_authorities} cited)
                    </CardTitle>
                    <CardDescription>
                      Grouped into Supreme Court judgments, High Court / tribunal decisions, and statutes &amp; rules.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-4 text-xs md:grid-cols-3">
                    <div>
                      <h4 className="mb-1.5 font-semibold text-[var(--color-ink)]">
                        Supreme Court ({standaloneToa.supreme_court_cases.length})
                      </h4>
                      <ul className="space-y-1">
                        {standaloneToa.supreme_court_cases.map((a) => (
                          <li key={a.citation}>
                            <strong>{a.citation}</strong> — {a.pinpoints.join(", ")}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="mb-1.5 font-semibold text-[var(--color-ink)]">
                        High Courts &amp; tribunals ({standaloneToa.high_court_tribunal_cases.length})
                      </h4>
                      <ul className="space-y-1">
                        {standaloneToa.high_court_tribunal_cases.map((a) => (
                          <li key={a.citation}>
                            <strong>{a.citation}</strong> — {a.pinpoints.join(", ")}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="mb-1.5 font-semibold text-[var(--color-ink)]">
                        Statutes &amp; rules ({standaloneToa.statutes_and_rules.length})
                      </h4>
                      <ul className="space-y-1">
                        {standaloneToa.statutes_and_rules.map((a) => (
                          <li key={a.citation}>
                            <strong>{a.citation}</strong> — {a.pinpoints.join(", ")}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: MARKET STANDARDS DEAL-TERM BENCHMARKS */}
        <TabsContent value="benchmarks" className="flex flex-col gap-6">
          <Card boxed>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Indian deal-term market standards &amp; percentiles</CardTitle>
                  <CardDescription>
                    Calibrated p25 / p50 (market median) / p75 / p90 benchmarks combining Indian corporate deal norms with your firm&apos;s Clause Bank &amp; Vault matrices
                    {benchmarks ? ` · As of ${formatLegalDate(benchmarks.as_of_date)}` : ""}.
                  </CardDescription>
                </div>
                <select
                  aria-label="Benchmark contract cohort"
                  className="h-9 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={benchmarkTypeKey}
                  onChange={(e) => setBenchmarkTypeKey(e.target.value)}
                >
                  <option value="all">All M&amp;A &amp; commercial cohorts</option>
                  <option value="spa">M&amp;A Share Purchase (SPA)</option>
                  <option value="msa">Enterprise MSA &amp; SaaS</option>
                </select>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              {benchmarksQuery.isPending ? (
                <Skeleton className="h-56 w-full" />
              ) : benchmarks ? (
                <>
                  <div className="grid gap-4 md:grid-cols-2">
                    {benchmarks.numeric_benchmarks.map((m) => {
                      const maxScale = Math.max(m.p90 * 1.15, 1);
                      const leftPct = Math.min(85, Math.round((m.p25 / maxScale) * 100));
                      const widthPct = Math.max(
                        10,
                        Math.min(100 - leftPct, Math.round(((m.p75 - m.p25) / maxScale) * 100)),
                      );
                      const medianPct = Math.min(96, Math.round((m.p50_median / maxScale) * 100));
                      return (
                        <div
                          key={m.metric_key}
                          className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] p-3.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[var(--color-ink)]">
                              {m.metric_label}
                            </span>
                            <Badge tone="brand">
                              Median (p50): {m.p50_median} {m.unit}
                            </Badge>
                          </div>

                          {/* Visual Percentile Band Bar */}
                          <div className="relative h-3 w-full rounded-full bg-[var(--color-bg-2)]">
                            <div
                              className="absolute top-0 h-3 rounded-full bg-[var(--color-brand-100)]"
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            />
                            <div
                              className="absolute top-0 h-3 w-1 rounded bg-[var(--color-brand-700)]"
                              style={{ left: `${medianPct}%` }}
                            />
                          </div>

                          <div className="flex justify-between font-mono text-[11px] text-[var(--color-mute)]">
                            <span>p25: {m.p25}</span>
                            <span>p50: {m.p50_median}</span>
                            <span>p75: {m.p75}</span>
                            <span>p90: {m.p90}</span>
                          </div>
                          <div className="flex flex-wrap justify-between gap-1 pt-1 text-[11px]">
                            <span className="text-[var(--color-success-700)]">
                              <strong>Market standard:</strong> {m.market_standard_band}
                            </span>
                            <span className="text-[var(--color-warning-700)]">
                              <strong>Off-market:</strong> {m.off_market_threshold}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--color-mute)]">
                            {m.rating_guidance}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid gap-4 md:grid-cols-3">
                    {benchmarks.categorical_benchmarks.map((cat) => (
                      <div
                        key={cat.metric_key}
                        className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] p-3.5 text-xs"
                      >
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {cat.metric_label}
                        </span>
                        {cat.distribution.map((item) => (
                          <div key={item.label} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between">
                              <span>{item.label}</span>
                              <span className="font-mono font-semibold">{item.percentage}%</span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-[var(--color-bg-2)]">
                              <div
                                className="h-2 rounded-full bg-[var(--color-ink)]"
                                style={{ width: `${Math.min(100, item.percentage)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
