import React, { useState } from "react";
import { RefreshControl, ScrollView, Switch, Text, TextInput, View } from "react-native";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  HorizontalTabStrip,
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
import { colors, styles } from "../../components/theme";
import type {
  ContractsIpOpsRepository,
  NotificationPreferencesState,
} from "../../domain/contracts-ip-ops";
import { readFailure } from "../../domain/repository";
import { useResource } from "../useResource";

// ============================================================================
// FULL CONTRACTS COCKPIT SCREEN
// ============================================================================
export function ContractsHubScreen({
  repo,
  initialContractId,
}: {
  repo: ContractsIpOpsRepository;
  initialContractId?: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialContractId ?? null);
  const [tab, setTab] = useState<"overview" | "clauses" | "obligations" | "terms" | "playbook">("overview");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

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

  const list = useResource(
    `contracts-hub:${appliedQuery}`,
    (signal) => repo.listContracts(appliedQuery || undefined, null, signal),
    !selectedId,
  );
  const workspace = useResource(
    `contract-ws:${selectedId ?? ""}`,
    (signal) => repo.contractWorkspace(selectedId!, signal),
    Boolean(selectedId),
  );

  const runAction = async (label: string, fn: () => Promise<unknown>, successMsg: string) => {
    setBusyAction(label);
    setBanner(null);
    try {
      await fn();
      setBanner(successMsg);
      workspace.reload();
    } catch (err) {
      setBanner(readFailure(err).message);
    } finally {
      setBusyAction(null);
    }
  };

  if (selectedId) {
    return (
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={workspace.resource.state === "loading"}
            onRefresh={workspace.reload}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        <ActionChip
          label="All contracts"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => {
            setSelectedId(null);
            setBanner(null);
          }}
        />
        {workspace.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : workspace.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={workspace.resource.error.message}
            actionLabel="Retry"
            onAction={workspace.reload}
          />
        ) : (
          (() => {
            const ws = workspace.resource.data;
            const c = ws.contract;
            return (
              <>
                <RegisterHeader
                  eyebrow={c.contract_code}
                  title={c.title}
                  subtitle={[c.counterparty_name, c.contract_type].filter(Boolean).join(" · ")}
                />
                <View style={styles.row}>
                  <StatusMarker status={c.status} />
                  {c.total_value_minor !== null ? (
                    <Text style={[styles.mono, { fontWeight: "700" }]}>
                      {formatMoneyMinor(c.total_value_minor, c.currency)}
                    </Text>
                  ) : null}
                </View>

                <HorizontalTabStrip
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { value: "overview", label: "Overview" },
                    { value: "clauses", label: "Clauses", count: ws.clauses.length },
                    { value: "obligations", label: "Obligations", count: ws.obligations.length },
                    { value: "terms", label: "Terms", count: ws.term_suggestions.length },
                    { value: "playbook", label: "Playbook", count: ws.playbook_hits.length },
                  ]}
                />

                {banner ? <InlineBanner tone="info" message={banner} /> : null}

                {tab === "overview" ? (
                  <SurfaceCard>
                    <Fact label="Counterparty" value={c.counterparty_name} />
                    <Fact label="Contract type" value={c.contract_type} />
                    <Fact label="Jurisdiction" value={c.jurisdiction} />
                    <Fact label="Effective on" value={formatShortDate(c.effective_on)} mono />
                    <Fact label="Expires on" value={formatShortDate(c.expires_on)} mono />
                    <Fact label="Renewal on" value={formatShortDate(c.renewal_on)} mono />
                    <Fact label="Auto-renewal" value={c.auto_renewal ? "Yes" : "No"} />
                    {c.summary ? <Fact label="Summary" value={c.summary} /> : null}
                  </SurfaceCard>
                ) : tab === "clauses" ? (
                  <View style={{ gap: 10 }}>
                    <ActionChip
                      label={busyAction === "clauses" ? "Extracting..." : "AI extract clauses"}
                      icon="sparkles-outline"
                      variant="secondary"
                      disabled={Boolean(busyAction)}
                      onPress={() =>
                        runAction(
                          "clauses",
                          () => repo.extractContractClauses(c.id),
                          "Clause extraction completed.",
                        )
                      }
                    />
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
                          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                              {cl.title}
                            </Text>
                            <StatusMarker
                              status={cl.risk_level}
                              label={`${formatEnumLabel(cl.risk_level)} risk`}
                            />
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
                      <ActionChip
                        label="Add obligation"
                        icon="add"
                        variant="primary"
                        onPress={() => setOblOpen(true)}
                      />
                      <ActionChip
                        label={busyAction === "obl" ? "Extracting..." : "AI extract"}
                        icon="sparkles-outline"
                        variant="secondary"
                        disabled={Boolean(busyAction)}
                        onPress={() =>
                          runAction(
                            "obl",
                            () => repo.extractContractObligations(c.id),
                            "Obligation extraction completed.",
                          )
                        }
                      />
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
                          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                              {ob.title}
                            </Text>
                            <StatusMarker status={ob.status} />
                          </View>
                          {ob.description ? <Text style={styles.muted}>{ob.description}</Text> : null}
                          <Text style={styles.mono}>
                            {[ob.due_on ? `Due ${formatShortDate(ob.due_on)}` : null, formatEnumLabel(ob.priority)]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                          {ob.status !== "completed" ? (
                            <ActionChip
                              label="Mark completed"
                              icon="checkmark-outline"
                              variant="outline"
                              disabled={Boolean(busyAction)}
                              onPress={() =>
                                runAction(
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
                    ws.term_suggestions.map((ts) => (
                      <SurfaceCard key={ts.id} accentColor={colors.accent}>
                        <StatusMarker status={ts.status} />
                        <Fact label="Effective on" value={formatShortDate(ts.suggested_effective_on)} mono />
                        <Fact label="Expires on" value={formatShortDate(ts.suggested_expires_on)} mono />
                        <Fact label="Renewal on" value={formatShortDate(ts.suggested_renewal_on)} mono />
                        {ts.status === "pending" ? (
                          <View style={styles.row}>
                            <ActionChip
                              label="Accept"
                              icon="checkmark-outline"
                              variant="primary"
                              disabled={Boolean(busyAction)}
                              onPress={() =>
                                runAction(
                                  ts.id,
                                  () => repo.decideContractTerm(c.id, ts.id, "accept", ts.updated_at),
                                  "Term suggestion accepted.",
                                )
                              }
                            />
                            <ActionChip
                              label="Reject"
                              icon="close-outline"
                              variant="danger"
                              disabled={Boolean(busyAction)}
                              onPress={() =>
                                runAction(
                                  ts.id,
                                  () => repo.decideContractTerm(c.id, ts.id, "reject", ts.updated_at),
                                  "Term suggestion rejected.",
                                )
                              }
                            />
                          </View>
                        ) : null}
                      </SurfaceCard>
                    ))
                  )
                ) : (
                  <View style={{ gap: 10 }}>
                    <ActionChip
                      label={busyAction === "pb" ? "Comparing..." : "Compare against playbook"}
                      icon="shield-checkmark-outline"
                      variant="secondary"
                      disabled={Boolean(busyAction)}
                      onPress={() =>
                        runAction(
                          "pb",
                          () => repo.compareContractPlaybook(c.id),
                          "Playbook comparison refreshed.",
                        )
                      }
                    />
                    {ws.playbook_hits.length === 0 ? (
                      <Empty
                        icon="shield-checkmark-outline"
                        title="No playbook findings yet"
                        message="Run Compare against playbook to check extracted clauses against your standards."
                      />
                    ) : (
                      ws.playbook_hits.map((hit, idx) => (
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
                          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                              {hit.rule_name}
                            </Text>
                            <StatusMarker status={hit.status} />
                          </View>
                          {hit.detail ? <Text style={styles.body}>{hit.detail}</Text> : null}
                          {hit.expected_position ? (
                            <Text style={styles.label}>Expected: {hit.expected_position}</Text>
                          ) : null}
                        </SurfaceCard>
                      ))
                    )}
                  </View>
                )}

                <SheetModal
                  visible={oblOpen}
                  title="Add contract obligation"
                  onClose={() => setOblOpen(false)}
                >
                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Obligation title *</Text>
                    <TextInput
                      value={oblTitle}
                      onChangeText={setOblTitle}
                      placeholder="e.g., Annual insurance certificate delivery"
                      placeholderTextColor={colors.muted}
                      style={styles.field}
                    />
                  </View>
                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Notes</Text>
                    <TextInput
                      value={oblDesc}
                      onChangeText={setOblDesc}
                      placeholder="Details or deliverables..."
                      placeholderTextColor={colors.muted}
                      multiline
                      style={[styles.field, { minHeight: 80, textAlignVertical: "top" }]}
                    />
                  </View>
                  <ActionChip
                    label="Save obligation"
                    icon="checkmark-outline"
                    variant="primary"
                    fullWidth
                    disabled={!oblTitle.trim() || Boolean(busyAction)}
                    onPress={async () => {
                      await runAction(
                        "add-obl",
                        () =>
                          repo.createContractObligation(c.id, {
                            title: oblTitle.trim(),
                            description: oblDesc.trim() || null,
                            priority: "medium",
                          }),
                        "Obligation added.",
                      );
                      setOblOpen(false);
                      setOblTitle("");
                      setOblDesc("");
                    }}
                  />
                </SheetModal>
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
        testID="screen-contracts"
        eyebrow="Commercial Agreements"
        title="Contracts"
        subtitle="Review clauses, track obligations, approve term suggestions, and compare playbooks."
        action={
          <ActionChip
            label="New contract"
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
        placeholder="Search by contract code, title, or counterparty..."
      />

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner tone="danger" message={list.resource.error.message} />
      ) : list.resource.data.contracts.length === 0 ? (
        <Empty
          icon="document-text-outline"
          title="No contracts found"
          message="Create a contract record or clear your search filter."
        />
      ) : (
        <View style={{ gap: 8 }}>
          <SectionRule
            title="Contract repository"
            count={list.resource.data.contracts.length}
            icon="document-text-outline"
          />
          {list.resource.data.contracts.map((c) => (
            <SurfaceCard
              key={c.id}
              accentColor={colors.success}
              onPress={() => setSelectedId(c.id)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.mono, { color: colors.brand, fontWeight: "700" }]}>
                  {c.contract_code}
                </Text>
                <StatusMarker status={c.status} />
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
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
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="New contract"
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Contract title *</Text>
          <TextInput
            value={cTitle}
            onChangeText={setCTitle}
            placeholder="e.g., Cloud Vendor MSA"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Contract code *</Text>
          <TextInput
            value={cCode}
            onChangeText={setCCode}
            placeholder="e.g., CON-2026-014"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Contract type *</Text>
          <TextInput
            value={cType}
            onChangeText={setCType}
            placeholder="MSA / NDA / SaaS / Employment"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Counterparty</Text>
          <TextInput
            value={cParty}
            onChangeText={setCParty}
            placeholder="Counterparty organization"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        {cErr ? <InlineBanner tone="danger" message={cErr} /> : null}
        <ActionChip
          label={busyAction === "create" ? "Creating..." : "Create contract"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={busyAction === "create"}
          onPress={async () => {
            if (!cTitle.trim() || !cCode.trim()) {
              setCErr("Enter both a contract title and contract code.");
              return;
            }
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
              list.reload();
              setSelectedId(created.id);
            } catch (err) {
              setCErr(readFailure(err).message);
            } finally {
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
export function IpSuiteScreen({
  repo,
  onOpenIpDocket,
}: {
  repo: ContractsIpOpsRepository;
  onOpenIpDocket: (docketId: string) => void;
}) {
  const [tab, setTab] = useState<"portfolio" | "renewals" | "docket" | "patents" | "watch">("portfolio");
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [watchMsg, setWatchMsg] = useState<string | null>(null);

  const portfolio = useResource(
    `ip-portfolio:${appliedQuery}`,
    (signal) => repo.ipPortfolio(appliedQuery || undefined, null, signal),
    tab === "portfolio",
  );
  const renewals = useResource(
    "ip-renewals",
    (signal) => repo.ipRenewals(signal),
    tab === "renewals",
  );
  const dailyDocket = useResource(
    "ip-daily-docket",
    (signal) => repo.ipDailyDocket(signal),
    tab === "docket",
  );
  const patents = useResource(
    `ip-patents:${appliedQuery}`,
    (signal) => repo.ipPatentFamilies(appliedQuery || undefined, signal),
    tab === "patents",
  );
  const watch = useResource(
    "ip-watch",
    (signal) => repo.ipWatchWorkspace(signal),
    tab === "watch",
  );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "portfolio" && portfolio.resource.state === "loading") ||
            (tab === "renewals" && renewals.resource.state === "loading") ||
            (tab === "docket" && dailyDocket.resource.state === "loading") ||
            (tab === "patents" && patents.resource.state === "loading") ||
            (tab === "watch" && watch.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "portfolio") portfolio.reload();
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
      <RegisterHeader
        testID="screen-ip-hub"
        eyebrow="Intellectual Property"
        title="IP & Trademarks"
        subtitle="Trademark portfolio, renewals, deadline control, patent families, and journal watch."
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

      {tab === "portfolio" ? (
        <View style={{ gap: 10 }}>
          <SearchBar
            value={searchText}
            onChangeText={setSearchText}
            onSubmit={() => setAppliedQuery(searchText.trim())}
            onClear={() => {
              setSearchText("");
              setAppliedQuery("");
            }}
            placeholder="Search mark, application no., proprietor..."
          />
          {portfolio.resource.state === "loading" ? (
            <SkeletonRows count={4} />
          ) : portfolio.resource.state === "error" ? (
            <InlineBanner tone="danger" message={portfolio.resource.error.message} />
          ) : portfolio.resource.data.rows.length === 0 ? (
            <Empty
              icon="ribbon-outline"
              title="No trademark dockets"
              message="No permitted trademark records matched this query."
            />
          ) : (
            <>
              <SectionRule
                title="Trademark portfolio"
                count={portfolio.resource.data.total ?? portfolio.resource.data.rows.length}
                icon="ribbon-outline"
              />
              {portfolio.resource.data.rows.map((row) => (
                <SurfaceCard
                  key={row.docket_id}
                  accentColor={colors.brand}
                  onPress={() => onOpenIpDocket(row.docket_id)}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                      {row.mark_name}
                    </Text>
                    <StatusMarker status={row.docket_status ?? row.filing_phase} />
                  </View>
                  <Text style={styles.mono}>
                    {[
                      row.application_number ? `App #${row.application_number}` : null,
                      row.nice_classes.length ? `Class ${row.nice_classes.join(", ")}` : null,
                      row.jurisdiction,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <Text style={styles.muted}>
                    {[
                      row.proprietor_name || row.client_name,
                      row.renewal_due_date ? `Renewal ${formatShortDate(row.renewal_due_date)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </SurfaceCard>
              ))}
            </>
          )}
        </View>
      ) : tab === "renewals" ? (
        renewals.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : renewals.resource.state === "error" ? (
          <InlineBanner tone="danger" message={renewals.resource.error.message} />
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
                  accentColor={item.action_required ? colors.danger : colors.success}
                  onPress={item.docket_id ? () => onOpenIpDocket(item.docket_id) : undefined}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                      {item.title}
                    </Text>
                    <StatusMarker status={item.state} />
                  </View>
                  <Text style={styles.mono}>
                    {[
                      item.primary_identifier,
                      item.renewal_due_on ? `Due ${formatShortDate(item.renewal_due_on)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </SurfaceCard>
              ))
            )}
          </View>
        )
      ) : tab === "docket" ? (
        dailyDocket.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : dailyDocket.resource.state === "error" ? (
          <InlineBanner tone="danger" message={dailyDocket.resource.error.message} />
        ) : dailyDocket.resource.data.length === 0 ? (
          <Empty
            icon="calendar-outline"
            title="Daily IP docket is clear"
            message="No uncovered or urgent IP deadlines are currently queued."
          />
        ) : (
          <View style={{ gap: 12 }}>
            {dailyDocket.resource.data.map((q) => (
              <View key={q.key} style={{ gap: 8 }}>
                <SectionRule title={q.label} count={q.count} icon="alarm-outline" />
                {q.items.length === 0 ? (
                  <Text style={styles.muted}>No items in this queue.</Text>
                ) : (
                  q.items.slice(0, 20).map((it, idx) => (
                    <SurfaceCard
                      key={`${it.docket_id}-${idx}`}
                      accentColor={colors.warning}
                      onPress={it.docket_id ? () => onOpenIpDocket(it.docket_id) : undefined}
                    >
                      <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                        {it.title}
                      </Text>
                      <Text style={styles.muted}>
                        {[it.due_on ? formatShortDate(it.due_on) : null, it.detail]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </SurfaceCard>
                  ))
                )}
              </View>
            ))}
          </View>
        )
      ) : tab === "patents" ? (
        patents.resource.state === "loading" ? (
          <SkeletonRows count={3} />
        ) : patents.resource.state === "error" ? (
          <InlineBanner tone="danger" message={patents.resource.error.message} />
        ) : patents.resource.data.families.length === 0 ? (
          <Empty
            icon="bulb-outline"
            title="No patent families"
            message="Active patent families and invention disclosures will appear here."
          />
        ) : (
          <View style={{ gap: 8 }}>
            <SectionRule
              title="Patent families"
              count={patents.resource.data.families.length}
              icon="bulb-outline"
            />
            {patents.resource.data.families.map((fam) => (
              <SurfaceCard key={fam.id} accentColor={colors.violet}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                    {fam.title}
                  </Text>
                  <StatusMarker status={fam.lifecycle_status} />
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
          </View>
        )
      ) : watch.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : watch.resource.state === "error" ? (
        <InlineBanner tone="danger" message={watch.resource.error.message} />
      ) : (
        <View style={{ gap: 10 }}>
          <CounterStrip
            items={[
              { key: "profiles", label: "Watch profiles", value: watch.resource.data.profile_total, tone: "info" },
              { key: "hits", label: "Journal hits", value: watch.resource.data.hit_total, tone: "warning" },
            ]}
          />
          {watchMsg ? <InlineBanner tone="info" message={watchMsg} /> : null}
          {watch.resource.data.hits.length === 0 ? (
            <Empty
              icon="eye-outline"
              title="No journal watch hits"
              message="Matching trademark journal publications will appear here for attorney review."
            />
          ) : (
            watch.resource.data.hits.map((hit) => (
              <SurfaceCard key={hit.id} accentColor={colors.warning}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                    {hit.matched_mark}
                  </Text>
                  <StatusMarker status={hit.disposition} />
                </View>
                <Text style={styles.mono}>
                  {[
                    hit.application_number ? `App #${hit.application_number}` : null,
                    hit.journal_number ? `Journal ${hit.journal_number}` : null,
                    hit.published_on ? formatShortDate(hit.published_on) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {hit.disposition === "new" || hit.disposition === "reviewing" ? (
                  <View style={styles.row}>
                    <ActionChip
                      label="Relevant"
                      variant="danger"
                      onPress={async () => {
                        try {
                          await repo.decideWatchHit(hit.id, {
                            expected_version: hit.version,
                            disposition: "relevant",
                            reason: "Marked relevant during mobile watch review",
                            source_confirmed: true,
                          });
                          setWatchMsg("Watch hit marked relevant.");
                          watch.reload();
                        } catch (err) {
                          setWatchMsg(readFailure(err).message);
                        }
                      }}
                    />
                    <ActionChip
                      label="Monitor"
                      variant="outline"
                      onPress={async () => {
                        try {
                          await repo.decideWatchHit(hit.id, {
                            expected_version: hit.version,
                            disposition: "monitor",
                            reason: "Marked monitor during mobile watch review",
                            source_confirmed: true,
                          });
                          setWatchMsg("Watch hit marked for monitoring.");
                          watch.reload();
                        } catch (err) {
                          setWatchMsg(readFailure(err).message);
                        }
                      }}
                    />
                    <ActionChip
                      label="Not relevant"
                      variant="ghost"
                      onPress={async () => {
                        try {
                          await repo.decideWatchHit(hit.id, {
                            expected_version: hit.version,
                            disposition: "not_relevant",
                            reason: "Dismissed as not relevant during mobile review",
                            source_confirmed: true,
                          });
                          setWatchMsg("Watch hit dismissed.");
                          watch.reload();
                        } catch (err) {
                          setWatchMsg(readFailure(err).message);
                        }
                      }}
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            ))
          )}
        </View>
      )}
    </ScrollView>
  );
}

// ============================================================================
// OUTSIDE COUNSEL DIRECTORY & SPEND HUB
// ============================================================================
export function OutsideCounselHubScreen({
  repo,
}: {
  repo: ContractsIpOpsRepository;
}) {
  const [tab, setTab] = useState<"directory" | "spend">("directory");
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const ws = useResource("outside-counsel-hub", (signal) =>
    repo.outsideCounselWorkspace(signal),
  );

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
        title="Outside Counsel"
        subtitle="Empanelled advocates, firms, assignments, and spend ledger."
        action={
          <ActionChip
            label="Add counsel"
            icon="add"
            variant="primary"
            onPress={() => setAddOpen(true)}
          />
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
        <InlineBanner tone="danger" message={ws.resource.error.message} />
      ) : tab === "directory" ? (
        ws.resource.data.profiles.length === 0 ? (
          <Empty
            icon="people-outline"
            title="No outside counsel empanelled"
            message="Add senior advocates or law firms to track assignments and fee spend."
          />
        ) : (
          ws.resource.data.profiles.map((p) => (
            <SurfaceCard key={p.id} accentColor={colors.brand}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                  {p.name}
                </Text>
                <StatusMarker status={p.panel_status} />
              </View>
              <Text style={styles.muted}>
                {[p.primary_contact_name, p.firm_city, p.primary_contact_email]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {p.practice_areas.length > 0 ? (
                <Text style={styles.label}>{p.practice_areas.join(" · ")}</Text>
              ) : null}
            </SurfaceCard>
          ))
        )
      ) : ws.resource.data.spend_records.length === 0 ? (
        <Empty
          icon="cash-outline"
          title="No outside counsel spend logged"
          message="Fee memos and counsel invoices appear here across matters."
        />
      ) : (
        ws.resource.data.spend_records.map((sp) => (
          <SurfaceCard key={sp.id} accentColor={colors.accent}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={[styles.mono, { fontWeight: "700", fontSize: 15, color: colors.ink }]}>
                {formatMoneyMinor(sp.amount_minor, sp.currency)}
              </Text>
              <StatusMarker status={sp.status} />
            </View>
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "600" }}>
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
        visible={addOpen}
        title="Add outside counsel"
        onClose={() => setAddOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Advocate or firm name *</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Full name or firm"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Primary contact</Text>
          <TextInput
            value={contact}
            onChangeText={setContact}
            placeholder="Contact name"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Email</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="advocate@chambers.in"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            keyboardType="email-address"
            style={styles.field}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>City</Text>
          <TextInput
            value={city}
            onChangeText={setCity}
            placeholder="New Delhi / Mumbai / Chennai"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>
        {err ? <InlineBanner tone="danger" message={err} /> : null}
        <ActionChip
          label={saving ? "Saving..." : "Save counsel"}
          icon="checkmark-outline"
          variant="primary"
          fullWidth
          disabled={saving || name.trim().length < 2}
          onPress={async () => {
            setSaving(true);
            setErr(null);
            try {
              await repo.createOutsideCounsel({
                name: name.trim(),
                primary_contact_name: contact.trim() || null,
                primary_contact_email: email.trim() || null,
                firm_city: city.trim() || null,
                panel_status: "active",
              });
              setAddOpen(false);
              setName("");
              setContact("");
              setEmail("");
              setCity("");
              ws.reload();
            } catch (e) {
              setErr(readFailure(e).message);
            } finally {
              setSaving(false);
            }
          }}
        />
      </SheetModal>
    </ScrollView>
  );
}

// ============================================================================
// NOTIFICATION PREFERENCES SCREEN
// ============================================================================
export function NotificationPrefsScreen({
  repo,
}: {
  repo: ContractsIpOpsRepository;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const prefs = useResource("notification-prefs", (signal) =>
    repo.getNotificationPreferences(signal),
  );

  const savePatch = async (
    patch: Parameters<ContractsIpOpsRepository["updateNotificationPreferences"]>[0],
    confirmMsg: string,
  ) => {
    setSaving(true);
    setMessage(null);
    try {
      await repo.updateNotificationPreferences(patch);
      setMessage(confirmMsg);
      prefs.reload();
    } catch (err) {
      setMessage(readFailure(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <RegisterHeader
        testID="screen-notification-prefs"
        eyebrow="Personal Alerts"
        title="Notification Preferences"
        subtitle="Control how and when CaseOps notifies you of hearings, orders, and deadlines."
      />

      {message ? <InlineBanner tone="info" message={message} /> : null}

      {prefs.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : prefs.resource.state === "error" ? (
        <InlineBanner tone="danger" message={prefs.resource.error.message} />
      ) : (
        (() => {
          const data = prefs.resource.data;
          return (
            <>
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Digest frequency</Text>
                <FilterChipRow<NotificationPreferencesState["digest_frequency"]>
                  value={data.digest_frequency}
                  onChange={(freq) =>
                    savePatch({ digest_frequency: freq }, `Digest cadence set to ${freq}.`)
                  }
                  options={[
                    { value: "immediate", label: "Immediate" },
                    { value: "daily", label: "Daily" },
                    { value: "weekly", label: "Weekly" },
                    { value: "disabled", label: "Paused" },
                  ]}
                />
              </SurfaceCard>

              <SurfaceCard>
                <Text style={styles.sectionLabel}>Delivery channels</Text>
                {(["in_app", "email", "sms", "whatsapp"] as const).map((ch) => (
                  <View
                    key={ch}
                    style={[
                      styles.divider,
                      {
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingVertical: 10,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                        {formatEnumLabel(ch)}
                      </Text>
                      <Text style={styles.label}>
                        {data.provider_configured[ch]
                          ? "Configured for this workspace"
                          : "Provider not configured"}
                      </Text>
                    </View>
                    <Switch
                      value={data.channels[ch]}
                      disabled={saving}
                      trackColor={{ false: colors.line, true: colors.brand }}
                      onValueChange={(next) =>
                        savePatch(
                          { channels: { ...data.channels, [ch]: next } },
                          `${formatEnumLabel(ch)} notifications ${next ? "enabled" : "disabled"}.`,
                        )
                      }
                    />
                  </View>
                ))}
              </SurfaceCard>

              <ActionChip
                label={saving ? "Sending..." : "Send test in-app alert"}
                icon="notifications-outline"
                variant="secondary"
                disabled={saving}
                onPress={async () => {
                  setSaving(true);
                  try {
                    await repo.sendTestNotification();
                    setMessage("Test notification queued in your workspace inbox.");
                  } catch (err) {
                    setMessage(readFailure(err).message);
                  } finally {
                    setSaving(false);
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
