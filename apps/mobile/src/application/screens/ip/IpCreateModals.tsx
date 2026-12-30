import React, { useEffect, useRef, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  ActionChip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  useToast,
} from "../../../components/BoundRegister";
import { NativeDatePicker } from "../../../components/NativeDatePicker";
import { colors, fonts, radii, styles, target } from "../../../components/theme";
import { dateOnly, localDay } from "../../../domain/contracts";
import {
  PATENT_APPLICATION_KINDS,
  TRADEMARK_FILING_PHASES,
  TRADEMARK_MARK_KINDS,
  extractIpDuplicateConflict,
  generateIpIdempotencyKey,
  type ContractsIpOpsRepository,
  type IpDocumentRecord,
  type IpDuplicateConflict,
  type IpNiceClassCatalogue,
  type PatentApplicationDetail,
  type PatentApplicationKind,
  type PatentDocumentSourcePin,
  type PatentFamilyDetail,
  type PatentIdentifierFact,
  type TrademarkFilingPhase,
  type TrademarkMarkKind,
} from "../../../domain/contracts-ip-ops";
import { mutationFailureMessage } from "../../../domain/repository";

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

type TmClassDraft = {
  key: number;
  classNumber: string;
  specification: string;
};

type PatentIdentifierDraft = {
  key: number;
  kind: "application" | "publication" | "grant";
  rawValue: string;
};

type DocSourceOption = {
  key: string;
  label: string;
  subtitle: string;
  pin: PatentDocumentSourcePin;
};

export function collectPatentDocumentSourceOptions(
  docs: IpDocumentRecord[],
): DocSourceOption[] {
  const out: DocSourceOption[] = [];
  for (const doc of docs) {
    if (doc.retirement || doc.read_only_reason === "retired") continue;
    for (const ver of doc.versions) {
      if (!ver.id || !ver.sha256_hex || !/^[a-f0-9]{64}$/i.test(ver.sha256_hex)) {
        continue;
      }
      out.push({
        key: `${doc.id}:${ver.id}`,
        label: `${doc.title} (v${ver.version})`,
        subtitle: `${doc.taxonomy_label} · ${ver.display_name}`,
        pin: {
          kind: "document_version",
          document_id: doc.id,
          document_version_id: ver.id,
          content_sha256: ver.sha256_hex.toLowerCase(),
        },
      });
    }
  }
  return out;
}

// ============================================================================
// CREATE TRADEMARK APPLICATION MODAL (MOB-012)
// ============================================================================
export function CreateTrademarkModal({
  visible,
  repo,
  onClose,
  onCreated,
}: {
  visible: boolean;
  repo: ContractsIpOpsRepository;
  onClose: () => void;
  onCreated: (docketId: string) => void;
}) {
  const toast = useToast();
  const nextRowKeyRef = useRef(2);
  const submittingRef = useRef(false);

  const [catalogue, setCatalogue] = useState<IpNiceClassCatalogue | null>(null);
  const [catalogueErr, setCatalogueErr] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [markText, setMarkText] = useState("");
  const [markKind, setMarkKind] = useState<TrademarkMarkKind>("word");
  const [classRows, setClassRows] = useState<TmClassDraft[]>([
    { key: 1, classNumber: "9", specification: "" },
  ]);
  const [nicePickerRowKey, setNicePickerRowKey] = useState<number | null>(null);
  const [applicantName, setApplicantName] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [filingPhase, setFilingPhase] = useState<TrademarkFilingPhase>("draft");
  const [pendingAllocation, setPendingAllocation] = useState(true);
  const [appNumber, setAppNumber] = useState("");
  const [identifierSource, setIdentifierSource] = useState("Manual intake");
  const [identifierEffectiveFrom, setIdentifierEffectiveFrom] = useState(localDay());
  const [matterId, setMatterId] = useState<string | null>(null);
  const [matterLabel, setMatterLabel] = useState<string | null>(null);
  const [matterPickerOpen, setMatterPickerOpen] = useState(false);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [jurisdiction, setJurisdiction] = useState("IN");
  const [office, setOffice] = useState("IP India");
  const [restricted, setRestricted] = useState(false);

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [duplicateConflict, setDuplicateConflict] =
    useState<IpDuplicateConflict | null>(null);

  useEffect(() => {
    if (!visible) return;
    setTitle("");
    setMarkText("");
    setMarkKind("word");
    setClassRows([{ key: 1, classNumber: "9", specification: "" }]);
    nextRowKeyRef.current = 2;
    setNicePickerRowKey(null);
    setApplicantName("");
    setEvidenceRef("");
    setFilingPhase("draft");
    setPendingAllocation(true);
    setAppNumber("");
    setIdentifierSource("Manual intake");
    setIdentifierEffectiveFrom(localDay());
    setMatterId(null);
    setMatterLabel(null);
    setMatterPickerOpen(false);
    setAdvancedOpen(false);
    setJurisdiction("IN");
    setOffice("IP India");
    setRestricted(false);
    setErr(null);
    setDuplicateConflict(null);

    const ctrl = new AbortController();
    setCatalogueErr(null);
    void repo
      .getNiceClasses(undefined, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted && res.classes.length > 0) {
          setCatalogue(res);
        }
      })
      .catch((loadErr) => {
        if (!ctrl.signal.aborted) {
          setCatalogueErr(
            mutationFailureMessage(
              loadErr,
              "Nice class catalogue could not be loaded; enter class numbers 1–45 directly.",
            ),
          );
        }
      });
    return () => ctrl.abort();
  }, [visible, repo]);

  const clearConflict = () => {
    if (duplicateConflict) setDuplicateConflict(null);
  };

  const validateAndBuildClasses = (): {
    rows?: Array<{ class_number: number; specification: string; nice_edition?: string }>;
    error?: string;
  } => {
    if (classRows.length === 0) {
      return { error: "Add at least one Nice class." };
    }
    const seen = new Set<number>();
    const parsed: Array<{
      class_number: number;
      specification: string;
      nice_edition?: string;
    }> = [];
    for (let i = 0; i < classRows.length; i += 1) {
      const row = classRows[i];
      const num = Number.parseInt(row.classNumber.trim(), 10);
      if (!Number.isInteger(num) || num < 1 || num > 45) {
        return { error: `Class row ${i + 1}: enter a Nice class between 1 and 45.` };
      }
      if (seen.has(num)) {
        return {
          error: `Class row ${i + 1}: Nice class ${num} is duplicated. List each class once.`,
        };
      }
      seen.add(num);
      const spec = row.specification.trim();
      if (spec.length < 3) {
        return {
          error: `Class row ${i + 1}: describe goods or services for Class ${num} (at least 3 characters).`,
        };
      }
      parsed.push({
        class_number: num,
        specification: spec,
        ...(catalogue?.edition ? { nice_edition: catalogue.edition } : {}),
      });
    }
    return { rows: parsed };
  };

  const submit = async (confirmDuplicate: boolean) => {
    if (saving || submittingRef.current) return;
    setErr(null);
    const trimmedTitle = title.trim();
    const trimmedMark = markText.trim();
    const trimmedApplicant = applicantName.trim();
    const trimmedEvidence = evidenceRef.trim();
    const trimmedJurisdiction = jurisdiction.trim().toUpperCase();
    const trimmedOffice = office.trim();

    if (trimmedTitle.length < 2) {
      setErr("Enter a docket title (at least 2 characters).");
      return;
    }
    if (trimmedMark.length < 2) {
      setErr("Enter the word mark or mark name (at least 2 characters).");
      return;
    }
    if (trimmedApplicant.length < 2) {
      setErr("Enter the applicant name (at least 2 characters).");
      return;
    }
    if (trimmedEvidence.length < 2) {
      setErr("Enter a representation evidence reference (for example, TM-A specimen PDF).");
      return;
    }
    if (trimmedJurisdiction.length < 2 || trimmedOffice.length < 2) {
      setErr("Enter a valid jurisdiction code and registry office.");
      return;
    }

    const classCheck = validateAndBuildClasses();
    if (classCheck.error || !classCheck.rows) {
      setErr(classCheck.error ?? "Check Nice classes.");
      return;
    }

    const trimmedAppNum = appNumber.trim();
    if (!pendingAllocation && trimmedAppNum) {
      if (!isValidIsoDate(identifierEffectiveFrom)) {
        setErr("Enter a valid identifier effective date (YYYY-MM-DD).");
        return;
      }
      if (identifierSource.trim().length < 2) {
        setErr("Enter an identifier source when supplying an application number.");
        return;
      }
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const created = await repo.createManualTrademark({
        title: trimmedTitle,
        matter_id: matterId,
        restricted,
        asset_title: trimmedMark,
        jurisdiction: trimmedJurisdiction,
        office: trimmedOffice,
        filing_phase: filingPhase,
        source_pending_identifier_allocation: pendingAllocation || !trimmedAppNum,
        application_number:
          !pendingAllocation && trimmedAppNum
            ? {
                raw_value: trimmedAppNum,
                source: identifierSource.trim(),
                effective_from: identifierEffectiveFrom.trim(),
                is_primary: true,
              }
            : null,
        mark_kind: markKind,
        mark_text: trimmedMark,
        classes: classCheck.rows,
        nice_edition: catalogue?.edition,
        applicant_name: trimmedApplicant,
        evidence_reference: trimmedEvidence,
        confirm_duplicate: confirmDuplicate,
      });
      setDuplicateConflict(null);
      toast.show(`Trademark "${trimmedMark}" created.`, "success");
      onCreated(created.docket.id);
      onClose();
    } catch (submitErr) {
      const dup = extractIpDuplicateConflict(submitErr);
      if (dup) {
        setDuplicateConflict(dup);
        setErr(null);
      } else {
        setErr(mutationFailureMessage(submitErr, "Could not create trademark application."));
      }
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="ip-create-trademark-modal"
      visible={visible}
      title="New trademark application"
      subtitle={
        catalogue?.edition
          ? `Manual TM-A intake · Nice ${catalogue.edition}`
          : "Manual TM-A trademark docket intake"
      }
      closeDisabled={saving}
      onClose={onClose}
    >
      {matterPickerOpen ? (
        <InlineRecordPicker
          testID="ip-tm-matter-picker"
          title="Link a Matter (optional)"
          subtitle="Select an existing matter to associate with this trademark"
          searchPlaceholder="Search matter title or code..."
          selectedId={matterId}
          selectedLabel={matterLabel}
          allowClear
          clearLabel="No Matter"
          loadPage={async (query, cursor, signal) => {
            const page = await repo.listIpMatters(query || undefined, cursor ?? null, signal);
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
            setMatterId(opt.id);
            setMatterLabel(opt.title);
            clearConflict();
          }}
          onClear={() => {
            setMatterId(null);
            setMatterLabel(null);
          }}
          onClose={() => setMatterPickerOpen(false)}
        />
      ) : nicePickerRowKey !== null && catalogue ? (
        <InlineRecordPicker
          testID="ip-tm-nice-picker"
          title={`Choose Nice class (${catalogue.edition})`}
          subtitle="Official WIPO Nice Classification (Classes 1–45)"
          searchPlaceholder="Search class number or goods/services..."
          loadPage={async (query) => {
            const needle = query.trim().toLowerCase();
            const filtered = catalogue.classes.filter((cls) => {
              if (!needle) return true;
              return (
                String(cls.number).includes(needle) ||
                cls.heading.toLowerCase().includes(needle) ||
                cls.kind.toLowerCase().includes(needle)
              );
            });
            return {
              items: filtered.map((cls) => ({
                id: String(cls.number),
                title: `Class ${cls.number} (${formatEnumLabel(cls.kind)})`,
                subtitle: cls.heading,
              })),
              nextCursor: null,
            };
          }}
          onSelect={(opt) => {
            const targetKey = nicePickerRowKey;
            setClassRows((prev) =>
              prev.map((row) =>
                row.key === targetKey
                  ? {
                      ...row,
                      classNumber: opt.id,
                      specification: row.specification.trim()
                        ? row.specification
                        : opt.subtitle ?? "",
                    }
                  : row,
              ),
            );
            clearConflict();
            setNicePickerRowKey(null);
          }}
          onClose={() => setNicePickerRowKey(null)}
        />
      ) : (
        <>
          {catalogueErr ? <InlineBanner tone="info" message={catalogueErr} /> : null}

          <FocusedInput
            testID="ip-create-tm-title"
            label="Docket title *"
            value={title}
            onChangeText={(v) => {
              setTitle(v);
              clearConflict();
            }}
            placeholder="e.g. CaseOps Wordmark — India Filing"
          />

          <FocusedInput
            testID="ip-create-tm-mark"
            label="Word mark / mark name *"
            value={markText}
            onChangeText={(v) => {
              setMarkText(v);
              clearConflict();
            }}
            placeholder="e.g. CASEOPS"
          />

          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Mark kind *</Text>
            <FilterChipRow<TrademarkMarkKind>
              testID="ip-create-tm-mark-kind"
              value={markKind}
              onChange={(next) => {
                setMarkKind(next);
                clearConflict();
              }}
              disabled={saving}
              options={TRADEMARK_MARK_KINDS.map((kind) => ({
                value: kind,
                label: formatEnumLabel(kind),
              }))}
            />
          </View>

          <View style={{ gap: 8 }}>
            <SectionRule
              title="Nice classes & specifications"
              count={classRows.length}
              icon="list-outline"
            />
            {classRows.map((row, idx) => {
              const matchedCls = catalogue?.classes.find(
                (c) => String(c.number) === row.classNumber.trim(),
              );
              return (
                <SurfaceCard key={row.key} testID={`ip-tm-class-row-${idx}`}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.sansSemiBold,
                        fontSize: 13.5,
                      }}
                    >
                      Class row {idx + 1}
                    </Text>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      {catalogue && catalogue.classes.length > 0 ? (
                        <ActionChip
                          testID={`ip-tm-pick-class-${idx}`}
                          label="Pick class"
                          icon="list-outline"
                          variant="secondary"
                          disabled={saving}
                          onPress={() => setNicePickerRowKey(row.key)}
                        />
                      ) : null}
                      {classRows.length > 1 ? (
                        <ActionChip
                          testID={`ip-tm-remove-class-${idx}`}
                          label="Remove"
                          icon="trash-outline"
                          variant="danger"
                          disabled={saving}
                          onPress={() => {
                            setClassRows((prev) => prev.filter((r) => r.key !== row.key));
                            clearConflict();
                          }}
                        />
                      ) : null}
                    </View>
                  </View>

                  <FocusedInput
                    testID={`ip-tm-class-num-${idx}`}
                    label="Class number (1–45) *"
                    value={row.classNumber}
                    onChangeText={(v) => {
                      setClassRows((prev) =>
                        prev.map((r) =>
                          r.key === row.key ? { ...r, classNumber: v.replace(/[^0-9]/g, "") } : r,
                        ),
                      );
                      clearConflict();
                    }}
                    keyboardType="number-pad"
                    placeholder="e.g. 42"
                    helper={matchedCls ? `${formatEnumLabel(matchedCls.kind)}: ${matchedCls.heading}` : undefined}
                  />

                  <FocusedInput
                    testID={`ip-tm-class-spec-${idx}`}
                    label="Goods / services specification *"
                    value={row.specification}
                    onChangeText={(v) => {
                      setClassRows((prev) =>
                        prev.map((r) => (r.key === row.key ? { ...r, specification: v } : r)),
                      );
                      clearConflict();
                    }}
                    placeholder="Describe goods or services covered in this class..."
                    multiline
                    numberOfLines={2}
                  />
                </SurfaceCard>
              );
            })}
            <ActionChip
              testID="ip-tm-add-class"
              label="Add Nice class"
              icon="add-outline"
              variant="outline"
              disabled={saving || classRows.length >= 45}
              onPress={() => {
                const key = nextRowKeyRef.current++;
                setClassRows((prev) => [
                  ...prev,
                  { key, classNumber: "", specification: "" },
                ]);
              }}
            />
          </View>

          <FocusedInput
            testID="ip-create-tm-applicant"
            label="Applicant name *"
            value={applicantName}
            onChangeText={(v) => {
              setApplicantName(v);
              clearConflict();
            }}
            placeholder="e.g. Acme Cloud Pvt. Ltd."
          />

          <FocusedInput
            testID="ip-create-tm-evidence"
            label="Representation evidence reference *"
            value={evidenceRef}
            onChangeText={(v) => {
              setEvidenceRef(v);
              clearConflict();
            }}
            placeholder="e.g. Brand specimen PDF / client instruction email"
          />

          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Filing phase *</Text>
            <FilterChipRow<TrademarkFilingPhase>
              testID="ip-create-tm-phase"
              value={filingPhase}
              onChange={(next) => {
                setFilingPhase(next);
                clearConflict();
              }}
              disabled={saving}
              options={TRADEMARK_FILING_PHASES.map((phase) => ({
                value: phase,
                label: formatEnumLabel(phase),
              }))}
            />
          </View>

          <SurfaceCard>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                minHeight: target,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.fieldLabel}>Application number pending allocation</Text>
                <Text style={styles.muted}>
                  Turn off if the registry has already issued an application number.
                </Text>
              </View>
              <Switch
                testID="ip-create-tm-pending-switch"
                accessibilityLabel="Application number pending allocation"
                accessibilityState={{ checked: pendingAllocation }}
                value={pendingAllocation}
                onValueChange={(next) => {
                  setPendingAllocation(next);
                  clearConflict();
                }}
                disabled={saving}
              />
            </View>

            {!pendingAllocation ? (
              <View style={{ gap: 10 }}>
                <FocusedInput
                  testID="ip-create-tm-app-number"
                  label="Application number"
                  value={appNumber}
                  onChangeText={(v) => {
                    setAppNumber(v);
                    clearConflict();
                  }}
                  placeholder="e.g. 6123456"
                />
                <FocusedInput
                  testID="ip-create-tm-id-source"
                  label="Number source"
                  value={identifierSource}
                  onChangeText={setIdentifierSource}
                  placeholder="e.g. IP India filing receipt"
                />
                <FocusedInput
                  testID="ip-create-tm-id-effective"
                  label="Effective date (YYYY-MM-DD)"
                  value={identifierEffectiveFrom}
                  onChangeText={setIdentifierEffectiveFrom}
                  placeholder="YYYY-MM-DD"
                />
              </View>
            ) : null}
          </SurfaceCard>

          <RecordPickerField
            testID="ip-create-tm-matter-field"
            label="Linked Matter (optional)"
            valueLabel={matterLabel}
            placeholder="No Matter (pre-engagement record)"
            onPress={() => setMatterPickerOpen(true)}
            onClear={
              matterId
                ? () => {
                    setMatterId(null);
                    setMatterLabel(null);
                  }
                : undefined
            }
            disabled={saving}
          />

          <Pressable
            testID="ip-create-tm-advanced-toggle"
            accessibilityRole="button"
            onPress={() => setAdvancedOpen((v) => !v)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: target,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: radii.md,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.paper,
            }}
          >
            <Text style={[styles.fieldLabel, { color: colors.brand }]}>
              Jurisdiction ({jurisdiction}), office ({office}) & access
            </Text>
            <Text style={styles.muted}>{advancedOpen ? "Hide" : "Edit"}</Text>
          </Pressable>

          {advancedOpen ? (
            <SurfaceCard>
              <FocusedInput
                testID="ip-create-tm-jurisdiction"
                label="Jurisdiction code *"
                value={jurisdiction}
                onChangeText={setJurisdiction}
                autoCapitalize="characters"
                placeholder="IN"
              />
              <FocusedInput
                testID="ip-create-tm-office"
                label="Registry office *"
                value={office}
                onChangeText={setOffice}
                placeholder="IP India"
              />
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  minHeight: target,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Restricted docket access</Text>
                  <Text style={styles.muted}>
                    Limit visibility to explicitly granted members and teams.
                  </Text>
                </View>
                <Switch
                  testID="ip-create-tm-restricted-switch"
                  accessibilityLabel="Restricted docket access"
                  accessibilityState={{ checked: restricted }}
                  value={restricted}
                  onValueChange={setRestricted}
                  disabled={saving}
                />
              </View>
            </SurfaceCard>
          ) : null}

          {duplicateConflict ? (
            <SurfaceCard testID="ip-create-tm-duplicate-card">
              <InlineBanner
                tone="warning"
                title="Possible duplicate trademark docket"
                message={duplicateConflict.message}
              />
              {duplicateConflict.matches.length > 0 ? (
                <View style={{ gap: 4 }}>
                  {duplicateConflict.matches.map((m, i) => (
                    <Text key={`${m.id ?? i}`} style={styles.body}>
                      • {m.title}
                      {m.identifier ? ` (${m.identifier})` : ""}
                    </Text>
                  ))}
                </View>
              ) : null}
              <ActionChip
                testID="ip-create-tm-confirm-duplicate"
                label={saving ? "Creating..." : "Create duplicate anyway"}
                icon="checkmark-outline"
                variant="danger"
                fullWidth
                disabled={saving}
                onPress={() => void submit(true)}
              />
            </SurfaceCard>
          ) : null}

          {err ? <InlineBanner tone="danger" message={err} /> : null}

          <ActionChip
            testID="ip-create-tm-submit"
            label={saving ? "Creating..." : "Create trademark"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={saving}
            onPress={() => void submit(false)}
          />
        </>
      )}
    </SheetModal>
  );
}

// ============================================================================
// CREATE PATENT FAMILY MODAL (MOB-012)
// ============================================================================
export function CreatePatentFamilyModal({
  visible,
  repo,
  onClose,
  onCreated,
}: {
  visible: boolean;
  repo: ContractsIpOpsRepository;
  onClose: () => void;
  onCreated: (family: PatentFamilyDetail) => void;
}) {
  const toast = useToast();
  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(generateIpIdempotencyKey());

  const [clientId, setClientId] = useState<string | null>(null);
  const [clientLabel, setClientLabel] = useState<string | null>(null);
  const [clientPickerOpen, setClientPickerOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [disclosureDate, setDisclosureDate] = useState(localDay());
  const [narrative, setNarrative] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    idempotencyKeyRef.current = generateIpIdempotencyKey();
    setClientId(null);
    setClientLabel(null);
    setClientPickerOpen(false);
    setTitle("");
    setDisclosureDate(localDay());
    setNarrative("");
    setErr(null);
  }, [visible]);

  const submit = async () => {
    if (saving || submittingRef.current) return;
    setErr(null);
    if (!clientId) {
      setErr("Select an active client for this invention disclosure.");
      return;
    }
    if (title.trim().length < 2) {
      setErr("Enter an invention title (at least 2 characters).");
      return;
    }
    if (!isValidIsoDate(disclosureDate)) {
      setErr("Enter a valid disclosure date in YYYY-MM-DD format.");
      return;
    }
    if (narrative.trim().length < 5) {
      setErr("Enter an invention disclosure narrative (at least 5 characters).");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const created = await repo.createPatentFamily(
        {
          title: title.trim(),
          client_id: clientId,
          disclosure_date: disclosureDate.trim(),
          disclosure_narrative: narrative.trim(),
          confidentiality: "restricted",
          source: null,
        },
        idempotencyKeyRef.current,
      );
      idempotencyKeyRef.current = generateIpIdempotencyKey();
      toast.show(`Patent family "${created.facts.title}" created.`, "success");
      onCreated(created);
      onClose();
    } catch (submitErr) {
      setErr(mutationFailureMessage(submitErr, "Could not create patent family."));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="ip-create-patent-family-modal"
      visible={visible}
      title="New patent family"
      subtitle="Create a restricted invention disclosure record"
      closeDisabled={saving}
      onClose={onClose}
    >
      {clientPickerOpen ? (
        <InlineRecordPicker
          testID="ip-pat-client-picker"
          title="Select client"
          subtitle="Active workspace clients"
          searchPlaceholder="Search client name..."
          selectedId={clientId}
          selectedLabel={clientLabel}
          loadPage={async (query, cursor, signal) => {
            const page = await repo.listIpActiveClients(
              query || undefined,
              cursor ?? null,
              signal,
            );
            return {
              items: page.clients.map((c) => ({
                id: c.id,
                title: c.name,
                subtitle: c.client_code ?? null,
                badgeStatus: c.status,
              })),
              nextCursor: page.next_cursor,
            };
          }}
          onSelect={(opt) => {
            setClientId(opt.id);
            setClientLabel(opt.title);
          }}
          onClose={() => setClientPickerOpen(false)}
        />
      ) : (
        <>
          <InlineBanner
            tone="accent"
            title="Restricted confidentiality"
            message="Patent invention disclosures are created with restricted access by default. Only explicitly granted members can view unpublished patent records."
          />

          <RecordPickerField
            testID="ip-create-pat-client-field"
            label="Client *"
            valueLabel={clientLabel}
            placeholder="Select client..."
            onPress={() => setClientPickerOpen(true)}
            disabled={saving}
          />

          <FocusedInput
            testID="ip-create-pat-title"
            label="Invention title *"
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Deterministic Legal Citation Graph Engine"
          />

          <View style={{ gap: 6 }}>
            <FocusedInput
              testID="ip-create-pat-date"
              label="Disclosure date (YYYY-MM-DD) *"
              value={disclosureDate}
              onChangeText={setDisclosureDate}
              placeholder="YYYY-MM-DD"
            />
            <NativeDatePicker
              testID="ip-create-pat-date-picker"
              label="Pick disclosure date"
              value={isValidIsoDate(disclosureDate) ? disclosureDate : null}
              onChange={setDisclosureDate}
              disabled={saving}
            />
          </View>

          <FocusedInput
            testID="ip-create-pat-narrative"
            label="Invention disclosure narrative *"
            value={narrative}
            onChangeText={setNarrative}
            placeholder="Describe the technical problem, novel mechanism, and key embodiments..."
            multiline
            numberOfLines={4}
          />

          {err ? <InlineBanner tone="danger" message={err} /> : null}

          <ActionChip
            testID="ip-create-pat-submit"
            label={saving ? "Creating..." : "Create patent family"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={saving}
            onPress={() => void submit()}
          />
        </>
      )}
    </SheetModal>
  );
}

// ============================================================================
// CREATE PATENT APPLICATION MODAL (MOB-012)
// ============================================================================
export function CreatePatentApplicationModal({
  visible,
  repo,
  family,
  onClose,
  onOpenDocuments,
  onCreated,
}: {
  visible: boolean;
  repo: ContractsIpOpsRepository;
  family: PatentFamilyDetail;
  onClose: () => void;
  onOpenDocuments?: () => void;
  onCreated: (app: PatentApplicationDetail) => void;
}) {
  const toast = useToast();
  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(generateIpIdempotencyKey());
  const nextIdKeyRef = useRef(2);

  const [title, setTitle] = useState(family.facts.title);
  const [kind, setKind] = useState<PatentApplicationKind>("provisional");
  const [jurisdiction, setJurisdiction] = useState("IN");
  const [office, setOffice] = useState("IP India");
  const [filingDate, setFilingDate] = useState("");
  const [publicationDate, setPublicationDate] = useState("");
  const [pendingAllocation, setPendingAllocation] = useState(true);
  const [identifiers, setIdentifiers] = useState<PatentIdentifierDraft[]>([]);

  const [sourceOptions, setSourceOptions] = useState<DocSourceOption[]>([]);
  const [selectedSourceKey, setSelectedSourceKey] = useState<string | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    idempotencyKeyRef.current = generateIpIdempotencyKey();
    setTitle(family.facts.title);
    setKind("provisional");
    setJurisdiction("IN");
    setOffice("IP India");
    setFilingDate("");
    setPublicationDate("");
    setPendingAllocation(true);
    setIdentifiers([]);
    setErr(null);

    if (!family.docket_id) {
      setSourceOptions([]);
      setSelectedSourceKey(null);
      return;
    }
    const ctrl = new AbortController();
    setDocsLoading(true);
    void repo
      .listIpDocuments(family.docket_id, false, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        const opts = collectPatentDocumentSourceOptions(res.items);
        setSourceOptions(opts);
        setSelectedSourceKey(opts[0]?.key ?? null);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setSourceOptions([]);
          setSelectedSourceKey(null);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setDocsLoading(false);
      });
    return () => ctrl.abort();
  }, [visible, family, repo]);

  const selectedSource =
    sourceOptions.find((o) => o.key === selectedSourceKey) ?? null;

  const submit = async () => {
    if (saving || submittingRef.current) return;
    setErr(null);
    if (title.trim().length < 2) {
      setErr("Enter an application title (at least 2 characters).");
      return;
    }
    const trimmedJur = jurisdiction.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(trimmedJur)) {
      setErr("Jurisdiction must be a 2-letter uppercase ISO/WIPO code (for example IN, US, EP, WO).");
      return;
    }
    if (office.trim().length < 2) {
      setErr("Enter a patent office (at least 2 characters).");
      return;
    }
    const fDate = filingDate.trim() || null;
    const pDate = publicationDate.trim() || null;
    if (fDate && !isValidIsoDate(fDate)) {
      setErr("Enter a valid filing date (YYYY-MM-DD).");
      return;
    }
    if (pDate && !isValidIsoDate(pDate)) {
      setErr("Enter a valid publication date (YYYY-MM-DD).");
      return;
    }
    if (fDate && pDate && pDate < fDate) {
      setErr("Publication date cannot be earlier than filing date.");
      return;
    }
    if (!selectedSource) {
      setErr(
        "Select a source document version from this family's uploaded IP documents before creating an application.",
      );
      return;
    }

    const builtIds: PatentIdentifierFact[] = [];
    for (const row of identifiers) {
      const val = row.rawValue.trim();
      if (!val) continue;
      if (pendingAllocation && row.kind === "application") {
        setErr(
          "An allocated application number cannot also be marked pending allocation.",
        );
        return;
      }
      builtIds.push({
        identifier_kind: row.kind,
        raw_value: val,
        source: selectedSource.pin,
      });
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const created = await repo.createPatentApplication(
        {
          family_id: family.id,
          expected_family_version: family.version,
          expected_family_lifecycle_version: family.lifecycle_version,
          facts: {
            title: title.trim(),
            application_kind: kind,
            jurisdiction: trimmedJur,
            office: office.trim(),
            filing_date: fDate,
            publication_date: pDate,
            identifiers: builtIds,
            source_pending_identifier_allocation: pendingAllocation,
            source: selectedSource.pin,
          },
        },
        idempotencyKeyRef.current,
      );
      idempotencyKeyRef.current = generateIpIdempotencyKey();
      toast.show(`Patent application "${created.facts.title}" created.`, "success");
      onCreated(created);
      onClose();
    } catch (submitErr) {
      setErr(mutationFailureMessage(submitErr, "Could not create patent application."));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="ip-create-patent-app-modal"
      visible={visible}
      title="New patent application"
      subtitle={`Family: ${family.facts.title}`}
      closeDisabled={saving}
      onClose={onClose}
    >
      <FocusedInput
        testID="ip-create-pat-app-title"
        label="Application title *"
        value={title}
        onChangeText={setTitle}
        placeholder="Application title"
      />

      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Application kind *</Text>
        <FilterChipRow<PatentApplicationKind>
          testID="ip-create-pat-app-kind"
          value={kind}
          onChange={setKind}
          disabled={saving}
          options={PATENT_APPLICATION_KINDS.map((k) => ({
            value: k,
            label: formatEnumLabel(k),
          }))}
        />
      </View>

      <View style={{ flexDirection: "row", gap: 10 }}>
        <FocusedInput
          testID="ip-create-pat-app-jurisdiction"
          label="Jurisdiction (ISO) *"
          value={jurisdiction}
          onChangeText={setJurisdiction}
          autoCapitalize="characters"
          maxLength={2}
          placeholder="IN"
        />
        <FocusedInput
          testID="ip-create-pat-app-office"
          label="Office *"
          value={office}
          onChangeText={setOffice}
          placeholder="IP India"
        />
      </View>

      <View style={{ flexDirection: "row", gap: 10 }}>
        <FocusedInput
          testID="ip-create-pat-app-filing-date"
          label="Filing date (optional)"
          value={filingDate}
          onChangeText={setFilingDate}
          placeholder="YYYY-MM-DD"
        />
        <FocusedInput
          testID="ip-create-pat-app-pub-date"
          label="Publication date (optional)"
          value={publicationDate}
          onChangeText={setPublicationDate}
          placeholder="YYYY-MM-DD"
        />
      </View>

      <View style={{ gap: 8 }}>
        <SectionRule
          title="Source document version *"
          count={sourceOptions.length}
          icon="document-text-outline"
        />
        {docsLoading ? (
          <Text style={styles.muted}>Loading family documents...</Text>
        ) : sourceOptions.length === 0 ? (
          <SurfaceCard>
            <InlineBanner
              tone="warning"
              title="Source document required"
              message="Upload a specification, disclosure, or filing receipt in the family Documents tab first so this application can pin its verified SHA-256 source."
            />
            {onOpenDocuments ? (
              <ActionChip
                testID="ip-create-pat-app-open-docs"
                label="Go to family Documents tab"
                icon="documents-outline"
                variant="secondary"
                onPress={() => {
                  onClose();
                  onOpenDocuments();
                }}
              />
            ) : null}
          </SurfaceCard>
        ) : (
          <View style={{ gap: 6 }}>
            {sourceOptions.map((opt) => {
              const selected = opt.key === selectedSourceKey;
              return (
                <SurfaceCard
                  key={opt.key}
                  testID={`ip-pat-app-source-${opt.pin.document_version_id}`}
                  onPress={() => setSelectedSourceKey(opt.key)}
                >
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
                      {opt.label}
                    </Text>
                    {selected ? (
                      <StatusMarker status="verified" label="Selected" />
                    ) : null}
                  </View>
                  <Text style={styles.muted}>{opt.subtitle}</Text>
                </SurfaceCard>
              );
            })}
          </View>
        )}
      </View>

      <SurfaceCard>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            minHeight: target,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.fieldLabel}>Identifier pending allocation</Text>
            <Text style={styles.muted}>
              Keep enabled until an official application number is assigned.
            </Text>
          </View>
          <Switch
            testID="ip-create-pat-app-pending-switch"
            accessibilityLabel="Identifier pending allocation"
            accessibilityState={{ checked: pendingAllocation }}
            value={pendingAllocation}
            onValueChange={setPendingAllocation}
            disabled={saving}
          />
        </View>

        {identifiers.map((row, idx) => (
          <View key={row.key} style={{ gap: 6, paddingTop: 6 }}>
            <FilterChipRow<"application" | "publication" | "grant">
              value={row.kind}
              onChange={(next) =>
                setIdentifiers((prev) =>
                  prev.map((r) => (r.key === row.key ? { ...r, kind: next } : r)),
                )
              }
              options={[
                { value: "application", label: "Application" },
                { value: "publication", label: "Publication" },
                { value: "grant", label: "Grant" },
              ]}
            />
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
              <FocusedInput
                testID={`ip-pat-app-id-val-${idx}`}
                label="Identifier value"
                value={row.rawValue}
                onChangeText={(v) =>
                  setIdentifiers((prev) =>
                    prev.map((r) => (r.key === row.key ? { ...r, rawValue: v } : r)),
                  )
                }
                placeholder="e.g. 202611012345"
              />
              <ActionChip
                label="Remove"
                variant="danger"
                onPress={() =>
                  setIdentifiers((prev) => prev.filter((r) => r.key !== row.key))
                }
              />
            </View>
          </View>
        ))}
        <ActionChip
          testID="ip-create-pat-app-add-id"
          label="Add identifier"
          icon="add-outline"
          variant="outline"
          disabled={saving}
          onPress={() => {
            const key = nextIdKeyRef.current++;
            setIdentifiers((prev) => [
              ...prev,
              {
                key,
                kind: pendingAllocation ? "publication" : "application",
                rawValue: "",
              },
            ]);
          }}
        />
      </SurfaceCard>

      {err ? <InlineBanner tone="danger" message={err} /> : null}

      <ActionChip
        testID="ip-create-pat-app-submit"
        label={saving ? "Creating..." : "Create patent application"}
        icon="checkmark-outline"
        variant="primary"
        fullWidth
        disabled={saving || !selectedSource}
        onPress={() => void submit()}
      />
    </SheetModal>
  );
}
