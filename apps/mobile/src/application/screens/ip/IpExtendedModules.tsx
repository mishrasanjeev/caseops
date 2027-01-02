import React, { useRef, useState } from "react";
import { Linking, Text, View } from "react-native";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useToast,
} from "../../../components/BoundRegister";
import { Empty, Fact } from "../../../components/Content";
import { colors, fonts, styles } from "../../../components/theme";
import type {
  ContractsIpOpsRepository,
  IpForeignAssociateCreateOptions,
  IpForeignAssociateWorkspaceDetail,
  IpLiveRegistrySearchResult,
  IpMadridWorkspaceDetail,
  IpPortalClientInstructionItem,
  IpPortalGrantItem,
  IpPortalShareableDocumentItem,
  IpRecordalWorkspaceDetail,
  IpRegistryDiffItem,
  IpRegistryWorkspaceItem,
} from "../../../domain/contracts-ip-ops";
import { parseFlexibleDateInput } from "../../../domain/contracts";
import { mutationFailureMessage } from "../../../domain/repository";
import { safeHttpsUrl } from "../../../domain/safe-url";
import { useResource } from "../../useResource";

function hasCap(capabilities: string[] | undefined, required: string[]): boolean {
  if (!capabilities) return true;
  return required.some((c) => capabilities.includes(c));
}

// ============================================================================
// 1. FOREIGN ASSOCIATES COORDINATION (MOB-019)
// ============================================================================
export function IpForeignAssociatesPanel({
  repo,
  capabilities,
  onOpenDocket,
}: {
  repo: ContractsIpOpsRepository;
  capabilities?: string[];
  onOpenDocket: (docketId: string) => void;
}) {
  const toast = useToast();
  const canWrite = hasCap(capabilities, ["ip:write", "ip:approve"]);
  const [statusFilter, setStatusFilter] = useState<"all" | "outstanding" | "dispatched">("all");
  const [selectedWs, setSelectedWs] = useState<IpForeignAssociateWorkspaceDetail | null>(null);
  const [loadingWsId, setLoadingWsId] = useState<string | null>(null);
  const [busyReminder, setBusyReminder] = useState(false);
  const busyReminderRef = useRef(false);

  // Readiness check modal for a docket
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkDocketId, setCheckDocketId] = useState("");
  const [checkJurisdiction, setCheckJurisdiction] = useState("");
  const [checkLoading, setCheckLoading] = useState(false);
  const [createOptions, setCreateOptions] = useState<IpForeignAssociateCreateOptions | null>(null);
  const [checkErr, setCheckErr] = useState<string | null>(null);

  const list = useResource(
    `ip-foreign-associates:${statusFilter}`,
    (signal) =>
      repo.listIpForeignAssociates(
        {
          status: statusFilter === "dispatched" ? "dispatched" : null,
          outstanding_response: statusFilter === "outstanding" ? true : null,
        },
        signal,
      ),
  );

  const openWorkspace = async (instructionId: string) => {
    setLoadingWsId(instructionId);
    try {
      const ws = await repo.getIpForeignAssociateWorkspace(instructionId);
      setSelectedWs(ws);
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setLoadingWsId(null);
    }
  };

  const handleScheduleReminders = async (ws: IpForeignAssociateWorkspaceDetail) => {
    if (busyReminder || busyReminderRef.current) return;
    busyReminderRef.current = true;
    setBusyReminder(true);
    try {
      const res = await repo.scheduleIpForeignAssociateReminders(ws.instruction.id, {
        expected_version: ws.instruction.row_version,
        expected_lifecycle_version: ws.docket_lifecycle_version,
      });
      toast.show(
        `Scheduled ${res.created_count} reminder${res.created_count === 1 ? "" : "s"} (${res.existing_count} existing).`,
        "success",
      );
      const refreshed = await repo.getIpForeignAssociateWorkspace(ws.instruction.id);
      setSelectedWs(refreshed);
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyReminderRef.current = false;
      setBusyReminder(false);
    }
  };

  const runReadinessCheck = async () => {
    const trimmed = checkDocketId.trim();
    if (!trimmed) {
      setCheckErr("Enter a docket ID to inspect associate readiness.");
      return;
    }
    setCheckLoading(true);
    setCheckErr(null);
    try {
      const opts = await repo.getIpForeignAssociateCreateOptions(
        trimmed,
        checkJurisdiction.trim() || null,
      );
      setCreateOptions(opts);
    } catch (err) {
      setCheckErr(mutationFailureMessage(err));
    } finally {
      setCheckLoading(false);
    }
  };

  return (
    <View style={{ gap: 12 }} testID="ip-module-foreign-associates">
      <View style={[styles.row, { flexWrap: "wrap", justifyContent: "space-between", gap: 8 }]}>
        <FilterChipRow<"all" | "outstanding" | "dispatched">
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "all", label: "All" },
            { value: "outstanding", label: "Awaiting response" },
            { value: "dispatched", label: "Dispatched" },
          ]}
        />
        {canWrite ? (
          <ActionChip
            testID="ip-fa-readiness-btn"
            label="Check docket readiness"
            icon="shield-checkmark-outline"
            variant="secondary"
            onPress={() => {
              setCreateOptions(null);
              setCheckErr(null);
              setCheckOpen(true);
            }}
          />
        ) : null}
      </View>

      {list.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : list.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={list.resource.error.message}
          actionLabel="Retry"
          onAction={list.reload}
        />
      ) : list.resource.data.items.length === 0 ? (
        <Empty
          icon="globe-outline"
          title="No foreign associate instructions"
          message="Instructions sent to overseas IP counsel for foreign filings, office actions, and renewals appear here."
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Foreign associate instructions"
            count={list.resource.data.total}
            icon="globe-outline"
          />
          {list.resource.data.items.map((inst) => (
            <SurfaceCard
              key={inst.id}
              testID={`ip-fa-card-${inst.id}`}
              accentColor={colors.brand}
              onPress={() => void openWorkspace(inst.id)}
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
                  {inst.target_jurisdiction} · {inst.instruction_thread_key || `v${inst.instruction_version}`}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={inst.status} />
                </View>
              </View>
              <Text style={styles.muted}>
                {[
                  inst.filing_kind ? formatEnumLabel(inst.filing_kind) : null,
                  inst.filing_identifier ? `Filing ${inst.filing_identifier}` : null,
                  inst.response_due_at ? `Response due ${formatShortDate(inst.response_due_at)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Tap to open foreign associate workspace"}
              </Text>
              <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                <ActionChip
                  testID={`ip-fa-open-${inst.id}`}
                  label={loadingWsId === inst.id ? "Loading..." : "Workspace"}
                  icon="open-outline"
                  variant="outline"
                  disabled={loadingWsId === inst.id}
                  onPress={() => void openWorkspace(inst.id)}
                />
                <ActionChip
                  label="Open docket"
                  icon="ribbon-outline"
                  variant="ghost"
                  onPress={() => onOpenDocket(inst.docket_id)}
                />
              </View>
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        testID="ip-fa-workspace-modal"
        visible={Boolean(selectedWs)}
        title={selectedWs?.associate_name ?? "Foreign Associate Workspace"}
        subtitle={
          selectedWs
            ? `${selectedWs.docket_title} · ${selectedWs.instruction.target_jurisdiction}`
            : undefined
        }
        onClose={() => setSelectedWs(null)}
      >
        {selectedWs ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <StatusMarker status={selectedWs.instruction.status} />
              <StatusMarker
                status={selectedWs.acknowledgement_status === "received" ? "active" : "warning"}
                label={`Ack: ${formatEnumLabel(selectedWs.acknowledgement_status)}`}
              />
              <StatusMarker
                status={selectedWs.filing_evidence_status === "verified" ? "active" : "info"}
                label={`Filing: ${formatEnumLabel(selectedWs.filing_evidence_status)}`}
              />
              {selectedWs.response_overdue ? (
                <StatusMarker status="overdue" label="Response overdue" />
              ) : null}
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
              <Fact label="Delivery" value={formatEnumLabel(selectedWs.delivery_status)} />
              <Fact label="Transactions" value={String(selectedWs.transaction_count)} mono />
              <Fact label="Documents" value={String(selectedWs.document_count)} mono />
              <Fact label="Reminders" value={String(selectedWs.reminders.length)} mono />
            </View>
            {selectedWs.instruction.filing_identifier ? (
              <Fact label="Foreign filing no." value={selectedWs.instruction.filing_identifier} mono />
            ) : null}
            {selectedWs.instruction.budget_policy_reference ? (
              <Fact label="Budget policy" value={selectedWs.instruction.budget_policy_reference} />
            ) : null}
            <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
              <ActionChip
                testID="ip-fa-workspace-open-docket"
                label="Open docket"
                icon="ribbon-outline"
                variant="outline"
                onPress={() => {
                  const id = selectedWs.instruction.docket_id;
                  setSelectedWs(null);
                  onOpenDocket(id);
                }}
              />
              {canWrite ? (
                <ActionChip
                  testID="ip-fa-schedule-reminders-btn"
                  label={busyReminder ? "Scheduling..." : "Schedule reminders"}
                  icon="notifications-outline"
                  variant="primary"
                  disabled={busyReminder}
                  onPress={() => void handleScheduleReminders(selectedWs)}
                />
              ) : null}
            </View>
          </View>
        ) : null}
      </SheetModal>

      <SheetModal
        testID="ip-fa-readiness-modal"
        visible={checkOpen}
        title="Foreign associate readiness"
        subtitle="Verify approved counsel, jurisdiction coverage, estimate, and documents for a docket."
        onClose={() => setCheckOpen(false)}
      >
        <View style={{ gap: 10 }}>
          <FocusedInput
            testID="ip-fa-readiness-docket-input"
            label="IP Docket ID"
            value={checkDocketId}
            onChangeText={setCheckDocketId}
            placeholder="UUID of the IP docket"
            autoCapitalize="none"
          />
          <FocusedInput
            label="Target jurisdiction (optional, e.g. US, EP, GB)"
            value={checkJurisdiction}
            onChangeText={setCheckJurisdiction}
            placeholder="US"
            autoCapitalize="characters"
          />
          {checkErr ? <InlineBanner tone="danger" message={checkErr} /> : null}
          <ActionChip
            testID="ip-fa-readiness-submit"
            label={checkLoading ? "Checking..." : "Inspect readiness"}
            icon="search-outline"
            variant="primary"
            fullWidth
            disabled={checkLoading}
            onPress={() => void runReadinessCheck()}
          />
          {createOptions ? (
            <View style={{ gap: 8, paddingTop: 4 }}>
              <Text style={styles.heading}>{createOptions.docket_title}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                <Fact label="Eligible associates" value={String(createOptions.associates.length)} mono />
                <Fact label="Estimates" value={String(createOptions.estimates.length)} mono />
                <Fact label="Documents" value={String(createOptions.documents.length)} mono />
              </View>
              {createOptions.blockers.length > 0 ? (
                createOptions.blockers.map((b, idx) => (
                  <InlineBanner key={`${b.code}-${idx}`} tone="warning" message={b.message} />
                ))
              ) : (
                <InlineBanner
                  tone="success"
                  message="All prerequisites are satisfied for foreign-associate instruction creation."
                />
              )}
            </View>
          ) : null}
        </View>
      </SheetModal>
    </View>
  );
}

// ============================================================================
// 2. MADRID PROTOCOL & MERGED PORTFOLIO FAMILIES (MOB-019)
// ============================================================================
export function IpMadridMergedPanel({
  repo,
  capabilities,
  onOpenDocket,
}: {
  repo: ContractsIpOpsRepository;
  capabilities?: string[];
  onOpenDocket: (docketId: string) => void;
}) {
  const toast = useToast();
  const canWrite = hasCap(capabilities, ["ip:write"]);
  const [subMode, setSubMode] = useState<"madrid" | "families">("madrid");
  const [kindFilter, setKindFilter] = useState<
    "all" | "international_registration" | "international_designation"
  >("all");
  const [grouping, setGrouping] = useState<"mark" | "client">("mark");
  const [familySearch, setFamilySearch] = useState("");
  const [familyQuery, setFamilyQuery] = useState("");

  const [selectedMadrid, setSelectedMadrid] = useState<IpMadridWorkspaceDetail | null>(null);
  const [loadingMadridId, setLoadingMadridId] = useState<string | null>(null);

  // Create Madrid record modal
  const [createOpen, setCreateOpen] = useState(false);
  const [direction, setDirection] = useState<"inbound" | "outbound">("inbound");
  const [markName, setMarkName] = useState("");
  const [holderName, setHolderName] = useState("");
  const [wipoRef, setWipoRef] = useState("");
  const [irNumber, setIrNumber] = useState("");
  const [officeOfOrigin, setOfficeOfOrigin] = useState("WIPO");
  const [classesRaw, setClassesRaw] = useState("9");
  const [goodsDesc, setGoodsDesc] = useState("");
  const [sourceUrl, setSourceUrl] = useState("https://www3.wipo.int/madrid/monitor/en/");
  const [sourceRef, setSourceRef] = useState("");
  const [renewalDue, setRenewalDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const savingRef = useRef(false);

  const madridList = useResource(
    `ip-madrid:${kindFilter}`,
    (signal) =>
      repo.listIpInternationalRegistrations(
        { record_kind: kindFilter === "all" ? null : kindFilter },
        signal,
      ),
    subMode === "madrid",
  );

  const familiesList = useResource(
    `ip-families:${grouping}:${familyQuery}`,
    (signal) => repo.listIpPortfolioFamilies(grouping, familyQuery || undefined, null, signal),
    subMode === "families",
  );

  const openMadridWorkspace = async (recordId: string) => {
    setLoadingMadridId(recordId);
    try {
      setSelectedMadrid(await repo.getIpInternationalWorkspace(recordId));
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setLoadingMadridId(null);
    }
  };

  const handleCreateMadrid = async () => {
    if (saving || savingRef.current) return;
    const classes = classesRaw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 45);
    const uniqueClasses = Array.from(new Set(classes));
    if (!markName.trim() || !holderName.trim() || !wipoRef.trim() || !sourceRef.trim()) {
      setCreateErr("Mark name, holder, WIPO reference, and source reference are required.");
      return;
    }
    if (uniqueClasses.length === 0 || !goodsDesc.trim()) {
      setCreateErr("Enter valid Nice class numbers (1–45) and goods/services description.");
      return;
    }
    const parsedRenewal = renewalDue.trim() ? parseFlexibleDateInput(renewalDue) : null;
    if (renewalDue.trim() && !parsedRenewal) {
      setCreateErr("Enter renewal due date in DD-MM-YYYY or YYYY-MM-DD format.");
      return;
    }
    const goods_services: Record<string, string> = {};
    for (const c of uniqueClasses) {
      goods_services[String(c)] = goodsDesc.trim();
    }
    savingRef.current = true;
    setSaving(true);
    setCreateErr(null);
    try {
      await repo.createIpInternationalRegistration({
        record_kind: "international_registration",
        direction,
        docket_title: `${markName.trim()} (Madrid)`,
        wipo_reference: wipoRef.trim(),
        holder_name: holderName.trim(),
        mark_name: markName.trim(),
        classes: uniqueClasses,
        goods_services,
        source_url: sourceUrl.trim(),
        source_reference: sourceRef.trim(),
        source_retrieved_at: new Date().toISOString(),
        office_of_origin: officeOfOrigin.trim() || "WIPO",
        ir_number: irNumber.trim() || null,
        renewal_due_date: parsedRenewal,
      });
      toast.show("Madrid international registration recorded.", "success");
      setCreateOpen(false);
      setMarkName("");
      setHolderName("");
      setWipoRef("");
      setIrNumber("");
      setGoodsDesc("");
      setSourceRef("");
      setRenewalDue("");
      madridList.reload();
    } catch (err) {
      setCreateErr(mutationFailureMessage(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: 12 }} testID="ip-module-madrid">
      <View style={[styles.row, { flexWrap: "wrap", justifyContent: "space-between", gap: 8 }]}>
        <FilterChipRow<"madrid" | "families">
          value={subMode}
          onChange={setSubMode}
          options={[
            { value: "madrid", label: "Madrid Protocol", testID: "ip-madrid-mode-protocol" },
            { value: "families", label: "Merged Families", testID: "ip-madrid-mode-families" },
          ]}
        />
        {subMode === "madrid" && canWrite ? (
          <ActionChip
            testID="ip-madrid-new-btn"
            label="+ Record Madrid IR"
            icon="add-outline"
            variant="primary"
            onPress={() => {
              setCreateErr(null);
              setCreateOpen(true);
            }}
          />
        ) : null}
      </View>

      {subMode === "madrid" ? (
        <View style={{ gap: 10 }}>
          <FilterChipRow<"all" | "international_registration" | "international_designation">
            value={kindFilter}
            onChange={setKindFilter}
            options={[
              { value: "all", label: "All records" },
              { value: "international_registration", label: "Registrations" },
              { value: "international_designation", label: "Designations" },
            ]}
          />
          {madridList.resource.state === "loading" ? (
            <SkeletonRows count={4} />
          ) : madridList.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={madridList.resource.error.message}
              actionLabel="Retry"
              onAction={madridList.reload}
            />
          ) : madridList.resource.data.items.length === 0 ? (
            <Empty
              icon="globe-outline"
              title="No Madrid international records"
              message="Track WIPO international registrations, outbound Indian filings, and inbound Madrid designations here."
            />
          ) : (
            <View style={{ gap: 10 }}>
              <SectionRule
                title="Madrid registrations & designations"
                count={madridList.resource.data.total}
                icon="globe-outline"
              />
              {madridList.resource.data.items.map((rec) => (
                <SurfaceCard
                  key={rec.id}
                  testID={`ip-madrid-card-${rec.id}`}
                  accentColor={colors.brand}
                  onPress={() => void openMadridWorkspace(rec.id)}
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
                      {rec.mark_name}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker
                        status={rec.direction === "outbound" ? "active" : "info"}
                        label={formatEnumLabel(rec.direction)}
                      />
                    </View>
                  </View>
                  <Text style={styles.muted}>
                    {[
                      rec.holder_name,
                      rec.ir_number ? `IR ${rec.ir_number}` : `WIPO ${rec.wipo_reference}`,
                      rec.designated_member_code ? `Member ${rec.designated_member_code}` : null,
                      rec.classes_json.length > 0 ? `Classes ${rec.classes_json.join(", ")}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                    <ActionChip
                      label={loadingMadridId === rec.id ? "Loading..." : "Workspace"}
                      icon="open-outline"
                      variant="outline"
                      onPress={() => void openMadridWorkspace(rec.id)}
                    />
                    <ActionChip
                      label="Open docket"
                      icon="ribbon-outline"
                      variant="ghost"
                      onPress={() => onOpenDocket(rec.docket_id)}
                    />
                  </View>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <FilterChipRow<"mark" | "client">
            value={grouping}
            onChange={setGrouping}
            options={[
              { value: "mark", label: "Group by Mark", testID: "ip-families-by-mark" },
              { value: "client", label: "Group by Client", testID: "ip-families-by-client" },
            ]}
          />
          <SearchBar
            testID="ip-families-search"
            value={familySearch}
            onChangeText={setFamilySearch}
            onSubmit={() => setFamilyQuery(familySearch.trim())}
            onClear={() => {
              setFamilySearch("");
              setFamilyQuery("");
            }}
            placeholder="Filter merged portfolio families..."
          />
          {familiesList.resource.state === "loading" ? (
            <SkeletonRows count={4} />
          ) : familiesList.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={familiesList.resource.error.message}
              actionLabel="Retry"
              onAction={familiesList.reload}
            />
          ) : familiesList.resource.data.families.length === 0 ? (
            <Empty
              icon="layers-outline"
              title="No merged portfolio families"
              message="Applications sharing a mark or client across offices and jurisdictions appear grouped here."
            />
          ) : (
            <View style={{ gap: 10 }}>
              <SectionRule
                title={grouping === "mark" ? "Mark families" : "Client portfolio groups"}
                count={familiesList.resource.data.families.length}
                icon="layers-outline"
              />
              {familiesList.resource.data.families.map((fam) => (
                <SurfaceCard key={fam.family_key} testID={`ip-family-card-${fam.family_key}`} accentColor={colors.info}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                      {fam.label}
                    </Text>
                    <StatusMarker status="info" label={`${fam.member_count} filing${fam.member_count === 1 ? "" : "s"}`} />
                  </View>
                  {fam.distinct_jurisdictions.length > 0 ? (
                    <Text style={styles.muted}>
                      Jurisdictions: {fam.distinct_jurisdictions.join(", ")}
                    </Text>
                  ) : null}
                  <View style={{ gap: 6, paddingTop: 4 }}>
                    {fam.members.slice(0, 5).map((m) => (
                      <ActionChip
                        key={m.application_id}
                        label={[
                          m.jurisdiction || m.office || "IN",
                          m.primary_identifier || formatEnumLabel(m.filing_phase),
                          m.overdue_deadline_count > 0 ? `${m.overdue_deadline_count} overdue` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        icon="open-outline"
                        variant="outline"
                        onPress={() => onOpenDocket(m.docket_id)}
                      />
                    ))}
                  </View>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      )}

      <SheetModal
        testID="ip-madrid-workspace-modal"
        visible={Boolean(selectedMadrid)}
        title={selectedMadrid?.record.mark_name ?? "Madrid Workspace"}
        subtitle={
          selectedMadrid
            ? `${selectedMadrid.docket_title} · ${selectedMadrid.record.holder_name}`
            : undefined
        }
        onClose={() => setSelectedMadrid(null)}
      >
        {selectedMadrid ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <StatusMarker status="info" label={formatEnumLabel(selectedMadrid.record.record_kind)} />
              <StatusMarker status="active" label={formatEnumLabel(selectedMadrid.record.direction)} />
              {selectedMadrid.record.wipo_status ? (
                <StatusMarker
                  status="active"
                  label={`WIPO: ${formatEnumLabel(selectedMadrid.record.wipo_status)}`}
                />
              ) : null}
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
              <Fact label="WIPO Ref" value={selectedMadrid.record.wipo_reference} mono />
              {selectedMadrid.record.ir_number ? (
                <Fact label="IR Number" value={selectedMadrid.record.ir_number} mono />
              ) : null}
              <Fact label="Designations" value={String(selectedMadrid.designations.length)} mono />
              <Fact label="Deadlines" value={String(selectedMadrid.deadline_count)} mono />
            </View>
            {selectedMadrid.data_quality_gaps.length > 0 ? (
              <InlineBanner
                tone="warning"
                title="Data quality gaps"
                message={selectedMadrid.data_quality_gaps.join(" · ")}
              />
            ) : null}
            {selectedMadrid.next_required_actions.length > 0 ? (
              <InlineBanner
                tone="info"
                title="Next actions"
                message={selectedMadrid.next_required_actions.join(" · ")}
              />
            ) : null}
            <ActionChip
              label="Open linked docket"
              icon="ribbon-outline"
              variant="primary"
              fullWidth
              onPress={() => {
                const id = selectedMadrid.record.docket_id;
                setSelectedMadrid(null);
                onOpenDocket(id);
              }}
            />
          </View>
        ) : null}
      </SheetModal>

      <SheetModal
        testID="ip-madrid-create-modal"
        visible={createOpen}
        title="Record Madrid international registration"
        subtitle="Inbound WIPO registration with verified source provenance."
        closeDisabled={saving}
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 10 }}>
          <FilterChipRow<"inbound" | "outbound">
            value={direction}
            onChange={setDirection}
            options={[
              { value: "inbound", label: "Inbound to India" },
              { value: "outbound", label: "Outbound from India" },
            ]}
          />
          <FocusedInput label="Mark name *" value={markName} onChangeText={setMarkName} placeholder="e.g. CASEOPS" />
          <FocusedInput label="Holder name *" value={holderName} onChangeText={setHolderName} placeholder="Proprietor / Holder" />
          <FocusedInput label="WIPO reference *" value={wipoRef} onChangeText={setWipoRef} placeholder="e.g. WIPO-2026-1001" />
          <FocusedInput label="IR number (optional)" value={irNumber} onChangeText={setIrNumber} placeholder="e.g. 1789456" />
          <FocusedInput label="Office of origin" value={officeOfOrigin} onChangeText={setOfficeOfOrigin} placeholder="WIPO / IN" />
          <FocusedInput label="Nice classes (comma-separated, 1–45) *" value={classesRaw} onChangeText={setClassesRaw} placeholder="9, 42" />
          <FocusedInput label="Goods & services *" value={goodsDesc} onChangeText={setGoodsDesc} placeholder="Legal practice software and compliance tools" multiline />
          <FocusedInput label="Source URL *" value={sourceUrl} onChangeText={setSourceUrl} autoCapitalize="none" />
          <FocusedInput label="Source reference *" value={sourceRef} onChangeText={setSourceRef} placeholder="WIPO Madrid Monitor Gazette extract" />
          <FocusedInput label="Renewal due (DD-MM-YYYY or YYYY-MM-DD)" value={renewalDue} onChangeText={setRenewalDue} placeholder="31-12-2036" />
          {createErr ? <InlineBanner tone="danger" message={createErr} /> : null}
          <ActionChip
            testID="ip-madrid-create-submit"
            label={saving ? "Recording..." : "Record registration"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={saving}
            onPress={() => void handleCreateMadrid()}
          />
        </View>
      </SheetModal>
    </View>
  );
}

// ============================================================================
// 3. POST-REGISTRATION RECORDALS (MOB-019)
// ============================================================================
export function IpPostRegistrationPanel({
  repo,
  onOpenDocket,
}: {
  repo: ContractsIpOpsRepository;
  onOpenDocket: (docketId: string) => void;
}) {
  const toast = useToast();
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [selectedWs, setSelectedWs] = useState<IpRecordalWorkspaceDetail | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const list = useResource(`ip-recordals:${typeFilter}`, (signal) =>
    repo.listIpRecordals(
      { recordal_type: typeFilter === "all" ? null : typeFilter },
      signal,
    ),
  );

  const openWorkspace = async (recordalId: string) => {
    setLoadingId(recordalId);
    try {
      setSelectedWs(await repo.getIpRecordalWorkspace(recordalId));
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <View style={{ gap: 12 }} testID="ip-module-post-registration">
      <FilterChipRow<string>
        value={typeFilter}
        onChange={setTypeFilter}
        options={[
          { value: "all", label: "All recordals" },
          { value: "assignment", label: "Assignment" },
          { value: "licence", label: "Licence" },
          { value: "registered_user", label: "Registered User" },
          { value: "name_change", label: "Name Change" },
          { value: "address_change", label: "Address Change" },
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
      ) : list.resource.data.items.length === 0 ? (
        <Empty
          icon="document-attach-outline"
          title="No post-registration recordals"
          message="Assignments, licences, registered-user entries, and proprietor name or address changes appear here."
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Post-registration recordals"
            count={list.resource.data.total}
            icon="document-attach-outline"
          />
          {list.resource.data.items.map((rec) => (
            <SurfaceCard
              key={rec.id}
              testID={`ip-recordal-card-${rec.id}`}
              accentColor={colors.brand}
              onPress={() => void openWorkspace(rec.id)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                  {rec.docket_title}
                </Text>
                <View style={{ flexShrink: 0 }}>
                  <StatusMarker status={rec.status} />
                </View>
              </View>
              <Text style={styles.muted}>
                {[
                  formatEnumLabel(rec.recordal_type),
                  rec.form_code ? `Form ${rec.form_code}` : null,
                  rec.effective_on ? `Effective ${formatShortDate(rec.effective_on)}` : null,
                  rec.affected_classes_json.length > 0 ? `Classes ${rec.affected_classes_json.join(", ")}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                <ActionChip
                  label={loadingId === rec.id ? "Loading..." : "Workspace"}
                  icon="open-outline"
                  variant="outline"
                  onPress={() => void openWorkspace(rec.id)}
                />
                <ActionChip
                  label="Open docket"
                  icon="ribbon-outline"
                  variant="ghost"
                  onPress={() => onOpenDocket(rec.docket_id)}
                />
              </View>
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        testID="ip-recordal-workspace-modal"
        visible={Boolean(selectedWs)}
        title={selectedWs?.docket_title ?? "Recordal Workspace"}
        subtitle={
          selectedWs
            ? `${formatEnumLabel(selectedWs.recordal.recordal_type)} · Form ${selectedWs.recordal.form_code || "TM-P"}`
            : undefined
        }
        onClose={() => setSelectedWs(null)}
      >
        {selectedWs ? (
          <View style={{ gap: 12 }}>
            <StatusMarker status={selectedWs.recordal.status} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
              <Fact label="Legal basis" value={selectedWs.recordal.legal_basis || "—"} />
              <Fact label="Documents" value={String(selectedWs.document_count)} mono />
              <Fact label="Cited instruments" value={String(selectedWs.cited_document_count)} mono />
              <Fact label="Open deadlines" value={String(selectedWs.open_deadline_count)} mono />
            </View>
            {selectedWs.recordal.parties.length > 0 ? (
              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>Recorded parties</Text>
                {selectedWs.recordal.parties.map((p, idx) => (
                  <Text key={`${p.role}-${idx}`} style={styles.muted}>
                    {formatEnumLabel(p.role)}: {p.name}
                  </Text>
                ))}
              </View>
            ) : null}
            <ActionChip
              label="Open linked docket"
              icon="ribbon-outline"
              variant="primary"
              fullWidth
              onPress={() => {
                const id = selectedWs.recordal.docket_id;
                setSelectedWs(null);
                onOpenDocket(id);
              }}
            />
          </View>
        ) : null}
      </SheetModal>
    </View>
  );
}

// ============================================================================
// 4. REGISTRY RECONCILIATION & ALL-INDIA OFFICIAL IP SEARCH (MOB-019)
// ============================================================================
export function IpRegistryReconciliationPanel({
  repo,
  capabilities,
  onOpenDocket,
}: {
  repo: ContractsIpOpsRepository;
  capabilities?: string[];
  onOpenDocket: (docketId: string) => void;
}) {
  const toast = useToast();
  const canSync = hasCap(capabilities, ["ip:registry_sync"]);
  const [subMode, setSubMode] = useState<"links" | "live_search">("links");

  // Links & diffs state
  const [selectedLink, setSelectedLink] = useState<IpRegistryWorkspaceItem | null>(null);
  const [diffs, setDiffs] = useState<IpRegistryDiffItem[]>([]);
  const [loadingDiffs, setLoadingDiffs] = useState(false);
  const [actionReason, setActionReason] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const busyActionRef = useRef(false);

  // Live official search state
  const [assetType, setAssetType] = useState<
    "trademark" | "patent" | "design" | "copyright" | "geographical_indication"
  >("trademark");
  const [jurisdiction, setJurisdiction] = useState<
    "IN" | "ALL" | "WO" | "EP" | "EU" | "US" | "GB"
  >("IN");
  const [routingMode, setRoutingMode] = useState<"direct_first" | "all_sources">("direct_first");
  const [liveRefresh, setLiveRefresh] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [appNumber, setAppNumber] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<IpLiveRegistrySearchResult | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [syncingFeeds, setSyncingFeeds] = useState(false);

  const workspaces = useResource(
    "ip-registry-workspaces",
    (signal) => repo.listIpRegistryWorkspaces(null, 0, signal),
    subMode === "links",
  );

  const providers = useResource(
    "ip-live-registry-providers",
    (signal) => repo.listIpLiveRegistryProviders(signal),
    subMode === "live_search",
  );

  const openLinkDiffs = async (item: IpRegistryWorkspaceItem) => {
    setSelectedLink(item);
    setActionReason("");
    setLoadingDiffs(true);
    try {
      const res = await repo.listIpRegistryDiffs(item.link.id, "unresolved");
      setDiffs(res.items);
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
      setDiffs([]);
    } finally {
      setLoadingDiffs(false);
    }
  };

  const handleMatchDecision = async (
    decision: "confirm" | "mismatch" | "retire",
  ) => {
    if (!selectedLink || busyAction || busyActionRef.current) return;
    const reason = actionReason.trim() || `Match marked ${decision} from CaseOps mobile review.`;
    if (reason.length < 5) {
      toast.show("Provide a brief reason (at least 5 characters).", "warning");
      return;
    }
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      const updated = await repo.decideIpRegistryMatch(selectedLink.link.id, {
        expected_version: selectedLink.link.version,
        decision,
        reason,
      });
      setSelectedLink({ ...selectedLink, link: updated });
      toast.show(`Registry match marked ${formatEnumLabel(decision)}.`, "success");
      workspaces.reload();
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyActionRef.current = false;
      setBusyAction(false);
    }
  };

  const handleResolveDiff = async (
    diff: IpRegistryDiffItem,
    decision: "reject" | "defer",
  ) => {
    if (busyAction || busyActionRef.current) return;
    const reason = actionReason.trim() || `Diff ${decision}ed during mobile registry reconciliation.`;
    busyActionRef.current = true;
    setBusyAction(true);
    try {
      await repo.resolveIpRegistryDiff(diff.id, {
        expected_version: diff.version,
        decision,
        reason,
      });
      toast.show(`Registry diff ${decision}ed.`, "success");
      if (selectedLink) {
        const res = await repo.listIpRegistryDiffs(selectedLink.link.id, "unresolved");
        setDiffs(res.items);
      }
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyActionRef.current = false;
      setBusyAction(false);
    }
  };

  const handleLiveSearch = async (overrides?: {
    routing_mode?: "direct_first" | "all_sources";
    live_refresh?: boolean;
  }) => {
    if (!searchQuery.trim() && !appNumber.trim()) {
      setSearchErr("Enter a mark/title query or an application number.");
      return;
    }
    const effectiveRouting = overrides?.routing_mode ?? routingMode;
    const effectiveLiveRefresh = overrides?.live_refresh ?? liveRefresh;
    setSearching(true);
    setSearchErr(null);
    try {
      const res = await repo.searchIpLiveRegistry({
        asset_type: assetType,
        query: searchQuery.trim() || null,
        application_number: appNumber.trim() || null,
        jurisdiction,
        routing_mode: effectiveRouting,
        live_refresh: effectiveLiveRefresh,
        include_litigation: assetType === "trademark" && Boolean(appNumber.trim()),
        include_live_utilities: true,
        include_global_providers: true,
      });
      setSearchResult(res);
    } catch (err) {
      setSearchErr(mutationFailureMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const handleSyncFeeds = async () => {
    if (syncingFeeds) return;
    setSyncingFeeds(true);
    try {
      const res = await repo.syncIpOfficialFeeds({
        include_well_known_tm: true,
        include_gi_register: true,
        include_gi_journal: false,
      });
      const stored = res.results.reduce((sum, r) => sum + r.records_stored, 0);
      toast.show(`Official IP India feeds synced (${stored} records).`, "success");
      providers.reload();
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setSyncingFeeds(false);
    }
  };

  const skippedFullRegistry = Boolean(
    searchResult &&
      (searchResult.sources_skipped.indiacos_api === "satisfied_by_direct_official_sources" ||
        searchResult.sources_skipped.trademark_search_pro ===
          "satisfied_by_direct_official_sources" ||
        searchResult.sources_skipped.tmsearch_ai === "satisfied_by_direct_official_sources"),
  );

  return (
    <View style={{ gap: 12 }} testID="ip-module-registry">
      <FilterChipRow<"links" | "live_search">
        value={subMode}
        onChange={setSubMode}
        options={[
          { value: "links", label: "Reconciliation Links", testID: "ip-registry-mode-links" },
          { value: "live_search", label: "Official Search & Feeds", testID: "ip-registry-mode-search" },
        ]}
      />

      {subMode === "links" ? (
        workspaces.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : workspaces.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={workspaces.resource.error.message}
            actionLabel="Retry"
            onAction={workspaces.reload}
          />
        ) : workspaces.resource.data.items.length === 0 ? (
          <Empty
            icon="git-compare-outline"
            title="No registry reconciliation links"
            message="Link IP dockets to IP India registry identifiers to track snapshot freshness and reconcile official status diffs."
          />
        ) : (
          <View style={{ gap: 10 }}>
            <SectionRule
              title="Registry reconciliation links"
              count={workspaces.resource.data.total}
              icon="git-compare-outline"
            />
            {workspaces.resource.data.items.map((item) => (
              <SurfaceCard
                key={item.link.id}
                testID={`ip-registry-link-${item.link.id}`}
                accentColor={item.link.freshness_status === "current" ? colors.success : colors.warning}
                onPress={() => void openLinkDiffs(item)}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                    {item.link.raw_identifier} · {item.link.office}
                  </Text>
                  <View style={{ flexShrink: 0, flexDirection: "row", gap: 4 }}>
                    <StatusMarker status={item.link.match_status} />
                    <StatusMarker status={item.link.freshness_status} />
                  </View>
                </View>
                <Text style={styles.muted}>
                  {[
                    formatEnumLabel(item.link.identifier_kind),
                    item.link.jurisdiction,
                    `${item.snapshot_count} snapshot${item.snapshot_count === 1 ? "" : "s"}`,
                    item.latest_snapshot_at ? `Last ${formatShortDate(item.latest_snapshot_at)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                  <ActionChip
                    label="Review diffs"
                    icon="git-compare-outline"
                    variant="outline"
                    onPress={() => void openLinkDiffs(item)}
                  />
                  <ActionChip
                    label="Open docket"
                    icon="ribbon-outline"
                    variant="ghost"
                    onPress={() => onOpenDocket(item.link.docket_id)}
                  />
                </View>
              </SurfaceCard>
            ))}
          </View>
        )
      ) : (
        <View style={{ gap: 10 }}>
          {providers.resource.state === "ready" ? (
            <CounterStrip
              items={[
                { key: "tmj", label: "TM Journal", value: providers.resource.data.tm_journal_entries },
                { key: "wktm", label: "Well-Known", value: providers.resource.data.well_known_tm_count },
                { key: "gi", label: "GI Reg.", value: providers.resource.data.registered_gi_count },
                { key: "pat", label: "Pat/Des", value: providers.resource.data.patent_design_journal_notices },
              ]}
            />
          ) : null}

          <FilterChipRow<"trademark" | "patent" | "design" | "copyright" | "geographical_indication">
            value={assetType}
            onChange={setAssetType}
            options={[
              { value: "trademark", label: "Trademark" },
              { value: "patent", label: "Patent" },
              { value: "design", label: "Design" },
              { value: "geographical_indication", label: "GI" },
              { value: "copyright", label: "Copyright" },
            ]}
          />

          <FilterChipRow<"IN" | "ALL" | "WO" | "EP" | "EU" | "US" | "GB">
            value={jurisdiction}
            onChange={setJurisdiction}
            options={[
              { value: "IN", label: "India (IN)" },
              { value: "ALL", label: "Global" },
              { value: "WO", label: "WIPO (WO)" },
              { value: "EP", label: "EPO (EP)" },
              { value: "EU", label: "EUIPO" },
              { value: "US", label: "US" },
              { value: "GB", label: "UK" },
            ]}
          />

          <FilterChipRow<"direct_first" | "all_sources">
            value={routingMode}
            onChange={setRoutingMode}
            options={[
              { value: "direct_first", label: "Direct official first (₹0)" },
              { value: "all_sources", label: "All live registries" },
            ]}
          />

          <SearchBar
            testID="ip-live-registry-query"
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmit={() => void handleLiveSearch()}
            onClear={() => setSearchQuery("")}
            placeholder="Search mark, invention, or proprietor..."
          />
          <FocusedInput
            testID="ip-live-registry-appno"
            label="Application / Publication number (optional)"
            value={appNumber}
            onChangeText={setAppNumber}
            placeholder="e.g. 5432100 or WO2024123456A1"
            autoCapitalize="characters"
          />
          <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
            <ActionChip
              testID="ip-live-registry-search-btn"
              label={searching ? "Searching..." : "Search live registries"}
              icon="search-outline"
              variant="primary"
              disabled={searching}
              onPress={() => void handleLiveSearch()}
            />
            <ActionChip
              testID="ip-live-registry-refresh-toggle"
              label={liveRefresh ? "Live refresh: ON" : "Live refresh (?live=1)"}
              icon="flash-outline"
              variant={liveRefresh ? "secondary" : "outline"}
              onPress={() => setLiveRefresh((prev) => !prev)}
            />
            {canSync ? (
              <ActionChip
                testID="ip-live-registry-sync-btn"
                label={syncingFeeds ? "Syncing..." : "Sync CGPDTM feeds"}
                icon="refresh-outline"
                variant="secondary"
                disabled={syncingFeeds}
                onPress={() => void handleSyncFeeds()}
              />
            ) : null}
          </View>
          {searchErr ? <InlineBanner tone="danger" message={searchErr} /> : null}
          {searchResult?.live_refresh_pending ? (
            <InlineBanner
              tone="info"
              message={`Live CGPDTM status check queued (no fee charged). Retry in ${searchResult.retry_after_seconds ?? 10}s.`}
              actionLabel="Retry now"
              onAction={() => void handleLiveSearch({ routing_mode: "all_sources", live_refresh: true })}
            />
          ) : null}
          {skippedFullRegistry ? (
            <InlineBanner
              tone="info"
              message="Direct official feeds returned hits, so full 35.3L+ commercial registries were skipped."
              actionLabel="Search all live registries"
              onAction={() => {
                setRoutingMode("all_sources");
                void handleLiveSearch({ routing_mode: "all_sources" });
              }}
            />
          ) : null}
          {searchResult ? (
            <View style={{ gap: 8 }}>
              <SectionRule
                title={`Live IP hits (${searchResult.jurisdiction || "IN"})`}
                count={searchResult.total_results}
                icon="search-outline"
              />
              {searchResult.results.length === 0 ? (
                <Empty
                  icon="search-outline"
                  title="No official records matched"
                  message="Checked CAPTCHA-free official journals, live utilities, and configured APIs. Try All live registries or another query."
                />
              ) : (
                searchResult.results.map((hit, idx) => {
                  const safeUrl = hit.source_url ? safeHttpsUrl(hit.source_url) : null;
                  return (
                    <SurfaceCard key={`${hit.source_kind}-${hit.application_number ?? idx}-${idx}`} accentColor={colors.brand}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                          {hit.title}
                        </Text>
                        <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
                          <StatusMarker status="info" label={hit.source_label} />
                          <StatusMarker
                            status={hit.from_cache ? "neutral" : "active"}
                            label={hit.from_cache ? "Cached" : "Live"}
                          />
                        </View>
                      </View>
                      <Text style={styles.muted}>
                        {[
                          hit.application_number ? `App ${hit.application_number}` : null,
                          hit.applicant_or_proprietor,
                          hit.status ? formatEnumLabel(hit.status) : null,
                          hit.classes_or_ipc.length > 0 ? `Classes ${hit.classes_or_ipc.join(", ")}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      {hit.legal_status_events.length > 0 ? (
                        <Text style={styles.muted}>
                          Events: {hit.legal_status_events.slice(0, 3).join(" · ")}
                        </Text>
                      ) : null}
                      {hit.family_members.length > 0 ? (
                        <Text style={styles.muted}>
                          Family: {hit.family_members.slice(0, 6).join(", ")}
                        </Text>
                      ) : null}
                      {safeUrl ? (
                        <ActionChip
                          label="Open official source"
                          icon="open-outline"
                          variant="outline"
                          onPress={() => void Linking.openURL(safeUrl)}
                        />
                      ) : null}
                    </SurfaceCard>
                  );
                })
              )}
            </View>
          ) : null}
        </View>
      )}

      <SheetModal
        testID="ip-registry-diffs-modal"
        visible={Boolean(selectedLink)}
        title={selectedLink ? `Registry link · ${selectedLink.link.raw_identifier}` : "Registry link"}
        subtitle={selectedLink ? `${selectedLink.link.office} (${selectedLink.link.jurisdiction})` : undefined}
        onClose={() => setSelectedLink(null)}
      >
        {selectedLink ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <StatusMarker status={selectedLink.link.match_status} />
              <StatusMarker status={selectedLink.link.freshness_status} />
            </View>
            {canSync ? (
              <View style={{ gap: 8 }}>
                <FocusedInput
                  testID="ip-registry-reason-input"
                  label="Review reason"
                  value={actionReason}
                  onChangeText={setActionReason}
                  placeholder="Verified against official IP India register extract"
                />
                <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                  <ActionChip
                    testID="ip-registry-confirm-btn"
                    label="Confirm match"
                    icon="checkmark-circle-outline"
                    variant="primary"
                    disabled={busyAction}
                    onPress={() => void handleMatchDecision("confirm")}
                  />
                  <ActionChip
                    label="Flag mismatch"
                    icon="alert-circle-outline"
                    variant="danger"
                    disabled={busyAction}
                    onPress={() => void handleMatchDecision("mismatch")}
                  />
                </View>
              </View>
            ) : null}

            <SectionRule title="Unresolved registry diffs" count={diffs.length} icon="git-compare-outline" />
            {loadingDiffs ? (
              <SkeletonRows count={2} />
            ) : diffs.length === 0 ? (
              <Text style={styles.muted}>No unresolved registry differences on this link.</Text>
            ) : (
              diffs.map((d) => (
                <SurfaceCard key={d.id} accentColor={d.risk_level === "high" ? colors.danger : colors.warning}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <Text style={[styles.mono, { flex: 1, minWidth: 0 }]}>{d.field_path}</Text>
                    <StatusMarker
                      status={d.risk_level === "high" ? "critical" : "warning"}
                      label={`${formatEnumLabel(d.risk_level)} risk`}
                    />
                  </View>
                  <Text style={styles.muted}>
                    Before: {d.before_value ?? "—"} → After: {d.after_value ?? "—"}
                  </Text>
                  {canSync ? (
                    <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                      <ActionChip
                        label="Defer"
                        variant="outline"
                        disabled={busyAction}
                        onPress={() => void handleResolveDiff(d, "defer")}
                      />
                      <ActionChip
                        label="Reject diff"
                        variant="danger"
                        disabled={busyAction}
                        onPress={() => void handleResolveDiff(d, "reject")}
                      />
                    </View>
                  ) : null}
                </SurfaceCard>
              ))
            )}
          </View>
        ) : null}
      </SheetModal>
    </View>
  );
}

// ============================================================================
// 5. IP CLIENT PORTAL GRANTS & INSTRUCTIONS (MOB-019)
// ============================================================================
export function IpClientPortalPanel({
  repo,
  capabilities,
  onOpenDocket,
}: {
  repo: ContractsIpOpsRepository;
  capabilities?: string[];
  onOpenDocket: (docketId: string) => void;
}) {
  const toast = useToast();
  const canManageGrants = hasCap(capabilities, ["portal:manage_grants"]);
  const canApproveIp = hasCap(capabilities, ["ip:approve"]);
  const canWriteIp = hasCap(capabilities, ["ip:write"]);
  const [subMode, setSubMode] = useState<"grants" | "instructions">("grants");

  const [revokeTarget, setRevokeTarget] = useState<IpPortalGrantItem | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Shareable documents modal
  const [docsGrant, setDocsGrant] = useState<IpPortalGrantItem | null>(null);
  const [shareableDocs, setShareableDocs] = useState<IpPortalShareableDocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);

  // Acknowledge client instruction modal
  const [ackTarget, setAckTarget] = useState<IpPortalClientInstructionItem | null>(null);
  const [ackStatus, setAckStatus] = useState<"accepted" | "rejected" | "clarification_required">("accepted");
  const [ackReason, setAckReason] = useState("");

  const grants = useResource(
    "ip-portal-grants",
    (signal) => repo.listAdminPortalIpGrants(signal),
    canManageGrants && subMode === "grants",
  );

  const instructions = useResource(
    "ip-portal-instructions",
    (signal) => repo.listIpPortalClientInstructions(signal),
    canWriteIp && subMode === "instructions",
  );

  if (!canManageGrants) {
    return (
      <InlineBanner
        tone="info"
        message="IP Client Portal administration requires portal:manage_grants permission."
      />
    );
  }

  const handleRevoke = async () => {
    if (!revokeTarget || busy || busyRef.current) return;
    const reason = revokeReason.trim() || "Access revoked from CaseOps mobile console.";
    busyRef.current = true;
    setBusy(true);
    try {
      await repo.revokePortalIpGrant(revokeTarget.id, {
        expected_row_version: revokeTarget.row_version,
        reason,
      });
      toast.show(`Portal grant revoked for ${revokeTarget.portal_user_name}.`, "success");
      setRevokeTarget(null);
      setRevokeReason("");
      grants.reload();
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const openShareableDocs = async (grant: IpPortalGrantItem) => {
    setDocsGrant(grant);
    setLoadingDocs(true);
    try {
      const res = await repo.listPortalGrantShareableDocuments(grant.id);
      setShareableDocs(res.documents);
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
      setShareableDocs([]);
    } finally {
      setLoadingDocs(false);
    }
  };

  const handlePublishDoc = async (doc: IpPortalShareableDocumentItem) => {
    if (!docsGrant || busy || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await repo.publishIpDocumentToPortal({
        portal_user_id: docsGrant.portal_user_id,
        grant_id: docsGrant.id,
        document_id: doc.document_id,
        version_number: doc.version_number,
        title: doc.document_title,
      });
      toast.show(`Published "${doc.document_title}" to client portal.`, "success");
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!ackTarget || busy || busyRef.current) return;
    const reason = ackReason.trim();
    if (reason.length < 3) {
      toast.show("Enter an acknowledgement note (at least 3 characters).", "warning");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await repo.acknowledgeIpPortalClientInstruction(ackTarget.id, {
        expected_row_version: ackTarget.row_version,
        status: ackStatus,
        reason,
      });
      toast.show(`Instruction marked ${formatEnumLabel(ackStatus)}.`, "success");
      setAckTarget(null);
      setAckReason("");
      instructions.reload();
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }} testID="ip-module-client-portal">
      <FilterChipRow<"grants" | "instructions">
        value={subMode}
        onChange={setSubMode}
        options={[
          { value: "grants", label: "Access Grants", testID: "ip-portal-tab-grants" },
          { value: "instructions", label: "Client Instructions", testID: "ip-portal-tab-instructions" },
        ]}
      />

      {subMode === "grants" ? (
        grants.resource.state === "loading" ? (
          <SkeletonRows count={4} />
        ) : grants.resource.state === "error" ? (
          <InlineBanner
            tone="danger"
            message={grants.resource.error.message}
            actionLabel="Retry"
            onAction={grants.reload}
          />
        ) : grants.resource.data.grants.length === 0 ? (
          <Empty
            icon="lock-closed-outline"
            title="No IP client portal grants"
            message="Client portal access grants scoped to specific IP dockets appear here."
          />
        ) : (
          <View style={{ gap: 10 }}>
            <SectionRule
              title="Portal access grants"
              count={grants.resource.data.grants.length}
              icon="lock-closed-outline"
            />
            {grants.resource.data.grants.map((g) => (
              <SurfaceCard
                key={g.id}
                testID={`ip-portal-grant-${g.id}`}
                accentColor={g.publishable ? colors.success : colors.muted}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                    {g.portal_user_name} · {g.client_name}
                  </Text>
                  <StatusMarker status={g.status} />
                </View>
                <Text style={styles.muted}>
                  {[
                    g.docket_title,
                    g.portal_user_email,
                    g.expires_at ? `Expires ${formatShortDate(g.expires_at)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                  {g.publishable && canApproveIp ? (
                    <ActionChip
                      label="Share documents"
                      icon="share-outline"
                      variant="primary"
                      onPress={() => void openShareableDocs(g)}
                    />
                  ) : null}
                  {g.status === "active" ? (
                    <ActionChip
                      testID={`ip-portal-revoke-${g.id}`}
                      label="Revoke"
                      icon="close-circle-outline"
                      variant="danger"
                      onPress={() => {
                        setRevokeReason("");
                        setRevokeTarget(g);
                      }}
                    />
                  ) : null}
                  {g.ip_docket_record_id ? (
                    <ActionChip
                      label="Open docket"
                      icon="ribbon-outline"
                      variant="ghost"
                      onPress={() => onOpenDocket(g.ip_docket_record_id)}
                    />
                  ) : null}
                </View>
              </SurfaceCard>
            ))}
          </View>
        )
      ) : instructions.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : instructions.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={instructions.resource.error.message}
          actionLabel="Retry"
          onAction={instructions.reload}
        />
      ) : instructions.resource.data.instructions.length === 0 ? (
        <Empty
          icon="mail-outline"
          title="No client instructions received"
          message="Instructions submitted by clients through the IP Client Portal appear here for formal acknowledgement."
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Client portal instructions"
            count={instructions.resource.data.total}
            icon="mail-outline"
          />
          {instructions.resource.data.instructions.map((inst) => (
            <SurfaceCard
              key={inst.id}
              testID={`ip-portal-inst-${inst.id}`}
              accentColor={inst.status === "pending" ? colors.warning : colors.brand}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15, flex: 1, minWidth: 0 }}>
                  {inst.docket_title} · {formatEnumLabel(inst.instruction_kind)}
                </Text>
                <StatusMarker status={inst.status} />
              </View>
              <Text style={styles.muted}>
                From {inst.submitted_by} · Decision: {formatEnumLabel(inst.decision)}
              </Text>
              {inst.note ? <Text style={styles.body}>{inst.note}</Text> : null}
              <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                {inst.status === "pending" && canWriteIp ? (
                  <ActionChip
                    testID={`ip-portal-ack-${inst.id}`}
                    label="Acknowledge"
                    icon="checkmark-done-outline"
                    variant="primary"
                    onPress={() => {
                      setAckStatus("accepted");
                      setAckReason("");
                      setAckTarget(inst);
                    }}
                  />
                ) : null}
                {inst.docket_id ? (
                  <ActionChip
                    label="Open docket"
                    icon="ribbon-outline"
                    variant="ghost"
                    onPress={() => onOpenDocket(inst.docket_id)}
                  />
                ) : null}
              </View>
            </SurfaceCard>
          ))}
        </View>
      )}

      <ConfirmSheet
        visible={Boolean(revokeTarget)}
        title="Revoke IP portal grant?"
        message={
          revokeTarget
            ? `Revoking ${revokeTarget.portal_user_name}'s grant immediately blocks portal access to ${revokeTarget.docket_title}.`
            : ""
        }
        confirmLabel={busy ? "Revoking..." : "Revoke grant"}
        destructive
        busy={busy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void handleRevoke()}
      />

      <SheetModal
        visible={Boolean(docsGrant)}
        title="Publish approved documents"
        subtitle={docsGrant ? `${docsGrant.portal_user_name} · ${docsGrant.docket_title}` : undefined}
        onClose={() => setDocsGrant(null)}
      >
        {loadingDocs ? (
          <SkeletonRows count={2} />
        ) : shareableDocs.length === 0 ? (
          <Text style={styles.muted}>No approved non-privileged documents match this grant's categories.</Text>
        ) : (
          <View style={{ gap: 8 }}>
            {shareableDocs.map((doc) => (
              <SurfaceCard key={`${doc.document_id}:${doc.version_number}`}>
                <Text style={styles.heading}>{doc.document_title}</Text>
                <Text style={styles.muted}>
                  v{doc.version_number} · {doc.taxonomy_label || doc.taxonomy_key}
                </Text>
                <ActionChip
                  label={busy ? "Publishing..." : "Publish to portal"}
                  icon="cloud-upload-outline"
                  variant="primary"
                  disabled={busy}
                  onPress={() => void handlePublishDoc(doc)}
                />
              </SurfaceCard>
            ))}
          </View>
        )}
      </SheetModal>

      <SheetModal
        testID="ip-portal-ack-modal"
        visible={Boolean(ackTarget)}
        title="Acknowledge client instruction"
        subtitle={ackTarget ? `${ackTarget.docket_title} · ${ackTarget.submitted_by}` : undefined}
        onClose={() => setAckTarget(null)}
      >
        <View style={{ gap: 10 }}>
          <FilterChipRow<"accepted" | "rejected" | "clarification_required">
            value={ackStatus}
            onChange={setAckStatus}
            options={[
              { value: "accepted", label: "Accept" },
              { value: "clarification_required", label: "Need clarification" },
              { value: "rejected", label: "Reject" },
            ]}
          />
          <FocusedInput
            testID="ip-portal-ack-reason"
            label="Acknowledgement reason *"
            value={ackReason}
            onChangeText={setAckReason}
            placeholder="Confirmed filing instruction and deadline plan."
            multiline
          />
          <ActionChip
            testID="ip-portal-ack-submit"
            label={busy ? "Saving..." : "Submit acknowledgement"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={busy}
            onPress={() => void handleAcknowledge()}
          />
        </View>
      </SheetModal>
    </View>
  );
}
