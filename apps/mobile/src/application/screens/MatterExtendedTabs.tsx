import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  RecordPickerField,
  RecordPickerSheet,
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
import { Empty } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, styles } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { localDay } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { mutationFailureMessage } from "../../domain/repository";
import type {
  CommunicationRecord,
  InteractiveRecommendation,
  MatterCreateInput,
  MatterStatuteRef,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";
import { NoticesScreen } from "./PracticeOpsScreen";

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
  const [clientPickerOpen, setClientPickerOpen] = useState(false);

  const [showMore, setShowMore] = useState(false);
  const [courtName, setCourtName] = useState("");
  const [courtSubtitle, setCourtSubtitle] = useState<string | null>(null);
  const [courtPickerOpen, setCourtPickerOpen] = useState(false);
  const [opposingParty, setOpposingParty] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [cnrNumber, setCnrNumber] = useState("");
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
    if (!dec22) return;
    const raw = (ecourtsInput || cnrNumber || caseNumber).trim();
    if (raw.length < 3) {
      setEcourtsNote({
        tone: "warning",
        message: "Enter a 16-character CNR or case number to lookup.",
      });
      return;
    }
    const isCnr = /^[A-Za-z]{4}[0-9A-Za-z]{12}$/.test(raw);
    setFetchingEcourts(true);
    setEcourtsNote(null);
    try {
      const res = await dec22.lookupMatterEcourts(
        isCnr ? { cnr_number: raw.toUpperCase() } : { case_number: raw },
      );
      if (res.found) {
        if (res.title) setTitle(res.title);
        if (res.court_name) setCourtName(res.court_name);
        if (res.case_number) setCaseNumber(res.case_number);
        if (res.cnr_number) setCnrNumber(res.cnr_number);
        if (res.client_name && !clientName) setClientName(res.client_name);
        if (res.opposing_party) setOpposingParty(res.opposing_party);
        if (res.filing_date) setFilingDate(res.filing_date);
        if (res.court_forum_number) setCourtForumNumber(res.court_forum_number);
        if (res.item_number) setItemNumber(res.item_number);
        if (res.judge_name) setJudgeName(res.judge_name);
        if (res.next_hearing_on) setNextHearingOn(res.next_hearing_on);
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
      setFetchingEcourts(false);
    }
  };

  const handleSave = async () => {
    if (title.trim().length < 3 || code.trim().length < 2) {
      setErr("Enter a matter title (3+ characters) and matter code (e.g., LIT-2026-001).");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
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
        filing_date: /^\d{4}-\d{2}-\d{2}$/.test(filingDate.trim())
          ? filingDate.trim()
          : null,
        court_forum_number: courtForumNumber.trim() || null,
        item_number: itemNumber.trim() || null,
        judge_name: judgeName.trim() || null,
        next_hearing_on: /^\d{4}-\d{2}-\d{2}$/.test(nextHearingOn.trim())
          ? nextHearingOn.trim()
          : null,
      });
      setTitle("");
      setCode("");
      setClientId(null);
      setClientName("");
      setClientSubtitle(null);
      setOpposingParty("");
      setCourtName("");
      setCourtSubtitle(null);
      setCaseNumber("");
      setCnrNumber("");
      setFilingDate("");
      setCourtForumNumber("");
      setItemNumber("");
      setJudgeName("");
      setNextHearingOn("");
      setEcourtsInput("");
      setEcourtsNote(null);
      setCodeCheck(null);
      toast.show("Matter created.", "success");
      onClose();
      onCreated(created);
    } catch (e) {
      setErr(mutationFailureMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="create-matter-modal"
      visible={visible}
      title="Open new matter"
      subtitle="Enter the essential register fields or auto-fill directly from eCourts."
      onClose={() => {
        if (!saving) onClose();
      }}
    >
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
        onPress={() => setClientPickerOpen(true)}
        onClear={() => {
          setClientId(null);
          setClientName("");
          setClientSubtitle(null);
        }}
      />

      <ActionChip
        testID="create-matter-more-toggle"
        label={showMore ? "Hide additional details" : "More details (court, room/item, judge, filing date)"}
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
            onPress={() => setCourtPickerOpen(true)}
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
          <FocusedInput
            testID="create-matter-filing-date"
            label="Date of filing (YYYY-MM-DD)"
            value={filingDate}
            onChangeText={setFilingDate}
            placeholder="2026-01-15"
            autoCapitalize="none"
          />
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

      <RecordPickerSheet
        testID="create-matter-client-picker"
        visible={clientPickerOpen}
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
        onClose={() => setClientPickerOpen(false)}
      />

      <RecordPickerSheet
        testID="create-matter-court-picker"
        visible={courtPickerOpen}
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
        onClose={() => setCourtPickerOpen(false)}
      />
    </SheetModal>
  );
}

// ============================================================================
// MATTER BILLING & TIME ENTRY PANEL (No silent 30-row cap)
// ============================================================================
export function MatterBillingPanel({
  matterId,
  parity,
  dec22,
  canWrite = true,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  canWrite?: boolean;
}) {
  const toast = useToast();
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

  const billing = useResource(`matter-billing:${matterId}`, (signal) =>
    parity.matterBilling(matterId, signal),
  );
  const emailLogs = useResource(
    `invoice-email-log:${matterId}:${emailLogInvoice?.id ?? ""}`,
    (signal) =>
      dec22 && emailLogInvoice
        ? dec22.listInvoiceNotifications(matterId, emailLogInvoice.id, signal)
        : Promise.resolve([]),
    Boolean(dec22 && emailLogInvoice),
  );

  if (billing.resource.state === "loading") return <SkeletonRows count={3} />;
  if (billing.resource.state === "error")
    return (
      <InlineBanner
        tone="danger"
        message={billing.resource.error.message}
        actionLabel="Retry"
        onAction={billing.reload}
      />
    );

  const { time_entries, invoices } = billing.resource.data;
  const totalMinutes = time_entries.reduce((sum, e) => sum + e.duration_minutes, 0);
  const uninvoicedCount = time_entries.filter((e) => e.billable && !e.is_invoiced).length;
  const visibleEntries = time_entries.slice(0, entryLimit);
  const remainingEntries = Math.max(0, time_entries.length - visibleEntries.length);

  return (
    <View style={{ gap: 12 }}>
      <CounterStrip
        items={[
          { key: "hrs", label: "Hours logged", value: (totalMinutes / 60).toFixed(1), tone: "info" },
          { key: "uninv", label: "Uninvoiced", value: uninvoicedCount, tone: "warning" },
          { key: "inv", label: "Invoices", value: invoices.length },
        ]}
      />
      {canWrite ? (
        <ActionChip
          label="Log time entry"
          icon="time-outline"
          variant="primary"
          onPress={() => {
            setErr(null);
            setLogOpen(true);
          }}
        />
      ) : null}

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
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.mono, { fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.ink }]}>
                  {e.duration_minutes} min · {formatShortDate(e.work_date)}
                </Text>
                <StatusMarker
                  status={e.is_invoiced ? "paid" : e.billable ? "active" : "draft"}
                  label={e.is_invoiced ? "Invoiced" : e.billable ? "Billable" : "Non-billable"}
                />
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
        invoices.map((inv) => (
          <SurfaceCard key={inv.id} accentColor={colors.brand}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.mono, { fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.ink }]}>
                {inv.invoice_number || "Draft invoice"}
              </Text>
              <StatusMarker status={inv.status} />
            </View>
            <Text style={[styles.mono, { fontSize: 16, fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.ink }]}>
              {formatMoneyMinor(inv.total_amount_minor, inv.currency)}
            </Text>
            <Text style={styles.muted}>
              {[
                inv.issued_on ? `Issued ${formatShortDate(inv.issued_on)}` : null,
                inv.due_on ? `Due ${formatShortDate(inv.due_on)}` : null,
                inv.balance_due_minor > 0
                  ? `Balance ${formatMoneyMinor(inv.balance_due_minor, inv.currency)}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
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
          </SurfaceCard>
        ))
      )}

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
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <StatusMarker status={log.status} label={formatEnumLabel(log.status)} />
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
            const mins = Number.parseInt(minutes.trim(), 10);
            if (!Number.isFinite(mins) || mins < 1 || mins > 1440 || description.trim().length < 2) {
              setErr("Enter valid minutes (1–1440) and a description.");
              return;
            }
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
              setSaving(false);
            }
          }}
        />
      </SheetModal>
    </View>
  );
}

// ============================================================================
// MATTER COMMUNICATIONS PANEL (Labeled fields + in-modal errors)
// ============================================================================
export function MatterCommsPanel({
  matterId,
  parity,
  canWrite = true,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  canWrite?: boolean;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<CommunicationRecord["channel"]>("phone");
  const [direction, setDirection] = useState<CommunicationRecord["direction"]>("outbound");
  const [subject, setSubject] = useState("");
  const [recipient, setRecipient] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const comms = useResource(`matter-comms:${matterId}`, (signal) =>
    parity.matterCommunications(matterId, signal),
  );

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

  return (
    <View style={{ gap: 10 }}>
      {canWrite ? (
        <ActionChip
          label="Log communication"
          icon="chatbox-ellipses-outline"
          variant="primary"
          onPress={() => {
            setErr(null);
            setOpen(true);
          }}
        />
      ) : null}
      {comms.resource.data.length === 0 ? (
        <Empty
          icon="chatbox-ellipses-outline"
          title="No communications logged"
          message="Record client calls, conferences, emails, or opposing counsel exchanges here."
        />
      ) : (
        comms.resource.data.map((c) => (
          <SurfaceCard key={c.id} accentColor={colors.info}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.info }]}>
                {formatEnumLabel(c.channel)} · {formatEnumLabel(c.direction)}
              </Text>
              <Text style={styles.mono}>{formatShortDate(c.occurred_at || c.created_at)}</Text>
            </View>
            {c.subject ? (
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                {c.subject}
              </Text>
            ) : null}
            {c.recipient_name ? (
              <Text style={styles.label}>With: {c.recipient_name}</Text>
            ) : null}
            <Text selectable style={styles.body}>
              {c.body}
            </Text>
          </SurfaceCard>
        ))
      )}

      <SheetModal
        visible={open}
        title="Log communication"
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
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
}) {
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const timeline = useResource(`matter-timeline:${matterId}:${sort}`, (signal) =>
    parity.matterTimeline(matterId, sort, signal),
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
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.brand }]}>
                {formatEnumLabel(ev.event_type)}
              </Text>
              <Text style={styles.mono}>{formatShortDate(ev.event_date)}</Text>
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
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  canWrite?: boolean;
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

  const statutes = useResource(`matter-statutes:${matterId}`, (signal) =>
    parity.matterStatutes(matterId, signal),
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

  const filteredStatutes =
    catalog.resource.state === "ready"
      ? catalog.resource.data
          .filter((s) => {
            const q = statuteFilter.trim().toLowerCase();
            return (
              !q ||
              s.short_name.toLowerCase().includes(q) ||
              s.long_name.toLowerCase().includes(q)
            );
          })
          .slice(0, 12)
      : [];

  const filteredSections =
    sections.resource.state === "ready"
      ? sections.resource.data
          .filter((s) => {
            const q = sectionFilter.trim().toLowerCase();
            return (
              !q ||
              s.section_number.toLowerCase().includes(q) ||
              (s.section_label ?? "").toLowerCase().includes(q)
            );
          })
          .slice(0, 15)
      : [];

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
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1 }}>
                {ref.statute_short_name} · Sec. {ref.section_number}
              </Text>
              <StatusMarker status={ref.relevance} />
            </View>
            {ref.section_label ? <Text style={styles.muted}>{ref.section_label}</Text> : null}
            {ref.notes ? <Text style={styles.body}>{ref.notes}</Text> : null}
            {canWrite ? (
              <ActionChip
                label="Remove"
                icon="close-outline"
                variant="ghost"
                onPress={() => setRemoveTarget(ref)}
              />
            ) : null}
          </SurfaceCard>
        ))
      )}

      <SheetModal
        visible={linkOpen}
        title="Link statutory provision"
        subtitle="Pick a bare act and section from the verified catalog."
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
                    onPress={() => setSelectedStatute({ id: st.id, short_name: st.short_name })}
                  >
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14.5 }}>
                      {st.short_name}
                    </Text>
                    <Text style={styles.label} numberOfLines={1}>
                      {st.long_name}
                    </Text>
                  </SurfaceCard>
                ))}
              </View>
            )}
          </>
        ) : !selectedSection ? (
          <>
            <ActionChip
              label={`Change act (${selectedStatute.short_name})`}
              icon="arrow-back-outline"
              variant="outline"
              onPress={() => setSelectedStatute(null)}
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
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return;
          setSaving(true);
          try {
            await parity.removeMatterStatute(matterId, removeTarget.id);
            setRemoveTarget(null);
            toast.show("Provision removed.", "success");
            statutes.reload();
          } catch (e) {
            toast.show(mutationFailureMessage(e), "danger");
            setRemoveTarget(null);
          } finally {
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
  onOpenMatter,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  capabilities?: string[];
  onOpenMatter: (m: { id: string; matter_code: string; title: string }) => void;
}) {
  return (
    <NoticesScreen
      parity={parity}
      capabilities={capabilities}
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
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  canWrite?: boolean;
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

  const strategy = useResource(`matter-strategy:${matterId}`, (signal) =>
    parity.matterStrategyEntries(matterId, signal),
  );
  const recs = useResource(`matter-recs:${matterId}`, (signal) =>
    parity.matterRecommendations(matterId, signal),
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
    if (busy || recJob.submitting || recJob.isActive) return;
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
      setBusy(false);
    }
  };

  const decideRec = async (
    recId: string,
    decision: "accepted" | "deferred" | "rejected",
    label: string,
  ): Promise<boolean> => {
    setBusy(true);
    setBanner(null);
    try {
      await parity.decideRecommendation(recId, { decision });
      const text = `Recommendation ${label}.`;
      setBanner({ tone: "success", text });
      toast.show(text, "success");
      recs.reload();
      return true;
    } catch (e) {
      setBanner({ tone: "danger", text: mutationFailureMessage(e) });
      return false;
    } finally {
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
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1 }}>
                {entry.title}
              </Text>
              <StatusMarker status={entry.status} />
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
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.sectionLabel, { color: colors.brand }]}>
                  {formatEnumLabel(rec.type)} · {formatEnumLabel(rec.confidence)} confidence
                </Text>
                <StatusMarker status={rec.status} />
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
                    onPress={() => setRejectTarget(rec)}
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
              setBusy(false);
            }
          }}
        />
      </SheetModal>

      <ConfirmSheet
        visible={Boolean(rejectTarget)}
        title="Reject AI recommendation?"
        message="This records an explicit attorney rejection in the matter decision trail."
        confirmLabel="Reject recommendation"
        destructive
        busy={busy}
        onCancel={() => setRejectTarget(null)}
        onConfirm={async () => {
          if (!rejectTarget) return;
          const ok = await decideRec(rejectTarget.id, "rejected", "rejected");
          if (ok) setRejectTarget(null);
        }}
      />
    </View>
  );
}
