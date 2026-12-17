import React, { useState } from "react";
import { RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  InlineBanner,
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
} from "../../components/BoundRegister";
import { Empty, Fact } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, styles } from "../../components/theme";
import { localDay } from "../../domain/contracts";
import { readFailure } from "../../domain/repository";
import type {
  ClientRecord,
  IntakeRequest,
  NoticeRecord,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useResource } from "../useResource";

// ============================================================================
// CLIENTS & KYC SCREEN
// ============================================================================
export function ClientsScreen({
  parity,
  initialClientId,
  onOpenMatter,
}: {
  parity: WorkspaceParityRepository;
  initialClientId?: string;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(
    initialClientId ?? null,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [clientType, setClientType] = useState<ClientRecord["client_type"]>("corporate");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [city, setCity] = useState("");
  const [pan, setPan] = useState("");
  const [gstin, setGstin] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const list = useResource(
    `clients:${appliedQuery}`,
    (signal) => parity.listClients(appliedQuery || undefined, null, signal),
    !selectedClientId,
  );
  const detail = useResource(
    `client-detail:${selectedClientId ?? ""}`,
    (signal) => parity.getClient(selectedClientId!, signal),
    Boolean(selectedClientId),
  );

  const handleCreate = async () => {
    if (name.trim().length < 2 || saving) {
      setFormErr("Enter a client name (at least 2 characters).");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      const created = await parity.createClient({
        name: name.trim(),
        client_type: clientType,
        primary_contact_name: contactName.trim() || null,
        primary_contact_email: contactEmail.trim() || null,
        primary_contact_phone: contactPhone.trim() || null,
        city: city.trim() || null,
        pan: pan.trim().toUpperCase() || null,
        gstin: gstin.trim().toUpperCase() || null,
      });
      setCreateOpen(false);
      setName("");
      setContactName("");
      setContactEmail("");
      setContactPhone("");
      setCity("");
      setPan("");
      setGstin("");
      list.reload();
      setSelectedClientId(created.id);
    } catch (err) {
      setFormErr(readFailure(err).message);
    } finally {
      setSaving(false);
    }
  };

  if (selectedClientId) {
    return (
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={detail.resource.state === "loading"}
            onRefresh={detail.reload}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        <ActionChip
          label="All clients"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSelectedClientId(null)}
        />
        {detail.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : detail.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            title={detail.resource.error.title}
            message={detail.resource.error.message}
            actionLabel="Retry"
            onAction={detail.reload}
          />
        ) : (
          (() => {
            const c = detail.resource.data;
            return (
              <>
                <RegisterHeader
                  eyebrow={formatEnumLabel(c.client_type)}
                  title={c.name}
                  subtitle={[c.city, c.state, c.country].filter(Boolean).join(", ") || undefined}
                />
                <View style={styles.row}>
                  <StatusMarker status={c.is_active ? "active" : "inactive"} />
                  <StatusMarker
                    status={c.kyc_status}
                    label={`KYC: ${formatEnumLabel(c.kyc_status)}`}
                  />
                </View>
                <CounterStrip
                  items={[
                    { key: "active", label: "Active matters", value: c.active_matters_count, tone: "info" },
                    { key: "total", label: "Total matters", value: c.total_matters_count },
                  ]}
                />
                <SurfaceCard>
                  <Text style={styles.sectionLabel}>Contact & Identity</Text>
                  <Fact label="Primary contact" value={c.primary_contact_name} />
                  <Fact label="Email" value={c.primary_contact_email} />
                  <Fact label="Phone" value={c.primary_contact_phone} mono />
                  <Fact label="PAN" value={c.pan} mono />
                  <Fact label="GSTIN" value={c.gstin} mono />
                  {c.internal_notes ? (
                    <Fact label="Internal notes" value={c.internal_notes} />
                  ) : null}
                </SurfaceCard>
                <SectionRule title="Linked matters" count={c.matters.length} icon="briefcase-outline" />
                {c.matters.length === 0 ? (
                  <Empty
                    icon="briefcase-outline"
                    title="No linked matters"
                    message="Assign this client to a matter to see its portfolio here."
                  />
                ) : (
                  c.matters.map((m) => (
                    <SurfaceCard
                      key={m.matter_id}
                      accentColor={colors.brand}
                      onPress={() =>
                        onOpenMatter({
                          id: m.matter_id,
                          matter_code: m.matter_code,
                          title: m.matter_title,
                        })
                      }
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                        <Text style={[styles.mono, { color: colors.brand, fontWeight: "700" }]}>
                          {m.matter_code}
                        </Text>
                        <StatusMarker status={m.status} />
                      </View>
                      <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                        {m.matter_title}
                      </Text>
                    </SurfaceCard>
                  ))
                )}
              </>
            );
          })()
        )}
      </ScrollView>
    );
  }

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
        testID="screen-clients"
        eyebrow="Engagements & KYC"
        title="Clients"
        subtitle="Manage client entities, contacts, KYC status, and linked matters."
        action={
          <ActionChip
            label="Add client"
            icon="add"
            variant="primary"
            onPress={() => setCreateOpen(true)}
          />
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
        placeholder="Search by name, contact, email, or city..."
      />

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          title={list.resource.error.title}
          message={list.resource.error.message}
          actionLabel="Retry"
          onAction={list.reload}
        />
      ) : list.resource.data.clients.length === 0 ? (
        <Empty
          icon="people-outline"
          title="No clients found"
          message="Add a client or adjust your search filter."
          action={
            <ActionChip
              label="Add client"
              icon="add"
              variant="primary"
              onPress={() => setCreateOpen(true)}
            />
          }
        />
      ) : (
        <View style={{ gap: 8 }}>
          <SectionRule
            title="Client directory"
            count={list.resource.data.clients.length}
            icon="people-outline"
          />
          {list.resource.data.clients.map((client) => (
            <SurfaceCard
              key={client.id}
              accentColor={colors.info}
              onPress={() => setSelectedClientId(client.id)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                  {client.name}
                </Text>
                <StatusMarker status={client.kyc_status} />
              </View>
              <Text style={styles.muted}>
                {[
                  formatEnumLabel(client.client_type),
                  client.city,
                  `${client.active_matters_count} active matters`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {client.primary_contact_name || client.primary_contact_email ? (
                <Text style={styles.label}>
                  {[client.primary_contact_name, client.primary_contact_email]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="Add a client"
        subtitle="Record client identity and primary contact details."
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Client name *</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Full legal name or company name"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Client type</Text>
          <FilterChipRow
            value={clientType}
            onChange={setClientType}
            options={[
              { value: "corporate", label: "Corporate" },
              { value: "individual", label: "Individual" },
              { value: "government", label: "Government" },
              { value: "nonprofit", label: "Non-profit" },
            ]}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Primary contact</Text>
          <TextInput
            value={contactName}
            onChangeText={setContactName}
            placeholder="Contact person name"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Email</Text>
          <TextInput
            value={contactEmail}
            onChangeText={setContactEmail}
            placeholder="counsel@client.example"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            keyboardType="email-address"
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Phone</Text>
          <TextInput
            value={contactPhone}
            onChangeText={setContactPhone}
            placeholder="+91 ..."
            placeholderTextColor={colors.muted}
            keyboardType="phone-pad"
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>City</Text>
          <TextInput
            value={city}
            onChangeText={setCity}
            placeholder="Mumbai / New Delhi / Bengaluru"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.fieldLabel}>PAN (optional)</Text>
            <TextInput
              value={pan}
              onChangeText={setPan}
              placeholder="ABCDE1234F"
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              maxLength={10}
              style={styles.field}
            />
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.fieldLabel}>GSTIN (optional)</Text>
            <TextInput
              value={gstin}
              onChangeText={setGstin}
              placeholder="27ABCDE1234F1Z5"
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              maxLength={15}
              style={styles.field}
            />
          </View>
        </View>
        {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save client"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={handleCreate}
        />
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// NOTICES REGISTER SCREEN
// ============================================================================
export function NoticesScreen({
  parity,
  initialNoticeId,
  matterId,
  onOpenMatter,
}: {
  parity: WorkspaceParityRepository;
  initialNoticeId?: string;
  matterId?: string;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const [filter, setFilter] = useState<"all" | "received" | "sent" | "reply_pending">("all");
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedNoticeId, setSelectedNoticeId] = useState<string | null>(
    initialNoticeId ?? null,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [direction, setDirection] = useState<"received" | "sent">("received");
  const [authority, setAuthority] = useState("");
  const [receivedFrom, setReceivedFrom] = useState("");
  const [replyDueOn, setReplyDueOn] = useState("");
  const [summaryText, setSummaryText] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [updatingNotice, setUpdatingNotice] = useState(false);

  const summary = useResource(
    `notices-summary:${matterId ?? "all"}`,
    (signal) => parity.noticeSummary(matterId, signal),
    !selectedNoticeId,
  );
  const list = useResource(
    `notices:${matterId ?? "all"}:${filter}:${appliedQuery}`,
    (signal) =>
      parity.listNotices(
        {
          matter_id: matterId,
          query: appliedQuery || undefined,
          direction: filter === "received" || filter === "sent" ? filter : undefined,
          reply_status: filter === "reply_pending" ? "reply_pending" : undefined,
        },
        signal,
      ),
    !selectedNoticeId,
  );
  const detail = useResource(
    `notice-detail:${selectedNoticeId ?? ""}`,
    (signal) => parity.getNotice(selectedNoticeId!, signal),
    Boolean(selectedNoticeId),
  );

  const handleCreate = async () => {
    if (!subject.trim() || saving) {
      setFormErr("Enter a notice subject.");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      const created = await parity.createNotice({
        subject: subject.trim(),
        direction,
        authority: authority.trim() || null,
        received_from: direction === "received" ? receivedFrom.trim() || null : null,
        received_on: direction === "received" ? localDay() : null,
        sent_on: direction === "sent" ? localDay() : null,
        reply_due_on: direction === "received" && replyDueOn ? replyDueOn : null,
        reply_required: direction === "received" && Boolean(replyDueOn),
        summary: summaryText.trim() || null,
        matter_ids: matterId ? [matterId] : [],
      });
      setCreateOpen(false);
      setSubject("");
      setAuthority("");
      setReceivedFrom("");
      setReplyDueOn("");
      setSummaryText("");
      list.reload();
      summary.reload();
      setSelectedNoticeId(created.id);
    } catch (err) {
      setFormErr(readFailure(err).message);
    } finally {
      setSaving(false);
    }
  };

  if (selectedNoticeId) {
    return (
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={detail.resource.state === "loading"}
            onRefresh={detail.reload}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        <ActionChip
          label="All notices"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSelectedNoticeId(null)}
        />
        {detail.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : detail.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={detail.resource.error.message}
            actionLabel="Retry"
            onAction={detail.reload}
          />
        ) : (
          (() => {
            const n = detail.resource.data;
            return (
              <>
                <RegisterHeader
                  eyebrow={`${formatEnumLabel(n.direction)} Notice`}
                  title={n.subject}
                  subtitle={[n.authority, n.received_from].filter(Boolean).join(" · ") || undefined}
                />
                <View style={styles.row}>
                  <StatusMarker status={n.status} />
                  {n.reply_required ? (
                    <StatusMarker
                      status={n.reply_sent ? "completed" : "pending"}
                      label={n.reply_sent ? "Reply sent" : "Reply required"}
                    />
                  ) : null}
                </View>

                {!n.read_only && n.direction === "received" && n.reply_required && !n.reply_sent ? (
                  <ActionChip
                    label={updatingNotice ? "Updating..." : "Mark reply sent"}
                    icon="checkmark-done-outline"
                    variant="primary"
                    disabled={updatingNotice}
                    onPress={async () => {
                      setUpdatingNotice(true);
                      try {
                        await parity.updateNotice(n.id, {
                          expected_updated_at: n.updated_at,
                          reply_sent: true,
                          status: "Replied",
                        });
                        detail.reload();
                        list.reload();
                        summary.reload();
                      } finally {
                        setUpdatingNotice(false);
                      }
                    }}
                  />
                ) : null}

                <SurfaceCard>
                  <Fact label="Direction" value={formatEnumLabel(n.direction)} />
                  <Fact label="Authority / Sender" value={n.authority || n.received_from} />
                  <Fact
                    label={n.direction === "received" ? "Received on" : "Sent on"}
                    value={formatShortDate(n.received_on ?? n.sent_on)}
                    mono
                  />
                  {n.reply_due_on ? (
                    <Fact label="Reply due on" value={formatShortDate(n.reply_due_on)} mono />
                  ) : null}
                  {n.amount_minor !== null ? (
                    <Fact label="Claim / demand amount" value={formatMoneyMinor(n.amount_minor, n.currency)} mono />
                  ) : null}
                  <Fact label="Owner" value={n.owner_name} />
                  <Fact label="Department" value={n.department} />
                  {n.summary ? <Fact label="Summary" value={n.summary} /> : null}
                  {n.response ? <Fact label="Response notes" value={n.response} /> : null}
                </SurfaceCard>

                {n.matter_links.length > 0 ? (
                  <View style={{ gap: 8 }}>
                    <SectionRule title="Linked matters" count={n.matter_links.length} icon="briefcase-outline" />
                    {n.matter_links.map((m) => (
                      <SurfaceCard
                        key={m.matter_id}
                        accentColor={colors.brand}
                        onPress={() =>
                          onOpenMatter({
                            id: m.matter_id,
                            matter_code: m.matter_code,
                            title: m.matter_title,
                          })
                        }
                      >
                        <Text style={[styles.mono, { color: colors.brand, fontWeight: "700" }]}>
                          {m.matter_code}
                        </Text>
                        <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                          {m.matter_title}
                        </Text>
                      </SurfaceCard>
                    ))}
                  </View>
                ) : null}
              </>
            );
          })()
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={list.resource.state === "loading"}
          onRefresh={() => {
            list.reload();
            summary.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      {!matterId ? (
        <RegisterHeader
          testID="screen-notices"
          eyebrow="Legal Notices"
          title="Notices Register"
          subtitle="Track received and sent notices, authorities, and reply deadlines."
          action={
            <ActionChip
              label="New notice"
              icon="add"
              variant="primary"
              onPress={() => setCreateOpen(true)}
            />
          }
        />
      ) : (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={styles.heading}>Matter Notices</Text>
          <ActionChip
            label="Add notice"
            icon="add"
            variant="primary"
            onPress={() => setCreateOpen(true)}
          />
        </View>
      )}

      {summary.resource.state === "ready" ? (
        <CounterStrip
          items={[
            { key: "rec", label: "Received", value: summary.resource.data.received_count },
            { key: "sent", label: "Sent", value: summary.resource.data.sent_count, tone: "info" },
            { key: "pend", label: "Pending", value: summary.resource.data.pending_reply_count, tone: "warning" },
            { key: "over", label: "Overdue", value: summary.resource.data.overdue_reply_count, tone: "danger" },
          ]}
        />
      ) : null}

      <SearchBar
        value={searchText}
        onChangeText={setSearchText}
        onSubmit={() => setAppliedQuery(searchText.trim())}
        onClear={() => {
          setSearchText("");
          setAppliedQuery("");
        }}
        placeholder="Search notices by subject, authority, or party..."
      />

      <FilterChipRow
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "All" },
          { value: "received", label: "Received" },
          { value: "sent", label: "Sent" },
          { value: "reply_pending", label: "Reply pending" },
        ]}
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
      ) : list.resource.data.notices.length === 0 ? (
        <Empty
          icon="mail-unread-outline"
          title="No notices recorded"
          message="Record received or sent legal notices here to track reply deadlines."
          action={
            <ActionChip
              label="New notice"
              icon="add"
              variant="primary"
              onPress={() => setCreateOpen(true)}
            />
          }
        />
      ) : (
        <View style={{ gap: 8 }}>
          <SectionRule
            title="Notices"
            count={list.resource.data.total ?? list.resource.data.notices.length}
            icon="mail-unread-outline"
          />
          {list.resource.data.notices.map((n) => (
            <SurfaceCard
              key={n.id}
              accentColor={
                n.reply_required && !n.reply_sent ? colors.warning : colors.info
              }
              onPress={() => setSelectedNoticeId(n.id)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.sectionLabel, { color: colors.warning }]}>
                  {formatEnumLabel(n.direction)}
                </Text>
                <StatusMarker status={n.status} />
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {n.subject}
              </Text>
              <Text style={styles.muted}>
                {[
                  n.authority || n.received_from,
                  n.reply_due_on ? `Reply due ${formatShortDate(n.reply_due_on)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="Record legal notice"
        subtitle="Log a received or sent legal notice and optional reply deadline."
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Direction</Text>
          <FilterChipRow
            value={direction}
            onChange={setDirection}
            options={[
              { value: "received", label: "Received" },
              { value: "sent", label: "Sent" },
            ]}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Subject *</Text>
          <TextInput
            value={subject}
            onChangeText={setSubject}
            placeholder="e.g., Demand notice u/s 138 NI Act"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Authority / Court / Sender</Text>
          <TextInput
            value={authority}
            onChangeText={setAuthority}
            placeholder="Authority or issuing office"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        {direction === "received" ? (
          <>
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Received from</Text>
              <TextInput
                value={receivedFrom}
                onChangeText={setReceivedFrom}
                placeholder="Opposing party or advocate"
                placeholderTextColor={colors.muted}
                style={styles.field}
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Reply due date (optional)</Text>
              <NativeDatePicker
                value={replyDueOn || localDay()}
                onChange={setReplyDueOn}
                onInvalidDate={() => setFormErr("Select a valid reply due date.")}
              />
              {replyDueOn ? (
                <Text style={styles.mono}>Selected due date: {formatShortDate(replyDueOn)}</Text>
              ) : null}
            </View>
          </>
        ) : null}
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Summary</Text>
          <TextInput
            value={summaryText}
            onChangeText={setSummaryText}
            placeholder="Key facts, relief sought, or action required..."
            placeholderTextColor={colors.muted}
            multiline
            style={[styles.field, { minHeight: 80, textAlignVertical: "top" }]}
          />
        </View>
        {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save notice"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={handleCreate}
        />
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// LEGAL INTAKE SCREEN
// ============================================================================
export function IntakeScreen({
  parity,
  onOpenMatter,
}: {
  parity: WorkspaceParityRepository;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selected, setSelected] = useState<IntakeRequest | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [promoteTarget, setPromoteTarget] = useState<IntakeRequest | null>(null);

  // Create form
  const [title, setTitle] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [businessUnit, setBusinessUnit] = useState("");
  const [priority, setPriority] = useState<IntakeRequest["priority"]>("medium");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Promote form
  const [promoteCode, setPromoteCode] = useState("");
  const [promoteArea, setPromoteArea] = useState("Commercial Litigation");
  const [promoting, setPromoting] = useState(false);
  const [promoteErr, setPromoteErr] = useState<string | null>(null);

  const list = useResource(
    `intake:${statusFilter}`,
    (signal) =>
      parity.listIntake(statusFilter === "all" ? undefined : statusFilter, false, signal),
  );

  const handleCreate = async () => {
    if (title.trim().length < 3 || requesterName.trim().length < 2 || description.trim().length < 10) {
      setFormErr("Enter a title (3+ chars), requester name, and description (10+ chars).");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      await parity.createIntake({
        title: title.trim(),
        requester_name: requesterName.trim(),
        business_unit: businessUnit.trim() || null,
        priority,
        description: description.trim(),
      });
      setCreateOpen(false);
      setTitle("");
      setRequesterName("");
      setBusinessUnit("");
      setDescription("");
      list.reload();
    } catch (err) {
      setFormErr(readFailure(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handlePromote = async () => {
    if (!promoteTarget || promoteCode.trim().length < 2 || promoting) {
      setPromoteErr("Enter a valid matter code (letters, digits, hyphens).");
      return;
    }
    setPromoting(true);
    setPromoteErr(null);
    try {
      const updated = await parity.promoteIntake(promoteTarget.id, {
        matter_code: promoteCode.trim().toUpperCase(),
        matter_title: promoteTarget.title,
        practice_area: promoteArea.trim() || "General",
        forum_level: "high_court",
      });
      setPromoteTarget(null);
      setSelected(updated);
      list.reload();
    } catch (err) {
      setPromoteErr(readFailure(err).message);
    } finally {
      setPromoting(false);
    }
  };

  if (selected) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="All intake requests"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSelected(null)}
        />
        <RegisterHeader
          eyebrow={formatEnumLabel(selected.category)}
          title={selected.title}
          subtitle={`Requested by ${selected.requester_name}${selected.business_unit ? ` · ${selected.business_unit}` : ""}`}
        />
        <View style={styles.row}>
          <StatusMarker status={selected.status} />
          <StatusMarker status={selected.priority} label={`Priority: ${formatEnumLabel(selected.priority)}`} />
        </View>
        <SurfaceCard>
          <Text style={styles.sectionLabel}>Request details</Text>
          <Text selectable style={styles.body}>
            {selected.description}
          </Text>
          {selected.desired_by ? (
            <Fact label="Desired by" value={formatShortDate(selected.desired_by)} mono />
          ) : null}
          {selected.triage_notes ? <Fact label="Triage notes" value={selected.triage_notes} /> : null}
        </SurfaceCard>

        {selected.linked_matter_id ? (
          <ActionChip
            label={`Open linked matter (${selected.linked_matter_code})`}
            icon="briefcase-outline"
            variant="primary"
            onPress={() =>
              onOpenMatter({
                id: selected.linked_matter_id!,
                matter_code: selected.linked_matter_code ?? "",
                title: selected.title,
              })
            }
          />
        ) : (
          <View style={{ gap: 10 }}>
            <SectionRule title="Triage status" icon="options-outline" />
            <View style={styles.row}>
              {(["triaging", "in_progress", "completed", "rejected"] as const).map((st) => (
                <ActionChip
                  key={st}
                  label={formatEnumLabel(st)}
                  variant={selected.status === st ? "selected" : "outline"}
                  onPress={async () => {
                    try {
                      const next = await parity.updateIntake(selected.id, { status: st });
                      setSelected(next);
                      list.reload();
                    } catch {}
                  }}
                />
              ))}
            </View>
            {selected.promotable ? (
              <ActionChip
                label="Promote to matter"
                icon="arrow-up-circle-outline"
                variant="primary"
                onPress={() => {
                  setPromoteCode("");
                  setPromoteErr(null);
                  setPromoteTarget(selected);
                }}
              />
            ) : null}
          </View>
        )}

        <SheetModal
          visible={Boolean(promoteTarget)}
          title="Promote intake to matter"
          subtitle="Creates a tracked matter linked directly to this intake request."
          onClose={() => setPromoteTarget(null)}
        >
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Matter code *</Text>
            <TextInput
              value={promoteCode}
              onChangeText={setPromoteCode}
              placeholder="e.g., LIT-2026-042"
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              style={styles.field}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Practice area</Text>
            <TextInput
              value={promoteArea}
              onChangeText={setPromoteArea}
              placeholder="Commercial Litigation"
              placeholderTextColor={colors.muted}
              style={styles.field}
            />
          </View>
          {promoteErr ? <InlineBanner tone="danger" message={promoteErr} /> : null}
          <ActionChip
            label={promoting ? "Promoting..." : "Create linked matter"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={promoting}
            onPress={handlePromote}
          />
        </SheetModal>
      </ScrollView>
    );
  }

  return (
    <ScrollView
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
        testID="screen-intake"
        eyebrow="Legal Operations"
        title="Legal Intake"
        subtitle="Submit, triage, and promote incoming business requests into matters."
        action={
          <ActionChip
            label="New request"
            icon="add"
            variant="primary"
            onPress={() => setCreateOpen(true)}
          />
        }
      />

      <FilterChipRow
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: "all", label: "All" },
          { value: "new", label: "New" },
          { value: "triaging", label: "Triaging" },
          { value: "in_progress", label: "In progress" },
          { value: "completed", label: "Completed" },
        ]}
      />

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner tone="danger" message={list.resource.error.message} />
      ) : list.resource.data.length === 0 ? (
        <Empty
          icon="file-tray-full-outline"
          title="Intake queue is clear"
          message="File a new intake request or switch status filters to inspect past requests."
          action={
            <ActionChip
              label="New request"
              icon="add"
              variant="primary"
              onPress={() => setCreateOpen(true)}
            />
          }
        />
      ) : (
        <View style={{ gap: 8 }}>
          <SectionRule title="Requests" count={list.resource.data.length} icon="file-tray-full-outline" />
          {list.resource.data.map((req) => (
            <SurfaceCard
              key={req.id}
              accentColor={req.priority === "urgent" ? colors.danger : colors.violet}
              onPress={() => setSelected(req)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <StatusMarker status={req.status} />
                <StatusMarker status={req.priority} />
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {req.title}
              </Text>
              <Text style={styles.muted}>
                {[req.requester_name, req.business_unit, formatEnumLabel(req.category)]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="File a legal intake request"
        subtitle="Capture the business request for legal triage."
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Title *</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Brief summary of legal need"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Requester name *</Text>
          <TextInput
            value={requesterName}
            onChangeText={setRequesterName}
            placeholder="Name of requester"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Business unit</Text>
          <TextInput
            value={businessUnit}
            onChangeText={setBusinessUnit}
            placeholder="Procurement / Sales / HR / Finance"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Priority</Text>
          <FilterChipRow
            value={priority}
            onChange={setPriority}
            options={[
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "urgent", label: "Urgent" },
            ]}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Description *</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Provide background, urgency, and counterparties..."
            placeholderTextColor={colors.muted}
            multiline
            style={[styles.field, { minHeight: 90, textAlignVertical: "top" }]}
          />
        </View>
        {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
        <ActionChip
          label={saving ? "Submitting..." : "Submit intake"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={handleCreate}
        />
      </SheetModal>
    </ScrollView>
  );
}
