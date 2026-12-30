import React, { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Empty, Fact, ResourceView } from "../../components/Content";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useDebouncedValue,
} from "../../components/BoundRegister";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, radii, styles } from "../../components/theme";
import { localDay } from "../../domain/contracts";
import { mutationFailureMessage } from "../../domain/repository";
import type {
  CircularSupersessionChain,
  CounselProfile,
  JudgeProfile,
  LegalIntelVaultsRepository,
  MotionAnalytics,
  RegulatoryCircular,
  StatutePointInTime,
  TribunalForum,
  TribunalOrderParse,
} from "../../domain/legal-intel-vaults";
import { useResource } from "../useResource";

function formatPct(value: number): string {
  const pct = value <= 1 ? value * 100 : value;
  return `${Math.round(pct)}%`;
}

// ---------------------------------------------------------------------------
// 3. Point-in-Time Statutes & Regulatory Circulars Screen
// ---------------------------------------------------------------------------

const DEFAULT_STATUTES = [
  { statute_id: "arbitration-1996", short_name: "Arbitration Act" },
  { statute_id: "ibc-2016", short_name: "IBC 2016" },
  { statute_id: "companies-2013", short_name: "Companies Act" },
  { statute_id: "cpc-1908", short_name: "CPC 1908" },
  { statute_id: "it-act-2000", short_name: "IT Act 2000" },
];

const REGULATORS = [
  { value: "ALL", label: "All" },
  { value: "RBI", label: "RBI" },
  { value: "SEBI", label: "SEBI" },
  { value: "MCA", label: "MCA" },
  { value: "CBIC_GST", label: "GST / CBIC" },
  { value: "IBBI", label: "IBBI" },
];

const CIRCULAR_STATUSES = [
  { value: "ALL", label: "All" },
  { value: "in_force", label: "In Force" },
  { value: "superseded", label: "Superseded" },
  { value: "withdrawn", label: "Withdrawn" },
];

export function PointInTimeStatutesScreen({
  repo,
  backHandler,
}: {
  repo: LegalIntelVaultsRepository;
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const [tab, setTab] = useState<"statutes" | "circulars">("statutes");

  // Point-in-Time state
  const [statuteId, setStatuteId] = useState("arbitration-1996");
  const [sectionNumber, setSectionNumber] = useState("Section 11");
  const [asOfDate, setAsOfDate] = useState(() => localDay());
  const [compareToDate, setCompareToDate] = useState<string | null>(
    "2016-06-01",
  );

  // Circulars state
  const [regulator, setRegulator] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [circularQuery, setCircularQuery] = useState("");
  const debouncedCircularQuery = useDebouncedValue(circularQuery, 300);
  const [selectedCircularId, setSelectedCircularId] = useState<string | null>(
    null,
  );

  const pitRes = useResource(
    `pit-${statuteId}-${sectionNumber}-${asOfDate}-${compareToDate ?? "none"}`,
    (signal) =>
      repo.statutePointInTime(
        {
          statuteId,
          asOfDate,
          compareToDate: compareToDate ?? undefined,
          sectionNumber: sectionNumber || undefined,
        },
        signal,
      ),
    tab === "statutes",
  );

  const circularsRes = useResource(
    `circulars-${regulator}-${statusFilter}-${debouncedCircularQuery}`,
    (signal) =>
      repo.listCirculars(
        {
          regulatorCode: regulator,
          legalStatus: statusFilter,
          query: debouncedCircularQuery || undefined,
        },
        signal,
      ),
    tab === "circulars" && !selectedCircularId,
  );

  const chainRes = useResource(
    `circular-chain-${selectedCircularId ?? "none"}`,
    (signal) => repo.circularChain(selectedCircularId!, signal),
    Boolean(selectedCircularId),
  );

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (selectedCircularId) {
        setSelectedCircularId(null);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, selectedCircularId]);

  if (selectedCircularId) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="All Circulars"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSelectedCircularId(null)}
        />
        <ResourceView resource={chainRes.resource} reload={chainRes.reload}>
          {(chain: CircularSupersessionChain) => {
            const c = chain.focus_circular;
            return (
              <View style={{ gap: 14 }}>
                <RegisterHeader
                  testID="screen-circular-chain"
                  eyebrow={`${c.regulator_code} · ${c.circular_number}`}
                  title={c.title}
                  subtitle={`${formatEnumLabel(c.document_kind)} · Issued ${formatShortDate(c.issue_date)}`}
                />
                <SurfaceCard
                  accentColor={
                    c.legal_status === "in_force"
                      ? colors.success
                      : c.legal_status === "superseded"
                        ? colors.warning
                        : colors.danger
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.fieldLabel, { flex: 1, minWidth: 0 }]}>Legal Status</Text>
                    <StatusMarker status={c.legal_status} />
                  </View>
                  {c.summary ? (
                    <Text style={styles.body}>{c.summary}</Text>
                  ) : null}
                  {c.body_text ? (
                    <Text style={[styles.muted, { fontSize: 13.5 }]}>
                      {c.body_text}
                    </Text>
                  ) : null}
                </SurfaceCard>

                {chain.currently_in_force &&
                chain.currently_in_force.id !== c.id ? (
                  <InlineBanner
                    tone="warning"
                    title="Currently In Force Replacement"
                    message={`${chain.currently_in_force.circular_number} — ${chain.currently_in_force.title}`}
                    actionLabel="Open Current"
                    onAction={() =>
                      setSelectedCircularId(chain.currently_in_force!.id)
                    }
                  />
                ) : null}

                <SectionRule
                  title={`Supersession Chain (${chain.chain.length})`}
                  icon="git-branch-outline"
                />
                {chain.chain.map((node) => {
                  const isFocus = node.id === c.id;
                  return (
                    <SurfaceCard
                      key={node.id}
                      accentColor={isFocus ? colors.brand : undefined}
                      onPress={
                        isFocus
                          ? undefined
                          : () => setSelectedCircularId(node.id)
                      }
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontFamily: fonts.sansMedium,
                            fontVariant: ["tabular-nums"],
                            fontSize: 12,
                            color: isFocus ? colors.brand : colors.muted,
                          }}
                        >
                          {node.circular_number} ·{" "}
                          {formatShortDate(node.issue_date)}
                        </Text>
                        <StatusMarker status={node.legal_status} />
                      </View>
                      <Text
                        style={{
                          color: colors.ink,
                          fontFamily: isFocus
                            ? fonts.sansBold
                            : fonts.sansSemiBold,
                          fontSize: 14.5,
                        }}
                      >
                        {node.title}
                      </Text>
                    </SurfaceCard>
                  );
                })}
              </View>
            );
          }}
        </ResourceView>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RegisterHeader
          testID="screen-pit-statutes"
          eyebrow="Statutory & Regulatory History"
          title="Statute history and circulars"
          subtitle="Historical statutory text as of any cause-of-action date, redline diffs, and regulator supersession chains"
        />

        <HorizontalTabStrip
          value={tab}
          onChange={setTab}
          tabs={[
            {
              value: "statutes",
              label: "Point-in-Time Statutes",
              testID: "pit-tab-statutes",
            },
            {
              value: "circulars",
              label: "Regulatory Circulars",
              testID: "pit-tab-circulars",
            },
          ]}
        />

        {tab === "statutes" ? (
          <View style={{ gap: 12 }}>
            <SurfaceCard>
              <SectionRule title="Select Statute & Dates" icon="time-outline" />
              <FilterChipRow
                value={statuteId}
                onChange={(next) => {
                  setStatuteId(next);
                  setSectionNumber("");
                }}
                options={(
                  (pitRes.resource.state === "ready" &&
                  pitRes.resource.data.available_statutes.length > 0
                    ? pitRes.resource.data.available_statutes
                    : DEFAULT_STATUTES) as Array<{
                    statute_id: string;
                    short_name: string;
                  }>
                ).map((s) => ({
                  value: s.statute_id,
                  label: s.short_name,
                }))}
              />

              {pitRes.resource.state === "ready" &&
              pitRes.resource.data.available_sections.length > 0 ? (
                <FilterChipRow
                  value={sectionNumber || pitRes.resource.data.section_number}
                  onChange={setSectionNumber}
                  options={pitRes.resource.data.available_sections.map(
                    (sec) => ({
                      value: sec,
                      label: sec,
                    }),
                  )}
                />
              ) : null}

              <View style={{ gap: 8 }}>
                <Text style={styles.fieldLabel}>As-Of Date</Text>
                <NativeDatePicker
                  testID="pit-as-of-date-picker"
                  value={asOfDate}
                  onChange={setAsOfDate}
                  label="As-of date"
                />
              </View>
              <View style={{ gap: 8 }}>
                <Text style={styles.fieldLabel}>
                  Compare To Date (Redline Diff)
                </Text>
                <NativeDatePicker
                  testID="pit-compare-to-date-picker"
                  value={compareToDate}
                  onChange={setCompareToDate}
                  onClear={() => setCompareToDate(null)}
                  label="Compare date"
                />
              </View>
            </SurfaceCard>

            <ResourceView resource={pitRes.resource} reload={pitRes.reload}>
              {(pit: StatutePointInTime) => (
                <View style={{ gap: 12 }}>
                  <SurfaceCard
                    accentColor={
                      pit.resolution_status === "in_force_on_date"
                        ? colors.success
                        : colors.warning
                    }
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          flex: 1,
                          minWidth: 0,
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15.5,
                        }}
                      >
                        {pit.statute_short_name} · {pit.section_number}
                      </Text>
                      <StatusMarker status={pit.resolution_status} />
                    </View>
                    {pit.active_version ? (
                      <>
                        <Text style={styles.label}>
                          {pit.active_version.version_label} · Effective{" "}
                          {formatShortDate(pit.active_version.effective_from)}
                          {pit.active_version.effective_to
                            ? ` to ${formatShortDate(pit.active_version.effective_to)}`
                            : " — Current"}
                        </Text>
                        {pit.active_version.amending_act_title ? (
                          <Fact
                            label="Amending Act"
                            value={pit.active_version.amending_act_title}
                          />
                        ) : null}
                        {pit.active_version.gazette_notification_ref ? (
                          <Fact
                            label="Gazette Ref"
                            value={pit.active_version.gazette_notification_ref}
                          />
                        ) : null}
                        <Text style={styles.body}>
                          {pit.active_version.section_text}
                        </Text>
                      </>
                    ) : (
                      <InlineBanner
                        tone="warning"
                        message="This provision was not yet enacted on the selected as-of date."
                      />
                    )}
                  </SurfaceCard>

                  {pit.redline && pit.redline.tokens.length > 0 ? (
                    <SurfaceCard accentColor={colors.brand}>
                      <SectionRule
                        title={`Amendment Redline (${pit.compare_to_date ?? ""} → ${pit.as_of_date})`}
                        icon="git-compare-outline"
                      />
                      <Text style={[styles.mono, { fontSize: 12 }]}>
                        +{pit.redline.added_word_count} added · -
                        {pit.redline.removed_word_count} removed · Similarity{" "}
                        {formatPct(pit.redline.similarity_ratio)}
                      </Text>
                      <Text style={[styles.body, { lineHeight: 23 }]}>
                        {pit.redline.tokens.map((tok, idx) => (
                          <Text
                            key={idx}
                            style={
                              tok.op === "added"
                                ? {
                                    backgroundColor: colors.successSurface,
                                    color: colors.success,
                                    fontFamily: fonts.sansSemiBold,
                                  }
                                : tok.op === "removed"
                                  ? {
                                      backgroundColor: colors.dangerSurface,
                                      color: colors.danger,
                                      textDecorationLine: "line-through",
                                    }
                                  : undefined
                            }
                          >
                            {tok.text}
                          </Text>
                        ))}
                      </Text>
                    </SurfaceCard>
                  ) : null}

                  {pit.timeline.length > 0 ? (
                    <View style={{ gap: 8 }}>
                      <SectionRule
                        title={`Legislative Timeline (${pit.timeline.length} Versions)`}
                        icon="calendar-outline"
                      />
                      {pit.timeline.map((ver) => (
                        <SurfaceCard
                          key={ver.id}
                          accentColor={ver.is_current ? colors.success : undefined}
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                flex: 1,
                                minWidth: 0,
                                color: colors.ink,
                                fontFamily: fonts.sansSemiBold,
                                fontSize: 14,
                              }}
                            >
                              {ver.version_label}
                            </Text>
                            <Text style={[styles.mono, { fontSize: 12, flexShrink: 0 }]}>
                              {formatShortDate(ver.effective_from)}
                            </Text>
                          </View>
                          {ver.change_summary ? (
                            <Text style={styles.muted}>
                              {ver.change_summary}
                            </Text>
                          ) : null}
                        </SurfaceCard>
                      ))}
                    </View>
                  ) : null}
                </View>
              )}
            </ResourceView>
          </View>
        ) : null}

        {tab === "circulars" ? (
          <View style={{ gap: 12 }}>
            <SearchBar
              value={circularQuery}
              onChangeText={setCircularQuery}
              onClear={() => setCircularQuery("")}
              placeholder="Search RBI, SEBI, MCA, GST or IBBI circulars..."
              testID="circulars-search"
            />
            <FilterChipRow
              value={regulator}
              onChange={setRegulator}
              options={REGULATORS}
            />
            <FilterChipRow
              value={statusFilter}
              onChange={setStatusFilter}
              options={CIRCULAR_STATUSES}
            />
            <ResourceView
              resource={circularsRes.resource}
              reload={circularsRes.reload}
            >
              {(data) =>
                data.circulars.length === 0 ? (
                  <Empty
                    title="No circulars found"
                    message="Try switching the regulator or status filter."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.circulars.map((c: RegulatoryCircular) => (
                      <SurfaceCard
                        key={c.id}
                        onPress={() => setSelectedCircularId(c.id)}
                        testID={`circular-card-${c.id}`}
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontFamily: fonts.sansMedium,
                              fontVariant: ["tabular-nums"],
                              fontSize: 12,
                              color: colors.brand,
                            }}
                          >
                            {c.regulator_code} · {c.circular_number}
                          </Text>
                          <StatusMarker status={c.legal_status} />
                        </View>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15,
                          }}
                        >
                          {c.title}
                        </Text>
                        {c.summary ? (
                          <Text numberOfLines={2} style={styles.muted}>
                            {c.summary}
                          </Text>
                        ) : null}
                        <Text style={styles.label}>
                          Issued {formatShortDate(c.issue_date)} ·{" "}
                          {formatEnumLabel(c.document_kind)}
                        </Text>
                      </SurfaceCard>
                    ))}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------
// 4. Litigation Analytics & Tribunals Screen
// ---------------------------------------------------------------------------

export function LitigationAnalyticsScreen({
  repo,
}: {
  repo: LegalIntelVaultsRepository;
}) {
  const [tab, setTab] = useState<"judges" | "counsel" | "motions" | "tribunals">(
    "judges",
  );
  const [judgeQuery, setJudgeQuery] = useState("");
  const debouncedJudgeQuery = useDebouncedValue(judgeQuery, 300);
  const [counselQuery, setCounselQuery] = useState("");
  const debouncedCounselQuery = useDebouncedValue(counselQuery, 300);
  const [courtFilter, setCourtFilter] = useState("");
  const debouncedCourtFilter = useDebouncedValue(courtFilter, 300);

  // Tribunal order parser state
  const [orderText, setOrderText] = useState("");
  const [parsingOrder, setParsingOrder] = useState(false);
  const [parsedOrder, setParsedOrder] = useState<TribunalOrderParse | null>(
    null,
  );
  const [parseError, setParseError] = useState<string | null>(null);

  const judgesRes = useResource(
    `analytics-judges-${debouncedJudgeQuery}-${debouncedCourtFilter}`,
    (signal) =>
      repo.judgeAnalytics(
        {
          judgeName: debouncedJudgeQuery || undefined,
          courtName: debouncedCourtFilter || undefined,
        },
        signal,
      ),
    tab === "judges",
  );
  const counselRes = useResource(
    `analytics-counsel-${debouncedCounselQuery}-${debouncedCourtFilter}`,
    (signal) =>
      repo.counselAnalytics(
        {
          query: debouncedCounselQuery || undefined,
          courtName: debouncedCourtFilter || undefined,
        },
        signal,
      ),
    tab === "counsel",
  );
  const motionsRes = useResource(
    `analytics-motions-${debouncedCourtFilter}`,
    (signal) =>
      repo.motionAnalytics(
        { courtName: debouncedCourtFilter || undefined },
        signal,
      ),
    tab === "motions",
  );
  const tribunalsRes = useResource(
    "analytics-tribunals",
    (signal) => repo.listTribunals(signal),
    tab === "tribunals",
  );

  async function handleParseOrder() {
    if (!orderText.trim() || parsingOrder) return;
    setParsingOrder(true);
    setParseError(null);
    try {
      const res = await repo.parseTribunalOrder({
        order_text: orderText.trim(),
      });
      setParsedOrder(res);
    } catch (error) {
      setParseError(
        mutationFailureMessage(error, "Could not parse tribunal order."),
      );
    } finally {
      setParsingOrder(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RegisterHeader
          testID="screen-litigation-analytics"
          eyebrow="Judicial & Forum Intelligence"
          title="Analytics"
          subtitle="Judge grant rates with Wilson confidence intervals, counsel track records, motion timelines, and tribunals"
        />

        <HorizontalTabStrip
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "judges", label: "Judges", testID: "analytics-tab-judges" },
            {
              value: "counsel",
              label: "Counsel",
              testID: "analytics-tab-counsel",
            },
            {
              value: "motions",
              label: "Motions",
              testID: "analytics-tab-motions",
            },
            {
              value: "tribunals",
              label: "Tribunals",
              testID: "analytics-tab-tribunals",
            },
          ]}
        />

        {tab === "judges" ? (
          <View style={{ gap: 12 }}>
            <SearchBar
              value={judgeQuery}
              onChangeText={setJudgeQuery}
              onClear={() => setJudgeQuery("")}
              placeholder="Filter by Judge name..."
              testID="analytics-judge-search"
            />
            {courtFilter.trim() ? (
              <View
                testID="analytics-active-court-filter"
                style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}
              >
                <ActionChip
                  testID="analytics-clear-court-filter"
                  label={`Court: ${courtFilter.trim()}`}
                  icon="close-circle-outline"
                  variant="selected"
                  accessibilityLabel={`Clear court filter ${courtFilter.trim()}`}
                  onPress={() => setCourtFilter("")}
                />
              </View>
            ) : null}
            <ResourceView
              resource={judgesRes.resource}
              reload={judgesRes.reload}
            >
              {(data) =>
                data.judges.length === 0 ? (
                  <Empty
                    title="No judge analytics found"
                    message="Try clearing or shortening the judge name filter."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.judges.map((j: JudgeProfile, idx) => (
                      <SurfaceCard key={`${j.judge_name}-${idx}`}>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 15.5,
                            }}
                          >
                            {j.judge_name}
                          </Text>
                          <Text
                            style={{
                              fontFamily: fonts.sansMedium,
                              fontVariant: ["tabular-nums"],
                              fontSize: 13,
                              color: colors.brand,
                              flexShrink: 0,
                            }}
                          >
                            {formatPct(j.grant_rate)} grant
                          </Text>
                        </View>
                        <Text style={styles.label}>
                          {j.court_name} · {j.total_decisions} decisions ·{" "}
                          {formatEnumLabel(j.sample_source)}
                        </Text>
                        <Text style={[styles.mono, { fontSize: 12 }]}>
                          Wilson 95% CI: {formatPct(j.wilson_ci_lower)}–
                          {formatPct(j.wilson_ci_upper)} · Dissent{" "}
                          {formatPct(j.dissent_rate)} · Authored{" "}
                          {j.authored_count}
                        </Text>
                        {j.doctrinal_quotes.length > 0 ? (
                          <View
                            style={{
                              borderLeftWidth: 1,
                              borderLeftColor: colors.rule,
                              paddingLeft: 10,
                              paddingVertical: 4,
                              backgroundColor: colors.surfaceMuted,
                              borderRadius: radii.sm,
                              gap: 2,
                            }}
                          >
                            <Text
                              style={{
                                fontFamily: fonts.sansSemiBold,
                                fontSize: 12,
                                color: colors.brand,
                              }}
                            >
                              {j.doctrinal_quotes[0].doctrine_tag}
                            </Text>
                            <Text
                              numberOfLines={3}
                              style={styles.muted}
                            >
                              “{j.doctrinal_quotes[0].quote_text}”
                            </Text>
                          </View>
                        ) : null}
                      </SurfaceCard>
                    ))}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}

        {tab === "counsel" ? (
          <View style={{ gap: 12 }}>
            <SearchBar
              value={counselQuery}
              onChangeText={setCounselQuery}
              onClear={() => setCounselQuery("")}
              placeholder="Search Senior Advocates or law firms..."
              testID="analytics-counsel-search"
            />
            {courtFilter.trim() ? (
              <View
                testID="analytics-active-court-filter"
                style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}
              >
                <ActionChip
                  testID="analytics-clear-court-filter"
                  label={`Court: ${courtFilter.trim()}`}
                  icon="close-circle-outline"
                  variant="selected"
                  accessibilityLabel={`Clear court filter ${courtFilter.trim()}`}
                  onPress={() => setCourtFilter("")}
                />
              </View>
            ) : null}
            <ResourceView
              resource={counselRes.resource}
              reload={counselRes.reload}
            >
              {(data) =>
                data.counsel_entities.length === 0 ? (
                  <Empty
                    title="No counsel profiles found"
                    message="Try a broader search term."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.counsel_entities.map((c: CounselProfile) => (
                      <SurfaceCard key={c.entity_key}>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 15.5,
                            }}
                          >
                            {c.display_name}
                          </Text>
                          <Text
                            style={{
                              fontFamily: fonts.sansMedium,
                              fontVariant: ["tabular-nums"],
                              fontSize: 13,
                              color: colors.success,
                              flexShrink: 0,
                            }}
                          >
                            {formatPct(c.grant_rate)} grant
                          </Text>
                        </View>
                        <Text style={styles.label}>
                          {formatEnumLabel(c.designation)} ·{" "}
                          {c.total_appearances} appearances · Petitioner{" "}
                          {formatPct(c.petitioner_share)} / Respondent{" "}
                          {formatPct(c.respondent_share)}
                        </Text>
                        <Text style={[styles.mono, { fontSize: 12 }]}>
                          Wilson 95% CI: {formatPct(c.wilson_ci_lower)}–
                          {formatPct(c.wilson_ci_upper)}
                        </Text>
                        {c.bench_familiarity.length > 0 ? (
                          <Text style={styles.muted}>
                            Frequent benches:{" "}
                            {c.bench_familiarity
                              .slice(0, 3)
                              .map((b) => `${b.judge_name} (${b.appearances})`)
                              .join(" · ")}
                          </Text>
                        ) : null}
                      </SurfaceCard>
                    ))}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}

        {tab === "motions" ? (
          <View style={{ gap: 12 }}>
            <SearchBar
              value={courtFilter}
              onChangeText={setCourtFilter}
              onClear={() => setCourtFilter("")}
              placeholder="Optional court filter (e.g. Delhi High Court)..."
              testID="analytics-motion-court"
            />
            <ResourceView
              resource={motionsRes.resource}
              reload={motionsRes.reload}
            >
              {(data) =>
                data.motions.length === 0 ? (
                  <Empty
                    title="No motion analytics"
                    message="Try clearing the court filter."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.motions.map((m: MotionAnalytics, idx) => (
                      <SurfaceCard key={`${m.motion_code}-${idx}`}>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15.5,
                          }}
                        >
                          {m.motion_label}
                        </Text>
                        <Text style={styles.label}>
                          {m.court_scope} · {m.total_decided} decided
                        </Text>
                        <CounterStrip
                          items={[
                            {
                              key: "granted",
                              label: "Granted",
                              value: formatPct(m.grant_rate),
                              tone: "success",
                            },
                            {
                              key: "partly",
                              label: "Partly",
                              value: formatPct(m.partial_grant_rate),
                              tone: "warning",
                            },
                            {
                              key: "dismissed",
                              label: "Dismissed",
                              value: formatPct(m.dismissal_rate),
                              tone: "danger",
                            },
                          ]}
                        />
                        {m.p50_median_days !== null ? (
                          <Text style={[styles.mono, { fontSize: 12 }]}>
                            Disposal days — P25: {m.p25_days ?? "—"} · Median:{" "}
                            {m.p50_median_days} · P75: {m.p75_days ?? "—"} ·
                            P90: {m.p90_days ?? "—"}
                          </Text>
                        ) : null}
                      </SurfaceCard>
                    ))}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}

        {tab === "tribunals" ? (
          <View style={{ gap: 12 }}>
            <SurfaceCard accentColor={colors.brand}>
              <SectionRule
                title="Parse Tribunal Order"
                icon="scan-outline"
              />
              <FocusedInput
                label="Paste Tribunal Order Excerpt"
                value={orderText}
                onChangeText={setOrderText}
                placeholder="Paste NCLT / NCLAT / SAT / ITAT / NCDRC order header & operative portion..."
                multiline
                numberOfLines={3}
                testID="tribunal-order-input"
              />
              <ActionChip
                label={parsingOrder ? "Parsing..." : "Extract Coram & Relief"}
                icon="sparkles-outline"
                variant="primary"
                fullWidth
                disabled={!orderText.trim() || parsingOrder}
                onPress={handleParseOrder}
                testID="tribunal-order-submit"
              />
              {parseError ? (
                <InlineBanner tone="danger" message={parseError} />
              ) : null}
              {parsedOrder ? (
                <View style={{ gap: 6, marginTop: 4 }}>
                  <Fact
                    label="Tribunal"
                    value={`${parsedOrder.tribunal_name} (${parsedOrder.tribunal_code})`}
                  />
                  {parsedOrder.docket_number ? (
                    <Fact label="Docket" value={parsedOrder.docket_number} />
                  ) : null}
                  {parsedOrder.bench_location ? (
                    <Fact label="Bench" value={parsedOrder.bench_location} />
                  ) : null}
                  <Fact
                    label="Disposition"
                    value={formatEnumLabel(parsedOrder.disposition_code)}
                  />
                  {parsedOrder.coram_judicial_members.length > 0 ? (
                    <Fact
                      label="Judicial Members"
                      value={parsedOrder.coram_judicial_members.join(", ")}
                    />
                  ) : null}
                  {parsedOrder.coram_technical_members.length > 0 ? (
                    <Fact
                      label="Technical Members"
                      value={parsedOrder.coram_technical_members.join(", ")}
                    />
                  ) : null}
                  {parsedOrder.operative_summary ? (
                    <Text style={styles.body}>
                      {parsedOrder.operative_summary}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </SurfaceCard>

            <ResourceView
              resource={tribunalsRes.resource}
              reload={tribunalsRes.reload}
            >
              {(data) => (
                <View style={{ gap: 10 }}>
                  <SectionRule
                    title={`Indian Tribunal Registry (${data.tribunals.length})`}
                    icon="business-outline"
                  />
                  {data.tribunals.map((t: TribunalForum) => (
                    <SurfaceCard key={t.code}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontFamily: fonts.sansMedium,
                            fontVariant: ["tabular-nums"],
                            fontSize: 12,
                            color: colors.brand,
                          }}
                        >
                          {t.code}
                        </Text>
                        <Text style={[styles.label, { flexShrink: 0 }]}>
                          {formatEnumLabel(t.practice_domain)}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15,
                        }}
                      >
                        {t.full_name}
                      </Text>
                      <Text style={styles.label}>
                        Parent Act: {t.parent_statute} · Appeal:{" "}
                        {t.appellate_forum}
                      </Text>
                      {t.benches.length > 0 ? (
                        <Text numberOfLines={2} style={styles.muted}>
                          Benches: {t.benches.join(", ")}
                        </Text>
                      ) : null}
                    </SurfaceCard>
                  ))}
                </View>
              )}
            </ResourceView>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
