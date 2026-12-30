import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { Pressable, RefreshControl, ScrollView, Switch, Text, View } from "react-native";
import {
  ActionChip,
  ChamberIcon,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  formatShortDateTime,
  useToast,
} from "../../../components/BoundRegister";
import { Empty, Fact } from "../../../components/Content";
import { NativeDatePicker } from "../../../components/NativeDatePicker";
import { colors, fonts, radii, styles, target } from "../../../components/theme";
import { dateOnly, localDay } from "../../../domain/contracts";
import {
  PATENT_APPLICATION_KINDS,
  PATENT_EVENT_KINDS,
  PATENT_PARTY_ROLES,
  PATENT_PRIORITY_KINDS,
  generateIpIdempotencyKey,
  type ContractsIpOpsRepository,
  type IpDocumentRecord,
  type PatentApplicationDetail,
  type PatentApplicationKind,
  type PatentDocumentSourcePin,
  type PatentEventKind,
  type PatentFamilyDetail,
  type PatentFamilyItem,
  type PatentIdentifierFact,
  type PatentPartyRecord,
  type PatentPartyRole,
  type PatentPriorityKind,
  type PatentPriorityRecord,
  type PatentProceedingRecord,
  type PatentProsecutionPreview,
  type PatentProsecutionRecord,
  type PatentSourcePin,
} from "../../../domain/contracts-ip-ops";
import { mutationFailureMessage } from "../../../domain/repository";
import type { RequestBytes } from "../../../viewer/contracts";
import {
  CreatePatentApplicationModal,
  collectPatentDocumentSourceOptions,
} from "./IpCreateModals";
import {
  IpAccessAndLinksSection,
  IpDocumentsSection,
  IpHearingsAndDeadlinesSection,
  IpLifecycleSection,
} from "./IpDocketDetailView";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return false;
  try {
    dateOnly(trimmed);
    return true;
  } catch {
    return false;
  }
}

function hasAnyCap(capabilities: string[] | undefined, required: string[]): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return required.some((cap) => capabilities.includes(cap));
}

type DocSourceOption = ReturnType<typeof collectPatentDocumentSourceOptions>[number];

function PatentSourcePinSelector({
  options,
  selectedKey,
  onSelect,
  loading,
  disabled,
  onGoToDocuments,
}: {
  options: DocSourceOption[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  loading?: boolean;
  disabled?: boolean;
  onGoToDocuments?: () => void;
}) {
  if (loading) {
    return <SkeletonRows count={2} />;
  }
  if (options.length === 0) {
    return (
      <View style={{ gap: 8 }}>
        <InlineBanner
          tone="warning"
          title="Source document required"
          message="Upload a verified PDF or DOCX document in the Documents tab first so this patent record can pin its SHA-256 source version."
        />
        {onGoToDocuments ? (
          <ActionChip
            label="Go to Documents tab"
            icon="document-attach-outline"
            variant="secondary"
            fullWidth
            disabled={disabled}
            onPress={onGoToDocuments}
          />
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>Source document version *</Text>
      {options.map((opt) => {
        const selected = selectedKey === opt.key;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            disabled={disabled}
            onPress={() => onSelect(opt.key)}
            style={{
              minHeight: target,
              paddingVertical: 10,
              paddingHorizontal: 12,
              borderRadius: radii.md,
              borderWidth: 1,
              borderColor: selected ? colors.brand : colors.line,
              backgroundColor: selected ? colors.tonal : colors.surface,
              gap: 3,
            }}
          >
            <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 13.5 }}>
              {opt.label}
            </Text>
            <Text style={styles.muted}>{opt.subtitle}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ============================================================================
// SHARED SECTION: PATENT PARTIES (Family docket or Application docket)
// ============================================================================
function PatentPartiesPanel({
  repo,
  docketId,
  fallbackDocsDocketId,
  expectedVersion,
  expectedLifecycleVersion,
  canWrite,
  isActive,
  onGoToDocuments,
  onChanged,
}: {
  repo: ContractsIpOpsRepository;
  docketId: string;
  fallbackDocsDocketId?: string | null;
  expectedVersion: number;
  expectedLifecycleVersion: number;
  canWrite: boolean;
  isActive: boolean;
  onGoToDocuments?: () => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const idempotencyRef = useRef<string>(generateIpIdempotencyKey());
  const [parties, setParties] = useState<PatentPartyRecord[]>([]);
  const [collectionSeq, setCollectionSeq] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Add/replace party modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [supersedesId, setSupersedesId] = useState<string | null>(null);
  const [role, setRole] = useState<PatentPartyRole>("inventor");
  const [partyName, setPartyName] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [countryCode, setCountryCode] = useState("IN");
  const [effectiveFrom, setEffectiveFrom] = useState(localDay());
  const [reason, setReason] = useState("");
  const [sourceOptions, setSourceOptions] = useState<DocSourceOption[]>([]);
  const [selectedSourceKey, setSelectedSourceKey] = useState<string | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalErr, setModalErr] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!docketId) {
        setParties([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setErr(null);
      try {
        const res = await repo.listPatentParties(docketId, showHistory, signal);
        if (!signal?.aborted) {
          setParties(res.parties);
          setCollectionSeq(res.collection_sequence);
        }
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load patent parties."));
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
    return () => ctrl.abort();
  }, [load]);

  const openPartyModal = async (replaceParty?: PatentPartyRecord) => {
    idempotencyRef.current = generateIpIdempotencyKey();
    setSupersedesId(replaceParty?.id ?? null);
    setRole(replaceParty?.fact.role ?? "inventor");
    setPartyName(replaceParty?.fact.name ?? "");
    setAddressLine(replaceParty?.fact.address.address_lines.join(", ") ?? "");
    setCity(replaceParty?.fact.address.city ?? "");
    setRegion(replaceParty?.fact.address.region ?? "");
    setPostalCode(replaceParty?.fact.address.postal_code ?? "");
    setCountryCode(replaceParty?.fact.address.country_code ?? "IN");
    setEffectiveFrom(replaceParty?.fact.effective_from ?? localDay());
    setReason("");
    setModalErr(null);
    setModalOpen(true);

    setDocsLoading(true);
    try {
      const primaryDocs = await repo.listIpDocuments(docketId, false);
      let opts = collectPatentDocumentSourceOptions(primaryDocs.items);
      if (opts.length === 0 && fallbackDocsDocketId && fallbackDocsDocketId !== docketId) {
        const fb = await repo.listIpDocuments(fallbackDocsDocketId, false);
        opts = collectPatentDocumentSourceOptions(fb.items);
      }
      setSourceOptions(opts);
      setSelectedSourceKey(opts[0]?.key ?? null);
    } catch {
      setSourceOptions([]);
      setSelectedSourceKey(null);
    } finally {
      setDocsLoading(false);
    }
  };

  const submitParty = async () => {
    if (saving) return;
    setModalErr(null);
    if (partyName.trim().length < 2) {
      setModalErr("Enter the party's full legal name (at least 2 characters).");
      return;
    }
    const lines = addressLine
      .split(/\r?\n|;/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setModalErr("Enter at least one street address line.");
      return;
    }
    if (city.trim().length < 2) {
      setModalErr("Enter the city (at least 2 characters).");
      return;
    }
    if (!/^[A-Za-z]{2}$/.test(countryCode.trim())) {
      setModalErr("Country code must be a 2-letter ISO code (e.g. IN, US).");
      return;
    }
    if (!isValidIsoDate(effectiveFrom)) {
      setModalErr("Effective date must be in YYYY-MM-DD format.");
      return;
    }
    if (reason.trim().length < 8) {
      setModalErr("Provide an audit reason of at least 8 characters.");
      return;
    }
    const selectedSource = sourceOptions.find((o) => o.key === selectedSourceKey);
    if (!selectedSource) {
      setModalErr("Select a source document version to support this party record.");
      return;
    }

    setSaving(true);
    try {
      await repo.createPatentParty(
        docketId,
        {
          expected_version: expectedVersion,
          expected_lifecycle_version: expectedLifecycleVersion,
          expected_party_sequence: collectionSeq,
          reason: reason.trim(),
          supersedes_party_id: supersedesId,
          fact: {
            role,
            name: partyName.trim(),
            address: {
              address_lines: lines,
              city: city.trim(),
              region: region.trim() || null,
              postal_code: postalCode.trim() || null,
              country_code: countryCode.trim().toUpperCase(),
            },
            effective_from: effectiveFrom.trim(),
            source: selectedSource.pin,
          },
        },
        idempotencyRef.current,
      );
      idempotencyRef.current = generateIpIdempotencyKey();
      setModalOpen(false);
      toast.show(
        supersedesId ? "Patent party updated." : "Patent party recorded.",
        "success",
      );
      void load();
      onChanged?.();
    } catch (e) {
      setModalErr(mutationFailureMessage(e, "Could not save patent party."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      <SectionRule title="Parties & inventors" count={parties.length} icon="people-outline" />

      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {canWrite && isActive ? (
          <ActionChip
            testID="patent-add-party-btn"
            label="Add party"
            icon="person-add-outline"
            variant="primary"
            onPress={() => void openPartyModal()}
          />
        ) : null}
        <ActionChip
          label={showHistory ? "Current only" : "Show history"}
          icon="time-outline"
          variant="outline"
          onPress={() => setShowHistory((v) => !v)}
        />
      </View>

      {loading ? (
        <SkeletonRows count={2} />
      ) : err ? (
        <InlineBanner tone="danger" message={err} actionLabel="Retry" onAction={() => void load()} />
      ) : parties.length === 0 ? (
        <Empty
          icon="people-outline"
          title="No patent parties recorded"
          message="Record inventors, applicants, proprietors, or patent agents backed by a source document."
        />
      ) : (
        parties.map((p) => (
          <SurfaceCard
            key={p.id}
            accentColor={p.is_current ? colors.brand : colors.muted}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                {p.fact.name}
              </Text>
              <View style={styles.row}>
                <StatusMarker status={p.fact.role} label={formatEnumLabel(p.fact.role)} />
                {!p.is_current ? <StatusMarker status="superseded" label="Superseded" /> : null}
              </View>
            </View>
            <Text style={styles.muted}>
              {[
                p.fact.address.address_lines.join(", "),
                p.fact.address.city,
                p.fact.address.region,
                p.fact.address.postal_code,
                p.fact.address.country_code,
              ]
                .filter(Boolean)
                .join(", ")}
            </Text>
            <Text style={styles.mono}>
              Effective {formatShortDate(p.fact.effective_from)}
              {p.fact.effective_until ? ` to ${formatShortDate(p.fact.effective_until)}` : ""}
            </Text>
            {p.reason ? <Text style={styles.muted}>Reason: {p.reason}</Text> : null}
            {canWrite && isActive && p.is_current ? (
              <ActionChip
                label="Replace party record"
                icon="swap-horizontal-outline"
                variant="outline"
                onPress={() => void openPartyModal(p)}
              />
            ) : null}
          </SurfaceCard>
        ))
      )}

      <SheetModal
        testID="patent-party-modal"
        visible={modalOpen}
        title={supersedesId ? "Replace patent party" : "Add patent party"}
        subtitle="Parties are append-only and require a pinned source document"
        closeDisabled={saving}
        onClose={() => setModalOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Role *</Text>
          <FilterChipRow<PatentPartyRole>
            value={role}
            onChange={setRole}
            disabled={saving}
            options={PATENT_PARTY_ROLES.map((r) => ({ value: r, label: formatEnumLabel(r) }))}
          />
        </View>

        <FocusedInput
          testID="patent-party-name"
          label="Full legal name *"
          value={partyName}
          onChangeText={setPartyName}
          placeholder="e.g. Dr. Meera Iyer"
        />

        <FocusedInput
          testID="patent-party-address"
          label="Address line *"
          value={addressLine}
          onChangeText={setAddressLine}
          placeholder="e.g. 42 Innovation Park, Phase II"
        />

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="patent-party-city"
              label="City *"
              value={city}
              onChangeText={setCity}
              placeholder="Bengaluru"
            />
          </View>
          <View style={{ width: 92 }}>
            <FocusedInput
              testID="patent-party-country"
              label="Country *"
              value={countryCode}
              onChangeText={(v) => setCountryCode(v.toUpperCase().slice(0, 2))}
              placeholder="IN"
              autoCapitalize="characters"
            />
          </View>
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FocusedInput
              label="State / Region"
              value={region}
              onChangeText={setRegion}
              placeholder="Karnataka"
            />
          </View>
          <View style={{ width: 120 }}>
            <FocusedInput
              label="Postal code"
              value={postalCode}
              onChangeText={setPostalCode}
              placeholder="560001"
            />
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <FocusedInput
            testID="patent-party-effective"
            label="Effective from (YYYY-MM-DD) *"
            value={effectiveFrom}
            onChangeText={setEffectiveFrom}
            placeholder="YYYY-MM-DD"
          />
          <NativeDatePicker
            label="Pick effective date"
            value={isValidIsoDate(effectiveFrom) ? effectiveFrom : null}
            onChange={setEffectiveFrom}
            disabled={saving}
          />
        </View>

        <PatentSourcePinSelector
          options={sourceOptions}
          selectedKey={selectedSourceKey}
          onSelect={setSelectedSourceKey}
          loading={docsLoading}
          disabled={saving}
          onGoToDocuments={
            onGoToDocuments
              ? () => {
                  setModalOpen(false);
                  onGoToDocuments();
                }
              : undefined
          }
        />

        <FocusedInput
          testID="patent-party-reason"
          label="Audit reason * (min 8 characters)"
          value={reason}
          onChangeText={setReason}
          placeholder="e.g. Inventor listed in executed Form 1 assignment"
          multiline
          numberOfLines={2}
        />

        {modalErr ? <InlineBanner tone="danger" message={modalErr} /> : null}

        <ActionChip
          testID="patent-party-submit"
          label={saving ? "Saving..." : supersedesId ? "Save replacement party" : "Save patent party"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving || sourceOptions.length === 0}
          onPress={() => void submitParty()}
        />
      </SheetModal>
    </View>
  );
}

// ============================================================================
// PATENT APPLICATION DETAIL SUB-VIEW (5 tabs)
// ============================================================================
type AppIdentifierDraft = {
  key: number;
  kind: "application" | "publication" | "grant";
  rawValue: string;
};

function PatentApplicationDetailView({
  repo,
  familyId,
  familyDocketId,
  appId,
  initialApp,
  capabilities,
  requestBytes,
  onBack,
  onChanged,
}: {
  repo: ContractsIpOpsRepository;
  familyId: string;
  familyDocketId: string | null;
  appId: string;
  initialApp?: PatentApplicationDetail | null;
  capabilities?: string[];
  requestBytes?: RequestBytes;
  onBack: () => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const canWrite = hasAnyCap(capabilities, ["ip:write", "matters:write"]);
  const nextIdentKeyRef = useRef(10);
  const priorityIdemRef = useRef(generateIpIdempotencyKey());
  const prosIdemRef = useRef(generateIpIdempotencyKey());
  const procIdemRef = useRef(generateIpIdempotencyKey());

  const [tab, setTab] = useState<
    "overview" | "priorities" | "prosecution" | "documents" | "lifecycle"
  >("overview");
  const [app, setApp] = useState<PatentApplicationDetail | null>(initialApp ?? null);
  const [loading, setLoading] = useState(!initialApp);
  const [err, setErr] = useState<string | null>(null);

  // Edit application modal state
  const [editOpen, setEditOpen] = useState(false);
  const [edTitle, setEdTitle] = useState("");
  const [edKind, setEdKind] = useState<PatentApplicationKind>("provisional");
  const [edJur, setEdJur] = useState("IN");
  const [edOffice, setEdOffice] = useState("IP India");
  const [edFilingDate, setEdFilingDate] = useState("");
  const [edPubDate, setEdPubDate] = useState("");
  const [edPending, setEdPending] = useState(true);
  const [edIdentifiers, setEdIdentifiers] = useState<AppIdentifierDraft[]>([]);
  const [edReason, setEdReason] = useState("");
  const [edSourceOptions, setEdSourceOptions] = useState<DocSourceOption[]>([]);
  const [edSelectedSourceKey, setEdSelectedSourceKey] = useState<string | null>(null);
  const [edDocsLoading, setEdDocsLoading] = useState(false);
  const [edSaving, setEdSaving] = useState(false);
  const [edErr, setEdErr] = useState<string | null>(null);

  // Priorities state
  const [priorities, setPriorities] = useState<PatentPriorityRecord[]>([]);
  const [prioritySeq, setPrioritySeq] = useState(0);
  const [siblingApps, setSiblingApps] = useState<PatentApplicationDetail[]>([]);
  const [prioritiesLoading, setPrioritiesLoading] = useState(false);
  const [prioritiesErr, setPrioritiesErr] = useState<string | null>(null);
  const [addPrioOpen, setAddPrioOpen] = useState(false);
  const [prioParentId, setPrioParentId] = useState<string | null>(null);
  const [prioKind, setPrioKind] = useState<PatentPriorityKind>("priority");
  const [prioDate, setPrioDate] = useState(localDay());
  const [prioReason, setPrioReason] = useState("");
  const [prioSourceOptions, setPrioSourceOptions] = useState<DocSourceOption[]>([]);
  const [prioSourceKey, setPrioSourceKey] = useState<string | null>(null);
  const [prioDocsLoading, setPrioDocsLoading] = useState(false);
  const [prioSaving, setPrioSaving] = useState(false);
  const [prioErr, setPrioErr] = useState<string | null>(null);

  // Prosecution & proceedings state
  const [prosRecords, setProsRecords] = useState<PatentProsecutionRecord[]>([]);
  const [prosSeq, setProsSeq] = useState(0);
  const [procRecords, setProcRecords] = useState<PatentProceedingRecord[]>([]);
  const [procSeq, setProcSeq] = useState(0);
  const [prosLoading, setProsLoading] = useState(false);
  const [prosErr, setProsErr] = useState<string | null>(null);

  // Record prosecution event modal
  const [prosOpen, setProsOpen] = useState(false);
  const [evKind, setEvKind] = useState<PatentEventKind>("filing");
  const [evReceived, setEvReceived] = useState(localDay());
  const [evEffective, setEvEffective] = useState(localDay());
  const [evReason, setEvReason] = useState("");
  const [evExceptionalReason, setEvExceptionalReason] = useState("");
  const [evSourceOptions, setEvSourceOptions] = useState<DocSourceOption[]>([]);
  const [evSourceKey, setEvSourceKey] = useState<string | null>(null);
  const [evDocsLoading, setEvDocsLoading] = useState(false);
  const [evPreview, setEvPreview] = useState<PatentProsecutionPreview | null>(null);
  const [evAcks, setEvAcks] = useState<string[]>([]);
  const [evBusy, setEvBusy] = useState(false);
  const [evErr, setEvErr] = useState<string | null>(null);

  // Create pre-grant opposition proceeding modal
  const [procOpen, setProcOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prCounterparty, setPrCounterparty] = useState("");
  const [prSide, setPrSide] = useState<"applicant" | "opponent">("applicant");
  const [prPending, setPrPending] = useState(true);
  const [prNumber, setPrNumber] = useState("");
  const [prReceived, setPrReceived] = useState(localDay());
  const [prEffective, setPrEffective] = useState(localDay());
  const [prReason, setPrReason] = useState("");
  const [prSourceOptions, setPrSourceOptions] = useState<DocSourceOption[]>([]);
  const [prSourceKey, setPrSourceKey] = useState<string | null>(null);
  const [prDocsLoading, setPrDocsLoading] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [prErr, setPrErr] = useState<string | null>(null);

  const loadApp = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErr(null);
      try {
        const res = await repo.getPatentApplication(appId, signal);
        if (!signal?.aborted) setApp(res);
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load patent application."));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, appId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadApp(ctrl.signal);
    return () => ctrl.abort();
  }, [loadApp]);

  const fetchDocSourceOptions = useCallback(
    async (docketId: string): Promise<DocSourceOption[]> => {
      const collected: IpDocumentRecord[] = [];
      try {
        const appDocs = await repo.listIpDocuments(docketId, false);
        collected.push(...appDocs.items);
      } catch {
        // Ignore if app docket has no docs yet
      }
      if (familyDocketId && familyDocketId !== docketId) {
        try {
          const famDocs = await repo.listIpDocuments(familyDocketId, false);
          for (const d of famDocs.items) {
            if (!collected.some((c) => c.id === d.id)) collected.push(d);
          }
        } catch {
          // Ignore
        }
      }
      return collectPatentDocumentSourceOptions(collected);
    },
    [repo, familyDocketId],
  );

  const loadPriorities = useCallback(
    async (signal?: AbortSignal) => {
      setPrioritiesLoading(true);
      setPrioritiesErr(null);
      try {
        const [prioRes, appsRes] = await Promise.all([
          repo.listPatentPriorities(appId, false, signal),
          repo.listPatentApplications(familyId, "all", undefined, null, signal),
        ]);
        if (!signal?.aborted) {
          setPriorities(prioRes.priorities);
          setPrioritySeq(prioRes.collection_sequence);
          setSiblingApps(appsRes.applications.filter((a) => a.id !== appId));
        }
      } catch (e) {
        if (!signal?.aborted) {
          setPrioritiesErr(mutationFailureMessage(e, "Could not load priority claims."));
        }
      } finally {
        if (!signal?.aborted) setPrioritiesLoading(false);
      }
    },
    [repo, appId, familyId],
  );

  useEffect(() => {
    if (tab !== "priorities") return;
    const ctrl = new AbortController();
    void loadPriorities(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, loadPriorities]);

  const loadProsecution = useCallback(
    async (signal?: AbortSignal) => {
      setProsLoading(true);
      setProsErr(null);
      try {
        const [pros, procs] = await Promise.all([
          repo.listPatentProsecution(appId, signal),
          repo.listPatentProceedings(appId, signal),
        ]);
        if (!signal?.aborted) {
          setProsRecords(pros.records);
          setProsSeq(pros.work_sequence);
          setProcRecords(procs.records);
          setProcSeq(procs.work_sequence);
        }
      } catch (e) {
        if (!signal?.aborted) {
          setProsErr(mutationFailureMessage(e, "Could not load prosecution & proceedings."));
        }
      } finally {
        if (!signal?.aborted) setProsLoading(false);
      }
    },
    [repo, appId],
  );

  useEffect(() => {
    if (tab !== "prosecution") return;
    const ctrl = new AbortController();
    void loadProsecution(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, loadProsecution]);

  const openEditApp = async () => {
    if (!app) return;
    setEdTitle(app.facts.title);
    setEdKind(app.facts.application_kind);
    setEdJur(app.facts.jurisdiction);
    setEdOffice(app.facts.office);
    setEdFilingDate(app.facts.filing_date ?? "");
    setEdPubDate(app.facts.publication_date ?? "");
    setEdPending(app.facts.source_pending_identifier_allocation);
    setEdIdentifiers(
      app.facts.identifiers.map((id, i) => ({
        key: i + 1,
        kind: id.identifier_kind,
        rawValue: id.raw_value,
      })),
    );
    setEdReason("");
    setEdErr(null);
    setEditOpen(true);

    setEdDocsLoading(true);
    try {
      const opts = await fetchDocSourceOptions(app.docket_id);
      setEdSourceOptions(opts);
      const existingKey =
        app.facts.source?.kind === "document_version"
          ? `${app.facts.source.document_id}:${app.facts.source.document_version_id}`
          : null;
      const match = existingKey && opts.find((o) => o.key === existingKey);
      setEdSelectedSourceKey(match ? match.key : opts[0]?.key ?? null);
    } finally {
      setEdDocsLoading(false);
    }
  };

  const submitEditApp = async () => {
    if (!app || edSaving) return;
    setEdErr(null);
    if (edTitle.trim().length < 2) {
      setEdErr("Enter an application title (at least 2 characters).");
      return;
    }
    if (!/^[A-Za-z]{2}$/.test(edJur.trim())) {
      setEdErr("Jurisdiction must be a 2-letter ISO code (e.g. IN, US, EP).");
      return;
    }
    if (edOffice.trim().length < 2) {
      setEdErr("Enter the patent office (at least 2 characters).");
      return;
    }
    if (edFilingDate.trim() && !isValidIsoDate(edFilingDate)) {
      setEdErr("Filing date must be YYYY-MM-DD.");
      return;
    }
    if (edPubDate.trim() && !isValidIsoDate(edPubDate)) {
      setEdErr("Publication date must be YYYY-MM-DD.");
      return;
    }
    if (edReason.trim().length < 8) {
      setEdErr("Provide a correction reason of at least 8 characters.");
      return;
    }
    const chosenPin: PatentSourcePin | null =
      edSourceOptions.find((o) => o.key === edSelectedSourceKey)?.pin ??
      app.facts.source;
    if (!chosenPin) {
      setEdErr("Select a source document version before saving.");
      return;
    }
    const cleanedIdentifiers: PatentIdentifierFact[] = [];
    for (const row of edIdentifiers) {
      if (row.rawValue.trim()) {
        cleanedIdentifiers.push({
          identifier_kind: row.kind,
          raw_value: row.rawValue.trim(),
          source: chosenPin,
        });
      }
    }
    if (!edPending && cleanedIdentifiers.length === 0) {
      setEdErr("Add at least one identifier or enable Pending allocation.");
      return;
    }

    setEdSaving(true);
    try {
      const updated = await repo.correctPatentApplication(app.id, {
        expected_version: app.version,
        expected_lifecycle_version: app.lifecycle_version,
        reason: edReason.trim(),
        facts: {
          title: edTitle.trim(),
          application_kind: edKind,
          jurisdiction: edJur.trim().toUpperCase(),
          office: edOffice.trim(),
          filing_date: edFilingDate.trim() || null,
          publication_date: edPubDate.trim() || null,
          identifiers: cleanedIdentifiers,
          source_pending_identifier_allocation: edPending,
          source: chosenPin,
        },
      });
      setApp(updated);
      setEditOpen(false);
      toast.show("Patent application updated.", "success");
      onChanged?.();
    } catch (e) {
      setEdErr(mutationFailureMessage(e, "Could not update patent application."));
    } finally {
      setEdSaving(false);
    }
  };

  const openAddPriority = async () => {
    if (!app) return;
    priorityIdemRef.current = generateIpIdempotencyKey();
    setPrioParentId(siblingApps[0]?.id ?? null);
    setPrioKind("priority");
    setPrioDate(localDay());
    setPrioReason("");
    setPrioErr(null);
    setAddPrioOpen(true);

    setPrioDocsLoading(true);
    try {
      const opts = await fetchDocSourceOptions(app.docket_id);
      setPrioSourceOptions(opts);
      setPrioSourceKey(opts[0]?.key ?? null);
    } finally {
      setPrioDocsLoading(false);
    }
  };

  const submitPriority = async () => {
    if (!app || prioSaving) return;
    setPrioErr(null);
    const parent = siblingApps.find((s) => s.id === prioParentId);
    if (!parent) {
      setPrioErr("Select a parent application from this patent family.");
      return;
    }
    if (!isValidIsoDate(prioDate)) {
      setPrioErr("Priority date must be in YYYY-MM-DD format.");
      return;
    }
    const source = prioSourceOptions.find((o) => o.key === prioSourceKey)?.pin;
    if (!source) {
      setPrioErr("Select a source document version.");
      return;
    }
    if (prioReason.trim().length < 8) {
      setPrioErr("Provide an audit reason of at least 8 characters.");
      return;
    }
    setPrioSaving(true);
    try {
      await repo.createPatentPriority(
        app.id,
        {
          parent_application_id: parent.id,
          relation_kind: prioKind,
          priority_date: prioDate.trim(),
          source,
          expected_application_version: app.version,
          expected_parent_version: parent.version,
          expected_lifecycle_version: app.lifecycle_version,
          expected_parent_lifecycle_version: parent.lifecycle_version,
          expected_priority_sequence: prioritySeq,
          reason: prioReason.trim(),
        },
        priorityIdemRef.current,
      );
      priorityIdemRef.current = generateIpIdempotencyKey();
      setAddPrioOpen(false);
      toast.show("Priority claim recorded.", "success");
      void loadApp();
      void loadPriorities();
      onChanged?.();
    } catch (e) {
      setPrioErr(mutationFailureMessage(e, "Could not add priority claim."));
    } finally {
      setPrioSaving(false);
    }
  };

  const openProsModal = async () => {
    if (!app) return;
    prosIdemRef.current = generateIpIdempotencyKey();
    setEvKind("filing");
    setEvReceived(localDay());
    setEvEffective(localDay());
    setEvReason("");
    setEvExceptionalReason("");
    setEvPreview(null);
    setEvAcks([]);
    setEvErr(null);
    setProsOpen(true);

    setEvDocsLoading(true);
    try {
      const opts = await fetchDocSourceOptions(app.docket_id);
      setEvSourceOptions(opts);
      setEvSourceKey(opts[0]?.key ?? null);
    } finally {
      setEvDocsLoading(false);
    }
  };

  const previewProsecution = async () => {
    if (!app || evBusy) return;
    setEvErr(null);
    if (!isValidIsoDate(evReceived) || !isValidIsoDate(evEffective)) {
      setEvErr("Received and effective dates must be YYYY-MM-DD.");
      return;
    }
    const source: PatentDocumentSourcePin | undefined = evSourceOptions.find(
      (o) => o.key === evSourceKey,
    )?.pin;
    if (!source) {
      setEvErr("Select a source document version.");
      return;
    }
    if (evReason.trim().length < 8) {
      setEvErr("Provide an audit reason of at least 8 characters.");
      return;
    }
    setEvBusy(true);
    try {
      const preview = await repo.previewPatentProsecution(app.id, {
        expected_version: app.version,
        expected_lifecycle_version: app.lifecycle_version,
        expected_work_sequence: prosSeq,
        reason: evReason.trim(),
        event_kind: evKind,
        received_on: evReceived.trim(),
        effective_on: evEffective.trim(),
        source,
        expected_phase: app.prosecution_phase,
        exceptional_transition_reason: evExceptionalReason.trim() || null,
      });
      setEvPreview(preview);
      setEvAcks([]);
    } catch (e) {
      setEvErr(mutationFailureMessage(e, "Could not preview prosecution transition."));
    } finally {
      setEvBusy(false);
    }
  };

  const commitProsecution = async () => {
    if (!app || !evPreview || evBusy) return;
    setEvErr(null);
    const source = evSourceOptions.find((o) => o.key === evSourceKey)?.pin;
    if (!source) {
      setEvErr("Select a source document version.");
      return;
    }
    const missingAcks = evPreview.required_acknowledgements.filter(
      (code) => !evAcks.includes(code),
    );
    if (missingAcks.length > 0) {
      setEvErr("Acknowledge all required prosecution exceptions before recording.");
      return;
    }
    setEvBusy(true);
    try {
      await repo.createPatentProsecution(
        app.id,
        {
          expected_version: app.version,
          expected_lifecycle_version: app.lifecycle_version,
          expected_work_sequence: evPreview.work_sequence,
          reason: evReason.trim(),
          event_kind: evKind,
          received_on: evReceived.trim(),
          effective_on: evEffective.trim(),
          source,
          expected_phase: app.prosecution_phase,
          exceptional_transition_reason: evExceptionalReason.trim() || null,
          preview_sha256: evPreview.preview_sha256,
          acknowledged_exception_codes: evAcks,
        },
        prosIdemRef.current,
      );
      prosIdemRef.current = generateIpIdempotencyKey();
      setProsOpen(false);
      toast.show("Patent prosecution event recorded.", "success");
      void loadApp();
      void loadProsecution();
      onChanged?.();
    } catch (e) {
      setEvErr(mutationFailureMessage(e, "Could not record prosecution event."));
    } finally {
      setEvBusy(false);
    }
  };

  const openProcModal = async () => {
    if (!app) return;
    procIdemRef.current = generateIpIdempotencyKey();
    setPrTitle("");
    setPrCounterparty("");
    setPrSide("applicant");
    setPrPending(true);
    setPrNumber("");
    setPrReceived(localDay());
    setPrEffective(localDay());
    setPrReason("");
    setPrErr(null);
    setProcOpen(true);

    setPrDocsLoading(true);
    try {
      const opts = await fetchDocSourceOptions(app.docket_id);
      setPrSourceOptions(opts);
      setPrSourceKey(opts[0]?.key ?? null);
    } finally {
      setPrDocsLoading(false);
    }
  };

  const submitProceeding = async () => {
    if (!app || prBusy) return;
    setPrErr(null);
    if (prTitle.trim().length < 2) {
      setPrErr("Enter a proceeding title (at least 2 characters).");
      return;
    }
    if (prCounterparty.trim().length < 2) {
      setPrErr("Enter the counterparty name.");
      return;
    }
    if (!prPending && !prNumber.trim()) {
      setPrErr("Enter a proceeding number or toggle Pending allocation.");
      return;
    }
    if (!isValidIsoDate(prReceived) || !isValidIsoDate(prEffective)) {
      setPrErr("Received and effective dates must be YYYY-MM-DD.");
      return;
    }
    const source = prSourceOptions.find((o) => o.key === prSourceKey)?.pin;
    if (!source) {
      setPrErr("Select a source document version.");
      return;
    }
    if (prReason.trim().length < 8) {
      setPrErr("Provide an audit reason of at least 8 characters.");
      return;
    }
    setPrBusy(true);
    try {
      await repo.createPatentProceeding(
        app.id,
        {
          expected_version: app.version,
          expected_lifecycle_version: app.lifecycle_version,
          expected_work_sequence: procSeq,
          reason: prReason.trim(),
          source,
          received_on: prReceived.trim(),
          effective_on: prEffective.trim(),
          proceeding_number: prNumber.trim() || null,
          title: prTitle.trim(),
          counterparty: prCounterparty.trim(),
          side: prSide,
          source_pending_identifier_allocation: prPending,
        },
        procIdemRef.current,
      );
      procIdemRef.current = generateIpIdempotencyKey();
      setProcOpen(false);
      toast.show("Pre-grant opposition proceeding recorded.", "success");
      void loadApp();
      void loadProsecution();
      onChanged?.();
    } catch (e) {
      setPrErr(mutationFailureMessage(e, "Could not create patent proceeding."));
    } finally {
      setPrBusy(false);
    }
  };

  return (
    <ScrollView
      testID="patent-app-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            void loadApp();
            if (tab === "priorities") void loadPriorities();
            if (tab === "prosecution") void loadProsecution();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <ActionChip
        testID="patent-app-back"
        label="Back to patent family"
        icon="arrow-back-outline"
        variant="outline"
        onPress={onBack}
      />

      {loading && !app ? (
        <SkeletonRows count={4} />
      ) : err && !app ? (
        <InlineBanner tone="danger" message={err} actionLabel="Retry" onAction={() => void loadApp()} />
      ) : app ? (
        <>
          <RegisterHeader
            eyebrow="Patent Application"
            title={app.facts.title}
            editorial
            subtitle={[
              formatEnumLabel(app.facts.application_kind),
              app.facts.jurisdiction,
              app.facts.office,
            ]
              .filter(Boolean)
              .join(" · ")}
          />

          <View style={styles.row}>
            <StatusMarker
              status={app.prosecution_phase}
              label={formatEnumLabel(app.prosecution_phase)}
            />
            <StatusMarker
              status={app.lifecycle_status}
              label={formatEnumLabel(app.lifecycle_status)}
            />
            <StatusMarker status="info" label={`v${app.version}`} />
          </View>

          <HorizontalTabStrip
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "overview", label: "Overview" },
              { value: "priorities", label: "Priorities & Parties" },
              { value: "prosecution", label: "Prosecution & Proceedings" },
              { value: "documents", label: "Documents" },
              { value: "lifecycle", label: "Lifecycle" },
            ]}
          />

          {tab === "overview" ? (
            <View style={{ gap: 12 }}>
              <SurfaceCard accentColor={colors.brand}>
                <Fact label="Application title" value={app.facts.title} />
                <Fact
                  label="Application kind"
                  value={formatEnumLabel(app.facts.application_kind)}
                />
                <Fact
                  label="Prosecution phase"
                  value={formatEnumLabel(app.prosecution_phase)}
                />
                <Fact
                  label="Jurisdiction / Office"
                  value={`${app.facts.jurisdiction} · ${app.facts.office}`}
                />
                <Fact
                  label="Filing date"
                  value={app.facts.filing_date ? formatShortDate(app.facts.filing_date) : "Not recorded"}
                  mono
                />
                <Fact
                  label="Publication date"
                  value={
                    app.facts.publication_date
                      ? formatShortDate(app.facts.publication_date)
                      : "Not published"
                  }
                  mono
                />
                <Fact
                  label="Identifiers"
                  value={
                    app.facts.identifiers.length > 0
                      ? app.facts.identifiers
                          .map((i) => `${formatEnumLabel(i.identifier_kind)}: ${i.raw_value}`)
                          .join(" · ")
                      : app.facts.source_pending_identifier_allocation
                        ? "Pending identifier allocation"
                        : "None"
                  }
                  mono
                />
                <Fact
                  label="Updated"
                  value={app.updated_at ? formatShortDateTime(app.updated_at) : null}
                  mono
                />
              </SurfaceCard>

              {canWrite && app.is_active ? (
                <ActionChip
                  testID="patent-edit-app-btn"
                  label="Edit application"
                  icon="create-outline"
                  variant="primary"
                  fullWidth
                  onPress={() => void openEditApp()}
                />
              ) : null}
            </View>
          ) : tab === "priorities" ? (
            <View style={{ gap: 16 }}>
              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Priority claims"
                  count={priorities.length}
                  icon="git-branch-outline"
                />
                {canWrite && app.is_active ? (
                  <ActionChip
                    testID="patent-add-priority-btn"
                    label="Add priority claim"
                    icon="add-outline"
                    variant="primary"
                    onPress={() => void openAddPriority()}
                  />
                ) : null}
                {prioritiesLoading ? (
                  <SkeletonRows count={2} />
                ) : prioritiesErr ? (
                  <InlineBanner
                    tone="danger"
                    message={prioritiesErr}
                    actionLabel="Retry"
                    onAction={() => void loadPriorities()}
                  />
                ) : priorities.length === 0 ? (
                  <Empty
                    icon="git-branch-outline"
                    title="No priority claims"
                    message="Link this application to an earlier provisional, convention, or divisional parent in the family."
                  />
                ) : (
                  priorities.map((pr) => (
                    <SurfaceCard key={pr.id} accentColor={colors.info}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                          {pr.current_parent_title}
                        </Text>
                        <StatusMarker
                          status={pr.withdrawn ? "retired" : "active"}
                          label={pr.withdrawn ? "Withdrawn" : formatEnumLabel(pr.relation_kind)}
                        />
                      </View>
                      <Text style={styles.mono}>
                        Priority date {formatShortDate(pr.priority_date)}
                      </Text>
                      {pr.review_flags.length > 0 ? (
                        <View style={styles.row}>
                          {pr.review_flags.map((flag) => (
                            <StatusMarker
                              key={flag}
                              status="warning"
                              label={formatEnumLabel(flag)}
                            />
                          ))}
                        </View>
                      ) : null}
                      {pr.reason ? <Text style={styles.muted}>Reason: {pr.reason}</Text> : null}
                    </SurfaceCard>
                  ))
                )}
              </View>

              <PatentPartiesPanel
                repo={repo}
                docketId={app.docket_id}
                fallbackDocsDocketId={familyDocketId}
                expectedVersion={app.version}
                expectedLifecycleVersion={app.lifecycle_version}
                canWrite={canWrite}
                isActive={app.is_active}
                onGoToDocuments={() => setTab("documents")}
                onChanged={() => {
                  void loadApp();
                  onChanged?.();
                }}
              />
            </View>
          ) : tab === "prosecution" ? (
            <View style={{ gap: 16 }}>
              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Prosecution timeline"
                  count={prosRecords.length}
                  icon="layers-outline"
                />
                {canWrite && app.is_active ? (
                  <ActionChip
                    testID="patent-add-prosecution-btn"
                    label="Record prosecution event"
                    icon="add-circle-outline"
                    variant="primary"
                    onPress={() => void openProsModal()}
                  />
                ) : null}
                {prosLoading ? (
                  <SkeletonRows count={2} />
                ) : prosErr ? (
                  <InlineBanner
                    tone="danger"
                    message={prosErr}
                    actionLabel="Retry"
                    onAction={() => void loadProsecution()}
                  />
                ) : prosRecords.length === 0 ? (
                  <Empty
                    icon="layers-outline"
                    title="No prosecution events recorded"
                    message="Record filings, office actions, responses, hearings, and grants with source document proof."
                  />
                ) : (
                  prosRecords.map((rec) => (
                    <SurfaceCard key={rec.id} accentColor={colors.brand}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                          {formatEnumLabel(rec.event_kind)}
                        </Text>
                        <StatusMarker
                          status={rec.after_phase}
                          label={formatEnumLabel(rec.after_phase)}
                        />
                      </View>
                      <Text style={styles.mono}>
                        {formatEnumLabel(rec.before_phase)} → {formatEnumLabel(rec.after_phase)} · Effective {formatShortDate(rec.effective_on)} · Received {formatShortDate(rec.received_on)}
                      </Text>
                      {rec.reason ? <Text style={styles.muted}>{rec.reason}</Text> : null}
                    </SurfaceCard>
                  ))
                )}
              </View>

              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Pre-grant oppositions & proceedings"
                  count={procRecords.length}
                  icon="shield-outline"
                />
                {canWrite && app.is_active ? (
                  <ActionChip
                    testID="patent-add-proceeding-btn"
                    label="New pre-grant opposition"
                    icon="add-outline"
                    variant="secondary"
                    onPress={() => void openProcModal()}
                  />
                ) : null}
                {!prosLoading && procRecords.length === 0 ? (
                  <Text style={styles.muted}>No pre-grant opposition proceedings recorded.</Text>
                ) : (
                  procRecords.map((pr) => (
                    <SurfaceCard key={pr.id} accentColor={colors.warning}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                          {pr.title}
                        </Text>
                        <StatusMarker status={pr.stage} label={formatEnumLabel(pr.stage)} />
                      </View>
                      <Text style={styles.muted}>
                        Counterparty: {pr.counterparty} · Side: {formatEnumLabel(pr.side)}
                      </Text>
                      <Text style={styles.mono}>
                        {[
                          pr.latest_proceeding_number ? `Proceeding #${pr.latest_proceeding_number}` : "Pending number",
                          pr.office,
                          pr.latest_effective_on ? formatShortDate(pr.latest_effective_on) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      {pr.latest_reason ? <Text style={styles.muted}>{pr.latest_reason}</Text> : null}
                    </SurfaceCard>
                  ))
                )}
              </View>
            </View>
          ) : tab === "documents" ? (
            <IpDocumentsSection
              repo={repo}
              docketId={app.docket_id}
              assetType="Patent"
              markHint={app.facts.title}
              jurisdictionHint={app.facts.jurisdiction}
              appNoHint={app.facts.identifiers[0]?.raw_value ?? null}
              requestBytes={requestBytes}
              canWrite={canWrite}
              isActive={app.is_active}
              onChanged={() => {
                void loadApp();
                onChanged?.();
              }}
            />
          ) : (
            <IpLifecycleSection
              repo={repo}
              docketId={app.docket_id}
              currentStatus={app.lifecycle_status}
              lifecycleVersion={app.lifecycle_version}
              isActive={app.is_active}
              canWrite={canWrite}
              onTransitioned={() => {
                void loadApp();
                onChanged?.();
              }}
            />
          )}
        </>
      ) : null}

      {/* Edit Application Modal */}
      <SheetModal
        testID="patent-edit-app-modal"
        visible={editOpen}
        title="Edit patent application"
        subtitle="Corrections are versioned and require an audit reason"
        closeDisabled={edSaving}
        onClose={() => setEditOpen(false)}
      >
        <FocusedInput
          testID="patent-edit-app-title"
          label="Application title *"
          value={edTitle}
          onChangeText={setEdTitle}
          placeholder="Patent application title"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Application kind *</Text>
          <FilterChipRow<PatentApplicationKind>
            value={edKind}
            onChange={setEdKind}
            disabled={edSaving}
            options={PATENT_APPLICATION_KINDS.map((k) => ({
              value: k,
              label: formatEnumLabel(k),
            }))}
          />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ width: 96 }}>
            <FocusedInput
              label="Jurisdiction *"
              value={edJur}
              onChangeText={(v) => setEdJur(v.toUpperCase().slice(0, 2))}
              placeholder="IN"
              autoCapitalize="characters"
            />
          </View>
          <View style={{ flex: 1 }}>
            <FocusedInput
              label="Patent office *"
              value={edOffice}
              onChangeText={setEdOffice}
              placeholder="IP India"
            />
          </View>
        </View>
        <FocusedInput
          label="Filing date (YYYY-MM-DD)"
          value={edFilingDate}
          onChangeText={setEdFilingDate}
          placeholder="Optional"
        />
        <FocusedInput
          label="Publication date (YYYY-MM-DD)"
          value={edPubDate}
          onChangeText={setEdPubDate}
          placeholder="Optional"
        />

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            minHeight: target,
          }}
        >
          <Text style={[styles.body, { flex: 1 }]}>Identifier allocation pending</Text>
          <Switch
            accessibilityLabel="Identifier allocation pending"
            accessibilityState={{ checked: edPending }}
            value={edPending}
            onValueChange={setEdPending}
            disabled={edSaving}
          />
        </View>

        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.fieldLabel}>Identifiers</Text>
            <ActionChip
              label="Add identifier"
              icon="add-outline"
              variant="outline"
              disabled={edSaving}
              onPress={() => {
                const k = nextIdentKeyRef.current++;
                setEdIdentifiers((prev) => [
                  ...prev,
                  { key: k, kind: "application", rawValue: "" },
                ]);
              }}
            />
          </View>
          {edIdentifiers.map((row) => (
            <SurfaceCard key={row.key}>
              <FilterChipRow<"application" | "publication" | "grant">
                value={row.kind}
                onChange={(kind) =>
                  setEdIdentifiers((prev) =>
                    prev.map((r) => (r.key === row.key ? { ...r, kind } : r)),
                  )
                }
                disabled={edSaving}
                options={[
                  { value: "application", label: "Application" },
                  { value: "publication", label: "Publication" },
                  { value: "grant", label: "Grant" },
                ]}
              />
              <FocusedInput
                label="Identifier value"
                value={row.rawValue}
                onChangeText={(rawValue) =>
                  setEdIdentifiers((prev) =>
                    prev.map((r) => (r.key === row.key ? { ...r, rawValue } : r)),
                  )
                }
                placeholder="e.g. 202641001234"
              />
              <ActionChip
                label="Remove"
                icon="trash-outline"
                variant="outline"
                disabled={edSaving}
                onPress={() =>
                  setEdIdentifiers((prev) => prev.filter((r) => r.key !== row.key))
                }
              />
            </SurfaceCard>
          ))}
        </View>

        {edSourceOptions.length > 0 ? (
          <PatentSourcePinSelector
            options={edSourceOptions}
            selectedKey={edSelectedSourceKey}
            onSelect={setEdSelectedSourceKey}
            loading={edDocsLoading}
            disabled={edSaving}
          />
        ) : null}

        <FocusedInput
          testID="patent-edit-app-reason"
          label="Reason for correction * (min 8 characters)"
          value={edReason}
          onChangeText={setEdReason}
          placeholder="e.g. Updated official filing date from CBR receipt"
          multiline
          numberOfLines={2}
        />

        {edErr ? <InlineBanner tone="danger" message={edErr} /> : null}

        <ActionChip
          testID="patent-edit-app-submit"
          label={edSaving ? "Saving..." : "Save correction"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={edSaving}
          onPress={() => void submitEditApp()}
        />
      </SheetModal>

      {/* Add Priority Modal */}
      <SheetModal
        testID="patent-add-priority-modal"
        visible={addPrioOpen}
        title="Add priority claim"
        subtitle="Link to an earlier parent application in this family"
        closeDisabled={prioSaving}
        onClose={() => setAddPrioOpen(false)}
      >
        {siblingApps.length === 0 ? (
          <InlineBanner
            tone="warning"
            message="No sibling applications exist in this family yet. Create the parent application first."
          />
        ) : (
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Parent application *</Text>
            {siblingApps.map((sib) => {
              const selected = prioParentId === sib.id;
              return (
                <Pressable
                  key={sib.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  disabled={prioSaving}
                  onPress={() => setPrioParentId(sib.id)}
                  style={{
                    minHeight: target,
                    paddingVertical: 10,
                    paddingHorizontal: 12,
                    borderRadius: radii.md,
                    borderWidth: 1,
                    borderColor: selected ? colors.brand : colors.line,
                    backgroundColor: selected ? colors.tonal : colors.surface,
                    gap: 2,
                  }}
                >
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 13.5 }}>
                    {sib.facts.title}
                  </Text>
                  <Text style={styles.muted}>
                    {formatEnumLabel(sib.facts.application_kind)} · {sib.facts.jurisdiction} · {sib.facts.office}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Relation kind *</Text>
          <FilterChipRow<PatentPriorityKind>
            value={prioKind}
            onChange={setPrioKind}
            disabled={prioSaving}
            options={PATENT_PRIORITY_KINDS.map((k) => ({
              value: k,
              label: formatEnumLabel(k),
            }))}
          />
        </View>

        <View style={{ gap: 6 }}>
          <FocusedInput
            testID="patent-prio-date"
            label="Priority date (YYYY-MM-DD) *"
            value={prioDate}
            onChangeText={setPrioDate}
            placeholder="YYYY-MM-DD"
          />
          <NativeDatePicker
            label="Pick priority date"
            value={isValidIsoDate(prioDate) ? prioDate : null}
            onChange={setPrioDate}
            disabled={prioSaving}
          />
        </View>

        <PatentSourcePinSelector
          options={prioSourceOptions}
          selectedKey={prioSourceKey}
          onSelect={setPrioSourceKey}
          loading={prioDocsLoading}
          disabled={prioSaving}
          onGoToDocuments={() => {
            setAddPrioOpen(false);
            setTab("documents");
          }}
        />

        <FocusedInput
          testID="patent-prio-reason"
          label="Audit reason * (min 8 characters)"
          value={prioReason}
          onChangeText={setPrioReason}
          placeholder="e.g. Priority claimed from Indian provisional filing"
          multiline
          numberOfLines={2}
        />

        {prioErr ? <InlineBanner tone="danger" message={prioErr} /> : null}

        <ActionChip
          testID="patent-prio-submit"
          label={prioSaving ? "Recording..." : "Save priority claim"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={prioSaving || siblingApps.length === 0 || prioSourceOptions.length === 0}
          onPress={() => void submitPriority()}
        />
      </SheetModal>

      {/* Prosecution Event Preview & Record Modal */}
      <SheetModal
        testID="patent-prosecution-modal"
        visible={prosOpen}
        title="Record prosecution event"
        subtitle="Preview phase transition before recording"
        closeDisabled={evBusy}
        onClose={() => setProsOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Event kind *</Text>
          <FilterChipRow<PatentEventKind>
            value={evKind}
            onChange={(val) => {
              setEvKind(val);
              setEvPreview(null);
            }}
            disabled={evBusy}
            options={PATENT_EVENT_KINDS.map((k) => ({
              value: k,
              label: formatEnumLabel(k),
            }))}
          />
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="patent-pros-received"
              label="Received date *"
              value={evReceived}
              onChangeText={(v) => {
                setEvReceived(v);
                setEvPreview(null);
              }}
              placeholder="YYYY-MM-DD"
            />
          </View>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="patent-pros-effective"
              label="Effective date *"
              value={evEffective}
              onChangeText={(v) => {
                setEvEffective(v);
                setEvPreview(null);
              }}
              placeholder="YYYY-MM-DD"
            />
          </View>
        </View>

        <PatentSourcePinSelector
          options={evSourceOptions}
          selectedKey={evSourceKey}
          onSelect={(k) => {
            setEvSourceKey(k);
            setEvPreview(null);
          }}
          loading={evDocsLoading}
          disabled={evBusy}
          onGoToDocuments={() => {
            setProsOpen(false);
            setTab("documents");
          }}
        />

        <FocusedInput
          testID="patent-pros-reason"
          label="Audit reason * (min 8 characters)"
          value={evReason}
          onChangeText={(v) => {
            setEvReason(v);
            setEvPreview(null);
          }}
          placeholder="e.g. First Examination Report issued by Chennai Patent Office"
          multiline
          numberOfLines={2}
        />

        <FocusedInput
          label="Exceptional transition reason (if out-of-order)"
          value={evExceptionalReason}
          onChangeText={(v) => {
            setEvExceptionalReason(v);
            setEvPreview(null);
          }}
          placeholder="Optional unless jumping phases"
        />

        {evPreview ? (
          <SurfaceCard accentColor={evPreview.backdated ? colors.warning : colors.success}>
            <Fact
              label="Phase transition"
              value={`${formatEnumLabel(evPreview.current_phase)} → ${formatEnumLabel(evPreview.proposed_phase)}`}
            />
            {evPreview.backdated ? (
              <InlineBanner
                tone="warning"
                message="This event is backdated relative to the latest recorded prosecution event."
              />
            ) : null}
            {evPreview.required_acknowledgements.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Required acknowledgements</Text>
                {evPreview.required_acknowledgements.map((code) => {
                  const checked = evAcks.includes(code);
                  return (
                    <Pressable
                      key={code}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      onPress={() =>
                        setEvAcks((prev) =>
                          prev.includes(code)
                            ? prev.filter((c) => c !== code)
                            : [...prev, code],
                        )
                      }
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        minHeight: target,
                        paddingHorizontal: 10,
                        borderRadius: radii.md,
                        borderWidth: 1,
                        borderColor: checked ? colors.brand : colors.line,
                        backgroundColor: checked ? colors.tonal : colors.surface,
                      }}
                    >
                      <ChamberIcon
                        name={checked ? "checkbox" : "checkbox-outline"}
                        size={18}
                        color={checked ? colors.brand : colors.muted}
                      />
                      <Text style={styles.body}>{formatEnumLabel(code)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </SurfaceCard>
        ) : null}

        {evErr ? <InlineBanner tone="danger" message={evErr} /> : null}

        {!evPreview ? (
          <ActionChip
            testID="patent-pros-preview-btn"
            label={evBusy ? "Previewing..." : "Preview transition"}
            icon="eye-outline"
            variant="secondary"
            fullWidth
            disabled={evBusy || evSourceOptions.length === 0}
            onPress={() => void previewProsecution()}
          />
        ) : (
          <ActionChip
            testID="patent-pros-commit-btn"
            label={evBusy ? "Recording..." : "Confirm & record event"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={evBusy}
            onPress={() => void commitProsecution()}
          />
        )}
      </SheetModal>

      {/* Pre-grant Opposition Proceeding Modal */}
      <SheetModal
        testID="patent-proceeding-modal"
        visible={procOpen}
        title="New pre-grant opposition"
        subtitle="Record an opposition proceeding against this patent application"
        closeDisabled={prBusy}
        onClose={() => setProcOpen(false)}
      >
        <FocusedInput
          testID="patent-proc-title"
          label="Proceeding title *"
          value={prTitle}
          onChangeText={setPrTitle}
          placeholder="e.g. Pre-grant representation u/s 25(1)"
        />
        <FocusedInput
          testID="patent-proc-counterparty"
          label="Counterparty *"
          value={prCounterparty}
          onChangeText={setPrCounterparty}
          placeholder="e.g. Rival Systems Pvt. Ltd."
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Our side *</Text>
          <FilterChipRow<"applicant" | "opponent">
            value={prSide}
            onChange={setPrSide}
            disabled={prBusy}
            options={[
              { value: "applicant", label: "Applicant" },
              { value: "opponent", label: "Opponent" },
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
          <Text style={[styles.body, { flex: 1 }]}>Proceeding number pending allocation</Text>
          <Switch
            accessibilityLabel="Proceeding number pending allocation"
            accessibilityState={{ checked: prPending }}
            value={prPending}
            onValueChange={setPrPending}
            disabled={prBusy}
          />
        </View>
        {!prPending ? (
          <FocusedInput
            testID="patent-proc-number"
            label="Proceeding number *"
            value={prNumber}
            onChangeText={setPrNumber}
            placeholder="e.g. PGO-2026-0041"
          />
        ) : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FocusedInput
              label="Received date *"
              value={prReceived}
              onChangeText={setPrReceived}
              placeholder="YYYY-MM-DD"
            />
          </View>
          <View style={{ flex: 1 }}>
            <FocusedInput
              label="Effective date *"
              value={prEffective}
              onChangeText={setPrEffective}
              placeholder="YYYY-MM-DD"
            />
          </View>
        </View>

        <PatentSourcePinSelector
          options={prSourceOptions}
          selectedKey={prSourceKey}
          onSelect={setPrSourceKey}
          loading={prDocsLoading}
          disabled={prBusy}
          onGoToDocuments={() => {
            setProcOpen(false);
            setTab("documents");
          }}
        />

        <FocusedInput
          testID="patent-proc-reason"
          label="Audit reason * (min 8 characters)"
          value={prReason}
          onChangeText={setPrReason}
          placeholder="e.g. Representation filed under Section 25(1) served via portal"
          multiline
          numberOfLines={2}
        />

        {prErr ? <InlineBanner tone="danger" message={prErr} /> : null}

        <ActionChip
          testID="patent-proc-submit"
          label={prBusy ? "Creating..." : "Record pre-grant opposition"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={prBusy || prSourceOptions.length === 0}
          onPress={() => void submitProceeding()}
        />
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// MAIN PATENT FAMILY DETAIL VIEW (MOB-011)
// ============================================================================
export function PatentDetailView({
  repo,
  familyId,
  initialFamily,
  capabilities,
  requestBytes,
  backHandler,
  onBack,
  onOpenLinkedDocket,
  onChanged,
}: {
  repo: ContractsIpOpsRepository;
  familyId: string;
  initialFamily?: PatentFamilyItem | null;
  capabilities?: string[];
  requestBytes?: RequestBytes;
  backHandler?: MutableRefObject<(() => boolean) | null>;
  onBack: () => void;
  onOpenLinkedDocket?: (docketId: string) => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const canWrite = hasAnyCap(capabilities, ["ip:write", "matters:write"]);

  const [tab, setTab] = useState<
    "disclosure" | "applications" | "parties" | "documents" | "schedule" | "access"
  >("disclosure");
  const [family, setFamily] = useState<PatentFamilyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Applications list & detail sub-view
  const [appScope, setAppScope] = useState<"active" | "terminal" | "all">("active");
  const [apps, setApps] = useState<PatentApplicationDetail[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsErr, setAppsErr] = useState<string | null>(null);
  const [createAppOpen, setCreateAppOpen] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [selectedAppSnapshot, setSelectedAppSnapshot] =
    useState<PatentApplicationDetail | null>(null);

  // Edit disclosure modal
  const [editOpen, setEditOpen] = useState(false);
  const [edTitle, setEdTitle] = useState("");
  const [edDate, setEdDate] = useState("");
  const [edNarrative, setEdNarrative] = useState("");
  const [edReason, setEdReason] = useState("");
  const [edSaving, setEdSaving] = useState(false);
  const [edErr, setEdErr] = useState<string | null>(null);

  // Wire back handler cleanly for nested application detail and family detail
  useEffect(() => {
    if (!backHandler) return undefined;
    const handleBack = () => {
      if (selectedAppId) {
        setSelectedAppId(null);
        setSelectedAppSnapshot(null);
        return true;
      }
      onBack();
      return true;
    };
    backHandler.current = handleBack;
    return () => {
      if (backHandler.current === handleBack) backHandler.current = null;
    };
  }, [backHandler, selectedAppId, onBack]);

  const loadFamily = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErr(null);
      try {
        const res = await repo.getPatentFamily(familyId, signal);
        if (!signal?.aborted) setFamily(res);
      } catch (e) {
        if (!signal?.aborted) {
          setErr(mutationFailureMessage(e, "Could not load patent family."));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [repo, familyId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadFamily(ctrl.signal);
    return () => ctrl.abort();
  }, [loadFamily]);

  const loadApps = useCallback(
    async (signal?: AbortSignal) => {
      setAppsLoading(true);
      setAppsErr(null);
      try {
        const res = await repo.listPatentApplications(
          familyId,
          appScope,
          undefined,
          null,
          signal,
        );
        if (!signal?.aborted) setApps(res.applications);
      } catch (e) {
        if (!signal?.aborted) {
          setAppsErr(mutationFailureMessage(e, "Could not load patent applications."));
        }
      } finally {
        if (!signal?.aborted) setAppsLoading(false);
      }
    },
    [repo, familyId, appScope],
  );

  useEffect(() => {
    if (tab !== "applications") return;
    const ctrl = new AbortController();
    void loadApps(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, loadApps]);

  const displayTitle = family?.facts.title ?? initialFamily?.title ?? "Patent family";
  const displayStatus = family?.lifecycle_status ?? initialFamily?.lifecycle_status ?? "ready";
  const displayDate = family?.facts.disclosure_date ?? initialFamily?.disclosure_date ?? "";
  const displayNarrative =
    family?.facts.disclosure_narrative ?? initialFamily?.disclosure_narrative ?? "";
  const docketId = family?.docket_id ?? initialFamily?.docket_id ?? "";
  const isActive =
    family !== null
      ? family.is_active
      : !["closed", "abandoned", "retired", "transferred"].includes(displayStatus);

  // If viewing a specific Patent Application sub-view, render it full screen
  if (selectedAppId) {
    return (
      <PatentApplicationDetailView
        repo={repo}
        familyId={familyId}
        familyDocketId={docketId || null}
        appId={selectedAppId}
        initialApp={selectedAppSnapshot}
        capabilities={capabilities}
        requestBytes={requestBytes}
        onBack={() => {
          setSelectedAppId(null);
          setSelectedAppSnapshot(null);
          void loadApps();
        }}
        onChanged={() => {
          void loadFamily();
          void loadApps();
          onChanged?.();
        }}
      />
    );
  }

  const openEditDisclosure = () => {
    if (!family) return;
    setEdTitle(family.facts.title);
    setEdDate(family.facts.disclosure_date);
    setEdNarrative(family.facts.disclosure_narrative);
    setEdReason("");
    setEdErr(null);
    setEditOpen(true);
  };

  const submitEditDisclosure = async () => {
    if (!family || edSaving) return;
    setEdErr(null);
    if (edTitle.trim().length < 2) {
      setEdErr("Enter an invention title (at least 2 characters).");
      return;
    }
    if (!isValidIsoDate(edDate)) {
      setEdErr("Disclosure date must be in YYYY-MM-DD format.");
      return;
    }
    if (edNarrative.trim().length < 5) {
      setEdErr("Enter a disclosure narrative (at least 5 characters).");
      return;
    }
    if (edReason.trim().length < 8) {
      setEdErr("Provide a correction reason of at least 8 characters.");
      return;
    }
    setEdSaving(true);
    try {
      const updated = await repo.correctPatentFamily(family.id, {
        expected_version: family.version,
        expected_lifecycle_version: family.lifecycle_version,
        reason: edReason.trim(),
        facts: {
          title: edTitle.trim(),
          client_id: family.facts.client_id,
          disclosure_date: edDate.trim(),
          disclosure_narrative: edNarrative.trim(),
          confidentiality: "restricted",
          source: family.facts.source,
        },
      });
      setFamily(updated);
      setEditOpen(false);
      toast.show("Patent disclosure updated.", "success");
      onChanged?.();
    } catch (e) {
      setEdErr(mutationFailureMessage(e, "Could not update patent disclosure."));
    } finally {
      setEdSaving(false);
    }
  };

  return (
    <ScrollView
      testID="patent-family-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            void loadFamily();
            if (tab === "applications") void loadApps();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <ActionChip
        testID="patent-family-back"
        label="Back to patents"
        icon="arrow-back-outline"
        variant="outline"
        onPress={onBack}
      />

      {loading && !family && !initialFamily ? (
        <SkeletonRows count={4} />
      ) : (
        <>
          <RegisterHeader
            eyebrow="Patent Family"
            title={displayTitle}
            editorial
            subtitle={
              displayDate ? `Disclosed ${formatShortDate(displayDate)}` : undefined
            }
          />

          <View style={styles.row}>
            <StatusMarker status={displayStatus} label={formatEnumLabel(displayStatus)} />
            <StatusMarker status="restricted" label="Restricted" />
            {family ? <StatusMarker status="info" label={`v${family.version}`} /> : null}
          </View>

          {err && !family ? (
            <InlineBanner
              tone="warning"
              message={err}
              actionLabel="Retry"
              onAction={() => void loadFamily()}
            />
          ) : null}

          <HorizontalTabStrip
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "disclosure", label: "Disclosure" },
              { value: "applications", label: "Applications" },
              { value: "parties", label: "Parties" },
              { value: "documents", label: "Documents" },
              { value: "schedule", label: "Hearings & Deadlines" },
              { value: "access", label: "Access & Lifecycle" },
            ]}
          />

          {tab === "disclosure" ? (
            <View style={{ gap: 12 }}>
              <SurfaceCard accentColor={colors.brand}>
                <Fact label="Invention title" value={displayTitle} />
                <Fact
                  label="Disclosure date"
                  value={displayDate ? formatShortDate(displayDate) : null}
                  mono
                />
                <Fact label="Confidentiality" value="Restricted" />
                <Fact
                  label="Invention disclosure"
                  value={displayNarrative || "No disclosure narrative recorded."}
                />
                {family?.updated_at ? (
                  <Fact
                    label="Last updated"
                    value={formatShortDateTime(family.updated_at)}
                    mono
                  />
                ) : null}
              </SurfaceCard>

              <View style={{ gap: 8 }}>
                {canWrite && isActive && family ? (
                  <ActionChip
                    testID="patent-edit-disclosure-btn"
                    label="Edit disclosure"
                    icon="create-outline"
                    variant="primary"
                    fullWidth
                    onPress={openEditDisclosure}
                  />
                ) : null}
                {docketId && onOpenLinkedDocket ? (
                  <ActionChip
                    testID="patent-open-linked-docket-btn"
                    label="Open linked IP docket"
                    icon="open-outline"
                    variant="outline"
                    fullWidth
                    onPress={() => onOpenLinkedDocket(docketId)}
                  />
                ) : null}
              </View>
            </View>
          ) : tab === "applications" ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <FilterChipRow<"active" | "terminal" | "all">
                  value={appScope}
                  onChange={setAppScope}
                  options={[
                    { value: "active", label: "Active" },
                    { value: "terminal", label: "Terminal" },
                    { value: "all", label: "All" },
                  ]}
                />
                {canWrite && isActive && family ? (
                  <ActionChip
                    testID="patent-new-app-btn"
                    label="New application"
                    icon="add-outline"
                    variant="primary"
                    onPress={() => setCreateAppOpen(true)}
                  />
                ) : null}
              </View>

              {appsLoading ? (
                <SkeletonRows count={3} />
              ) : appsErr ? (
                <InlineBanner
                  tone="danger"
                  message={appsErr}
                  actionLabel="Retry"
                  onAction={() => void loadApps()}
                />
              ) : apps.length === 0 ? (
                <Empty
                  icon="document-text-outline"
                  title="No patent applications"
                  message="Create a provisional, complete, convention, PCT, or national phase application under this family."
                />
              ) : (
                apps.map((a) => (
                  <SurfaceCard
                    key={a.id}
                    testID={`patent-app-row-${a.id}`}
                    accentColor={colors.brand}
                    onPress={() => {
                      setSelectedAppId(a.id);
                      setSelectedAppSnapshot(a);
                    }}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                        {a.facts.title}
                      </Text>
                      <StatusMarker
                        status={a.prosecution_phase}
                        label={formatEnumLabel(a.prosecution_phase)}
                      />
                    </View>
                    <Text style={styles.mono}>
                      {[
                        formatEnumLabel(a.facts.application_kind),
                        a.facts.jurisdiction,
                        a.facts.office,
                        a.facts.filing_date ? `Filed ${formatShortDate(a.facts.filing_date)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    <Text style={styles.muted}>
                      {a.facts.identifiers.length > 0
                        ? a.facts.identifiers.map((i) => i.raw_value).join(", ")
                        : a.facts.source_pending_identifier_allocation
                          ? "Identifier pending allocation"
                          : "No identifier recorded"}
                    </Text>
                  </SurfaceCard>
                ))
              )}
            </View>
          ) : tab === "parties" ? (
            docketId ? (
              <PatentPartiesPanel
                repo={repo}
                docketId={docketId}
                expectedVersion={family?.version ?? 1}
                expectedLifecycleVersion={family?.lifecycle_version ?? 1}
                canWrite={canWrite}
                isActive={isActive}
                onGoToDocuments={() => setTab("documents")}
                onChanged={() => {
                  void loadFamily();
                  onChanged?.();
                }}
              />
            ) : (
              <Empty
                icon="people-outline"
                title="Family docket unavailable"
                message="Wait for the patent family record to finish loading."
              />
            )
          ) : tab === "documents" ? (
            docketId ? (
              <IpDocumentsSection
                repo={repo}
                docketId={docketId}
                assetType="Patent"
                markHint={displayTitle}
                jurisdictionHint="IN"
                requestBytes={requestBytes}
                canWrite={canWrite}
                isActive={isActive}
                onChanged={onChanged}
              />
            ) : (
              <Empty
                icon="document-outline"
                title="Documents unavailable"
                message="Family docket identifier is required to manage documents."
              />
            )
          ) : tab === "schedule" ? (
            docketId ? (
              <IpHearingsAndDeadlinesSection
                repo={repo}
                docketId={docketId}
                canWrite={canWrite}
                isActive={isActive}
                showRenewals={false}
                onDocketChanged={onChanged}
              />
            ) : (
              <Empty
                icon="calendar-outline"
                title="Schedule unavailable"
                message="Family docket identifier is required to manage hearings and deadlines."
              />
            )
          ) : docketId ? (
            <View style={{ gap: 16 }}>
              <IpAccessAndLinksSection
                repo={repo}
                docketId={docketId}
                docketUpdatedAt={family?.updated_at ?? ""}
                canWrite={canWrite}
                isActive={isActive}
                showEvidence={false}
                onDocketChanged={() => {
                  void loadFamily();
                  onChanged?.();
                }}
              />
              <IpLifecycleSection
                repo={repo}
                docketId={docketId}
                currentStatus={displayStatus}
                lifecycleVersion={family?.lifecycle_version ?? 1}
                isActive={isActive}
                canWrite={canWrite}
                onTransitioned={() => {
                  void loadFamily();
                  onChanged?.();
                }}
              />
            </View>
          ) : (
            <Empty
              icon="lock-closed-outline"
              title="Access & lifecycle unavailable"
              message="Family docket identifier is required to manage access controls."
            />
          )}
        </>
      )}

      {/* Edit Family Disclosure Modal */}
      <SheetModal
        testID="patent-edit-disclosure-modal"
        visible={editOpen}
        title="Edit patent disclosure"
        subtitle="Creates a new audited version of the invention disclosure"
        closeDisabled={edSaving}
        onClose={() => setEditOpen(false)}
      >
        <FocusedInput
          testID="patent-edit-title"
          label="Invention title *"
          value={edTitle}
          onChangeText={setEdTitle}
          placeholder="Invention title"
        />
        <View style={{ gap: 6 }}>
          <FocusedInput
            testID="patent-edit-date"
            label="Disclosure date (YYYY-MM-DD) *"
            value={edDate}
            onChangeText={setEdDate}
            placeholder="YYYY-MM-DD"
          />
          <NativeDatePicker
            label="Pick disclosure date"
            value={isValidIsoDate(edDate) ? edDate : null}
            onChange={setEdDate}
            disabled={edSaving}
          />
        </View>
        <FocusedInput
          testID="patent-edit-narrative"
          label="Invention disclosure narrative *"
          value={edNarrative}
          onChangeText={setEdNarrative}
          multiline
          numberOfLines={4}
        />
        <FocusedInput
          testID="patent-edit-reason"
          label="Reason for correction * (min 8 characters)"
          value={edReason}
          onChangeText={setEdReason}
          placeholder="e.g. Clarified embodiment details after inventor review"
          multiline
          numberOfLines={2}
        />
        {edErr ? <InlineBanner tone="danger" message={edErr} /> : null}
        <ActionChip
          testID="patent-edit-submit"
          label={edSaving ? "Saving..." : "Save disclosure correction"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={edSaving}
          onPress={() => void submitEditDisclosure()}
        />
      </SheetModal>

      {/* Create Patent Application Modal */}
      {family ? (
        <CreatePatentApplicationModal
          visible={createAppOpen}
          repo={repo}
          family={family}
          onClose={() => setCreateAppOpen(false)}
          onOpenDocuments={() => {
            setCreateAppOpen(false);
            setTab("documents");
          }}
          onCreated={(createdApp) => {
            void loadApps();
            setSelectedAppId(createdApp.id);
            setSelectedAppSnapshot(createdApp);
            onChanged?.();
          }}
        />
      ) : null}
    </ScrollView>
  );
}
