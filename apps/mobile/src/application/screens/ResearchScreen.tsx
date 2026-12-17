import React, { useEffect, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, styles } from "../../components/theme";
import type {
  AiResearchRepository,
  AuthorityDocumentView,
  AuthoritySearchResult,
  AuthorityTreatmentSummary,
  CourtProfile,
  ResearchAnswerRecord,
  StatuteSectionDetail,
  StatuteSectionSummary,
} from "../../domain/ai-research";
import { readFailure } from "../../domain/repository";
import { useResource } from "../useResource";

export type ResearchTab = "search" | "answers" | "statutes" | "courts";

export function ResearchScreen({
  repo,
  initialTab = "search",
  initialAuthorityId,
}: {
  repo: AiResearchRepository;
  initialTab?: ResearchTab;
  initialAuthorityId?: string;
}) {
  const [tab, setTab] = useState<ResearchTab>(initialTab);

  // --- Authority reader sub-view ---
  const [authorityId, setAuthorityId] = useState<string | null>(initialAuthorityId ?? null);
  const [authorityDoc, setAuthorityDoc] = useState<AuthorityDocumentView | null>(null);
  const [authorityTreat, setAuthorityTreat] = useState<AuthorityTreatmentSummary | null>(null);
  const [loadingAuthority, setLoadingAuthority] = useState(false);
  const [authorityError, setAuthorityError] = useState<string | null>(null);

  // --- Corpus search ---
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"keyword" | "contextual" | "exact_citation" | "act_section">("keyword");
  const [forumFilter, setForumFilter] = useState<string>("all");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<AuthoritySearchResult[] | null>(null);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // --- Research answers ---
  const [answerQuery, setAnswerQuery] = useState("");
  const [creatingAnswer, setCreatingAnswer] = useState(false);
  const [activeAnswer, setActiveAnswer] = useState<ResearchAnswerRecord | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const answers = useResource(
    `research-answers:${tab}`,
    (signal) => repo.listResearchAnswers(undefined, signal),
    tab === "answers",
  );

  // --- Bare Acts / Statutes ---
  const [statuteFilter, setStatuteFilter] = useState("");
  const [selectedStatute, setSelectedStatute] = useState<{
    id: string;
    short_name: string;
    long_name: string;
    sections: StatuteSectionSummary[];
  } | null>(null);
  const [sectionFilter, setSectionFilter] = useState("");
  const [sectionDetail, setSectionDetail] = useState<StatuteSectionDetail | null>(null);
  const [loadingStatute, setLoadingStatute] = useState(false);
  const statutes = useResource(
    `statutes:${tab}`,
    (signal) => repo.listStatutes(signal),
    tab === "statutes",
  );

  // --- Courts ---
  const [courtForum, setCourtForum] = useState<string>("all");
  const [courtProfile, setCourtProfile] = useState<CourtProfile | null>(null);
  const [loadingCourt, setLoadingCourt] = useState(false);
  const courts = useResource(
    `courts:${tab}:${courtForum}`,
    (signal) => repo.listCourts(courtForum === "all" ? undefined : courtForum, signal),
    tab === "courts",
  );

  const openAuthority = async (id: string) => {
    setAuthorityId(id);
    setLoadingAuthority(true);
    setAuthorityError(null);
    setAuthorityDoc(null);
    setAuthorityTreat(null);
    try {
      const [doc, treat] = await Promise.all([
        repo.authorityDocument(id),
        repo.authorityTreatments(id).catch(() => null),
      ]);
      setAuthorityDoc(doc);
      setAuthorityTreat(treat);
    } catch (err) {
      setAuthorityError(readFailure(err).message);
    } finally {
      setLoadingAuthority(false);
    }
  };

  useEffect(() => {
    if (initialAuthorityId) {
      openAuthority(initialAuthorityId);
    }
  }, [initialAuthorityId]);

  // Poll queued/running research answer safely
  useEffect(() => {
    if (!activeAnswer || !["queued", "running"].includes(activeAnswer.status)) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const next = await repo.getResearchAnswer(activeAnswer.id, ctrl.signal);
        if (!ctrl.signal.aborted) setActiveAnswer(next);
      } catch {
        // Keep current status; user can reload manually
      }
    }, 2500);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [activeAnswer, repo]);

  const runSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await repo.searchAuthorities({
        query: q,
        mode: searchMode,
        forum_level: forumFilter === "all" ? null : forumFilter,
      });
      setSearchResults(res.results);
      setSearchTotal(res.total);
      setSearchNotice(res.coverage_notice ?? res.scope_summary);
    } catch (err) {
      setSearchError(readFailure(err).message);
    } finally {
      setSearching(false);
    }
  };

  const submitAnswer = async () => {
    const q = answerQuery.trim();
    if (q.length < 10 || creatingAnswer) return;
    setCreatingAnswer(true);
    setAnswerError(null);
    try {
      const created = await repo.createResearchAnswer(q);
      setActiveAnswer(created);
      setAnswerQuery("");
      answers.reload();
    } catch (err) {
      setAnswerError(readFailure(err).message);
    } finally {
      setCreatingAnswer(false);
    }
  };

  // --- Sub-view: Authority Judgment Reader ---
  if (authorityId) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="Back to research"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => {
            setAuthorityId(null);
            setAuthorityDoc(null);
            setAuthorityTreat(null);
          }}
        />
        {loadingAuthority ? (
          <SkeletonRows count={4} />
        ) : authorityError ? (
          <InlineBanner tone="danger" message={authorityError} />
        ) : authorityDoc ? (
          <>
            <RegisterHeader
              eyebrow={authorityDoc.court_name || formatEnumLabel(authorityDoc.forum_level)}
              title={authorityDoc.title}
              subtitle={[
                authorityDoc.neutral_citation,
                authorityDoc.case_reference,
                authorityDoc.decision_date ? formatShortDate(authorityDoc.decision_date) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            {authorityTreat ? (
              <InlineBanner
                tone={authorityTreat.has_adverse_treatment ? "danger" : "success"}
                title={
                  authorityTreat.signal_label ??
                  (authorityTreat.has_adverse_treatment
                    ? `Adverse judicial treatment (${authorityTreat.adverse_count})`
                    : "No adverse treatment recorded")
                }
                message={`${authorityTreat.total_incoming} incoming citation${authorityTreat.total_incoming === 1 ? "" : "s"} analyzed in corpus.`}
              />
            ) : null}
            {authorityDoc.text_quality_warning ? (
              <InlineBanner tone="warning" message={authorityDoc.text_quality_warning} />
            ) : null}
            {authorityDoc.summary ? (
              <SurfaceCard accentColor={colors.accent}>
                <Text style={styles.sectionLabel}>Summary</Text>
                <Text selectable style={styles.body}>
                  {authorityDoc.summary}
                </Text>
              </SurfaceCard>
            ) : null}
            {authorityDoc.sections_cited.length > 0 ? (
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Provisions cited</Text>
                <Text selectable style={styles.muted}>
                  {authorityDoc.sections_cited.join(" · ")}
                </Text>
              </SurfaceCard>
            ) : null}
            {authorityDoc.pages.length > 0 ? (
              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Judgment text"
                  count={`${authorityDoc.pages.length} ${authorityDoc.pages.length === 1 ? "part" : "parts"}`}
                  icon="document-text-outline"
                />
                {authorityDoc.pages.slice(0, 20).map((pg, idx) => (
                  <SurfaceCard key={idx}>
                    {pg.page_number !== null ? (
                      <Text style={styles.mono}>Page {pg.page_number}</Text>
                    ) : null}
                    <Text selectable style={styles.body}>
                      {pg.text}
                    </Text>
                  </SurfaceCard>
                ))}
              </View>
            ) : (
              <InlineBanner
                tone="info"
                message={
                  authorityDoc.text_withheld_reason ||
                  "Full judgment text is not stored inline for this authority."
                }
              />
            )}
          </>
        ) : null}
      </ScrollView>
    );
  }

  // --- Sub-view: Statute Section Reader ---
  if (sectionDetail) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label={`Back to ${sectionDetail.statute_short_name}`}
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSectionDetail(null)}
        />
        <RegisterHeader
          eyebrow={sectionDetail.statute_short_name}
          title={`Section ${sectionDetail.section_number}${sectionDetail.section_label ? ` — ${sectionDetail.section_label}` : ""}`}
          subtitle={sectionDetail.statute_long_name}
        />
        <View style={styles.row}>
          <StatusMarker status={sectionDetail.legal_status} />
          {sectionDetail.verification_status ? (
            <StatusMarker status={sectionDetail.verification_status} />
          ) : null}
        </View>
        <SurfaceCard accentColor={colors.info}>
          <Text selectable style={styles.body}>
            {sectionDetail.section_text || "Section text is not recorded in the local catalog."}
          </Text>
        </SurfaceCard>
        {sectionDetail.source_reference ? (
          <Text style={styles.label}>Source: {sectionDetail.source_reference}</Text>
        ) : null}
      </ScrollView>
    );
  }

  // --- Sub-view: Selected Statute Sections List ---
  if (selectedStatute) {
    const filteredSections = selectedStatute.sections.filter((s) => {
      const q = sectionFilter.trim().toLowerCase();
      if (!q) return true;
      return (
        s.section_number.toLowerCase().includes(q) ||
        (s.section_label ?? "").toLowerCase().includes(q)
      );
    });
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="All bare acts"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => {
            setSelectedStatute(null);
            setSectionFilter("");
          }}
        />
        <RegisterHeader
          eyebrow="Bare Act"
          title={selectedStatute.short_name}
          subtitle={selectedStatute.long_name}
        />
        <SearchBar
          value={sectionFilter}
          onChangeText={setSectionFilter}
          onClear={() => setSectionFilter("")}
          placeholder="Filter by section number or heading..."
        />
        {loadingStatute ? (
          <SkeletonRows count={4} />
        ) : (
          <View style={{ gap: 8 }}>
            <SectionRule title="Sections" count={filteredSections.length} icon="book-outline" />
            {filteredSections.slice(0, 100).map((sec) => (
              <SurfaceCard
                key={sec.id}
                accentColor={colors.info}
                padding={12}
                onPress={async () => {
                  setLoadingStatute(true);
                  try {
                    const detail = await repo.statuteSectionDetail(
                      selectedStatute.id,
                      sec.section_number,
                    );
                    setSectionDetail(detail);
                  } finally {
                    setLoadingStatute(false);
                  }
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <Text style={[styles.mono, { color: colors.info, fontWeight: "700" }]}>
                    Section {sec.section_number}
                  </Text>
                  <StatusMarker status={sec.legal_status} />
                </View>
                {sec.section_label ? (
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {sec.section_label}
                  </Text>
                ) : null}
              </SurfaceCard>
            ))}
          </View>
        )}
      </ScrollView>
    );
  }

  // --- Sub-view: Court Profile ---
  if (courtProfile) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="All courts"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setCourtProfile(null)}
        />
        <RegisterHeader
          eyebrow={formatEnumLabel(courtProfile.court.forum_level)}
          title={courtProfile.court.name}
          subtitle={[courtProfile.court.jurisdiction, courtProfile.court.seat_city]
            .filter(Boolean)
            .join(" · ")}
        />
        <CounterStrip
          items={[
            { key: "matters", label: "Your matters", value: courtProfile.portfolio_matter_count, tone: "info" },
            { key: "authorities", label: "Judgments", value: courtProfile.authority_document_count, tone: "accent" },
            { key: "judges", label: "Judges", value: courtProfile.judges.length },
          ]}
        />
        {courtProfile.recent_authorities.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Recent judgments" count={courtProfile.recent_authorities.length} icon="library-outline" />
            {courtProfile.recent_authorities.map((a) => (
              <SurfaceCard
                key={a.id}
                accentColor={colors.accent}
                onPress={() => openAuthority(a.id)}
                padding={12}
              >
                <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                  {a.title}
                </Text>
                <Text style={styles.mono}>
                  {[a.neutral_citation, a.decision_date ? formatShortDate(a.decision_date) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </SurfaceCard>
            ))}
          </View>
        ) : null}
        {courtProfile.judges.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Judges" count={courtProfile.judges.length} icon="people-outline" />
            {courtProfile.judges.slice(0, 40).map((j) => (
              <SurfaceCard key={j.id} padding={11}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ color: colors.ink, fontSize: 14, fontWeight: "700" }}>
                    {j.name}
                  </Text>
                  {j.status ? <StatusMarker status={j.status} /> : null}
                </View>
              </SurfaceCard>
            ))}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  // --- Sub-view: Active AI Research Answer Detail ---
  if (activeAnswer) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="Back to answers"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setActiveAnswer(null)}
        />
        <RegisterHeader
          eyebrow="Grounded Research Memo"
          title={activeAnswer.query}
          subtitle={formatShortDate(activeAnswer.created_at)}
        />
        <View style={styles.row}>
          <StatusMarker status={activeAnswer.status} />
          {["queued", "running"].includes(activeAnswer.status) ? (
            <ActionChip
              label="Refresh status"
              icon="refresh-outline"
              variant="outline"
              onPress={async () => {
                try {
                  setActiveAnswer(await repo.getResearchAnswer(activeAnswer.id));
                } catch {}
              }}
            />
          ) : null}
        </View>
        <InlineBanner
          tone="accent"
          message={
            activeAnswer.disclaimer ||
            "AI-synthesized legal research requires lawyer verification against primary sources before filing or advising."
          }
        />
        {["queued", "running"].includes(activeAnswer.status) ? (
          <SkeletonRows count={3} />
        ) : null}
        {activeAnswer.message ? (
          <InlineBanner tone="warning" message={activeAnswer.message} />
        ) : null}
        {activeAnswer.short_answer ? (
          <SurfaceCard accentColor={colors.brand}>
            <Text style={styles.sectionLabel}>Short answer</Text>
            <Text selectable style={styles.body}>
              {activeAnswer.short_answer}
            </Text>
          </SurfaceCard>
        ) : null}
        {activeAnswer.key_points.length > 0 ? (
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Key points</Text>
            {activeAnswer.key_points.map((pt, idx) => (
              <Text key={idx} selectable style={styles.body}>
                • {pt}
              </Text>
            ))}
          </SurfaceCard>
        ) : null}
        {activeAnswer.sections.map((sec, idx) => (
          <SurfaceCard key={idx}>
            <Text style={styles.heading}>{sec.heading}</Text>
            <Text selectable style={styles.body}>
              {sec.body}
            </Text>
          </SurfaceCard>
        ))}
        {activeAnswer.authorities.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Cited authorities" count={activeAnswer.authorities.length} icon="library-outline" />
            {activeAnswer.authorities.map((a, idx) => (
              <SurfaceCard key={idx} accentColor={colors.accent} padding={12}>
                <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                  {a.title}
                </Text>
                {a.citation ? <Text style={styles.mono}>{a.citation}</Text> : null}
                {a.note ? <Text style={styles.muted}>{a.note}</Text> : null}
              </SurfaceCard>
            ))}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "answers" && answers.resource.state === "loading") ||
            (tab === "statutes" && statutes.resource.state === "loading") ||
            (tab === "courts" && courts.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "answers") answers.reload();
            if (tab === "statutes") statutes.reload();
            if (tab === "courts") courts.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-research"
        eyebrow="Legal Reference"
        title="Legal Research"
        subtitle="CaseOps legal corpus, grounded AI memos, bare acts, and Indian courts."
      />

      <HorizontalTabStrip
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "search", label: "Corpus Search", testID: "research-tab-search" },
          { value: "answers", label: "AI Answers", testID: "research-tab-answers" },
          { value: "statutes", label: "Bare Acts", testID: "research-tab-statutes" },
          { value: "courts", label: "Courts", testID: "research-tab-courts" },
        ]}
      />

      {tab === "search" ? (
        <View style={{ gap: 12 }}>
          <SearchBar
            testID="research-search-input"
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmit={runSearch}
            onClear={() => {
              setSearchQuery("");
              setSearchResults(null);
            }}
            placeholder="Search case law, propositions, citations, or sections..."
          />
          <FilterChipRow
            value={searchMode}
            onChange={setSearchMode}
            options={[
              { value: "keyword", label: "Keyword" },
              { value: "contextual", label: "Contextual" },
              { value: "exact_citation", label: "Citation" },
              { value: "act_section", label: "Act / Section" },
            ]}
          />
          <FilterChipRow
            value={forumFilter}
            onChange={setForumFilter}
            options={[
              { value: "all", label: "All courts" },
              { value: "supreme_court", label: "Supreme Court" },
              { value: "high_court", label: "High Courts" },
              { value: "tribunal", label: "Tribunals" },
            ]}
          />
          {searchError ? <InlineBanner tone="danger" message={searchError} /> : null}
          {searchNotice ? <InlineBanner tone="info" message={searchNotice} /> : null}
          {searching ? (
            <SkeletonRows count={4} />
          ) : searchResults === null ? (
            <Empty
              icon="library-outline"
              title="Search verified judgments"
              message="Enter a legal proposition, party name, neutral citation, or statutory provision to search CaseOps's indexed Indian court corpus."
            />
          ) : searchResults.length === 0 ? (
            <Empty
              icon="search-outline"
              title="No matching authorities"
              message="Try broader terms, switch to Contextual mode, or clear the court filter."
            />
          ) : (
            <View style={{ gap: 10 }}>
              <SectionRule title="Authorities" count={searchTotal} icon="library-outline" />
              {searchResults.map((res) => (
                <SurfaceCard
                  key={res.authority_document_id}
                  accentColor={res.adverse_count > 0 ? colors.danger : colors.accent}
                  onPress={() => openAuthority(res.authority_document_id)}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text style={[styles.sectionLabel, { color: colors.accent, flex: 1 }]}>
                      {res.court_name}
                    </Text>
                    {res.signal_label ? (
                      <StatusMarker
                        status={res.adverse_count > 0 ? "rejected" : "verified"}
                        label={res.signal_label}
                      />
                    ) : null}
                  </View>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {res.title}
                  </Text>
                  <Text style={styles.mono}>
                    {[
                      res.neutral_citation,
                      res.case_reference,
                      res.decision_date ? formatShortDate(res.decision_date) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {res.snippet || res.summary ? (
                    <Text numberOfLines={3} style={styles.muted}>
                      {res.snippet || res.summary}
                    </Text>
                  ) : null}
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      ) : tab === "answers" ? (
        <View style={{ gap: 12 }}>
          <SurfaceCard accentColor={colors.brand}>
            <Text style={styles.fieldLabel}>Ask a legal research question</Text>
            <TextInput
              value={answerQuery}
              onChangeText={setAnswerQuery}
              placeholder="e.g., Limitation period for filing an application under Section 34 of the Arbitration and Conciliation Act..."
              placeholderTextColor={colors.muted}
              multiline
              style={[styles.field, { minHeight: 84, textAlignVertical: "top" }]}
            />
            {answerError ? <InlineBanner tone="danger" message={answerError} /> : null}
            <ActionChip
              label={creatingAnswer ? "Preparing memo..." : "Generate grounded answer"}
              icon="sparkles-outline"
              variant="primary"
              disabled={creatingAnswer || answerQuery.trim().length < 10}
              onPress={submitAnswer}
            />
          </SurfaceCard>
          {answers.resource.state === "loading" ? (
            <SkeletonRows count={3} />
          ) : answers.resource.state === "error" ? (
            <InlineBanner tone="danger" message={answers.resource.error.message} />
          ) : answers.resource.data.length === 0 ? (
            <Empty
              icon="document-text-outline"
              title="No research memos yet"
              message="Submit a legal question above (at least 10 characters) to synthesize a citation-backed research memo."
            />
          ) : (
            <View style={{ gap: 8 }}>
              <SectionRule title="Recent research answers" count={answers.resource.data.length} icon="document-text-outline" />
              {answers.resource.data.map((item) => (
                <SurfaceCard
                  key={item.id}
                  accentColor={colors.brand}
                  onPress={async () => {
                    try {
                      setActiveAnswer(await repo.getResearchAnswer(item.id));
                    } catch (err) {
                      setAnswerError(readFailure(err).message);
                    }
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text style={styles.mono}>{formatShortDate(item.created_at)}</Text>
                    <StatusMarker status={item.status} />
                  </View>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {item.query}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      ) : tab === "statutes" ? (
        <View style={{ gap: 12 }}>
          <SearchBar
            value={statuteFilter}
            onChangeText={setStatuteFilter}
            onClear={() => setStatuteFilter("")}
            placeholder="Filter bare acts by short or full name..."
          />
          {statutes.resource.state === "loading" || loadingStatute ? (
            <SkeletonRows count={4} />
          ) : statutes.resource.state === "error" ? (
            <InlineBanner tone="danger" message={statutes.resource.error.message} />
          ) : (
            (() => {
              const q = statuteFilter.trim().toLowerCase();
              const list = statutes.resource.data.statutes.filter(
                (s) =>
                  !q ||
                  s.short_name.toLowerCase().includes(q) ||
                  s.long_name.toLowerCase().includes(q),
              );
              return list.length === 0 ? (
                <Empty
                  icon="book-outline"
                  title="No matching bare acts"
                  message="Clear or broaden your filter to view available statutes."
                />
              ) : (
                <View style={{ gap: 8 }}>
                  <SectionRule
                    title="Bare acts catalog"
                    count={list.length}
                    icon="book-outline"
                  />
                  {list.map((st) => (
                    <SurfaceCard
                      key={st.id}
                      accentColor={colors.info}
                      onPress={async () => {
                        setLoadingStatute(true);
                        try {
                          const data = await repo.statuteSections(st.id);
                          setSelectedStatute({ id: st.id, ...data });
                        } finally {
                          setLoadingStatute(false);
                        }
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                        <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                          {st.short_name}
                        </Text>
                        <StatusMarker status={st.legal_status} />
                      </View>
                      <Text style={styles.muted}>{st.long_name}</Text>
                      <Text style={styles.mono}>
                        {[
                          st.enacted_year ? `Enacted ${st.enacted_year}` : null,
                          `${st.section_count} verified sections`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </SurfaceCard>
                  ))}
                </View>
              );
            })()
          )}
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <FilterChipRow
            value={courtForum}
            onChange={setCourtForum}
            options={[
              { value: "all", label: "All" },
              { value: "supreme_court", label: "Supreme Court" },
              { value: "high_court", label: "High Courts" },
              { value: "tribunal", label: "Tribunals" },
              { value: "lower_court", label: "District" },
            ]}
          />
          {courts.resource.state === "loading" || loadingCourt ? (
            <SkeletonRows count={4} />
          ) : courts.resource.state === "error" ? (
            <InlineBanner tone="danger" message={courts.resource.error.message} />
          ) : courts.resource.data.length === 0 ? (
            <Empty
              icon="business-outline"
              title="No courts listed"
              message="Switch the forum filter to browse other Indian courts."
            />
          ) : (
            <View style={{ gap: 8 }}>
              <SectionRule title="Indian courts" count={courts.resource.data.length} icon="business-outline" />
              {courts.resource.data.map((c) => (
                <SurfaceCard
                  key={c.id}
                  accentColor={colors.inkSecondary}
                  onPress={async () => {
                    setLoadingCourt(true);
                    try {
                      setCourtProfile(await repo.courtProfile(c.id));
                    } finally {
                      setLoadingCourt(false);
                    }
                  }}
                >
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {c.name}
                  </Text>
                  <Text style={styles.muted}>
                    {[formatEnumLabel(c.forum_level), c.jurisdiction, c.seat_city]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}
