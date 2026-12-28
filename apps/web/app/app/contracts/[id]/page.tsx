"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  FileText,
  Gavel,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Scale,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  ContractCommercialEditor,
  type ContractLinkedMatter,
  type ContractOwnerOption,
} from "@/components/app/ContractCommercialEditor";
import { ContractMetadataEditor } from "@/components/app/ContractMetadataEditor";
import { ContractObligationEntry } from "@/components/app/ContractObligationEntry";
import { ContractTermEntry } from "@/components/app/ContractTermEntry";
import { TenantPlaybookManager } from "@/components/app/TenantPlaybookManager";
import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import {
  enqueueContractClausesJob,
  enqueueContractObligationsJob,
  enqueueContractPlaybookCompareJob,
} from "@/lib/api/ai-jobs";
import { apiErrorMessage } from "@/lib/api/config";
import { replaceContractAttachment } from "@/lib/api/contracts";
import { restoreContract } from "@/lib/api/endpoints-contracts";
import {
  CONTRACT_ATTACHMENT_ROLE_OPTIONS,
  acceptContractTermSuggestion,
  compareContractAgainstTenantPlaybook,
  comparePlaybook,
  createContractLegalReference,
  extractContractClauses,
  extractContractClausesByParty,
  extractContractObligations,
  listTenantContractPlaybooks,
  fetchContractAttachmentRedline,
  fetchContractWorkspace,
  installDefaultPlaybook,
  rejectContractTermSuggestion,
  type ContractRedlineChange,
  type PartyClauseAmbiguousItem,
  type PartyClauseExtractionResult,
  type PartyClauseItem,
  type PlaybookFinding,
  type TenantPlaybookCompareResult,
  type TenantPlaybookRecord,
  updateContractAttachmentMetadata,
  updateContractLegalReference,
  uploadContractAttachment,
} from "@/lib/api/endpoints";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import type {
  ContractAttachmentRole,
  ContractLegalReferenceRecord,
  ContractObligationRecord,
  ContractTermSuggestionRecord,
  ContractTypeKey,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, formatLegalDateTime, isCalendarDate } from "@/lib/dates";
import { codeLabel, CONTRACT_TYPE_LABELS, enumLabel } from "@/lib/display-labels";

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

function sortObligationsByPriority(
  obligations: ContractObligationRecord[],
): ContractObligationRecord[] {
  return [...obligations].sort((a, b) => {
    const pDiff = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
    if (pDiff !== 0) return pDiff;
    if (a.due_on && b.due_on) {
      const dueDiff = a.due_on.localeCompare(b.due_on);
      if (dueDiff !== 0) return dueDiff;
    } else if (a.due_on !== b.due_on) {
      return a.due_on ? -1 : 1;
    }
    return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  });
}

function sortPlaybookRulesBySeverity<T extends { id: string; severity: string }>(
  rules: T[],
): T[] {
  return rules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => {
      const sDiff =
        (SEVERITY_RANK[a.rule.severity] ?? 1) - (SEVERITY_RANK[b.rule.severity] ?? 1);
      return sDiff !== 0 ? sDiff : a.index - b.index;
    })
    .map(({ rule }) => rule);
}

type Workspace = {
  contract: {
    id: string;
    contract_code: string;
    title: string;
    contract_type: string;
    contract_type_key: ContractTypeKey | null;
    contract_type_notes: string | null;
    counterparty_name: string | null;
    status: string;
    effective_on: string | null;
    expires_on: string | null;
    renewal_on: string | null;
    auto_renewal: boolean;
    jurisdiction: string | null;
    summary: string | null;
    currency: string;
    total_value_minor: number | null;
    owner_membership_id: string | null;
    linked_matter_id: string | null;
    previous_status?: string | null;
    archived_at?: string | null;
    is_archived?: boolean;
    updated_at: string;
  };
  owner?: ContractOwnerOption | null;
  available_owners?: ContractOwnerOption[];
  linked_matter?: ContractLinkedMatter | null;
  attachments: Array<{
    id: string;
    original_filename: string;
    content_type: string | null;
    size_bytes: number;
    processing_status: string;
    attachment_role: ContractAttachmentRole | null;
    parent_attachment_id: string | null;
    document_date: string | null;
    notes: string | null;
    created_at: string;
  }>;
  clauses: Array<{
    id: string;
    title: string;
    clause_type: string;
    clause_text: string;
    risk_level: string;
    notes: string | null;
    created_at: string;
  }>;
  obligations: ContractObligationRecord[];
  playbook_rules: Array<{
    id: string;
    rule_name: string;
    clause_type: string;
    expected_position: string;
    severity: string;
  }>;
  legal_references: ContractLegalReferenceRecord[];
  term_suggestions: ContractTermSuggestionRecord[];
  activity?: Array<{
    id: string;
    contract_id: string;
    actor_membership_id: string | null;
    actor_name: string | null;
    event_type: string;
    title: string;
    detail: string | null;
    created_at: string;
  }>;
};

type WorkspaceAttachment = Workspace["attachments"][number];

export default function ContractDetailPage() {
  const params = useParams<{ id: string }>();
  const contractId = params.id;
  const queryClient = useQueryClient();
  const canEdit = useCapability("contracts:edit");
  const canManageRules = useCapability("contracts:manage_rules");
  const canUpload = useCapability("documents:upload");
  const canGenerateAI = useCapability("ai:generate");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const replaceFileInput = useRef<HTMLInputElement | null>(null);
  const replaceTargetRef = useRef<WorkspaceAttachment | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<WorkspaceAttachment | null>(null);
  const [pendingReplaceFile, setPendingReplaceFile] = useState<File | null>(null);
  const [playbookFindings, setPlaybookFindings] = useState<PlaybookFinding[] | null>(
    null,
  );
  const [redlineAttachmentId, setRedlineAttachmentId] = useState<string | null>(null);
  const [termEditor, setTermEditor] = useState<ContractTermSuggestionRecord | null>(null);
  const editingTerm = termEditor?.contract_id === contractId ? termEditor : null;
  const [obligationEditor, setObligationEditor] = useState<ContractObligationRecord | null>(null);
  const editingObligation =
    obligationEditor?.contract_id === contractId ? obligationEditor : null;
  const [legalReferenceDraft, setLegalReferenceDraft] = useState({
    act_name: "",
    section_label: "",
    clause_label: "",
    evidence_attachment_id: "__none",
    evidence_quote: "",
  });
  // ADP-13: party-perspective clause extraction (stateless per-call;
  // the result is held in component state so the user can flip
  // perspective without re-uploading).
  const [partyDraft, setPartyDraft] = useState({
    first: "",
    second: "",
    firstAliases: "",
    secondAliases: "",
    represented: "first" as "first" | "second",
  });
  const [partyResult, setPartyResult] = useState<PartyClauseExtractionResult | null>(
    null,
  );
  // ADP-14: tenant playbook compare panel state.
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [expandedAttachmentMetadataIds, setExpandedAttachmentMetadataIds] =
    useState<Record<string, boolean>>({});
  const [selectedTenantPlaybookId, setSelectedTenantPlaybookId] =
    useState<string>("__none");
  const [tenantPlaybookCompareResult, setTenantPlaybookCompareResult] =
    useState<TenantPlaybookCompareResult | null>(null);

  const workspaceQuery = useQuery({
    queryKey: ["contracts", contractId, "workspace"],
    queryFn: async () => (await fetchContractWorkspace(contractId)) as Workspace,
    refetchInterval: (q) => {
      const atts = q.state.data?.attachments ?? [];
      return atts.some(
        (att) =>
          att.processing_status === "pending" ||
          att.processing_status === "processing",
      )
        ? 4_000
        : false;
    },
  });

  const invalidateWorkspace = () =>
    queryClient.invalidateQueries({ queryKey: ["contracts", contractId, "workspace"] });

  const createLegalReferenceMutation = useMutation({
    mutationFn: () =>
      createContractLegalReference({
        contractId,
        act_name: legalReferenceDraft.act_name.trim(),
        section_label: legalReferenceDraft.section_label.trim() || null,
        clause_label: legalReferenceDraft.clause_label.trim() || null,
        evidence_attachment_id:
          legalReferenceDraft.evidence_attachment_id === "__none"
            ? null
            : legalReferenceDraft.evidence_attachment_id,
        evidence_quote: legalReferenceDraft.evidence_quote.trim() || null,
        source: "manual",
        status: "accepted",
      }),
    onSuccess: async () => {
      await invalidateWorkspace();
      setLegalReferenceDraft({
        act_name: "",
        section_label: "",
        clause_label: "",
        evidence_attachment_id: "__none",
        evidence_quote: "",
      });
      toast.success("Legal reference saved.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not save legal reference.")),
  });

  const updateLegalReferenceMutation = useMutation({
    mutationFn: (input: { referenceId: string; status: "accepted" | "rejected" }) =>
      updateContractLegalReference({
        contractId,
        referenceId: input.referenceId,
        status: input.status,
      }),
    onSuccess: async () => {
      await invalidateWorkspace();
      toast.success("Legal reference review saved.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not review legal reference.")),
  });

  const acceptTermSuggestionMutation = useMutation({
    mutationFn: ({ suggestionId, version }: { suggestionId: string; version: string }) =>
      acceptContractTermSuggestion({ contractId, suggestionId, expected_updated_at: version }),
    onSuccess: async () => {
      await invalidateWorkspace();
      toast.success("Term suggestion accepted.");
    },
    onError: async (err) => {
      toast.error(apiErrorMessage(err, "Could not accept term suggestion."));
      await invalidateWorkspace();
    },
  });

  const rejectTermSuggestionMutation = useMutation({
    mutationFn: ({ suggestionId, version }: { suggestionId: string; version: string }) =>
      rejectContractTermSuggestion({ contractId, suggestionId, expected_updated_at: version }),
    onSuccess: async () => {
      await invalidateWorkspace();
      toast.success("Term suggestion rejected.");
    },
    onError: async (err) => {
      toast.error(apiErrorMessage(err, "Could not reject term suggestion."));
      await invalidateWorkspace();
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadContractAttachment({ contractId, file }),
    onSuccess: async () => {
      await invalidateWorkspace();
      toast.success("Document uploaded — processing will begin shortly.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not upload the file.")),
    onSettled: () => {
      if (fileInput.current) fileInput.current.value = "";
    },
  });

  const replaceAttachmentMutation = useMutation({
    mutationFn: ({ attachmentId, file }: { attachmentId: string; file: File }) =>
      replaceContractAttachment({ contractId, attachmentId, file }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["contracts", contractId] });
      setReplaceTarget(null);
      setPendingReplaceFile(null);
      if (replaceFileInput.current) replaceFileInput.current.value = "";
      toast.success("Document replaced — processing will begin shortly.");
    },
  });

  const clausesIsMocked =
    typeof extractContractClauses === "function" && "mock" in extractContractClauses;
  const obligationsIsMocked =
    typeof extractContractObligations === "function" && "mock" in extractContractObligations;
  const playbookIsMocked =
    typeof comparePlaybook === "function" && "mock" in comparePlaybook;

  const clausesJob = useAsyncAiJob<{ inserted?: number }>({
    kind: "contract_clauses_extract",
    resourceId: contractId,
    enabled: Boolean(contractId && !clausesIsMocked),
    autoResume: true,
    onCompleted: async (summary) => {
      await invalidateWorkspace();
      const inserted = Number(summary?.inserted ?? 0);
      toast.success(
        `Extracted ${inserted} clause${inserted === 1 ? "" : "s"} successfully.`,
      );
    },
    onFailed: (err) => toast.error(err.message),
  });

  const obligationsJob = useAsyncAiJob<{ inserted?: number }>({
    kind: "contract_obligations_extract",
    resourceId: contractId,
    enabled: Boolean(contractId && !obligationsIsMocked),
    autoResume: true,
    onCompleted: async (summary) => {
      await invalidateWorkspace();
      const inserted = Number(summary?.inserted ?? 0);
      toast.success(
        `Extracted ${inserted} obligation${inserted === 1 ? "" : "s"}.`,
      );
    },
    onFailed: (err) => toast.error(err.message),
  });

  const playbookJob = useAsyncAiJob<{ findings?: PlaybookFinding[] }>({
    kind: "contract_playbook_compare",
    resourceId: contractId,
    enabled: Boolean(contractId && !playbookIsMocked),
    autoResume: true,
    onCompleted: (result) => {
      const findings = Array.isArray(result?.findings) ? result.findings : [];
      setPlaybookFindings(findings);
      toast.success(`Playbook comparison done (${findings.length} findings).`);
    },
    onFailed: (err) => toast.error(err.message),
  });

  const extractClauses = useMutation({
    mutationFn: () => extractContractClauses({ contractId }),
    onSuccess: async (summary) => {
      await invalidateWorkspace();
      toast.success(
        `Extracted ${summary.inserted} clause${summary.inserted === 1 ? "" : "s"} successfully.`,
      );
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not extract clauses.")),
  });

  const triggerExtractClauses = () => {
    if (clausesIsMocked) {
      extractClauses.mutate();
      return;
    }
    void clausesJob.start(() => enqueueContractClausesJob({ contractId }), {
      resourceId: contractId,
    });
  };

  const splitAliases = (raw: string): string[] =>
    raw
      .split(/[,\n]/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

  const extractPartyClauses = useMutation({
    mutationFn: () =>
      extractContractClausesByParty({
        contractId,
        firstPartyName: partyDraft.first.trim(),
        secondPartyName: partyDraft.second.trim(),
        firstPartyAliases: splitAliases(partyDraft.firstAliases),
        secondPartyAliases: splitAliases(partyDraft.secondAliases),
        representedParty: partyDraft.represented,
      }),
    onSuccess: (result) => {
      setPartyResult(result);
      const total =
        result.represented_items.length +
        result.counterparty_items.length +
        result.ambiguous_items.length;
      const dropped = result.dropped_source_unverified_count;
      toast.success(
        `Extracted ${total} party-perspective item${total === 1 ? "" : "s"}` +
          (dropped > 0
            ? ` (${dropped} dropped — no verifiable source).`
            : "."),
      );
    },
    onError: (err) =>
      toast.error(
        apiErrorMessage(err, "Could not extract party-perspective clauses."),
      ),
  });

  const extractObligations = useMutation({
    mutationFn: () => extractContractObligations({ contractId }),
    onSuccess: async (summary) => {
      await invalidateWorkspace();
      toast.success(
        `Extracted ${summary.inserted} obligation${summary.inserted === 1 ? "" : "s"}.`,
      );
    },
    onError: (err) =>
      toast.error(
        apiErrorMessage(err, "Could not extract obligations."),
      ),
  });

  const triggerExtractObligations = () => {
    if (obligationsIsMocked) {
      extractObligations.mutate();
      return;
    }
    void obligationsJob.start(() => enqueueContractObligationsJob({ contractId }), {
      resourceId: contractId,
    });
  };

  const installPlaybook = useMutation({
    mutationFn: () => installDefaultPlaybook({ contractId }),
    onSuccess: async (result) => {
      await invalidateWorkspace();
      toast.success(`Installed ${result.installed} default playbook rules.`);
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not install playbook.")),
  });

  const tenantPlaybooksQuery = useQuery({
    queryKey: ["contracts", "tenant-playbooks"],
    queryFn: async () => (await listTenantContractPlaybooks()) as TenantPlaybookRecord[],
  });

  const runTenantPlaybookCompare = useMutation({
    mutationFn: async () => {
      if (selectedTenantPlaybookId === "__none") {
        throw new Error("Select a tenant playbook first.");
      }
      return compareContractAgainstTenantPlaybook({
        contractId,
        playbookId: selectedTenantPlaybookId,
      });
    },
    onSuccess: (result) => {
      setTenantPlaybookCompareResult(result);
      toast.success(
        `Compared against ${result.playbook_name}: ${result.summary.matched} matched / ` +
          `${result.summary.deviation} deviation / ${result.summary.missing} missing / ` +
          `${result.summary.needs_review} needs review.`,
      );
    },
    onError: (err) =>
      toast.error(
        apiErrorMessage(err, "Could not run the tenant playbook comparison."),
      ),
  });

  const runPlaybookCompare = useMutation({
    mutationFn: () => comparePlaybook({ contractId }),
    onSuccess: (result) => {
      setPlaybookFindings(result.findings);
      toast.success(`Playbook comparison done (${result.findings.length} findings).`);
    },
    onError: (err) =>
      toast.error(
        apiErrorMessage(err, "Could not run the playbook comparison."),
      ),
  });

  const triggerPlaybookCompare = () => {
    if (playbookIsMocked) {
      runPlaybookCompare.mutate();
      return;
    }
    void playbookJob.start(() => enqueueContractPlaybookCompareJob({ contractId }), {
      resourceId: contractId,
    });
  };

  const redlineQuery = useQuery({
    queryKey: ["contracts", contractId, "redline", redlineAttachmentId],
    queryFn: async () => {
      if (!redlineAttachmentId) return null;
      return fetchContractAttachmentRedline({
        contractId,
        attachmentId: redlineAttachmentId,
      });
    },
    enabled: Boolean(redlineAttachmentId),
  });

  const restoreMutation = useMutation({
    mutationFn: () => restoreContract(contractId),
    onSuccess: async (restored) => {
      toast.success(`Restored contract to ${enumLabel(restored.status)}.`);
      await invalidateWorkspace();
      await queryClient.invalidateQueries({ queryKey: ["contracts"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not restore contract."));
    },
  });

  if (workspaceQuery.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (workspaceQuery.isError) {
    return (
      <QueryErrorState
        title="Could not load this contract"
        error={workspaceQuery.error}
        onRetry={workspaceQuery.refetch}
      />
    );
  }
  const workspace = workspaceQuery.data;
  if (!workspace) return null;
  const {
    contract,
    attachments,
    clauses,
    obligations,
    playbook_rules,
    legal_references = [],
    term_suggestions = [],
  } = workspace;
  const attachmentGroups = groupAttachmentsByRole(attachments);
  const sortedObligations = sortObligationsByPriority(obligations);
  const sortedPlaybookRules = sortPlaybookRulesBySeverity(playbook_rules);
  const activeTenantPlaybooks = (tenantPlaybooksQuery.data ?? []).filter((pb) => !pb.is_archived);
  const matchingTypeTenantPlaybooks = contract.contract_type_key
    ? activeTenantPlaybooks.filter((pb) => pb.contract_type_key === contract.contract_type_key)
    : [];
  const universalTenantPlaybooks = activeTenantPlaybooks.filter((pb) => !pb.contract_type_key);
  const applicableTenantPlaybooks = [
    ...matchingTypeTenantPlaybooks,
    ...universalTenantPlaybooks,
  ];
  const otherTypeTenantPlaybooks = contract.contract_type_key
    ? activeTenantPlaybooks.filter(
        (pb) => pb.contract_type_key && pb.contract_type_key !== contract.contract_type_key,
      )
    : activeTenantPlaybooks.filter((pb) => Boolean(pb.contract_type_key));
  const formatPlaybookOptionLabel = (
    pb: TenantPlaybookRecord,
    opts?: { markOtherType?: boolean },
  ) => {
    const rulesPart =
      pb.active_rule_count === 0
        ? "no active rules"
        : `${pb.active_rule_count} active rule${pb.active_rule_count === 1 ? "" : "s"}`;
    if (!pb.contract_type_key) {
      return `${pb.name} (${rulesPart})`;
    }
    const typeLabel = codeLabel(pb.contract_type_key, CONTRACT_TYPE_LABELS);
    return opts?.markOtherType
      ? `${pb.name} · ${typeLabel} (other type, ${rulesPart})`
      : `${pb.name} · ${typeLabel} (${rulesPart})`;
  };
  const canEditDetails = canEdit;
  const activity = workspace.activity ?? [];
  const isArchived = Boolean(contract.is_archived || contract.status === "terminated");

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (selected) uploadMutation.mutate(selected);
  };

  const handleReplaceFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    const target = replaceTargetRef.current;
    if (selected && target) {
      setReplaceTarget(target);
      setPendingReplaceFile(selected);
    }
  };

  const triggerReplaceUpload = (attachment: WorkspaceAttachment) => {
    replaceTargetRef.current = attachment;
    if (replaceFileInput.current) {
      replaceFileInput.current.value = "";
      replaceFileInput.current.click();
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/app/contracts"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        ← Back to contracts
      </Link>

      <Card>
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 break-words">
              <div className="text-xs text-[var(--color-mute)]">
                {contract.contract_code} · {codeLabel(contract.contract_type, CONTRACT_TYPE_LABELS)}
              </div>
              <CardTitle as="h1" className="text-lg">
                {contract.title}
              </CardTitle>
              <CardDescription>
                {contract.counterparty_name
                  ? `with ${contract.counterparty_name}`
                  : "No counterparty recorded"}
                {contract.effective_on
                  ? ` · effective ${formatLegalDate(contract.effective_on)}`
                  : ""}
                {contract.expires_on ? ` · expires ${formatLegalDate(contract.expires_on)}` : ""}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isArchived ? <Badge>Archived</Badge> : null}
              <StatusBadge status={contract.status} />
            </div>
          </div>
        </CardHeader>
        {contract.summary ? (
          <CardContent>
            <p className="text-sm leading-relaxed text-[var(--color-ink-2)]">
              {contract.summary}
            </p>
          </CardContent>
        ) : null}
      </Card>

      {isArchived ? (
        <div
          role="status"
          data-testid="contract-archived-banner"
          className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <Archive className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
            <div className="text-sm text-[var(--color-ink-2)]">
              <p className="font-semibold text-[var(--color-ink)]">
                This terminated contract is archived.
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-mute)]">
                All documents, clauses, obligations, redlines, and history remain preserved. Nothing has been permanently deleted.
              </p>
            </div>
          </div>
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 self-start sm:self-center"
              data-testid="contract-restore-button"
              disabled={restoreMutation.isPending}
              onClick={() => restoreMutation.mutate()}
            >
              {restoreMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RotateCcw className="h-4 w-4" aria-hidden />
              )}
              <span>{restoreMutation.isPending ? "Restoring…" : "Restore contract"}</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="flex h-auto w-full min-w-0 flex-wrap justify-start gap-1">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="attachments">
            Attachments ({attachments.length})
          </TabsTrigger>
          <TabsTrigger value="clauses">Clauses ({clauses.length})</TabsTrigger>
          <TabsTrigger value="obligations">
            Obligations ({obligations.length})
          </TabsTrigger>
          <TabsTrigger value="terms">
            Terms
          </TabsTrigger>
          <TabsTrigger value="legal">
            Legal refs ({legal_references.length})
          </TabsTrigger>
          <TabsTrigger value="playbook">
            Playbook ({playbook_rules.length})
          </TabsTrigger>
          <TabsTrigger value="redline">Redline</TabsTrigger>
          <TabsTrigger value="history" data-testid="contract-tab-history">
            History ({activity.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <Card>
            <CardContent className="grid min-w-0 gap-6 py-6 xl:grid-cols-[1.1fr_0.9fr]">
              <ContractMetadataEditor contractId={contractId} contract={contract} canEdit={canEditDetails} onSaved={async () => {
                await invalidateWorkspace();
                await queryClient.invalidateQueries({ queryKey: ["contracts", "list"] });
              }} />

              <ContractCommercialEditor
                key={contract.id}
                contractId={contractId}
                contract={contract}
                owner={workspace.owner ?? null}
                availableOwners={workspace.available_owners ?? []}
                linkedMatter={workspace.linked_matter ?? null}
                canEdit={canEditDetails}
                onSaved={async () => {
                  await invalidateWorkspace();
                  await queryClient.invalidateQueries({ queryKey: ["contracts", "list"] });
                }}
              />

              <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
                <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                  Canonical terms
                </h2>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <TermStat label="Effective" value={contract.effective_on} />
                  <TermStat label="Expiry" value={contract.expires_on} />
                  <TermStat label="Renewal" value={contract.renewal_on} />
                  <TermStat
                    label="Auto-renewal"
                    value={contract.auto_renewal ? "Yes" : "No"}
                  />
                </dl>
                <p className="mt-3 text-xs leading-relaxed text-[var(--color-mute)]">
                  Suggested dates stay outside canonical fields until a reviewer
                  accepts them in the Terms tab.
                </p>
              </section>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="attachments">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle>Attachments</CardTitle>
                <CardDescription>
                  Contract PDFs, DOCX redlines, and addenda.
                </CardDescription>
              </div>
              {canUpload ? (
                <div>
                  <input
                    ref={fileInput}
                    type="file"
                    className="sr-only"
                    data-testid="contract-attachment-input"
                    accept=".pdf,.doc,.docx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                    onChange={handleFileChange}
                  />
                  <input
                    ref={replaceFileInput}
                    type="file"
                    className="sr-only"
                    data-testid="contract-attachment-replace-input"
                    accept=".pdf,.doc,.docx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                    onChange={handleReplaceFileChange}
                  />
                  <Button
                    size="sm"
                    disabled={uploadMutation.isPending}
                    onClick={() => fileInput.current?.click()}
                    data-testid="contract-attachment-upload"
                  >
                    {uploadMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                        Uploading…
                      </>
                    ) : (
                      <>
                        <Upload className="h-4 w-4" aria-hidden /> Upload
                      </>
                    )}
                  </Button>
                </div>
              ) : null}
            </CardHeader>
            <CardContent>
              {attachments.length === 0 ? (
                <EmptyState
                  icon={FileText}
                  title="No attachments yet"
                  description="Upload the contract PDF or DOCX to enable clause / obligation extraction and redline parsing."
                />
              ) : (
                <div className="flex flex-col gap-5">
                  {attachmentGroups.map((group) => (
                    <section
                      key={group.key}
                      aria-labelledby={`contract-attachment-group-${group.key}`}
                    >
                      <div className="flex items-center justify-between gap-3 border-b border-[var(--color-line-2)] pb-2">
                        <h3
                          id={`contract-attachment-group-${group.key}`}
                          className="text-sm font-semibold text-[var(--color-ink)]"
                        >
                          {group.label}
                        </h3>
                        <span className="text-xs tabular-nums text-[var(--color-mute)]">
                          {group.attachments.length}
                        </span>
                      </div>
                      <ul className="divide-y divide-[var(--color-line-2)]">
                  {group.attachments.map((a) => {
                    const metadataExpanded = Boolean(expandedAttachmentMetadataIds[a.id]);
                    return (
                      <li
                        key={a.id}
                        className="flex flex-col gap-3 py-3"
                      >
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                          <div className="flex min-w-0 items-start gap-2">
                            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                            <div className="min-w-0">
                              <div className="break-words text-sm font-medium text-[var(--color-ink)]">
                                {a.original_filename}
                              </div>
                              <div
                                className="mt-1 flex flex-wrap items-center gap-1.5"
                                data-testid={`contract-attachment-metadata-summary-${a.id}`}
                              >
                                <Badge tone="brand">
                                  {formatAttachmentRole(a.attachment_role ?? "unclassified")}
                                </Badge>
                                {a.document_date ? (
                                  <Badge tone="neutral">
                                    {isCalendarDate(a.document_date)
                                      ? formatLegalDate(a.document_date)
                                      : a.document_date}
                                  </Badge>
                                ) : null}
                                {a.parent_attachment_id ? (
                                  <Badge tone="neutral">
                                    Linked to {attachmentName(attachments, a.parent_attachment_id)}
                                  </Badge>
                                ) : null}
                                {a.notes ? (
                                  <Badge tone="neutral">{a.notes}</Badge>
                                ) : null}
                              </div>
                              <div className="mt-1 break-all text-xs text-[var(--color-mute)]">
                                {a.content_type ?? "—"} · {(a.size_bytes / 1024).toFixed(0)} KB
                              </div>
                            </div>
                          </div>
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <StatusBadge status={a.processing_status ?? "unknown"} />
                            <Button size="sm" variant="outline" href={`/app/contracts/${contractId}/attachments/${a.id}/view`}>
                              <FileText className="h-4 w-4" aria-hidden />View document
                            </Button>
                            {canEdit ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-expanded={metadataExpanded}
                                aria-controls={`contract-attachment-metadata-editor-${a.id}`}
                                onClick={() =>
                                  setExpandedAttachmentMetadataIds((prev) => ({
                                    ...prev,
                                    [a.id]: !prev[a.id],
                                  }))
                                }
                                data-testid={`toggle-contract-attachment-metadata-${a.id}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit metadata
                              </Button>
                            ) : null}
                            {canUpload ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={replaceAttachmentMutation.isPending}
                                onClick={() => triggerReplaceUpload(a)}
                                aria-label={`Re-upload ${a.original_filename}`}
                                data-testid={`contract-attachment-reupload-${a.id}`}
                              >
                                <RefreshCw className="h-4 w-4" aria-hidden /> Re-upload
                              </Button>
                            ) : null}
                            {a.original_filename.toLowerCase().endsWith(".docx") ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setRedlineAttachmentId(a.id);
                                  setActiveTab("redline");
                                }}
                                data-testid={`contract-attachment-redline-${a.id}`}
                              >
                                View redline
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        {canEdit && metadataExpanded ? (
                          <AttachmentMetadataEditor
                            id={`contract-attachment-metadata-editor-${a.id}`}
                            contractId={contractId}
                            attachment={a}
                            attachments={attachments}
                            onSaved={async () => {
                              await invalidateWorkspace();
                              setExpandedAttachmentMetadataIds((prev) => ({
                                ...prev,
                                [a.id]: false,
                              }));
                            }}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
              <ConfirmDialog
                open={Boolean(replaceTarget && pendingReplaceFile)}
                onOpenChange={(nextOpen) => {
                  if (!nextOpen) {
                    setReplaceTarget(null);
                    setPendingReplaceFile(null);
                    if (replaceFileInput.current) replaceFileInput.current.value = "";
                  }
                }}
                title={`Replace "${replaceTarget?.original_filename ?? ""}"?`}
                description={
                  <>
                    Upload <strong>{pendingReplaceFile?.name}</strong> in place of{" "}
                    <strong>{replaceTarget?.original_filename}</strong>. Its category, parent
                    link, and notes will be preserved, and the replacement file will be
                    re-indexed for viewing and extraction.
                  </>
                }
                confirmLabel="Replace document"
                pendingLabel="Replacing…"
                errorFallback="Could not replace the document."
                testId="confirm-replace-attachment"
                onConfirm={async () => {
                  if (!replaceTarget || !pendingReplaceFile) return;
                  await replaceAttachmentMutation.mutateAsync({
                    attachmentId: replaceTarget.id,
                    file: pendingReplaceFile,
                  });
                }}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="clauses">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle>Clauses</CardTitle>
                <CardDescription>
                  Auto-extracted from the uploaded text.
                </CardDescription>
              </div>
              {canEdit ? (
                <Button
                  size="sm"
                  disabled={extractClauses.isPending || clausesJob.isActive || attachments.length === 0}
                  onClick={triggerExtractClauses}
                  data-testid="contract-extract-clauses"
                >
                  {extractClauses.isPending || clausesJob.isActive ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Extracting…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" aria-hidden /> Extract clauses
                    </>
                  )}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3">
              {clausesJob.isActive || clausesJob.lastError ? (
                <AsyncJobStatusBanner
                  actionLabel="Clause extraction"
                  job={clausesJob.job}
                  isActive={clausesJob.isActive}
                  isCancelling={clausesJob.isCancelling}
                  elapsedSeconds={clausesJob.elapsedSeconds}
                  pollErrorCount={clausesJob.pollErrorCount}
                  error={clausesJob.lastError}
                  onCancel={() => void clausesJob.cancel()}
                  onRetry={triggerExtractClauses}
                  onRefresh={() => {
                    void invalidateWorkspace();
                    clausesJob.clearError();
                  }}
                  onDismiss={clausesJob.clearError}
                />
              ) : null}
              {clauses.length === 0 ? (
                <EmptyState
                  icon={Scale}
                  title="No clauses extracted yet"
                  description="Upload the contract and click ‘Extract clauses’ to auto-populate this tab."
                />
              ) : (
                <div
                  className="max-h-[32rem] overflow-y-auto overscroll-contain scrollbar-none"
                  data-testid="contract-clauses-scroll-container"
                >
                  <ul className="flex flex-col gap-3">
                    {clauses.map((c) => (
                      <li
                        key={c.id}
                        className="rounded-xl border border-[var(--color-line)] bg-white p-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-xs text-[var(--color-mute)]">
                              {enumLabel(c.clause_type)}
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
                              {c.title}
                            </h3>
                          </div>
                          <RiskBadge level={c.risk_level} />
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--color-ink-2)]">
                          {c.clause_text}
                        </p>
                        {c.notes ? (
                          <p className="mt-2 text-xs text-[var(--color-mute-2)]">
                            {c.notes}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-2.5 text-xs text-[var(--color-ink-2)]"
            data-testid="clauses-legal-refs-handoff"
          >
            <span>
              Statutory &amp; legal references ({legal_references.length}) are tracked alongside clauses for classification review.
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setActiveTab("legal")}
              data-testid="switch-to-contract-legal-tab"
            >
              Open Legal refs ({legal_references.length})
            </Button>
          </div>
          <Card className="mt-4" data-testid="party-perspective-panel">
            <CardHeader>
              <CardTitle>Party-perspective extraction</CardTitle>
              <CardDescription>
                Set the parties (with aliases) and the perspective you
                represent. Items are source-validated against the uploaded
                contract; ambiguous party references are surfaced separately
                and never silently routed to your side.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label
                    className="text-xs text-[var(--color-mute)]"
                    htmlFor="party-first-name"
                  >
                    First party
                  </label>
                  <Input
                    id="party-first-name"
                    data-testid="party-first-name"
                    value={partyDraft.first}
                    onChange={(event) =>
                      setPartyDraft((prev) => ({
                        ...prev,
                        first: event.target.value,
                      }))
                    }
                    placeholder="Acme India Private Limited"
                  />
                  <Textarea
                    data-testid="party-first-aliases"
                    rows={2}
                    value={partyDraft.firstAliases}
                    onChange={(event) =>
                      setPartyDraft((prev) => ({
                        ...prev,
                        firstAliases: event.target.value,
                      }))
                    }
                    placeholder="Aliases (comma-separated): Acme, Supplier"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    className="text-xs text-[var(--color-mute)]"
                    htmlFor="party-second-name"
                  >
                    Second party
                  </label>
                  <Input
                    id="party-second-name"
                    data-testid="party-second-name"
                    value={partyDraft.second}
                    onChange={(event) =>
                      setPartyDraft((prev) => ({
                        ...prev,
                        second: event.target.value,
                      }))
                    }
                    placeholder="Beta Software Solutions Inc."
                  />
                  <Textarea
                    data-testid="party-second-aliases"
                    rows={2}
                    value={partyDraft.secondAliases}
                    onChange={(event) =>
                      setPartyDraft((prev) => ({
                        ...prev,
                        secondAliases: event.target.value,
                      }))
                    }
                    placeholder="Aliases (comma-separated): Beta, Customer"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs text-[var(--color-mute)]">
                  Represented party
                </span>
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="party-represented"
                    value="first"
                    data-testid="party-represented-first"
                    checked={partyDraft.represented === "first"}
                    onChange={() =>
                      setPartyDraft((prev) => ({ ...prev, represented: "first" }))
                    }
                  />
                  First party
                </label>
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="radio"
                    name="party-represented"
                    value="second"
                    data-testid="party-represented-second"
                    checked={partyDraft.represented === "second"}
                    onChange={() =>
                      setPartyDraft((prev) => ({ ...prev, represented: "second" }))
                    }
                  />
                  Second party
                </label>
                {canGenerateAI ? (
                  <Button
                    size="sm"
                    data-testid="party-extract-button"
                    className="ml-auto"
                    disabled={
                      extractPartyClauses.isPending ||
                      attachments.length === 0 ||
                      partyDraft.first.trim().length < 2 ||
                      partyDraft.second.trim().length < 2
                    }
                    onClick={() => extractPartyClauses.mutate()}
                  >
                    {extractPartyClauses.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                        Extracting…
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" aria-hidden /> Extract by party
                      </>
                    )}
                  </Button>
                ) : null}
              </div>
              {partyResult ? (
                <PartyExtractionResultPanel result={partyResult} />
              ) : null}
            </CardContent>
          </Card>
          <Card className="mt-4" data-testid="tenant-playbook-compare-panel">
            <CardHeader>
              <CardTitle>Compare against tenant playbook</CardTitle>
              <CardDescription>
                Deterministic check: each active rule in the selected
                tenant-managed playbook is matched against this contract&apos;s
                extracted clauses by clause type (and optional keyword pattern).
                Missing findings carry no source link; deviation and matched
                findings link to a specific clause.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
                data-testid="tenant-playbook-compare-scope"
              >
                <span>
                  Workspace-wide playbooks apply across contracts. For rules specific to this
                  contract only, use the Playbook tab.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setActiveTab("playbook")}
                  data-testid="switch-to-contract-playbook-tab"
                >
                  Open contract Playbook tab
                </Button>
              </div>
              {tenantPlaybooksQuery.isError ? (
                <p role="alert" className="text-sm text-[var(--color-danger-500)]">
                  {apiErrorMessage(tenantPlaybooksQuery.error, "Could not load tenant playbooks.")}
                </p>
              ) : tenantPlaybooksQuery.isSuccess && activeTenantPlaybooks.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]" data-testid="tenant-playbook-empty">
                  No tenant playbooks yet. A tenant playbook records your firm&apos;s preferred
                  position for each clause type.{" "}
                  {canManageRules
                    ? "Create one with Create a playbook, then add its rules."
                    : "Ask a team member with playbook-management access to create one."}
                </p>
              ) : tenantPlaybooksQuery.isSuccess &&
                applicableTenantPlaybooks.length === 0 &&
                otherTypeTenantPlaybooks.length > 0 ? (
                <p className="text-xs text-[var(--color-mute)]" data-testid="tenant-playbook-type-mismatch-note">
                  No workspace playbooks are scoped to this contract type yet; playbooks for
                  other contract types remain available below.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Tenant playbook"
                  className="min-w-0 max-w-full rounded border border-[var(--color-line)] bg-white px-3 py-1 text-sm"
                  data-testid="tenant-playbook-select"
                  value={selectedTenantPlaybookId}
                  disabled={activeTenantPlaybooks.length === 0}
                  onChange={(event) =>
                    setSelectedTenantPlaybookId(event.target.value)
                  }
                >
                  <option value="__none">
                    {tenantPlaybooksQuery.isPending
                      ? "Loading tenant playbooks…"
                      : activeTenantPlaybooks.length === 0
                        ? "No tenant playbooks yet"
                        : "Select a tenant playbook…"}
                  </option>
                  {otherTypeTenantPlaybooks.length > 0 ? (
                    <>
                      {applicableTenantPlaybooks.length > 0 ? (
                        <optgroup label="Applicable to this contract">
                          {applicableTenantPlaybooks.map((pb) => (
                            <option
                              key={pb.id}
                              value={pb.id}
                              disabled={pb.active_rule_count === 0}
                            >
                              {formatPlaybookOptionLabel(pb)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      <optgroup label="Other contract types">
                        {otherTypeTenantPlaybooks.map((pb) => (
                          <option
                            key={pb.id}
                            value={pb.id}
                            disabled={pb.active_rule_count === 0}
                          >
                            {formatPlaybookOptionLabel(pb, { markOtherType: true })}
                          </option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    applicableTenantPlaybooks.map((pb) => (
                      <option
                        key={pb.id}
                        value={pb.id}
                        disabled={pb.active_rule_count === 0}
                      >
                        {formatPlaybookOptionLabel(pb)}
                      </option>
                    ))
                  )}
                </select>
                {canManageRules ? (
                  <TenantPlaybookManager
                    triggerLabel={activeTenantPlaybooks.length === 0 ? "Create a playbook" : "Manage playbooks"}
                  />
                ) : null}
                <Button
                  size="sm"
                  data-testid="tenant-playbook-compare-button"
                  disabled={
                    runTenantPlaybookCompare.isPending ||
                    !activeTenantPlaybooks.some(
                      (pb) => pb.id === selectedTenantPlaybookId && pb.active_rule_count > 0,
                    )
                  }
                  onClick={() => runTenantPlaybookCompare.mutate()}
                >
                  {runTenantPlaybookCompare.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                      Comparing…
                    </>
                  ) : (
                    <>
                      <Scale className="h-4 w-4" aria-hidden /> Compare playbook
                    </>
                  )}
                </Button>
              </div>
              {tenantPlaybookCompareResult ? (
                <TenantPlaybookCompareResultPanel
                  result={tenantPlaybookCompareResult}
                />
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="obligations">
          <Card>
            <CardHeader className="flex flex-col items-start justify-between gap-3 space-y-0 sm:flex-row">
              <div>
                <CardTitle>Obligations</CardTitle>
                <CardDescription>
                  Time-bound duties — payments, notices, renewal dates.
                </CardDescription>
              </div>
              {canEdit ? (
                <Button
                  size="sm"
                  disabled={
                    extractObligations.isPending ||
                    obligationsJob.isActive ||
                    attachments.length === 0
                  }
                  onClick={triggerExtractObligations}
                  data-testid="contract-extract-obligations"
                >
                  {extractObligations.isPending || obligationsJob.isActive ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Extracting…
                    </>
                  ) : (
                    <>
                      <Clock className="h-4 w-4" aria-hidden /> Extract obligations
                    </>
                  )}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {obligationsJob.isActive || obligationsJob.lastError ? (
                <AsyncJobStatusBanner
                  actionLabel="Obligation extraction"
                  job={obligationsJob.job}
                  isActive={obligationsJob.isActive}
                  isCancelling={obligationsJob.isCancelling}
                  elapsedSeconds={obligationsJob.elapsedSeconds}
                  pollErrorCount={obligationsJob.pollErrorCount}
                  error={obligationsJob.lastError}
                  onCancel={() => void obligationsJob.cancel()}
                  onRetry={triggerExtractObligations}
                  onRefresh={() => {
                    void invalidateWorkspace();
                    obligationsJob.clearError();
                  }}
                  onDismiss={obligationsJob.clearError}
                />
              ) : null}
              {canEdit ? (
                <ContractObligationEntry key={contractId} contractId={contractId} onSaved={invalidateWorkspace} />
              ) : null}
              {sortedObligations.length === 0 ? (
                <EmptyState
                  icon={Clock}
                  title="No obligations recorded yet"
                />
              ) : (
                <ul className="flex flex-col gap-2" data-testid="contract-obligations-list">
                  {sortedObligations.map((o) => (
                    <li
                      key={o.id}
                      className="rounded-lg border border-[var(--color-line)] bg-white p-3"
                    >
                      {canEdit && editingObligation?.id === o.id ? (
                        <ContractObligationEntry
                          key={editingObligation.id}
                          contractId={contractId}
                          original={editingObligation}
                          onSaved={invalidateWorkspace}
                          onClose={() => setObligationEditor(null)}
                        />
                      ) : (
                        <>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <h3 className="min-w-0 break-words text-sm font-semibold text-[var(--color-ink)]">
                              {o.title}
                            </h3>
                            {canEdit ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={Boolean(editingObligation)}
                                onClick={() => setObligationEditor(o)}
                                aria-label={`Edit obligation ${o.title}`}
                                data-testid={`edit-obligation-${o.id}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                              </Button>
                            ) : null}
                          </div>
                          {o.description ? (
                            <p className="mt-1 whitespace-pre-line break-words text-sm text-[var(--color-ink-2)]">
                              {o.description}
                            </p>
                          ) : null}
                          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                            <div className="min-w-0 break-words">
                              <dt className="text-[var(--color-mute)]">Owner</dt>
                              <dd>{o.owner_name ?? (o.owner_membership_id ? "Owner unavailable" : "Unassigned")}</dd>
                            </div>
                            <div>
                              <dt className="text-[var(--color-mute)]">Due date</dt>
                              <dd>{o.due_on ? formatLegalDate(o.due_on) : "No due date"}</dd>
                            </div>
                            <div>
                              <dt className="text-[var(--color-mute)]">Status</dt>
                              <dd>{enumLabel(o.status)}</dd>
                            </div>
                            <div>
                              <dt className="text-[var(--color-mute)]">Priority</dt>
                              <dd>{enumLabel(o.priority)}</dd>
                            </div>
                          </dl>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="terms">
          <section className="mb-5" aria-labelledby="canonical-terms-heading">
            <h2 id="canonical-terms-heading" className="text-sm font-semibold">Canonical terms</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <TermStat label="Effective" value={contract.effective_on} />
              <TermStat label="Expiry" value={contract.expires_on} />
              <TermStat label="Renewal" value={contract.renewal_on} />
              <TermStat label="Auto-renewal" value={contract.auto_renewal ? "Yes" : "No"} />
            </dl>
          </section>
          <Card>
            <CardHeader>
              <CardTitle>Term suggestions ({term_suggestions.length})</CardTitle>
              <CardDescription>
                Suggested dates are reviewable and do not become canonical until accepted.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-4">
              {canEditDetails ? <ContractTermEntry contractId={contractId} attachments={attachments} onSaved={invalidateWorkspace} /> : null}
              {term_suggestions.length === 0 ? (
                <EmptyState
                  icon={Clock}
                  title="No term suggestions"
                  description="No suggested dates are awaiting review. Canonical dates and obligations are recorded separately."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {term_suggestions.map((suggestion) => (
                    <li
                      key={suggestion.id}
                      className="rounded-lg border border-[var(--color-line)] bg-white p-3"
                    >
                      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={suggestion.status} />
                            {suggestion.source_attachment_name ? (
                              <span className="text-xs text-[var(--color-mute)]">
                                Source: {suggestion.source_attachment_name}
                              </span>
                            ) : null}
                          </div>
                          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-4">
                            <TermStat label="Effective" value={suggestion.suggested_effective_on} />
                            <TermStat label="Expiry" value={suggestion.suggested_expires_on} />
                            <TermStat label="Renewal" value={suggestion.suggested_renewal_on} />
                            <TermStat
                              label="Duration"
                              value={
                                suggestion.suggested_duration_months === null
                                  ? null
                                  : `${suggestion.suggested_duration_months} months`
                              }
                            />
                          </dl>
                          {suggestion.evidence_json?.quote ? (
                            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-2)]">
                              {String(suggestion.evidence_json.quote)}
                            </p>
                          ) : null}
                        </div>
                        {canEditDetails && suggestion.status === "suggested" && editingTerm?.id !== suggestion.id ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!!editingTerm || acceptTermSuggestionMutation.isPending || rejectTermSuggestionMutation.isPending}
                              onClick={() => setTermEditor(suggestion)}
                              data-testid={`edit-term-suggestion-${suggestion.id}`}
                            >
                              Edit suggestion
                            </Button>
                            <Button
                              size="sm"
                              disabled={acceptTermSuggestionMutation.isPending || rejectTermSuggestionMutation.isPending}
                              onClick={() => acceptTermSuggestionMutation.mutate({ suggestionId: suggestion.id, version: contract.updated_at })}
                              data-testid={`accept-term-suggestion-${suggestion.id}`}
                            >
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={acceptTermSuggestionMutation.isPending || rejectTermSuggestionMutation.isPending}
                              onClick={() => rejectTermSuggestionMutation.mutate({ suggestionId: suggestion.id, version: contract.updated_at })}
                            >
                              Reject
                            </Button>
                          </div>
                        ) : null}
                      </div>
                      {canEditDetails && editingTerm?.id === suggestion.id ? (
                        <div className="mt-3">
                          <ContractTermEntry
                            key={editingTerm.id}
                            contractId={contractId}
                            attachments={attachments}
                            original={editingTerm}
                            onSaved={invalidateWorkspace}
                            onClose={() => setTermEditor(null)}
                          />
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="legal">
          <Card data-testid="contract-legal-references-panel">
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle>Legal references</CardTitle>
                <CardDescription>
                  Acts, sections, clauses, and source evidence for contract classification.
                </CardDescription>
              </div>
              <Badge tone="neutral">{legal_references.length}</Badge>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {canEdit ? (
                <div className="grid gap-3 rounded-lg border border-[var(--color-line)] bg-white p-3 lg:grid-cols-[1fr_0.7fr_0.7fr]">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="legal-act-name">Act</Label>
                    <Input
                      id="legal-act-name"
                      value={legalReferenceDraft.act_name}
                      onChange={(event) =>
                        setLegalReferenceDraft((draft) => ({
                          ...draft,
                          act_name: event.target.value,
                        }))
                      }
                      placeholder="Indian Contract Act, 1872"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="legal-section">Section</Label>
                    <Input
                      id="legal-section"
                      value={legalReferenceDraft.section_label}
                      onChange={(event) =>
                        setLegalReferenceDraft((draft) => ({
                          ...draft,
                          section_label: event.target.value,
                        }))
                      }
                      placeholder="Section 73"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="legal-clause">Clause</Label>
                    <Input
                      id="legal-clause"
                      value={legalReferenceDraft.clause_label}
                      onChange={(event) =>
                        setLegalReferenceDraft((draft) => ({
                          ...draft,
                          clause_label: event.target.value,
                        }))
                      }
                      placeholder="Limitation of liability"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 lg:col-span-2">
                    <Label htmlFor="legal-evidence">Evidence quote</Label>
                    <Textarea
                      id="legal-evidence"
                      rows={2}
                      value={legalReferenceDraft.evidence_quote}
                      onChange={(event) =>
                        setLegalReferenceDraft((draft) => ({
                          ...draft,
                          evidence_quote: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="legal-source-attachment">Source document</Label>
                    <Select
                      value={legalReferenceDraft.evidence_attachment_id}
                      onValueChange={(value) =>
                        setLegalReferenceDraft((draft) => ({
                          ...draft,
                          evidence_attachment_id: value,
                        }))
                      }
                    >
                      <SelectTrigger id="legal-source-attachment">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">No attachment</SelectItem>
                        {attachments.map((attachment) => (
                          <SelectItem key={attachment.id} value={attachment.id}>
                            {attachment.original_filename}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    size="sm"
                    className="lg:col-span-3"
                    disabled={
                      createLegalReferenceMutation.isPending ||
                      legalReferenceDraft.act_name.trim().length < 2
                    }
                    onClick={() => createLegalReferenceMutation.mutate()}
                    data-testid="contract-add-legal-reference"
                  >
                    Save legal reference
                  </Button>
                </div>
              ) : null}

              {legal_references.length === 0 ? (
                <EmptyState
                  icon={Scale}
                  title="No legal references"
                  description="Record the legal basis and source excerpt before using classification in review."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {legal_references.map((reference) => (
                    <li
                      key={reference.id}
                      className="rounded-lg border border-[var(--color-line)] bg-white p-3"
                    >
                      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--color-ink)]">
                              {reference.act_name}
                            </span>
                            <StatusBadge status={reference.status} />
                            <span className="text-xs text-[var(--color-mute)]">
                              {enumLabel(reference.source)}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-[var(--color-ink-2)]">
                            {[reference.section_label, reference.clause_label]
                              .filter(Boolean)
                              .join(" - ") || "No section or clause label"}
                          </div>
                          {reference.evidence_quote ? (
                            <p className="mt-2 text-xs leading-relaxed text-[var(--color-ink-2)]">
                              {reference.evidence_quote}
                            </p>
                          ) : null}
                          {reference.evidence_attachment_name ? (
                            <div className="mt-1 text-xs text-[var(--color-mute)]">
                              Source: {reference.evidence_attachment_name}
                            </div>
                          ) : null}
                        </div>
                        {canEdit && reference.status === "suggested" ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() =>
                                updateLegalReferenceMutation.mutate({
                                  referenceId: reference.id,
                                  status: "accepted",
                                })
                              }
                            >
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                updateLegalReferenceMutation.mutate({
                                  referenceId: reference.id,
                                  status: "rejected",
                                })
                              }
                            >
                              Reject
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="playbook">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle>Playbook</CardTitle>
                <CardDescription>
                  Firm-preferred positions for this contract.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                {canManageRules && playbook_rules.length === 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={installPlaybook.isPending}
                    onClick={() => installPlaybook.mutate()}
                    data-testid="contract-install-default-playbook"
                  >
                    {installPlaybook.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Installing…
                      </>
                    ) : (
                      "Install default playbook"
                    )}
                  </Button>
                ) : null}
                {canGenerateAI && playbook_rules.length > 0 ? (
                  <Button
                    size="sm"
                    disabled={
                      runPlaybookCompare.isPending ||
                      playbookJob.isActive ||
                      clauses.length === 0
                    }
                    onClick={triggerPlaybookCompare}
                    data-testid="contract-run-playbook-compare"
                  >
                    {runPlaybookCompare.isPending || playbookJob.isActive ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Comparing…
                      </>
                    ) : (
                      <>
                        <Gavel className="h-4 w-4" aria-hidden /> Run comparison
                      </>
                    )}
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {playbookJob.isActive || playbookJob.lastError ? (
                <AsyncJobStatusBanner
                  actionLabel="Playbook comparison"
                  job={playbookJob.job}
                  isActive={playbookJob.isActive}
                  isCancelling={playbookJob.isCancelling}
                  elapsedSeconds={playbookJob.elapsedSeconds}
                  pollErrorCount={playbookJob.pollErrorCount}
                  error={playbookJob.lastError}
                  onCancel={() => void playbookJob.cancel()}
                  onRetry={triggerPlaybookCompare}
                  onDismiss={playbookJob.clearError}
                />
              ) : null}
              {playbook_rules.length === 0 ? (
                <EmptyState
                  icon={Gavel}
                  title="No playbook rules yet"
                  description={
                    canManageRules
                      ? "Install the default Indian-commercial playbook to bootstrap 15 preferred positions. Edit per contract afterwards."
                      : "Ask a team member with playbook-management access to install the default rules."
                  }
                />
              ) : (
                <ul
                  className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto overscroll-contain scrollbar-none"
                  data-testid="contract-playbook-rules-list"
                >
                  {sortedPlaybookRules.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-lg border border-[var(--color-line)] bg-white p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs text-[var(--color-mute)]">
                            {enumLabel(r.clause_type)} · Severity: {enumLabel(r.severity)}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
                            {r.rule_name}
                          </div>
                          <p className="mt-1 text-xs text-[var(--color-ink-2)]">
                            {r.expected_position}
                          </p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {playbookFindings ? (
                <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4">
                  <div className="mb-2 text-sm font-semibold text-[var(--color-ink)]">
                    Findings ({playbookFindings.length})
                  </div>
                  <ul className="flex flex-col gap-2">
                    {playbookFindings.map((f) => (
                      <li key={f.rule_id} className="flex items-start gap-2 text-sm">
                        <FindingIcon status={f.status} />
                        <div>
                          <div className="font-medium text-[var(--color-ink)]">
                            {f.rule_name}
                          </div>
                          <div className="text-xs text-[var(--color-ink-2)]">
                            {f.summary}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="redline">
          <Card>
            <CardHeader>
              <CardTitle>Redline viewer</CardTitle>
              <CardDescription>
                Tracked changes from a counterparty-redlined DOCX.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!redlineAttachmentId ? (
                <EmptyState
                  icon={FileText}
                  title="Pick an attachment"
                  description="Open the Attachments tab and click ‘View redline’ on a DOCX to load its tracked changes here."
                />
              ) : redlineQuery.isPending ? (
                <Skeleton className="h-48 w-full" />
              ) : redlineQuery.isError ? (
                <QueryErrorState
                  title="Could not parse the redline"
                  error={redlineQuery.error}
                  onRetry={redlineQuery.refetch}
                />
              ) : redlineQuery.data ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap gap-4 text-xs text-[var(--color-mute)]">
                    <div>
                      <span className="font-semibold text-[var(--color-ink-2)]">
                        {redlineQuery.data.insertion_count}
                      </span>{" "}
                      insertions
                    </div>
                    <div>
                      <span className="font-semibold text-[var(--color-ink-2)]">
                        {redlineQuery.data.deletion_count}
                      </span>{" "}
                      deletions
                    </div>
                    <div>
                      <span className="font-semibold text-[var(--color-ink-2)]">
                        {redlineQuery.data.move_count}
                      </span>{" "}
                      {redlineQuery.data.move_count === 1 ? "moved passage" : "moved passages"}
                    </div>
                    <div>
                      {redlineQuery.data.paragraph_count} paragraphs
                    </div>
                    {Object.entries(redlineQuery.data.author_counts).map(
                      ([author, count]) => (
                        <div key={author}>
                          {author}: {count} change{count === 1 ? "" : "s"}
                        </div>
                      ),
                    )}
                  </div>
                  {redlineQuery.data.uninterpreted_revision_count > 0 ? (
                    <div
                      role="status"
                      data-testid="contract-redline-uninterpreted"
                      className="flex items-start gap-2 rounded-md border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] p-3 text-sm text-[var(--color-warn-text)]"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        {redlineQuery.data.uninterpreted_revision_count} tracked{" "}
                        {redlineQuery.data.uninterpreted_revision_count === 1
                          ? "revision is"
                          : "revisions are"}{" "}
                        not shown here (images, table structure, numbering or
                        property changes, merge conflicts, or changes in headers,
                        footers, notes or comments). Review them in Word before
                        relying on this list.
                      </span>
                    </div>
                  ) : null}
                  {redlineQuery.data.changes.length === 0 &&
                  redlineQuery.data.uninterpreted_revision_count === 0 ? (
                    <EmptyState
                      icon={CheckCircle2}
                      title="Clean document"
                      description="No tracked changes detected in this DOCX."
                    />
                  ) : redlineQuery.data.changes.length === 0 ? null : (
                    <ul className="flex flex-col gap-2">
                      {redlineQuery.data.changes.map((change) => (
                        <RedlineRow key={change.index} change={change} />
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history">
          <Card data-testid="contract-activity-history">
            <CardHeader>
              <CardTitle>Contract history</CardTitle>
              <CardDescription>
                Chronological activity across this contract, including status changes, archiving, and restoration.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {activity.length === 0 ? (
                <EmptyState
                  icon={Clock}
                  title="No activity recorded yet"
                  description="Updates to this contract will appear here chronologically."
                />
              ) : (
                <ol className="flex flex-col divide-y divide-[var(--color-line-2)]">
                  {activity.map((event) => (
                    <li key={event.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {event.title}
                        </span>
                        <span className="tabular-nums text-xs text-[var(--color-mute)]">
                          {formatLegalDate(event.created_at)}
                        </span>
                      </div>
                      {event.detail ? (
                        <p className="text-sm text-[var(--color-ink-2)]">{event.detail}</p>
                      ) : null}
                      <span className="text-xs text-[var(--color-mute)]">
                        {event.actor_name ?? "CaseOps"}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TermStat({ label, value }: { label: string; value: string | null }) {
  const formatted = value && isCalendarDate(value) ? formatLegalDate(value) : value;
  return (
    <div>
      <dt className="text-xs font-medium text-[var(--color-mute)]">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
        {formatted ?? "Not set"}
      </dd>
    </div>
  );
}

function AttachmentMetadataEditor({
  id,
  contractId,
  attachment,
  attachments,
  onSaved,
}: {
  id?: string;
  contractId: string;
  attachment: WorkspaceAttachment;
  attachments: WorkspaceAttachment[];
  onSaved: () => Promise<unknown>;
}) {
  const [role, setRole] = useState<ContractAttachmentRole | "__none">(
    attachment.attachment_role ?? "__none",
  );
  const [parentAttachmentId, setParentAttachmentId] = useState(
    attachment.parent_attachment_id ?? "__none",
  );
  const [documentDate, setDocumentDate] = useState(attachment.document_date ?? "");
  const [notes, setNotes] = useState(attachment.notes ?? "");

  useEffect(() => {
    setRole(attachment.attachment_role ?? "__none");
    setParentAttachmentId(attachment.parent_attachment_id ?? "__none");
    setDocumentDate(attachment.document_date ?? "");
    setNotes(attachment.notes ?? "");
  }, [
    attachment.attachment_role,
    attachment.document_date,
    attachment.notes,
    attachment.parent_attachment_id,
  ]);

  const mutation = useMutation({
    mutationFn: () =>
      updateContractAttachmentMetadata({
        contractId,
        attachmentId: attachment.id,
        attachment_role: role === "__none" ? null : role,
        parent_attachment_id:
          parentAttachmentId === "__none" ? null : parentAttachmentId,
        document_date: documentDate || null,
        notes: notes.trim() || null,
      }),
    onSuccess: async () => {
      await onSaved();
      toast.success("Attachment metadata saved.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not save attachment metadata.")),
  });

  return (
    <div
      id={id}
      className="mt-1 grid gap-2 rounded-md bg-[var(--color-bg-2)] p-3 sm:grid-cols-[0.9fr_0.9fr_0.7fr_1fr_auto]"
    >
      <Select value={role} onValueChange={(value) => setRole(value as typeof role)}>
        <SelectTrigger aria-label={`Role for ${attachment.original_filename}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__none">Unclassified</SelectItem>
          {CONTRACT_ATTACHMENT_ROLE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={parentAttachmentId}
        onValueChange={(value) => setParentAttachmentId(value)}
      >
        <SelectTrigger aria-label={`Parent for ${attachment.original_filename}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__none">No parent</SelectItem>
          {attachments
            .filter(
              (candidate) =>
                candidate.id !== attachment.id &&
                !attachmentHasAncestor(attachments, candidate.id, attachment.id),
            )
            .map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.original_filename}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      <Input
        type="date"
        value={documentDate}
        onChange={(event) => setDocumentDate(event.target.value)}
        aria-label={`Date for ${attachment.original_filename}`}
      />
      <Input
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        placeholder="Notes"
        aria-label={`Notes for ${attachment.original_filename}`}
      />
      <Button
        size="sm"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
        data-testid={`save-contract-attachment-metadata-${attachment.id}`}
      >
        Save
      </Button>
    </div>
  );
}

function attachmentName(attachments: WorkspaceAttachment[], attachmentId: string): string {
  return (
    attachments.find((attachment) => attachment.id === attachmentId)?.original_filename ??
    "another document"
  );
}

function groupAttachmentsByRole(attachments: WorkspaceAttachment[]) {
  const roleOrder = [
    ...CONTRACT_ATTACHMENT_ROLE_OPTIONS.map((option) => option.value),
    "unclassified",
  ];
  return roleOrder
    .map((role) => {
      const groupAttachments = attachments.filter(
        (attachment) => (attachment.attachment_role ?? "unclassified") === role,
      );
      return {
        key: role,
        label: formatAttachmentRole(role),
        attachments: groupAttachments,
      };
    })
    .filter((group) => group.attachments.length > 0);
}

function attachmentHasAncestor(
  attachments: WorkspaceAttachment[],
  attachmentId: string,
  ancestorId: string,
): boolean {
  const byId = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  let current = byId.get(attachmentId)?.parent_attachment_id ?? null;
  const seen = new Set<string>();
  while (current) {
    if (current === ancestorId) return true;
    if (seen.has(current)) return true;
    seen.add(current);
    current = byId.get(current)?.parent_attachment_id ?? null;
  }
  return false;
}

function formatAttachmentRole(role: string): string {
  if (role === "unclassified") return "Unclassified";
  return (
    CONTRACT_ATTACHMENT_ROLE_OPTIONS.find((option) => option.value === role)?.label ??
    enumLabel(role)
  );
}

function RiskBadge({ level }: { level: string }) {
  const palette: Record<string, string> = {
    low: "bg-[var(--color-success-50)] text-[var(--color-success-700)] border-[var(--color-success-200)]",
    medium: "text-[var(--color-warning-700)] border-[var(--color-line)]",
    high: "text-[var(--color-danger-700)] border-[var(--color-line)]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${palette[level] ?? palette.medium}`}
    >
      {enumLabel(level)} risk
    </span>
  );
}

function FindingIcon({ status }: { status: string }) {
  if (status === "matched") {
    return <CheckCircle2 className="mt-0.5 h-4 w-4 text-[var(--color-success-600)]" aria-hidden />;
  }
  if (status === "deviation") {
    return <AlertTriangle className="mt-0.5 h-4 w-4 text-[var(--color-warning-600)]" aria-hidden />;
  }
  return <XCircle className="mt-0.5 h-4 w-4 text-[var(--color-danger-600)]" aria-hidden />;
}

function RedlineRow({ change }: { change: ContractRedlineChange }) {
  const color =
    change.kind === "insertion" || change.kind === "move_to"
      ? "bg-[var(--color-success-50)] text-[var(--color-success-800)] border-[var(--color-success-200)]"
      : change.kind === "deletion" || change.kind === "move_from"
        ? "text-[var(--color-danger-700)] border-[var(--color-line)]"
        : "bg-[var(--color-bg-3)] text-[var(--color-ink-2)] border-[var(--color-line)]";
  const label =
    change.kind === "insertion"
      ? "Inserted"
      : change.kind === "deletion"
        ? "Deleted"
        : change.kind === "move_from"
          ? "Moved from"
          : change.kind === "move_to"
            ? "Moved to"
            : "Formatting";
  return (
    <li className="rounded-lg border border-[var(--color-line)] bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${color}`}
        >
          {label} · paragraph {change.paragraph_index + 1}
        </span>
        {change.author ? <span>by {change.author}</span> : null}
        {change.timestamp ? (
          <span>{formatLegalDateTime(change.timestamp)}</span>
        ) : null}
      </div>
      <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-2)]">
        {change.context_before}
        <strong
          className={
            change.kind === "deletion" || change.kind === "move_from"
              ? "text-[var(--color-danger-700)] line-through"
              : change.kind === "insertion" || change.kind === "move_to"
                ? "text-[var(--color-success-700)]"
                : "text-[var(--color-ink-2)]"
          }
        >
          {change.text}
        </strong>
        {change.context_after}
      </p>
    </li>
  );
}

function PartyExtractionResultPanel({
  result,
}: {
  result: PartyClauseExtractionResult;
}) {
  const representedLabel =
    result.represented_party === "first"
      ? result.first_party_name || "First party"
      : result.second_party_name || "Second party";
  const counterpartyLabel =
    result.represented_party === "first"
      ? result.second_party_name || "Second party"
      : result.first_party_name || "First party";
  return (
    <div
      className="mt-2 flex flex-col gap-3"
      data-testid="party-extract-results"
    >
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-3">
        <h4 className="text-xs text-[var(--color-mute)]">
          Represented party — {representedLabel}
        </h4>
        <PartyItemList items={result.represented_items} emptyMsg="No items for the represented party." />
      </div>
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-3">
        <h4 className="text-xs text-[var(--color-mute)]">
          Counterparty — {counterpartyLabel}
        </h4>
        <PartyItemList items={result.counterparty_items} emptyMsg="No items for the counterparty." />
      </div>
      {result.ambiguous_items.length > 0 ? (
        <div
          className="rounded-lg border border-[var(--color-line)] p-3"
          data-testid="party-extract-ambiguous"
        >
          <h4 className="text-xs text-[var(--color-warning-900)]">
            Ambiguous — needs review ({result.ambiguous_items.length})
          </h4>
          <ul className="mt-2 flex flex-col gap-2">
            {result.ambiguous_items.map((item, idx) => (
              <li
                key={`amb-${idx}`}
                className="text-sm text-[var(--color-warning-900)]"
              >
                <div className="font-medium">
                  {enumLabel(item.category)} — {item.summary}
                </div>
                <div className="text-xs italic">{item.ambiguity_reason}</div>
                <PartySourceBadge source={item.source} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.dropped_source_unverified_count > 0 ? (
        <p
          className="text-xs text-[var(--color-mute)]"
          data-testid="party-extract-dropped"
        >
          {result.dropped_source_unverified_count} item
          {result.dropped_source_unverified_count === 1 ? "" : "s"} dropped —
          source snippet could not be located in the uploaded contract.
        </p>
      ) : null}
    </div>
  );
}

function PartyItemList({
  items,
  emptyMsg,
}: {
  items: PartyClauseItem[];
  emptyMsg: string;
}) {
  if (items.length === 0) {
    return (
      <p className="mt-2 text-xs text-[var(--color-mute)]">{emptyMsg}</p>
    );
  }
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {items.map((item, idx) => (
        <li
          key={`pi-${idx}`}
          className="text-sm text-[var(--color-ink-2)]"
        >
          <div className="font-medium text-[var(--color-ink)]">
            {enumLabel(item.category)} — {item.summary}
          </div>
          <PartySourceBadge source={item.source} />
        </li>
      ))}
    </ul>
  );
}

function PartySourceBadge({
  source,
}: {
  source: PartyClauseAmbiguousItem["source"];
}) {
  return (
    <div className="mt-1 flex items-start gap-1 text-xs text-[var(--color-mute-2)]">
      <span className="rounded bg-[var(--color-bg-3)] px-1 py-0.5 font-medium">
        Source
      </span>
      <span className="italic">
        {source.locator ? `${source.locator}: ` : ""}“{source.snippet}”
      </span>
    </div>
  );
}

function TenantPlaybookCompareResultPanel({
  result,
}: {
  result: TenantPlaybookCompareResult;
}) {
  const statusBadgeClass = (status: string) => {
    switch (status) {
      case "matched":
        return "bg-[var(--color-success-100)] text-[var(--color-success-900)]";
      case "deviation":
        return "text-[var(--color-warning-700)]";
      case "missing":
        return "text-[var(--color-danger-700)]";
      default:
        return "bg-[var(--color-bg-3)] text-[var(--color-ink)]";
    }
  };
  return (
    <div
      className="mt-2 flex flex-col gap-2"
      data-testid="tenant-playbook-compare-results"
    >
      <div className="flex flex-wrap gap-2 text-xs text-[var(--color-mute)]">
        <span
          className="rounded bg-[var(--color-success-100)] px-2 py-0.5 text-[var(--color-success-900)]"
          data-testid="tpc-summary-matched"
        >
          Matched: {result.summary.matched}
        </span>
        <span
          className="rounded px-2 py-0.5 text-[var(--color-warning-700)]"
          data-testid="tpc-summary-deviation"
        >
          Deviation: {result.summary.deviation}
        </span>
        <span
          className="rounded px-2 py-0.5 text-[var(--color-danger-700)]"
          data-testid="tpc-summary-missing"
        >
          Missing: {result.summary.missing}
        </span>
        <span
          className="rounded bg-[var(--color-bg-3)] px-2 py-0.5 text-[var(--color-ink)]"
          data-testid="tpc-summary-needs-review"
        >
          Needs review: {result.summary.needs_review}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {result.findings.map((f) => (
          <li
            key={f.rule_id}
            className="rounded-lg border border-[var(--color-line)] bg-white p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-medium text-[var(--color-ink)]">
                {f.rule_name}{" "}
                <span className="text-xs text-[var(--color-mute)]">
                  ({enumLabel(f.clause_type)})
                </span>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-xs font-medium ${statusBadgeClass(f.status)}`}
              >
                {enumLabel(f.status)}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--color-mute-2)]">
              <span className="font-medium">Expected:</span> {f.expected_position}
            </p>
            {f.note ? (
              <p className="mt-1 text-xs italic text-[var(--color-mute)]">
                {f.note}
              </p>
            ) : null}
            {f.source ? (
              <p className="mt-1 text-xs text-[var(--color-mute-2)]">
                <span className="rounded bg-[var(--color-bg-3)] px-1 py-0.5 font-medium">
                  Source clause
                </span>{" "}
                <span className="italic">“{f.source.snippet}”</span>
              </p>
            ) : (
              <p className="mt-1 text-xs italic text-[var(--color-mute)]">
                No source link — fallback guidance:{" "}
                {f.fallback_text ?? "(none provided)"}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
