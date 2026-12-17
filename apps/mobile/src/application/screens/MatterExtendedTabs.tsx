import React, { useState } from "react";
import { Text, TextInput, View } from "react-native";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  InlineBanner,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatMoneyMinor,
  formatShortDate,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, styles } from "../../components/theme";
import { localDay } from "../../domain/contracts";
import { readFailure } from "../../domain/repository";
import type {
  CommunicationRecord,
  MatterCreateInput,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useResource } from "../useResource";
import { NoticesScreen } from "./PracticeOpsScreen";

// ============================================================================
// CREATE MATTER MODAL (max 4 required fields per .impeccable.md rule R1)
// ============================================================================
export function CreateMatterModal({
  visible,
  parity,
  onClose,
  onCreated,
}: {
  visible: boolean;
  parity: WorkspaceParityRepository;
  onClose: () => void;
  onCreated: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const [practiceArea, setPracticeArea] = useState("Commercial Litigation");
  const [forumLevel, setForumLevel] =
    useState<MatterCreateInput["forum_level"]>("high_court");
  const [showMore, setShowMore] = useState(false);
  const [clientName, setClientName] = useState("");
  const [opposingParty, setOpposingParty] = useState("");
  const [courtName, setCourtName] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [cnrNumber, setCnrNumber] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
        client_name: clientName.trim() || null,
        opposing_party: opposingParty.trim() || null,
        court_name: courtName.trim() || null,
        case_number: caseNumber.trim() || null,
        cnr_number: cnrNumber.trim().toUpperCase() || null,
      });
      setTitle("");
      setCode("");
      setClientName("");
      setOpposingParty("");
      setCourtName("");
      setCaseNumber("");
      setCnrNumber("");
      onClose();
      onCreated(created);
    } catch (e) {
      setErr(readFailure(e).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetModal
      testID="create-matter-modal"
      visible={visible}
      title="Open new matter"
      subtitle="Enter the essential register fields; court and party details can be added now or later."
      onClose={onClose}
    >
      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Matter title *</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="e.g., Acme Ltd. v. Zenith Infra"
          placeholderTextColor={colors.muted}
          style={styles.field}
        />
      </View>
      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Matter code *</Text>
        <TextInput
          value={code}
          onChangeText={setCode}
          placeholder="e.g., LIT-2026-045"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.field}
        />
      </View>
      <View style={{ gap: 6 }}>
        <Text style={styles.fieldLabel}>Practice area *</Text>
        <TextInput
          value={practiceArea}
          onChangeText={setPracticeArea}
          placeholder="Commercial Litigation / Arbitration / IP"
          placeholderTextColor={colors.muted}
          style={styles.field}
        />
      </View>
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

      <ActionChip
        label={showMore ? "Hide additional details" : "More details (client, court, CNR)"}
        icon={showMore ? "chevron-up" : "chevron-down"}
        variant="ghost"
        onPress={() => setShowMore((v) => !v)}
      />

      {showMore ? (
        <View style={{ gap: 10 }}>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Client name</Text>
            <TextInput
              value={clientName}
              onChangeText={setClientName}
              placeholder="Client name"
              placeholderTextColor={colors.muted}
              style={styles.field}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Opposing party</Text>
            <TextInput
              value={opposingParty}
              onChangeText={setOpposingParty}
              placeholder="Respondent / defendant"
              placeholderTextColor={colors.muted}
              style={styles.field}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Court / Forum name</Text>
            <TextInput
              value={courtName}
              onChangeText={setCourtName}
              placeholder="e.g., High Court of Delhi"
              placeholderTextColor={colors.muted}
              style={styles.field}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Case number</Text>
            <TextInput
              value={caseNumber}
              onChangeText={setCaseNumber}
              placeholder="e.g., CS(COMM) 412/2026"
              placeholderTextColor={colors.muted}
              style={styles.field}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>CNR number</Text>
            <TextInput
              value={cnrNumber}
              onChangeText={setCnrNumber}
              placeholder="16-character CNR"
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              style={styles.field}
            />
          </View>
        </View>
      ) : null}

      {err ? <InlineBanner tone="danger" message={err} /> : null}
      <ActionChip
        label={saving ? "Creating matter..." : "Create matter"}
        icon="checkmark-outline"
        variant="primary"
        fullWidth
        disabled={saving}
        onPress={handleSave}
      />
    </SheetModal>
  );
}

// ============================================================================
// MATTER BILLING & TIME ENTRY PANEL
// ============================================================================
export function MatterBillingPanel({
  matterId,
  parity,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
}) {
  const [logOpen, setLogOpen] = useState(false);
  const [workDate, setWorkDate] = useState(localDay());
  const [minutes, setMinutes] = useState("60");
  const [description, setDescription] = useState("");
  const [billable, setBillable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const billing = useResource(`matter-billing:${matterId}`, (signal) =>
    parity.matterBilling(matterId, signal),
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

  return (
    <View style={{ gap: 12 }}>
      <CounterStrip
        items={[
          { key: "hrs", label: "Hours logged", value: (totalMinutes / 60).toFixed(1), tone: "info" },
          { key: "uninv", label: "Uninvoiced", value: uninvoicedCount, tone: "warning" },
          { key: "inv", label: "Invoices", value: invoices.length },
        ]}
      />
      <ActionChip
        label="Log time entry"
        icon="time-outline"
        variant="primary"
        onPress={() => setLogOpen(true)}
      />

      <SectionRule title="Time entries" count={time_entries.length} icon="time-outline" />
      {time_entries.length === 0 ? (
        <Empty
          icon="time-outline"
          title="No time logged yet"
          message="Record court appearances, drafting, and conferences directly from mobile."
        />
      ) : (
        time_entries.slice(0, 30).map((e) => (
          <SurfaceCard key={e.id} accentColor={e.billable ? colors.brand : colors.muted}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.mono, { fontWeight: "700", color: colors.ink }]}>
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
        ))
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
          <SurfaceCard key={inv.id} accentColor={colors.accent}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.mono, { fontWeight: "700", color: colors.ink }]}>
                {inv.invoice_number || "Draft invoice"}
              </Text>
              <StatusMarker status={inv.status} />
            </View>
            <Text style={[styles.mono, { fontSize: 16, fontWeight: "700", color: colors.ink }]}>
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
          </SurfaceCard>
        ))
      )}

      <SheetModal visible={logOpen} title="Log billable time" onClose={() => setLogOpen(false)}>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Work date</Text>
          <NativeDatePicker value={workDate} onChange={setWorkDate} onInvalidDate={() => setErr("Select a valid date.")} />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Duration (minutes) *</Text>
          <TextInput
            value={minutes}
            onChangeText={setMinutes}
            keyboardType="number-pad"
            placeholder="60"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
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
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Work description *</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="e.g., Appearance before Hon'ble Single Judge for interim stay arguments"
            placeholderTextColor={colors.muted}
            multiline
            style={[styles.field, { minHeight: 84, textAlignVertical: "top" }]}
          />
        </View>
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
              billing.reload();
            } catch (e) {
              setErr(readFailure(e).message);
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
// MATTER COMMUNICATIONS PANEL
// ============================================================================
export function MatterCommsPanel({
  matterId,
  parity,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
}) {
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
    return <InlineBanner tone="danger" message={comms.resource.error.message} />;

  return (
    <View style={{ gap: 10 }}>
      <ActionChip
        label="Log communication"
        icon="chatbox-ellipses-outline"
        variant="primary"
        onPress={() => setOpen(true)}
      />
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
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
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

      <SheetModal visible={open} title="Log communication" onClose={() => setOpen(false)}>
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
        <FilterChipRow
          value={direction}
          onChange={setDirection}
          options={[
            { value: "outbound", label: "Outbound" },
            { value: "inbound", label: "Inbound" },
          ]}
        />
        <TextInput
          value={subject}
          onChangeText={setSubject}
          placeholder="Subject (optional)"
          placeholderTextColor={colors.muted}
          style={styles.field}
        />
        <TextInput
          value={recipient}
          onChangeText={setRecipient}
          placeholder="Client or counsel name"
          placeholderTextColor={colors.muted}
          style={styles.field}
        />
        <TextInput
          value={body}
          onChangeText={setBody}
          placeholder="Summary of discussion or instructions..."
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.field, { minHeight: 96, textAlignVertical: "top" }]}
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
              comms.reload();
            } catch (e) {
              setErr(readFailure(e).message);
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
        <InlineBanner tone="danger" message={timeline.resource.error.message} />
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
                ? colors.accent
                : ev.event_type === "deadline"
                  ? colors.danger
                  : colors.info
            }
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.accent }]}>
                {formatEnumLabel(ev.event_type)}
              </Text>
              <Text style={styles.mono}>{formatShortDate(ev.event_date)}</Text>
            </View>
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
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
// MATTER STATUTES & NOTICES & STRATEGY/AI PANELS
// ============================================================================
export function MatterStatutesPanel({
  matterId,
  parity,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
}) {
  const statutes = useResource(`matter-statutes:${matterId}`, (signal) =>
    parity.matterStatutes(matterId, signal),
  );
  if (statutes.resource.state === "loading") return <SkeletonRows count={3} />;
  if (statutes.resource.state === "error")
    return <InlineBanner tone="danger" message={statutes.resource.error.message} />;
  if (statutes.resource.data.length === 0)
    return (
      <Empty
        icon="book-outline"
        title="No linked statutory provisions"
        message="Statutory references linked to this matter appear here alongside their relevance."
      />
    );
  return (
    <View style={{ gap: 8 }}>
      {statutes.resource.data.map((ref) => (
        <SurfaceCard key={ref.id} accentColor={colors.info}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
              {ref.statute_short_name} · Sec. {ref.section_number}
            </Text>
            <StatusMarker status={ref.relevance} />
          </View>
          {ref.section_label ? <Text style={styles.muted}>{ref.section_label}</Text> : null}
          {ref.notes ? <Text style={styles.body}>{ref.notes}</Text> : null}
        </SurfaceCard>
      ))}
    </View>
  );
}

export function MatterNoticesInline({
  matterId,
  parity,
  onOpenMatter,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
  onOpenMatter: (m: { id: string; matter_code: string; title: string }) => void;
}) {
  return (
    <NoticesScreen
      parity={parity}
      matterId={matterId}
      onOpenMatter={onOpenMatter}
    />
  );
}

export function MatterStrategyAiPanel({
  matterId,
  parity,
}: {
  matterId: string;
  parity: WorkspaceParityRepository;
}) {
  const [openAdd, setOpenAdd] = useState(false);
  const [stTitle, setStTitle] = useState("");
  const [stBody, setStBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const strategy = useResource(`matter-strategy:${matterId}`, (signal) =>
    parity.matterStrategyEntries(matterId, signal),
  );
  const recs = useResource(`matter-recs:${matterId}`, (signal) =>
    parity.matterRecommendations(matterId, signal),
  );

  return (
    <View style={{ gap: 12 }}>
      {msg ? <InlineBanner tone="info" message={msg} /> : null}
      <View style={styles.row}>
        <ActionChip
          label="Add strategy note"
          icon="add"
          variant="primary"
          onPress={() => setOpenAdd(true)}
        />
        <ActionChip
          label={busy ? "Generating..." : "Generate AI advice"}
          icon="sparkles-outline"
          variant="secondary"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            setMsg(null);
            try {
              await parity.generateRecommendation(matterId, { type: "next_best_action" });
              setMsg("Generated new grounded recommendation for lawyer review.");
              recs.reload();
            } catch (e) {
              setMsg(readFailure(e).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>

      <SectionRule
        title="Strategy plan"
        count={strategy.resource.state === "ready" ? strategy.resource.data.length : undefined}
        icon="compass-outline"
      />
      {strategy.resource.state === "loading" ? (
        <SkeletonRows count={2} />
      ) : strategy.resource.state === "error" ? (
        <InlineBanner tone="danger" message={strategy.resource.error.message} />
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
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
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
        <InlineBanner tone="danger" message={recs.resource.error.message} />
      ) : recs.resource.data.length === 0 ? (
        <Empty
          icon="sparkles-outline"
          title="No recommendations generated"
          message="Tap Generate AI advice to produce a source-grounded next-action analysis."
        />
      ) : (
        recs.resource.data.map((rec) => (
          <SurfaceCard key={rec.id} accentColor={colors.accent}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.accent }]}>
                {formatEnumLabel(rec.type)} · {formatEnumLabel(rec.confidence)} confidence
              </Text>
              <StatusMarker status={rec.status} />
            </View>
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
              {rec.title}
            </Text>
            <Text selectable style={styles.body}>
              {rec.rationale}
            </Text>
            {rec.status === "proposed" ? (
              <View style={styles.row}>
                <ActionChip
                  label="Accept"
                  icon="checkmark-outline"
                  variant="primary"
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await parity.decideRecommendation(rec.id, { decision: "accepted" });
                      setMsg("Recommendation accepted.");
                      recs.reload();
                    } catch (e) {
                      setMsg(readFailure(e).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
                <ActionChip
                  label="Defer"
                  variant="outline"
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await parity.decideRecommendation(rec.id, { decision: "deferred" });
                      setMsg("Recommendation deferred.");
                      recs.reload();
                    } catch (e) {
                      setMsg(readFailure(e).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
                <ActionChip
                  label="Reject"
                  variant="danger"
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await parity.decideRecommendation(rec.id, { decision: "rejected" });
                      setMsg("Recommendation rejected.");
                      recs.reload();
                    } catch (e) {
                      setMsg(readFailure(e).message);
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

      <SheetModal visible={openAdd} title="Add strategy entry" onClose={() => setOpenAdd(false)}>
        <TextInput
          value={stTitle}
          onChangeText={setStTitle}
          placeholder="Strategy heading *"
          placeholderTextColor={colors.muted}
          style={styles.field}
        />
        <TextInput
          value={stBody}
          onChangeText={setStBody}
          placeholder="Outline arguments, settlement bands, or escalation plan..."
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.field, { minHeight: 110, textAlignVertical: "top" }]}
        />
        <ActionChip
          label={busy ? "Saving..." : "Save strategy"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busy || !stTitle.trim() || !stBody.trim()}
          onPress={async () => {
            setBusy(true);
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
              strategy.reload();
            } catch (e) {
              setMsg(readFailure(e).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </SheetModal>
    </View>
  );
}
