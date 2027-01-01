import React, { useEffect, useRef, useState } from "react";
import { Switch, Text, View } from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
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
import { Empty, Fact } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, styles } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { dateOnly, localDay, parseFlexibleDateInput } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { mutationFailureMessage } from "../../domain/repository";
import { pickBoundedDocumentBytes } from "../../files/native";
import { openPrivateExportFile } from "../../files/private-export";
import type { RequestBytes } from "../../viewer/contracts";
import type {
  CommunicationRecord,
  InteractiveRecommendation,
  MatterComposeEmailAttachment,
  MatterComposeEmailPreview,
  MatterCreateInput,
  MatterInvoiceExtended,
  MatterStatuteRef,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";
import { NoticesScreen } from "./PracticeOpsScreen";

function isValidIsoDate(raw: string): boolean {
  return parseFlexibleDateInput(raw) !== null;
}

export async function shareRenditionPdf(payload: {
  filename: string;
  bytes: Uint8Array;
  renditionId: string;
  attachmentId: string;
}): Promise<string> {
  try {
    if (!payload.bytes.byteLength) {
      throw new Error("The downloaded PDF file was empty.");
    }
    const rawName = payload.filename || `rendition-${payload.renditionId}.pdf`;
    const exported = await openPrivateExportFile({
      bytes: payload.bytes,
      filename: rawName,
      mimeType: "application/pdf",
      title: rawName,
      message: rawName,
    });
    return exported.filename;
  } finally {
    payload.bytes.fill(0);
  }
}

const PAYMENT_MODES = [
  "Bank transfer",
  "UPI",
  "Cheque",
  "Cash",
  "Card",
] as const;

function parseRupeesToMinor(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const val = Math.round(Number(cleaned) * 100);
  return Number.isSafeInteger(val) && val > 0 ? val : null;
}

// ============================================================================
// CREATE MATTER MODAL (live matter-code check + eCourts auto-fill + court/item)
// ============================================================================
export function CreateMatterModal({
  visible,
  parity,
  dec22,
  onClose,
  onCreated,
}: {
  visible: boolean;
  parity: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  onClose: () => void;
  onCreated: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const [practiceArea, setPracticeArea] = useState("Commercial Litigation");
  const [forumLevel, setForumLevel] =
    useState<MatterCreateInput["forum_level"]>("high_court");
  const [clientId, setClientId] = useState<string | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientSubtitle, setClientSubtitle] = useState<string | null>(null);
  const [pickerStep, setPickerStep] = useState<"form" | "client" | "court">(
    "form",
  );

  const [showMore, setShowMore] = useState(false);
  const [courtName, setCourtName] = useState("");
  const [courtSubtitle, setCourtSubtitle] = useState<string | null>(null);
  const [opposingParty, setOpposingParty] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [cnrNumber, setCnrNumber] = useState("");
  const [filingNumber, setFilingNumber] = useState("");
  const [filingDate, setFilingDate] = useState("");
  const [courtForumNumber, setCourtForumNumber] = useState("");
  const [itemNumber, setItemNumber] = useState("");
  const [judgeName, setJudgeName] = useState("");
  const [nextHearingOn, setNextHearingOn] = useState("");
  const [ecourtsInput, setEcourtsInput] = useState("");
  const [fetchingEcourts, setFetchingEcourts] = useState(false);
  const [ecourtsNote, setEcourtsNote] = useState<{
    tone: "info" | "success" | "warning" | "danger";
    message: string;
  } | null>(null);
  const [codeCheck, setCodeCheck] = useState<{
    available: boolean;
    reason: string | null;
    suggestion: string | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const saveBusyRef = useRef(false);
  const ecourtsBusyRef = useRef(false);

  const resetForm = () => {
    setTitle("");
    setCode("");
    setPracticeArea("Commercial Litigation");
    setForumLevel("high_court");
    setClientId(null);
    setClientName("");
    setClientSubtitle(null);
    setPickerStep("form");
    setShowMore(false);
    setOpposingParty("");
    setCourtName("");
    setCourtSubtitle(null);
    setCaseNumber("");
    setCnrNumber("");
    setFilingNumber("");
    setFilingDate("");
    setCourtForumNumber("");
    setItemNumber("");
    setJudgeName("");
    setNextHearingOn("");
    setEcourtsInput("");
    setEcourtsNote(null);
    setCodeCheck(null);
    setErr(null);
  };

  useEffect(() => {
    if (!visible) {
      resetForm();
    }
  }, [visible]);

  useEffect(() => {
    const trimmed = code.trim();
    if (!visible || trimmed.length < 2) {
      setCodeCheck(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void parity
        .checkMatterCode(trimmed, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setCodeCheck({
              available: res.available,
              reason: res.reason,
              suggestion: res.suggestion,
            });
          }
        })
        .catch(() => {});
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [code, visible, parity]);

  const handleFetchEcourts = async () => {
    if (!dec22 || ecourtsBusyRef.current) return;
    const raw = (ecourtsInput || cnrNumber || caseNumber).trim();
    const fallbackParty = (clientName || opposingParty || title).trim();
    if (raw.length < 3 && fallbackParty.length < 3) {
      setEcourtsNote({
        tone: "warning",
        message: "Enter a 16-character CNR, case number, or party name to lookup.",
      });
      return;
    }
    const isCnr = /^[A-Za-z]{4}[0-9A-Za-z]{12}$/.test(raw);
    ecourtsBusyRef.current = true;
    setFetchingEcourts(true);
    setEcourtsNote(null);
    try {
      const res = await dec22.lookupMatterEcourts(
        raw.length >= 3
          ? isCnr
            ? {
                cnr_number: raw.toUpperCase(),
                court_name: courtName.trim() || null,
              }
            : {
                case_number: raw,
                court_name: courtName.trim() || null,
                party_name: fallbackParty.length >= 3 ? fallbackParty : null,
              }
          : {
              party_name: fallbackParty,
              court_name: courtName.trim() || null,
            },
      );
      if (res.found) {
        if (res.title && !title.trim()) setTitle(res.title);
        if (res.court_name && !courtName.trim()) setCourtName(res.court_name);
        if (res.case_number && !caseNumber.trim()) setCaseNumber(res.case_number);
        if (res.cnr_number && !cnrNumber.trim()) setCnrNumber(res.cnr_number);
        if (res.filing_number && !filingNumber.trim()) setFilingNumber(res.filing_number);
        if (res.client_name && !clientName.trim()) setClientName(res.client_name);
        if (res.opposing_party && !opposingParty.trim()) setOpposingParty(res.opposing_party);
        if (res.filing_date && !filingDate.trim()) setFilingDate(res.filing_date);
        if (res.court_forum_number && !courtForumNumber.trim()) {
          setCourtForumNumber(res.court_forum_number);
        }
        if (res.item_number && !itemNumber.trim()) setItemNumber(res.item_number);
        if (res.judge_name && !judgeName.trim()) setJudgeName(res.judge_name);
        if (res.next_hearing_on && !nextHearingOn.trim()) {
          setNextHearingOn(res.next_hearing_on);
        }
        setShowMore(true);
        setEcourtsNote({
          tone: "success",
          message:
            res.message ||
            "Court details populated. Review every field before creating the matter.",
        });
      } else {
        setEcourtsNote({
          tone: "info",
          message:
            res.message ||
            "No automatic court record matched; enter details manually below.",
        });
      }
    } catch (e) {
      setEcourtsNote({ tone: "danger", message: mutationFailureMessage(e) });
    } finally {
      ecourtsBusyRef.current = false;
      setFetchingEcourts(false);
    }
  };

  const handleSave = async () => {
    if (saveBusyRef.current || saving) return;
    if (title.trim().length < 3 || code.trim().length < 2) {
      setErr("Enter a matter title (3+ characters) and matter code (e.g., LIT-2026-001).");
      return;
    }
    const trimmedFilingDate = filingDate.trim();
    const parsedFilingDate = trimmedFilingDate
      ? parseFlexibleDateInput(trimmedFilingDate)
      : null;
    if (trimmedFilingDate && !parsedFilingDate) {
      setErr("Enter filing date in DD-MM-YYYY or YYYY-MM-DD format or choose a date.");
      return;
    }
    const trimmedNextHearing = nextHearingOn.trim();
    const parsedNextHearing = trimmedNextHearing
      ? parseFlexibleDateInput(trimmedNextHearing)
      : null;
    if (trimmedNextHearing && !parsedNextHearing) {
      setErr("Enter next hearing date in DD-MM-YYYY or YYYY-MM-DD format or choose a date.");
      return;
    }
    saveBusyRef.current = true;
    setSaving(true);
    setErr(null);
    try {
      const trimmedFilingNumber = filingNumber.trim();
      const created = await parity.createMatter({
        title: title.trim(),
        matter_code: code.trim().toUpperCase(),
        practice_area: practiceArea.trim() || "Litigation",
        forum_level: forumLevel,
        status: "active",
        client_id: clientId,
        client_name: clientName.trim() || null,
        opposing_party: opposingParty.trim() || null,
        court_name: courtName.trim() || null,
        case_number: caseNumber.trim() || null,
        cnr_number: cnrNumber.trim().toUpperCase() || null,
        ...(trimmedFilingNumber ? { filing_number: trimmedFilingNumber } : {}),
        filing_date: parsedFilingDate || null,
        court_forum_number: courtForumNumber.trim() || null,
        item_number: itemNumber.trim() || null,
        judge_name: judgeName.trim() || null,
        next_hearing_on: parsedNextHearing || null,
      });
      resetForm();
      toast.show("Matter created.", "success");
      onClose();
      onCreated(created);
    } catch (e) {
      setErr(mutationFailureMessage(e));
    } finally {
      saveBusyRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="create-matter-modal"
      visible={visible}
      title="Open new matter"
      subtitle={
        pickerStep === "form"
          ? "Enter the essential register fields or auto-fill directly from eCourts."
          : undefined
      }
      closeDisabled={saving}
      onClose={() => {
        if (saving || saveBusyRef.current) return;
        if (pickerStep !== "form") {
          setPickerStep("form");
          return;
        }
        resetForm();
        onClose();
      }}
    >
      {pickerStep === "client" ? (
        <InlineRecordPicker
          testID="create-matter-client-picker"
          visible
          title="Select Client"
          subtitle="Search existing firm clients or use a new client name"
          searchPlaceholder="Search client directory…"
          selectedId={clientId}
          selectedLabel={clientName || null}
          allowClear
          allowCustom
          customLabel="Use new client name"
          customPlaceholder="e.g., Acme Infrastructure Pvt. Ltd."
          initialCustomValue={clientId ? "" : clientName}
          loadPage={async (q, cursor, signal) => {
            const page = await parity.listClients(q, cursor, signal);
            return {
              items: page.clients
                .filter((c) => c.is_active !== false)
                .map((c) => ({
                  id: c.id,
                  title: c.name,
                  subtitle: [formatEnumLabel(c.client_type), c.city]
                    .filter(Boolean)
                    .join(" · "),
                  badgeStatus: c.is_active ? "active" : "inactive",
                })),
              nextCursor: page.next_cursor,
            };
          }}
          onSelect={(opt) => {
            setClientId(opt.id);
            setClientName(opt.title);
            setClientSubtitle(opt.subtitle ?? null);
          }}
          onSelectCustom={(val) => {
            setClientId(null);
            setClientName(val);
            setClientSubtitle("Custom client name");
          }}
          onClear={() => {
            setClientId(null);
            setClientName("");
            setClientSubtitle(null);
          }}
          onBack={() => setPickerStep("form")}
          onClose={() => setPickerStep("form")}
        />
      ) : pickerStep === "court" ? (
        <InlineRecordPicker
          testID="create-matter-court-picker"
          visible
          title="Select Court / Forum"
          subtitle={`Catalog courts for ${formatEnumLabel(forumLevel)}`}
          searchPlaceholder="Search court name, short code, or city…"
          selectedLabel={courtName || null}
          allowClear
          allowCustom
          customLabel="Use unlisted court / forum"
          customPlaceholder="e.g., Arbitral Tribunal (DIAC, New Delhi)"
          initialCustomValue={courtName}
          loadPage={async (q, _cursor, signal) => {
            const courts = await parity.listCourts(forumLevel, q, signal);
            return {
              items: courts.map((ct) => ({
                id: ct.id,
                title: ct.name,
                subtitle: [ct.short_name, ct.seat_city || ct.jurisdiction]
                  .filter(Boolean)
                  .join(" · "),
                badgeStatus: ct.forum_level,
                badgeLabel: formatEnumLabel(ct.forum_level),
              })),
              nextCursor: null,
            };
          }}
          onSelect={(opt) => {
            setCourtName(opt.title);
            setCourtSubtitle(opt.subtitle ?? null);
          }}
          onSelectCustom={(val) => {
            setCourtName(val);
            setCourtSubtitle("Unlisted court / forum");
          }}
          onClear={() => {
            setCourtName("");
            setCourtSubtitle(null);
          }}
          onBack={() => setPickerStep("form")}
          onClose={() => setPickerStep("form")}
        />
      ) : (
        <>
          {dec22 ? (
            <SurfaceCard padding={12} accentColor={colors.info}>
              <Text style={styles.sectionLabel}>Auto-Fill from eCourts</Text>
              <FocusedInput
                testID="create-matter-ecourts-input"
                label="CNR or Case Number"
                value={ecourtsInput}
                onChangeText={setEcourtsInput}
                placeholder="e.g. DLHC010012342026 or CS(COMM) 412/2026"
                autoCapitalize="characters"
              />
              <ActionChip
                testID="create-matter-ecourts-fetch"
                label={fetchingEcourts ? "Fetching..." : "Fetch from eCourts"}
                icon="cloud-download-outline"
                variant="secondary"
                disabled={fetchingEcourts}
                onPress={() => void handleFetchEcourts()}
              />
              {ecourtsNote ? (
                <InlineBanner tone={ecourtsNote.tone} message={ecourtsNote.message} />
              ) : null}
            </SurfaceCard>
          ) : null}

          <FocusedInput
            label="Matter title *"
            value={title}
            onChangeText={setTitle}
            placeholder="e.g., Acme Ltd. v. Zenith Infra"
          />
          <FocusedInput
            label="Matter code *"
            value={code}
            onChangeText={setCode}
            placeholder="e.g., LIT-2026-045"
            autoCapitalize="characters"
            autoCorrect={false}
            error={
              codeCheck && !codeCheck.available
                ? codeCheck.reason || "This matter code is already in use."
                : null
            }
            helper={
              codeCheck?.available
                ? "Matter code is available."
                : codeCheck?.suggestion
                  ? `Suggested: ${codeCheck.suggestion}`
                  : undefined
            }
          />
          <FocusedInput
            label="Practice area *"
            value={practiceArea}
            onChangeText={setPracticeArea}
            placeholder="Commercial Litigation / Arbitration / IP"
          />
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Forum level *</Text>
            <FilterChipRow<MatterCreateInput["forum_level"]>
              value={forumLevel}
              onChange={setForumLevel}
              options={[
                { value: "high_court", label: "High Court" },
                { value: "supreme_court", label: "Supreme Court" },
                { value: "lower_court", label: "District Court" },
                { value: "tribunal", label: "Tribunal" },
                { value: "arbitration", label: "Arbitration" },
                { value: "advisory", label: "Advisory" },
              ]}
            />
          </View>
          <RecordPickerField
            testID="create-matter-client-trigger"
            clearTestID="create-matter-client-clear"
            label="Client"
            valueLabel={clientName || null}
            valueSubtitle={clientSubtitle}
            placeholder="Select existing client or enter new name…"
            onPress={() => setPickerStep("client")}
            onClear={() => {
              setClientId(null);
              setClientName("");
              setClientSubtitle(null);
            }}
          />

          <ActionChip
            testID="create-matter-more-toggle"
            label={
              showMore
                ? "Hide additional details"
                : "More details (court, room/item, judge, filing date)"
            }
            icon={showMore ? "chevron-up" : "chevron-down"}
            variant="ghost"
            onPress={() => setShowMore((v) => !v)}
          />

          {showMore ? (
            <View style={{ gap: 10 }}>
              <RecordPickerField
                testID="create-matter-court-trigger"
                clearTestID="create-matter-court-clear"
                label="Court / Forum"
                valueLabel={courtName || null}
                valueSubtitle={courtSubtitle}
                placeholder="Select court / bench or enter unlisted forum…"
                onPress={() => setPickerStep("court")}
                onClear={() => {
                  setCourtName("");
                  setCourtSubtitle(null);
                }}
              />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <FocusedInput
                    testID="create-matter-court-no"
                    label="Court / Room No."
                    value={courtForumNumber}
                    onChangeText={setCourtForumNumber}
                    placeholder="e.g., Court 4"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <FocusedInput
                    testID="create-matter-item-no"
                    label="Item No."
                    value={itemNumber}
                    onChangeText={setItemNumber}
                    placeholder="e.g., 12"
                  />
                </View>
              </View>
              <FocusedInput
                testID="create-matter-judge"
                label="Presiding Judge"
                value={judgeName}
                onChangeText={setJudgeName}
                placeholder="Hon'ble Justice..."
              />
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Date of filing</Text>
                <NativeDatePicker
                  testID="create-matter-filing-date-picker"
                  value={parseFlexibleDateInput(filingDate)}
                  onChange={setFilingDate}
                  onClear={() => setFilingDate("")}
                  label="Pick filing date"
                  confirmLabel="Set filing date"
                  accessibilityLabel="Choose date of filing"
                  onInvalidDate={() => setErr("Select a valid filing date.")}
                />
                <FocusedInput
                  testID="create-matter-filing-date"
                  label="Date of filing (DD-MM-YYYY or YYYY-MM-DD)"
                  value={filingDate}
                  onChangeText={setFilingDate}
                  placeholder="31-12-2026"
                  autoCapitalize="none"
                />
              </View>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Next hearing (optional)</Text>
                <NativeDatePicker
                  testID="create-matter-next-hearing-picker"
                  value={parseFlexibleDateInput(nextHearingOn)}
                  onChange={setNextHearingOn}
                  onClear={() => setNextHearingOn("")}
                  label="Pick next hearing date"
                  confirmLabel="Set next hearing"
                  accessibilityLabel="Choose next hearing date"
                  onInvalidDate={() => setErr("Select a valid next hearing date.")}
                />
              </View>
              <FocusedInput
                label="Opposing party"
                value={opposingParty}
                onChangeText={setOpposingParty}
                placeholder="Respondent / defendant"
              />
              <FocusedInput
                label="Case number"
                value={caseNumber}
                onChangeText={setCaseNumber}
                placeholder="e.g., CS(COMM) 412/2026"
              />
              <FocusedInput
                testID="create-matter-filing-number"
                label="Filing number"
                value={filingNumber}
                onChangeText={setFilingNumber}
                placeholder="e.g., 1456/2026"
              />
              <FocusedInput
                label="CNR number"
                value={cnrNumber}
                onChangeText={setCnrNumber}
                placeholder="16-character CNR"
                autoCapitalize="characters"
              />
            </View>
          ) : null}

          {err ? <InlineBanner tone="danger" message={err} /> : null}
          <ActionChip
            label={saving ? "Creating matter..." : "Create matter"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={saving || (codeCheck !== null && !codeCheck.available)}
            onPress={() => void handleSave()}
          />
        </>
      )}
    </SheetModal>
  );
}

// ============================================================================
// MATTER BILLING & TIME ENTRY PANEL (No silent 30-row cap + Full Invoice Workflow)
// ============================================================================
export function MatterBillingPanel({
  matterId,
  parity,
  dec22,
  canWrite = true,
  capabilities,
  requestBytes,
  defaultClientName,
  reloadNonce = 0,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  canWrite?: boolean;
  capabilities?: readonly string[];
  requestBytes?: RequestBytes;
  defaultClientName?: string | null;
  reloadNonce?: number;
}) {
  const toast = useToast();
  const canIssueInvoice =
    canWrite &&
    (!capabilities ||
      capabilities.length === 0 ||
      capabilities.includes("invoices:issue") ||
      capabilities.includes("billing:write"));
  const canVoidInvoice =
    canWrite &&
    (!capabilities ||
      capabilities.length === 0 ||
      capabilities.includes("invoices:void") ||
      capabilities.includes("billing:write"));

  const [logOpen, setLogOpen] = useState(false);
  const [workDate, setWorkDate] = useState(localDay());
  const [minutes, setMinutes] = useState("60");
  const [description, setDescription] = useState("");
  const [billable, setBillable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [entryLimit, setEntryLimit] = useState(25);
  const [emailLogInvoice, setEmailLogInvoice] = useState<{
    id: string;
    invoice_number: string | null;
  } | null>(null);

  // Generate invoice sheet state
  const [genOpen, setGenOpen] = useState(false);
  const [invIssuedOn, setInvIssuedOn] = useState(localDay());
  const [invDueOn, setInvDueOn] = useState<string | null>(null);
  const [invClientName, setInvClientName] = useState(defaultClientName ?? "");
  const [invIncludeTime, setInvIncludeTime] = useState(true);
  const [invStatus, setInvStatus] = useState<"draft" | "issued">("draft");
  const [invNotes, setInvNotes] = useState("");
  const [invItemDesc, setInvItemDesc] = useState("");
  const [invItemRupees, setInvItemRupees] = useState("");
  const [invManualItems, setInvManualItems] = useState<
    { description: string; amount_minor: number }[]
  >([]);
  const [invErr, setInvErr] = useState<string | null>(null);

  // Detail / PDF / Issue / Void / Record Payment state
  const [detailInvoiceId, setDetailInvoiceId] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<MatterInvoiceExtended | null>(
    null,
  );
  const [voidErr, setVoidErr] = useState<string | null>(null);
  const [paymentTarget, setPaymentTarget] =
    useState<MatterInvoiceExtended | null>(null);
  const [payRupees, setPayRupees] = useState("");
  const [payDate, setPayDate] = useState(localDay());
  const [payMode, setPayMode] = useState<string>("Bank transfer");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payErr, setPayErr] = useState<string | null>(null);
  const [invoiceBusyId, setInvoiceBusyId] = useState<string | null>(null);
  const savingBusyRef = useRef(false);
  const invoiceBusyRef = useRef(false);

  const billing = useResource(
    `matter-billing:${matterId}:${reloadNonce}`,
    (signal) => parity.matterBilling(matterId, signal),
  );
  const extInvoicesRes = useResource(
    `matter-invoices-ext:${matterId}:${reloadNonce}`,
    async (signal) => {
      try {
        return await parity.listMatterInvoicesExtended(matterId, signal);
      } catch {
        return null;
      }
    },
  );
  const emailLogs = useResource(
    `invoice-email-log:${matterId}:${emailLogInvoice?.id ?? ""}:${reloadNonce}`,
    (signal) =>
      dec22 && emailLogInvoice
        ? dec22.listInvoiceNotifications(matterId, emailLogInvoice.id, signal)
        : Promise.resolve([]),
    Boolean(dec22 && emailLogInvoice),
  );

  const reloadBilling = () => {
    billing.reload();
    extInvoicesRes.reload();
  };

  if (billing.resource.state === "loading") return <SkeletonRows count={3} />;
  if (billing.resource.state === "error")
    return (
      <InlineBanner
        tone="danger"
        message={billing.resource.error.message}
        actionLabel="Retry"
        onAction={reloadBilling}
      />
    );

  const { time_entries, invoices: basicInvoices } = billing.resource.data;
  const extendedList =
    extInvoicesRes.resource.state === "ready" &&
    Array.isArray(extInvoicesRes.resource.data) &&
    extInvoicesRes.resource.data.length > 0
      ? extInvoicesRes.resource.data
      : null;
  const invoices: MatterInvoiceExtended[] =
    extendedList ??
    basicInvoices.map((inv) => ({
      ...inv,
      subtotal_amount_minor: inv.total_amount_minor,
      taxable_value_minor: inv.total_amount_minor,
      cgst_amount_minor: 0,
      sgst_amount_minor: 0,
      igst_amount_minor: 0,
      tax_amount_minor: 0,
      tds_deducted_minor: 0,
      payment_adjustment_minor: 0,
      amount_received_minor: inv.amount_received_minor ?? inv.paid_amount_minor,
      notes: null,
      client_billing_name: null,
      client_gstin: null,
      place_of_supply: null,
      rejection_reason: null,
      is_superseded: false,
      line_items: [],
      payments: [],
    }));
  const detailInvoice = detailInvoiceId
    ? (invoices.find((inv) => inv.id === detailInvoiceId) ?? null)
    : null;

  const totalMinutes = time_entries.reduce((sum, e) => sum + e.duration_minutes, 0);
  const uninvoicedCount = time_entries.filter((e) => e.billable && !e.is_invoiced).length;
  const visibleEntries = time_entries.slice(0, entryLimit);
  const remainingEntries = Math.max(0, time_entries.length - visibleEntries.length);

  const handleGenerateInvoice = async () => {
    if (savingBusyRef.current || saving) return;
    const items = [...invManualItems];
    const hasDesc = invItemDesc.trim().length > 0;
    const hasAmount = invItemRupees.trim().length > 0;
    if (hasDesc !== hasAmount) {
      setInvErr(
        "Enter both a description and a valid positive amount for the manual line item, or clear both fields.",
      );
      return;
    }
    if (hasDesc && hasAmount) {
      if (invItemDesc.trim().length < 2) {
        setInvErr("Enter a line item description (at least 2 characters).");
        return;
      }
      const minor = parseRupeesToMinor(invItemRupees);
      if (!minor) {
        setInvErr("Enter a valid positive amount for the line item.");
        return;
      }
      items.push({ description: invItemDesc.trim(), amount_minor: minor });
    }
    if (!invIncludeTime && items.length === 0) {
      setInvErr(
        "Include uninvoiced time entries or add at least one line item.",
      );
      return;
    }
    savingBusyRef.current = true;
    setSaving(true);
    setInvErr(null);
    try {
      await parity.createMatterInvoice(matterId, {
        issued_on: invIssuedOn,
        due_on: invDueOn,
        client_name: invClientName.trim() || null,
        status: invStatus,
        notes: invNotes.trim() || null,
        include_uninvoiced_time_entries: invIncludeTime,
        manual_items: items,
      });
      setGenOpen(false);
      setInvItemDesc("");
      setInvItemRupees("");
      setInvManualItems([]);
      setInvNotes("");
      setInvDueOn(null);
      toast.show(
        invStatus === "issued"
          ? "Invoice generated and issued."
          : "Draft invoice generated.",
        "success",
      );
      reloadBilling();
    } catch (e) {
      setInvErr(mutationFailureMessage(e));
    } finally {
      savingBusyRef.current = false;
      setSaving(false);
    }
  };

  const handleIssueInvoice = async (inv: MatterInvoiceExtended) => {
    if (invoiceBusyRef.current || invoiceBusyId !== null) return;
    invoiceBusyRef.current = true;
    setInvoiceBusyId(`issue:${inv.id}`);
    try {
      await parity.issueMatterInvoice(matterId, inv.id);
      toast.show("Invoice issued.", "success");
      reloadBilling();
    } catch (e) {
      toast.show(mutationFailureMessage(e), "danger");
    } finally {
      invoiceBusyRef.current = false;
      setInvoiceBusyId(null);
    }
  };

  const handleVoidInvoice = async () => {
    if (!voidTarget || invoiceBusyRef.current || invoiceBusyId !== null) return;
    invoiceBusyRef.current = true;
    setInvoiceBusyId(`void:${voidTarget.id}`);
    setVoidErr(null);
    try {
      await parity.voidMatterInvoice(matterId, voidTarget.id, {
        isDraft: voidTarget.status === "draft",
      });
      if (detailInvoiceId === voidTarget.id) setDetailInvoiceId(null);
      setVoidTarget(null);
      toast.show("Invoice voided.", "success");
      reloadBilling();
    } catch (e) {
      const msg = mutationFailureMessage(e);
      setVoidErr(msg);
      toast.show(msg, "danger");
    } finally {
      invoiceBusyRef.current = false;
      setInvoiceBusyId(null);
    }
  };

  const handleRecordPayment = async () => {
    if (!paymentTarget || invoiceBusyRef.current || invoiceBusyId !== null) {
      return;
    }
    const minor = parseRupeesToMinor(payRupees);
    if (!minor) {
      setPayErr("Enter a valid positive payment amount.");
      return;
    }
    invoiceBusyRef.current = true;
    setInvoiceBusyId(`pay:${paymentTarget.id}`);
    setPayErr(null);
    try {
      await parity.recordMatterInvoicePayment(
        matterId,
        paymentTarget.id,
        {
          amount_minor: minor,
          paid_on: payDate,
          payment_mode: payMode,
          payment_reference: payRef.trim() || null,
          notes: payNotes.trim() || null,
        },
      );
      setPaymentTarget(null);
      setPayRupees("");
      setPayRef("");
      setPayNotes("");
      toast.show("Payment recorded.", "success");
      reloadBilling();
    } catch (e) {
      setPayErr(mutationFailureMessage(e));
    } finally {
      invoiceBusyRef.current = false;
      setInvoiceBusyId(null);
    }
  };

  const handleDownloadInvoicePdf = async (inv: MatterInvoiceExtended) => {
    if (invoiceBusyRef.current || invoiceBusyId !== null) return;
    if (!requestBytes) {
      toast.show(
        "PDF download requires an active binary session transport.",
        "info",
      );
      return;
    }
    invoiceBusyRef.current = true;
    setInvoiceBusyId(`pdf:${inv.id}`);
    try {
      const fetched = await parity.downloadMatterInvoicePdf(
        matterId,
        inv.id,
        requestBytes,
      );
      try {
        if (!fetched.bytes.byteLength) {
          throw new Error("The downloaded invoice PDF was empty.");
        }
        const safeLabel = (inv.invoice_number || inv.id).replace(
          /[^a-zA-Z0-9._-]+/g,
          "_",
        );
        const filename = `caseops-invoice-${safeLabel}.pdf`;
        const exported = await openPrivateExportFile({
          bytes: fetched.bytes,
          filename,
          mimeType: "application/pdf",
          title: filename,
          message: `Invoice ${inv.invoice_number || inv.id}`,
        });
        toast.show(`Invoice PDF ready (${exported.filename}).`, "success");
      } finally {
        fetched.bytes.fill(0);
      }
    } catch (e) {
      toast.show(
        mutationFailureMessage(e, "Could not download invoice PDF."),
        "danger",
      );
    } finally {
      invoiceBusyRef.current = false;
      setInvoiceBusyId(null);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <CounterStrip
        items={[
          { key: "hrs", label: "Hours logged", value: (totalMinutes / 60).toFixed(1), tone: "info" },
          { key: "uninv", label: "Uninvoiced", value: uninvoicedCount, tone: "warning" },
          { key: "inv", label: "Invoices", value: invoices.length },
        ]}
      />
      <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
        {canWrite ? (
          <ActionChip
            testID="billing-log-time-btn"
            label="Log time entry"
            icon="time-outline"
            variant="primary"
            onPress={() => {
              setErr(null);
              setLogOpen(true);
            }}
          />
        ) : null}
        {canIssueInvoice ? (
          <ActionChip
            testID="billing-generate-invoice-btn"
            label="Generate invoice"
            icon="receipt-outline"
            variant="secondary"
            onPress={() => {
              setInvClientName(defaultClientName ?? "");
              setInvErr(null);
              setGenOpen(true);
            }}
          />
        ) : null}
      </View>

      <SectionRule title="Time entries" count={time_entries.length} icon="time-outline" />
      {time_entries.length === 0 ? (
        <Empty
          icon="time-outline"
          title="No time logged yet"
          message="Record court appearances, drafting, and conferences directly from mobile."
        />
      ) : (
        <>
          {visibleEntries.map((e) => (
            <SurfaceCard key={e.id} accentColor={e.billable ? colors.brand : colors.muted}>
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
                      color: colors.ink,
                      flex: 1,
                      minWidth: 0,
                    },
                  ]}
                >
                  {e.duration_minutes} min · {formatShortDate(e.work_date)}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker
                    status={e.is_invoiced ? "paid" : e.billable ? "active" : "draft"}
                    label={e.is_invoiced ? "Invoiced" : e.billable ? "Billable" : "Non-billable"}
                  />
                </View>
              </View>
              <Text style={styles.body}>{e.description}</Text>
              {e.total_amount_minor > 0 ? (
                <Text style={styles.mono}>
                  {formatMoneyMinor(e.total_amount_minor, e.rate_currency)}
                </Text>
              ) : null}
            </SurfaceCard>
          ))}
          {remainingEntries > 0 ? (
            <ActionChip
              label={`Show ${Math.min(25, remainingEntries)} more entries (${remainingEntries} remaining)`}
              variant="outline"
              fullWidth
              onPress={() => setEntryLimit((n) => n + 25)}
            />
          ) : null}
        </>
      )}

      <SectionRule title="Invoices" count={invoices.length} icon="receipt-outline" />
      {invoices.length === 0 ? (
        <Empty
          icon="receipt-outline"
          title="No invoices issued"
          message="Invoices created for this matter appear here with payment balances."
        />
      ) : (
        invoices.map((inv) => {
          const canPay =
            canIssueInvoice &&
            (inv.status === "issued" || inv.status === "partially_paid") &&
            inv.balance_due_minor > 0;
          const canIssueDraft = canIssueInvoice && inv.status === "draft";
          const canVoidThis =
            canVoidInvoice &&
            (inv.status === "draft" ||
              ((inv.status === "issued" || inv.status === "needs_review") &&
                inv.amount_received_minor === 0));
          return (
            <SurfaceCard
              key={inv.id}
              testID={`matter-invoice-${inv.id}`}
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
                  style={[
                    styles.mono,
                    {
                      fontFamily: fonts.sansBold,
                      fontVariant: ["tabular-nums"],
                      color: colors.ink,
                      flex: 1,
                      minWidth: 0,
                    },
                  ]}
                >
                  {inv.invoice_number || "Draft invoice"}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={inv.status} />
                </View>
              </View>
              <Text
                style={[
                  styles.mono,
                  {
                    fontSize: 16,
                    fontFamily: fonts.sansBold,
                    fontVariant: ["tabular-nums"],
                    color: colors.ink,
                  },
                ]}
              >
                {formatMoneyMinor(inv.total_amount_minor, inv.currency)}
              </Text>
              <Text style={styles.muted}>
                {[
                  inv.issued_on ? `Issued ${formatShortDate(inv.issued_on)}` : null,
                  inv.due_on ? `Due ${formatShortDate(inv.due_on)}` : null,
                  inv.amount_received_minor > 0
                    ? `Received ${formatMoneyMinor(inv.amount_received_minor, inv.currency)}`
                    : null,
                  inv.balance_due_minor > 0
                    ? `Balance ${formatMoneyMinor(inv.balance_due_minor, inv.currency)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                <ActionChip
                  testID={`invoice-details-${inv.id}`}
                  label="View details"
                  icon="eye-outline"
                  variant="outline"
                  onPress={() => setDetailInvoiceId(inv.id)}
                />
                <ActionChip
                  testID={`invoice-pdf-${inv.id}`}
                  label={
                    invoiceBusyId === `pdf:${inv.id}`
                      ? "Downloading..."
                      : "Download PDF"
                  }
                  icon="cloud-download-outline"
                  variant="secondary"
                  disabled={invoiceBusyId !== null}
                  onPress={() => void handleDownloadInvoicePdf(inv)}
                />
                {canIssueDraft ? (
                  <ActionChip
                    testID={`invoice-issue-${inv.id}`}
                    label={
                      invoiceBusyId === `issue:${inv.id}`
                        ? "Issuing..."
                        : "Issue draft"
                    }
                    icon="checkmark-circle-outline"
                    variant="primary"
                    disabled={invoiceBusyId !== null}
                    onPress={() => void handleIssueInvoice(inv)}
                  />
                ) : null}
                {canPay ? (
                  <ActionChip
                    testID={`invoice-record-payment-${inv.id}`}
                    label="Record payment"
                    icon="cash-outline"
                    variant="primary"
                    disabled={invoiceBusyId !== null}
                    onPress={() => {
                      setPaymentTarget(inv);
                      setPayRupees((inv.balance_due_minor / 100).toFixed(2));
                      setPayDate(localDay());
                      setPayMode("Bank transfer");
                      setPayRef("");
                      setPayNotes("");
                      setPayErr(null);
                    }}
                  />
                ) : null}
                {canVoidThis ? (
                  <ActionChip
                    testID={`invoice-void-${inv.id}`}
                    label="Void"
                    icon="close-circle-outline"
                    variant="danger"
                    disabled={invoiceBusyId !== null}
                    onPress={() => {
                      setVoidErr(null);
                      setVoidTarget(inv);
                    }}
                  />
                ) : null}
                {dec22 && inv.status !== "draft" ? (
                  <ActionChip
                    testID={`invoice-email-log-${inv.id}`}
                    label="Email log"
                    icon="mail-outline"
                    variant="outline"
                    onPress={() =>
                      setEmailLogInvoice({
                        id: inv.id,
                        invoice_number: inv.invoice_number,
                      })
                    }
                  />
                ) : null}
              </View>
            </SurfaceCard>
          );
        })
      )}

      <SheetModal
        testID="invoice-generate-sheet"
        visible={genOpen}
        title="Generate invoice"
        subtitle="Combine uninvoiced billable time entries and fixed-fee line items."
        onClose={() => {
          if (!saving) setGenOpen(false);
        }}
      >
        <FocusedInput
          testID="invoice-gen-client"
          label="Client name"
          value={invClientName}
          onChangeText={setInvClientName}
          placeholder="Client or billing entity name"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Issue date</Text>
          <NativeDatePicker
            value={invIssuedOn}
            onChange={setInvIssuedOn}
            label="Pick issue date"
            confirmLabel="Set issue date"
            onInvalidDate={() => setInvErr("Select a valid issue date.")}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Due date (optional)</Text>
          <NativeDatePicker
            value={invDueOn}
            onChange={setInvDueOn}
            onClear={() => setInvDueOn(null)}
            label="Pick due date"
            confirmLabel="Set due date"
            onInvalidDate={() => setInvErr("Select a valid due date.")}
          />
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingVertical: 4,
          }}
        >
          <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
            Include uninvoiced time entries ({uninvoicedCount})
          </Text>
          <Switch
            testID="invoice-gen-include-time"
            value={invIncludeTime}
            onValueChange={setInvIncludeTime}
            accessibilityLabel="Include uninvoiced time entries"
            accessibilityState={{ checked: invIncludeTime }}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Initial status</Text>
          <FilterChipRow<"draft" | "issued">
            value={invStatus}
            onChange={setInvStatus}
            options={[
              { value: "draft", label: "Save as draft" },
              { value: "issued", label: "Issue immediately" },
            ]}
          />
        </View>
        <SurfaceCard padding={12}>
          <Text style={styles.sectionLabel}>Manual line items (optional)</Text>
          {invManualItems.map((it, idx) => (
            <View
              key={`mi-${idx}`}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                {it.description}
              </Text>
              <Text style={[styles.mono, { flexShrink: 0 }]}>
                {formatMoneyMinor(it.amount_minor, "INR")}
              </Text>
              <ActionChip
                label="Remove"
                icon="close-outline"
                variant="ghost"
                onPress={() =>
                  setInvManualItems((prev) => prev.filter((_, i) => i !== idx))
                }
              />
            </View>
          ))}
          <FocusedInput
            testID="invoice-gen-item-desc"
            label="Line item description"
            value={invItemDesc}
            onChangeText={setInvItemDesc}
            placeholder="e.g., Fixed appearance fee — Delhi High Court"
          />
          <FocusedInput
            testID="invoice-gen-item-amount"
            label="Amount (INR)"
            value={invItemRupees}
            onChangeText={setInvItemRupees}
            keyboardType="decimal-pad"
            placeholder="e.g., 25000"
          />
          <ActionChip
            testID="invoice-gen-add-item"
            label="Add line item"
            icon="add-outline"
            variant="outline"
            onPress={() => {
              const minor = parseRupeesToMinor(invItemRupees);
              if (invItemDesc.trim().length < 2 || !minor) {
                setInvErr("Enter a line item description and valid amount.");
                return;
              }
              setInvManualItems((prev) => [
                ...prev,
                { description: invItemDesc.trim(), amount_minor: minor },
              ]);
              setInvItemDesc("");
              setInvItemRupees("");
              setInvErr(null);
            }}
          />
        </SurfaceCard>
        <FocusedInput
          label="Notes (optional)"
          value={invNotes}
          onChangeText={setInvNotes}
          placeholder="Billing instructions or payment terms..."
          multiline
          numberOfLines={2}
        />
        {invErr ? <InlineBanner tone="danger" message={invErr} /> : null}
        <ActionChip
          testID="invoice-gen-submit"
          label={saving ? "Generating..." : "Generate invoice"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={() => void handleGenerateInvoice()}
        />
      </SheetModal>

      <SheetModal
        testID="invoice-detail-sheet"
        visible={Boolean(detailInvoice)}
        title={detailInvoice?.invoice_number || "Invoice details"}
        subtitle={
          detailInvoice
            ? formatEnumLabel(detailInvoice.status)
            : undefined
        }
        onClose={() => setDetailInvoiceId(null)}
      >
        {detailInvoice ? (
          <View style={{ gap: 10 }}>
            <SurfaceCard>
              <Fact
                label="Status"
                value={formatEnumLabel(detailInvoice.status)}
              />
              <Fact label="Client" value={detailInvoice.client_name} />
              <Fact
                label="Issued on"
                value={
                  detailInvoice.issued_on
                    ? formatShortDate(detailInvoice.issued_on)
                    : null
                }
                mono
              />
              <Fact
                label="Due on"
                value={
                  detailInvoice.due_on
                    ? formatShortDate(detailInvoice.due_on)
                    : null
                }
                mono
              />
              <Fact
                label="Subtotal"
                value={formatMoneyMinor(
                  detailInvoice.subtotal_amount_minor,
                  detailInvoice.currency,
                )}
                mono
              />
              {detailInvoice.tax_amount_minor > 0 ? (
                <Fact
                  label="Tax (GST)"
                  value={formatMoneyMinor(
                    detailInvoice.tax_amount_minor,
                    detailInvoice.currency,
                  )}
                  mono
                />
              ) : null}
              <Fact
                label="Total"
                value={formatMoneyMinor(
                  detailInvoice.total_amount_minor,
                  detailInvoice.currency,
                )}
                mono
              />
              <Fact
                label="Amount received"
                value={formatMoneyMinor(
                  detailInvoice.amount_received_minor,
                  detailInvoice.currency,
                )}
                mono
              />
              <Fact
                label="Balance due"
                value={formatMoneyMinor(
                  detailInvoice.balance_due_minor,
                  detailInvoice.currency,
                )}
                mono
              />
              {detailInvoice.notes ? (
                <Fact label="Notes" value={detailInvoice.notes} />
              ) : null}
            </SurfaceCard>
            {detailInvoice.line_items.length > 0 ? (
              <View style={{ gap: 6 }}>
                <SectionRule
                  title="Line items"
                  count={detailInvoice.line_items.length}
                  icon="list-outline"
                />
                {detailInvoice.line_items.map((li) => (
                  <SurfaceCard key={li.id || li.description}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                        {li.description}
                      </Text>
                      <Text style={[styles.mono, { flexShrink: 0 }]}>
                        {formatMoneyMinor(
                          li.line_total_amount_minor,
                          detailInvoice.currency,
                        )}
                      </Text>
                    </View>
                  </SurfaceCard>
                ))}
              </View>
            ) : null}
            <View style={{ gap: 6 }}>
              <SectionRule
                title="Payment history"
                count={detailInvoice.payments.length}
                icon="cash-outline"
              />
              {detailInvoice.payments.length === 0 ? (
                <Text style={styles.muted}>No payments recorded yet.</Text>
              ) : (
                detailInvoice.payments.map((pm) => (
                  <SurfaceCard key={pm.id}>
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={[
                          styles.mono,
                          {
                            fontFamily: fonts.sansBold,
                            flex: 1,
                            minWidth: 0,
                          },
                        ]}
                      >
                        {formatMoneyMinor(pm.amount_minor, pm.currency)}
                      </Text>
                      <Text style={[styles.mono, { flexShrink: 0 }]}>
                        {formatShortDate(pm.paid_on)}
                      </Text>
                    </View>
                    <Text style={styles.muted}>
                      {[pm.payment_mode, pm.payment_reference]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </SurfaceCard>
                ))
              )}
            </View>
          </View>
        ) : null}
      </SheetModal>

      <SheetModal
        testID="invoice-payment-sheet"
        visible={Boolean(paymentTarget)}
        title="Record payment"
        subtitle={paymentTarget?.invoice_number || "Issued invoice"}
        closeDisabled={invoiceBusyId !== null}
        onClose={() => {
          if (!invoiceBusyId) setPaymentTarget(null);
        }}
      >
        <FocusedInput
          testID="invoice-pay-amount"
          label={`Amount received (${paymentTarget?.currency || "INR"}) *`}
          value={payRupees}
          onChangeText={setPayRupees}
          keyboardType="decimal-pad"
          placeholder="e.g., 15000"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Payment date</Text>
          <NativeDatePicker
            value={payDate}
            onChange={setPayDate}
            label="Pick payment date"
            confirmLabel="Set payment date"
            onInvalidDate={() => setPayErr("Select a valid payment date.")}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Payment mode *</Text>
          <FilterChipRow<string>
            value={payMode}
            onChange={setPayMode}
            options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))}
          />
        </View>
        <FocusedInput
          testID="invoice-pay-ref"
          label="Reference / UTR / Cheque No."
          value={payRef}
          onChangeText={setPayRef}
          placeholder="Optional transaction reference"
        />
        <FocusedInput
          label="Notes (optional)"
          value={payNotes}
          onChangeText={setPayNotes}
          placeholder="Optional payment note"
        />
        {payErr ? <InlineBanner tone="danger" message={payErr} /> : null}
        <ActionChip
          testID="invoice-pay-submit"
          label={
            invoiceBusyId?.startsWith("pay:")
              ? "Recording..."
              : "Record payment"
          }
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={invoiceBusyId !== null}
          onPress={() => void handleRecordPayment()}
        />
      </SheetModal>

      <ConfirmSheet
        testID="invoice-void-confirm"
        visible={Boolean(voidTarget)}
        title="Void this invoice?"
        message={`Void ${voidTarget?.invoice_number || "this draft invoice"}? Voided invoices remain in the audit trail and are excluded from active balances.`}
        confirmLabel="Void invoice"
        destructive
        busy={invoiceBusyId !== null}
        error={voidErr}
        onCancel={() => {
          setVoidErr(null);
          setVoidTarget(null);
        }}
        onConfirm={() => void handleVoidInvoice()}
      />

      <SheetModal
        testID="invoice-email-log-sheet"
        visible={Boolean(emailLogInvoice)}
        title="Invoice Email Delivery Log"
        subtitle={emailLogInvoice?.invoice_number || "Issued invoice"}
        onClose={() => setEmailLogInvoice(null)}
      >
        {emailLogs.resource.state === "loading" ? (
          <SkeletonRows count={3} />
        ) : emailLogs.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={emailLogs.resource.error.message}
            actionLabel="Retry"
            onAction={emailLogs.reload}
          />
        ) : emailLogs.resource.data.length === 0 ? (
          <Empty
            icon="mail-outline"
            title="No invoice emails logged"
            message="Client invoice dispatch and payment reminders are logged here automatically."
          />
        ) : (
          <View style={{ gap: 8 }}>
            {emailLogs.resource.data.map((log) => (
              <SurfaceCard key={log.id} testID={`invoice-email-row-${log.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <View style={{ flexShrink: 0 }}>
                    <StatusMarker status={log.status} label={formatEnumLabel(log.status)} />
                  </View>
                  <Text style={styles.mono}>
                    {formatShortDate(log.dispatched_at || log.created_at)}
                  </Text>
                </View>
                <Text style={styles.body}>{log.subject}</Text>
                <Text style={styles.muted}>
                  {[
                    log.recipient_email,
                    formatEnumLabel(log.event_type),
                    log.has_pdf_attachment
                      ? log.attachment_filename || "PDF attached"
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {log.dispatch_error ? (
                  <Text style={[styles.muted, { color: colors.danger }]}>
                    {log.dispatch_error}
                  </Text>
                ) : null}
              </SurfaceCard>
            ))}
          </View>
        )}
      </SheetModal>

      <SheetModal
        visible={logOpen}
        title="Log billable time"
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setLogOpen(false);
        }}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Work date</Text>
          <NativeDatePicker
            value={workDate}
            onChange={setWorkDate}
            label="Pick work date"
            confirmLabel="Set work date"
            onInvalidDate={() => setErr("Select a valid date.")}
          />
        </View>
        <FocusedInput
          label="Duration (minutes) *"
          value={minutes}
          onChangeText={setMinutes}
          keyboardType="number-pad"
          placeholder="60"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Billing type</Text>
          <FilterChipRow
            value={billable ? "billable" : "non_billable"}
            onChange={(v) => setBillable(v === "billable")}
            options={[
              { value: "billable", label: "Billable" },
              { value: "non_billable", label: "Non-billable" },
            ]}
          />
        </View>
        <FocusedInput
          label="Work description *"
          value={description}
          onChangeText={setDescription}
          placeholder="e.g., Appearance before Hon'ble Single Judge for interim stay arguments"
          multiline
          numberOfLines={3}
        />
        {err ? <InlineBanner tone="danger" message={err} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save time entry"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={async () => {
            if (savingBusyRef.current || saving) return;
            const mins = Number.parseInt(minutes.trim(), 10);
            if (!Number.isFinite(mins) || mins < 1 || mins > 1440 || description.trim().length < 2) {
              setErr("Enter valid minutes (1–1440) and a description.");
              return;
            }
            savingBusyRef.current = true;
            setSaving(true);
            setErr(null);
            try {
              await parity.createTimeEntry(matterId, {
                work_date: workDate,
                duration_minutes: mins,
                description: description.trim(),
                billable,
              });
              setLogOpen(false);
              setDescription("");
              toast.show("Time entry logged.", "success");
              billing.reload();
            } catch (e) {
              setErr(mutationFailureMessage(e));
            } finally {
              savingBusyRef.current = false;
              setSaving(false);
            }
          }}
        />
      </SheetModal>
    </View>
  );
}

// ============================================================================
// MATTER COMMUNICATIONS PANEL (Manual log + Compose & Send Email with Preview)
// ============================================================================
export function MatterCommsPanel({
  matterId,
  parity,
  canWrite = true,
  capabilities,
  reloadNonce = 0,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  canWrite?: boolean;
  capabilities?: readonly string[];
  reloadNonce?: number;
}) {
  const toast = useToast();
  const canSendEmail =
    canWrite &&
    (!capabilities ||
      capabilities.length === 0 ||
      capabilities.includes("communications:write") ||
      capabilities.includes("matters:write"));

  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<CommunicationRecord["channel"]>("phone");
  const [direction, setDirection] = useState<CommunicationRecord["direction"]>("outbound");
  const [subject, setSubject] = useState("");
  const [recipient, setRecipient] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Compose & Send Email state
  const [emailOpen, setEmailOpen] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [emailTo, setEmailTo] = useState("");
  const [emailToName, setEmailToName] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [emailAttachments, setEmailAttachments] = useState<
    MatterComposeEmailAttachment[]
  >([]);
  const [emailPreview, setEmailPreview] =
    useState<MatterComposeEmailPreview | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const emailBusyRef = useRef(false);
  const logBusyRef = useRef(false);

  const comms = useResource(
    `matter-comms:${matterId}:${reloadNonce}`,
    (signal) => parity.matterCommunications(matterId, signal),
  );
  const linkedClients = useResource(
    `matter-email-clients:${matterId}:${reloadNonce}`,
    async (signal) => {
      try {
        return await parity.listMatterClients(matterId, signal);
      } catch {
        return [];
      }
    },
    emailOpen,
  );
  const emailTemplates = useResource(
    `matter-email-templates:${matterId}:${reloadNonce}`,
    async (signal) => {
      try {
        return await parity.listMatterEmailTemplates(matterId, signal);
      } catch {
        return [];
      }
    },
    emailOpen,
  );

  const resetPreview = () => {
    setEmailPreview(null);
    setEmailErr(null);
  };

  const handleAttachEmailFile = async () => {
    if (emailBusyRef.current || emailBusy) return;
    emailBusyRef.current = true;
    setEmailBusy(true);
    setEmailErr(null);
    try {
      const picked = await pickBoundedDocumentBytes({
        maxBytes: 15 * 1024 * 1024,
      });
      if (!picked) return;
      try {
        const uploaded = await parity.uploadMatterEmailAttachment(
          matterId,
          picked,
        );
        setEmailAttachments((prev) => [...prev, uploaded]);
        setEmailPreview(null);
        toast.show(`Attached ${uploaded.filename}.`, "success");
      } finally {
        picked.bytes.fill(0);
      }
    } catch (e) {
      setEmailErr(mutationFailureMessage(e));
    } finally {
      emailBusyRef.current = false;
      setEmailBusy(false);
    }
  };

  const handlePreviewEmail = async () => {
    if (emailBusyRef.current || emailBusy) return;
    const recipientEmail = emailTo.trim();
    if (!recipientEmail || !recipientEmail.includes("@")) {
      setEmailErr("Enter a valid recipient email address.");
      return;
    }
    if (
      !selectedTemplateId &&
      (emailSubject.trim().length < 2 || emailBody.trim().length < 2)
    ) {
      setEmailErr("Enter a subject and message body, or choose a template.");
      return;
    }
    emailBusyRef.current = true;
    setEmailBusy(true);
    setEmailErr(null);
    try {
      const preview = await parity.previewMatterEmail(matterId, {
        template_id: selectedTemplateId,
        subject: emailSubject.trim() || null,
        body: emailBody.trim() || null,
        recipient_email: recipientEmail,
        recipient_name: emailToName.trim() || null,
        client_id: selectedClientId,
        attachment_ids: emailAttachments.map((a) => a.attachment_id),
      });
      setEmailPreview(preview);
    } catch (e) {
      setEmailErr(mutationFailureMessage(e));
    } finally {
      emailBusyRef.current = false;
      setEmailBusy(false);
    }
  };

  const handleSendEmail = async () => {
    if (emailBusyRef.current || emailBusy) return;
    if (!emailPreview?.preview_token) {
      setEmailErr("Preview the email before sending.");
      return;
    }
    emailBusyRef.current = true;
    setEmailBusy(true);
    setEmailErr(null);
    try {
      await parity.sendMatterEmail(matterId, {
        template_id: selectedTemplateId,
        subject: emailSubject.trim() || null,
        body: emailBody.trim() || null,
        recipient_email: emailTo.trim(),
        recipient_name: emailToName.trim() || null,
        client_id: selectedClientId,
        attachment_ids: emailAttachments.map((a) => a.attachment_id),
        preview_token: emailPreview.preview_token,
      });
      setEmailOpen(false);
      setEmailTo("");
      setEmailToName("");
      setSelectedClientId(null);
      setSelectedTemplateId(null);
      setEmailSubject("");
      setEmailBody("");
      setEmailAttachments([]);
      setEmailPreview(null);
      toast.show("Email sent and logged to communications.", "success");
      comms.reload();
    } catch (e) {
      setEmailErr(mutationFailureMessage(e));
    } finally {
      emailBusyRef.current = false;
      setEmailBusy(false);
    }
  };

  if (comms.resource.state === "loading") return <SkeletonRows count={3} />;
  if (comms.resource.state === "error")
    return (
      <InlineBanner
        tone="danger"
        message={comms.resource.error.message}
        actionLabel="Retry"
        onAction={comms.reload}
      />
    );

  const clientContacts =
    linkedClients.resource.state === "ready"
      ? linkedClients.resource.data
      : [];
  const templates =
    emailTemplates.resource.state === "ready"
      ? emailTemplates.resource.data
      : [];

  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
        {canSendEmail ? (
          <ActionChip
            testID="comms-compose-email-btn"
            label="Compose & send email"
            icon="mail-outline"
            variant="primary"
            onPress={() => {
              setEmailErr(null);
              setEmailPreview(null);
              setEmailOpen(true);
            }}
          />
        ) : null}
        {canWrite ? (
          <ActionChip
            testID="comms-log-btn"
            label="Log communication"
            icon="chatbox-ellipses-outline"
            variant="secondary"
            onPress={() => {
              setErr(null);
              setOpen(true);
            }}
          />
        ) : null}
      </View>
      {comms.resource.data.length === 0 ? (
        <Empty
          icon="chatbox-ellipses-outline"
          title="No communications logged"
          message="Record client calls, conferences, emails, or opposing counsel exchanges here."
        />
      ) : (
        comms.resource.data.map((c) => (
          <SurfaceCard key={c.id} accentColor={colors.info}>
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
                  styles.sectionLabel,
                  { color: colors.info, flex: 1, minWidth: 0 },
                ]}
              >
                {formatEnumLabel(c.channel)} · {formatEnumLabel(c.direction)}
              </Text>
              <Text style={[styles.mono, { flexShrink: 0 }]}>
                {formatShortDate(c.occurred_at || c.created_at)}
              </Text>
            </View>
            {c.subject ? (
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                {c.subject}
              </Text>
            ) : null}
            {c.recipient_name || c.recipient_email ? (
              <Text style={styles.label}>
                With:{" "}
                {[c.recipient_name, c.recipient_email]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            ) : null}
            <Text selectable style={styles.body}>
              {c.body}
            </Text>
          </SurfaceCard>
        ))
      )}

      <SheetModal
        testID="comms-compose-email-sheet"
        visible={emailOpen}
        title="Compose & send email"
        subtitle="Select a linked client or enter an external email, preview the rendered message, then send."
        closeDisabled={emailBusy}
        onClose={() => {
          if (!emailBusy) setEmailOpen(false);
        }}
      >
        {!emailPreview ? (
          <View style={{ gap: 10 }}>
            {clientContacts.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Linked matter clients</Text>
                <View style={[styles.row, { flexWrap: "wrap", gap: 6 }]}>
                  {clientContacts.map((cl) => (
                    <ActionChip
                      key={cl.client_id}
                      testID={`comms-email-client-${cl.client_id}`}
                      label={
                        cl.primary_contact_email
                          ? `${cl.client_name} (${cl.primary_contact_email})`
                          : cl.client_name
                      }
                      variant={
                        selectedClientId === cl.client_id
                          ? "selected"
                          : "outline"
                      }
                      onPress={() => {
                        setSelectedClientId(cl.client_id);
                        setEmailTo(cl.primary_contact_email ?? "");
                        setEmailToName(
                          cl.primary_contact_name || cl.client_name,
                        );
                        resetPreview();
                      }}
                    />
                  ))}
                </View>
              </View>
            ) : null}
            <FocusedInput
              testID="comms-email-to"
              label="Recipient email *"
              value={emailTo}
              onChangeText={(val) => {
                setEmailTo(val);
                if (selectedClientId) {
                  const matched = clientContacts.find(
                    (cl) => cl.client_id === selectedClientId,
                  );
                  const expected = (matched?.primary_contact_email ?? "")
                    .trim()
                    .toLowerCase();
                  if (!expected || val.trim().toLowerCase() !== expected) {
                    setSelectedClientId(null);
                  }
                }
                resetPreview();
              }}
              placeholder="client@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <FocusedInput
              testID="comms-email-name"
              label="Recipient name (optional)"
              value={emailToName}
              onChangeText={(val) => {
                setEmailToName(val);
                resetPreview();
              }}
              placeholder="Client or counsel name"
            />
            {templates.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Email template (optional)</Text>
                <FilterChipRow<string>
                  value={selectedTemplateId ?? "__manual__"}
                  onChange={(val) => {
                    if (val === "__manual__") {
                      setSelectedTemplateId(null);
                    } else {
                      const tpl = templates.find((t) => t.id === val);
                      setSelectedTemplateId(val);
                      if (tpl) {
                        setEmailSubject(tpl.subject_template);
                        setEmailBody(tpl.body_template);
                      }
                    }
                    resetPreview();
                  }}
                  options={[
                    { value: "__manual__", label: "Manual email" },
                    ...templates.map((t) => ({ value: t.id, label: t.name })),
                  ]}
                />
              </View>
            ) : null}
            <FocusedInput
              testID="comms-email-subject"
              label="Subject *"
              value={emailSubject}
              onChangeText={(val) => {
                setEmailSubject(val);
                resetPreview();
              }}
              placeholder="e.g., Update on hearing scheduled for next week"
            />
            <FocusedInput
              testID="comms-email-body"
              label="Message *"
              value={emailBody}
              onChangeText={(val) => {
                setEmailBody(val);
                resetPreview();
              }}
              placeholder="Write your update for the client..."
              multiline
              numberOfLines={5}
            />
            <View style={{ gap: 6 }}>
              <ActionChip
                testID="comms-email-attach-btn"
                label={emailBusy ? "Uploading..." : "Attach supporting file"}
                icon="document-attach-outline"
                variant="outline"
                disabled={emailBusy}
                onPress={() => void handleAttachEmailFile()}
              />
              {emailAttachments.map((att) => (
                <View
                  key={att.attachment_id}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text
                    style={[styles.label, { flex: 1, minWidth: 0 }]}
                    numberOfLines={1}
                  >
                    {att.filename}
                  </Text>
                  <ActionChip
                    label="Remove"
                    icon="close-outline"
                    variant="ghost"
                    onPress={() =>
                      setEmailAttachments((prev) =>
                        prev.filter((a) => a.attachment_id !== att.attachment_id),
                      )
                    }
                  />
                </View>
              ))}
            </View>
            {emailErr ? <InlineBanner tone="danger" message={emailErr} /> : null}
            <ActionChip
              testID="comms-email-preview-btn"
              label={emailBusy ? "Preparing preview..." : "Preview email"}
              icon="eye-outline"
              variant="primary"
              fullWidth
              disabled={emailBusy}
              onPress={() => void handlePreviewEmail()}
            />
          </View>
        ) : (
          <View testID="comms-email-preview-card" style={{ gap: 10 }}>
            <InlineBanner
              tone="info"
              message="Review the exact rendered email below before sending."
            />
            {emailPreview.missing_variables.length > 0 ? (
              <InlineBanner
                tone="warning"
                message={`Unresolved template placeholders: ${emailPreview.missing_variables.join(", ")}`}
              />
            ) : null}
            <SurfaceCard>
              <Fact
                label="To"
                value={
                  emailToName.trim()
                    ? `${emailToName.trim()} <${emailTo.trim()}>`
                    : emailTo.trim()
                }
              />
              <Fact label="Subject" value={emailPreview.subject} />
              <Text selectable style={styles.body}>
                {emailPreview.body}
              </Text>
              {emailPreview.attachments.length > 0 ? (
                <Fact
                  label="Attachments"
                  value={emailPreview.attachments
                    .map((a) => a.filename)
                    .join(", ")}
                />
              ) : null}
            </SurfaceCard>
            {emailErr ? <InlineBanner tone="danger" message={emailErr} /> : null}
            <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
              <ActionChip
                testID="comms-email-edit-btn"
                label="Edit message"
                icon="arrow-back-outline"
                variant="outline"
                disabled={emailBusy}
                onPress={() => setEmailPreview(null)}
              />
              <ActionChip
                testID="comms-email-send-btn"
                label={emailBusy ? "Sending..." : "Confirm & send"}
                icon="send-outline"
                variant="primary"
                disabled={emailBusy || !emailPreview.preview_token}
                onPress={() => void handleSendEmail()}
              />
            </View>
          </View>
        )}
      </SheetModal>

      <SheetModal
        visible={open}
        title="Log communication"
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setOpen(false);
        }}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Channel</Text>
          <FilterChipRow
            value={channel}
            onChange={setChannel}
            options={[
              { value: "phone", label: "Call" },
              { value: "meeting", label: "Meeting" },
              { value: "email", label: "Email" },
              { value: "note", label: "Note" },
            ]}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Direction</Text>
          <FilterChipRow
            value={direction}
            onChange={setDirection}
            options={[
              { value: "outbound", label: "Outbound" },
              { value: "inbound", label: "Inbound" },
            ]}
          />
        </View>
        <FocusedInput
          label="Subject (optional)"
          value={subject}
          onChangeText={setSubject}
          placeholder="e.g., Pre-hearing client conference"
        />
        <FocusedInput
          label="Counterparty / Client / Counsel"
          value={recipient}
          onChangeText={setRecipient}
          placeholder="Client or counsel name"
        />
        <FocusedInput
          label="Summary of discussion *"
          value={body}
          onChangeText={setBody}
          placeholder="Summary of discussion or instructions..."
          multiline
          numberOfLines={4}
        />
        {err ? <InlineBanner tone="danger" message={err} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save log"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving || body.trim().length < 2}
          onPress={async () => {
            if (logBusyRef.current || saving) return;
            logBusyRef.current = true;
            setSaving(true);
            setErr(null);
            try {
              await parity.createCommunication(matterId, {
                channel,
                direction,
                subject: subject.trim() || null,
                recipient_name: recipient.trim() || null,
                body: body.trim(),
              });
              setOpen(false);
              setSubject("");
              setRecipient("");
              setBody("");
              toast.show("Communication logged.", "success");
              comms.reload();
            } catch (e) {
              setErr(mutationFailureMessage(e));
            } finally {
              logBusyRef.current = false;
              setSaving(false);
            }
          }}
        />
      </SheetModal>
    </View>
  );
}

// ============================================================================
// MATTER TIMELINE PANEL
// ============================================================================
export function MatterTimelinePanel({
  matterId,
  parity,
  reloadNonce = 0,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  reloadNonce?: number;
}) {
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const timeline = useResource(
    `matter-timeline:${matterId}:${sort}:${reloadNonce}`,
    (signal) => parity.matterTimeline(matterId, sort, signal),
  );

  return (
    <View style={{ gap: 10 }}>
      <FilterChipRow
        value={sort}
        onChange={setSort}
        options={[
          { value: "desc", label: "Newest first" },
          { value: "asc", label: "Chronological" },
        ]}
      />
      {timeline.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : timeline.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={timeline.resource.error.message}
          actionLabel="Retry"
          onAction={timeline.reload}
        />
      ) : timeline.resource.data.length === 0 ? (
        <Empty
          icon="git-commit-outline"
          title="No timeline events"
          message="Hearings, court orders, documents, tasks, and deadlines appear chronologically here."
        />
      ) : (
        timeline.resource.data.map((ev) => (
          <SurfaceCard
            key={ev.id}
            accentColor={
              ev.event_type === "hearing" || ev.event_type === "court_order"
                ? colors.brand
                : ev.event_type === "deadline"
                  ? colors.danger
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
                  styles.sectionLabel,
                  { color: colors.brand, flex: 1, minWidth: 0 },
                ]}
              >
                {formatEnumLabel(ev.event_type)}
              </Text>
              <Text style={[styles.mono, { flexShrink: 0 }]}>
                {formatShortDate(ev.event_date)}
              </Text>
            </View>
            <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
              {ev.title}
            </Text>
            {ev.summary ? <Text style={styles.muted}>{ev.summary}</Text> : null}
            {ev.status ? <StatusMarker status={ev.status} /> : null}
          </SurfaceCard>
        ))
      )}
    </View>
  );
}

// ============================================================================
// MATTER STATUTES PANEL (Wired Add & Remove statutory provisions)
// ============================================================================
export function MatterStatutesPanel({
  matterId,
  parity,
  canWrite = true,
  reloadNonce = 0,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  canWrite?: boolean;
  reloadNonce?: number;
}) {
  const toast = useToast();
  const [linkOpen, setLinkOpen] = useState(false);
  const [statuteFilter, setStatuteFilter] = useState("");
  const [selectedStatute, setSelectedStatute] = useState<{
    id: string;
    short_name: string;
  } | null>(null);
  const [sectionFilter, setSectionFilter] = useState("");
  const [selectedSection, setSelectedSection] = useState<{
    id: string;
    section_number: string;
    section_label: string | null;
  } | null>(null);
  const [relevance, setRelevance] = useState<"cited" | "opposing" | "context">("cited");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<MatterStatuteRef | null>(null);
  const [removeErr, setRemoveErr] = useState<string | null>(null);
  const statuteBusyRef = useRef(false);

  const statutes = useResource(
    `matter-statutes:${matterId}:${reloadNonce}`,
    (signal) => parity.matterStatutes(matterId, signal),
  );
  const catalog = useResource(
    "statutes-lite",
    (signal) => parity.listStatutesLite(signal),
    linkOpen,
  );
  const sections = useResource(
    `statute-secs-lite:${selectedStatute?.id ?? ""}`,
    (signal) => parity.listStatuteSectionsLite(selectedStatute!.id, signal),
    linkOpen && Boolean(selectedStatute),
  );

  if (statutes.resource.state === "loading") return <SkeletonRows count={3} />;
  if (statutes.resource.state === "error")
    return (
      <InlineBanner
        tone="danger"
        message={statutes.resource.error.message}
        actionLabel="Retry"
        onAction={statutes.reload}
      />
    );

  const allMatchingStatutes =
    catalog.resource.state === "ready"
      ? catalog.resource.data.filter((s) => {
          const q = statuteFilter.trim().toLowerCase();
          return (
            !q ||
            s.short_name.toLowerCase().includes(q) ||
            s.long_name.toLowerCase().includes(q)
          );
        })
      : [];
  const filteredStatutes = allMatchingStatutes.slice(0, 12);

  const allMatchingSections =
    sections.resource.state === "ready"
      ? sections.resource.data.filter((s) => {
          const q = sectionFilter.trim().toLowerCase();
          return (
            !q ||
            s.section_number.toLowerCase().includes(q) ||
            (s.section_label ?? "").toLowerCase().includes(q)
          );
        })
      : [];
  const filteredSections = allMatchingSections.slice(0, 15);

  return (
    <View style={{ gap: 10 }}>
      {canWrite ? (
        <ActionChip
          label="Link statutory provision"
          icon="add"
          variant="primary"
          onPress={() => {
            setSelectedStatute(null);
            setSelectedSection(null);
            setStatuteFilter("");
            setSectionFilter("");
            setNotes("");
            setErr(null);
            setLinkOpen(true);
          }}
        />
      ) : null}

      {statutes.resource.data.length === 0 ? (
        <Empty
          icon="book-outline"
          title="No linked statutory provisions"
          message="Link bare act sections to track cited and opposing statutory authorities on this matter."
        />
      ) : (
        statutes.resource.data.map((ref) => (
          <SurfaceCard key={ref.id} accentColor={colors.info}>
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
                {ref.statute_short_name} · Sec. {ref.section_number}
              </Text>
              <View style={{ flexShrink: 0 }}>
                <StatusMarker status={ref.relevance} />
              </View>
            </View>
            {ref.section_label ? <Text style={styles.muted}>{ref.section_label}</Text> : null}
            {ref.notes ? <Text style={styles.body}>{ref.notes}</Text> : null}
            {canWrite ? (
              <ActionChip
                label="Remove"
                icon="close-outline"
                variant="ghost"
                onPress={() => {
                  setRemoveErr(null);
                  setRemoveTarget(ref);
                }}
              />
            ) : null}
          </SurfaceCard>
        ))
      )}

      <SheetModal
        visible={linkOpen}
        title="Link statutory provision"
        subtitle="Pick a bare act and section from the verified catalog."
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setLinkOpen(false);
        }}
      >
        {!selectedStatute ? (
          <>
            <SearchBar
              value={statuteFilter}
              onChangeText={setStatuteFilter}
              onClear={() => setStatuteFilter("")}
              placeholder="Filter bare acts..."
            />
            {catalog.resource.state === "loading" ? (
              <SkeletonRows count={3} />
            ) : catalog.resource.state === "error" ? (
              <InlineBanner
                tone="danger"
                message={catalog.resource.error.message}
                actionLabel="Retry"
                onAction={catalog.reload}
              />
            ) : (
              <View style={{ gap: 6 }}>
                {filteredStatutes.map((st) => (
                  <SurfaceCard
                    key={st.id}
                    padding={11}
                    onPress={() => {
                      setSectionFilter("");
                      setSelectedSection(null);
                      setSelectedStatute({ id: st.id, short_name: st.short_name });
                    }}
                  >
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14.5 }}>
                      {st.short_name}
                    </Text>
                    <Text style={styles.label} numberOfLines={1}>
                      {st.long_name}
                    </Text>
                  </SurfaceCard>
                ))}
                {allMatchingStatutes.length > filteredStatutes.length ? (
                  <Text testID="statutes-acts-truncated" style={styles.muted}>
                    Showing first {filteredStatutes.length} of {allMatchingStatutes.length} matching acts. Type to narrow results.
                  </Text>
                ) : null}
              </View>
            )}
          </>
        ) : !selectedSection ? (
          <>
            <ActionChip
              testID="statutes-change-act"
              label={`Change act (${selectedStatute.short_name})`}
              icon="arrow-back-outline"
              variant="outline"
              onPress={() => {
                setSelectedStatute(null);
                setSectionFilter("");
              }}
            />
            <SearchBar
              value={sectionFilter}
              onChangeText={setSectionFilter}
              onClear={() => setSectionFilter("")}
              placeholder="Filter section number or title..."
            />
            {sections.resource.state === "loading" ? (
              <SkeletonRows count={3} />
            ) : sections.resource.state === "error" ? (
              <InlineBanner
                tone="danger"
                message={sections.resource.error.message}
                actionLabel="Retry"
                onAction={sections.reload}
              />
            ) : (
              <View style={{ gap: 6 }}>
                {filteredSections.map((sec) => (
                  <SurfaceCard
                    key={sec.id}
                    padding={11}
                    onPress={() => setSelectedSection(sec)}
                  >
                    <Text style={[styles.mono, { color: colors.info, fontFamily: fonts.sansBold }]}>
                      Section {sec.section_number}
                    </Text>
                    {sec.section_label ? (
                      <Text style={styles.muted} numberOfLines={2}>
                        {sec.section_label}
                      </Text>
                    ) : null}
                  </SurfaceCard>
                ))}
                {allMatchingSections.length > filteredSections.length ? (
                  <Text testID="statutes-sections-truncated" style={styles.muted}>
                    Showing first {filteredSections.length} of {allMatchingSections.length} matching sections. Type to narrow results.
                  </Text>
                ) : null}
              </View>
            )}
          </>
        ) : (
          <>
            <SurfaceCard padding={11}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                {selectedStatute.short_name} · Section {selectedSection.section_number}
              </Text>
              {selectedSection.section_label ? (
                <Text style={styles.label}>{selectedSection.section_label}</Text>
              ) : null}
            </SurfaceCard>
            <ActionChip
              label="Change section"
              variant="ghost"
              onPress={() => setSelectedSection(null)}
            />
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Relevance</Text>
              <FilterChipRow<"cited" | "opposing" | "context">
                value={relevance}
                onChange={setRelevance}
                options={[
                  { value: "cited", label: "Cited by us" },
                  { value: "opposing", label: "Opposing" },
                  { value: "context", label: "Context" },
                ]}
              />
            </View>
            <FocusedInput
              label="Notes (optional)"
              value={notes}
              onChangeText={setNotes}
              placeholder="How this provision applies to the matter..."
              multiline
              numberOfLines={3}
            />
            {err ? <InlineBanner tone="danger" message={err} /> : null}
            <ActionChip
              label={saving ? "Linking..." : "Link provision"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={saving}
              onPress={async () => {
                if (statuteBusyRef.current || saving) return;
                statuteBusyRef.current = true;
                setSaving(true);
                setErr(null);
                try {
                  await parity.addMatterStatute(matterId, {
                    section_id: selectedSection.id,
                    relevance,
                    notes: notes.trim() || null,
                  });
                  setLinkOpen(false);
                  toast.show("Statutory provision linked.", "success");
                  statutes.reload();
                } catch (e) {
                  setErr(mutationFailureMessage(e));
                } finally {
                  statuteBusyRef.current = false;
                  setSaving(false);
                }
              }}
            />
          </>
        )}
      </SheetModal>

      <ConfirmSheet
        visible={Boolean(removeTarget)}
        title="Remove linked statutory provision?"
        message={
          removeTarget
            ? `Unlink ${removeTarget.statute_short_name} Section ${removeTarget.section_number} from this matter?`
            : ""
        }
        confirmLabel="Remove link"
        destructive
        busy={saving}
        error={removeErr}
        onCancel={() => {
          setRemoveErr(null);
          setRemoveTarget(null);
        }}
        onConfirm={async () => {
          if (!removeTarget || statuteBusyRef.current || saving) return;
          statuteBusyRef.current = true;
          setSaving(true);
          setRemoveErr(null);
          try {
            await parity.removeMatterStatute(matterId, removeTarget.id);
            setRemoveTarget(null);
            toast.show("Provision removed.", "success");
            statutes.reload();
          } catch (e) {
            const msg = mutationFailureMessage(e);
            setRemoveErr(msg);
            toast.show(msg, "danger");
          } finally {
            statuteBusyRef.current = false;
            setSaving(false);
          }
        }}
      />
    </View>
  );
}

// ============================================================================
// MATTER NOTICES INLINE (uses embedded=true — NO nested ScrollView!)
// ============================================================================
export function MatterNoticesInline({
  matterId,
  parity,
  capabilities,
  requestBytes,
  onOpenMatter,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  capabilities?: string[];
  requestBytes?: RequestBytes;
  onOpenMatter: (m: { id: string; matter_code: string; title: string }) => void;
}) {
  return (
    <NoticesScreen
      parity={parity}
      capabilities={capabilities}
      requestBytes={requestBytes}
      matterId={matterId}
      embedded
      onOpenMatter={onOpenMatter}
    />
  );
}

// ============================================================================
// MATTER STRATEGY & AI RECOMMENDATIONS PANEL
// ============================================================================
type MobileRecType =
  | "forum"
  | "authority"
  | "remedy"
  | "next_best_action"
  | "litigation_strategy";

const MOBILE_REC_ACTIONS: ReadonlyArray<{
  type: MobileRecType;
  label: string;
  subjectLabel: string;
  icon: "business-outline" | "library-outline" | "shield-checkmark-outline" | "sparkles-outline" | "compass-outline";
}> = [
  { type: "forum", label: "Forum", subjectLabel: "Forum recommendation", icon: "business-outline" },
  { type: "authority", label: "Authority", subjectLabel: "Authority recommendation", icon: "library-outline" },
  { type: "remedy", label: "Remedy", subjectLabel: "Remedy recommendation", icon: "shield-checkmark-outline" },
  { type: "next_best_action", label: "Next-best action", subjectLabel: "Next-best action", icon: "sparkles-outline" },
  { type: "litigation_strategy", label: "Strategy", subjectLabel: "Litigation strategy", icon: "compass-outline" },
];

export function MatterStrategyAiPanel({
  matterId,
  parity,
  asyncJobs,
  canWrite = true,
  reloadNonce = 0,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  canWrite?: boolean;
  reloadNonce?: number;
}) {
  const toast = useToast();
  const [openAdd, setOpenAdd] = useState(false);
  const [stTitle, setStTitle] = useState("");
  const [stBody, setStBody] = useState("");
  const [stErr, setStErr] = useState<string | null>(null);
  const [lawyerThinking, setLawyerThinking] = useState("");
  const [lastRecType, setLastRecType] = useState<MobileRecType>("forum");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{
    tone: "success" | "danger" | "info";
    text: string;
  } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<InteractiveRecommendation | null>(null);
  const [rejectErr, setRejectErr] = useState<string | null>(null);
  const strategyBusyRef = useRef(false);

  const strategy = useResource(
    `matter-strategy:${matterId}:${reloadNonce}`,
    (signal) => parity.matterStrategyEntries(matterId, signal),
  );
  const recs = useResource(
    `matter-recs:${matterId}:${reloadNonce}`,
    (signal) => parity.matterRecommendations(matterId, signal),
  );

  const recJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume: asyncJobs
      ? { matterId, kind: "recommendation_generate" }
      : undefined,
    onCompleted: () => {
      const text = "Generated new grounded recommendation for lawyer review.";
      setBanner({ tone: "success", text });
      toast.show(text, "success");
      recs.reload();
    },
  });

  const activeSubjectLabel =
    MOBILE_REC_ACTIONS.find((item) => item.type === lastRecType)?.subjectLabel ??
    "Recommendation";

  const triggerRecommendation = async (recType: MobileRecType) => {
    if (strategyBusyRef.current || busy || recJob.submitting || recJob.isActive) {
      return;
    }
    setLastRecType(recType);
    setBanner(null);
    const thinking = lawyerThinking.trim() || undefined;
    if (asyncJobs) {
      await recJob.start((r) =>
        r.enqueueRecommendation(matterId, {
          type: recType,
          ...(thinking ? { lawyer_thinking: thinking } : {}),
        }),
      );
      return;
    }
    strategyBusyRef.current = true;
    setBusy(true);
    try {
      await parity.generateRecommendation(matterId, {
        type: recType,
        ...(thinking ? { lawyer_thinking: thinking } : {}),
      });
      const text = "Generated new grounded recommendation for lawyer review.";
      setBanner({ tone: "success", text });
      toast.show(text, "success");
      recs.reload();
    } catch (e) {
      setBanner({ tone: "danger", text: mutationFailureMessage(e) });
    } finally {
      strategyBusyRef.current = false;
      setBusy(false);
    }
  };

  const decideRec = async (
    recId: string,
    decision: "accepted" | "deferred" | "rejected",
    label: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (strategyBusyRef.current || busy) return { ok: false };
    strategyBusyRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      await parity.decideRecommendation(recId, { decision });
      const text = `Recommendation ${label}.`;
      setBanner({ tone: "success", text });
      toast.show(text, "success");
      recs.reload();
      return { ok: true };
    } catch (e) {
      const msg = mutationFailureMessage(e);
      setBanner({ tone: "danger", text: msg });
      return { ok: false, error: msg };
    } finally {
      strategyBusyRef.current = false;
      setBusy(false);
    }
  };

  const generating = busy || recJob.submitting || recJob.isActive;

  return (
    <View style={{ gap: 12 }}>
      {banner ? <InlineBanner tone={banner.tone} message={banner.text} /> : null}
      <AsyncJobBanner
        testID="matter-rec-async-job-banner"
        subjectLabel={activeSubjectLabel}
        job={recJob.job}
        submitting={recJob.submitting}
        cancelling={recJob.cancelling}
        elapsedSeconds={recJob.elapsedSeconds}
        error={recJob.error}
        pollWarning={recJob.pollWarning}
        onCancel={() => void recJob.cancel()}
        onRefreshStatus={() => void recJob.refresh()}
        onRefreshSaved={() => {
          recJob.reset();
          recs.reload();
        }}
        onRetry={() => void triggerRecommendation(lastRecType)}
        onDismiss={recJob.reset}
      />
      {canWrite ? (
        <SurfaceCard padding={12}>
          <View style={styles.row}>
            <ActionChip
              label="Add strategy note"
              icon="add"
              variant="primary"
              onPress={() => {
                setStErr(null);
                setOpenAdd(true);
              }}
            />
          </View>
          <FocusedInput
            testID="strategy-lawyer-thinking-input"
            label="Lawyer thinking / strategic angle (optional)"
            value={lawyerThinking}
            onChangeText={setLawyerThinking}
            placeholder="e.g., Evaluate NCDRC vs State Commission jurisdiction or interim stay posture..."
            multiline
            numberOfLines={2}
          />
          <View style={styles.row}>
            {MOBILE_REC_ACTIONS.map((action) => (
              <ActionChip
                key={action.type}
                testID={`generate-rec-${action.type}`}
                label={
                  generating && lastRecType === action.type
                    ? `${action.label}…`
                    : action.label
                }
                icon={action.icon}
                variant={action.type === "forum" ? "secondary" : "outline"}
                disabled={generating}
                onPress={() => void triggerRecommendation(action.type)}
              />
            ))}
          </View>
        </SurfaceCard>
      ) : null}

      <SectionRule
        title="Strategy plan"
        count={strategy.resource.state === "ready" ? strategy.resource.data.length : undefined}
        icon="compass-outline"
      />
      {strategy.resource.state === "loading" ? (
        <SkeletonRows count={2} />
      ) : strategy.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={strategy.resource.error.message}
          actionLabel="Retry"
          onAction={strategy.reload}
        />
      ) : strategy.resource.data.length === 0 ? (
        <Empty
          icon="compass-outline"
          title="No strategy entries"
          message="Record litigation strategy plans, settlement posture, or key decisions here."
        />
      ) : (
        strategy.resource.data.map((entry) => (
          <SurfaceCard key={entry.id} accentColor={colors.brand}>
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
                {entry.title}
              </Text>
              <View style={{ flexShrink: 0 }}>
                <StatusMarker status={entry.status} />
              </View>
            </View>
            <Text selectable style={styles.body}>
              {entry.body}
            </Text>
          </SurfaceCard>
        ))
      )}

      <SectionRule
        title="AI recommendations"
        count={recs.resource.state === "ready" ? recs.resource.data.length : undefined}
        icon="sparkles-outline"
      />
      <InlineBanner
        tone="accent"
        message="AI recommendations require explicit lawyer review before accepting or relying on them."
      />
      {recs.resource.state === "loading" ? (
        <SkeletonRows count={2} />
      ) : recs.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={recs.resource.error.message}
          actionLabel="Retry"
          onAction={recs.reload}
        />
      ) : recs.resource.data.length === 0 ? (
        <Empty
          icon="sparkles-outline"
          title="No recommendations generated"
          message="Tap Generate AI advice to produce a source-grounded next-action analysis."
        />
      ) : (
        recs.resource.data.map((rec) => {
          const actionable = rec.status === "proposed" || rec.status === "deferred";
          return (
            <SurfaceCard key={rec.id} accentColor={colors.brand}>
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
                    styles.sectionLabel,
                    { color: colors.brand, flex: 1, minWidth: 0 },
                  ]}
                >
                  {formatEnumLabel(rec.type)} · {formatEnumLabel(rec.confidence)} confidence
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={rec.status} />
                </View>
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                {rec.title}
              </Text>
              <Text selectable style={styles.body}>
                {rec.rationale}
              </Text>
              {canWrite && actionable ? (
                <View style={styles.row}>
                  <ActionChip
                    label="Accept"
                    icon="checkmark-outline"
                    variant="primary"
                    disabled={busy}
                    onPress={() => void decideRec(rec.id, "accepted", "accepted")}
                  />
                  {rec.status !== "deferred" ? (
                    <ActionChip
                      label="Defer"
                      variant="outline"
                      disabled={busy}
                      onPress={() => void decideRec(rec.id, "deferred", "deferred")}
                    />
                  ) : null}
                  <ActionChip
                    label="Reject"
                    variant="danger"
                    disabled={busy}
                    onPress={() => {
                      setRejectErr(null);
                      setRejectTarget(rec);
                    }}
                  />
                </View>
              ) : null}
            </SurfaceCard>
          );
        })
      )}

      <SheetModal
        visible={openAdd}
        title="Add strategy entry"
        closeDisabled={busy}
        onClose={() => {
          if (!busy) setOpenAdd(false);
        }}
      >
        <FocusedInput
          label="Strategy heading *"
          value={stTitle}
          onChangeText={setStTitle}
          placeholder="e.g., Interim injunction hearing posture"
        />
        <FocusedInput
          label="Strategy plan & analysis *"
          value={stBody}
          onChangeText={setStBody}
          placeholder="Outline arguments, settlement bands, or escalation plan..."
          multiline
          numberOfLines={4}
        />
        {stErr ? <InlineBanner tone="danger" message={stErr} /> : null}
        <ActionChip
          label={busy ? "Saving..." : "Save strategy"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !stTitle.trim() || !stBody.trim()}
          onPress={async () => {
            if (strategyBusyRef.current || busy) return;
            strategyBusyRef.current = true;
            setBusy(true);
            setStErr(null);
            try {
              await parity.createStrategyEntry(matterId, {
                title: stTitle.trim(),
                body: stBody.trim(),
                entry_type: "plan",
                status: "active",
              });
              setOpenAdd(false);
              setStTitle("");
              setStBody("");
              toast.show("Strategy entry saved.", "success");
              strategy.reload();
            } catch (e) {
              setStErr(mutationFailureMessage(e));
            } finally {
              strategyBusyRef.current = false;
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      <ConfirmSheet
        testID="rec-reject-confirm"
        visible={Boolean(rejectTarget)}
        title="Reject AI recommendation?"
        message="This records an explicit attorney rejection in the matter decision trail."
        confirmLabel="Reject recommendation"
        destructive
        busy={busy}
        error={rejectErr}
        onCancel={() => {
          setRejectErr(null);
          setRejectTarget(null);
        }}
        onConfirm={async () => {
          if (!rejectTarget) return;
          setRejectErr(null);
          const res = await decideRec(rejectTarget.id, "rejected", "rejected");
          if (res.ok) {
            setRejectTarget(null);
          } else if (res.error) {
            setRejectErr(res.error);
          }
        }}
      />
    </View>
  );
}
