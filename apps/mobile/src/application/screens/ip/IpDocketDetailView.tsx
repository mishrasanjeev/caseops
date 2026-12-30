import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, Switch, Text, View } from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  RegisterHeader,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatMoneyMinor,
  formatShortDate,
  formatShortDateTime,
  useToast,
} from "../../../components/BoundRegister";
import { Empty, Fact } from "../../../components/Content";
import { colors, fonts, styles, target } from "../../../components/theme";
import { localDay } from "../../../domain/contracts";
import {
  IP_DOCUMENT_STATES,
  IP_IDENTIFIER_KINDS,
  IP_LIFECYCLE_TARGETS,
  IP_MATTER_RELATION_ROLES,
  IP_PROSECUTION_EVENT_KINDS,
  MAX_IP_DOCUMENT_DOWNLOAD_BYTES,
  TRADEMARK_FILING_PHASES,
  TRADEMARK_MARK_KINDS,
  formatIpAlertBody,
  type ContractsIpOpsRepository,
  type IpAccessPanel,
  type IpAccessPreview,
  type IpCoreRecords,
  type IpDailyEscalation,
  type IpDeadlineWorkspace,
  type IpDirectoryUser,
  type IpDocketDetail,
  type IpDocumentNamingPreview,
  type IpDocumentRecord,
  type IpDocumentRetirementPreview,
  type IpDocumentState,
  type IpDocumentTaxonomyEntry,
  type IpEvidenceCandidate,
  type IpIdentifierKind,
  type IpLegalDeadline,
  type IpLifecyclePreview,
  type IpLifecycleTargetStatus,
  type IpMatterLinkRecord,
  type IpMatterRelationRole,
  type IpPortfolioItem,
  type IpProceedingRecord,
  type IpProsecutionEventKind,
  type IpProsecutionEventPreview,
  type IpProsecutionWorkspace,
  type IpRecipientNotification,
  type IpRenewalItem,
  type IpRenewalTermRecord,
  type IpSharedHearing,
  type TrademarkFilingPhase,
  type TrademarkMarkKind,
} from "../../../domain/contracts-ip-ops";
import { mutationFailureMessage } from "../../../domain/repository";
import { pickBoundedDocumentBytes } from "../../../files/native";
import { openPrivateExportFile } from "../../../files/private-export";
import type { RequestBytes } from "../../../viewer/contracts";

function hasAnyCap(capabilities: string[] | undefined, required: string[]): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return required.some((cap) => capabilities.includes(cap));
}

const FALLBACK_TAXONOMY: IpDocumentTaxonomyEntry[] = [
  { key: "application_form", label: "Application Form", is_active: true },
  { key: "specification", label: "Specification / Claims", is_active: true },
  { key: "office_action", label: "Office Action / Examination Report", is_active: true },
  { key: "response", label: "Response / Reply", is_active: true },
  { key: "certificate", label: "Registration / Grant Certificate", is_active: true },
  { key: "correspondence", label: "Correspondence / Notice", is_active: true },
  { key: "power_of_attorney", label: "Power of Attorney", is_active: true },
  { key: "other", label: "Other Supporting Document", is_active: true },
];

// ============================================================================
// SHARED SECTION 1: IP DOCUMENTS MANAGER (Trademarks & Patents)
// ============================================================================
export function IpDocumentsSection({
  repo,
  docketId,
  assetType,
  markHint,
  jurisdictionHint,
  appNoHint,
  requestBytes,
  canWrite,
  isActive,
  onChanged,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  assetType: "Trademark" | "Patent";
  markHint?: string | null;
  jurisdictionHint?: string | null;
  appNoHint?: string | null;
  requestBytes?: RequestBytes;
  canWrite: boolean;
  isActive: boolean;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [docs, setDocs] = useState<IpDocumentRecord[]>([]);
  const [taxonomy, setTaxonomy] = useState<IpDocumentTaxonomyEntry[]>(FALLBACK_TAXONOMY);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Upload modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [upTaxKey, setUpTaxKey] = useState("application_form");
  const [upTitle, setUpTitle] = useState("");
  const [upConf, setUpConf] = useState<"internal" | "confidential" | "restricted">(
    assetType === "Patent" ? "restricted" : "internal",
  );
  const [upPriv, setUpPriv] = useState(false);
  const [upDate, setUpDate] = useState(localDay());
  const [upNamingPreview, setUpNamingPreview] =
    useState<IpDocumentNamingPreview | null>(null);
  const [upErr, setUpErr] = useState<string | null>(null);

  // Transition modal state
  const [transitionDoc, setTransitionDoc] = useState<IpDocumentRecord | null>(null);
  const [targetState, setTargetState] = useState<IpDocumentState>("review");
  const [transitionErr, setTransitionErr] = useState<string | null>(null);

  // Retire modal state
  const [retireDoc, setRetireDoc] = useState<IpDocumentRecord | null>(null);
  const [retirePreview, setRetirePreview] =
    useState<IpDocumentRetirementPreview | null>(null);
  const [retireLoading, setRetireLoading] = useState(false);
  const [retireReason, setRetireReason] = useState("");
  const [retireErr, setRetireErr] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErr(null);
      try {
        const res = await repo.listIpDocuments(docketId, showHistory, signal);
        if (!signal?.aborted) setDocs(res.items);
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load IP documents."));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, docketId, showHistory],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    void repo
      .getIpDocumentTaxonomy(ctrl.signal)
      .then((entries) => {
        const active = entries.filter((e) => e.is_active);
        if (!ctrl.signal.aborted && active.length > 0) {
          setTaxonomy(active);
          setUpTaxKey(active[0].key);
        }
      })
      .catch(() => {
        // Keep FALLBACK_TAXONOMY silently
      });
    return () => ctrl.abort();
  }, [load, repo]);

  const handleDownload = async (doc: IpDocumentRecord) => {
    const latest =
      doc.versions.find((v) => v.version === doc.current_version) ?? doc.versions[0];
    if (!latest) return;
    if (!requestBytes) {
      toast.show("File download requires an active binary session transport.", "info");
      return;
    }
    setBusyId(`dl:${doc.id}`);
    try {
      const fetched = await repo.downloadIpDocumentVersion(
        doc.id,
        latest.version,
        requestBytes,
      );
      try {
        if (!fetched.bytes.byteLength) {
          throw new Error("Downloaded IP document was empty.");
        }
        const saved = await openPrivateExportFile({
          bytes: fetched.bytes,
          filename: latest.display_name || latest.original_filename || `${doc.title}.pdf`,
          mimeType: fetched.contentType || latest.content_type || "application/pdf",
          title: doc.title,
          message: doc.title,
        });
        toast.show(`Document ready (${saved.filename}).`, "success");
      } finally {
        fetched.bytes.fill(0);
      }
    } catch (e) {
      toast.show(mutationFailureMessage(e, "Could not download document."), "danger");
    } finally {
      setBusyId(null);
    }
  };

  const handleReplaceVersion = async (doc: IpDocumentRecord) => {
    setBusyId(`rep:${doc.id}`);
    try {
      const picked = await pickBoundedDocumentBytes({
        maxBytes: MAX_IP_DOCUMENT_DOWNLOAD_BYTES,
      });
      if (!picked) return;
      try {
        await repo.uploadIpDocumentNewVersion(doc.id, picked, {
          expected_current_version: doc.current_version,
          asset_type: assetType,
          mark: markHint ?? undefined,
          jurisdiction: jurisdictionHint ?? undefined,
          application_no: appNoHint ?? undefined,
          document_date: localDay(),
        });
        toast.show(`Uploaded v${doc.current_version + 1} for ${doc.title}.`, "success");
        await load();
        onChanged?.();
      } finally {
        picked.bytes.fill(0);
      }
    } catch (e) {
      toast.show(mutationFailureMessage(e, "Could not upload new version."), "danger");
    } finally {
      setBusyId(null);
    }
  };

  const openRetire = async (doc: IpDocumentRecord) => {
    setRetireDoc(doc);
    setRetirePreview(null);
    setRetireReason("");
    setRetireErr(null);
    setRetireLoading(true);
    try {
      const preview = await repo.getIpDocumentRetirement(doc.id);
      setRetirePreview(preview);
    } catch (e) {
      setRetireErr(mutationFailureMessage(e, "Could not inspect retirement blockers."));
    } finally {
      setRetireLoading(false);
    }
  };

  return (
    <View testID="ip-documents-section" style={{ gap: 10 }}>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        {canWrite && isActive ? (
          <ActionChip
            testID="ip-doc-upload-btn"
            label="Upload document"
            icon="cloud-upload-outline"
            variant="primary"
            onPress={() => {
              setUpTitle("");
              setUpDate(localDay());
              setUpNamingPreview(null);
              setUpErr(null);
              setUploadOpen(true);
            }}
          />
        ) : null}
        <ActionChip
          testID="ip-doc-toggle-history"
          label={showHistory ? "Showing history" : "Show retired"}
          icon="time-outline"
          variant={showHistory ? "selected" : "outline"}
          onPress={() => setShowHistory((v) => !v)}
        />
      </View>

      {loading ? (
        <SkeletonRows count={2} />
      ) : err ? (
        <InlineBanner
          tone="danger"
          message={err}
          actionLabel="Retry"
          onAction={() => void load()}
        />
      ) : docs.length === 0 ? (
        <Empty
          icon="documents-outline"
          title="No IP documents yet"
          message="Upload filings, office actions, certificates, or disclosures linked to this docket."
        />
      ) : (
        docs.map((doc) => {
          const latest =
            doc.versions.find((v) => v.version === doc.current_version) ??
            doc.versions[0];
          const readOnly = Boolean(doc.retirement || doc.read_only_reason);
          return (
            <SurfaceCard key={doc.id} testID={`ip-doc-card-${doc.id}`}>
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
                  {doc.title}
                </Text>
                <StatusMarker status={doc.retirement ? "retired" : latest?.state ?? "draft"} />
              </View>
              <Text style={styles.muted}>
                {[
                  doc.taxonomy_label,
                  `v${doc.current_version}`,
                  formatEnumLabel(doc.confidentiality),
                  doc.is_privileged ? "Privileged" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {latest ? (
                <Text style={styles.mono}>
                  {[latest.display_name, formatEnumLabel(latest.processing_status)]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
              {doc.retirement ? (
                <InlineBanner
                  tone="info"
                  message={`Retired by ${doc.retirement.retired_by_name}: ${doc.retirement.reason}`}
                />
              ) : null}
              <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                {latest ? (
                  <ActionChip
                    testID={`ip-doc-download-${doc.id}`}
                    label={busyId === `dl:${doc.id}` ? "Opening..." : "View / Download"}
                    icon="cloud-download-outline"
                    variant="secondary"
                    disabled={Boolean(busyId)}
                    onPress={() => void handleDownload(doc)}
                  />
                ) : null}
                {canWrite && isActive && !readOnly ? (
                  <>
                    <ActionChip
                      testID={`ip-doc-replace-${doc.id}`}
                      label={busyId === `rep:${doc.id}` ? "Uploading..." : "Replace"}
                      icon="cloud-upload-outline"
                      variant="outline"
                      disabled={Boolean(busyId)}
                      onPress={() => void handleReplaceVersion(doc)}
                    />
                    <ActionChip
                      testID={`ip-doc-transition-${doc.id}`}
                      label="State"
                      icon="git-commit-outline"
                      variant="outline"
                      disabled={Boolean(busyId)}
                      onPress={() => {
                        setTransitionDoc(doc);
                        setTargetState(latest?.state === "draft" ? "review" : "approved");
                        setTransitionErr(null);
                      }}
                    />
                    <ActionChip
                      testID={`ip-doc-retire-${doc.id}`}
                      label="Retire"
                      icon="archive-outline"
                      variant="danger"
                      disabled={Boolean(busyId)}
                      onPress={() => void openRetire(doc)}
                    />
                  </>
                ) : null}
              </View>
            </SurfaceCard>
          );
        })
      )}

      {/* Upload IP Document Sheet */}
      <SheetModal
        testID="ip-doc-upload-modal"
        visible={uploadOpen}
        title="Upload IP document"
        subtitle={`Standardized ${assetType.toLowerCase()} document filing`}
        closeDisabled={busyId === "upload"}
        onClose={() => setUploadOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Document category *</Text>
          <FilterChipRow<string>
            value={upTaxKey}
            onChange={(next) => {
              setUpTaxKey(next);
              setUpNamingPreview(null);
            }}
            options={taxonomy.map((t) => ({ value: t.key, label: t.label }))}
          />
        </View>
        <FocusedInput
          testID="ip-doc-upload-title"
          label="Document title"
          value={upTitle}
          onChangeText={setUpTitle}
          placeholder="e.g. TM-A Application Filing Receipt"
        />
        <FocusedInput
          testID="ip-doc-upload-date"
          label="Document date (YYYY-MM-DD)"
          value={upDate}
          onChangeText={setUpDate}
          placeholder="YYYY-MM-DD"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Confidentiality</Text>
          <FilterChipRow<"internal" | "confidential" | "restricted">
            value={upConf}
            onChange={setUpConf}
            options={[
              { value: "internal", label: "Internal" },
              { value: "confidential", label: "Confidential" },
              { value: "restricted", label: "Restricted" },
            ]}
          />
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            minHeight: target,
          }}
        >
          <Text style={styles.fieldLabel}>Attorney-client privileged</Text>
          <Switch
            accessibilityLabel="Attorney-client privileged"
            accessibilityState={{ checked: upPriv }}
            value={upPriv}
            onValueChange={setUpPriv}
          />
        </View>

        <ActionChip
          testID="ip-doc-naming-preview-btn"
          label="Preview standardized filename"
          icon="eye-outline"
          variant="outline"
          disabled={busyId === "upload"}
          onPress={async () => {
            setUpErr(null);
            try {
              const preview = await repo.previewIpDocumentName({
                asset_type: assetType,
                mark: markHint ?? undefined,
                jurisdiction: jurisdictionHint ?? undefined,
                application_no: appNoHint ?? undefined,
                document_type: upTaxKey,
                document_date: upDate.trim() || null,
                version: 1,
                extension: "pdf",
              });
              setUpNamingPreview(preview);
            } catch (e) {
              setUpErr(mutationFailureMessage(e, "Could not preview filename."));
            }
          }}
        />
        {upNamingPreview ? (
          <SurfaceCard testID="ip-doc-naming-preview-result">
            <Fact label="Standardized name" value={upNamingPreview.resolved_name} mono />
            {upNamingPreview.warnings.length > 0 ? (
              <Text style={styles.muted}>{upNamingPreview.warnings.join("; ")}</Text>
            ) : null}
          </SurfaceCard>
        ) : null}

        {upErr ? <InlineBanner tone="danger" message={upErr} /> : null}

        <ActionChip
          testID="ip-doc-upload-pick-submit"
          label={busyId === "upload" ? "Uploading..." : "Choose file & upload"}
          icon="cloud-upload-outline"
          variant="primary"
          fullWidth
          disabled={busyId === "upload"}
          onPress={async () => {
            setBusyId("upload");
            setUpErr(null);
            try {
              const picked = await pickBoundedDocumentBytes({
                maxBytes: MAX_IP_DOCUMENT_DOWNLOAD_BYTES,
              });
              if (!picked) return;
              try {
                await repo.uploadIpDocument(picked, {
                  docket_id: docketId,
                  taxonomy_key: upTaxKey,
                  title: upTitle.trim() || picked.name,
                  confidentiality: upConf,
                  is_privileged: upPriv,
                  asset_type: assetType,
                  mark: markHint ?? undefined,
                  jurisdiction: jurisdictionHint ?? undefined,
                  application_no: appNoHint ?? undefined,
                  document_date: upDate.trim() || null,
                });
                toast.show(`Uploaded ${picked.name}.`, "success");
                setUploadOpen(false);
                await load();
                onChanged?.();
              } finally {
                picked.bytes.fill(0);
              }
            } catch (e) {
              setUpErr(mutationFailureMessage(e, "Could not upload document."));
            } finally {
              setBusyId(null);
            }
          }}
        />
      </SheetModal>

      {/* Transition Document State Sheet */}
      <SheetModal
        testID="ip-doc-transition-modal"
        visible={Boolean(transitionDoc)}
        title="Transition document state"
        subtitle={transitionDoc?.title}
        closeDisabled={busyId === "transition"}
        onClose={() => setTransitionDoc(null)}
      >
        {transitionDoc ? (
          <>
            <FilterChipRow<IpDocumentState>
              value={targetState}
              onChange={setTargetState}
              options={IP_DOCUMENT_STATES.filter((s) => s !== "superseded").map((s) => ({
                value: s,
                label: formatEnumLabel(s),
              }))}
            />
            {transitionErr ? <InlineBanner tone="danger" message={transitionErr} /> : null}
            <ActionChip
              testID="ip-doc-transition-submit"
              label={busyId === "transition" ? "Updating..." : "Update state"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busyId === "transition"}
              onPress={async () => {
                const latest =
                  transitionDoc.versions.find(
                    (v) => v.version === transitionDoc.current_version,
                  ) ?? transitionDoc.versions[0];
                if (!latest) return;
                setBusyId("transition");
                setTransitionErr(null);
                try {
                  await repo.transitionIpDocumentVersion(
                    transitionDoc.id,
                    latest.version,
                    {
                      expected_current_version: transitionDoc.current_version,
                      expected_state: latest.state,
                      target_state: targetState,
                    },
                  );
                  toast.show(
                    `Document moved to ${formatEnumLabel(targetState)}.`,
                    "success",
                  );
                  setTransitionDoc(null);
                  await load();
                  onChanged?.();
                } catch (e) {
                  setTransitionErr(
                    mutationFailureMessage(e, "Could not transition document state."),
                  );
                } finally {
                  setBusyId(null);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>

      {/* Retire Document Sheet */}
      <SheetModal
        testID="ip-doc-retire-modal"
        visible={Boolean(retireDoc)}
        title="Retire IP document"
        subtitle={retireDoc?.title}
        closeDisabled={busyId === "retire"}
        onClose={() => setRetireDoc(null)}
      >
        {retireLoading ? (
          <SkeletonRows count={2} />
        ) : retirePreview ? (
          <>
            {retirePreview.blockers.length > 0 ? (
              <SurfaceCard>
                <InlineBanner
                  tone="warning"
                  title="Document retirement blocked"
                  message="Other active records rely on this document as evidence."
                />
                {retirePreview.blockers.map((b, i) => (
                  <Text key={`${b.record_id}-${i}`} style={styles.body}>
                    • {b.label} ({formatEnumLabel(b.kind)}): {b.resolution}
                  </Text>
                ))}
              </SurfaceCard>
            ) : null}
            {retirePreview.permission_reason ? (
              <InlineBanner tone="danger" message={retirePreview.permission_reason} />
            ) : null}
            {retirePreview.may_retire ? (
              <>
                <FocusedInput
                  testID="ip-doc-retire-reason"
                  label="Retirement reason (min 10 characters) *"
                  value={retireReason}
                  onChangeText={setRetireReason}
                  placeholder="Explain why this document is retired from active evidence..."
                  multiline
                  numberOfLines={3}
                />
                {retireErr ? <InlineBanner tone="danger" message={retireErr} /> : null}
                <ActionChip
                  testID="ip-doc-retire-submit"
                  label={busyId === "retire" ? "Retiring..." : "Retire document"}
                  icon="archive-outline"
                  variant="dangerSolid"
                  fullWidth
                  disabled={busyId === "retire" || retireReason.trim().length < 10}
                  onPress={async () => {
                    if (!retireDoc) return;
                    setBusyId("retire");
                    setRetireErr(null);
                    try {
                      await repo.retireIpDocument(retireDoc.id, {
                        expected_current_version: retirePreview.current_version,
                        reason: retireReason.trim(),
                      });
                      toast.show("Document retired.", "success");
                      setRetireDoc(null);
                      await load();
                      onChanged?.();
                    } catch (e) {
                      setRetireErr(
                        mutationFailureMessage(e, "Could not retire document."),
                      );
                    } finally {
                      setBusyId(null);
                    }
                  }}
                />
              </>
            ) : null}
          </>
        ) : retireErr ? (
          <InlineBanner tone="danger" message={retireErr} />
        ) : null}
      </SheetModal>
    </View>
  );
}

// ============================================================================
// SHARED SECTION 2: IN-APP ALERTS (Active / Dismissed, Clean Formatting)
// ============================================================================
export function IpInAppAlertsSection({
  repo,
  docketId,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
}) {
  const toast = useToast();
  const [scope, setScope] = useState<"active" | "dismissed">("active");
  const [items, setItems] = useState<IpRecipientNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErr(null);
      try {
        const res = await repo.listIpInAppNotifications(
          docketId,
          scope === "dismissed",
          null,
          signal,
        );
        if (!signal?.aborted) setItems(res.items);
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load in-app alerts."));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, docketId, scope],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const updateAlert = async (
    note: IpRecipientNotification,
    nextStatus: "read" | "dismissed" | "unread",
  ) => {
    setBusyId(note.id);
    try {
      await repo.updateIpInAppNotification(docketId, note.id, {
        expected_status: note.status,
        status: nextStatus,
      });
      toast.show(
        nextStatus === "read"
          ? "Alert marked read."
          : nextStatus === "dismissed"
            ? "Alert dismissed."
            : "Alert restored.",
        "success",
      );
      await load();
    } catch (e) {
      toast.show(mutationFailureMessage(e, "Could not update alert."), "danger");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View testID="ip-in-app-alerts-section" style={{ gap: 8 }}>
      <SectionRule
        title="Your in-app alerts"
        count={items.length}
        icon="notifications-outline"
      />
      <FilterChipRow<"active" | "dismissed">
        testID="ip-alerts-scope"
        value={scope}
        onChange={setScope}
        options={[
          { value: "active", label: "Active" },
          { value: "dismissed", label: "Dismissed" },
        ]}
      />
      {loading ? (
        <SkeletonRows count={2} />
      ) : err ? (
        <InlineBanner
          tone="danger"
          message={err}
          actionLabel="Retry"
          onAction={() => void load()}
        />
      ) : items.length === 0 ? (
        <Text style={styles.muted}>
          {scope === "dismissed" ? "No dismissed alerts." : "No active alerts for this docket."}
        </Text>
      ) : (
        items.map((note) => {
          const formatted = formatIpAlertBody(note.body);
          return (
            <SurfaceCard key={note.id} testID={`ip-alert-${note.id}`}>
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
                    fontSize: 14.5,
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {note.title}
                </Text>
                <StatusMarker status={note.status} />
              </View>
              {formatted.isUnverifiedDeadline ? (
                <StatusMarker
                  status="warning"
                  label="Not a verified legal deadline"
                />
              ) : null}
              {formatted.summary ? (
                <Text style={styles.body}>{formatted.summary}</Text>
              ) : null}
              <Text style={styles.mono}>{formatShortDateTime(note.created_at)}</Text>
              <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                {note.status === "unread" ? (
                  <ActionChip
                    testID={`ip-alert-read-${note.id}`}
                    label="Mark read"
                    icon="checkmark-outline"
                    variant="outline"
                    disabled={busyId === note.id}
                    onPress={() => void updateAlert(note, "read")}
                  />
                ) : null}
                <ActionChip
                  testID={`ip-alert-toggle-${note.id}`}
                  label={scope === "dismissed" ? "Restore" : "Dismiss"}
                  icon={scope === "dismissed" ? "refresh-outline" : "close-outline"}
                  variant="secondary"
                  disabled={busyId === note.id}
                  onPress={() =>
                    void updateAlert(
                      note,
                      scope === "dismissed" ? "unread" : "dismissed",
                    )
                  }
                />
              </View>
            </SurfaceCard>
          );
        })
      )}
    </View>
  );
}

// ============================================================================
// SHARED SECTION 3: HEARINGS, DEADLINES & RENEWALS
// ============================================================================
export function IpHearingsAndDeadlinesSection({
  repo,
  docketId,
  docket,
  canWrite,
  isActive,
  showRenewals = true,
  onDocketChanged,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  docket?: IpDocketDetail | null;
  canWrite: boolean;
  isActive: boolean;
  showRenewals?: boolean;
  onDocketChanged?: () => void;
}) {
  const toast = useToast();
  const [hearings, setHearings] = useState<IpSharedHearing[]>([]);
  const [deadlineWs, setDeadlineWs] = useState<IpDeadlineWorkspace | null>(null);
  const [renewalTerms, setRenewalTerms] = useState<IpRenewalTermRecord[]>([]);
  const [users, setUsers] = useState<IpDirectoryUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Schedule hearing modal
  const [addHearingOpen, setAddHearingOpen] = useState(false);
  const [hDate, setHDate] = useState(localDay());
  const [hTimeStatus, setHTimeStatus] = useState<"exact" | "session" | "time_not_published">(
    "time_not_published",
  );
  const [hTime, setHTime] = useState("10:30:00");
  const [hSession, setHSession] = useState("Morning session");
  const [hForum, setHForum] = useState("Trade Marks Registry");
  const [hPurpose, setHPurpose] = useState("Show cause hearing");
  const [hMode, setHMode] = useState<"physical" | "virtual" | "hybrid" | "unknown">("virtual");
  const [hMeetingUrl, setHMeetingUrl] = useState("");
  const [hErr, setHErr] = useState<string | null>(null);

  // Update hearing modal
  const [editHearing, setEditHearing] = useState<IpSharedHearing | null>(null);
  const [ehStatus, setEhStatus] = useState<IpSharedHearing["status"]>("scheduled");
  const [ehDate, setEhDate] = useState("");
  const [ehOutcome, setEhOutcome] = useState("");
  const [ehErr, setEhErr] = useState<string | null>(null);

  // Propose deadline modal
  const [proposeOpen, setProposeOpen] = useState(false);
  const [pTitle, setPTitle] = useState("");
  const [pRuleId, setPRuleId] = useState("");
  const [pCalId, setPCalId] = useState("");
  const [pBaseDate, setPBaseDate] = useState(localDay());
  const [pErr, setPErr] = useState<string | null>(null);

  // Confirm / Complete deadline modals
  const [confirmTarget, setConfirmTarget] = useState<IpLegalDeadline | null>(null);
  const [confirmMemberId, setConfirmMemberId] = useState("");
  const [confirmErr, setConfirmErr] = useState<string | null>(null);

  const [completeTarget, setCompleteTarget] = useState<IpLegalDeadline | null>(null);
  const [compEvidence, setCompEvidence] = useState("");
  const [compAttestation, setCompAttestation] = useState("");
  const [compErr, setCompErr] = useState<string | null>(null);

  // Inline portfolio dates editor
  const [dateApp, setDateApp] = useState(docket?.source_application_on ?? "");
  const [dateRen, setDateRen] = useState(docket?.source_renewal_due_on ?? "");
  const [dateReason, setDateReason] = useState("");
  const [dateErr, setDateErr] = useState<string | null>(null);

  // Renewal instruction modal
  const [instrTerm, setInstrTerm] = useState<IpRenewalTermRecord | null>(null);
  const [instrDecision, setInstrDecision] = useState<
    "renew" | "do_not_renew" | "defer" | "clarification_required"
  >("renew");
  const [instrAuthority, setInstrAuthority] = useState("");
  const [instrChannel, setInstrChannel] = useState("email");
  const [instrEvidence, setInstrEvidence] = useState("");
  const [instrErr, setInstrErr] = useState<string | null>(null);

  useEffect(() => {
    setDateApp(docket?.source_application_on ?? "");
    setDateRen(docket?.source_renewal_due_on ?? "");
  }, [docket?.source_application_on, docket?.source_renewal_due_on]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const [hRes, dlRes, renRes, usrRes] = await Promise.all([
          repo.listIpHearings(docketId, signal).catch(() => []),
          repo.getIpDeadlineWorkspace(docketId, signal).catch(() => null),
          showRenewals
            ? repo.listIpRenewalTerms(docketId, signal).catch(() => [])
            : Promise.resolve([]),
          repo.listIpWorkspaceUsers(signal).catch(() => []),
        ]);
        if (signal?.aborted) return;
        setHearings(hRes);
        setDeadlineWs(dlRes);
        setRenewalTerms(renRes);
        setUsers(usrRes.filter((u) => u.membership_active));
        if (dlRes) {
          const activeRule =
            dlRes.rules.find((r) => dlRes.eligible_rule_version_ids.includes(r.id)) ??
            dlRes.rules[0];
          const activeCal =
            dlRes.calendars.find((c) => c.status === "active") ?? dlRes.calendars[0];
          if (activeRule) setPRuleId(activeRule.id);
          if (activeCal) setPCalId(activeCal.id);
          if (dlRes.eligible_responsible_membership_ids[0]) {
            setConfirmMemberId(dlRes.eligible_responsible_membership_ids[0]);
          } else if (usrRes[0]) {
            setConfirmMemberId(usrRes[0].membership_id);
          }
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, docketId, showRenewals],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  return (
    <View testID="ip-schedule-section" style={{ gap: 14 }}>
      <IpInAppAlertsSection repo={repo} docketId={docketId} />

      {/* Hearings */}
      <View style={{ gap: 8 }}>
        <SectionRule
          title="IP hearings"
          count={hearings.length}
          icon="calendar-outline"
          action={
            canWrite && isActive ? (
              <ActionChip
                testID="ip-hearing-add-btn"
                label="Schedule"
                icon="add-outline"
                variant="secondary"
                onPress={() => {
                  setHErr(null);
                  setAddHearingOpen(true);
                }}
              />
            ) : undefined
          }
        />
        {loading ? (
          <SkeletonRows count={2} />
        ) : hearings.length === 0 ? (
          <Text style={styles.muted}>No IP hearings scheduled for this docket.</Text>
        ) : (
          hearings.map((h) => (
            <SurfaceCard key={h.id} testID={`ip-hearing-card-${h.id}`}>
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
                  {h.purpose}
                </Text>
                <StatusMarker status={h.status} />
              </View>
              <Text style={styles.mono}>
                {[
                  formatShortDate(h.hearing_on),
                  h.hearing_time ?? h.session_label ?? formatEnumLabel(h.time_status),
                  formatEnumLabel(h.hearing_mode),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <Text style={styles.muted}>{h.forum_name}</Text>
              {canWrite && isActive ? (
                <ActionChip
                  testID={`ip-hearing-edit-${h.id}`}
                  label="Update / Reschedule"
                  icon="create-outline"
                  variant="outline"
                  onPress={() => {
                    setEditHearing(h);
                    setEhStatus(h.status);
                    setEhDate(h.hearing_on);
                    setEhOutcome(h.outcome_note ?? "");
                    setEhErr(null);
                  }}
                />
              ) : null}
            </SurfaceCard>
          ))
        )}
      </View>

      {/* Deadlines */}
      <View style={{ gap: 8 }}>
        <SectionRule
          title="Legal deadlines"
          count={deadlineWs?.deadlines.length ?? 0}
          icon="alarm-outline"
          action={
            canWrite && isActive && deadlineWs && deadlineWs.rules.length > 0 ? (
              <ActionChip
                testID="ip-deadline-propose-btn"
                label="Propose"
                icon="add-outline"
                variant="secondary"
                onPress={() => {
                  setPTitle("");
                  setPErr(null);
                  setProposeOpen(true);
                }}
              />
            ) : undefined
          }
        />
        {deadlineWs && deadlineWs.deadlines.length > 0 ? (
          deadlineWs.deadlines.map((dl) => (
            <SurfaceCard key={dl.id} testID={`ip-deadline-card-${dl.id}`}>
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
                  {dl.title}
                </Text>
                <StatusMarker status={dl.state} />
              </View>
              <Text style={styles.mono}>
                {[
                  dl.result_on ? `Due ${formatShortDate(dl.result_on)}` : "Date pending",
                  dl.rule_citation || null,
                  dl.is_critical ? "Critical" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {dl.explanation ? <Text style={styles.muted}>{dl.explanation}</Text> : null}
              {canWrite && isActive ? (
                <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                  {dl.state === "candidate" || dl.state === "provisional" ? (
                    <ActionChip
                      testID={`ip-deadline-confirm-${dl.id}`}
                      label="Confirm"
                      icon="checkmark-outline"
                      variant="primary"
                      onPress={() => {
                        setConfirmTarget(dl);
                        setConfirmErr(null);
                      }}
                    />
                  ) : null}
                  {dl.state === "confirmed" || dl.state === "overdue" ? (
                    <ActionChip
                      testID={`ip-deadline-complete-${dl.id}`}
                      label="Complete"
                      icon="checkmark-done-outline"
                      variant="secondary"
                      onPress={() => {
                        setCompleteTarget(dl);
                        setCompEvidence("");
                        setCompAttestation("");
                        setCompErr(null);
                      }}
                    />
                  ) : null}
                </View>
              ) : null}
            </SurfaceCard>
          ))
        ) : (
          <Text style={styles.muted}>No legal deadlines recorded on this docket.</Text>
        )}
      </View>

      {/* Inline Renewal & Application Date Editor + Verified Renewal Terms */}
      {showRenewals && docket ? (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Portfolio dates & renewals"
            count={renewalTerms.length}
            icon="time-outline"
          />
          {canWrite && isActive ? (
            <SurfaceCard testID="ip-portfolio-dates-card">
              <Text style={styles.fieldLabel}>Source application & renewal dates</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <FocusedInput
                  testID="ip-dates-application"
                  label="Application date"
                  value={dateApp}
                  onChangeText={setDateApp}
                  placeholder="YYYY-MM-DD"
                />
                <FocusedInput
                  testID="ip-dates-renewal"
                  label="Renewal due date"
                  value={dateRen}
                  onChangeText={setDateRen}
                  placeholder="YYYY-MM-DD"
                />
              </View>
              <FocusedInput
                testID="ip-dates-reason"
                label="Correction reason (min 5 chars) *"
                value={dateReason}
                onChangeText={setDateReason}
                placeholder="e.g. Verified from IP India registration certificate"
              />
              {dateErr ? <InlineBanner tone="danger" message={dateErr} /> : null}
              <ActionChip
                testID="ip-dates-save"
                label={busy ? "Saving..." : "Save portfolio dates"}
                icon="checkmark-outline"
                variant="primary"
                disabled={busy || dateReason.trim().length < 5}
                onPress={async () => {
                  setBusy(true);
                  setDateErr(null);
                  try {
                    await repo.updateIpPortfolioDates(docketId, {
                      expected_current_version: docket.current_version,
                      reason: dateReason.trim(),
                      application_date: dateApp.trim() || null,
                      renewal_due_date: dateRen.trim() || null,
                    });
                    setDateReason("");
                    toast.show("Portfolio dates updated.", "success");
                    onDocketChanged?.();
                  } catch (e) {
                    setDateErr(mutationFailureMessage(e, "Could not update dates."));
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </SurfaceCard>
          ) : null}

          {renewalTerms.map((term) => (
            <SurfaceCard key={term.id} testID={`ip-renewal-term-${term.id}`}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Text
                  style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}
                >
                  Renewal term #{term.term_sequence}
                </Text>
                <StatusMarker status={term.state} />
              </View>
              <Text style={styles.muted}>
                {term.instructions.length} recorded client instruction
                {term.instructions.length === 1 ? "" : "s"}
              </Text>
              {canWrite && isActive ? (
                <ActionChip
                  testID={`ip-renewal-instruct-${term.id}`}
                  label="Record client instruction"
                  icon="mail-outline"
                  variant="secondary"
                  onPress={() => {
                    setInstrTerm(term);
                    setInstrDecision("renew");
                    setInstrAuthority("");
                    setInstrChannel("email");
                    setInstrEvidence("");
                    setInstrErr(null);
                  }}
                />
              ) : null}
            </SurfaceCard>
          ))}
        </View>
      ) : null}

      {/* Schedule Hearing Modal */}
      <SheetModal
        testID="ip-hearing-create-modal"
        visible={addHearingOpen}
        title="Schedule IP hearing"
        closeDisabled={busy}
        onClose={() => setAddHearingOpen(false)}
      >
        <FocusedInput
          testID="ip-hearing-date"
          label="Hearing date (YYYY-MM-DD) *"
          value={hDate}
          onChangeText={setHDate}
          placeholder="YYYY-MM-DD"
        />
        <FilterChipRow<"exact" | "session" | "time_not_published">
          value={hTimeStatus}
          onChange={setHTimeStatus}
          options={[
            { value: "time_not_published", label: "Time TBA" },
            { value: "session", label: "Session" },
            { value: "exact", label: "Exact time" },
          ]}
        />
        {hTimeStatus === "exact" ? (
          <FocusedInput
            label="Hearing time (HH:MM:SS) *"
            value={hTime}
            onChangeText={setHTime}
            placeholder="10:30:00"
          />
        ) : hTimeStatus === "session" ? (
          <FocusedInput
            label="Session label *"
            value={hSession}
            onChangeText={setHSession}
            placeholder="Morning session"
          />
        ) : null}
        <FocusedInput
          testID="ip-hearing-forum"
          label="Forum / Registry *"
          value={hForum}
          onChangeText={setHForum}
          placeholder="e.g. Trade Marks Registry, Mumbai"
        />
        <FocusedInput
          testID="ip-hearing-purpose"
          label="Purpose *"
          value={hPurpose}
          onChangeText={setHPurpose}
          placeholder="e.g. Show cause hearing"
        />
        <FilterChipRow<"physical" | "virtual" | "hybrid" | "unknown">
          value={hMode}
          onChange={setHMode}
          options={[
            { value: "virtual", label: "Virtual" },
            { value: "physical", label: "Physical" },
            { value: "hybrid", label: "Hybrid" },
            { value: "unknown", label: "Unknown" },
          ]}
        />
        {hMode === "virtual" || hMode === "hybrid" ? (
          <FocusedInput
            label="Meeting link (optional)"
            value={hMeetingUrl}
            onChangeText={setHMeetingUrl}
            placeholder="https://..."
          />
        ) : null}
        {hErr ? <InlineBanner tone="danger" message={hErr} /> : null}
        <ActionChip
          testID="ip-hearing-submit"
          label={busy ? "Scheduling..." : "Schedule hearing"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            setHErr(null);
            try {
              const responsibleId = users[0]?.membership_id ?? null;
              await repo.createIpHearing({
                docket_id: docketId,
                hearing_on: hDate,
                time_status: hTimeStatus,
                hearing_time: hTimeStatus === "exact" ? hTime : null,
                session_label: hTimeStatus === "session" ? hSession : null,
                forum_name: hForum,
                purpose: hPurpose,
                hearing_mode: hMode,
                meeting_url: hMeetingUrl.trim() || null,
                responsible_membership_id: responsibleId,
              });
              toast.show("IP hearing scheduled.", "success");
              setAddHearingOpen(false);
              await load();
            } catch (e) {
              setHErr(mutationFailureMessage(e, "Could not schedule hearing."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Edit Hearing Modal */}
      <SheetModal
        testID="ip-hearing-edit-modal"
        visible={Boolean(editHearing)}
        title="Update hearing"
        closeDisabled={busy}
        onClose={() => setEditHearing(null)}
      >
        {editHearing ? (
          <>
            <FilterChipRow<IpSharedHearing["status"]>
              value={ehStatus}
              onChange={setEhStatus}
              options={[
                { value: "scheduled", label: "Scheduled" },
                { value: "completed", label: "Completed" },
                { value: "adjourned", label: "Adjourned" },
                { value: "cancelled", label: "Cancelled" },
              ]}
            />
            <FocusedInput
              testID="ip-hearing-edit-date"
              label="Hearing date (YYYY-MM-DD)"
              value={ehDate}
              onChangeText={setEhDate}
            />
            <FocusedInput
              testID="ip-hearing-edit-outcome"
              label="Outcome / notes"
              value={ehOutcome}
              onChangeText={setEhOutcome}
              multiline
              numberOfLines={3}
            />
            {ehErr ? <InlineBanner tone="danger" message={ehErr} /> : null}
            <ActionChip
              testID="ip-hearing-edit-submit"
              label={busy ? "Saving..." : "Save hearing"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                setEhErr(null);
                try {
                  await repo.updateIpHearing(editHearing.id, {
                    docket_id: docketId,
                    hearing_on: ehDate.trim() || undefined,
                    status: ehStatus,
                    outcome_note: ehOutcome.trim() || null,
                  });
                  toast.show("Hearing updated.", "success");
                  setEditHearing(null);
                  await load();
                } catch (e) {
                  setEhErr(mutationFailureMessage(e, "Could not update hearing."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>

      {/* Propose Deadline Modal */}
      <SheetModal
        testID="ip-deadline-propose-modal"
        visible={proposeOpen}
        title="Propose legal deadline"
        closeDisabled={busy}
        onClose={() => setProposeOpen(false)}
      >
        <FocusedInput
          testID="ip-deadline-propose-title"
          label="Deadline title *"
          value={pTitle}
          onChangeText={setPTitle}
          placeholder="e.g. Examination Report Reply"
        />
        <FocusedInput
          testID="ip-deadline-propose-base-date"
          label="Base trigger date (YYYY-MM-DD) *"
          value={pBaseDate}
          onChangeText={setPBaseDate}
          placeholder="YYYY-MM-DD"
        />
        {pErr ? <InlineBanner tone="danger" message={pErr} /> : null}
        <ActionChip
          testID="ip-deadline-propose-submit"
          label={busy ? "Proposing..." : "Propose deadline"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !pTitle.trim() || !pRuleId || !pCalId}
          onPress={async () => {
            setBusy(true);
            setPErr(null);
            try {
              await repo.proposeIpDeadline(docketId, {
                title: pTitle.trim(),
                rule_version_id: pRuleId,
                calendar_version_id: pCalId,
                base_date: pBaseDate.trim() || null,
                base_date_certainty: pBaseDate.trim() ? "certain" : "unknown",
                is_critical: true,
              });
              toast.show("Deadline proposed.", "success");
              setProposeOpen(false);
              await load();
            } catch (e) {
              setPErr(mutationFailureMessage(e, "Could not propose deadline."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Confirm Deadline Modal */}
      <SheetModal
        testID="ip-deadline-confirm-modal"
        visible={Boolean(confirmTarget)}
        title="Confirm legal deadline"
        subtitle={confirmTarget?.title}
        closeDisabled={busy}
        onClose={() => setConfirmTarget(null)}
      >
        {confirmTarget ? (
          <>
            <Text style={styles.body}>
              Assign primary counsel responsibility to confirm this deadline into the live docket.
            </Text>
            {users.length > 0 ? (
              <FilterChipRow<string>
                value={confirmMemberId}
                onChange={setConfirmMemberId}
                options={users.slice(0, 12).map((u) => ({
                  value: u.membership_id,
                  label: u.full_name,
                }))}
              />
            ) : (
              <FocusedInput
                label="Responsible membership ID *"
                value={confirmMemberId}
                onChangeText={setConfirmMemberId}
              />
            )}
            {confirmErr ? <InlineBanner tone="danger" message={confirmErr} /> : null}
            <ActionChip
              testID="ip-deadline-confirm-submit"
              label={busy ? "Confirming..." : "Confirm deadline"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy || !confirmMemberId.trim()}
              onPress={async () => {
                setBusy(true);
                setConfirmErr(null);
                try {
                  await repo.confirmIpDeadline(confirmTarget.id, {
                    expected_version: confirmTarget.version,
                    responsibilities: [
                      {
                        membership_id: confirmMemberId.trim(),
                        role: "primary",
                        accepted: true,
                      },
                    ],
                  });
                  toast.show("Deadline confirmed.", "success");
                  setConfirmTarget(null);
                  await load();
                } catch (e) {
                  setConfirmErr(mutationFailureMessage(e, "Could not confirm deadline."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>

      {/* Complete Deadline Modal */}
      <SheetModal
        testID="ip-deadline-complete-modal"
        visible={Boolean(completeTarget)}
        title="Complete legal deadline"
        subtitle={completeTarget?.title}
        closeDisabled={busy}
        onClose={() => setCompleteTarget(null)}
      >
        {completeTarget ? (
          <>
            <FocusedInput
              testID="ip-deadline-complete-evidence"
              label="Filing / compliance evidence reference *"
              value={compEvidence}
              onChangeText={setCompEvidence}
              placeholder="e.g. Receipt #TM-2026-8812"
            />
            <FocusedInput
              testID="ip-deadline-complete-attestation"
              label="Attorney attestation (min 5 chars) *"
              value={compAttestation}
              onChangeText={setCompAttestation}
              placeholder="Confirmed timely filing with IP India portal."
              multiline
              numberOfLines={3}
            />
            {compErr ? <InlineBanner tone="danger" message={compErr} /> : null}
            <ActionChip
              testID="ip-deadline-complete-submit"
              label={busy ? "Completing..." : "Mark deadline completed"}
              icon="checkmark-done-outline"
              variant="primary"
              fullWidth
              disabled={
                busy || !compEvidence.trim() || compAttestation.trim().length < 5
              }
              onPress={async () => {
                setBusy(true);
                setCompErr(null);
                try {
                  await repo.completeIpDeadline(completeTarget.id, {
                    expected_version: completeTarget.version,
                    evidence_reference: compEvidence.trim(),
                    attestation: compAttestation.trim(),
                  });
                  toast.show("Deadline marked completed.", "success");
                  setCompleteTarget(null);
                  await load();
                } catch (e) {
                  setCompErr(mutationFailureMessage(e, "Could not complete deadline."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>

      {/* Record Renewal Instruction Modal */}
      <SheetModal
        testID="ip-renewal-instr-modal"
        visible={Boolean(instrTerm)}
        title="Record client renewal instruction"
        closeDisabled={busy}
        onClose={() => setInstrTerm(null)}
      >
        {instrTerm ? (
          <>
            <FilterChipRow<"renew" | "do_not_renew" | "defer" | "clarification_required">
              value={instrDecision}
              onChange={setInstrDecision}
              options={[
                { value: "renew", label: "Renew" },
                { value: "do_not_renew", label: "Do not renew" },
                { value: "defer", label: "Defer" },
                { value: "clarification_required", label: "Clarification" },
              ]}
            />
            <FocusedInput
              testID="ip-renewal-instr-authority"
              label="Client authority name *"
              value={instrAuthority}
              onChangeText={setInstrAuthority}
              placeholder="e.g. Meera Kapoor (General Counsel)"
            />
            <FocusedInput
              testID="ip-renewal-instr-channel"
              label="Source channel *"
              value={instrChannel}
              onChangeText={setInstrChannel}
              placeholder="email"
            />
            <FocusedInput
              testID="ip-renewal-instr-evidence"
              label="Evidence reference *"
              value={instrEvidence}
              onChangeText={setInstrEvidence}
              placeholder="e.g. Client approval email dated 2026-12-20"
            />
            {instrErr ? <InlineBanner tone="danger" message={instrErr} /> : null}
            <ActionChip
              testID="ip-renewal-instr-submit"
              label={busy ? "Recording..." : "Record instruction"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy || instrAuthority.trim().length < 2 || !instrEvidence.trim()}
              onPress={async () => {
                setBusy(true);
                setInstrErr(null);
                try {
                  const latest = instrTerm.instructions[0] ?? null;
                  await repo.recordIpRenewalInstruction(docketId, instrTerm.id, {
                    decision: instrDecision,
                    source_channel: instrChannel.trim() || "email",
                    authority_name: instrAuthority.trim(),
                    evidence_refs: [instrEvidence.trim()],
                    received_at: new Date().toISOString(),
                    expected_current_instruction_id: latest?.id ?? null,
                    expected_current_row_version: latest?.row_version ?? null,
                  });
                  toast.show("Renewal instruction recorded.", "success");
                  setInstrTerm(null);
                  await load();
                } catch (e) {
                  setInstrErr(mutationFailureMessage(e, "Could not record instruction."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>
    </View>
  );
}

// ============================================================================
// SHARED SECTION 4: ACCESS CONTROLS, MATTER LINKS & EVIDENCE
// ============================================================================
export function IpAccessAndLinksSection({
  repo,
  docketId,
  docketUpdatedAt,
  canWrite,
  isActive,
  showEvidence = false,
  evidenceCandidates = [],
  onDocketChanged,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  docketUpdatedAt: string;
  canWrite: boolean;
  isActive: boolean;
  showEvidence?: boolean;
  evidenceCandidates?: IpEvidenceCandidate[];
  onDocketChanged?: () => void;
}) {
  const toast = useToast();
  const [access, setAccess] = useState<IpAccessPanel | null>(null);
  const [links, setLinks] = useState<IpMatterLinkRecord[]>([]);
  const [users, setUsers] = useState<IpDirectoryUser[]>([]);
  const [candidates, setCandidates] = useState<IpEvidenceCandidate[]>(evidenceCandidates);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Access preview/apply modal
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [accessAction, setAccessAction] = useState<
    "set_restricted" | "grant" | "add_wall"
  >("set_restricted");
  const [accessSubjectId, setAccessSubjectId] = useState("");
  const [accessReason, setAccessReason] = useState("");
  const [accessPreview, setAccessPreview] = useState<IpAccessPreview | null>(null);
  const [accessErr, setAccessErr] = useState<string | null>(null);

  // Matter link modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkMatterId, setLinkMatterId] = useState<string | null>(null);
  const [linkMatterLabel, setLinkMatterLabel] = useState<string | null>(null);
  const [linkRole, setLinkRole] = useState<IpMatterRelationRole>("operational");
  const [linkReason, setLinkReason] = useState("");
  const [linkErr, setLinkErr] = useState<string | null>(null);

  // Retire matter link confirm sheet
  const [retireLink, setRetireLink] = useState<IpMatterLinkRecord | null>(null);
  const [retireLinkErr, setRetireLinkErr] = useState<string | null>(null);

  useEffect(() => {
    setCandidates(evidenceCandidates);
  }, [evidenceCandidates]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const [acc, lnks, usrs] = await Promise.all([
          repo.getIpDocketAccess(docketId, signal).catch(() => null),
          repo.listIpMatterLinks(docketId, signal).catch(() => []),
          repo.listIpWorkspaceUsers(signal).catch(() => []),
        ]);
        if (signal?.aborted) return;
        setAccess(acc);
        setLinks(lnks);
        const activeUsers = usrs.filter((u) => u.membership_active);
        setUsers(activeUsers);
        if (activeUsers[0]) setAccessSubjectId(activeUsers[0].membership_id);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, docketId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const revokeAccessItem = async (kind: "revoke_grant" | "revoke_wall", itemId: string) => {
    if (!access) return;
    setBusy(true);
    try {
      const payload = {
        action: kind,
        expected_access_policy_version: access.access_policy_version,
        reason: "Updated from mobile IP access controls",
        grant_id: kind === "revoke_grant" ? itemId : null,
        wall_id: kind === "revoke_wall" ? itemId : null,
      };
      const preview = await repo.previewIpDocketAccess(docketId, payload);
      const updated = await repo.applyIpDocketAccess(docketId, {
        ...payload,
        preview_token: preview.preview_token,
      });
      setAccess(updated);
      toast.show(
        kind === "revoke_grant" ? "Access grant revoked." : "Ethical wall revoked.",
        "success",
      );
    } catch (e) {
      toast.show(mutationFailureMessage(e, "Could not update access."), "danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="ip-access-links-section" style={{ gap: 14 }}>
      {/* Access Controls */}
      <View style={{ gap: 8 }}>
        <SectionRule
          title="Access controls & ethical walls"
          icon="lock-closed-outline"
          action={
            canWrite && access ? (
              <ActionChip
                testID="ip-access-manage-btn"
                label="Manage"
                icon="settings-outline"
                variant="secondary"
                onPress={() => {
                  setAccessPreview(null);
                  setAccessReason("");
                  setAccessErr(null);
                  setAccessModalOpen(true);
                }}
              />
            ) : undefined
          }
        />
        {loading ? (
          <SkeletonRows count={2} />
        ) : access ? (
          <SurfaceCard testID="ip-access-summary-card">
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <Text style={styles.fieldLabel}>Access mode</Text>
              <StatusMarker
                status={access.restricted ? "warning" : "active"}
                label={access.restricted ? "Restricted" : "Firm default"}
              />
            </View>
            <Fact
              label="Active grants"
              value={String(access.grants.filter((g) => !g.revoked_at).length)}
              mono
            />
            <Fact
              label="Active ethical walls"
              value={String(access.walls.filter((w) => !w.revoked_at).length)}
              mono
            />
            {access.grants
              .filter((g) => !g.revoked_at)
              .map((g) => (
                <View
                  key={g.id}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.body, { flex: 1 }]}>
                    Grant: {g.subject_label} ({formatEnumLabel(g.subject_type)})
                  </Text>
                  {canWrite ? (
                    <ActionChip
                      label="Revoke"
                      variant="danger"
                      disabled={busy}
                      onPress={() => void revokeAccessItem("revoke_grant", g.id)}
                    />
                  ) : null}
                </View>
              ))}
            {access.walls
              .filter((w) => !w.revoked_at)
              .map((w) => (
                <View
                  key={w.id}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.body, { flex: 1 }]}>
                    Wall: {w.subject_label} ({formatEnumLabel(w.subject_type)})
                  </Text>
                  {canWrite ? (
                    <ActionChip
                      label="Revoke"
                      variant="outline"
                      disabled={busy}
                      onPress={() => void revokeAccessItem("revoke_wall", w.id)}
                    />
                  ) : null}
                </View>
              ))}
          </SurfaceCard>
        ) : (
          <Text style={styles.muted}>Access policy is not available for this account.</Text>
        )}
      </View>

      {/* Effective-Dated Matter Links */}
      <View style={{ gap: 8 }}>
        <SectionRule
          title="Linked matters"
          count={links.filter((l) => !l.retired_at).length}
          icon="briefcase-outline"
          action={
            canWrite && isActive ? (
              <ActionChip
                testID="ip-matter-link-add-btn"
                label="Link matter"
                icon="add-outline"
                variant="secondary"
                onPress={() => {
                  setLinkMatterId(null);
                  setLinkMatterLabel(null);
                  setLinkRole("operational");
                  setLinkReason("");
                  setLinkErr(null);
                  setLinkPickerOpen(false);
                  setLinkModalOpen(true);
                }}
              />
            ) : undefined
          }
        />
        {links.length === 0 ? (
          <Text style={styles.muted}>No matters linked to this IP docket.</Text>
        ) : (
          links.map((lnk) => (
            <SurfaceCard key={lnk.id} testID={`ip-matter-link-${lnk.id}`}>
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
                    fontSize: 14.5,
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {lnk.matter_title}
                </Text>
                <StatusMarker status={lnk.retired_at ? "retired" : lnk.relation_role} />
              </View>
              <Text style={styles.mono}>
                {[lnk.matter_code, formatEnumLabel(lnk.relation_role)]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {lnk.access_mismatch_warning ? (
                <InlineBanner
                  tone="warning"
                  message="Matter and IP docket access policies differ."
                />
              ) : null}
              {canWrite && isActive && !lnk.retired_at ? (
                <ActionChip
                  testID={`ip-matter-link-retire-${lnk.id}`}
                  label="Retire link"
                  icon="archive-outline"
                  variant="danger"
                  onPress={() => {
                    setRetireLink(lnk);
                    setRetireLinkErr(null);
                  }}
                />
              ) : null}
            </SurfaceCard>
          ))
        )}
      </View>

      {/* Evidence Discovery & Candidate Review */}
      {showEvidence ? (
        <View style={{ gap: 8 }}>
          <SectionRule
            title="Evidence discovery"
            count={candidates.length}
            icon="scan-outline"
            action={
              canWrite && isActive ? (
                <ActionChip
                  testID="ip-evidence-discover-btn"
                  label={busy ? "Scanning..." : "Discover"}
                  icon="refresh-outline"
                  variant="secondary"
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      const res = await repo.discoverIpEvidence(docketId);
                      setCandidates(res.candidates);
                      toast.show(
                        `Discovered ${res.discovered_count} candidate${res.discovered_count === 1 ? "" : "s"}.`,
                        "success",
                      );
                    } catch (e) {
                      toast.show(
                        mutationFailureMessage(e, "Could not discover evidence."),
                        "danger",
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              ) : undefined
            }
          />
          {candidates.length === 0 ? (
            <Text style={styles.muted}>No pending evidence candidates on this docket.</Text>
          ) : (
            candidates.map((cand) => (
              <SurfaceCard key={cand.id} testID={`ip-evidence-cand-${cand.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansSemiBold,
                      fontSize: 14,
                      flex: 1,
                    }}
                  >
                    {formatEnumLabel(cand.evidence_kind)} · {formatEnumLabel(cand.source_type)}
                  </Text>
                  <StatusMarker status={cand.status} />
                </View>
                {canWrite &&
                isActive &&
                (cand.status === "needs_review" || cand.status === "duplicate") ? (
                  <View style={[styles.row, { gap: 8 }]}>
                    <ActionChip
                      testID={`ip-evidence-accept-${cand.id}`}
                      label="Accept"
                      icon="checkmark-outline"
                      variant="primary"
                      disabled={busy}
                      onPress={async () => {
                        setBusy(true);
                        try {
                          const updated = await repo.reviewIpEvidence(docketId, cand.id, {
                            expected_status: cand.status as "needs_review" | "duplicate",
                            action: "accept",
                            link_kind: cand.suggested_link_kind,
                          });
                          setCandidates(updated.evidence_candidates);
                          toast.show("Evidence candidate accepted.", "success");
                          onDocketChanged?.();
                        } catch (e) {
                          toast.show(
                            mutationFailureMessage(e, "Could not accept evidence."),
                            "danger",
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                    <ActionChip
                      testID={`ip-evidence-reject-${cand.id}`}
                      label="Reject"
                      icon="close-outline"
                      variant="danger"
                      disabled={busy}
                      onPress={async () => {
                        setBusy(true);
                        try {
                          const updated = await repo.reviewIpEvidence(docketId, cand.id, {
                            expected_status: cand.status as "needs_review" | "duplicate",
                            action: "reject",
                          });
                          setCandidates(updated.evidence_candidates);
                          toast.show("Evidence candidate rejected.", "success");
                          onDocketChanged?.();
                        } catch (e) {
                          toast.show(
                            mutationFailureMessage(e, "Could not reject evidence."),
                            "danger",
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}

      {/* Access Preview & Apply Modal */}
      <SheetModal
        testID="ip-access-modal"
        visible={accessModalOpen}
        title="Manage docket access"
        closeDisabled={busy}
        onClose={() => setAccessModalOpen(false)}
      >
        {access ? (
          <>
            <FilterChipRow<"set_restricted" | "grant" | "add_wall">
              value={accessAction}
              onChange={(next) => {
                setAccessAction(next);
                setAccessPreview(null);
              }}
              options={[
                {
                  value: "set_restricted",
                  label: access.restricted ? "Set firm default" : "Set restricted",
                },
                { value: "grant", label: "Grant member" },
                { value: "add_wall", label: "Add wall" },
              ]}
            />
            {accessAction !== "set_restricted" && users.length > 0 ? (
              <FilterChipRow<string>
                value={accessSubjectId}
                onChange={(next) => {
                  setAccessSubjectId(next);
                  setAccessPreview(null);
                }}
                options={users.slice(0, 12).map((u) => ({
                  value: u.membership_id,
                  label: u.full_name,
                }))}
              />
            ) : null}
            <FocusedInput
              testID="ip-access-reason"
              label="Audit reason (min 5 chars) *"
              value={accessReason}
              onChangeText={(v) => {
                setAccessReason(v);
                setAccessPreview(null);
              }}
              placeholder="Explain the access or ethical wall change..."
              multiline
              numberOfLines={2}
            />
            {accessErr ? <InlineBanner tone="danger" message={accessErr} /> : null}
            <ActionChip
              testID="ip-access-preview-btn"
              label={busy ? "Previewing..." : "Preview visibility impact"}
              icon="eye-outline"
              variant="secondary"
              fullWidth
              disabled={busy || accessReason.trim().length < 5}
              onPress={async () => {
                setBusy(true);
                setAccessErr(null);
                try {
                  const preview = await repo.previewIpDocketAccess(docketId, {
                    action: accessAction,
                    expected_access_policy_version: access.access_policy_version,
                    reason: accessReason.trim(),
                    restricted:
                      accessAction === "set_restricted" ? !access.restricted : null,
                    subject_type:
                      accessAction === "set_restricted" ? null : "membership",
                    subject_id:
                      accessAction === "set_restricted" ? null : accessSubjectId,
                  });
                  setAccessPreview(preview);
                } catch (e) {
                  setAccessErr(mutationFailureMessage(e, "Could not preview access."));
                } finally {
                  setBusy(false);
                }
              }}
            />
            {accessPreview ? (
              <SurfaceCard testID="ip-access-preview-card">
                <Fact
                  label="Members gaining access"
                  value={String(accessPreview.visibility_gain_count)}
                  mono
                />
                <Fact
                  label="Members losing access"
                  value={String(accessPreview.visibility_loss_count)}
                  mono
                />
                {accessPreview.warnings.map((w, i) => (
                  <Text key={i} style={styles.muted}>
                    • {w}
                  </Text>
                ))}
                <ActionChip
                  testID="ip-access-apply-btn"
                  label={busy ? "Applying..." : "Apply access change"}
                  icon="checkmark-outline"
                  variant="primary"
                  fullWidth
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    setAccessErr(null);
                    try {
                      const updated = await repo.applyIpDocketAccess(docketId, {
                        action: accessAction,
                        expected_access_policy_version: access.access_policy_version,
                        reason: accessReason.trim(),
                        preview_token: accessPreview.preview_token,
                        restricted:
                          accessAction === "set_restricted" ? !access.restricted : null,
                        subject_type:
                          accessAction === "set_restricted" ? null : "membership",
                        subject_id:
                          accessAction === "set_restricted" ? null : accessSubjectId,
                      });
                      setAccess(updated);
                      toast.show("Docket access updated.", "success");
                      setAccessModalOpen(false);
                      onDocketChanged?.();
                    } catch (e) {
                      setAccessErr(mutationFailureMessage(e, "Could not apply access."));
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </SurfaceCard>
            ) : null}
          </>
        ) : null}
      </SheetModal>

      {/* Link Matter Modal */}
      <SheetModal
        testID="ip-matter-link-modal"
        visible={linkModalOpen}
        title="Link Matter to IP docket"
        closeDisabled={busy}
        onClose={() => setLinkModalOpen(false)}
      >
        {linkPickerOpen ? (
          <InlineRecordPicker
            testID="ip-link-matter-picker"
            title="Select Matter"
            searchPlaceholder="Search matter title or code..."
            selectedId={linkMatterId}
            selectedLabel={linkMatterLabel}
            loadPage={async (query, cursor, signal) => {
              const page = await repo.listIpMatters(
                query || undefined,
                cursor ?? null,
                signal,
              );
              return {
                items: page.matters.map((m) => ({
                  id: m.id,
                  title: m.title,
                  subtitle: [m.matter_code, m.client_name].filter(Boolean).join(" · ") || null,
                  badgeStatus: m.status,
                })),
                nextCursor: page.next_cursor,
              };
            }}
            onSelect={(opt) => {
              setLinkMatterId(opt.id);
              setLinkMatterLabel(opt.title);
            }}
            onClose={() => setLinkPickerOpen(false)}
          />
        ) : (
          <>
            <RecordPickerField
              testID="ip-link-matter-field"
              label="Matter *"
              valueLabel={linkMatterLabel}
              placeholder="Choose matter..."
              onPress={() => setLinkPickerOpen(true)}
              disabled={busy}
            />
            <FilterChipRow<IpMatterRelationRole>
              value={linkRole}
              onChange={setLinkRole}
              options={IP_MATTER_RELATION_ROLES.map((r) => ({
                value: r,
                label: formatEnumLabel(r),
              }))}
            />
            <FocusedInput
              testID="ip-link-matter-reason"
              label="Link reason (min 8 chars) *"
              value={linkReason}
              onChangeText={setLinkReason}
              placeholder="Explain the operational or litigation link..."
              multiline
              numberOfLines={2}
            />
            {linkErr ? <InlineBanner tone="danger" message={linkErr} /> : null}
            <ActionChip
              testID="ip-link-matter-submit"
              label={busy ? "Linking..." : "Save matter link"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy || !linkMatterId || linkReason.trim().length < 8}
              onPress={async () => {
                if (!linkMatterId) return;
                setBusy(true);
                setLinkErr(null);
                try {
                  await repo.createIpMatterLink(docketId, {
                    matter_id: linkMatterId,
                    relation_role: linkRole,
                    reason: linkReason.trim(),
                    expected_docket_updated_at:
                      docketUpdatedAt || new Date().toISOString(),
                  });
                  toast.show("Matter linked.", "success");
                  setLinkModalOpen(false);
                  await load();
                  onDocketChanged?.();
                } catch (e) {
                  setLinkErr(mutationFailureMessage(e, "Could not link matter."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        )}
      </SheetModal>

      <ConfirmSheet
        testID="ip-retire-matter-link-confirm"
        visible={Boolean(retireLink)}
        title="Retire matter link"
        message={`Retire the link to ${retireLink?.matter_title ?? "this matter"}? Historical link records are preserved for audit.`}
        confirmLabel="Retire link"
        destructive
        busy={busy}
        error={retireLinkErr}
        noteLabel="Retirement reason (min 8 chars) *"
        notePlaceholder="Explain why this link is retired..."
        noteRequired
        onCancel={() => setRetireLink(null)}
        onConfirm={async (note) => {
          if (!retireLink) return;
          if (note.trim().length < 8) {
            setRetireLinkErr("Enter a retirement reason of at least 8 characters.");
            return;
          }
          setBusy(true);
          setRetireLinkErr(null);
          try {
            await repo.retireIpMatterLink(docketId, retireLink.id, {
              reason: note.trim(),
              expected_link_updated_at:
                retireLink.updated_at || new Date().toISOString(),
              expected_docket_updated_at:
                docketUpdatedAt || new Date().toISOString(),
            });
            toast.show("Matter link retired.", "success");
            setRetireLink(null);
            await load();
            onDocketChanged?.();
          } catch (e) {
            setRetireLinkErr(mutationFailureMessage(e, "Could not retire matter link."));
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}

// ============================================================================
// SHARED SECTION 5: LIFECYCLE PREVIEW & APPLY (Close / Abandon / Retire / Reopen)
// ============================================================================
export function IpLifecycleSection({
  repo,
  docketId,
  currentStatus,
  lifecycleVersion,
  isActive,
  canWrite,
  onTransitioned,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  currentStatus: string;
  lifecycleVersion: number;
  isActive: boolean;
  canWrite: boolean;
  onTransitioned: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [toStatus, setToStatus] = useState<IpLifecycleTargetStatus>(
    isActive ? "closed" : "ready",
  );
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [preview, setPreview] = useState<IpLifecyclePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!canWrite) return null;

  return (
    <View style={{ gap: 8 }}>
      <ActionChip
        testID="ip-lifecycle-open-btn"
        label={isActive ? "Close / Abandon / Retire docket" : "Reopen docket"}
        icon="git-branch-outline"
        variant={isActive ? "outline" : "primary"}
        onPress={() => {
          setToStatus(isActive ? "closed" : "ready");
          setReason("");
          setOutcome(isActive ? "Completed" : "Reopened for prosecution");
          setEvidenceRef("");
          setPreview(null);
          setErr(null);
          setOpen(true);
        }}
      />
      <SheetModal
        testID="ip-lifecycle-modal"
        visible={open}
        title="Docket lifecycle transition"
        subtitle={`Current status: ${formatEnumLabel(currentStatus)}`}
        closeDisabled={busy}
        onClose={() => setOpen(false)}
      >
        <FilterChipRow<IpLifecycleTargetStatus>
          value={toStatus}
          onChange={(next) => {
            setToStatus(next);
            setPreview(null);
          }}
          options={IP_LIFECYCLE_TARGETS.filter((t) =>
            isActive ? t !== "ready" && t !== "transferred" : t === "ready",
          ).map((t) => ({
            value: t,
            label: t === "ready" ? "Reopen (Ready)" : formatEnumLabel(t),
          }))}
        />
        <FocusedInput
          testID="ip-lifecycle-reason"
          label="Reason (min 5 chars) *"
          value={reason}
          onChangeText={(v) => {
            setReason(v);
            setPreview(null);
          }}
          placeholder="Explain the lifecycle transition..."
          multiline
          numberOfLines={2}
        />
        <FocusedInput
          testID="ip-lifecycle-outcome"
          label="Outcome *"
          value={outcome}
          onChangeText={(v) => {
            setOutcome(v);
            setPreview(null);
          }}
          placeholder="e.g. Client instructed closure"
        />
        <FocusedInput
          testID="ip-lifecycle-evidence"
          label="Evidence reference *"
          value={evidenceRef}
          onChangeText={(v) => {
            setEvidenceRef(v);
            setPreview(null);
          }}
          placeholder="e.g. Client email / Registry order ref"
        />
        {err ? <InlineBanner tone="danger" message={err} /> : null}
        <ActionChip
          testID="ip-lifecycle-preview-btn"
          label={busy ? "Checking..." : "Preview lifecycle impact"}
          icon="eye-outline"
          variant="secondary"
          fullWidth
          disabled={
            busy ||
            reason.trim().length < 5 ||
            outcome.trim().length < 2 ||
            evidenceRef.trim().length < 2
          }
          onPress={async () => {
            setBusy(true);
            setErr(null);
            try {
              const res = await repo.previewIpDocketLifecycle(docketId, {
                expected_lifecycle_version: lifecycleVersion,
                to_status: toStatus,
                effective_at: new Date().toISOString(),
                reason: reason.trim(),
                outcome: outcome.trim(),
                evidence_ref: evidenceRef.trim(),
              });
              setPreview(res);
            } catch (e) {
              setErr(mutationFailureMessage(e, "Could not preview lifecycle transition."));
            } finally {
              setBusy(false);
            }
          }}
        />
        {preview ? (
          <SurfaceCard testID="ip-lifecycle-preview-card">
            <Fact
              label="Transition"
              value={`${formatEnumLabel(preview.from_status)} → ${formatEnumLabel(preview.to_status)}`}
            />
            <Fact label="Impacted records" value={String(preview.impacts.length)} mono />
            {preview.blocker_codes.length > 0 ? (
              <InlineBanner
                tone="warning"
                message={`Exceptions to acknowledge: ${preview.blocker_codes.map(formatEnumLabel).join(", ")}`}
              />
            ) : null}
            <ActionChip
              testID="ip-lifecycle-apply-btn"
              label={busy ? "Applying..." : "Confirm lifecycle transition"}
              icon="checkmark-outline"
              variant="dangerSolid"
              fullWidth
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                setErr(null);
                try {
                  await repo.applyIpDocketLifecycle(docketId, {
                    expected_lifecycle_version: lifecycleVersion,
                    to_status: toStatus,
                    effective_at: new Date().toISOString(),
                    reason: reason.trim(),
                    outcome: outcome.trim(),
                    evidence_ref: evidenceRef.trim(),
                    acknowledged_exception_codes: preview.blocker_codes,
                  });
                  toast.show(
                    `Docket moved to ${formatEnumLabel(toStatus)}.`,
                    "success",
                  );
                  setOpen(false);
                  onTransitioned();
                } catch (e) {
                  setErr(
                    mutationFailureMessage(e, "Could not apply lifecycle transition."),
                  );
                } finally {
                  setBusy(false);
                }
              }}
            />
          </SurfaceCard>
        ) : null}
      </SheetModal>
    </View>
  );
}

// ============================================================================
// MAIN TRADEMARK DOCKET DETAIL VIEW (MOB-011)
// ============================================================================
export function IpDocketDetailView({
  repo,
  docketId,
  snapshot,
  renewals = [],
  escalations = [],
  capabilities,
  requestBytes,
  onBack,
  onOpenIpDocket,
  onPortfolioChanged,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  snapshot?: IpPortfolioItem | null;
  renewals?: IpRenewalItem[];
  escalations?: IpDailyEscalation[];
  capabilities?: string[];
  requestBytes?: RequestBytes;
  onBack: () => void;
  onOpenIpDocket?: (docketId: string) => void;
  onPortfolioChanged?: () => void;
}) {
  const toast = useToast();
  const canWrite = hasAnyCap(capabilities, ["ip:write", "matters:write"]);

  const [tab, setTab] = useState<
    "overview" | "documents" | "proceedings" | "schedule" | "access"
  >("overview");
  const [docket, setDocket] = useState<IpDocketDetail | null>(null);
  const [core, setCore] = useState<IpCoreRecords | null>(null);
  const [prosecution, setProsecution] = useState<IpProsecutionWorkspace | null>(null);
  const [users, setUsers] = useState<IpDirectoryUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Edit filing phase modal
  const [phaseOpen, setPhaseOpen] = useState(false);
  const [phaseVal, setPhaseVal] = useState<TrademarkFilingPhase>("draft");
  const [phasePending, setPhasePending] = useState(false);
  const [phaseErr, setPhaseErr] = useState<string | null>(null);

  // Edit particulars (new version) modal
  const [partOpen, setPartOpen] = useState(false);
  const [partMark, setPartMark] = useState("");
  const [partKind, setPartKind] = useState<TrademarkMarkKind>("word");
  const [partApplicant, setPartApplicant] = useState("");
  const [partClassNum, setPartClassNum] = useState("9");
  const [partSpec, setPartSpec] = useState("");
  const [partErr, setPartErr] = useState<string | null>(null);

  // Add identifier modal
  const [idOpen, setIdOpen] = useState(false);
  const [idKind, setIdKind] = useState<IpIdentifierKind>("application");
  const [idValue, setIdValue] = useState("");
  const [idSource, setIdSource] = useState("IP India registry");
  const [idEffective, setIdEffective] = useState(localDay());
  const [idErr, setIdErr] = useState<string | null>(null);

  // Prosecution event modal
  const [evOpen, setEvOpen] = useState(false);
  const [evKind, setEvKind] = useState<IpProsecutionEventKind>("examination_report");
  const [evReason, setEvReason] = useState("");
  const [evSourceRef, setEvSourceRef] = useState("");
  const [evMemberId, setEvMemberId] = useState("");
  const [evPreview, setEvPreview] = useState<IpProsecutionEventPreview | null>(null);
  const [evErr, setEvErr] = useState<string | null>(null);

  // Create proceeding / opposition modal
  const [procOpen, setProcOpen] = useState(false);
  const [procSide, setProcSide] = useState<"applicant" | "opponent">("applicant");
  const [procNum, setProcNum] = useState("");
  const [procErr, setProcErr] = useState<string | null>(null);

  // Transition proceeding stage modal
  const [stageProc, setStageProc] = useState<IpProceedingRecord | null>(null);
  const [stageTo, setStageTo] = useState("notice_filed");
  const [stageReason, setStageReason] = useState("");
  const [stageErr, setStageErr] = useState<string | null>(null);

  const loadCore = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErr(null);
      try {
        const [dk, cr, usrs] = await Promise.all([
          repo.getIpDocket(docketId, true, signal),
          repo.getIpDocketCoreRecords(docketId, signal).catch(() => null),
          repo.listIpWorkspaceUsers(signal).catch(() => []),
        ]);
        if (signal?.aborted) return;
        setDocket(dk);
        setCore(cr);
        const activeUsers = usrs.filter((u) => u.membership_active);
        setUsers(activeUsers);
        if (activeUsers[0]) setEvMemberId(activeUsers[0].membership_id);
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load IP docket."));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, docketId],
  );

  const loadProsecution = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const pr = await repo.getIpProsecution(docketId, signal);
        if (!signal?.aborted) setProsecution(pr);
      } catch {
        // Handled cleanly in proceedings tab
      }
    },
    [repo, docketId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadCore(ctrl.signal);
    return () => ctrl.abort();
  }, [loadCore]);

  useEffect(() => {
    if (tab !== "proceedings") return undefined;
    const ctrl = new AbortController();
    void loadProsecution(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, loadProsecution]);

  const primaryApp = core?.applications[0] ?? null;
  const particulars = docket?.current_particulars ?? null;
  const repText =
    typeof particulars?.representation_json?.text === "string"
      ? particulars.representation_json.text
      : null;

  // Prefer multi-application snapshot identity when user selected a specific application row,
  // while falling back to live GET /api/ip/dockets/{id} so deep links beyond page 1 ALWAYS work!
  const displayMarkName =
    snapshot?.mark_name ?? repText ?? docket?.title ?? renewals[0]?.title ?? "Trademark docket";
  const displayAppNumbers = snapshot
    ? snapshot.application_numbers.length > 0
      ? snapshot.application_numbers.join(", ")
      : snapshot.application_number
    : core?.identifiers.length
      ? core.identifiers.map((i) => i.raw_value).join(", ")
      : docket?.primary_identifier ?? renewals[0]?.primary_identifier ?? null;
  const displayNiceClasses = snapshot?.nice_classes.length
    ? snapshot.nice_classes.map((c) => `Class ${c}`).join(", ")
    : particulars?.classes_json.length
      ? particulars.classes_json.map((c) => `Class ${c.class_number}`).join(", ")
      : null;
  const displayJurisdictionOffice = snapshot
    ? [snapshot.jurisdiction, snapshot.office].filter(Boolean).join(" · ") || null
    : primaryApp
      ? [primaryApp.jurisdiction, primaryApp.office].filter(Boolean).join(" · ")
      : null;
  const displayProprietor = snapshot
    ? snapshot.proprietors.length > 0
      ? snapshot.proprietors.join(", ")
      : snapshot.proprietor_name
    : particulars?.parties_json.length
      ? particulars.parties_json.map((p) => p.name).join(", ")
      : null;
  const effectiveStatus = docket?.status ?? snapshot?.docket_status ?? "active";
  const effectivePhase =
    primaryApp?.filing_phase ?? snapshot?.filing_phase ?? null;
  const isActive = docket ? docket.is_active : true;

  const refreshAll = () => {
    void loadCore();
    if (tab === "proceedings") void loadProsecution();
    onPortfolioChanged?.();
  };

  return (
    <ScrollView
      testID="ip-docket-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={loading && !docket && !snapshot}
          onRefresh={refreshAll}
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
        onPress={onBack}
      />

      {loading && !docket && !snapshot ? (
        <SkeletonRows count={4} />
      ) : err && !docket && !snapshot ? (
        <InlineBanner
          tone="danger"
          message={err}
          actionLabel="Retry"
          onAction={() => void loadCore()}
        />
      ) : (
        <>
          <RegisterHeader
            eyebrow="IP Docket"
            title={displayMarkName}
            editorial
            subtitle={
              [
                displayAppNumbers ? `App #${displayAppNumbers}` : null,
                displayJurisdictionOffice,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
          />

          <View style={styles.row}>
            {effectivePhase ? <StatusMarker status={effectivePhase} /> : null}
            {effectiveStatus && effectiveStatus !== effectivePhase ? (
              <StatusMarker status={effectiveStatus} />
            ) : null}
            {docket?.restricted ? (
              <StatusMarker status="warning" label="Restricted" />
            ) : null}
            {snapshot?.registry_sync_state ? (
              <StatusMarker
                status={snapshot.registry_sync_state}
                label={`Registry: ${formatEnumLabel(snapshot.registry_sync_state)}`}
              />
            ) : null}
          </View>

          {snapshot &&
          !snapshot.record_complete &&
          snapshot.incomplete_reasons.length > 0 ? (
            <InlineBanner
              tone="warning"
              message={`Incomplete docket record: ${snapshot.incomplete_reasons.map(formatEnumLabel).join(", ")}.`}
            />
          ) : null}

          <HorizontalTabStrip
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "overview", label: "Overview", testID: "ip-docket-tab-overview" },
              { value: "documents", label: "Documents", testID: "ip-docket-tab-documents" },
              {
                value: "proceedings",
                label: "Proceedings",
                count: core?.proceedings.length,
                testID: "ip-docket-tab-proceedings",
              },
              {
                value: "schedule",
                label: "Hearings & Deadlines",
                testID: "ip-docket-tab-schedule",
              },
              {
                value: "access",
                label: "Access & Links",
                testID: "ip-docket-tab-access",
              },
            ]}
          />

          {tab === "overview" ? (
            <View style={{ gap: 12 }}>
              {snapshot ? (
                <CounterStrip
                  items={[
                    {
                      key: "open",
                      label: "Open",
                      value: snapshot.open_deadline_count,
                      tone: "info",
                    },
                    {
                      key: "unconfirmed",
                      label: "Unconfirmed",
                      value: snapshot.unconfirmed_deadline_count,
                      tone:
                        snapshot.unconfirmed_deadline_count > 0 ? "warning" : "default",
                    },
                    {
                      key: "overdue",
                      label: "Overdue",
                      value: snapshot.overdue_deadline_count,
                      tone: snapshot.overdue_deadline_count > 0 ? "danger" : "default",
                    },
                  ]}
                />
              ) : null}

              <SurfaceCard>
                <Fact label="Mark name" value={displayMarkName} />
                <Fact label="Application number(s)" value={displayAppNumbers} mono />
                <Fact label="Nice classes" value={displayNiceClasses} mono />
                <Fact
                  label="Filing phase"
                  value={effectivePhase ? formatEnumLabel(effectivePhase) : null}
                />
                <Fact
                  label="Docket status"
                  value={effectiveStatus ? formatEnumLabel(effectiveStatus) : null}
                />
                <Fact label="Jurisdiction / Office" value={displayJurisdictionOffice} />
                <Fact label="Proprietor / Applicant" value={displayProprietor} />
                <Fact label="Client" value={snapshot?.client_name ?? null} />
                <Fact
                  label="Responsible lawyer"
                  value={snapshot?.responsible_lawyer ?? null}
                />
                <Fact
                  label="Application date"
                  value={
                    docket?.source_application_on ?? snapshot?.application_date
                      ? formatShortDate(
                          docket?.source_application_on ?? snapshot?.application_date,
                        )
                      : null
                  }
                  mono
                />
                <Fact
                  label="Renewal due date"
                  value={
                    docket?.source_renewal_due_on ?? snapshot?.renewal_due_date
                      ? formatShortDate(
                          docket?.source_renewal_due_on ?? snapshot?.renewal_due_date,
                        )
                      : null
                  }
                  mono
                />
              </SurfaceCard>

              {canWrite ? (
                <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                  {primaryApp && isActive ? (
                    <ActionChip
                      testID="ip-edit-phase-btn"
                      label="Edit filing phase"
                      icon="create-outline"
                      variant="secondary"
                      onPress={() => {
                        setPhaseVal(
                          (TRADEMARK_FILING_PHASES as readonly string[]).includes(
                            primaryApp.filing_phase,
                          )
                            ? (primaryApp.filing_phase as TrademarkFilingPhase)
                            : "draft",
                        );
                        setPhasePending(primaryApp.source_pending_identifier_allocation);
                        setPhaseErr(null);
                        setPhaseOpen(true);
                      }}
                    />
                  ) : null}
                  {docket && isActive ? (
                    <>
                      <ActionChip
                        testID="ip-edit-particulars-btn"
                        label="Edit particulars"
                        icon="document-text-outline"
                        variant="outline"
                        onPress={() => {
                          setPartMark(repText ?? docket.title);
                          const mk = particulars?.mark_kind;
                          setPartKind(
                            mk && (TRADEMARK_MARK_KINDS as readonly string[]).includes(mk)
                              ? (mk as TrademarkMarkKind)
                              : "word",
                          );
                          setPartApplicant(
                            particulars?.parties_json[0]?.name ?? displayProprietor ?? "",
                          );
                          setPartClassNum(
                            String(particulars?.classes_json[0]?.class_number ?? 9),
                          );
                          setPartSpec(
                            particulars?.classes_json[0]?.specification ?? "",
                          );
                          setPartErr(null);
                          setPartOpen(true);
                        }}
                      />
                      <ActionChip
                        testID="ip-add-identifier-btn"
                        label="Add identifier"
                        icon="add-outline"
                        variant="outline"
                        onPress={() => {
                          setIdKind("application");
                          setIdValue("");
                          setIdSource("IP India registry");
                          setIdEffective(localDay());
                          setIdErr(null);
                          setIdOpen(true);
                        }}
                      />
                    </>
                  ) : null}
                </View>
              ) : null}

              {docket ? (
                <IpLifecycleSection
                  repo={repo}
                  docketId={docketId}
                  currentStatus={docket.status}
                  lifecycleVersion={docket.lifecycle_version}
                  isActive={docket.is_active}
                  canWrite={canWrite}
                  onTransitioned={refreshAll}
                />
              ) : null}

              {/* Title interests / obligations / costs summary */}
              {docket &&
              (docket.title_interests.length > 0 ||
                docket.related_right_obligations.length > 0 ||
                docket.cost_items.length > 0) ? (
                <SurfaceCard testID="ip-commercial-summary">
                  <SectionRule
                    title="Title, obligations & costs"
                    icon="receipt-outline"
                  />
                  {docket.title_interests.map((ti) => (
                    <Fact
                      key={ti.id}
                      label={formatEnumLabel(ti.interest_type)}
                      value={`${ti.party_name} (${formatEnumLabel(ti.recordal_status)})`}
                    />
                  ))}
                  {docket.related_right_obligations.map((ob) => (
                    <Fact
                      key={ob.id}
                      label={ob.title}
                      value={`${formatEnumLabel(ob.status)}${ob.due_on ? ` · ${formatShortDate(ob.due_on)}` : ""}`}
                    />
                  ))}
                  {docket.cost_items.map((ci) => (
                    <Fact
                      key={ci.id}
                      label={ci.description || formatEnumLabel(ci.category)}
                      value={
                        ci.amount_withheld
                          ? "Confidential"
                          : formatMoneyMinor(ci.amount_minor, ci.currency)
                      }
                      mono
                    />
                  ))}
                </SurfaceCard>
              ) : null}

              {/* Upcoming renewals summary */}
              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Upcoming renewals"
                  count={renewals.length}
                  icon="time-outline"
                />
                {renewals.length > 0 ? (
                  renewals.map((item, idx) => (
                    <SurfaceCard key={`${item.id}-${idx}`}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansBold,
                            fontSize: 15,
                            flex: 1,
                          }}
                        >
                          {item.title}
                        </Text>
                        <StatusMarker status={item.state} />
                      </View>
                      <Text style={styles.mono}>
                        {[
                          item.primary_identifier,
                          item.renewal_due_on
                            ? `Renewal ${formatShortDate(item.renewal_due_on)}`
                            : null,
                          item.grace_deadline_on
                            ? `Grace ${formatShortDate(item.grace_deadline_on)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </SurfaceCard>
                  ))
                ) : (
                  <Text style={styles.muted}>
                    No upcoming renewal terms returned for this docket.
                  </Text>
                )}
              </View>

              {/* Upcoming deadlines & escalations summary */}
              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Upcoming deadlines & escalations"
                  count={escalations.length}
                  icon="alarm-outline"
                />
                {escalations.length > 0 ? (
                  escalations.map((esc, idx) => (
                    <SurfaceCard key={`${esc.coverage_id}-${idx}`}>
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
                          {formatEnumLabel(esc.reason)}
                        </Text>
                        <StatusMarker
                          status={esc.critical ? "critical" : "warning"}
                          label={esc.critical ? "Critical" : "Attention"}
                        />
                      </View>
                    </SurfaceCard>
                  ))
                ) : (
                  <Text style={styles.muted}>
                    No active deadline escalations reported for this docket.
                  </Text>
                )}
              </View>

              {onOpenIpDocket ? (
                <ActionChip
                  testID="ip-docket-source-record"
                  label="Open verified source snapshot"
                  icon="open-outline"
                  variant="secondary"
                  fullWidth
                  onPress={() => onOpenIpDocket(docketId)}
                />
              ) : null}
            </View>
          ) : tab === "documents" ? (
            <IpDocumentsSection
              repo={repo}
              docketId={docketId}
              assetType="Trademark"
              markHint={displayMarkName}
              jurisdictionHint={primaryApp?.jurisdiction ?? snapshot?.jurisdiction}
              appNoHint={displayAppNumbers}
              requestBytes={requestBytes}
              canWrite={canWrite}
              isActive={isActive}
              onChanged={refreshAll}
            />
          ) : tab === "proceedings" ? (
            <View testID="ip-proceedings-section" style={{ gap: 14 }}>
              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Prosecution timeline"
                  count={prosecution?.events.length ?? 0}
                  icon="pulse-outline"
                  action={
                    canWrite && isActive ? (
                      <ActionChip
                        testID="ip-prosecution-add-btn"
                        label="Record event"
                        icon="add-outline"
                        variant="secondary"
                        onPress={() => {
                          setEvReason("");
                          setEvSourceRef("");
                          setEvPreview(null);
                          setEvErr(null);
                          setEvOpen(true);
                        }}
                      />
                    ) : undefined
                  }
                />
                {prosecution && prosecution.events.length > 0 ? (
                  prosecution.events.map((ev) => (
                    <SurfaceCard key={ev.id} testID={`ip-prosecution-ev-${ev.id}`}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansBold,
                            fontSize: 14.5,
                            flex: 1,
                          }}
                        >
                          {formatEnumLabel(ev.event_kind)}
                        </Text>
                        <StatusMarker status={ev.after_phase ?? ev.candidate_status} />
                      </View>
                      <Text style={styles.mono}>
                        {formatShortDate(ev.effective_at)} · {formatEnumLabel(ev.source)}
                      </Text>
                      {ev.reason ? <Text style={styles.body}>{ev.reason}</Text> : null}
                    </SurfaceCard>
                  ))
                ) : (
                  <Text style={styles.muted}>No prosecution events recorded yet.</Text>
                )}
              </View>

              <View style={{ gap: 8 }}>
                <SectionRule
                  title="Oppositions & proceedings"
                  count={core?.proceedings.length ?? 0}
                  icon="scale-outline"
                  action={
                    canWrite && isActive ? (
                      <ActionChip
                        testID="ip-proceeding-add-btn"
                        label="New opposition"
                        icon="add-outline"
                        variant="secondary"
                        onPress={() => {
                          setProcSide("applicant");
                          setProcNum("");
                          setProcErr(null);
                          setProcOpen(true);
                        }}
                      />
                    ) : undefined
                  }
                />
                {core && core.proceedings.length > 0 ? (
                  core.proceedings.map((proc) => (
                    <SurfaceCard key={proc.id} testID={`ip-proceeding-${proc.id}`}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansBold,
                            fontSize: 14.5,
                            flex: 1,
                          }}
                        >
                          {formatEnumLabel(proc.proceeding_kind)} ({formatEnumLabel(proc.side)})
                        </Text>
                        <StatusMarker status={proc.stage} />
                      </View>
                      <Text style={styles.muted}>
                        {[proc.jurisdiction, proc.office].filter(Boolean).join(" · ")}
                      </Text>
                      {canWrite && isActive ? (
                        <ActionChip
                          testID={`ip-proceeding-stage-${proc.id}`}
                          label="Advance stage"
                          icon="git-commit-outline"
                          variant="outline"
                          onPress={() => {
                            setStageProc(proc);
                            setStageTo("counterstatement_filed");
                            setStageReason("");
                            setStageErr(null);
                          }}
                        />
                      ) : null}
                    </SurfaceCard>
                  ))
                ) : (
                  <Text style={styles.muted}>No active oppositions or proceedings.</Text>
                )}
              </View>
            </View>
          ) : tab === "schedule" ? (
            <IpHearingsAndDeadlinesSection
              repo={repo}
              docketId={docketId}
              docket={docket}
              canWrite={canWrite}
              isActive={isActive}
              showRenewals
              onDocketChanged={refreshAll}
            />
          ) : (
            <IpAccessAndLinksSection
              repo={repo}
              docketId={docketId}
              docketUpdatedAt={docket?.updated_at ?? new Date().toISOString()}
              canWrite={canWrite}
              isActive={isActive}
              showEvidence
              evidenceCandidates={docket?.evidence_candidates ?? []}
              onDocketChanged={refreshAll}
            />
          )}
        </>
      )}

      {/* Edit Filing Phase Modal */}
      <SheetModal
        testID="ip-edit-phase-modal"
        visible={phaseOpen}
        title="Edit filing phase"
        closeDisabled={busy}
        onClose={() => setPhaseOpen(false)}
      >
        <FilterChipRow<TrademarkFilingPhase>
          value={phaseVal}
          onChange={setPhaseVal}
          options={TRADEMARK_FILING_PHASES.map((p) => ({
            value: p,
            label: formatEnumLabel(p),
          }))}
        />
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            minHeight: target,
          }}
        >
          <Text style={styles.fieldLabel}>Pending identifier allocation</Text>
          <Switch
            accessibilityLabel="Pending identifier allocation"
            accessibilityState={{ checked: phasePending }}
            value={phasePending}
            onValueChange={setPhasePending}
          />
        </View>
        {phaseErr ? <InlineBanner tone="danger" message={phaseErr} /> : null}
        <ActionChip
          testID="ip-edit-phase-submit"
          label={busy ? "Saving..." : "Save filing phase"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !primaryApp}
          onPress={async () => {
            if (!primaryApp) return;
            setBusy(true);
            setPhaseErr(null);
            try {
              await repo.updateIpFilingPhase(primaryApp.id, {
                expected_version: primaryApp.version,
                filing_phase: phaseVal,
                source_pending_identifier_allocation: phasePending,
              });
              toast.show("Filing phase updated.", "success");
              setPhaseOpen(false);
              refreshAll();
            } catch (e) {
              setPhaseErr(mutationFailureMessage(e, "Could not update filing phase."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Edit Particulars Version Modal */}
      <SheetModal
        testID="ip-edit-particulars-modal"
        visible={partOpen}
        title="Save new particulars version"
        closeDisabled={busy}
        onClose={() => setPartOpen(false)}
      >
        <FocusedInput
          testID="ip-part-mark"
          label="Mark text *"
          value={partMark}
          onChangeText={setPartMark}
        />
        <FilterChipRow<TrademarkMarkKind>
          value={partKind}
          onChange={setPartKind}
          options={TRADEMARK_MARK_KINDS.map((k) => ({
            value: k,
            label: formatEnumLabel(k),
          }))}
        />
        <FocusedInput
          testID="ip-part-applicant"
          label="Applicant / Proprietor *"
          value={partApplicant}
          onChangeText={setPartApplicant}
        />
        <FocusedInput
          testID="ip-part-class"
          label="Nice class (1–45) *"
          value={partClassNum}
          onChangeText={(v) => setPartClassNum(v.replace(/[^0-9]/g, ""))}
          keyboardType="number-pad"
        />
        <FocusedInput
          testID="ip-part-spec"
          label="Goods & services specification *"
          value={partSpec}
          onChangeText={setPartSpec}
          multiline
          numberOfLines={3}
        />
        {partErr ? <InlineBanner tone="danger" message={partErr} /> : null}
        <ActionChip
          testID="ip-part-submit"
          label={busy ? "Saving..." : "Save new version"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !docket}
          onPress={async () => {
            if (!docket) return;
            const clsNum = Number.parseInt(partClassNum, 10);
            if (!Number.isInteger(clsNum) || clsNum < 1 || clsNum > 45) {
              setPartErr("Enter a valid Nice class between 1 and 45.");
              return;
            }
            setBusy(true);
            setPartErr(null);
            try {
              await repo.createIpDocketVersion(docketId, {
                expected_current_version: docket.current_version,
                mark_kind: partKind,
                representation: {
                  ...(particulars?.representation_json ?? {}),
                  text: partMark.trim(),
                },
                classes: [
                  {
                    class_number: clsNum,
                    specification: partSpec.trim(),
                  },
                ],
                parties: [{ role: "applicant", name: partApplicant.trim() }],
              });
              toast.show("Saved new particulars version.", "success");
              setPartOpen(false);
              refreshAll();
            } catch (e) {
              setPartErr(mutationFailureMessage(e, "Could not save particulars."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Add Identifier Modal */}
      <SheetModal
        testID="ip-add-identifier-modal"
        visible={idOpen}
        title="Add IP identifier"
        closeDisabled={busy}
        onClose={() => setIdOpen(false)}
      >
        <FilterChipRow<IpIdentifierKind>
          value={idKind}
          onChange={setIdKind}
          options={IP_IDENTIFIER_KINDS.map((k) => ({
            value: k,
            label: formatEnumLabel(k),
          }))}
        />
        <FocusedInput
          testID="ip-id-raw-value"
          label="Identifier number *"
          value={idValue}
          onChangeText={setIdValue}
          placeholder="e.g. 6123456"
        />
        <FocusedInput
          testID="ip-id-source"
          label="Source *"
          value={idSource}
          onChangeText={setIdSource}
        />
        <FocusedInput
          testID="ip-id-effective"
          label="Effective date (YYYY-MM-DD) *"
          value={idEffective}
          onChangeText={setIdEffective}
        />
        {idErr ? <InlineBanner tone="danger" message={idErr} /> : null}
        <ActionChip
          testID="ip-id-submit"
          label={busy ? "Adding..." : "Add identifier"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !idValue.trim()}
          onPress={async () => {
            setBusy(true);
            setIdErr(null);
            try {
              await repo.addIpIdentifier(docketId, {
                identifier_kind: idKind,
                raw_value: idValue.trim(),
                office: primaryApp?.office ?? snapshot?.office ?? "IP India",
                jurisdiction: primaryApp?.jurisdiction ?? snapshot?.jurisdiction ?? "IN",
                source: idSource.trim(),
                effective_from: idEffective.trim(),
                is_primary: true,
                application_id:
                  idKind === "application" || idKind === "registration"
                    ? (primaryApp?.id ?? null)
                    : null,
              });
              toast.show("Identifier added.", "success");
              setIdOpen(false);
              refreshAll();
            } catch (e) {
              setIdErr(mutationFailureMessage(e, "Could not add identifier."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Prosecution Event Modal */}
      <SheetModal
        testID="ip-prosecution-modal"
        visible={evOpen}
        title="Record prosecution event"
        closeDisabled={busy}
        onClose={() => setEvOpen(false)}
      >
        <FilterChipRow<IpProsecutionEventKind>
          value={evKind}
          onChange={(next) => {
            setEvKind(next);
            setEvPreview(null);
          }}
          options={IP_PROSECUTION_EVENT_KINDS.map((k) => ({
            value: k,
            label: formatEnumLabel(k),
          }))}
        />
        <FocusedInput
          testID="ip-prosecution-reason"
          label="Event summary / reason *"
          value={evReason}
          onChangeText={(v) => {
            setEvReason(v);
            setEvPreview(null);
          }}
          multiline
          numberOfLines={2}
        />
        <FocusedInput
          testID="ip-prosecution-source-ref"
          label="Source reference (optional)"
          value={evSourceRef}
          onChangeText={setEvSourceRef}
          placeholder="e.g. Examination Report dated 2026-12-20"
        />
        {evErr ? <InlineBanner tone="danger" message={evErr} /> : null}
        <ActionChip
          testID="ip-prosecution-preview-btn"
          label={busy ? "Checking..." : "Preview event impact"}
          icon="eye-outline"
          variant="secondary"
          fullWidth
          disabled={busy || evReason.trim().length < 2 || !docket}
          onPress={async () => {
            if (!docket) return;
            setBusy(true);
            setEvErr(null);
            try {
              const preview = await repo.previewIpProsecutionEvent(docketId, {
                expected_lifecycle_version: docket.lifecycle_version,
                expected_application_version: primaryApp?.version ?? null,
                application_id: primaryApp?.id ?? null,
                event_kind: evKind,
                source: "manual",
                source_reference: evSourceRef.trim() || null,
                effective_at: new Date().toISOString(),
                responsible_membership_id:
                  evMemberId || users[0]?.membership_id || "self",
                reason: evReason.trim(),
              });
              setEvPreview(preview);
            } catch (e) {
              setEvErr(mutationFailureMessage(e, "Could not preview event."));
            } finally {
              setBusy(false);
            }
          }}
        />
        {evPreview ? (
          <SurfaceCard testID="ip-prosecution-preview-card">
            <Fact
              label="Phase change"
              value={`${formatEnumLabel(evPreview.current_phase)} → ${formatEnumLabel(evPreview.proposed_phase ?? evPreview.current_phase)}`}
            />
            <ActionChip
              testID="ip-prosecution-submit"
              label={busy ? "Recording..." : "Record prosecution event"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy}
              onPress={async () => {
                if (!docket) return;
                setBusy(true);
                setEvErr(null);
                try {
                  await repo.createIpProsecutionEvent(docketId, {
                    expected_lifecycle_version: docket.lifecycle_version,
                    expected_application_version: primaryApp?.version ?? null,
                    application_id: primaryApp?.id ?? null,
                    event_kind: evKind,
                    source: "manual",
                    source_reference: evSourceRef.trim() || null,
                    effective_at: new Date().toISOString(),
                    responsible_membership_id:
                      evMemberId || users[0]?.membership_id || "self",
                    reason: evReason.trim(),
                    acknowledged_exception_codes: evPreview.unresolved_exception_codes,
                  });
                  toast.show("Prosecution event recorded.", "success");
                  setEvOpen(false);
                  refreshAll();
                } catch (e) {
                  setEvErr(mutationFailureMessage(e, "Could not record event."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </SurfaceCard>
        ) : null}
      </SheetModal>

      {/* Create Opposition Proceeding Modal */}
      <SheetModal
        testID="ip-proceeding-create-modal"
        visible={procOpen}
        title="Create opposition proceeding"
        closeDisabled={busy}
        onClose={() => setProcOpen(false)}
      >
        <FilterChipRow<"applicant" | "opponent">
          value={procSide}
          onChange={setProcSide}
          options={[
            { value: "applicant", label: "Representing Applicant" },
            { value: "opponent", label: "Representing Opponent" },
          ]}
        />
        <FocusedInput
          testID="ip-proceeding-number"
          label="Opposition number (optional)"
          value={procNum}
          onChangeText={setProcNum}
          placeholder="Leave blank if pending allocation"
        />
        {procErr ? <InlineBanner tone="danger" message={procErr} /> : null}
        <ActionChip
          testID="ip-proceeding-submit"
          label={busy ? "Creating..." : "Create opposition"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            setProcErr(null);
            try {
              await repo.createIpProceeding(docketId, {
                application_id: primaryApp?.id ?? null,
                proceeding_kind: "opposition",
                side: procSide,
                office: primaryApp?.office ?? snapshot?.office ?? "IP India",
                jurisdiction: primaryApp?.jurisdiction ?? snapshot?.jurisdiction ?? "IN",
                opposition_number: procNum.trim() || null,
              });
              toast.show("Opposition proceeding created.", "success");
              setProcOpen(false);
              refreshAll();
            } catch (e) {
              setProcErr(mutationFailureMessage(e, "Could not create opposition."));
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      {/* Transition Proceeding Stage Modal */}
      <SheetModal
        testID="ip-proceeding-stage-modal"
        visible={Boolean(stageProc)}
        title="Advance proceeding stage"
        closeDisabled={busy}
        onClose={() => setStageProc(null)}
      >
        {stageProc ? (
          <>
            <FocusedInput
              testID="ip-proceeding-to-stage"
              label="Target stage *"
              value={stageTo}
              onChangeText={setStageTo}
              placeholder="e.g. counterstatement_filed, hearing, decided"
            />
            <FocusedInput
              testID="ip-proceeding-stage-reason"
              label="Reason *"
              value={stageReason}
              onChangeText={setStageReason}
              multiline
              numberOfLines={2}
            />
            {stageErr ? <InlineBanner tone="danger" message={stageErr} /> : null}
            <ActionChip
              testID="ip-proceeding-stage-submit"
              label={busy ? "Updating..." : "Update stage"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={busy || !stageTo.trim() || !stageReason.trim() || !docket}
              onPress={async () => {
                if (!docket) return;
                setBusy(true);
                setStageErr(null);
                try {
                  await repo.transitionIpProceedingStage(docketId, stageProc.id, {
                    expected_lifecycle_version: docket.lifecycle_version,
                    expected_proceeding_version: stageProc.version,
                    to_stage: stageTo.trim(),
                    effective_at: new Date().toISOString(),
                    responsible_membership_id:
                      evMemberId || users[0]?.membership_id || "self",
                    reason: stageReason.trim(),
                  });
                  toast.show("Proceeding stage updated.", "success");
                  setStageProc(null);
                  refreshAll();
                } catch (e) {
                  setStageErr(mutationFailureMessage(e, "Could not update stage."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </>
        ) : null}
      </SheetModal>
    </ScrollView>
  );
}
