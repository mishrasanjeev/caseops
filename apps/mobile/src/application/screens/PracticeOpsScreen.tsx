import React, { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { RefreshControl, ScrollView, Switch, Text, View } from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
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
import { Empty, Fact } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, styles } from "../../components/theme";
import { localDay } from "../../domain/contracts";
import { mutationFailureMessage } from "../../domain/repository";
import { pickBoundedDocumentBytes } from "../../files/native";
import { openPrivateExportFile } from "../../files/private-export";
import type { RequestBytes } from "../../viewer/contracts";
import type {
  ClientRecord,
  IntakeRequest,
  NoticeEmailPreview,
  NoticeEmailRecipients,
  NoticeRecord,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useResource } from "../useResource";

function hasAnyCap(capabilities: string[] | undefined, required: string[]): boolean {
  if (!capabilities || capabilities.length === 0) return false;
  return required.some((cap) => capabilities.includes(cap));
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

const NOTICE_TYPES = [
  "Legal Notice",
  "Demand Notice",
  "Show Cause Notice",
  "Statutory Notice",
  "Arbitration Notice",
  "Regulatory Notice",
  "Other",
] as const;

type ForumLevel =
  | "lower_court"
  | "high_court"
  | "supreme_court"
  | "tribunal"
  | "arbitration"
  | "advisory";

// ============================================================================
// CLIENTS & KYC SCREEN
// ============================================================================
export function ClientsScreen({
  parity,
  capabilities,
  initialClientId,
  onOpenMatter,
  backHandler,
}: {
  parity: WorkspaceParityRepository;
  capabilities?: string[];
  initialClientId?: string;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canCreateClient = hasAnyCap(capabilities, ["clients:create", "clients:write", "matters:write"]);
  const canEditClient = hasAnyCap(capabilities, ["clients:edit", "clients:write", "matters:write"]);

  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [extraClients, setExtraClients] = useState<ClientRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const clientsPageEpochRef = useRef(0);
  const loadingMoreClientsRef = useRef(false);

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
  const [createMatterId, setCreateMatterId] = useState<string | null>(null);
  const [createMatterLabel, setCreateMatterLabel] = useState<string | null>(null);
  const [createMatterRole, setCreateMatterRole] = useState("");
  const [createMatterPrimary, setCreateMatterPrimary] = useState(true);
  const [createMatterPickerOpen, setCreateMatterPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const createClientBusyRef = useRef(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Client detail -> Link / Unlink matter state
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkMatterId, setLinkMatterId] = useState<string | null>(null);
  const [linkMatterLabel, setLinkMatterLabel] = useState<string | null>(null);
  const [linkMatterPickerOpen, setLinkMatterPickerOpen] = useState(false);
  const [linkRole, setLinkRole] = useState("");
  const [linkPrimary, setLinkPrimary] = useState(false);
  const [linkSaving, setLinkSaving] = useState(false);
  const linkSavingRef = useRef(false);
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const [unlinkTarget, setUnlinkTarget] = useState<{
    matter_id: string;
    matter_code: string;
    matter_title: string;
  } | null>(null);
  const [unlinkErr, setUnlinkErr] = useState<string | null>(null);

  useEffect(() => {
    if (!backHandler) return;
    if (selectedClientId && !initialClientId) {
      backHandler.current = () => {
        setSelectedClientId(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, selectedClientId, initialClientId]);

  const list = useResource(
    `clients:${appliedQuery}`,
    (signal) => parity.listClients(appliedQuery || undefined, null, signal),
    !selectedClientId,
  );
  useEffect(() => {
    clientsPageEpochRef.current += 1;
    loadingMoreClientsRef.current = false;
    setLoadingMore(false);
    setExtraClients([]);
    setNextCursor(null);
  }, [appliedQuery]);
  useEffect(() => {
    if (list.resource.state === "ready") {
      clientsPageEpochRef.current += 1;
      loadingMoreClientsRef.current = false;
      setLoadingMore(false);
      setExtraClients([]);
      setNextCursor(list.resource.data.next_cursor);
    }
  }, [list.resource]);

  const detail = useResource(
    `client-detail:${selectedClientId ?? ""}`,
    (signal) => parity.getClient(selectedClientId!, signal),
    Boolean(selectedClientId),
  );

  const handleCreate = async () => {
    if (saving || createClientBusyRef.current) return;
    if (name.trim().length < 2) {
      setFormErr("Enter a client name (at least 2 characters).");
      return;
    }
    createClientBusyRef.current = true;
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
      let linkWarning: string | null = null;
      if (createMatterId) {
        try {
          await parity.assignClientToMatter(createMatterId, {
            client_id: created.id,
            role: createMatterRole.trim() || null,
            is_primary: createMatterPrimary,
          });
        } catch (linkError) {
          linkWarning = mutationFailureMessage(
            linkError,
            "Client saved, but linking to the selected matter failed.",
          );
        }
      }
      setCreateMatterPickerOpen(false);
      setCreateOpen(false);
      setName("");
      setContactName("");
      setContactEmail("");
      setContactPhone("");
      setCity("");
      setPan("");
      setGstin("");
      setCreateMatterId(null);
      setCreateMatterLabel(null);
      setCreateMatterRole("");
      setCreateMatterPrimary(true);
      toast.show(
        linkWarning
          ? linkWarning
          : createMatterId
            ? "Client saved and linked to matter."
            : "Client saved.",
        linkWarning ? "info" : "success",
      );
      list.reload();
      setSelectedClientId(created.id);
    } catch (err) {
      setFormErr(mutationFailureMessage(err));
    } finally {
      createClientBusyRef.current = false;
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
            const kycIncomplete =
              c.kyc_status !== "verified" && c.kyc_status !== "not_required";
            const linkedMatterIds = new Set(c.matters.map((m) => m.matter_id));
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
                {kycIncomplete ? (
                  <InlineBanner
                    testID="client-kyc-warning-banner"
                    tone="warning"
                    message={`KYC is currently ${formatEnumLabel(c.kyc_status)}. You can still link this client to matters while verification completes.`}
                  />
                ) : null}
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
                <SectionRule
                  title="Linked matters"
                  count={c.matters.length}
                  icon="briefcase-outline"
                  action={
                    canEditClient ? (
                      <ActionChip
                        testID="client-link-matter-btn"
                        label="Link to matter"
                        icon="add-outline"
                        variant="primary"
                        onPress={() => {
                          setLinkMatterId(null);
                          setLinkMatterLabel(null);
                          setLinkMatterPickerOpen(false);
                          setLinkRole("");
                          setLinkPrimary(c.matters.length === 0);
                          setLinkErr(null);
                          setLinkOpen(true);
                        }}
                      />
                    ) : undefined
                  }
                />
                {c.matters.length === 0 ? (
                  <Empty
                    icon="briefcase-outline"
                    title="No linked matters"
                    message="Link this client to a matter to see its portfolio here."
                  />
                ) : (
                  c.matters.map((m) => (
                    <SurfaceCard
                      key={m.matter_id}
                      testID={`client-linked-matter-${m.matter_id}`}
                      accentColor={colors.brand}
                      onPress={() =>
                        onOpenMatter({
                          id: m.matter_id,
                          matter_code: m.matter_code,
                          title: m.matter_title,
                        })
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
                            styles.mono,
                            {
                              color: colors.brand,
                              fontFamily: fonts.sansBold,
                              flex: 1,
                              minWidth: 0,
                            },
                          ]}
                        >
                          {m.matter_code}
                        </Text>
                        <View
                          style={{
                            flexDirection: "row",
                            gap: 6,
                            flexShrink: 0,
                            flexWrap: "wrap",
                          }}
                        >
                          {m.is_primary ? (
                            <StatusMarker status="active" label="Primary" />
                          ) : null}
                          <StatusMarker status={m.status} />
                        </View>
                      </View>
                      <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
                        {m.matter_title}
                      </Text>
                      {m.role ? (
                        <Text style={styles.muted}>Role: {formatEnumLabel(m.role)}</Text>
                      ) : null}
                      {canEditClient ? (
                        <View style={styles.row}>
                          <ActionChip
                            testID={`client-unlink-matter-${m.matter_id}`}
                            label="Unlink"
                            icon="close-outline"
                            variant="danger"
                            onPress={() => {
                              setUnlinkErr(null);
                              setUnlinkTarget({
                                matter_id: m.matter_id,
                                matter_code: m.matter_code,
                                matter_title: m.matter_title,
                              });
                            }}
                          />
                        </View>
                      ) : null}
                    </SurfaceCard>
                  ))
                )}

                <SheetModal
                  testID="client-link-matter-sheet"
                  visible={linkOpen}
                  title="Link client to matter"
                  subtitle={`Associate ${c.name} with an existing matter.`}
                  closeDisabled={linkSaving}
                  onClose={() => {
                    if (!linkSaving) {
                      setLinkMatterPickerOpen(false);
                      setLinkOpen(false);
                    }
                  }}
                >
                  {linkMatterPickerOpen ? (
                    <InlineRecordPicker
                      testID="client-link-matter-picker"
                      title="Select matter"
                      subtitle="Search workspace matters by title or code."
                      searchPlaceholder="Search matters..."
                      selectedId={linkMatterId}
                      selectedLabel={linkMatterLabel}
                      loadPage={async (q, cursor, signal) => {
                        const page = await parity.listMattersLite(q, cursor, signal);
                        return {
                          items: page.matters
                            .filter((m) => !linkedMatterIds.has(m.id))
                            .map((m) => ({
                              id: m.id,
                              title: `${m.matter_code} · ${m.title}`,
                              subtitle: m.client_name || undefined,
                              badgeStatus: m.status,
                            })),
                          nextCursor: page.next_cursor,
                        };
                      }}
                      onSelect={(opt) => {
                        setLinkMatterId(opt.id);
                        setLinkMatterLabel(opt.title);
                      }}
                      onBack={() => setLinkMatterPickerOpen(false)}
                      onClose={() => setLinkMatterPickerOpen(false)}
                    />
                  ) : (
                    <>
                      {kycIncomplete ? (
                        <InlineBanner
                          tone="warning"
                          message="KYC verification is pending. Linking is allowed now and does not bypass KYC tracking."
                        />
                      ) : null}
                      <RecordPickerField
                        testID="client-link-matter-picker-trigger"
                        clearTestID="client-link-matter-picker-clear"
                        label="Matter *"
                        valueLabel={linkMatterLabel}
                        placeholder="Select a matter to link..."
                        onPress={() => setLinkMatterPickerOpen(true)}
                        onClear={() => {
                          setLinkMatterId(null);
                          setLinkMatterLabel(null);
                        }}
                      />
                      <FocusedInput
                        testID="client-link-role-input"
                        label="Client role on matter (optional)"
                        value={linkRole}
                        onChangeText={setLinkRole}
                        placeholder="e.g., Petitioner / Claimant / Instructing Client"
                      />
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
                          Set as primary client on matter
                        </Text>
                        <Switch
                          testID="client-link-primary-switch"
                          value={linkPrimary}
                          onValueChange={setLinkPrimary}
                          accessibilityLabel="Set as primary client on matter"
                          accessibilityState={{ checked: linkPrimary }}
                        />
                      </View>
                      {linkErr ? <InlineBanner tone="danger" message={linkErr} /> : null}
                      <ActionChip
                        testID="client-link-matter-submit"
                        label={linkSaving ? "Linking..." : "Link to matter"}
                        icon="checkmark-outline"
                        variant="primary"
                        fullWidth
                        disabled={linkSaving || !linkMatterId}
                        onPress={async () => {
                          if (!linkMatterId || linkSaving || linkSavingRef.current) return;
                          linkSavingRef.current = true;
                          setLinkSaving(true);
                          setLinkErr(null);
                          try {
                            await parity.assignClientToMatter(linkMatterId, {
                              client_id: c.id,
                              role: linkRole.trim() || null,
                              is_primary: linkPrimary,
                            });
                            setLinkMatterPickerOpen(false);
                            setLinkOpen(false);
                            toast.show("Client linked to matter.", "success");
                            detail.reload();
                            list.reload();
                          } catch (e) {
                            setLinkErr(mutationFailureMessage(e));
                          } finally {
                            linkSavingRef.current = false;
                            setLinkSaving(false);
                          }
                        }}
                      />
                    </>
                  )}
                </SheetModal>

                <ConfirmSheet
                  testID="client-unlink-confirm"
                  visible={Boolean(unlinkTarget)}
                  title="Unlink client from matter?"
                  message={`Remove ${c.name} from ${unlinkTarget?.matter_code || ""} ${unlinkTarget?.matter_title || ""}? Existing matter history is preserved.`}
                  confirmLabel="Unlink"
                  destructive
                  busy={linkSaving}
                  error={unlinkErr}
                  onCancel={() => {
                    if (!linkSaving) {
                      setUnlinkTarget(null);
                      setUnlinkErr(null);
                    }
                  }}
                  onConfirm={async () => {
                    if (!unlinkTarget || linkSaving || linkSavingRef.current) return;
                    linkSavingRef.current = true;
                    setLinkSaving(true);
                    setUnlinkErr(null);
                    try {
                      await parity.unassignClientFromMatter(
                        unlinkTarget.matter_id,
                        c.id,
                      );
                      setUnlinkTarget(null);
                      setUnlinkErr(null);
                      toast.show("Client unlinked from matter.", "success");
                      detail.reload();
                      list.reload();
                    } catch (e) {
                      setUnlinkErr(mutationFailureMessage(e));
                    } finally {
                      linkSavingRef.current = false;
                      setLinkSaving(false);
                    }
                  }}
                />
              </>
            );
          })()
        )}
      </ScrollView>
    );
  }

  const allClients =
    list.resource.state === "ready"
      ? dedupeById([...list.resource.data.clients, ...extraClients])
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
        testID="screen-clients"
        eyebrow="Engagements & KYC"
        title="Clients"
        subtitle="Manage client entities, contacts, KYC status, and linked matters."
        action={
          canCreateClient ? (
            <ActionChip
              label="Add client"
              icon="add"
              variant="primary"
              onPress={() => {
                setFormErr(null);
                setCreateMatterPickerOpen(false);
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
      ) : allClients.length === 0 ? (
        <Empty
          icon="people-outline"
          title="No clients found"
          message="Add a client or adjust your search filter."
          action={
            canCreateClient ? (
              <ActionChip
                label="Add client"
                icon="add"
                variant="primary"
                onPress={() => {
                  setFormErr(null);
                  setCreateMatterPickerOpen(false);
                  setCreateOpen(true);
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Client directory"
            count={allClients.length}
            icon="people-outline"
          />
          {allClients.map((client) => (
            <SurfaceCard
              key={client.id}
              accentColor={colors.info}
              onPress={() => setSelectedClientId(client.id)}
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
                  {client.name}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={client.kyc_status} />
                </View>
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
          {nextCursor ? (
            <ActionChip
              testID="clients-load-more"
              label={loadingMore ? "Loading..." : "Load more clients"}
              variant="outline"
              fullWidth
              disabled={loadingMore}
              onPress={async () => {
                if (!nextCursor || loadingMore || loadingMoreClientsRef.current) return;
                const epoch = clientsPageEpochRef.current;
                const queryAtStart = appliedQuery;
                const cursorAtStart = nextCursor;
                loadingMoreClientsRef.current = true;
                setLoadingMore(true);
                try {
                  const page = await parity.listClients(
                    queryAtStart || undefined,
                    cursorAtStart,
                  );
                  if (epoch !== clientsPageEpochRef.current) return;
                  setExtraClients((prev) => dedupeById([...prev, ...page.clients]));
                  setNextCursor(page.next_cursor);
                } catch (err) {
                  if (epoch !== clientsPageEpochRef.current) return;
                  toast.show(mutationFailureMessage(err), "danger");
                } finally {
                  if (epoch === clientsPageEpochRef.current) {
                    loadingMoreClientsRef.current = false;
                    setLoadingMore(false);
                  }
                }
              }}
            />
          ) : null}
        </View>
      )}

      <SheetModal
        testID="create-client-sheet"
        visible={createOpen}
        title="Add a client"
        subtitle="Record client identity and primary contact details."
        closeDisabled={saving}
        onClose={() => {
          if (!saving) {
            setCreateMatterPickerOpen(false);
            setCreateOpen(false);
          }
        }}
      >
        {createMatterPickerOpen ? (
          <InlineRecordPicker
            testID="create-client-matter-picker"
            title="Link to matter"
            subtitle="Optionally associate this new client with an existing matter."
            searchPlaceholder="Search matters by code or title..."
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
              label="Client name *"
              value={name}
              onChangeText={setName}
              placeholder="Full legal name or company name"
            />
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
            <FocusedInput
              label="Primary contact"
              value={contactName}
              onChangeText={setContactName}
              placeholder="Contact person name"
            />
            <FocusedInput
              label="Email"
              value={contactEmail}
              onChangeText={setContactEmail}
              placeholder="counsel@client.example"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <FocusedInput
              label="Phone"
              value={contactPhone}
              onChangeText={setContactPhone}
              placeholder="+91 ..."
              keyboardType="phone-pad"
            />
            <FocusedInput
              label="City"
              value={city}
              onChangeText={setCity}
              placeholder="Mumbai / New Delhi / Bengaluru"
            />
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <FocusedInput
                  label="PAN (optional)"
                  value={pan}
                  onChangeText={setPan}
                  placeholder="ABCDE1234F"
                  autoCapitalize="characters"
                  maxLength={10}
                />
              </View>
              <View style={{ flex: 1 }}>
                <FocusedInput
                  label="GSTIN (optional)"
                  value={gstin}
                  onChangeText={setGstin}
                  placeholder="27ABCDE1234F1Z5"
                  autoCapitalize="characters"
                  maxLength={15}
                />
              </View>
            </View>
            <RecordPickerField
              testID="create-client-matter-trigger"
              clearTestID="create-client-matter-clear"
              label="Link to matter (optional)"
              valueLabel={createMatterLabel}
              placeholder="Select an existing matter to associate immediately..."
              onPress={() => setCreateMatterPickerOpen(true)}
              onClear={() => {
                setCreateMatterId(null);
                setCreateMatterLabel(null);
              }}
            />
            {createMatterId ? (
              <View style={{ gap: 8 }}>
                <FocusedInput
                  label="Client role on matter (optional)"
                  value={createMatterRole}
                  onChangeText={setCreateMatterRole}
                  placeholder="e.g., Petitioner / Claimant"
                />
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    paddingVertical: 2,
                  }}
                >
                  <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                    Set as primary client
                  </Text>
                  <Switch
                    testID="create-client-matter-primary"
                    value={createMatterPrimary}
                    onValueChange={setCreateMatterPrimary}
                    accessibilityLabel="Set as primary client"
                    accessibilityState={{ checked: createMatterPrimary }}
                  />
                </View>
              </View>
            ) : null}
            {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
            <ActionChip
              testID="create-client-submit"
              label={saving ? "Saving..." : "Save client"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={saving}
              onPress={() => void handleCreate()}
            />
          </>
        )}
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// NOTICES REGISTER SCREEN (supports both full-screen and embedded inside Matter)
// ============================================================================
export function NoticesScreen({
  parity,
  capabilities,
  requestBytes,
  initialNoticeId,
  matterId,
  embedded = false,
  onOpenMatter,
  backHandler,
}: {
  parity: WorkspaceParityRepository;
  capabilities?: string[];
  requestBytes?: RequestBytes;
  initialNoticeId?: string;
  matterId?: string;
  embedded?: boolean;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canManageNotices = hasAnyCap(capabilities, ["documents:manage", "matters:write"]);
  const canUploadNoticeFile = hasAnyCap(capabilities, ["documents:upload", "matters:write"]);
  const canSendNoticeEmail = hasAnyCap(capabilities, ["communications:write", "matters:write"]);

  const [filter, setFilter] = useState<"all" | "received" | "sent" | "reply_pending">("all");
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [extraNotices, setExtraNotices] = useState<NoticeRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const noticesPageEpochRef = useRef(0);
  const loadingMoreNoticesRef = useRef(false);

  const [selectedNoticeId, setSelectedNoticeId] = useState<string | null>(
    initialNoticeId ?? null,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [noticeType, setNoticeType] = useState<string>("Legal Notice");
  const [direction, setDirection] = useState<"received" | "sent">("received");
  const [eventDate, setEventDate] = useState<string>(localDay());
  const [authority, setAuthority] = useState("");
  const [receivedFrom, setReceivedFrom] = useState("");
  const [replyDueOn, setReplyDueOn] = useState<string | null>(null);
  const [summaryText, setSummaryText] = useState("");
  const [saving, setSaving] = useState(false);
  const createNoticeBusyRef = useRef(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [updatingNotice, setUpdatingNotice] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  // MOB-006: Notice file upload/download & Send notice email state
  const [fileBusy, setFileBusy] = useState(false);
  const fileBusyRef = useRef(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailRecipientsData, setEmailRecipientsData] =
    useState<NoticeEmailRecipients | null>(null);
  const [emailRecipientsLoading, setEmailRecipientsLoading] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailToName, setEmailToName] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [emailIncludeFile, setEmailIncludeFile] = useState(true);
  const [emailClientId, setEmailClientId] = useState<string | null>(null);
  const [emailMatterId, setEmailMatterId] = useState<string | null>(null);
  const [emailPreview, setEmailPreview] = useState<NoticeEmailPreview | null>(
    null,
  );
  const [emailBusy, setEmailBusy] = useState(false);
  const emailBusyRef = useRef(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const emailRecipientsAbortRef = useRef<AbortController | null>(null);
  const emailRecipientsEpochRef = useRef(0);

  const resetEmailComposerState = () => {
    emailRecipientsAbortRef.current?.abort();
    emailRecipientsAbortRef.current = null;
    emailRecipientsEpochRef.current += 1;
    setEmailRecipientsLoading(false);
    setEmailRecipientsData(null);
    setEmailTo("");
    setEmailToName("");
    setEmailSubject("");
    setEmailBody("");
    setEmailIncludeFile(false);
    setEmailClientId(null);
    setEmailMatterId(null);
    setEmailPreview(null);
    setEmailErr(null);
  };

  useEffect(() => {
    resetEmailComposerState();
    setEmailModalOpen(false);
    return () => {
      emailRecipientsAbortRef.current?.abort();
      emailRecipientsAbortRef.current = null;
      emailRecipientsEpochRef.current += 1;
    };
  }, [selectedNoticeId]);

  useEffect(() => {
    if (!backHandler || embedded) return;
    if (selectedNoticeId && !initialNoticeId) {
      backHandler.current = () => {
        setSelectedNoticeId(null);
        setDetailErr(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, selectedNoticeId, initialNoticeId, embedded]);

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
  useEffect(() => {
    noticesPageEpochRef.current += 1;
    loadingMoreNoticesRef.current = false;
    setLoadingMore(false);
    setExtraNotices([]);
    setNextCursor(null);
  }, [matterId, filter, appliedQuery]);
  useEffect(() => {
    if (list.resource.state === "ready") {
      noticesPageEpochRef.current += 1;
      loadingMoreNoticesRef.current = false;
      setLoadingMore(false);
      setExtraNotices([]);
      setNextCursor(list.resource.data.next_cursor);
    }
  }, [list.resource]);

  const detail = useResource(
    `notice-detail:${selectedNoticeId ?? ""}`,
    (signal) => parity.getNotice(selectedNoticeId!, signal),
    Boolean(selectedNoticeId),
  );

  const handleCreate = async () => {
    if (saving || createNoticeBusyRef.current) return;
    if (!subject.trim()) {
      setFormErr("Enter a notice subject.");
      return;
    }
    createNoticeBusyRef.current = true;
    setSaving(true);
    setFormErr(null);
    try {
      const created = await parity.createNotice({
        subject: subject.trim(),
        type: noticeType,
        direction,
        authority: authority.trim() || null,
        received_from: direction === "received" ? receivedFrom.trim() || null : null,
        received_on: direction === "received" ? eventDate || localDay() : null,
        sent_on: direction === "sent" ? eventDate || localDay() : null,
        reply_due_on: direction === "received" && replyDueOn ? replyDueOn : null,
        reply_required: direction === "received" && Boolean(replyDueOn),
        summary: summaryText.trim() || null,
        matter_ids: matterId ? [matterId] : [],
      });
      setCreateOpen(false);
      setSubject("");
      setAuthority("");
      setReceivedFrom("");
      setReplyDueOn(null);
      setSummaryText("");
      setEventDate(localDay());
      toast.show("Legal notice recorded.", "success");
      list.reload();
      summary.reload();
      if (!embedded) setSelectedNoticeId(created.id);
    } catch (err) {
      setFormErr(mutationFailureMessage(err));
    } finally {
      createNoticeBusyRef.current = false;
      setSaving(false);
    }
  };

  if (selectedNoticeId) {
    const detailBody = (
      <View style={embedded ? { gap: 12 } : styles.content}>
        {embedded ? (
          <ActionChip
            label="All matter notices"
            icon="arrow-back-outline"
            variant="outline"
            onPress={() => {
              setSelectedNoticeId(null);
              setDetailErr(null);
            }}
          />
        ) : null}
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
                  eyebrow={[formatEnumLabel(n.direction), n.type].filter(Boolean).join(" · ")}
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

                {detailErr ? <InlineBanner tone="danger" message={detailErr} /> : null}

                {canManageNotices &&
                !n.read_only &&
                n.direction === "received" &&
                n.reply_required &&
                !n.reply_sent ? (
                  <ActionChip
                    label={updatingNotice ? "Updating..." : "Mark reply sent"}
                    icon="checkmark-done-outline"
                    variant="primary"
                    disabled={updatingNotice}
                    onPress={async () => {
                      setUpdatingNotice(true);
                      setDetailErr(null);
                      try {
                        await parity.updateNotice(n.id, {
                          expected_updated_at: n.updated_at,
                          reply_sent: true,
                          reply_sent_on: localDay(),
                          status: "Responded",
                        });
                        toast.show("Notice marked Responded.", "success");
                        detail.reload();
                        list.reload();
                        summary.reload();
                      } catch (err) {
                        setDetailErr(mutationFailureMessage(err));
                      } finally {
                        setUpdatingNotice(false);
                      }
                    }}
                  />
                ) : null}

                <SurfaceCard>
                  <Fact label="Direction" value={formatEnumLabel(n.direction)} />
                  <Fact label="Notice type" value={n.type} />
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
                  {n.last_emailed_to ? (
                    <Fact
                      label="Last emailed"
                      value={[
                        n.last_emailed_to,
                        n.last_email_status
                          ? formatEnumLabel(n.last_email_status)
                          : null,
                        n.last_emailed_at
                          ? formatShortDate(n.last_emailed_at)
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
                  ) : null}
                </SurfaceCard>

                <SurfaceCard testID="notice-supporting-doc-card">
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <Text style={[styles.sectionLabel, { flex: 1, minWidth: 0 }]}>
                      Supporting document
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker
                        status={n.has_file ? "active" : "draft"}
                        label={n.has_file ? "Attached" : "No file"}
                      />
                    </View>
                  </View>
                  <Text style={styles.body}>
                    {n.has_file
                      ? n.filename || "Supporting notice document"
                      : "No supporting document attached yet."}
                  </Text>
                  <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                    {!n.read_only && canUploadNoticeFile ? (
                      <ActionChip
                        testID="notice-upload-file-btn"
                        label={
                          fileBusy
                            ? "Uploading..."
                            : n.has_file
                              ? "Replace document"
                              : "Upload document"
                        }
                        icon="cloud-upload-outline"
                        variant="secondary"
                        disabled={fileBusy}
                        onPress={async () => {
                          setFileBusy(true);
                          setDetailErr(null);
                          try {
                            let maxBytes = 20 * 1024 * 1024;
                            try {
                              const policy =
                                await parity.getNoticeUploadPolicy();
                              if (policy.state === "hard_limit") {
                                setDetailErr(
                                  "Workspace storage limit reached. Free space before uploading.",
                                );
                                return;
                              }
                              maxBytes = Math.min(
                                maxBytes,
                                policy.max_upload_size_bytes,
                              );
                            } catch {
                              // Fall back to bounded 20 MiB cap if policy endpoint unavailable
                            }
                            const picked = await pickBoundedDocumentBytes({
                              maxBytes,
                            });
                            if (!picked) return;
                            try {
                              await parity.uploadNoticeFile(
                                n.id,
                                n.updated_at,
                                picked,
                              );
                              toast.show(
                                `Uploaded ${picked.name} to notice.`,
                                "success",
                              );
                              detail.reload();
                              list.reload();
                            } finally {
                              picked.bytes.fill(0);
                            }
                          } catch (err) {
                            setDetailErr(mutationFailureMessage(err));
                          } finally {
                            setFileBusy(false);
                          }
                        }}
                      />
                    ) : null}
                    {n.has_file ? (
                      <ActionChip
                        testID="notice-download-file-btn"
                        label={fileBusy ? "Downloading..." : "Download document"}
                        icon="cloud-download-outline"
                        variant="outline"
                        disabled={fileBusy}
                        onPress={async () => {
                          if (fileBusy || fileBusyRef.current) return;
                          if (!requestBytes) {
                            toast.show(
                              "Document download requires an active binary session transport.",
                              "info",
                            );
                            return;
                          }
                          fileBusyRef.current = true;
                          setFileBusy(true);
                          setDetailErr(null);
                          try {
                            const fetched = await parity.downloadNoticeFile(
                              n.id,
                              requestBytes,
                            );
                            try {
                              if (!fetched.bytes.byteLength) {
                                throw new Error("Downloaded file was empty.");
                              }
                              const opened = await openPrivateExportFile({
                                bytes: fetched.bytes,
                                filename: n.filename || `notice-${n.id}.pdf`,
                                mimeType: fetched.contentType || "application/pdf",
                                title: n.subject,
                                message: n.subject,
                              });
                              toast.show(
                                `Document ready (${opened.filename}).`,
                                "success",
                              );
                            } finally {
                              fetched.bytes.fill(0);
                            }
                          } catch (err) {
                            setDetailErr(mutationFailureMessage(err));
                          } finally {
                            fileBusyRef.current = false;
                            setFileBusy(false);
                          }
                        }}
                      />
                    ) : null}
                    {canSendNoticeEmail ? (
                      <ActionChip
                        testID="notice-send-email-btn"
                        label="Send notice email"
                        icon="mail-outline"
                        variant="primary"
                        disabled={fileBusy}
                        onPress={async () => {
                          resetEmailComposerState();
                          setEmailIncludeFile(n.has_file);
                          setEmailModalOpen(true);
                          setEmailRecipientsLoading(true);
                          const ctrl = new AbortController();
                          emailRecipientsAbortRef.current = ctrl;
                          const epoch = ++emailRecipientsEpochRef.current;
                          try {
                            const rec = await parity.getNoticeEmailRecipients(
                              n.id,
                              ctrl.signal,
                            );
                            if (
                              ctrl.signal.aborted ||
                              epoch !== emailRecipientsEpochRef.current
                            ) {
                              return;
                            }
                            setEmailRecipientsData(rec);
                            setEmailSubject(rec.default_subject || n.subject);
                            setEmailBody(rec.default_body || n.summary || "");
                            setEmailIncludeFile(rec.has_file);
                            const first = rec.recipients[0];
                            if (first) {
                              setEmailTo(first.email);
                              setEmailToName(first.name ?? "");
                              setEmailClientId(first.client_id);
                              setEmailMatterId(first.matter_id);
                            } else {
                              setEmailTo("");
                              setEmailToName("");
                              setEmailClientId(null);
                              setEmailMatterId(
                                n.matter_links[0]?.matter_id ?? null,
                              );
                            }
                          } catch (err) {
                            if (
                              ctrl.signal.aborted ||
                              epoch !== emailRecipientsEpochRef.current
                            ) {
                              return;
                            }
                            setEmailErr(mutationFailureMessage(err));
                          } finally {
                            if (
                              !ctrl.signal.aborted &&
                              epoch === emailRecipientsEpochRef.current
                            ) {
                              emailRecipientsAbortRef.current = null;
                              setEmailRecipientsLoading(false);
                            }
                          }
                        }}
                      />
                    ) : null}
                  </View>
                </SurfaceCard>

                <SheetModal
                  testID="notice-email-sheet"
                  visible={emailModalOpen}
                  title="Send notice email"
                  subtitle={n.subject}
                  closeDisabled={emailBusy}
                  onClose={() => {
                    if (!emailBusy) {
                      emailRecipientsAbortRef.current?.abort();
                      emailRecipientsAbortRef.current = null;
                      emailRecipientsEpochRef.current += 1;
                      setEmailRecipientsLoading(false);
                      setEmailModalOpen(false);
                    }
                  }}
                >
                  {emailRecipientsLoading ? (
                    <SkeletonRows count={2} />
                  ) : !emailPreview ? (
                    <View style={{ gap: 10 }}>
                      {emailRecipientsData &&
                      emailRecipientsData.recipients.length > 0 ? (
                        <View style={{ gap: 6 }}>
                          <Text style={styles.fieldLabel}>
                            Suggested recipients
                          </Text>
                          <View
                            style={[styles.row, { flexWrap: "wrap", gap: 6 }]}
                          >
                            {emailRecipientsData.recipients.map((rec, idx) => (
                              <ActionChip
                                key={`${rec.email}-${idx}`}
                                testID={`notice-email-recipient-${idx}`}
                                label={
                                  rec.name
                                    ? `${rec.name} (${rec.email})`
                                    : rec.email
                                }
                                variant={
                                  emailTo === rec.email ? "selected" : "outline"
                                }
                                onPress={() => {
                                  setEmailTo(rec.email);
                                  setEmailToName(rec.name ?? "");
                                  setEmailClientId(rec.client_id);
                                  setEmailMatterId(rec.matter_id);
                                  setEmailPreview(null);
                                }}
                              />
                            ))}
                          </View>
                        </View>
                      ) : null}
                      <FocusedInput
                        testID="notice-email-to"
                        label="Recipient email *"
                        value={emailTo}
                        onChangeText={(v) => {
                          setEmailTo(v);
                          setEmailPreview(null);
                          const normalized = v.trim().toLowerCase();
                          const matchesSelectedSuggested = Boolean(
                            emailClientId &&
                              emailRecipientsData?.recipients.some(
                                (r) =>
                                  r.client_id === emailClientId &&
                                  r.email.trim().toLowerCase() === normalized,
                              ),
                          );
                          if (!matchesSelectedSuggested) {
                            setEmailClientId(null);
                          }
                        }}
                        placeholder="client@example.com"
                        autoCapitalize="none"
                        keyboardType="email-address"
                      />
                      <FocusedInput
                        testID="notice-email-name"
                        label="Recipient name (optional)"
                        value={emailToName}
                        onChangeText={setEmailToName}
                        placeholder="Client or advocate name"
                      />
                      <FocusedInput
                        testID="notice-email-subject"
                        label="Subject *"
                        value={emailSubject}
                        onChangeText={(v) => {
                          setEmailSubject(v);
                          setEmailPreview(null);
                        }}
                        placeholder="Notice subject"
                      />
                      <FocusedInput
                        testID="notice-email-body"
                        label="Message *"
                        value={emailBody}
                        onChangeText={(v) => {
                          setEmailBody(v);
                          setEmailPreview(null);
                        }}
                        placeholder="Covering message for the notice..."
                        multiline
                        numberOfLines={4}
                      />
                      {n.has_file ? (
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
                            Include supporting document ({n.filename || "file"})
                          </Text>
                          <Switch
                            testID="notice-email-include-file"
                            value={emailIncludeFile}
                            onValueChange={(v) => {
                              setEmailIncludeFile(v);
                              setEmailPreview(null);
                            }}
                            accessibilityLabel="Include supporting document attachment"
                            accessibilityState={{ checked: emailIncludeFile }}
                          />
                        </View>
                      ) : null}
                      {emailErr ? (
                        <InlineBanner tone="danger" message={emailErr} />
                      ) : null}
                      <ActionChip
                        testID="notice-email-preview-btn"
                        label={
                          emailBusy ? "Preparing preview..." : "Preview email"
                        }
                        icon="eye-outline"
                        variant="primary"
                        fullWidth
                        disabled={emailBusy}
                        onPress={async () => {
                          if (emailBusy || emailBusyRef.current) return;
                          if (!emailTo.trim().includes("@")) {
                            setEmailErr("Enter a valid recipient email address.");
                            return;
                          }
                          emailBusyRef.current = true;
                          setEmailBusy(true);
                          setEmailErr(null);
                          try {
                            const prev = await parity.previewNoticeEmail(n.id, {
                              recipient_email: emailTo.trim(),
                              recipient_name: emailToName.trim() || null,
                              subject: emailSubject.trim() || null,
                              body: emailBody.trim() || null,
                              include_attachment: n.has_file && emailIncludeFile,
                              matter_id: emailMatterId,
                              client_id: emailClientId,
                            });
                            setEmailPreview(prev);
                          } catch (err) {
                            setEmailErr(mutationFailureMessage(err));
                          } finally {
                            emailBusyRef.current = false;
                            setEmailBusy(false);
                          }
                        }}
                      />
                    </View>
                  ) : (
                    <View testID="notice-email-preview-card" style={{ gap: 10 }}>
                      <InlineBanner
                        tone="info"
                        message="Confirm the recipient, subject, body, and attachment before sending."
                      />
                      <SurfaceCard>
                        <Fact
                          label="To"
                          value={
                            emailPreview.recipient_name
                              ? `${emailPreview.recipient_name} <${emailPreview.recipient_email}>`
                              : emailPreview.recipient_email
                          }
                        />
                        <Fact label="Subject" value={emailPreview.subject} />
                        <Text selectable style={styles.body}>
                          {emailPreview.body}
                        </Text>
                        {emailPreview.include_attachment &&
                        emailPreview.attachment_filename ? (
                          <Fact
                            label="Attachment"
                            value={emailPreview.attachment_filename}
                          />
                        ) : null}
                      </SurfaceCard>
                      {emailErr ? (
                        <InlineBanner tone="danger" message={emailErr} />
                      ) : null}
                      <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                        <ActionChip
                          testID="notice-email-edit-btn"
                          label="Edit"
                          icon="arrow-back-outline"
                          variant="outline"
                          disabled={emailBusy}
                          onPress={() => {
                            setEmailErr(null);
                            setEmailPreview(null);
                          }}
                        />
                        <ActionChip
                          testID="notice-email-send-submit"
                          label={emailBusy ? "Sending..." : "Confirm & send"}
                          icon="send-outline"
                          variant="primary"
                          disabled={emailBusy}
                          onPress={async () => {
                            if (emailBusy || emailBusyRef.current) return;
                            emailBusyRef.current = true;
                            setEmailBusy(true);
                            setEmailErr(null);
                            try {
                              const res = await parity.sendNoticeEmail(n.id, {
                                recipient_email: emailPreview.recipient_email,
                                recipient_name: emailPreview.recipient_name,
                                subject: emailPreview.subject,
                                body: emailPreview.body,
                                include_attachment:
                                  emailPreview.include_attachment,
                                matter_id: emailPreview.matter_id,
                                client_id: emailClientId,
                                preview_token: emailPreview.preview_token,
                              });
                              if (res.status !== "sent") {
                                setEmailErr(
                                  res.detail ||
                                    "Notice email could not be sent.",
                                );
                                return;
                              }
                              resetEmailComposerState();
                              setEmailModalOpen(false);
                              toast.show(
                                `Notice email sent to ${res.recipient_email}.`,
                                "success",
                              );
                              detail.reload();
                            } catch (err) {
                              setEmailErr(mutationFailureMessage(err));
                            } finally {
                              emailBusyRef.current = false;
                              setEmailBusy(false);
                            }
                          }}
                        />
                      </View>
                    </View>
                  )}
                </SheetModal>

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
                        <Text style={[styles.mono, { color: colors.brand, fontFamily: fonts.sansBold }]}>
                          {m.matter_code}
                        </Text>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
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
      </View>
    );

    if (embedded) return detailBody;
    return (
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={detail.resource.state === "loading"}
            onRefresh={detail.reload}
            tintColor={colors.brand}
          />
        }
      >
        {detailBody}
      </ScrollView>
    );
  }

  const allNotices =
    list.resource.state === "ready"
      ? dedupeById([...list.resource.data.notices, ...extraNotices])
      : [];

  const listBody = (
    <View style={embedded ? { gap: 12 } : styles.content}>
      {!matterId ? (
        <RegisterHeader
          testID="screen-notices"
          title="Notices"
          subtitle="Track received and sent notices, authorities, and reply deadlines."
          action={
            canManageNotices ? (
              <ActionChip
                label="New notice"
                icon="add"
                variant="primary"
                onPress={() => {
                  setFormErr(null);
                  setCreateOpen(true);
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <Text style={styles.heading}>Matter Notices</Text>
          {canManageNotices ? (
            <ActionChip
              label="Add notice"
              icon="add"
              variant="primary"
              onPress={() => {
                setFormErr(null);
                setCreateOpen(true);
              }}
            />
          ) : null}
        </View>
      )}

      <FilterChipRow
        value={filter}
        onChange={setFilter}
        options={[
          {
            value: "received",
            label:
              summary.resource.state === "ready"
                ? `Received (${summary.resource.data.received_count})`
                : "Received",
          },
          {
            value: "sent",
            label:
              summary.resource.state === "ready"
                ? `Sent (${summary.resource.data.sent_count})`
                : "Sent",
          },
          { value: "all", label: "All" },
          {
            value: "reply_pending",
            label:
              summary.resource.state === "ready" &&
              summary.resource.data.pending_reply_count > 0
                ? `Reply pending (${summary.resource.data.pending_reply_count})`
                : "Reply pending",
          },
        ]}
      />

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

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={list.resource.error.message}
          actionLabel="Retry"
          onAction={list.reload}
        />
      ) : allNotices.length === 0 ? (
        <Empty
          icon="mail-unread-outline"
          title="No notices recorded"
          message="Record received or sent legal notices here to track reply deadlines."
          action={
            canManageNotices ? (
              <ActionChip
                label="New notice"
                icon="add"
                variant="primary"
                onPress={() => {
                  setFormErr(null);
                  setCreateOpen(true);
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Notices"
            count={list.resource.data.total ?? allNotices.length}
            icon="mail-unread-outline"
          />
          {allNotices.map((n) => (
            <SurfaceCard
              key={n.id}
              accentColor={
                n.reply_required && !n.reply_sent ? colors.warning : colors.info
              }
              onPress={() => setSelectedNoticeId(n.id)}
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
                    { color: colors.warning, flex: 1, minWidth: 0 },
                  ]}
                >
                  {[formatEnumLabel(n.direction), n.type].filter(Boolean).join(" · ")}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={n.status} />
                </View>
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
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
          {nextCursor ? (
            <ActionChip
              testID="notices-load-more"
              label={loadingMore ? "Loading..." : "Load more notices"}
              variant="outline"
              fullWidth
              disabled={loadingMore}
              onPress={async () => {
                if (!nextCursor || loadingMore || loadingMoreNoticesRef.current) return;
                const epoch = noticesPageEpochRef.current;
                const queryAtStart = appliedQuery;
                const filterAtStart = filter;
                const matterAtStart = matterId;
                const cursorAtStart = nextCursor;
                loadingMoreNoticesRef.current = true;
                setLoadingMore(true);
                try {
                  const page = await parity.listNotices({
                    matter_id: matterAtStart,
                    query: queryAtStart || undefined,
                    direction:
                      filterAtStart === "received" || filterAtStart === "sent"
                        ? filterAtStart
                        : undefined,
                    reply_status:
                      filterAtStart === "reply_pending"
                        ? "reply_pending"
                        : undefined,
                    cursor: cursorAtStart,
                  });
                  if (epoch !== noticesPageEpochRef.current) return;
                  setExtraNotices((prev) => dedupeById([...prev, ...page.notices]));
                  setNextCursor(page.next_cursor);
                } catch (err) {
                  if (epoch !== noticesPageEpochRef.current) return;
                  toast.show(mutationFailureMessage(err), "danger");
                } finally {
                  if (epoch === noticesPageEpochRef.current) {
                    loadingMoreNoticesRef.current = false;
                    setLoadingMore(false);
                  }
                }
              }}
            />
          ) : null}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="Record legal notice"
        subtitle="Log a received or sent legal notice and optional reply deadline."
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setCreateOpen(false);
        }}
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
          <Text style={styles.fieldLabel}>Notice type *</Text>
          <FilterChipRow
            value={noticeType}
            onChange={setNoticeType}
            options={NOTICE_TYPES.map((t) => ({ value: t, label: t }))}
          />
        </View>
        <FocusedInput
          label="Subject *"
          value={subject}
          onChangeText={setSubject}
          placeholder="e.g., Demand notice u/s 138 NI Act"
        />
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>
            {direction === "received" ? "Received date" : "Sent date"}
          </Text>
          <NativeDatePicker
            testID="notice-event-date-picker"
            value={eventDate}
            onChange={setEventDate}
            label={direction === "received" ? "Pick received date" : "Pick sent date"}
            confirmLabel="Set date"
          />
        </View>
        <FocusedInput
          label="Authority / Court / Sender"
          value={authority}
          onChangeText={setAuthority}
          placeholder="Authority or issuing office"
        />
        {direction === "received" ? (
          <>
            <FocusedInput
              label="Received from"
              value={receivedFrom}
              onChangeText={setReceivedFrom}
              placeholder="Opposing party or advocate"
            />
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Reply due date (optional)</Text>
              <NativeDatePicker
                testID="notice-reply-due-date-picker"
                value={replyDueOn}
                onChange={setReplyDueOn}
                onClear={() => setReplyDueOn(null)}
                label="Pick reply due date"
                confirmLabel="Set due date"
                onInvalidDate={() => setFormErr("Select a valid reply due date.")}
              />
            </View>
          </>
        ) : null}
        <FocusedInput
          label="Summary"
          value={summaryText}
          onChangeText={setSummaryText}
          placeholder="Key facts, relief sought, or action required..."
          multiline
          numberOfLines={3}
        />
        {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save notice"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={() => void handleCreate()}
        />
      </SheetModal>
    </View>
  );

  if (embedded) return listBody;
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
    >
      {listBody}
    </ScrollView>
  );
}

// ============================================================================
// LEGAL INTAKE SCREEN
// ============================================================================
export function IntakeScreen({
  parity,
  capabilities,
  onOpenMatter,
  backHandler,
}: {
  parity: WorkspaceParityRepository;
  capabilities?: string[];
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canSubmit = hasAnyCap(capabilities, ["intake:submit", "matters:write"]);
  const canTriage = hasAnyCap(capabilities, ["intake:triage", "matters:write"]);
  const canPromote = hasAnyCap(capabilities, ["intake:promote", "matters:write"]);

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selected, setSelected] = useState<IntakeRequest | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [promoteTarget, setPromoteTarget] = useState<IntakeRequest | null>(null);
  const [triageBusy, setTriageBusy] = useState(false);
  const triageBusyRef = useRef(false);
  const [triageErr, setTriageErr] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);

  // Create form
  const [title, setTitle] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [businessUnit, setBusinessUnit] = useState("");
  const [priority, setPriority] = useState<IntakeRequest["priority"]>("medium");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const createIntakeBusyRef = useRef(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Promote form with live matter-code availability check & forum level
  const [promoteCode, setPromoteCode] = useState("");
  const [promoteArea, setPromoteArea] = useState("Commercial Litigation");
  const [promoteForum, setPromoteForum] = useState<ForumLevel>("high_court");
  const [codeCheck, setCodeCheck] = useState<{
    available: boolean;
    reason: string | null;
    suggestion: string | null;
  } | null>(null);
  const [promoting, setPromoting] = useState(false);
  const promoteBusyRef = useRef(false);
  const [promoteErr, setPromoteErr] = useState<string | null>(null);

  useEffect(() => {
    if (!backHandler) return;
    if (selected) {
      backHandler.current = () => {
        setSelected(null);
        setTriageErr(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, selected]);

  // Live matter code availability check inside Promote modal
  useEffect(() => {
    const code = promoteCode.trim();
    if (!promoteTarget || code.length < 2) {
      setCodeCheck(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void parity
        .checkMatterCode(code, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setCodeCheck({
              available: res.available,
              reason: res.reason,
              suggestion: res.suggestion,
            });
          }
        })
        .catch(() => {
          // Best-effort hint; server still enforces on submit
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [promoteCode, promoteTarget, parity]);

  const list = useResource(
    `intake:${statusFilter}`,
    (signal) =>
      parity.listIntake(statusFilter === "all" ? undefined : statusFilter, false, signal),
  );

  const handleCreate = async () => {
    if (saving || createIntakeBusyRef.current) return;
    if (title.trim().length < 3 || requesterName.trim().length < 2 || description.trim().length < 10) {
      setFormErr("Enter a title (3+ chars), requester name, and description (10+ chars).");
      return;
    }
    createIntakeBusyRef.current = true;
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
      toast.show("Intake request submitted.", "success");
      list.reload();
    } catch (err) {
      setFormErr(mutationFailureMessage(err));
    } finally {
      createIntakeBusyRef.current = false;
      setSaving(false);
    }
  };

  const applyTriageStatus = async (
    nextStatus: IntakeRequest["status"],
  ): Promise<boolean> => {
    if (!selected || triageBusy || triageBusyRef.current) return false;
    triageBusyRef.current = true;
    setTriageBusy(true);
    setTriageErr(null);
    try {
      const next = await parity.updateIntake(selected.id, { status: nextStatus });
      setSelected(next);
      toast.show(`Status updated to ${formatEnumLabel(nextStatus)}.`, "success");
      list.reload();
      return true;
    } catch (err) {
      setTriageErr(mutationFailureMessage(err));
      return false;
    } finally {
      triageBusyRef.current = false;
      setTriageBusy(false);
    }
  };

  const handlePromote = async () => {
    if (promoting || promoteBusyRef.current) return;
    if (!promoteTarget || promoteCode.trim().length < 2) {
      setPromoteErr("Enter a valid matter code (letters, digits, hyphens).");
      return;
    }
    promoteBusyRef.current = true;
    setPromoting(true);
    setPromoteErr(null);
    try {
      const updated = await parity.promoteIntake(promoteTarget.id, {
        matter_code: promoteCode.trim().toUpperCase(),
        matter_title: promoteTarget.title,
        practice_area: promoteArea.trim() || "General",
        forum_level: promoteForum,
      });
      setPromoteTarget(null);
      setSelected(updated);
      toast.show("Promoted to linked matter.", "success");
      list.reload();
    } catch (err) {
      setPromoteErr(mutationFailureMessage(err));
    } finally {
      promoteBusyRef.current = false;
      setPromoting(false);
    }
  };

  if (selected) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          eyebrow={formatEnumLabel(selected.category)}
          title={selected.title}
          subtitle={`Requested by ${selected.requester_name}${selected.business_unit ? ` · ${selected.business_unit}` : ""}`}
        />
        <View style={styles.row}>
          <StatusMarker status={selected.status} />
          <StatusMarker status={selected.priority} label={`Priority: ${formatEnumLabel(selected.priority)}`} />
        </View>
        {triageErr ? <InlineBanner tone="danger" message={triageErr} /> : null}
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
        ) : canTriage || canPromote ? (
          <View style={{ gap: 10 }}>
            {canTriage ? (
              <>
                <SectionRule title="Triage status" icon="options-outline" />
                <View style={styles.row}>
                  {(["triaging", "in_progress", "completed", "rejected"] as const).map((st) => (
                    <ActionChip
                      key={st}
                      label={formatEnumLabel(st)}
                      variant={
                        selected.status === st
                          ? "selected"
                          : st === "rejected"
                            ? "danger"
                            : "outline"
                      }
                      disabled={triageBusy}
                      onPress={() => {
                        if (st === "rejected") {
                          setTriageErr(null);
                          setConfirmReject(true);
                        } else {
                          void applyTriageStatus(st);
                        }
                      }}
                    />
                  ))}
                </View>
              </>
            ) : null}
            {canPromote && selected.promotable ? (
              <ActionChip
                label="Promote to matter"
                icon="arrow-up-circle-outline"
                variant="primary"
                onPress={() => {
                  setPromoteCode("");
                  setPromoteForum("high_court");
                  setCodeCheck(null);
                  setPromoteErr(null);
                  setPromoteTarget(selected);
                }}
              />
            ) : null}
          </View>
        ) : null}

        <ConfirmSheet
          testID="intake-reject-confirm"
          visible={confirmReject}
          title="Reject intake request?"
          message="This marks the request as rejected and removes it from active legal triage."
          confirmLabel="Reject request"
          destructive
          busy={triageBusy}
          error={triageErr}
          onCancel={() => {
            if (!triageBusy) {
              setConfirmReject(false);
              setTriageErr(null);
            }
          }}
          onConfirm={async () => {
            const ok = await applyTriageStatus("rejected");
            if (ok) setConfirmReject(false);
          }}
        />

        <SheetModal
          visible={Boolean(promoteTarget)}
          title="Promote intake to matter"
          subtitle="Creates a tracked matter linked directly to this intake request."
          closeDisabled={promoting}
          onClose={() => {
            if (!promoting) setPromoteTarget(null);
          }}
        >
          <FocusedInput
            label="Matter code *"
            value={promoteCode}
            onChangeText={setPromoteCode}
            placeholder="e.g., LIT-2026-042"
            autoCapitalize="characters"
            error={
              codeCheck && !codeCheck.available
                ? codeCheck.reason || "This matter code is already taken."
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
            label="Practice area"
            value={promoteArea}
            onChangeText={setPromoteArea}
            placeholder="Commercial Litigation"
          />
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Forum level</Text>
            <FilterChipRow<ForumLevel>
              value={promoteForum}
              onChange={setPromoteForum}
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
          {promoteErr ? <InlineBanner tone="danger" message={promoteErr} /> : null}
          <ActionChip
            label={promoting ? "Promoting..." : "Create linked matter"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={promoting || (codeCheck !== null && !codeCheck.available)}
            onPress={() => void handlePromote()}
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
          canSubmit ? (
            <ActionChip
              label="New request"
              icon="add"
              variant="primary"
              onPress={() => {
                setFormErr(null);
                setCreateOpen(true);
              }}
            />
          ) : undefined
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
          { value: "rejected", label: "Rejected" },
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
      ) : list.resource.data.length === 0 ? (
        <Empty
          icon="file-tray-full-outline"
          title="Intake queue is clear"
          message="File a new intake request or switch status filters to inspect past requests."
          action={
            canSubmit ? (
              <ActionChip
                testID="intake-empty-new-request"
                label="New request"
                icon="add"
                variant="primary"
                onPress={() => {
                  setFormErr(null);
                  setCreateOpen(true);
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule title="Requests" count={list.resource.data.length} icon="file-tray-full-outline" />
          {list.resource.data.map((req) => (
            <SurfaceCard
              key={req.id}
              accentColor={req.priority === "urgent" ? colors.danger : colors.brand}
              onPress={() => {
                setTriageErr(null);
                setSelected(req);
              }}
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
                <StatusMarker status={req.status} />
                <StatusMarker status={req.priority} />
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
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
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setCreateOpen(false);
        }}
      >
        <FocusedInput
          label="Title *"
          value={title}
          onChangeText={setTitle}
          placeholder="Brief summary of legal need"
        />
        <FocusedInput
          label="Requester name *"
          value={requesterName}
          onChangeText={setRequesterName}
          placeholder="Name of requester"
        />
        <FocusedInput
          label="Business unit"
          value={businessUnit}
          onChangeText={setBusinessUnit}
          placeholder="Procurement / Sales / HR / Finance"
        />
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
        <FocusedInput
          label="Description *"
          value={description}
          onChangeText={setDescription}
          placeholder="Provide background, urgency, and counterparties..."
          multiline
          numberOfLines={4}
        />
        {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
        <ActionChip
          label={saving ? "Submitting..." : "Submit intake"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving}
          onPress={() => void handleCreate()}
        />
      </SheetModal>
    </ScrollView>
  );
}
