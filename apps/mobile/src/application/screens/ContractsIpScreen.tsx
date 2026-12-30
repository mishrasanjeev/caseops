import React, { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import {
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import {
  ActionChip,
  ChamberIcon,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatMoneyMinor,
  formatShortDate,
  useToast,
} from "../../components/BoundRegister";
import { AsyncJobBanner } from "../../components/AsyncJobBanner";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { Empty, Fact } from "../../components/Content";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import {
  CONTRACT_ATTACHMENT_ROLES,
  PHONE_CONSENT_TEXT_VERSION,
  decodePlaybookHit,
  type ContractAttachmentItem,
  type ContractAttachmentRole,
  type ContractPlaybookHit,
  type ContractPlaybookRule,
  type ContractRedlineResult,
  type ContractSummary,
  type ContractTermSuggestion,
  type ContractWorkspace,
  type ContractsIpOpsRepository,
  type IpPortfolioItem,
  type IpWatchHitItem,
  type NotificationPreferencesState,
  type OutsideCounselDetail,
  type OutsideCounselProfile,
  type PatentFamilyItem,
  type PhoneChannel,
  type PhoneContactStatus,
} from "../../domain/contracts-ip-ops";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { mutationFailureMessage } from "../../domain/repository";
import { safeHttpsUrl } from "../../domain/safe-url";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { pickBoundedDocumentBytes } from "../../files/native";
import { openPrivateExportFile } from "../../files/private-export";
import type { RequestBytes } from "../../viewer/contracts";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";
import { OutsideCounselDirectorySheet } from "./CourtIntelScreens";

function hasAnyCap(capabilities: string[] | undefined, required: string[]): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return required.some((cap) => capabilities.includes(cap));
}

function dedupeByKey<T>(items: T[], getKey: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = getKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

type IpPortfolioRowWithAppId = IpPortfolioItem & {
  application_id?: string | null;
};

function ipPortfolioRowKey(row: IpPortfolioRowWithAppId): string {
  const appId =
    typeof row.application_id === "string" ? row.application_id.trim() : "";
  if (appId) return appId;
  const appNum = row.application_number || row.application_numbers[0] || "";
  const geo = [row.jurisdiction, row.office].filter(Boolean).join("|");
  const classes = row.nice_classes.join(",");
  return `${row.docket_id}::${appNum}::${geo}::${classes}`;
}

function deriveContractAiKind(
  jobKind: string | undefined,
  fallback: "clauses" | "obligations" | "playbook",
): "clauses" | "obligations" | "playbook" {
  if (jobKind === "contract_obligations_extract") return "obligations";
  if (jobKind === "contract_playbook_compare") return "playbook";
  if (jobKind === "contract_clauses_extract") return "clauses";
  return fallback;
}

function enrichPlaybookHits(
  hits: ContractPlaybookHit[],
  rules: ContractPlaybookRule[],
): ContractPlaybookHit[] {
  if (hits.length === 0 || rules.length === 0) return hits;
  const expectedByRuleId = new Map<string, string>();
  for (const rule of rules) {
    if (rule.id && rule.expected_position) {
      expectedByRuleId.set(rule.id, rule.expected_position);
    }
  }
  if (expectedByRuleId.size === 0) return hits;
  return hits.map((hit) => {
    if (hit.expected_position) return hit;
    const expected = expectedByRuleId.get(hit.rule_id);
    return expected ? { ...hit, expected_position: expected } : hit;
  });
}

async function openVerifiedHttpsUrl(
  rawUrl: string | null | undefined,
  toast: ReturnType<typeof useToast>,
): Promise<void> {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) {
    toast.show("Blocked unsafe or unsupported external URL.", "danger");
    return;
  }
  try {
    await Linking.openURL(safe);
  } catch (err) {
    toast.show(mutationFailureMessage(err, "Could not open link."), "danger");
  }
}

const PHONE_BLOCK_COPY: Record<string, string> = {
  kill_switch_active: "Paused for every workspace by CaseOps.",
  provider_disabled: "Not set up for this deployment yet.",
  provider_incomplete: "Not set up for this deployment yet.",
  mock_transport_outside_local: "Not set up for this deployment yet.",
  workspace_channel_disabled: "A workspace admin has not turned this on.",
  phone_requires_workspace_member: "Only workspace members can receive these.",
  phone_not_registered: "Add and verify your mobile number first.",
  phone_not_verified: "Verify your mobile number first.",
  phone_consent_missing: "Off. Turn it on to receive reminders here.",
  phone_opted_out: "Off. You turned this off.",
  sms_requires_indian_number: "Text messages need an Indian (+91) number.",
};

function phoneConsentCopy(channel: PhoneChannel): string {
  const via = channel === "sms" ? "text message" : "WhatsApp";
  return (
    `I agree to receive hearing reminders and workspace alerts from CaseOps by ${via} ` +
    "on this number. Each message carries only the Matter code, hearing date, time and " +
    "court. I can turn this off here at any time" +
    (channel === "whatsapp" ? ", or reply STOP on WhatsApp." : ".")
  );
}

// ============================================================================
// FULL CONTRACTS COCKPIT SCREEN
// ============================================================================
export function ContractsHubScreen({
  repo,
  asyncJobs,
  requestBytes,
  capabilities,
  initialContractId,
  backHandler,
}: {
  repo: ContractsIpOpsRepository;
  asyncJobs?: AsyncAiJobsRepository;
  requestBytes?: RequestBytes;
  capabilities?: string[];
  initialContractId?: string;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canEditContracts = hasAnyCap(capabilities, [
    "contracts:edit",
    "contracts:create",
    "contracts:write",
    "matters:write",
  ]);
  const canUploadDocs = hasAnyCap(capabilities, [
    "documents:upload",
    "contracts:edit",
    "contracts:write",
    "matters:write",
  ]);
  const canManageDocs = hasAnyCap(capabilities, [
    "documents:manage",
    "contracts:edit",
    "contracts:write",
    "matters:write",
  ]);
  const canUseAi = hasAnyCap(capabilities, ["ai:generate", "contracts:edit", "contracts:write", "matters:write"]);

  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialContractId ?? null);
  const [tab, setTab] = useState<
    "overview" | "documents" | "clauses" | "obligations" | "terms" | "playbook"
  >("overview");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "info" | "danger" | "success"; text: string } | null>(null);
  const [freshFindings, setFreshFindings] = useState<ContractPlaybookHit[] | null>(null);

  // MOB-008 Contract Documents upload / metadata / redline modal state
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [uploadRole, setUploadRole] =
    useState<ContractAttachmentRole>("primary_contract");
  const [uploadDocDate, setUploadDocDate] = useState<string | null>(null);
  const [uploadNotes, setUploadNotes] = useState("");
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  const [editAttTarget, setEditAttTarget] =
    useState<ContractAttachmentItem | null>(null);
  const [editAttRole, setEditAttRole] =
    useState<ContractAttachmentRole>("supporting_document");
  const [editAttDate, setEditAttDate] = useState<string | null>(null);
  const [editAttNotes, setEditAttNotes] = useState("");
  const [editAttErr, setEditAttErr] = useState<string | null>(null);

  const [redlineTarget, setRedlineTarget] =
    useState<ContractAttachmentItem | null>(null);
  const [redlineData, setRedlineData] = useState<ContractRedlineResult | null>(
    null,
  );
  const [redlineLoading, setRedlineLoading] = useState(false);
  const [redlineErr, setRedlineErr] = useState<string | null>(null);

  // List pagination
  const [extraContracts, setExtraContracts] = useState<ContractSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Create contract modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cTitle, setCTitle] = useState("");
  const [cCode, setCCode] = useState("");
  const [cType, setCType] = useState("Master Services Agreement");
  const [cParty, setCParty] = useState("");
  const [cErr, setCErr] = useState<string | null>(null);

  // Add obligation modal
  const [oblOpen, setOblOpen] = useState(false);
  const [oblTitle, setOblTitle] = useState("");
  const [oblDesc, setOblDesc] = useState("");
  const [oblDueOn, setOblDueOn] = useState<string | null>(null);
  const [oblPriority, setOblPriority] = useState<"low" | "medium" | "high">("medium");
  const [oblErr, setOblErr] = useState<string | null>(null);

  // Confirm reject term suggestion
  const [rejectTarget, setRejectTarget] = useState<ContractTermSuggestion | null>(null);
  const [rejectErr, setRejectErr] = useState<string | null>(null);

  // Retain last ready workspace so 4s attachment polling never unmounts detail or open modals
  const [lastReadyWs, setLastReadyWs] = useState<{
    id: string;
    data: ContractWorkspace;
  } | null>(null);
  const playbookRulesRef = useRef<ContractPlaybookRule[]>([]);
  const contractsPageEpochRef = useRef(0);
  const loadingMoreContractsRef = useRef(false);
  const actionBusyRef = useRef(false);

  // Wire unified top-bar & hardware back when inside a contract detail view
  useEffect(() => {
    if (!backHandler) return;
    if (selectedId && !initialContractId) {
      backHandler.current = () => {
        setSelectedId(null);
        setBanner(null);
        setFreshFindings(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, selectedId, initialContractId]);

  const list = useResource(
    `contracts-hub:${appliedQuery}`,
    (signal) => repo.listContracts(appliedQuery || undefined, null, signal),
    !selectedId,
  );
  useEffect(() => {
    contractsPageEpochRef.current += 1;
    if (list.resource.state === "ready") {
      setExtraContracts([]);
      setNextCursor(list.resource.data.next_cursor);
    }
  }, [list.resource]);

  const workspace = useResource(
    `contract-ws:${selectedId ?? ""}`,
    (signal) => repo.contractWorkspace(selectedId!, signal),
    Boolean(selectedId),
  );
  useEffect(() => {
    setFreshFindings(null);
    setBanner(null);
    setLastReadyWs(null);
    setRejectTarget(null);
    setRejectErr(null);
    playbookRulesRef.current = [];
  }, [selectedId]);

  useEffect(() => {
    if (selectedId && workspace.resource.state === "ready") {
      setLastReadyWs({ id: selectedId, data: workspace.resource.data });
      playbookRulesRef.current = workspace.resource.data.playbook_rules;
    }
  }, [selectedId, workspace.resource]);

  const effectiveWs: ContractWorkspace | null =
    workspace.resource.state === "ready"
      ? workspace.resource.data
      : lastReadyWs && lastReadyWs.id === selectedId
        ? lastReadyWs.data
        : null;

  // MOB-008: 4s polling while any contract attachment is pending/processing
  const hasPendingContractAttachments = Boolean(
    selectedId &&
      workspace.resource.state === "ready" &&
      workspace.resource.data.attachments.some(
        (att) =>
          att.processing_status === "pending" ||
          att.latest_job_status === "queued" ||
          att.latest_job_status === "running",
      ),
  );
  const showPendingAttachmentsBanner = Boolean(
    effectiveWs?.attachments.some(
      (att) =>
        att.processing_status === "pending" ||
        att.latest_job_status === "queued" ||
        att.latest_job_status === "running",
    ),
  );
  useEffect(() => {
    if (!hasPendingContractAttachments) return undefined;
    const timer = setTimeout(() => {
      workspace.reload();
    }, 4000);
    return () => clearTimeout(timer);
  }, [hasPendingContractAttachments, workspace.reload]);

  const loadMoreContracts = async () => {
    if (!nextCursor || loadingMore || loadingMoreContractsRef.current) return;
    const epoch = contractsPageEpochRef.current;
    const querySnapshot = appliedQuery;
    loadingMoreContractsRef.current = true;
    setLoadingMore(true);
    try {
      const page = await repo.listContracts(querySnapshot || undefined, nextCursor);
      if (contractsPageEpochRef.current !== epoch) return;
      setExtraContracts((prev) =>
        dedupeByKey([...prev, ...page.contracts], (item) => item.id),
      );
      setNextCursor(page.next_cursor);
    } catch (err) {
      if (contractsPageEpochRef.current !== epoch) return;
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      loadingMoreContractsRef.current = false;
      setLoadingMore(false);
    }
  };

  const [lastContractAiKind, setLastContractAiKind] = useState<
    "clauses" | "obligations" | "playbook"
  >("clauses");

  const contractAiJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume:
      asyncJobs && selectedId
        ? { resourceId: selectedId }
        : undefined,
    onCompleted: (done) => {
      if (
        done.kind === "contract_playbook_compare" &&
        done.result &&
        Array.isArray(done.result.findings)
      ) {
        const findings: ContractPlaybookHit[] = [];
        for (const item of done.result.findings) {
          try {
            findings.push(decodePlaybookHit(item));
          } catch {
            // Skip malformed finding item cleanly
          }
        }
        const enriched = enrichPlaybookHits(findings, playbookRulesRef.current);
        setFreshFindings(enriched);
        const msg = `Playbook compared (${enriched.length} finding${enriched.length === 1 ? "" : "s"}).`;
        setBanner({ tone: "success", text: msg });
        toast.show(msg, "success");
      } else {
        const msg =
          done.kind === "contract_obligations_extract"
            ? "Obligation extraction completed."
            : "Clause extraction completed.";
        setBanner({ tone: "success", text: msg });
        toast.show(msg, "success");
      }
      workspace.reload();
    },
  });

  const effectiveContractAiKind = deriveContractAiKind(
    contractAiJob.job?.kind,
    lastContractAiKind,
  );

  const contractAiBusy =
    Boolean(busyAction) || contractAiJob.submitting || contractAiJob.isActive;

  const contractAiSubject =
    effectiveContractAiKind === "obligations"
      ? "Obligation extraction"
      : effectiveContractAiKind === "playbook"
        ? "Playbook comparison"
        : "Clause extraction";

  const triggerContractAi = async (
    contractId: string,
    kind: "clauses" | "obligations" | "playbook",
  ) => {
    if (contractAiBusy || actionBusyRef.current) return;
    setLastContractAiKind(kind);
    setBanner(null);
    if (asyncJobs) {
      await contractAiJob.start((r) => {
        if (kind === "obligations") {
          return r.enqueueContractObligationsExtract(contractId);
        }
        if (kind === "playbook") {
          return r.enqueueContractPlaybookCompare(contractId);
        }
        return r.enqueueContractClausesExtract(contractId);
      });
      return;
    }
    if (kind === "clauses") {
      await runAction(
        "clauses",
        () => repo.extractContractClauses(contractId),
        "Clause extraction completed.",
      );
      return;
    }
    if (kind === "obligations") {
      await runAction(
        "obl",
        () => repo.extractContractObligations(contractId),
        "Obligation extraction completed.",
      );
      return;
    }
    actionBusyRef.current = true;
    setBusyAction("pb");
    try {
      const res = await repo.compareContractPlaybook(contractId);
      const enriched = enrichPlaybookHits(res.findings, playbookRulesRef.current);
      setFreshFindings(enriched);
      const msg = `Playbook compared (${enriched.length} finding${enriched.length === 1 ? "" : "s"}).`;
      setBanner({ tone: "success", text: msg });
      toast.show(msg, "success");
      workspace.reload();
    } catch (err) {
      setBanner({ tone: "danger", text: mutationFailureMessage(err) });
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  const runAction = async (
    label: string,
    fn: () => Promise<unknown>,
    successMsg: string,
    onError?: (msg: string) => void,
  ): Promise<boolean> => {
    if (busyAction || actionBusyRef.current) return false;
    actionBusyRef.current = true;
    setBusyAction(label);
    setBanner(null);
    try {
      await fn();
      setBanner({ tone: "success", text: successMsg });
      toast.show(successMsg, "success");
      workspace.reload();
      return true;
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setBanner({ tone: "danger", text: msg });
      onError?.(msg);
      return false;
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  if (selectedId) {
    const activeContract = effectiveWs?.contract ?? null;
    return (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={workspace.resource.state === "loading" && !effectiveWs}
            onRefresh={workspace.reload}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        {!effectiveWs && workspace.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : !effectiveWs && workspace.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={workspace.resource.error.message}
            actionLabel="Retry"
            onAction={workspace.reload}
          />
        ) : effectiveWs ? (
          (() => {
            const ws = effectiveWs;
            const c = ws.contract;
            const activeHits = enrichPlaybookHits(
              freshFindings ?? ws.playbook_hits,
              ws.playbook_rules,
            );
            return (
              <>
                <RegisterHeader
                  eyebrow={c.contract_code || "CONTRACT"}
                  title={c.title}
                  subtitle={[c.counterparty_name, c.contract_type ? formatEnumLabel(c.contract_type) : null].filter(Boolean).join(" · ")}
                />
                <View style={styles.row}>
                  <StatusMarker status={c.status} />
                  {c.total_value_minor !== null ? (
                    <Text style={[styles.mono, { fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.ink }]}>
                      {formatMoneyMinor(c.total_value_minor, c.currency)}
                    </Text>
                  ) : null}
                </View>

                <HorizontalTabStrip
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { value: "overview", label: "Overview" },
                    {
                      value: "documents",
                      label: "Documents",
                      count: ws.attachments.length,
                      testID: "contract-tab-documents",
                    },
                    { value: "clauses", label: "Clauses", count: ws.clauses.length },
                    { value: "obligations", label: "Obligations", count: ws.obligations.length },
                    { value: "terms", label: "Terms", count: ws.term_suggestions.length },
                    { value: "playbook", label: "Playbook", count: activeHits.length },
                  ]}
                />

                {banner ? (
                  <InlineBanner tone={banner.tone} message={banner.text} />
                ) : null}
                <AsyncJobBanner
                  testID="contract-async-job-banner"
                  subjectLabel={contractAiSubject}
                  job={contractAiJob.job}
                  submitting={contractAiJob.submitting}
                  cancelling={contractAiJob.cancelling}
                  elapsedSeconds={contractAiJob.elapsedSeconds}
                  error={contractAiJob.error}
                  pollWarning={contractAiJob.pollWarning}
                  onCancel={() => void contractAiJob.cancel()}
                  onRefreshStatus={() => void contractAiJob.refresh()}
                  onRefreshSaved={() => {
                    contractAiJob.reset();
                    workspace.reload();
                  }}
                  onRetry={() => void triggerContractAi(c.id, effectiveContractAiKind)}
                  onDismiss={contractAiJob.reset}
                />

                {tab === "overview" ? (
                  <SurfaceCard>
                    <Fact label="Counterparty" value={c.counterparty_name} />
                    <Fact label="Contract type" value={c.contract_type ? formatEnumLabel(c.contract_type) : null} />
                    <Fact label="Jurisdiction" value={c.jurisdiction} />
                    <Fact label="Effective on" value={formatShortDate(c.effective_on)} mono />
                    <Fact label="Expires on" value={formatShortDate(c.expires_on)} mono />
                    <Fact label="Renewal on" value={formatShortDate(c.renewal_on)} mono />
                    <Fact label="Auto-renewal" value={c.auto_renewal ? "Yes" : "No"} />
                    {c.summary ? <Fact label="Summary" value={c.summary} /> : null}
                  </SurfaceCard>
                ) : tab === "documents" ? (
                  <View testID="contract-documents-panel" style={{ gap: 10 }}>
                    {showPendingAttachmentsBanner ? (
                      <InlineBanner
                        tone="info"
                        message="Processing uploaded contract documents — refreshing automatically."
                      />
                    ) : null}
                    {canUploadDocs ? (
                      <ActionChip
                        testID="contract-upload-doc-btn"
                        label="Upload document"
                        icon="cloud-upload-outline"
                        variant="primary"
                        onPress={() => {
                          setUploadRole("primary_contract");
                          setUploadDocDate(null);
                          setUploadNotes("");
                          setUploadErr(null);
                          setUploadDocOpen(true);
                        }}
                      />
                    ) : null}
                    {ws.attachments.length === 0 ? (
                      <Empty
                        icon="documents-outline"
                        title="No contract documents uploaded"
                        message="Upload the primary agreement, amendments, or counterparty redlines to index and review."
                      />
                    ) : (
                      ws.attachments.map((att) => {
                        const isDocx =
                          att.original_filename.toLowerCase().endsWith(".docx") ||
                          Boolean(
                            att.content_type &&
                              att.content_type.toLowerCase().includes("wordprocessingml"),
                          );
                        const handleDownloadAtt = async (preview: boolean) => {
                          if (busyAction || actionBusyRef.current) return;
                          if (!requestBytes) {
                            toast.show(
                              "File download requires an active binary session transport.",
                              "info",
                            );
                            return;
                          }
                          actionBusyRef.current = true;
                          setBusyAction(`dl:${att.id}`);
                          try {
                            const fetched = await repo.downloadContractAttachment(
                              c.id,
                              att.id,
                              requestBytes,
                              preview,
                            );
                            try {
                              if (!fetched.bytes.byteLength) {
                                throw new Error("Downloaded contract file was empty.");
                              }
                              const saved = await openPrivateExportFile({
                                bytes: fetched.bytes,
                                filename:
                                  att.original_filename || `contract-${att.id}.pdf`,
                                mimeType:
                                  fetched.contentType ||
                                  att.content_type ||
                                  "application/pdf",
                                title: att.original_filename || "Contract document",
                                message: att.original_filename || "Contract document",
                              });
                              toast.show(`File ready (${saved.filename}).`, "success");
                            } finally {
                              fetched.bytes.fill(0);
                            }
                          } catch (err) {
                            toast.show(mutationFailureMessage(err), "danger");
                          } finally {
                            actionBusyRef.current = false;
                            setBusyAction(null);
                          }
                        };

                        return (
                          <SurfaceCard
                            key={att.id}
                            testID={`contract-doc-${att.id}`}
                            accentColor={colors.brand}
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                gap: 8,
                                flexWrap: "wrap",
                              }}
                            >
                              <Text
                                style={{
                                  color: colors.ink,
                                  fontFamily: fonts.sansBold,
                                  fontSize: 15,
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                {att.original_filename}
                              </Text>
                              <View style={{ flexShrink: 0 }}>
                                <StatusMarker status={att.processing_status} />
                              </View>
                            </View>
                            <Text style={styles.muted}>
                              {[
                                att.attachment_role
                                  ? formatEnumLabel(att.attachment_role)
                                  : "Supporting document",
                                att.document_date
                                  ? formatShortDate(att.document_date)
                                  : null,
                                att.uploaded_by_name,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </Text>
                            {att.notes ? (
                              <Text style={styles.body}>{att.notes}</Text>
                            ) : null}
                            {att.extraction_error ? (
                              <Text style={[styles.muted, { color: colors.danger }]}>
                                {att.extraction_error}
                              </Text>
                            ) : null}
                            <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                              <ActionChip
                                testID={`contract-doc-download-${att.id}`}
                                label={
                                  busyAction === `dl:${att.id}`
                                    ? "Loading..."
                                    : "Download"
                                }
                                icon="cloud-download-outline"
                                variant="secondary"
                                disabled={Boolean(busyAction)}
                                onPress={() => void handleDownloadAtt(false)}
                              />
                              <ActionChip
                                testID={`contract-doc-preview-${att.id}`}
                                label="Preview"
                                icon="eye-outline"
                                variant="outline"
                                disabled={Boolean(busyAction)}
                                onPress={() => void handleDownloadAtt(true)}
                              />
                              {canEditContracts ? (
                                <ActionChip
                                  testID={`contract-doc-meta-${att.id}`}
                                  label="Edit metadata"
                                  icon="create-outline"
                                  variant="outline"
                                  disabled={Boolean(busyAction)}
                                  onPress={() => {
                                    setEditAttTarget(att);
                                    setEditAttRole(
                                      att.attachment_role ?? "supporting_document",
                                    );
                                    setEditAttDate(att.document_date ?? null);
                                    setEditAttNotes(att.notes ?? "");
                                    setEditAttErr(null);
                                  }}
                                />
                              ) : null}
                              {canUploadDocs ? (
                                <ActionChip
                                  testID={`contract-doc-replace-${att.id}`}
                                  label={
                                    busyAction === `rep:${att.id}`
                                      ? "Replacing..."
                                      : "Replace file"
                                  }
                                  icon="cloud-upload-outline"
                                  variant="outline"
                                  disabled={Boolean(busyAction)}
                                  onPress={async () => {
                                    setBusyAction(`rep:${att.id}`);
                                    setBanner(null);
                                    try {
                                      const picked =
                                        await pickBoundedDocumentBytes({
                                          maxBytes: 25 * 1024 * 1024,
                                        });
                                      if (!picked) return;
                                      try {
                                        await repo.replaceContractAttachment(
                                          c.id,
                                          att.id,
                                          picked,
                                        );
                                        const msg = `Replaced ${att.original_filename} with ${picked.name}.`;
                                        setBanner({ tone: "success", text: msg });
                                        toast.show(msg, "success");
                                        workspace.reload();
                                      } finally {
                                        picked.bytes.fill(0);
                                      }
                                    } catch (err) {
                                      setBanner({
                                        tone: "danger",
                                        text: mutationFailureMessage(err),
                                      });
                                    } finally {
                                      setBusyAction(null);
                                    }
                                  }}
                                />
                              ) : null}
                              {canManageDocs &&
                              (att.processing_status === "failed" ||
                                att.processing_status === "needs_ocr") ? (
                                <ActionChip
                                  testID={`contract-doc-retry-${att.id}`}
                                  label="Retry"
                                  icon="refresh-outline"
                                  variant="outline"
                                  disabled={Boolean(busyAction)}
                                  onPress={() =>
                                    void runAction(
                                      `retry:${att.id}`,
                                      () => repo.retryContractAttachment(c.id, att.id),
                                      "Attachment processing queued for retry.",
                                    )
                                  }
                                />
                              ) : null}
                              {canManageDocs &&
                              att.processing_status === "indexed" ? (
                                <ActionChip
                                  testID={`contract-doc-reindex-${att.id}`}
                                  label="Reindex"
                                  icon="refresh-outline"
                                  variant="outline"
                                  disabled={Boolean(busyAction)}
                                  onPress={() =>
                                    void runAction(
                                      `reindex:${att.id}`,
                                      () => repo.reindexContractAttachment(c.id, att.id),
                                      "Attachment queued for reindexing.",
                                    )
                                  }
                                />
                              ) : null}
                              {isDocx ? (
                                <ActionChip
                                  testID={`contract-doc-redline-${att.id}`}
                                  label="Redline diff"
                                  icon="git-compare-outline"
                                  variant="outline"
                                  disabled={Boolean(busyAction)}
                                  onPress={async () => {
                                    setRedlineTarget(att);
                                    setRedlineData(null);
                                    setRedlineErr(null);
                                    setRedlineLoading(true);
                                    try {
                                      const diff =
                                        await repo.getContractAttachmentRedline(
                                          c.id,
                                          att.id,
                                        );
                                      setRedlineData(diff);
                                    } catch (err) {
                                      setRedlineErr(mutationFailureMessage(err));
                                    } finally {
                                      setRedlineLoading(false);
                                    }
                                  }}
                                />
                              ) : null}
                            </View>
                          </SurfaceCard>
                        );
                      })
                    )}
                  </View>
                ) : tab === "clauses" ? (
                  <View style={{ gap: 10 }}>
                    <InlineBanner
                      tone="warning"
                      message="AI-extracted clauses and risk ratings are advisory. Verify every clause against the signed instrument before advising or filing."
                    />
                    {canUseAi ? (
                      <ActionChip
                        testID="contract-extract-clauses-btn"
                        label={
                          busyAction === "clauses" ||
                          (contractAiBusy && effectiveContractAiKind === "clauses")
                            ? "Extracting..."
                            : "AI extract clauses"
                        }
                        icon="sparkles-outline"
                        variant="secondary"
                        disabled={contractAiBusy}
                        onPress={() => void triggerContractAi(c.id, "clauses")}
                      />
                    ) : null}
                    {ws.clauses.length === 0 ? (
                      <Empty
                        icon="document-text-outline"
                        title="No clauses recorded"
                        message="Run AI extraction after uploading the contract file, or add clauses in the workspace."
                      />
                    ) : (
                      ws.clauses.map((cl) => (
                        <SurfaceCard
                          key={cl.id}
                          accentColor={
                            cl.risk_level === "high"
                              ? colors.danger
                              : cl.risk_level === "medium"
                                ? colors.warning
                                : colors.success
                          }
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "flex-start",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <Text
                              style={{
                                color: colors.ink,
                                fontFamily: fonts.sansBold,
                                fontSize: 15,
                                flex: 1,
                                minWidth: 0,
                              }}
                            >
                              {cl.title}
                            </Text>
                            <View style={{ flexShrink: 0 }}>
                              <StatusMarker
                                status={cl.risk_level}
                                label={`${formatEnumLabel(cl.risk_level)} risk`}
                              />
                            </View>
                          </View>
                          <Text style={styles.sectionLabel}>{formatEnumLabel(cl.clause_type)}</Text>
                          <Text selectable style={styles.body}>
                            {cl.clause_text}
                          </Text>
                        </SurfaceCard>
                      ))
                    )}
                  </View>
                ) : tab === "obligations" ? (
                  <View style={{ gap: 10 }}>
                    <View style={styles.row}>
                      {canEditContracts ? (
                        <ActionChip
                          label="Add obligation"
                          icon="add"
                          variant="primary"
                          onPress={() => {
                            setOblErr(null);
                            setOblOpen(true);
                          }}
                        />
                      ) : null}
                      {canUseAi ? (
                        <ActionChip
                          testID="contract-extract-obligations-btn"
                          label={
                            busyAction === "obl" ||
                            (contractAiBusy && effectiveContractAiKind === "obligations")
                              ? "Extracting..."
                              : "AI extract"
                          }
                          icon="sparkles-outline"
                          variant="secondary"
                          disabled={contractAiBusy}
                          onPress={() => void triggerContractAi(c.id, "obligations")}
                        />
                      ) : null}
                    </View>
                    {ws.obligations.length === 0 ? (
                      <Empty
                        icon="checkbox-outline"
                        title="No obligations recorded"
                        message="Add recurring or deliverable obligations to monitor compliance."
                      />
                    ) : (
                      ws.obligations.map((ob) => (
                        <SurfaceCard key={ob.id} accentColor={colors.info}>
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "flex-start",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <Text
                              style={{
                                color: colors.ink,
                                fontFamily: fonts.sansBold,
                                fontSize: 15,
                                flex: 1,
                                minWidth: 0,
                              }}
                            >
                              {ob.title}
                            </Text>
                            <View style={{ flexShrink: 0 }}>
                              <StatusMarker status={ob.status} />
                            </View>
                          </View>
                          {ob.description ? <Text style={styles.muted}>{ob.description}</Text> : null}
                          <Text style={styles.mono}>
                            {[ob.due_on ? `Due ${formatShortDate(ob.due_on)}` : null, formatEnumLabel(ob.priority)]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                          {canEditContracts && ob.status !== "completed" ? (
                            <ActionChip
                              label={busyAction === ob.id ? "Updating..." : "Mark completed"}
                              icon="checkmark-outline"
                              variant="outline"
                              disabled={Boolean(busyAction)}
                              onPress={() =>
                                void runAction(
                                  ob.id,
                                  () => repo.updateContractObligationStatus(c.id, ob.id, "completed"),
                                  "Obligation marked completed.",
                                )
                              }
                            />
                          ) : null}
                        </SurfaceCard>
                      ))
                    )}
                  </View>
                ) : tab === "terms" ? (
                  ws.term_suggestions.length === 0 ? (
                    <Empty
                      icon="calendar-outline"
                      title="No term suggestions"
                      message="AI-extracted effective, expiry, and renewal term suggestions appear here for lawyer sign-off."
                    />
                  ) : (
                    <View style={{ gap: 10 }}>
                      <InlineBanner
                        tone="warning"
                        message="Accepting a term suggestion updates this contract's dates. Verify against the signed execution copy."
                      />
                      {ws.term_suggestions.map((ts) => {
                        const actionable = ts.status === "suggested" || ts.status === "pending";
                        return (
                          <SurfaceCard key={ts.id} accentColor={colors.brand}>
                            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                              <StatusMarker status={ts.status} />
                              {ts.source_attachment_name ? (
                                <Text style={[styles.label, { flex: 1, textAlign: "right" }]} numberOfLines={1}>
                                  {ts.source_attachment_name}
                                </Text>
                              ) : null}
                            </View>
                            <Fact label="Effective on" value={formatShortDate(ts.suggested_effective_on)} mono />
                            <Fact label="Expires on" value={formatShortDate(ts.suggested_expires_on)} mono />
                            <Fact label="Renewal on" value={formatShortDate(ts.suggested_renewal_on)} mono />
                            {ts.suggested_duration_months !== null ? (
                              <Fact label="Duration" value={`${ts.suggested_duration_months} months`} mono />
                            ) : null}
                            {canEditContracts && actionable ? (
                              <View style={styles.row}>
                                <ActionChip
                                  label={busyAction === ts.id ? "Saving..." : "Accept"}
                                  icon="checkmark-outline"
                                  variant="primary"
                                  disabled={Boolean(busyAction)}
                                  onPress={() =>
                                    void runAction(
                                      ts.id,
                                      () =>
                                        repo.decideContractTerm(
                                          c.id,
                                          ts.id,
                                          "accept",
                                          c.updated_at || ts.updated_at,
                                        ),
                                      "Term suggestion accepted.",
                                    )
                                  }
                                />
                                <ActionChip
                                  label="Reject"
                                  icon="close-outline"
                                  variant="danger"
                                  disabled={Boolean(busyAction)}
                                  onPress={() => {
                                    setRejectErr(null);
                                    setRejectTarget(ts);
                                  }}
                                />
                              </View>
                            ) : null}
                          </SurfaceCard>
                        );
                      })}
                    </View>
                  )
                ) : (
                  <View style={{ gap: 10 }}>
                    <InlineBanner
                      tone="warning"
                      message="Playbook comparison is an AI-assisted review aid. Confirm every flagged deviation manually."
                    />
                    <View style={styles.row}>
                      {canUseAi ? (
                        <ActionChip
                          testID="contract-compare-playbook-btn"
                          label={
                            busyAction === "pb" ||
                            (contractAiBusy && effectiveContractAiKind === "playbook")
                              ? "Comparing..."
                              : "Compare against playbook"
                          }
                          icon="shield-checkmark-outline"
                          variant="primary"
                          disabled={contractAiBusy}
                          onPress={() => void triggerContractAi(c.id, "playbook")}
                        />
                      ) : null}
                      {(canEditContracts ||
                        hasAnyCap(capabilities, ["contracts:manage_rules"])) &&
                      ws.playbook_rules.length === 0 ? (
                        <ActionChip
                          label={busyAction === "install-pb" ? "Installing..." : "Install default playbook"}
                          icon="add"
                          variant="secondary"
                          disabled={Boolean(busyAction)}
                          onPress={() =>
                            void runAction(
                              "install-pb",
                              () => repo.installDefaultPlaybook(c.id),
                              "Default playbook rules installed.",
                            )
                          }
                        />
                      ) : null}
                    </View>

                    {activeHits.length === 0 ? (
                      <Empty
                        icon="shield-checkmark-outline"
                        title="No playbook findings yet"
                        message={
                          ws.playbook_rules.length === 0
                            ? "Install the default playbook rules first, then compare extracted clauses."
                            : "Run Compare against playbook to check extracted clauses against your standards."
                        }
                      />
                    ) : (
                      activeHits.map((hit, idx) => (
                        <SurfaceCard
                          key={`${hit.rule_id}-${idx}`}
                          accentColor={
                            hit.status === "matched"
                              ? colors.success
                              : hit.status === "missing"
                                ? colors.danger
                                : colors.warning
                          }
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "flex-start",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <Text
                              style={{
                                color: colors.ink,
                                fontFamily: fonts.sansBold,
                                fontSize: 15,
                                flex: 1,
                                minWidth: 0,
                              }}
                            >
                              {hit.rule_name}
                            </Text>
                            <View style={{ flexShrink: 0 }}>
                              <StatusMarker status={hit.status} />
                            </View>
                          </View>
                          <Text style={styles.sectionLabel}>
                            {[formatEnumLabel(hit.clause_type), `${formatEnumLabel(hit.severity)} severity`].join(" · ")}
                          </Text>
                          {hit.detail ? <Text style={styles.body}>{hit.detail}</Text> : null}
                          {hit.expected_position ? (
                            <Text style={styles.label}>Expected: {hit.expected_position}</Text>
                          ) : null}
                        </SurfaceCard>
                      ))
                    )}

                    {ws.playbook_rules.length > 0 ? (
                      <View style={{ gap: 8, marginTop: 4 }}>
                        <SectionRule
                          title="Configured playbook rules"
                          count={ws.playbook_rules.length}
                          icon="shield-checkmark-outline"
                        />
                        {ws.playbook_rules.map((rule) => (
                          <SurfaceCard key={rule.id}>
                            <View
                              style={{
                                flexDirection: "row",
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                gap: 8,
                                flexWrap: "wrap",
                              }}
                            >
                              <Text
                                style={{
                                  color: colors.ink,
                                  fontFamily: fonts.sansSemiBold,
                                  fontSize: 14,
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                {rule.rule_name}
                              </Text>
                              <View style={{ flexShrink: 0 }}>
                                <StatusMarker status={rule.severity} />
                              </View>
                            </View>
                            <Text style={styles.muted}>{rule.expected_position}</Text>
                          </SurfaceCard>
                        ))}
                      </View>
                    ) : null}
                  </View>
                )}
              </>
            );
          })()
        ) : null}

        <SheetModal
          testID="contract-upload-doc-sheet"
          visible={uploadDocOpen}
          title="Upload contract document"
          subtitle="Choose the document role and pick a PDF, Word, or image file."
          closeDisabled={busyAction === "upload-doc"}
          onClose={() => {
            if (busyAction !== "upload-doc") setUploadDocOpen(false);
          }}
        >
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Document role</Text>
            <FilterChipRow<ContractAttachmentRole>
              value={uploadRole}
              onChange={setUploadRole}
              options={CONTRACT_ATTACHMENT_ROLES.map((role) => ({
                value: role,
                label: formatEnumLabel(role),
              }))}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Document date (optional)</Text>
            <NativeDatePicker
              testID="contract-upload-doc-date-picker"
              value={uploadDocDate}
              onChange={setUploadDocDate}
              onClear={() => setUploadDocDate(null)}
              label="Pick document date"
              confirmLabel="Set document date"
            />
          </View>
          <FocusedInput
            testID="contract-upload-notes"
            label="Notes (optional)"
            value={uploadNotes}
            onChangeText={setUploadNotes}
            placeholder="e.g., Executed copy signed by both parties"
            multiline
            numberOfLines={2}
          />
          {uploadErr ? (
            <InlineBanner tone="danger" message={uploadErr} />
          ) : null}
          <ActionChip
            testID="contract-upload-doc-pick"
            label={
              busyAction === "upload-doc"
                ? "Uploading..."
                : "Choose & upload file"
            }
            icon="cloud-upload-outline"
            variant="primary"
            fullWidth
            disabled={busyAction === "upload-doc"}
            onPress={async () => {
              if (!selectedId || busyAction === "upload-doc" || actionBusyRef.current) return;
              actionBusyRef.current = true;
              setBusyAction("upload-doc");
              setUploadErr(null);
              try {
                const picked = await pickBoundedDocumentBytes({
                  maxBytes: 25 * 1024 * 1024,
                });
                if (!picked) return;
                try {
                  await repo.uploadContractAttachment(selectedId, picked, {
                    attachment_role: uploadRole,
                    document_date: uploadDocDate,
                    notes: uploadNotes.trim() || null,
                  });
                  setUploadDocOpen(false);
                  setUploadNotes("");
                  setUploadDocDate(null);
                  toast.show(
                    `Uploaded ${picked.name} to contract.`,
                    "success",
                  );
                  workspace.reload();
                } finally {
                  picked.bytes.fill(0);
                }
              } catch (err) {
                setUploadErr(mutationFailureMessage(err));
              } finally {
                actionBusyRef.current = false;
                setBusyAction(null);
              }
            }}
          />
        </SheetModal>

        <SheetModal
          testID="contract-doc-meta-sheet"
          visible={Boolean(editAttTarget)}
          title="Edit document metadata"
          subtitle={editAttTarget?.original_filename}
          closeDisabled={busyAction === "edit-att"}
          onClose={() => {
            if (busyAction !== "edit-att") setEditAttTarget(null);
          }}
        >
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Document role</Text>
            <FilterChipRow<ContractAttachmentRole>
              value={editAttRole}
              onChange={setEditAttRole}
              options={CONTRACT_ATTACHMENT_ROLES.map((role) => ({
                value: role,
                label: formatEnumLabel(role),
              }))}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Document date (optional)</Text>
            <NativeDatePicker
              testID="contract-edit-doc-date-picker"
              value={editAttDate}
              onChange={setEditAttDate}
              onClear={() => setEditAttDate(null)}
              label="Pick document date"
              confirmLabel="Set document date"
            />
          </View>
          <FocusedInput
            testID="contract-doc-meta-notes"
            label="Notes (optional)"
            value={editAttNotes}
            onChangeText={setEditAttNotes}
            placeholder="Version notes or review comments..."
            multiline
            numberOfLines={2}
          />
          {editAttErr ? (
            <InlineBanner tone="danger" message={editAttErr} />
          ) : null}
          <ActionChip
            testID="contract-doc-meta-save"
            label={busyAction === "edit-att" ? "Saving..." : "Save metadata"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={busyAction === "edit-att"}
            onPress={async () => {
              if (!selectedId || !editAttTarget || busyAction === "edit-att" || actionBusyRef.current) return;
              actionBusyRef.current = true;
              setBusyAction("edit-att");
              setEditAttErr(null);
              try {
                await repo.updateContractAttachmentMetadata(
                  selectedId,
                  editAttTarget.id,
                  {
                    attachment_role: editAttRole,
                    document_date: editAttDate,
                    notes: editAttNotes.trim() || null,
                  },
                );
                setEditAttTarget(null);
                toast.show("Document metadata updated.", "success");
                workspace.reload();
              } catch (err) {
                setEditAttErr(mutationFailureMessage(err));
              } finally {
                actionBusyRef.current = false;
                setBusyAction(null);
              }
            }}
          />
        </SheetModal>

        <SheetModal
          testID="contract-redline-sheet"
          visible={Boolean(redlineTarget)}
          title="Redline tracked changes"
          subtitle={redlineTarget?.original_filename}
          onClose={() => setRedlineTarget(null)}
        >
          {redlineLoading ? (
            <SkeletonRows count={3} />
          ) : redlineErr ? (
            <InlineBanner tone="danger" message={redlineErr} />
          ) : redlineData ? (
            <View style={{ gap: 10 }}>
              <CounterStrip
                items={[
                  {
                    key: "ins",
                    label: "Insertions",
                    value: redlineData.insertion_count,
                    tone: "success",
                  },
                  {
                    key: "del",
                    label: "Deletions",
                    value: redlineData.deletion_count,
                    tone: "danger",
                  },
                  {
                    key: "mov",
                    label: "Moves",
                    value: redlineData.move_count,
                    tone: "info",
                  },
                ]}
              />
              {redlineData.changes.length === 0 ? (
                <Text style={styles.muted}>
                  No tracked changes found in this Word document.
                </Text>
              ) : (
                redlineData.changes.slice(0, 50).map((ch) => (
                  <SurfaceCard
                    key={`${ch.index}-${ch.paragraph_index}`}
                    accentColor={
                      ch.kind === "deletion"
                        ? colors.danger
                        : ch.kind === "insertion"
                          ? colors.success
                          : colors.info
                    }
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <Text
                        style={[
                          styles.label,
                          { flex: 1, minWidth: 0 },
                        ]}
                      >
                        {[
                          `Para ${ch.paragraph_index + 1}`,
                          ch.author,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      <View style={{ flexShrink: 0 }}>
                        <StatusMarker status={ch.kind} />
                      </View>
                    </View>
                    <Text selectable style={styles.body}>
                      {ch.text}
                    </Text>
                  </SurfaceCard>
                ))
              )}
            </View>
          ) : null}
        </SheetModal>

        <SheetModal
          testID="contract-obligation-sheet"
          visible={oblOpen}
          title="Add contract obligation"
          closeDisabled={Boolean(busyAction)}
          onClose={() => {
            if (!busyAction) setOblOpen(false);
          }}
        >
          <FocusedInput
            label="Obligation title *"
            value={oblTitle}
            onChangeText={setOblTitle}
            placeholder="e.g., Annual insurance certificate delivery"
          />
          <FocusedInput
            label="Notes"
            value={oblDesc}
            onChangeText={setOblDesc}
            placeholder="Details or deliverables..."
            multiline
            numberOfLines={3}
          />
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Due date (optional)</Text>
            <NativeDatePicker
              testID="contract-obligation-due-date-picker"
              value={oblDueOn}
              onChange={setOblDueOn}
              onClear={() => setOblDueOn(null)}
              label="Pick due date"
              confirmLabel="Set due date"
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Priority</Text>
            <FilterChipRow<"low" | "medium" | "high">
              value={oblPriority}
              onChange={setOblPriority}
              options={[
                { value: "low", label: "Low" },
                { value: "medium", label: "Medium" },
                { value: "high", label: "High" },
              ]}
            />
          </View>
          {oblErr ? <InlineBanner tone="danger" message={oblErr} /> : null}
          <ActionChip
            label={busyAction === "add-obl" ? "Saving..." : "Save obligation"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={!oblTitle.trim() || Boolean(busyAction)}
            onPress={async () => {
              if (!selectedId || busyAction || actionBusyRef.current) return;
              actionBusyRef.current = true;
              setBusyAction("add-obl");
              setOblErr(null);
              try {
                await repo.createContractObligation(selectedId, {
                  title: oblTitle.trim(),
                  description: oblDesc.trim() || null,
                  due_on: oblDueOn,
                  priority: oblPriority,
                });
                setOblOpen(false);
                setOblTitle("");
                setOblDesc("");
                setOblDueOn(null);
                setOblPriority("medium");
                toast.show("Obligation added.", "success");
                workspace.reload();
              } catch (err) {
                setOblErr(mutationFailureMessage(err));
              } finally {
                actionBusyRef.current = false;
                setBusyAction(null);
              }
            }}
          />
        </SheetModal>

        <ConfirmSheet
          testID="contract-term-reject-confirm"
          visible={Boolean(rejectTarget)}
          title="Reject term suggestion?"
          message="This marks the extracted dates as rejected and leaves the contract's current dates unchanged."
          confirmLabel="Reject suggestion"
          destructive
          busy={Boolean(busyAction)}
          error={rejectErr}
          onCancel={() => {
            if (!busyAction) {
              setRejectTarget(null);
              setRejectErr(null);
            }
          }}
          onConfirm={async () => {
            if (!rejectTarget || !selectedId) return;
            setRejectErr(null);
            const ok = await runAction(
              rejectTarget.id,
              () =>
                repo.decideContractTerm(
                  selectedId,
                  rejectTarget.id,
                  "reject",
                  activeContract?.updated_at || rejectTarget.updated_at,
                ),
              "Term suggestion rejected.",
              (msg) => setRejectErr(msg),
            );
            if (ok) {
              setRejectTarget(null);
              setRejectErr(null);
            }
          }}
        />
      </ScrollView>
    );
  }

  const allContracts =
    list.resource.state === "ready"
      ? dedupeByKey(
          [...list.resource.data.contracts, ...extraContracts],
          (item) => item.id,
        )
      : [];

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={list.resource.state === "loading"}
          onRefresh={list.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-contracts"
        eyebrow="Commercial Agreements"
        title="Contracts"
        subtitle="Review clauses, track obligations, approve term suggestions, and compare playbooks."
        action={
          canEditContracts ? (
            <ActionChip
              label="New contract"
              icon="add"
              variant="primary"
              onPress={() => {
                setCErr(null);
                setCreateOpen(true);
              }}
            />
          ) : undefined
        }
      />

      <SearchBar
        value={searchText}
        onChangeText={setSearchText}
        onSubmit={() => setAppliedQuery(searchText.trim())}
        onClear={() => {
          setSearchText("");
          setAppliedQuery("");
        }}
        placeholder="Search by contract code, title, or counterparty..."
      />

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={list.resource.error.message}
          actionLabel="Retry"
          onAction={list.reload}
        />
      ) : allContracts.length === 0 ? (
        <Empty
          icon="document-text-outline"
          title="No contracts found"
          message="Create a contract record or clear your search filter."
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Contracts"
            count={allContracts.length}
            icon="document-text-outline"
          />
          {allContracts.map((c) => (
            <SurfaceCard
              key={c.id}
              accentColor={colors.success}
              onPress={() => setSelectedId(c.id)}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <Text
                  style={[
                    styles.mono,
                    {
                      color: colors.brand,
                      fontFamily: fonts.sansBold,
                      flex: 1,
                      minWidth: 0,
                    },
                  ]}
                >
                  {c.contract_code}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={c.status} />
                </View>
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
                {c.title}
              </Text>
              <Text style={styles.muted}>
                {[
                  c.counterparty_name,
                  c.expires_on ? `Expires ${formatShortDate(c.expires_on)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </SurfaceCard>
          ))}
          {nextCursor ? (
            <ActionChip
              testID="contracts-load-more"
              label={loadingMore ? "Loading..." : "Load more contracts"}
              variant="outline"
              fullWidth
              disabled={loadingMore}
              onPress={() => void loadMoreContracts()}
            />
          ) : null}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="New contract"
        closeDisabled={busyAction === "create"}
        onClose={() => {
          if (busyAction !== "create") setCreateOpen(false);
        }}
      >
        <FocusedInput
          label="Contract title *"
          value={cTitle}
          onChangeText={setCTitle}
          placeholder="e.g., Cloud Vendor MSA"
        />
        <FocusedInput
          label="Contract code *"
          value={cCode}
          onChangeText={setCCode}
          placeholder="e.g., CON-2026-014"
          autoCapitalize="characters"
        />
        <FocusedInput
          label="Contract type *"
          value={cType}
          onChangeText={setCType}
          placeholder="MSA / NDA / SaaS / Employment"
        />
        <FocusedInput
          label="Counterparty"
          value={cParty}
          onChangeText={setCParty}
          placeholder="Counterparty organization"
        />
        {cErr ? <InlineBanner tone="danger" message={cErr} /> : null}
        <ActionChip
          label={busyAction === "create" ? "Creating..." : "Create contract"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busyAction === "create"}
          onPress={async () => {
            if (busyAction === "create" || actionBusyRef.current) return;
            if (!cTitle.trim() || !cCode.trim()) {
              setCErr("Enter both a contract title and contract code.");
              return;
            }
            actionBusyRef.current = true;
            setBusyAction("create");
            setCErr(null);
            try {
              const created = await repo.createContract({
                title: cTitle.trim(),
                contract_code: cCode.trim().toUpperCase(),
                contract_type: cType.trim() || "Commercial",
                counterparty_name: cParty.trim() || null,
              });
              setCreateOpen(false);
              setCTitle("");
              setCCode("");
              setCParty("");
              toast.show("Contract created.", "success");
              list.reload();
              setSelectedId(created.id);
            } catch (err) {
              setCErr(mutationFailureMessage(err));
            } finally {
              actionBusyRef.current = false;
              setBusyAction(null);
            }
          }}
        />
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// IP OPERATIONS SUITE SCREEN (Portfolio, Renewals, Daily Docket, Patents, Watch)
// ============================================================================
type WatchDispositionChoice =
  | "relevant"
  | "monitor"
  | "not_relevant"
  | "reviewing"
  | "client_instruction";

export function IpSuiteScreen({
  repo,
  capabilities,
  initialDocketId,
  onOpenIpDocket,
  backHandler,
}: {
  repo: ContractsIpOpsRepository;
  capabilities?: string[];
  initialDocketId?: string;
  onOpenIpDocket?: (docketId: string) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canDecideWatch = hasAnyCap(capabilities, ["ip:watch_manage", "ip:write", "matters:write"]);
  const [tab, setTab] = useState<"portfolio" | "renewals" | "docket" | "patents" | "watch">("portfolio");

  // Native IP Docket detail state
  const [selectedDocketId, setSelectedDocketId] = useState<string | null>(initialDocketId ?? null);
  const [selectedApplicationId, setSelectedApplicationId] = useState<string | null>(null);
  const [selectedDocketSnapshot, setSelectedDocketSnapshot] = useState<IpPortfolioItem | null>(null);

  useEffect(() => {
    if (initialDocketId) {
      setSelectedDocketId(initialDocketId);
      setSelectedApplicationId(null);
    }
  }, [initialDocketId]);

  const openDocket = (docketId: string, snapshot?: IpPortfolioRowWithAppId) => {
    setSelectedDocketId(docketId);
    setSelectedApplicationId(snapshot ? ipPortfolioRowKey(snapshot) : null);
    setSelectedDocketSnapshot(snapshot ?? null);
  };

  const closeDocket = () => {
    setSelectedDocketId(null);
    setSelectedApplicationId(null);
    setSelectedDocketSnapshot(null);
  };

  // Wire unified top-bar & hardware back when inside a native IP docket detail view
  useEffect(() => {
    if (!backHandler) return undefined;
    if (selectedDocketId && !initialDocketId) {
      const handleBack = () => {
        setSelectedDocketId(null);
        setSelectedApplicationId(null);
        setSelectedDocketSnapshot(null);
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    backHandler.current = null;
    return undefined;
  }, [backHandler, selectedDocketId, initialDocketId]);

  // Portfolio search (250ms debounced) & pagination
  const [portfolioSearch, setPortfolioSearch] = useState("");
  const [portfolioQuery, setPortfolioQuery] = useState("");
  const [extraPortfolio, setExtraPortfolio] = useState<IpPortfolioItem[]>([]);
  const [portfolioCursor, setPortfolioCursor] = useState<string | null>(null);
  const [loadingMorePortfolio, setLoadingMorePortfolio] = useState(false);
  const portfolioPageEpochRef = useRef(0);
  const loadingMorePortfolioRef = useRef(false);

  useEffect(() => {
    const trimmed = portfolioSearch.trim();
    if (trimmed === portfolioQuery) return undefined;
    if (trimmed === "") {
      setPortfolioQuery("");
      return undefined;
    }
    const timer = setTimeout(() => {
      setPortfolioQuery(trimmed);
    }, 250);
    return () => clearTimeout(timer);
  }, [portfolioSearch, portfolioQuery]);

  // Patents independent search, status scope & detail sheet
  const [patentSearch, setPatentSearch] = useState("");
  const [patentQuery, setPatentQuery] = useState("");
  const [patentScope, setPatentScope] = useState<"active" | "terminal" | "all">("active");
  const [extraPatents, setExtraPatents] = useState<PatentFamilyItem[]>([]);
  const [patentCursor, setPatentCursor] = useState<string | null>(null);
  const [loadingMorePatents, setLoadingMorePatents] = useState(false);
  const [selectedPatent, setSelectedPatent] = useState<PatentFamilyItem | null>(null);
  const patentsPageEpochRef = useRef(0);
  const loadingMorePatentsRef = useRef(false);

  // Watch pagination & legal-compliant review sheet
  const [extraWatchHits, setExtraWatchHits] = useState<IpWatchHitItem[]>([]);
  const [watchCursor, setWatchCursor] = useState<string | null>(null);
  const [loadingMoreWatch, setLoadingMoreWatch] = useState(false);
  const [reviewHit, setReviewHit] = useState<IpWatchHitItem | null>(null);
  const [watchChoice, setWatchChoice] = useState<WatchDispositionChoice>("relevant");
  const [watchReason, setWatchReason] = useState("");
  const [sourceConfirmed, setSourceConfirmed] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchErr, setWatchErr] = useState<string | null>(null);
  const watchPageEpochRef = useRef(0);
  const loadingMoreWatchRef = useRef(false);

  const portfolio = useResource(
    `ip-portfolio:${portfolioQuery}`,
    (signal) => repo.ipPortfolio(portfolioQuery || undefined, null, signal),
    tab === "portfolio" || Boolean(selectedDocketId),
  );
  useEffect(() => {
    portfolioPageEpochRef.current += 1;
    if (portfolio.resource.state === "ready") {
      setExtraPortfolio([]);
      setPortfolioCursor(portfolio.resource.data.next_cursor);
    }
  }, [portfolio.resource]);

  const renewals = useResource(
    "ip-renewals",
    (signal) => repo.ipRenewals(signal),
    tab === "renewals" || Boolean(selectedDocketId),
  );
  const dailyDocket = useResource(
    "ip-daily-docket",
    (signal) => repo.ipDailyDocket(signal),
    tab === "docket" || Boolean(selectedDocketId),
  );
  const patents = useResource(
    `ip-patents:${patentScope}:${patentQuery}`,
    (signal) => repo.ipPatentFamilies(patentQuery || undefined, patentScope, null, signal),
    tab === "patents",
  );
  useEffect(() => {
    patentsPageEpochRef.current += 1;
    if (patents.resource.state === "ready") {
      setExtraPatents([]);
      setPatentCursor(patents.resource.data.next_cursor);
    }
  }, [patents.resource]);

  const watch = useResource(
    "ip-watch",
    (signal) => repo.ipWatchWorkspace(null, signal),
    tab === "watch",
  );
  useEffect(() => {
    watchPageEpochRef.current += 1;
    if (watch.resource.state === "ready") {
      setExtraWatchHits([]);
      setWatchCursor(watch.resource.data.next_hits_cursor);
    }
  }, [watch.resource]);

  const openWatchReview = (hit: IpWatchHitItem, defaultChoice: WatchDispositionChoice = "relevant") => {
    setReviewHit(hit);
    setWatchChoice(defaultChoice);
    setWatchReason(hit.disposition_reason ?? "");
    setSourceConfirmed(false);
    setWatchErr(null);
  };

  const allPortfolioRows =
    portfolio.resource.state === "ready"
      ? dedupeByKey(
          [...portfolio.resource.data.rows, ...extraPortfolio],
          (row) => ipPortfolioRowKey(row as IpPortfolioRowWithAppId),
        )
      : [];
  const allPatents =
    patents.resource.state === "ready"
      ? dedupeByKey(
          [...patents.resource.data.families, ...extraPatents],
          (fam) => fam.id,
        )
      : [];
  const allWatchHits =
    watch.resource.state === "ready"
      ? dedupeByKey(
          [...watch.resource.data.hits, ...extraWatchHits],
          (hit) => hit.id,
        )
      : [];

  const markByDocketId = new Map<string, string>();
  for (const row of allPortfolioRows) {
    if (row.docket_id && row.mark_name && !markByDocketId.has(row.docket_id)) {
      markByDocketId.set(row.docket_id, row.mark_name);
    }
  }
  if (renewals.resource.state === "ready") {
    for (const item of renewals.resource.data.items) {
      if (item.docket_id && item.title && !markByDocketId.has(item.docket_id)) {
        markByDocketId.set(item.docket_id, item.title);
      }
    }
  }

  // --- Sub-view: Native IP Docket Detail ---
  if (selectedDocketId) {
    const activeDocket =
      (selectedApplicationId
        ? allPortfolioRows.find(
            (r) => ipPortfolioRowKey(r as IpPortfolioRowWithAppId) === selectedApplicationId,
          )
        : undefined) ??
      allPortfolioRows.find((r) => r.docket_id === selectedDocketId) ??
      (selectedDocketSnapshot?.docket_id === selectedDocketId ? selectedDocketSnapshot : null);
    const activeDocketId = activeDocket?.docket_id ?? selectedDocketId;
    const matchingRenewals =
      renewals.resource.state === "ready"
        ? renewals.resource.data.items.filter((item) => item.docket_id === activeDocketId)
        : [];
    const matchingEscalations =
      dailyDocket.resource.state === "ready"
        ? dailyDocket.resource.data.escalations.filter((esc) => esc.docket_id === activeDocketId)
        : [];
    const isRefreshingDetail =
      portfolio.resource.state === "loading" ||
      renewals.resource.state === "loading" ||
      dailyDocket.resource.state === "loading";
    const appNumbers = activeDocket
      ? activeDocket.application_numbers.length > 0
        ? activeDocket.application_numbers.join(", ")
        : activeDocket.application_number
      : matchingRenewals[0]?.primary_identifier ?? null;
    const niceClassesText = activeDocket?.nice_classes.length
      ? activeDocket.nice_classes.map((c) => `Class ${c}`).join(", ")
      : null;
    const jurisdictionOffice = activeDocket
      ? [activeDocket.jurisdiction, activeDocket.office].filter(Boolean).join(" · ") || null
      : null;
    const proprietorsText = activeDocket
      ? activeDocket.proprietors.length > 0
        ? activeDocket.proprietors.join(", ")
        : activeDocket.proprietor_name
      : null;

    return (
      <ScrollView
        testID="ip-docket-detail"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshingDetail}
            onRefresh={() => {
              portfolio.reload();
              renewals.reload();
              dailyDocket.reload();
            }}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        <ActionChip
          testID="ip-docket-back"
          label="Back to IP portfolio"
          icon="arrow-back-outline"
          variant="outline"
          onPress={closeDocket}
        />

        {!activeDocket && portfolio.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : !activeDocket && portfolio.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={portfolio.resource.error.message}
            actionLabel="Retry"
            onAction={portfolio.reload}
          />
        ) : (
          <>
            <RegisterHeader
              eyebrow="IP Docket"
              title={activeDocket?.mark_name ?? matchingRenewals[0]?.title ?? "Trademark docket"}
              editorial
              subtitle={
                [
                  appNumbers ? `App #${appNumbers}` : null,
                  jurisdictionOffice,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
            />

            <View style={styles.row}>
              {activeDocket?.filing_phase ? (
                <StatusMarker status={activeDocket.filing_phase} />
              ) : null}
              {activeDocket?.docket_status &&
              activeDocket.docket_status !== activeDocket.filing_phase ? (
                <StatusMarker status={activeDocket.docket_status} />
              ) : null}
              {!activeDocket?.filing_phase && !activeDocket?.docket_status ? (
                <StatusMarker status={matchingRenewals[0]?.state ?? "active"} />
              ) : null}
              {activeDocket?.registry_sync_state ? (
                <StatusMarker
                  status={activeDocket.registry_sync_state}
                  label={`Registry: ${formatEnumLabel(activeDocket.registry_sync_state)}`}
                />
              ) : null}
            </View>

            {activeDocket &&
            !activeDocket.record_complete &&
            activeDocket.incomplete_reasons.length > 0 ? (
              <InlineBanner
                tone="warning"
                message={`Incomplete docket record: ${activeDocket.incomplete_reasons.map(formatEnumLabel).join(", ")}.`}
              />
            ) : null}

            {activeDocket ? (
              <>
                <CounterStrip
                  items={[
                    {
                      key: "open",
                      label: "Open",
                      value: activeDocket.open_deadline_count,
                      tone: "info",
                    },
                    {
                      key: "unconfirmed",
                      label: "Unconfirmed",
                      value: activeDocket.unconfirmed_deadline_count,
                      tone: activeDocket.unconfirmed_deadline_count > 0 ? "warning" : "default",
                    },
                    {
                      key: "overdue",
                      label: "Overdue",
                      value: activeDocket.overdue_deadline_count,
                      tone: activeDocket.overdue_deadline_count > 0 ? "danger" : "default",
                    },
                  ]}
                />

                <SurfaceCard
                  accentColor={
                    activeDocket.overdue_deadline_count > 0
                      ? colors.danger
                      : activeDocket.unconfirmed_deadline_count > 0
                        ? colors.warning
                        : colors.brand
                  }
                >
                  <Fact label="Mark name" value={activeDocket.mark_name} />
                  <Fact label="Application number(s)" value={appNumbers} mono />
                  <Fact label="Nice classes" value={niceClassesText} mono />
                  <Fact
                    label="Filing phase"
                    value={activeDocket.filing_phase ? formatEnumLabel(activeDocket.filing_phase) : null}
                  />
                  <Fact
                    label="Docket status"
                    value={activeDocket.docket_status ? formatEnumLabel(activeDocket.docket_status) : null}
                  />
                  <Fact label="Jurisdiction / Office" value={jurisdictionOffice} />
                  <Fact label="Proprietor" value={proprietorsText} />
                  <Fact label="Client" value={activeDocket.client_name} />
                  <Fact label="Responsible lawyer" value={activeDocket.responsible_lawyer} />
                  <Fact
                    label="Application date"
                    value={
                      activeDocket.application_date
                        ? formatShortDate(activeDocket.application_date)
                        : null
                    }
                    mono
                  />
                  <Fact
                    label="Renewal due date"
                    value={
                      activeDocket.renewal_due_date
                        ? formatShortDate(activeDocket.renewal_due_date)
                        : null
                    }
                    mono
                  />
                </SurfaceCard>
              </>
            ) : (
              <InlineBanner
                tone="info"
                message="This docket was not returned in the current portfolio page. Upcoming renewals and escalations matched from the IP feeds appear below."
              />
            )}

            <View style={{ gap: 8 }}>
              <SectionRule
                title="Upcoming renewals"
                count={matchingRenewals.length}
                icon="time-outline"
              />
              {renewals.resource.state === "loading" ? (
                <SkeletonRows count={2} />
              ) : matchingRenewals.length > 0 ? (
                matchingRenewals.map((item, idx) => (
                  <SurfaceCard
                    key={`${item.id}-${idx}`}
                    accentColor={
                      item.calendar_phase === "overdue"
                        ? colors.danger
                        : item.action_required
                          ? colors.warning
                          : colors.success
                    }
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1 }}>
                        {item.title}
                      </Text>
                      <StatusMarker status={item.state} />
                    </View>
                    <Text style={styles.mono}>
                      {[
                        item.primary_identifier,
                        item.renewal_due_on ? `Renewal ${formatShortDate(item.renewal_due_on)}` : null,
                        item.grace_deadline_on ? `Grace ${formatShortDate(item.grace_deadline_on)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {item.action_required || item.state_reconciliation_required ? (
                      <View style={styles.row}>
                        {item.action_required ? (
                          <StatusMarker
                            status={item.calendar_phase === "overdue" ? "overdue" : "warning"}
                            label={formatEnumLabel(item.action_required_code)}
                          />
                        ) : null}
                        {item.state_reconciliation_required ? (
                          <StatusMarker status="stale" label="Reconciliation needed" />
                        ) : null}
                      </View>
                    ) : null}
                  </SurfaceCard>
                ))
              ) : (
                <Text style={styles.muted}>No upcoming renewal terms returned for this docket.</Text>
              )}
            </View>

            <View style={{ gap: 8 }}>
              <SectionRule
                title="Upcoming deadlines & escalations"
                count={matchingEscalations.length}
                icon="alarm-outline"
              />
              {dailyDocket.resource.state === "loading" ? (
                <SkeletonRows count={2} />
              ) : matchingEscalations.length > 0 ? (
                matchingEscalations.map((esc, idx) => (
                  <SurfaceCard
                    key={`${esc.coverage_id}-${idx}`}
                    accentColor={esc.critical ? colors.danger : colors.warning}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                        {formatEnumLabel(esc.reason)}
                      </Text>
                      <View style={{ flexShrink: 0 }}>
                        <StatusMarker
                          status={esc.critical ? "critical" : "warning"}
                          label={esc.critical ? "Critical" : "Attention"}
                        />
                      </View>
                    </View>
                    <Text style={styles.muted}>
                      {activeDocket?.mark_name
                        ? [activeDocket.mark_name, appNumbers ? `App #${appNumbers}` : null]
                            .filter(Boolean)
                            .join(" · ")
                        : "Linked docket"}
                    </Text>
                  </SurfaceCard>
                ))
              ) : (
                <Text style={styles.muted}>No active deadline escalations reported for this docket.</Text>
              )}
            </View>

            {onOpenIpDocket ? (
              <ActionChip
                testID="ip-docket-source-record"
                label="Open verified source snapshot"
                icon="open-outline"
                variant="secondary"
                fullWidth
                onPress={() => onOpenIpDocket(activeDocketId)}
              />
            ) : null}
          </>
        )}
      </ScrollView>
    );
  }

  const headerAndTabs = (
    <View style={{ gap: 14 }}>
      <RegisterHeader
        testID="screen-ip-hub"
        eyebrow="Intellectual Property"
        title="IP"
        subtitle="Trademark portfolio, renewals, daily docket coverage, patent families, and journal watch."
      />

      <HorizontalTabStrip
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "portfolio", label: "Portfolio" },
          { value: "renewals", label: "Renewals" },
          { value: "docket", label: "Deadlines" },
          { value: "patents", label: "Patents" },
          { value: "watch", label: "Watch" },
        ]}
      />
    </View>
  );

  const loadMorePortfolio = async () => {
    if (!portfolioCursor || loadingMorePortfolio || loadingMorePortfolioRef.current) return;
    const epoch = portfolioPageEpochRef.current;
    const querySnapshot = portfolioQuery;
    loadingMorePortfolioRef.current = true;
    setLoadingMorePortfolio(true);
    try {
      const page = await repo.ipPortfolio(querySnapshot || undefined, portfolioCursor);
      if (portfolioPageEpochRef.current !== epoch) return;
      setExtraPortfolio((prev) =>
        dedupeByKey(
          [...prev, ...page.rows],
          (row) => ipPortfolioRowKey(row as IpPortfolioRowWithAppId),
        ),
      );
      setPortfolioCursor(page.next_cursor);
    } catch (err) {
      if (portfolioPageEpochRef.current !== epoch) return;
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      loadingMorePortfolioRef.current = false;
      setLoadingMorePortfolio(false);
    }
  };

  if (tab === "portfolio") {
    const portfolioReady = portfolio.resource.state === "ready";
    const portfolioHeader = (
      <View style={{ gap: 12 }}>
        {headerAndTabs}
        <SearchBar
          testID="ip-portfolio-search"
          value={portfolioSearch}
          onChangeText={setPortfolioSearch}
          onSubmit={() => setPortfolioQuery(portfolioSearch.trim())}
          onClear={() => {
            setPortfolioSearch("");
            setPortfolioQuery("");
          }}
          placeholder="Search mark, application no., proprietor..."
        />
        {portfolio.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : portfolio.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={portfolio.resource.error.message}
            actionLabel="Retry"
            onAction={portfolio.reload}
          />
        ) : (
          <>
            {portfolio.resource.data.counts ? (
              <CounterStrip
                items={[
                  { key: "total", label: "Dockets", value: portfolio.resource.data.counts.total },
                  {
                    key: "overdue",
                    label: "Overdue",
                    value: portfolio.resource.data.counts.overdue_records,
                    tone: "danger",
                  },
                  {
                    key: "unconf",
                    label: "Unconfirmed",
                    value: portfolio.resource.data.counts.unconfirmed_deadline_records,
                    tone: "warning",
                  },
                  {
                    key: "inc",
                    label: "Incomplete",
                    value: portfolio.resource.data.counts.incomplete_records,
                    tone: "info",
                  },
                ]}
              />
            ) : null}
            {allPortfolioRows.length > 0 ? (
              <SectionRule
                title="Trademark portfolio"
                count={portfolio.resource.data.total ?? allPortfolioRows.length}
                icon="ribbon-outline"
              />
            ) : null}
          </>
        )}
      </View>
    );

    return (
      <FlatList<IpPortfolioItem>
        data={portfolioReady ? allPortfolioRows : []}
        keyExtractor={(row) => ipPortfolioRowKey(row as IpPortfolioRowWithAppId)}
        initialNumToRender={12}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={portfolio.resource.state === "loading"}
            onRefresh={portfolio.reload}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
        ListHeaderComponent={portfolioHeader}
        ListEmptyComponent={
          portfolioReady ? (
            <Empty
              icon="ribbon-outline"
              title="No trademark dockets"
              message="No permitted trademark records matched this query."
            />
          ) : undefined
        }
        ListFooterComponent={
          portfolioReady && portfolioCursor ? (
            <ActionChip
              testID="ip-portfolio-load-more"
              label={loadingMorePortfolio ? "Loading..." : "Load more dockets"}
              variant="outline"
              fullWidth
              disabled={loadingMorePortfolio}
              onPress={() => void loadMorePortfolio()}
            />
          ) : undefined
        }
        renderItem={({ item: row }) => {
          const rowWithApp = row as IpPortfolioRowWithAppId;
          const rowTestSuffix = rowWithApp.application_id?.trim() || row.docket_id;
          return (
            <SurfaceCard
              testID={`ip-portfolio-row-${rowTestSuffix}`}
              accentColor={
                row.overdue_deadline_count > 0
                  ? colors.danger
                  : row.unconfirmed_deadline_count > 0
                    ? colors.warning
                    : colors.brand
              }
              onPress={() => openDocket(row.docket_id, rowWithApp)}
            >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5, flex: 1, minWidth: 0 }}>
                {row.mark_name}
              </Text>
              <View style={{ flexShrink: 0 }}>
                <StatusMarker status={row.filing_phase ?? row.docket_status} />
              </View>
            </View>
            <Text style={styles.mono}>
              {[
                row.application_number ? `App #${row.application_number}` : null,
                row.nice_classes.length ? `Class ${row.nice_classes.join(", ")}` : null,
                row.jurisdiction ?? row.office,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <Text style={styles.muted}>
              {[
                row.proprietor_name || row.client_name,
                row.application_date ? `Filed ${formatShortDate(row.application_date)}` : null,
                row.renewal_due_date ? `Renewal ${formatShortDate(row.renewal_due_date)}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {row.overdue_deadline_count > 0 || row.unconfirmed_deadline_count > 0 ? (
              <View style={styles.row}>
                {row.overdue_deadline_count > 0 ? (
                  <StatusMarker
                    status="overdue"
                    label={`${row.overdue_deadline_count} overdue`}
                  />
                ) : null}
                {row.unconfirmed_deadline_count > 0 ? (
                  <StatusMarker
                    status="pending"
                    label={`${row.unconfirmed_deadline_count} unconfirmed`}
                  />
                ) : null}
              </View>
            ) : null}
          </SurfaceCard>
          );
        }}
      />
    );
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "renewals" && renewals.resource.state === "loading") ||
            (tab === "docket" && dailyDocket.resource.state === "loading") ||
            (tab === "patents" && patents.resource.state === "loading") ||
            (tab === "watch" && watch.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "renewals") renewals.reload();
            if (tab === "docket") dailyDocket.reload();
            if (tab === "patents") patents.reload();
            if (tab === "watch") watch.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      {headerAndTabs}

      {tab === "renewals" ? (
        renewals.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : renewals.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={renewals.resource.error.message}
            actionLabel="Retry"
            onAction={renewals.reload}
          />
        ) : (
          <View style={{ gap: 10 }}>
            <CounterStrip
              items={[
                { key: "total", label: "Total", value: renewals.resource.data.counts.total },
                { key: "due", label: "Due", value: renewals.resource.data.counts.due, tone: "warning" },
                { key: "act", label: "Action", value: renewals.resource.data.counts.action_required, tone: "info" },
                { key: "over", label: "Overdue", value: renewals.resource.data.counts.overdue, tone: "danger" },
              ]}
            />
            {renewals.resource.data.items.length === 0 ? (
              <Empty
                icon="time-outline"
                title="No active renewal terms"
                message="Upcoming trademark renewals and client renewal instructions will appear here."
              />
            ) : (
              renewals.resource.data.items.map((item, idx) => (
                <SurfaceCard
                  key={`${item.id}-${idx}`}
                  accentColor={
                    item.calendar_phase === "overdue"
                      ? colors.danger
                      : item.action_required
                        ? colors.warning
                        : colors.success
                  }
                  onPress={item.docket_id ? () => openDocket(item.docket_id) : undefined}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5, flex: 1, minWidth: 0 }}>
                      {item.title}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker status={item.state} />
                    </View>
                  </View>
                  <Text style={styles.mono}>
                    {[
                      item.primary_identifier,
                      item.renewal_due_on ? `Renewal ${formatShortDate(item.renewal_due_on)}` : null,
                      item.grace_deadline_on ? `Grace ${formatShortDate(item.grace_deadline_on)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {item.action_required || item.state_reconciliation_required ? (
                    <View style={styles.row}>
                      {item.action_required ? (
                        <StatusMarker
                          status={item.calendar_phase === "overdue" ? "overdue" : "warning"}
                          label={formatEnumLabel(item.action_required_code)}
                        />
                      ) : null}
                      {item.state_reconciliation_required ? (
                        <StatusMarker status="stale" label="Reconciliation needed" />
                      ) : null}
                    </View>
                  ) : null}
                </SurfaceCard>
              ))
            )}
          </View>
        )
      ) : tab === "docket" ? (
        dailyDocket.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : dailyDocket.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={dailyDocket.resource.error.message}
            actionLabel="Retry"
            onAction={dailyDocket.reload}
          />
        ) : (
          <View style={{ gap: 12 }}>
            {!dailyDocket.resource.data.counts_are_complete ||
            dailyDocket.resource.data.stale_sources.length > 0 ? (
              <InlineBanner
                tone="warning"
                message={`Incomplete coverage counts — stale source${dailyDocket.resource.data.stale_sources.length === 1 ? "" : "s"}: ${dailyDocket.resource.data.stale_sources.map(formatEnumLabel).join(", ") || "unknown"}. Missing numbers are shown as Unknown (stale), never zero.`}
              />
            ) : null}

            {dailyDocket.resource.data.escalations.length > 0 ? (
              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Coverage escalations"
                  count={dailyDocket.resource.data.escalations.length}
                  icon="alert-circle-outline"
                />
                {dailyDocket.resource.data.escalations.map((esc, idx) => (
                  <SurfaceCard
                    key={`${esc.coverage_id}-${idx}`}
                    accentColor={esc.critical ? colors.danger : colors.warning}
                    onPress={esc.docket_id ? () => openDocket(esc.docket_id) : undefined}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                        {formatEnumLabel(esc.reason)}
                      </Text>
                      <View style={{ flexShrink: 0 }}>
                        <StatusMarker
                          status={esc.critical ? "critical" : "warning"}
                          label={esc.critical ? "Critical" : "Attention"}
                        />
                      </View>
                    </View>
                    <Text style={styles.muted}>
                      {markByDocketId.get(esc.docket_id) || "Linked docket"}
                    </Text>
                  </SurfaceCard>
                ))}
              </View>
            ) : null}

            <SectionRule
              title="Counsel queues"
              count={dailyDocket.resource.data.queues.length}
              icon="alarm-outline"
            />
            {dailyDocket.resource.data.queues.length === 0 ? (
              <Empty
                icon="calendar-outline"
                title="Daily IP docket is clear"
                message="No active deadline queues are currently reported."
              />
            ) : (
              dailyDocket.resource.data.queues.map((q) => {
                const fmtCount = (n: number | null) =>
                  n === null ? "Unknown (stale)" : String(n);
                const hasCritical = q.critical_count !== null && q.critical_count > 0;
                const hasUnknown =
                  q.assigned_count === null ||
                  q.critical_count === null ||
                  q.unacknowledged_count === null;
                return (
                  <SurfaceCard
                    key={q.membership_id}
                    accentColor={
                      hasCritical
                        ? colors.danger
                        : hasUnknown || !q.active
                          ? colors.warning
                          : colors.brand
                    }
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                        {q.label}
                      </Text>
                      <View style={{ flexShrink: 0 }}>
                        <StatusMarker
                          status={
                            !q.active
                              ? "inactive"
                              : q.capacity_state === "unavailable"
                                ? "stale"
                                : "active"
                          }
                          label={
                            !q.active
                              ? "Inactive"
                              : q.capacity_state === "unavailable"
                                ? "Unavailable"
                                : "Available"
                          }
                        />
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", gap: 14, flexWrap: "wrap" }}>
                      <Fact label="Assigned" value={fmtCount(q.assigned_count)} mono />
                      <Fact label="Critical" value={fmtCount(q.critical_count)} mono />
                      <Fact label="Unacknowledged" value={fmtCount(q.unacknowledged_count)} mono />
                    </View>
                  </SurfaceCard>
                );
              })
            )}
          </View>
        )
      ) : tab === "patents" ? (
        <View style={{ gap: 10 }}>
          <SearchBar
            value={patentSearch}
            onChangeText={setPatentSearch}
            onSubmit={() => setPatentQuery(patentSearch.trim())}
            onClear={() => {
              setPatentSearch("");
              setPatentQuery("");
            }}
            placeholder="Search patent family title or disclosure..."
          />
          <FilterChipRow<"active" | "terminal" | "all">
            value={patentScope}
            onChange={setPatentScope}
            options={[
              { value: "active", label: "Active" },
              { value: "terminal", label: "Terminal" },
              { value: "all", label: "All" },
            ]}
          />
          {patents.resource.state === "loading" ? (
            <SkeletonRows count={3} />
          ) : patents.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={patents.resource.error.message}
              actionLabel="Retry"
              onAction={patents.reload}
            />
          ) : allPatents.length === 0 ? (
            <Empty
              icon="bulb-outline"
              title="No patent families"
              message="No patent families matched this filter."
            />
          ) : (
            <View style={{ gap: 10 }}>
              <SectionRule
                title="Patent families"
                count={allPatents.length}
                icon="bulb-outline"
              />
              {allPatents.map((fam) => (
                <SurfaceCard
                  key={fam.id}
                  accentColor={colors.brand}
                  onPress={() => setSelectedPatent(fam)}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5, flex: 1, minWidth: 0 }}>
                      {fam.title}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker status={fam.lifecycle_status} />
                    </View>
                  </View>
                  {fam.disclosure_date ? (
                    <Text style={styles.mono}>Disclosed {formatShortDate(fam.disclosure_date)}</Text>
                  ) : null}
                  {fam.disclosure_narrative ? (
                    <Text numberOfLines={3} style={styles.muted}>
                      {fam.disclosure_narrative}
                    </Text>
                  ) : null}
                </SurfaceCard>
              ))}
              {patentCursor ? (
                <ActionChip
                  testID="ip-patents-load-more"
                  label={loadingMorePatents ? "Loading..." : "Load more patent families"}
                  variant="outline"
                  fullWidth
                  disabled={loadingMorePatents}
                  onPress={async () => {
                    if (!patentCursor || loadingMorePatents || loadingMorePatentsRef.current) return;
                    const epoch = patentsPageEpochRef.current;
                    const querySnapshot = patentQuery;
                    const scopeSnapshot = patentScope;
                    loadingMorePatentsRef.current = true;
                    setLoadingMorePatents(true);
                    try {
                      const page = await repo.ipPatentFamilies(
                        querySnapshot || undefined,
                        scopeSnapshot,
                        patentCursor,
                      );
                      if (patentsPageEpochRef.current !== epoch) return;
                      setExtraPatents((prev) =>
                        dedupeByKey([...prev, ...page.families], (fam) => fam.id),
                      );
                      setPatentCursor(page.next_cursor);
                    } catch (err) {
                      if (patentsPageEpochRef.current !== epoch) return;
                      toast.show(mutationFailureMessage(err), "danger");
                    } finally {
                      loadingMorePatentsRef.current = false;
                      setLoadingMorePatents(false);
                    }
                  }}
                />
              ) : null}
            </View>
          )}
        </View>
      ) : watch.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : watch.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={watch.resource.error.message}
          actionLabel="Retry"
          onAction={watch.reload}
        />
      ) : (
        <View style={{ gap: 10 }}>
          <CounterStrip
            items={[
              { key: "profiles", label: "Watch profiles", value: watch.resource.data.profile_total, tone: "info" },
              { key: "hits", label: "Journal hits", value: watch.resource.data.hit_total, tone: "warning" },
            ]}
          />
          {allWatchHits.length === 0 ? (
            <Empty
              icon="eye-outline"
              title="No journal watch hits"
              message="Matching trademark journal publications will appear here for attorney review."
            />
          ) : (
            <>
              {allWatchHits.map((hit) => (
                <SurfaceCard
                  key={hit.id}
                  accentColor={
                    hit.stale_source_alert
                      ? colors.danger
                      : hit.disposition === "relevant"
                        ? colors.info
                        : colors.warning
                  }
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5, flex: 1, minWidth: 0 }}>
                      {hit.candidate_mark}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker status={hit.disposition} />
                    </View>
                  </View>
                  {hit.compared_mark || hit.profile_name ? (
                    <Text style={styles.muted}>
                      Compared against: {hit.compared_mark || hit.profile_name}
                    </Text>
                  ) : null}
                  <Text style={styles.mono}>
                    {[
                      hit.application_number ? `App #${hit.application_number}` : null,
                      hit.candidate_classes.length ? `Class ${hit.candidate_classes.join(", ")}` : null,
                      hit.journal_number ? `Journal ${hit.journal_number}` : null,
                      hit.published_on ? formatShortDate(hit.published_on) : null,
                      hit.similarity_score !== null
                        ? `${Math.round(hit.similarity_score <= 1 ? hit.similarity_score * 100 : hit.similarity_score)}% match`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {hit.stale_source_alert ? (
                    <StatusMarker status="stale" label="Stale official source" />
                  ) : null}
                  {canDecideWatch && (hit.disposition === "new" || hit.disposition === "reviewing") ? (
                    <ActionChip
                      label="Review & record disposition"
                      icon="eye-outline"
                      variant="secondary"
                      onPress={() => openWatchReview(hit, "relevant")}
                    />
                  ) : null}
                </SurfaceCard>
              ))}
              {watchCursor ? (
                <ActionChip
                  testID="ip-watch-load-more"
                  label={loadingMoreWatch ? "Loading..." : "Load more journal hits"}
                  variant="outline"
                  fullWidth
                  disabled={loadingMoreWatch}
                  onPress={async () => {
                    if (!watchCursor || loadingMoreWatch || loadingMoreWatchRef.current) return;
                    const epoch = watchPageEpochRef.current;
                    loadingMoreWatchRef.current = true;
                    setLoadingMoreWatch(true);
                    try {
                      const page = await repo.ipWatchWorkspace(watchCursor);
                      if (watchPageEpochRef.current !== epoch) return;
                      setExtraWatchHits((prev) =>
                        dedupeByKey([...prev, ...page.hits], (hit) => hit.id),
                      );
                      setWatchCursor(page.next_hits_cursor);
                    } catch (err) {
                      if (watchPageEpochRef.current !== epoch) return;
                      toast.show(mutationFailureMessage(err), "danger");
                    } finally {
                      loadingMoreWatchRef.current = false;
                      setLoadingMoreWatch(false);
                    }
                  }}
                />
              ) : null}
            </>
          )}
        </View>
      )}

      {/* Patent Family Detail Sheet */}
      <SheetModal
        visible={Boolean(selectedPatent)}
        title={selectedPatent?.title ?? "Patent family"}
        onClose={() => setSelectedPatent(null)}
      >
        {selectedPatent ? (
          <>
            <StatusMarker status={selectedPatent.lifecycle_status} />
            <Fact
              label="Disclosure date"
              value={formatShortDate(selectedPatent.disclosure_date)}
              mono
            />
            {selectedPatent.disclosure_narrative ? (
              <Fact label="Invention disclosure" value={selectedPatent.disclosure_narrative} />
            ) : null}
            {selectedPatent.docket_id ? (
              <ActionChip
                label="Open linked IP docket"
                icon="open-outline"
                variant="primary"
                fullWidth
                onPress={() => {
                  const id = selectedPatent.docket_id;
                  setSelectedPatent(null);
                  openDocket(id);
                }}
              />
            ) : null}
          </>
        ) : null}
      </SheetModal>

      {/* Legal-Compliant Journal Watch Disposition Review Sheet */}
      <SheetModal
        visible={Boolean(reviewHit)}
        title="Review watch hit"
        onClose={() => {
          if (!watchBusy) setReviewHit(null);
        }}
      >
        {reviewHit ? (
          <>
            <InlineBanner
              tone="warning"
              message={
                reviewHit.advisory_notice ||
                "Watch similarity scoring is advisory. Inspect the official Trademark Journal publication before recording an attorney disposition."
              }
            />
            <SurfaceCard>
              <Fact label="Published mark" value={reviewHit.candidate_mark} />
              <Fact label="Compared mark" value={reviewHit.compared_mark || reviewHit.profile_name} />
              <Fact label="Applicant" value={reviewHit.applicant_name} />
              <Fact
                label="Classes"
                value={
                  reviewHit.candidate_classes.length
                    ? `Class ${reviewHit.candidate_classes.join(", ")}`
                    : null
                }
                mono
              />
              <Fact
                label="Journal & application"
                value={[
                  reviewHit.application_number ? `App #${reviewHit.application_number}` : null,
                  reviewHit.journal_number ? `Journal ${reviewHit.journal_number}` : null,
                  reviewHit.published_on ? formatShortDate(reviewHit.published_on) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                mono
              />
              {reviewHit.similarity_reasons.length > 0 ? (
                <Fact
                  label="Similarity evidence"
                  value={reviewHit.similarity_reasons.join("; ")}
                />
              ) : null}
              <View style={styles.row}>
                <StatusMarker
                  status={reviewHit.source_status === "available" ? "verified" : reviewHit.source_status}
                  label={`Source ${formatEnumLabel(reviewHit.source_status)}`}
                />
                {(() => {
                  const safeSourceUrl = safeHttpsUrl(reviewHit.source_url);
                  return safeSourceUrl ? (
                    <ActionChip
                      label="Inspect official source"
                      icon="open-outline"
                      variant="outline"
                      onPress={() => {
                        void Linking.openURL(safeSourceUrl).catch(() => {
                          setWatchErr("Could not open the source link on this device.");
                        });
                      }}
                    />
                  ) : null;
                })()}
              </View>
            </SurfaceCard>

            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Attorney disposition *</Text>
              <FilterChipRow<WatchDispositionChoice>
                value={watchChoice}
                onChange={setWatchChoice}
                disabled={watchBusy}
                options={[
                  { value: "relevant", label: "Relevant" },
                  { value: "monitor", label: "Monitor" },
                  { value: "not_relevant", label: "Not relevant" },
                  { value: "reviewing", label: "Reviewing" },
                  { value: "client_instruction", label: "Client instruction" },
                ]}
              />
            </View>

            <FocusedInput
              label="Attorney reasoning *"
              value={watchReason}
              onChangeText={setWatchReason}
              placeholder="State legal/class basis for this disposition..."
              multiline
              numberOfLines={3}
            />

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: sourceConfirmed }}
              onPress={() => setSourceConfirmed((v) => !v)}
              disabled={watchBusy}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                minHeight: target,
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: radii.md,
                borderWidth: 1,
                borderColor: sourceConfirmed ? colors.brand : colors.line,
                backgroundColor: sourceConfirmed ? colors.tonal : colors.surface,
              }}
            >
              <ChamberIcon
                name={sourceConfirmed ? "checkbox" : "checkbox-outline"}
                size={20}
                color={sourceConfirmed ? colors.brand : colors.muted}
              />
              <Text style={[styles.body, { flex: 1, fontSize: 13.5 }]}>
                I have inspected the official publication source for this journal entry.
              </Text>
            </Pressable>

            {watchErr ? <InlineBanner tone="danger" message={watchErr} /> : null}

            <ActionChip
              label={watchBusy ? "Recording..." : "Record disposition"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={watchBusy || watchReason.trim().length < 5 || !sourceConfirmed}
              onPress={async () => {
                setWatchBusy(true);
                setWatchErr(null);
                try {
                  await repo.decideWatchHit(reviewHit.id, {
                    expected_version: reviewHit.version,
                    disposition: watchChoice,
                    reason: watchReason.trim(),
                    source_confirmed: sourceConfirmed,
                  });
                  setReviewHit(null);
                  toast.show(`Watch hit marked ${formatEnumLabel(watchChoice)}.`, "success");
                  watch.reload();
                } catch (err) {
                  setWatchErr(mutationFailureMessage(err));
                } finally {
                  setWatchBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// OUTSIDE COUNSEL DIRECTORY & SPEND HUB
// ============================================================================
export function OutsideCounselHubScreen({
  repo,
  dec22,
  parity,
  capabilities,
}: {
  repo: ContractsIpOpsRepository;
  dec22?: Dec22ParityRepository;
  parity?: WorkspaceParityRepository;
  capabilities?: string[];
}) {
  const toast = useToast();
  const canWrite = hasAnyCap(capabilities, ["outside_counsel:manage"]);
  const [tab, setTab] = useState<"directory" | "spend">("directory");
  const [addOpen, setAddOpen] = useState(false);
  const [editProfile, setEditProfile] = useState<OutsideCounselProfile | null>(
    null,
  );
  const [dirOpen, setDirOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [practiceAreas, setPracticeAreas] = useState("");
  const [jurisdictions, setJurisdictions] = useState("");
  const [notes, setNotes] = useState("");
  const [createMatterId, setCreateMatterId] = useState<string | null>(null);
  const [createMatterLabel, setCreateMatterLabel] = useState<string | null>(
    null,
  );
  const [createMatterRole, setCreateMatterRole] = useState("Outside Counsel");
  const [createMatterPickerOpen, setCreateMatterPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Assign existing counsel to a matter
  const [assignProfile, setAssignProfile] =
    useState<OutsideCounselProfile | null>(null);
  const [assignMatterId, setAssignMatterId] = useState<string | null>(null);
  const [assignMatterLabel, setAssignMatterLabel] = useState<string | null>(
    null,
  );
  const [assignMatterPickerOpen, setAssignMatterPickerOpen] = useState(false);
  const [assignRole, setAssignRole] = useState("Outside Counsel");
  const [assignErr, setAssignErr] = useState<string | null>(null);

  // Profile detail modal
  const [detailCounselId, setDetailCounselId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<OutsideCounselDetail | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  // Confirm deactivate counsel
  const [deactivateTarget, setDeactivateTarget] =
    useState<OutsideCounselProfile | null>(null);
  const [deactivateErr, setDeactivateErr] = useState<string | null>(null);
  const savingRef = useRef(false);

  const ws = useResource("outside-counsel-hub", (signal) =>
    repo.outsideCounselWorkspace(signal),
  );

  const splitCsv = (raw: string): string[] =>
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const openCreateModal = () => {
    setEditProfile(null);
    setName("");
    setContact("");
    setEmail("");
    setPhone("");
    setCity("");
    setPracticeAreas("");
    setJurisdictions("");
    setNotes("");
    setCreateMatterId(null);
    setCreateMatterLabel(null);
    setCreateMatterRole("Outside Counsel");
    setCreateMatterPickerOpen(false);
    setErr(null);
    setAddOpen(true);
  };

  const openEditModal = (p: OutsideCounselProfile) => {
    setEditProfile(p);
    setName(p.name);
    setContact(p.primary_contact_name ?? "");
    setEmail(p.primary_contact_email ?? "");
    setPhone(p.primary_contact_phone ?? "");
    setCity(p.firm_city ?? "");
    setPracticeAreas(p.practice_areas.join(", "));
    setJurisdictions(p.jurisdictions.join(", "));
    setNotes(p.internal_notes ?? "");
    setCreateMatterId(null);
    setCreateMatterLabel(null);
    setCreateMatterRole("Outside Counsel");
    setCreateMatterPickerOpen(false);
    setErr(null);
    setAddOpen(true);
  };

  const openDetailModal = async (p: OutsideCounselProfile) => {
    setDetailCounselId(p.id);
    setDetailData(null);
    setDetailErr(null);
    setDetailLoading(true);
    try {
      setDetailData(await repo.getOutsideCounselDetail(p.id));
    } catch (e) {
      setDetailErr(mutationFailureMessage(e));
    } finally {
      setDetailLoading(false);
    }
  };

  const toggleProfileActive = async (p: OutsideCounselProfile): Promise<boolean> => {
    if (saving || savingRef.current) return false;
    const nextStatus = p.panel_status === "inactive" ? "active" : "inactive";
    savingRef.current = true;
    setSaving(true);
    try {
      await repo.updateOutsideCounsel(p.id, { panel_status: nextStatus });
      toast.show(
        nextStatus === "active"
          ? `${p.name} activated.`
          : `${p.name} deactivated.`,
        "success",
      );
      ws.reload();
      return true;
    } catch (e) {
      const msg = mutationFailureMessage(e);
      if (nextStatus === "inactive") {
        setDeactivateErr(msg);
      }
      toast.show(msg, "danger");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <ScrollView
      refreshControl={
        <RefreshControl
          refreshing={ws.resource.state === "loading"}
          onRefresh={ws.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-outside-counsel-hub"
        eyebrow="External Counsel"
        title="Outside counsel"
        subtitle="Empanelled advocates, firms, assignments, and spend ledger."
        action={
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {dec22 ? (
              <ActionChip
                testID="outside-counsel-search-dir-btn"
                label="Directory"
                icon="search-outline"
                variant="secondary"
                onPress={() => setDirOpen(true)}
              />
            ) : null}
            {canWrite ? (
              <ActionChip
                testID="outside-counsel-add-btn"
                label="Add counsel"
                icon="add"
                variant="primary"
                onPress={openCreateModal}
              />
            ) : null}
          </View>
        }
      />

      <HorizontalTabStrip
        value={tab}
        onChange={setTab}
        tabs={[
          {
            value: "directory",
            label: "Panel",
            count: ws.resource.state === "ready" ? ws.resource.data.profiles.length : undefined,
          },
          {
            value: "spend",
            label: "Spend Ledger",
            count: ws.resource.state === "ready" ? ws.resource.data.spend_records.length : undefined,
          },
        ]}
      />

      {ws.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : ws.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={ws.resource.error.message}
          actionLabel="Retry"
          onAction={ws.reload}
        />
      ) : tab === "directory" ? (
        ws.resource.data.profiles.length === 0 ? (
          <Empty
            icon="people-outline"
            title="No outside counsel empanelled"
            message="Add senior advocates or law firms to track assignments and fee spend."
          />
        ) : (
          ws.resource.data.profiles.map((p) => {
            const isInactive = p.panel_status === "inactive";
            return (
              <SurfaceCard
                key={p.id}
                testID={`outside-counsel-profile-${p.id}`}
                accentColor={colors.brand}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansBold,
                      fontSize: 15.5,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    {p.name}
                  </Text>
                  <View style={{ flexShrink: 0 }}>
                    <StatusMarker status={p.panel_status} />
                  </View>
                </View>
                <Text style={styles.muted}>
                  {[p.primary_contact_name, p.firm_city, p.primary_contact_email]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {p.practice_areas.length > 0 ? (
                  <Text style={styles.label}>{p.practice_areas.join(" · ")}</Text>
                ) : null}
                <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                  <ActionChip
                    testID={`outside-counsel-detail-${p.id}`}
                    label="Details"
                    icon="eye-outline"
                    variant="outline"
                    onPress={() => void openDetailModal(p)}
                  />
                  {canWrite && !isInactive && parity ? (
                    <ActionChip
                      testID={`outside-counsel-assign-${p.id}`}
                      label="Assign to matter"
                      icon="person-add-outline"
                      variant="primary"
                      disabled={saving}
                      onPress={() => {
                        setAssignProfile(p);
                        setAssignMatterId(null);
                        setAssignMatterLabel(null);
                        setAssignMatterPickerOpen(false);
                        setAssignRole("Outside Counsel");
                        setAssignErr(null);
                      }}
                    />
                  ) : null}
                  {canWrite ? (
                    <>
                      <ActionChip
                        testID={`outside-counsel-edit-${p.id}`}
                        label="Edit"
                        icon="create-outline"
                        variant="outline"
                        disabled={saving}
                        onPress={() => openEditModal(p)}
                      />
                      <ActionChip
                        testID={`outside-counsel-toggle-${p.id}`}
                        label={isInactive ? "Activate" : "Deactivate"}
                        icon={
                          isInactive
                            ? "checkmark-circle-outline"
                            : "close-circle-outline"
                        }
                        variant={isInactive ? "secondary" : "danger"}
                        disabled={saving}
                        onPress={() => {
                          if (isInactive) {
                            void toggleProfileActive(p);
                          } else {
                            setDeactivateErr(null);
                            setDeactivateTarget(p);
                          }
                        }}
                      />
                    </>
                  ) : null}
                </View>
              </SurfaceCard>
            );
          })
        )
      ) : ws.resource.data.spend_records.length === 0 ? (
        <Empty
          icon="cash-outline"
          title="No outside counsel spend logged"
          message="Fee memos and counsel invoices appear here across matters."
        />
      ) : (
        ws.resource.data.spend_records.map((sp) => (
          <SurfaceCard key={sp.id} accentColor={colors.brand}>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <Text
                style={[
                  styles.mono,
                  {
                    fontFamily: fonts.sansBold,
                    fontVariant: ["tabular-nums"],
                    fontSize: 15,
                    color: colors.ink,
                    flex: 1,
                    minWidth: 0,
                  },
                ]}
              >
                {formatMoneyMinor(sp.amount_minor, sp.currency)}
              </Text>
              <View style={{ flexShrink: 0 }}>
                <StatusMarker status={sp.status} />
              </View>
            </View>
            <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
              {sp.description}
            </Text>
            <Text style={styles.label}>
              {[sp.invoice_reference, sp.billed_on ? formatShortDate(sp.billed_on) : null]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </SurfaceCard>
        ))
      )}

      <SheetModal
        testID="outside-counsel-form-sheet"
        visible={addOpen}
        title={
          createMatterPickerOpen
            ? "Select matter"
            : editProfile
              ? "Edit outside counsel"
              : "Add outside counsel"
        }
        subtitle={
          createMatterPickerOpen
            ? "Optionally assign this counsel immediately."
            : undefined
        }
        closeDisabled={saving}
        onClose={() => {
          if (!saving) {
            setCreateMatterPickerOpen(false);
            setAddOpen(false);
          }
        }}
      >
        {createMatterPickerOpen && parity ? (
          <InlineRecordPicker
            testID="outside-counsel-create-matter-picker"
            title="Select matter"
            searchPlaceholder="Search matters..."
            selectedId={createMatterId}
            selectedLabel={createMatterLabel}
            allowClear
            loadPage={async (q, cursor, signal) => {
              const page = await parity.listMattersLite(q, cursor, signal);
              return {
                items: page.matters.map((m) => ({
                  id: m.id,
                  title: `${m.matter_code} · ${m.title}`,
                  subtitle: m.client_name || undefined,
                  badgeStatus: m.status,
                })),
                nextCursor: page.next_cursor,
              };
            }}
            onSelect={(opt) => {
              setCreateMatterId(opt.id);
              setCreateMatterLabel(opt.title);
            }}
            onClear={() => {
              setCreateMatterId(null);
              setCreateMatterLabel(null);
            }}
            onBack={() => setCreateMatterPickerOpen(false)}
            onClose={() => setCreateMatterPickerOpen(false)}
          />
        ) : (
          <>
            <FocusedInput
              testID="outside-counsel-name-input"
              label="Advocate or firm name *"
              value={name}
              onChangeText={setName}
              placeholder="Full name or firm"
            />
            <FocusedInput
              label="Primary contact"
              value={contact}
              onChangeText={setContact}
              placeholder="Contact name"
            />
            <FocusedInput
              label="Email"
              value={email}
              onChangeText={setEmail}
              placeholder="advocate@chambers.in"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <FocusedInput
              label="Phone"
              value={phone}
              onChangeText={setPhone}
              placeholder="+91 ..."
              keyboardType="phone-pad"
            />
            <FocusedInput
              label="City"
              value={city}
              onChangeText={setCity}
              placeholder="New Delhi / Mumbai / Chennai"
            />
            <FocusedInput
              label="Practice areas (comma-separated)"
              value={practiceAreas}
              onChangeText={setPracticeAreas}
              placeholder="Commercial Litigation, Arbitration"
            />
            <FocusedInput
              label="Courts / Jurisdictions (comma-separated)"
              value={jurisdictions}
              onChangeText={setJurisdictions}
              placeholder="Delhi High Court, Supreme Court"
            />
            <FocusedInput
              label="Internal notes (optional)"
              value={notes}
              onChangeText={setNotes}
              placeholder="Panel fee terms or engagement notes..."
              multiline
              numberOfLines={2}
            />
            {(!editProfile || Boolean(createMatterId)) && parity ? (
              <View style={{ gap: 8 }}>
                <RecordPickerField
                  testID="outside-counsel-create-matter-trigger"
                  clearTestID="outside-counsel-create-matter-clear"
                  label="Assign to matter immediately (optional)"
                  valueLabel={createMatterLabel}
                  placeholder="Pick a matter to assign on save..."
                  onPress={() => setCreateMatterPickerOpen(true)}
                  onClear={() => {
                    setCreateMatterId(null);
                    setCreateMatterLabel(null);
                  }}
                />
                {createMatterId ? (
                  <FocusedInput
                    label="Assignment role"
                    value={createMatterRole}
                    onChangeText={setCreateMatterRole}
                    placeholder="Outside Counsel / Arguing Counsel"
                  />
                ) : null}
              </View>
            ) : null}
            {err ? <InlineBanner tone="danger" message={err} /> : null}
            <ActionChip
              testID="outside-counsel-form-save"
              label={
                saving
                  ? "Saving..."
                  : editProfile
                    ? createMatterId
                      ? "Retry save & assign"
                      : "Save changes"
                    : "Save counsel"
              }
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={saving || name.trim().length < 2}
              onPress={async () => {
                if (saving || savingRef.current) return;
                savingRef.current = true;
                setSaving(true);
                setErr(null);
                try {
                  const payload = {
                    name: name.trim(),
                    primary_contact_name: contact.trim() || null,
                    primary_contact_email: email.trim() || null,
                    primary_contact_phone: phone.trim() || null,
                    firm_city: city.trim() || null,
                    practice_areas: splitCsv(practiceAreas),
                    jurisdictions: splitCsv(jurisdictions),
                    internal_notes: notes.trim() || null,
                  };
                  if (editProfile) {
                    await repo.updateOutsideCounsel(editProfile.id, payload);
                    if (createMatterId) {
                      await repo.assignOutsideCounsel({
                        matter_id: createMatterId,
                        counsel_id: editProfile.id,
                        role_summary:
                          createMatterRole.trim() || "Outside Counsel",
                      });
                      toast.show(
                        "Outside counsel saved and assigned to matter.",
                        "success",
                      );
                    } else {
                      toast.show("Outside counsel updated.", "success");
                    }
                  } else {
                    const created = await repo.createOutsideCounsel({
                      ...payload,
                      panel_status: "active",
                    });
                    // Bind modal immediately to the persisted profile so any retry after
                    // an assignment error updates/assigns created.id instead of duplicating.
                    setEditProfile(created);
                    ws.reload();
                    if (createMatterId) {
                      await repo.assignOutsideCounsel({
                        matter_id: createMatterId,
                        counsel_id: created.id,
                        role_summary:
                          createMatterRole.trim() || "Outside Counsel",
                      });
                      toast.show(
                        "Outside counsel saved and assigned to matter.",
                        "success",
                      );
                    } else {
                      toast.show("Outside counsel saved.", "success");
                    }
                  }
                  setCreateMatterPickerOpen(false);
                  setCreateMatterId(null);
                  setCreateMatterLabel(null);
                  setAddOpen(false);
                  setEditProfile(null);
                  ws.reload();
                } catch (e) {
                  setErr(mutationFailureMessage(e));
                } finally {
                  savingRef.current = false;
                  setSaving(false);
                }
              }}
            />
          </>
        )}
      </SheetModal>

      <SheetModal
        testID="outside-counsel-assign-sheet"
        visible={Boolean(assignProfile)}
        title={
          assignMatterPickerOpen
            ? "Select matter"
            : "Assign counsel to matter"
        }
        subtitle={
          assignMatterPickerOpen
            ? "Pick a matter to assign this counsel."
            : assignProfile?.name
        }
        closeDisabled={saving}
        onClose={() => {
          if (!saving) {
            setAssignMatterPickerOpen(false);
            setAssignProfile(null);
          }
        }}
      >
        {parity ? (
          assignMatterPickerOpen ? (
            <InlineRecordPicker
              testID="outside-counsel-assign-matter-picker"
              title="Select matter"
              searchPlaceholder="Search matters..."
              selectedId={assignMatterId}
              selectedLabel={assignMatterLabel}
              loadPage={async (q, cursor, signal) => {
                const page = await parity.listMattersLite(q, cursor, signal);
                return {
                  items: page.matters.map((m) => ({
                    id: m.id,
                    title: `${m.matter_code} · ${m.title}`,
                    subtitle: m.client_name || undefined,
                    badgeStatus: m.status,
                  })),
                  nextCursor: page.next_cursor,
                };
              }}
              onSelect={(opt) => {
                setAssignMatterId(opt.id);
                setAssignMatterLabel(opt.title);
              }}
              onBack={() => setAssignMatterPickerOpen(false)}
              onClose={() => setAssignMatterPickerOpen(false)}
            />
          ) : (
            <>
              <RecordPickerField
                testID="outside-counsel-assign-matter-trigger"
                clearTestID="outside-counsel-assign-matter-clear"
                label="Matter *"
                valueLabel={assignMatterLabel}
                placeholder="Select a matter..."
                onPress={() => setAssignMatterPickerOpen(true)}
                onClear={() => {
                  setAssignMatterId(null);
                  setAssignMatterLabel(null);
                }}
              />
              <FocusedInput
                testID="outside-counsel-assign-role"
                label="Role summary"
                value={assignRole}
                onChangeText={setAssignRole}
                placeholder="Arguing Counsel / Local Counsel"
              />
              {assignErr ? (
                <InlineBanner tone="danger" message={assignErr} />
              ) : null}
              <ActionChip
                testID="outside-counsel-assign-submit"
                label={saving ? "Assigning..." : "Assign to matter"}
                icon="checkmark-outline"
                variant="primary"
                fullWidth
                disabled={saving || !assignMatterId}
                onPress={async () => {
                  if (!assignProfile || !assignMatterId || saving || savingRef.current) return;
                  savingRef.current = true;
                  setSaving(true);
                  setAssignErr(null);
                  try {
                    await repo.assignOutsideCounsel({
                      matter_id: assignMatterId,
                      counsel_id: assignProfile.id,
                      role_summary: assignRole.trim() || "Outside Counsel",
                    });
                    setAssignMatterPickerOpen(false);
                    setAssignProfile(null);
                    toast.show(
                      `${assignProfile.name} assigned to matter.`,
                      "success",
                    );
                    ws.reload();
                  } catch (e) {
                    setAssignErr(mutationFailureMessage(e));
                  } finally {
                    savingRef.current = false;
                    setSaving(false);
                  }
                }}
              />
            </>
          )
        ) : null}
      </SheetModal>

      <ConfirmSheet
        testID="outside-counsel-deactivate-confirm"
        visible={Boolean(deactivateTarget)}
        title={
          deactivateTarget
            ? `Deactivate ${deactivateTarget.name}?`
            : "Deactivate outside counsel?"
        }
        message="Deactivated outside counsel cannot be assigned to new matters until reactivated. Existing assignments and spend history remain preserved."
        confirmLabel="Deactivate"
        destructive
        busy={saving}
        error={deactivateErr}
        onCancel={() => {
          if (!saving) {
            setDeactivateTarget(null);
            setDeactivateErr(null);
          }
        }}
        onConfirm={async () => {
          if (!deactivateTarget) return;
          setDeactivateErr(null);
          const ok = await toggleProfileActive(deactivateTarget);
          if (ok) {
            setDeactivateTarget(null);
            setDeactivateErr(null);
          }
        }}
      />

      <SheetModal
        testID="outside-counsel-detail-sheet"
        visible={Boolean(detailCounselId)}
        title={detailData?.profile.name ?? "Outside counsel details"}
        subtitle={detailData?.profile.firm_city ?? undefined}
        onClose={() => {
          setDetailCounselId(null);
          setDetailData(null);
        }}
      >
        {detailLoading ? (
          <SkeletonRows count={3} />
        ) : detailErr ? (
          <InlineBanner tone="danger" message={detailErr} />
        ) : detailData ? (
          <View style={{ gap: 10 }}>
            <SurfaceCard>
              <Fact
                label="Panel status"
                value={formatEnumLabel(detailData.profile.panel_status)}
              />
              <Fact
                label="Primary contact"
                value={detailData.profile.primary_contact_name}
              />
              <Fact
                label="Email"
                value={detailData.profile.primary_contact_email}
              />
              <Fact
                label="Phone"
                value={detailData.profile.primary_contact_phone}
                mono
              />
              <Fact label="City" value={detailData.profile.firm_city} />
              {detailData.profile.practice_areas.length > 0 ? (
                <Fact
                  label="Practice areas"
                  value={detailData.profile.practice_areas.join(", ")}
                />
              ) : null}
              {detailData.profile.jurisdictions.length > 0 ? (
                <Fact
                  label="Jurisdictions"
                  value={detailData.profile.jurisdictions.join(", ")}
                />
              ) : null}
              {detailData.profile.internal_notes ? (
                <Fact
                  label="Notes"
                  value={detailData.profile.internal_notes}
                />
              ) : null}
            </SurfaceCard>
            <SectionRule
              title="Matter assignments"
              count={detailData.assignments.length}
              icon="briefcase-outline"
            />
            {detailData.assignments.length === 0 ? (
              <Text style={styles.muted}>No matter assignments yet.</Text>
            ) : (
              detailData.assignments.map((a) => (
                <SurfaceCard key={a.id}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <Text
                      style={[
                        styles.mono,
                        {
                          color: colors.brand,
                          fontFamily: fonts.sansBold,
                          flex: 1,
                          minWidth: 0,
                        },
                      ]}
                    >
                      {a.matter_code || a.matter_title}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker status={a.status} />
                    </View>
                  </View>
                  <Text style={styles.body}>{a.matter_title}</Text>
                  {a.role_summary ? (
                    <Text style={styles.muted}>{a.role_summary}</Text>
                  ) : null}
                </SurfaceCard>
              ))
            )}
          </View>
        ) : null}
      </SheetModal>

      {dec22 ? (
        <OutsideCounselDirectorySheet
          visible={dirOpen}
          dec22={dec22}
          contractsIp={repo}
          parity={parity}
          canManage={canWrite}
          onClose={() => setDirOpen(false)}
          onImported={() => ws.reload()}
        />
      ) : null}
    </ScrollView>
  );
}

// ============================================================================
// NOTIFICATION PREFERENCES SCREEN (with SMS & WhatsApp OTP + Legal Consent)
// ============================================================================
export function NotificationPrefsScreen({
  repo,
}: {
  repo: ContractsIpOpsRepository;
}) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ tone: "info" | "success" | "danger"; text: string } | null>(null);
  const [lastReadyPrefs, setLastReadyPrefs] =
    useState<NotificationPreferencesState | null>(null);

  // Phone verification & consent state
  const [phoneState, setPhoneState] = useState<PhoneContactStatus | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [codeChannel, setCodeChannel] = useState<PhoneChannel>("sms");
  const [otpCode, setOtpCode] = useState("");
  const [editingPhone, setEditingPhone] = useState(false);
  const [confirmRemovePhone, setConfirmRemovePhone] = useState(false);
  const [removePhoneErr, setRemovePhoneErr] = useState<string | null>(null);
  const [inboundChallenge, setInboundChallenge] = useState<{
    token: string | null;
    whatsappUrl: string | null;
    displayNumber: string | null;
  } | null>(null);
  const [agreed, setAgreed] = useState<Record<PhoneChannel, boolean>>({
    sms: false,
    whatsapp: false,
  });

  const savingRef = useRef(false);
  const phoneBusyRef = useRef(false);

  const prefs = useResource("notification-prefs", (signal) =>
    repo.getNotificationPreferences(signal),
  );
  const phone = useResource("notification-phone", (signal) =>
    repo.getPhoneContact(signal),
  );
  useEffect(() => {
    if (prefs.resource.state === "ready") {
      setLastReadyPrefs(prefs.resource.data);
    }
  }, [prefs.resource]);
  useEffect(() => {
    if (phone.resource.state === "ready") {
      setPhoneState(phone.resource.data);
      if (phone.resource.data.verified || !phone.resource.data.verification_pending) {
        setInboundChallenge(null);
      }
    }
  }, [phone.resource]);

  const savePatch = async (
    patch: Parameters<ContractsIpOpsRepository["updateNotificationPreferences"]>[0],
    confirmMsg: string,
  ) => {
    if (saving || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setBanner(null);
    try {
      await repo.updateNotificationPreferences(patch);
      setBanner({ tone: "success", text: confirmMsg });
      toast.show(confirmMsg, "success");
      prefs.reload();
    } catch (err) {
      setBanner({ tone: "danger", text: mutationFailureMessage(err) });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const effectivePrefs =
    prefs.resource.state === "ready" ? prefs.resource.data : lastReadyPrefs;

  const phoneStatus =
    phoneState ?? (phone.resource.state === "ready" ? phone.resource.data : null);
  const codeChannels: PhoneChannel[] = phoneStatus
    ? (["sms", "whatsapp"] as const).filter(
        (ch) => phoneStatus.channels[ch].tenant_enabled && phoneStatus.channels[ch].provider_ready,
      )
    : [];
  const selectedCodeChannel = codeChannels.includes(codeChannel)
    ? codeChannel
    : codeChannels[0];

  const pendingInboundEntry = phoneStatus?.contacts?.find(
    (entry) =>
      entry.verification_pending && entry.verification_mode === "inbound_whatsapp",
  );
  const isInboundWhatsappVerification = Boolean(
    phoneStatus?.verification_pending &&
      (phoneStatus.verification_mode === "inbound_whatsapp" ||
        Boolean(pendingInboundEntry)),
  );
  const inboundToken =
    phoneStatus?.verification_inbound_code ??
    pendingInboundEntry?.verification_inbound_code ??
    inboundChallenge?.token ??
    null;
  const inboundWhatsappUrl =
    phoneStatus?.verification_whatsapp_url ??
    pendingInboundEntry?.verification_whatsapp_url ??
    inboundChallenge?.whatsappUrl ??
    null;
  const inboundDisplayNumber =
    phoneStatus?.verification_whatsapp_display_number ??
    pendingInboundEntry?.verification_whatsapp_display_number ??
    inboundChallenge?.displayNumber ??
    null;
  const inboundVerifyCommand = inboundToken ? `VERIFY ${inboundToken}` : null;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            (prefs.resource.state === "loading" && !effectivePrefs) ||
            (phone.resource.state === "loading" && !phoneStatus)
          }
          onRefresh={() => {
            prefs.reload();
            phone.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-notification-prefs"
        eyebrow="Personal Alerts"
        title="Notifications"
        subtitle="Control how and when CaseOps notifies you of hearings, orders, and deadlines."
      />

      {banner ? <InlineBanner tone={banner.tone} message={banner.text} /> : null}

      {!effectivePrefs && prefs.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : !effectivePrefs && prefs.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={prefs.resource.error.message}
          actionLabel="Retry"
          onAction={prefs.reload}
        />
      ) : effectivePrefs ? (
        (() => {
          const data = effectivePrefs;
          const categoryEntries = Object.entries(data.event_categories);
          return (
            <>
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Digest frequency</Text>
                <FilterChipRow<NotificationPreferencesState["digest_frequency"]>
                  value={data.digest_frequency}
                  disabled={saving}
                  onChange={(freq) => {
                    if (freq === data.digest_frequency) return;
                    void savePatch(
                      { digest_frequency: freq },
                      `Digest cadence set to ${formatEnumLabel(freq)}.`,
                    );
                  }}
                  options={[
                    { value: "immediate", label: "Immediate" },
                    { value: "daily", label: "Daily" },
                    { value: "weekly", label: "Weekly" },
                    { value: "disabled", label: "Paused" },
                  ]}
                />
              </SurfaceCard>

              <SurfaceCard>
                <Text style={styles.sectionLabel}>In-app & email channels</Text>
                {(["in_app", "email"] as const).map((ch, idx) => {
                  const configured = data.provider_configured[ch];
                  return (
                    <View
                      key={ch}
                      style={[
                        idx === 0 ? styles.divider : undefined,
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingVertical: 10,
                          gap: 12,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
                          {formatEnumLabel(ch)}
                        </Text>
                        <Text style={styles.label}>
                          {configured
                            ? "Configured for this workspace"
                            : "Provider not configured"}
                        </Text>
                      </View>
                      <Switch
                        accessibilityLabel={`${formatEnumLabel(ch)} notifications`}
                        accessibilityState={{
                          checked: Boolean(data.channels[ch]),
                          disabled: saving || !configured,
                        }}
                        value={data.channels[ch]}
                        disabled={saving || !configured}
                        thumbColor={colors.surface}
                        trackColor={{ false: colors.rule, true: colors.brand }}
                        onValueChange={(next) =>
                          void savePatch(
                            { channels: { [ch]: next } },
                            `${formatEnumLabel(ch)} notifications ${next ? "enabled" : "disabled"}.`,
                          )
                        }
                      />
                    </View>
                  );
                })}
              </SurfaceCard>

              {categoryEntries.length > 0 ? (
                <SurfaceCard>
                  <Text style={styles.sectionLabel}>Alert categories</Text>
                  {categoryEntries.map(([catKey, enabled], idx) => (
                    <View
                      key={catKey}
                      style={[
                        idx < categoryEntries.length - 1 ? styles.divider : undefined,
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingVertical: 8,
                          gap: 12,
                        },
                      ]}
                    >
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansMedium, fontSize: 14.5, flex: 1 }}>
                        {formatEnumLabel(catKey)}
                      </Text>
                      <Switch
                        accessibilityLabel={`${formatEnumLabel(catKey)} alerts`}
                        accessibilityState={{
                          checked: Boolean(enabled),
                          disabled: saving,
                        }}
                        value={enabled}
                        disabled={saving}
                        thumbColor={colors.surface}
                        trackColor={{ false: colors.rule, true: colors.brand }}
                        onValueChange={(next) =>
                          void savePatch(
                            { event_categories: { ...data.event_categories, [catKey]: next } },
                            `${formatEnumLabel(catKey)} alerts ${next ? "enabled" : "disabled"}.`,
                          )
                        }
                      />
                    </View>
                  ))}
                </SurfaceCard>
              ) : null}

              {/* SMS & WhatsApp Phone Verification + Explicit Legal Consent */}
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Text (SMS) & WhatsApp Reminders</Text>
                <Text style={styles.muted}>
                  Off unless you verify a mobile number and consent per channel. Messages carry only
                  the Matter code, hearing date, time, and court.
                </Text>

                {phone.resource.state === "loading" && !phoneStatus ? (
                  <SkeletonRows count={2} />
                ) : phone.resource.state === "error" && !phoneStatus ? (
                  <InlineBanner
                    tone="danger"
                    message={phone.resource.error.message}
                    actionLabel="Retry"
                    onAction={phone.reload}
                  />
                ) : phoneStatus ? (
                  <View style={{ gap: 12, marginTop: 4 }}>
                    {phoneStatus.verified && !editingPhone ? (
                      <View
                        style={{
                          padding: 12,
                          borderRadius: radii.md,
                          borderWidth: 1,
                          borderColor: colors.line,
                          backgroundColor: colors.background,
                          gap: 10,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                          <Text style={[styles.mono, { fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.ink, fontSize: 14, flex: 1, minWidth: 0 }]}>
                            {phoneStatus.phone_masked}
                          </Text>
                          <View style={{ flexShrink: 0 }}>
                            <StatusMarker status="verified" label="Verified" />
                          </View>
                        </View>
                        <View style={styles.row}>
                          <ActionChip
                            label="Change number"
                            variant="outline"
                            disabled={phoneBusy}
                            onPress={() => setEditingPhone(true)}
                          />
                          <ActionChip
                            testID="phone-remove-open"
                            label="Remove number"
                            variant="danger"
                            disabled={phoneBusy}
                            onPress={() => {
                              setRemovePhoneErr(null);
                              setConfirmRemovePhone(true);
                            }}
                          />
                        </View>
                      </View>
                    ) : null}

                    {!phoneStatus.verified || editingPhone ? (
                      codeChannels.length === 0 ? (
                        <InlineBanner
                          tone="info"
                          message="SMS and WhatsApp reminders are not enabled for this workspace yet. A workspace admin can configure them under Admin → Notifications."
                        />
                      ) : (
                        <View style={{ gap: 10 }}>
                          <FocusedInput
                            testID="phone-verify-number-input"
                            label="Mobile number"
                            value={phoneNumber}
                            onChangeText={setPhoneNumber}
                            placeholder="+91 98123 45678"
                            keyboardType="phone-pad"
                          />
                          {codeChannels.length > 1 ? (
                            <View style={{ gap: 6 }}>
                              <Text style={styles.fieldLabel}>Send verification code via</Text>
                              <FilterChipRow<PhoneChannel>
                                value={selectedCodeChannel ?? "sms"}
                                onChange={setCodeChannel}
                                disabled={phoneBusy}
                                options={codeChannels.map((ch) => ({
                                  value: ch,
                                  label: formatEnumLabel(ch),
                                }))}
                              />
                            </View>
                          ) : null}
                          <View style={styles.row}>
                            <ActionChip
                              testID="phone-verify-send-btn"
                              label={phoneBusy ? "Sending..." : "Send code"}
                              variant="primary"
                              disabled={phoneBusy || !phoneNumber.trim() || !selectedCodeChannel}
                              onPress={async () => {
                                if (!selectedCodeChannel || phoneBusy || phoneBusyRef.current) return;
                                phoneBusyRef.current = true;
                                setPhoneBusy(true);
                                setBanner(null);
                                try {
                                  const next = await repo.startPhoneVerification(
                                    phoneNumber.trim(),
                                    selectedCodeChannel,
                                  );
                                  setPhoneState(next);
                                  setOtpCode("");
                                  const nextPendingInbound = next.contacts?.find(
                                    (entry) =>
                                      entry.verification_pending &&
                                      entry.verification_mode === "inbound_whatsapp",
                                  );
                                  if (
                                    next.verification_mode === "inbound_whatsapp" ||
                                    Boolean(nextPendingInbound)
                                  ) {
                                    setInboundChallenge({
                                      token:
                                        next.verification_inbound_code ??
                                        nextPendingInbound?.verification_inbound_code ??
                                        null,
                                      whatsappUrl:
                                        next.verification_whatsapp_url ??
                                        nextPendingInbound?.verification_whatsapp_url ??
                                        null,
                                      displayNumber:
                                        next.verification_whatsapp_display_number ??
                                        nextPendingInbound?.verification_whatsapp_display_number ??
                                        null,
                                    });
                                    toast.show(
                                      "Send the verification message on WhatsApp to finish.",
                                      "info",
                                    );
                                  } else {
                                    setInboundChallenge(null);
                                    toast.show("Verification code sent.", "success");
                                  }
                                } catch (err) {
                                  setBanner({ tone: "danger", text: mutationFailureMessage(err) });
                                } finally {
                                  phoneBusyRef.current = false;
                                  setPhoneBusy(false);
                                }
                              }}
                            />
                            {editingPhone ? (
                              <ActionChip
                                label="Cancel"
                                variant="ghost"
                                onPress={() => setEditingPhone(false)}
                              />
                            ) : null}
                          </View>
                        </View>
                      )
                    ) : null}

                    {phoneStatus.verification_pending ? (
                      isInboundWhatsappVerification ? (
                        <View
                          testID="phone-verify-inbound-whatsapp-card"
                          style={{
                            gap: 10,
                            padding: 12,
                            borderRadius: radii.md,
                            borderWidth: 1,
                            borderColor: colors.brand,
                            backgroundColor: colors.tonal,
                          }}
                        >
                          <Text
                            style={{
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 15,
                            }}
                          >
                            Verify on WhatsApp
                          </Text>
                          {inboundVerifyCommand ? (
                            <Text style={styles.body}>
                              Send{" "}
                              <Text style={{ fontFamily: fonts.sansBold }}>
                                {inboundVerifyCommand}
                              </Text>{" "}
                              from {phoneStatus.phone_masked ?? "your registered phone"}
                              {inboundDisplayNumber
                                ? ` to ${inboundDisplayNumber} on WhatsApp.`
                                : " on WhatsApp."}
                            </Text>
                          ) : (
                            <Text style={styles.body}>
                              Open WhatsApp from {phoneStatus.phone_masked ?? "your registered phone"}
                              {inboundDisplayNumber
                                ? ` and send your verification message to ${inboundDisplayNumber}.`
                                : " and send your verification message."}{" "}
                              If you need a new verification message, tap Send code again.
                            </Text>
                          )}
                          <View style={{ gap: 8 }}>
                            {inboundWhatsappUrl ? (
                              <ActionChip
                                testID="phone-verify-open-whatsapp"
                                label="Open WhatsApp to verify"
                                icon="open-outline"
                                variant="primary"
                                fullWidth
                                disabled={phoneBusy}
                                onPress={() =>
                                  void openVerifiedHttpsUrl(inboundWhatsappUrl, toast)
                                }
                              />
                            ) : null}
                            <ActionChip
                              testID="phone-verify-check-status"
                              label={
                                phoneBusy
                                  ? "Checking..."
                                  : "Check verification status"
                              }
                              icon="refresh-outline"
                              variant={inboundWhatsappUrl ? "secondary" : "primary"}
                              fullWidth
                              disabled={phoneBusy}
                              onPress={async () => {
                                if (phoneBusy || phoneBusyRef.current) return;
                                phoneBusyRef.current = true;
                                setPhoneBusy(true);
                                setBanner(null);
                                try {
                                  const refreshed = await repo.getPhoneContact();
                                  setPhoneState(refreshed);
                                  if (refreshed.verified) {
                                    setInboundChallenge(null);
                                    setEditingPhone(false);
                                    setPhoneNumber("");
                                    setOtpCode("");
                                    toast.show("Mobile number verified.", "success");
                                    prefs.reload();
                                  } else {
                                    const msg =
                                      "Still waiting for your WhatsApp verification message.";
                                    setBanner({ tone: "info", text: msg });
                                    toast.show(msg, "info");
                                  }
                                } catch (err) {
                                  setBanner({
                                    tone: "danger",
                                    text: mutationFailureMessage(err),
                                  });
                                } finally {
                                  phoneBusyRef.current = false;
                                  setPhoneBusy(false);
                                }
                              }}
                            />
                          </View>
                        </View>
                      ) : (
                        <View
                          testID="phone-verify-outbound-otp-card"
                          style={{
                            gap: 10,
                            padding: 12,
                            borderRadius: radii.md,
                            borderWidth: 1,
                            borderColor: colors.brand,
                            backgroundColor: colors.tonal,
                          }}
                        >
                          <FocusedInput
                            testID="phone-verify-otp-input"
                            label={`Enter 6-digit code sent to ${phoneStatus.phone_masked ?? "your phone"}`}
                            value={otpCode}
                            onChangeText={(txt) => setOtpCode(txt.replace(/\D/g, "").slice(0, 6))}
                            placeholder="000000"
                            keyboardType="number-pad"
                          />
                          <ActionChip
                            testID="phone-verify-otp-submit"
                            label={phoneBusy ? "Verifying..." : "Verify code"}
                            icon="checkmark-outline"
                            variant="primary"
                            fullWidth
                            disabled={phoneBusy || otpCode.length !== 6}
                            onPress={async () => {
                              if (phoneBusy || phoneBusyRef.current) return;
                              phoneBusyRef.current = true;
                              setPhoneBusy(true);
                              setBanner(null);
                              try {
                                const next = await repo.confirmPhoneVerification(otpCode);
                                setPhoneState(next);
                                setInboundChallenge(null);
                                setEditingPhone(false);
                                setPhoneNumber("");
                                setOtpCode("");
                                toast.show("Mobile number verified.", "success");
                                prefs.reload();
                              } catch (err) {
                                setBanner({ tone: "danger", text: mutationFailureMessage(err) });
                              } finally {
                                phoneBusyRef.current = false;
                                setPhoneBusy(false);
                              }
                            }}
                          />
                        </View>
                      )
                    ) : null}

                    {/* Per-channel consent controls */}
                    {(["sms", "whatsapp"] as const).map((ch) => {
                      const rec = phoneStatus.channels[ch];
                      const canOptIn = phoneStatus.verified && rec.tenant_enabled && rec.provider_ready;
                      const reasonCopy = rec.blocked_reason
                        ? (PHONE_BLOCK_COPY[rec.blocked_reason] ?? formatEnumLabel(rec.blocked_reason))
                        : null;
                      return (
                        <View
                          key={ch}
                          style={{
                            paddingTop: 10,
                            borderTopWidth: 1,
                            borderTopColor: colors.line,
                            gap: 8,
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                            <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                              {formatEnumLabel(ch)}
                            </Text>
                            <View style={{ flexShrink: 0 }}>
                              <StatusMarker
                                status={rec.deliverable ? "active" : rec.opted_in ? "warning" : "inactive"}
                                label={rec.deliverable ? "Active" : rec.opted_in ? "Opted in" : "Off"}
                              />
                            </View>
                          </View>
                          {reasonCopy ? <Text style={styles.label}>{reasonCopy}</Text> : null}

                          {rec.opted_in ? (
                            <ActionChip
                              label={phoneBusy ? "Updating..." : `Turn off ${formatEnumLabel(ch)}`}
                              variant="outline"
                              disabled={phoneBusy}
                              onPress={async () => {
                                if (phoneBusy || phoneBusyRef.current) return;
                                phoneBusyRef.current = true;
                                setPhoneBusy(true);
                                setBanner(null);
                                try {
                                  const next = await repo.setPhoneConsent({
                                    channel: ch,
                                    optedIn: false,
                                  });
                                  setPhoneState(next);
                                  toast.show(`${formatEnumLabel(ch)} reminders turned off.`, "success");
                                  prefs.reload();
                                } catch (err) {
                                  setBanner({ tone: "danger", text: mutationFailureMessage(err) });
                                } finally {
                                  phoneBusyRef.current = false;
                                  setPhoneBusy(false);
                                }
                              }}
                            />
                          ) : canOptIn ? (
                            <View style={{ gap: 8 }}>
                              <Pressable
                                testID={`phone-consent-check-${ch}`}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: agreed[ch] }}
                                onPress={() =>
                                  setAgreed((prev) => ({ ...prev, [ch]: !prev[ch] }))
                                }
                                style={{
                                  flexDirection: "row",
                                  alignItems: "flex-start",
                                  gap: 8,
                                  paddingVertical: 6,
                                }}
                              >
                                <ChamberIcon
                                  name={agreed[ch] ? "checkbox" : "checkbox-outline"}
                                  size={20}
                                  color={agreed[ch] ? colors.brand : colors.muted}
                                />
                                <Text style={[styles.label, { flex: 1, color: colors.inkSecondary }]}>
                                  {phoneConsentCopy(ch)}
                                </Text>
                              </Pressable>
                              <ActionChip
                                testID={`phone-consent-optin-${ch}`}
                                label={phoneBusy ? "Saving..." : `Turn on ${formatEnumLabel(ch)}`}
                                variant="primary"
                                disabled={phoneBusy || !agreed[ch]}
                                onPress={async () => {
                                  if (phoneBusy || phoneBusyRef.current) return;
                                  phoneBusyRef.current = true;
                                  setPhoneBusy(true);
                                  setBanner(null);
                                  try {
                                    const next = await repo.setPhoneConsent({
                                      channel: ch,
                                      optedIn: true,
                                      consentTextVersion: PHONE_CONSENT_TEXT_VERSION,
                                    });
                                    setPhoneState(next);
                                    setAgreed((prev) => ({ ...prev, [ch]: false }));
                                    toast.show(`${formatEnumLabel(ch)} reminders turned on.`, "success");
                                    prefs.reload();
                                  } catch (err) {
                                    setBanner({ tone: "danger", text: mutationFailureMessage(err) });
                                  } finally {
                                    phoneBusyRef.current = false;
                                    setPhoneBusy(false);
                                  }
                                }}
                              />
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </SurfaceCard>

              <ActionChip
                label={saving ? "Sending..." : "Send test in-app alert"}
                icon="notifications-outline"
                variant="secondary"
                disabled={saving}
                onPress={async () => {
                  if (saving || savingRef.current) return;
                  savingRef.current = true;
                  setSaving(true);
                  setBanner(null);
                  try {
                    await repo.sendTestNotification();
                    const msg = "Test notification queued in your workspace inbox.";
                    setBanner({ tone: "success", text: msg });
                    toast.show(msg, "success");
                  } catch (err) {
                    setBanner({ tone: "danger", text: mutationFailureMessage(err) });
                  } finally {
                    savingRef.current = false;
                    setSaving(false);
                  }
                }}
              />

              <ConfirmSheet
                testID="phone-remove-confirm"
                visible={confirmRemovePhone}
                title="Remove verified mobile number?"
                message="This stops all SMS and WhatsApp reminders immediately until you verify a number again."
                confirmLabel="Remove number"
                destructive
                busy={phoneBusy}
                error={removePhoneErr}
                onCancel={() => {
                  if (!phoneBusy) {
                    setConfirmRemovePhone(false);
                    setRemovePhoneErr(null);
                  }
                }}
                onConfirm={async () => {
                  if (phoneBusy || phoneBusyRef.current) return;
                  phoneBusyRef.current = true;
                  setPhoneBusy(true);
                  setRemovePhoneErr(null);
                  setBanner(null);
                  try {
                    const next = await repo.removePhoneContact();
                    setPhoneState(next);
                    setInboundChallenge(null);
                    setConfirmRemovePhone(false);
                    setRemovePhoneErr(null);
                    setEditingPhone(false);
                    toast.show("Mobile number removed.", "success");
                    prefs.reload();
                  } catch (err) {
                    const msg = mutationFailureMessage(err);
                    setRemovePhoneErr(msg);
                    setBanner({ tone: "danger", text: msg });
                  } finally {
                    phoneBusyRef.current = false;
                    setPhoneBusy(false);
                  }
                }}
              />
            </>
          );
        })()
      ) : null}
    </ScrollView>
  );
}
