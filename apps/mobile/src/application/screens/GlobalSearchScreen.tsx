import React, { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import {
  ChamberIcon,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  type IconName,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles } from "../../components/theme";
import { readFailure } from "../../domain/repository";
import type {
  GlobalSearchResults,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";

function searchErrorMessage(err: unknown): string {
  if (
    err &&
    typeof err === "object" &&
    "detail" in err &&
    typeof (err as { detail?: unknown }).detail === "string" &&
    (err as { detail: string }).detail.trim()
  ) {
    return (err as { detail: string }).detail.trim();
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return (
    readFailure(err).message ||
    "Could not complete workspace search. Try again."
  );
}

export type GlobalSearchAction =
  | { type: "new-matter" }
  | { type: "assistant" }
  | { type: "research" }
  | { type: "cause-list" }
  | { type: "notices" }
  | { type: "intake" };

export function GlobalSearchScreen({
  parity,
  canCreateMatter = true,
  onOpenMatter,
  onOpenClient,
  onOpenContract,
  onOpenNotice,
  onOpenAuthority,
  onQuickAction,
}: {
  parity: WorkspaceParityRepository;
  canCreateMatter?: boolean;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
  onOpenClient: (clientId: string) => void;
  onOpenContract: (contractId: string) => void;
  onOpenNotice: (noticeId: string) => void;
  onOpenAuthority: (authorityId: string) => void;
  onQuickAction: (action: GlobalSearchAction) => void;
}) {
  const [query, setQuery] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GlobalSearchResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      controllerRef.current?.abort();
      setLoading(false);
      setResults(null);
      setError(null);
      return;
    }
    const timer = setTimeout(() => {
      controllerRef.current?.abort();
      const ctrl = new AbortController();
      controllerRef.current = ctrl;
      setLoading(true);
      setError(null);
      parity
        .globalSearch(trimmed, ctrl.signal)
        .then((data) => {
          if (!ctrl.signal.aborted) {
            setResults(data);
            setLoading(false);
          }
        })
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted) {
            setError(searchErrorMessage(err));
            setLoading(false);
          }
        });
    }, 220);
    return () => {
      clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [query, parity, retryNonce]);

  const allQuickActions: {
    key: string;
    label: string;
    subtitle: string;
    icon: IconName;
    accent: string;
    action: GlobalSearchAction;
    visible?: boolean;
  }[] = [
    {
      key: "assistant",
      label: "Ask",
      subtitle: "Grounded AI Q&A over your matters & files",
      icon: "chatbubbles-outline",
      accent: colors.brand,
      action: { type: "assistant" },
    },
    {
      key: "research",
      label: "Research",
      subtitle: "Search judgments, bare acts & AI memos",
      icon: "library-outline",
      accent: colors.brand,
      action: { type: "research" },
    },
    {
      key: "cause-list",
      label: "Today's Cause List",
      subtitle: "Date-wise hearings across courts",
      icon: "list-outline",
      accent: colors.info,
      action: { type: "cause-list" },
    },
    {
      key: "new-matter",
      label: "New Matter",
      subtitle: "Open a new matter in the register",
      icon: "add-circle-outline",
      accent: colors.success,
      action: { type: "new-matter" },
      visible: canCreateMatter,
    },
    {
      key: "notices",
      label: "Notices",
      subtitle: "Received & sent notices with reply deadlines",
      icon: "mail-unread-outline",
      accent: colors.warning,
      action: { type: "notices" },
    },
    {
      key: "intake",
      label: "Legal Intake",
      subtitle: "Triage incoming requests & promote to matters",
      icon: "file-tray-full-outline",
      accent: colors.brand,
      action: { type: "intake" },
    },
  ];
  const quickActions = allQuickActions.filter((a) => a.visible !== false);

  const totalHits = results
    ? results.matters.length +
      results.clients.length +
      results.contracts.length +
      results.notices.length +
      results.authorities.length
    : 0;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-global-search"
        eyebrow="Workspace command"
        title="Search"
        subtitle="Find matters, clients, contracts, notices, and legal authorities."
      />
      <SearchBar
        testID="global-search-input"
        value={query}
        onChangeText={setQuery}
        onClear={() => setQuery("")}
        placeholder="Type at least 2 characters..."
        autoFocus
      />

      {query.trim().length < 2 ? (
        <View style={{ gap: 10 }}>
          <SectionRule title="Quick jumps" icon="flash-outline" />
          <View style={{ gap: 8 }}>
            {quickActions.map((item) => (
              <SurfaceCard
                key={item.key}
                onPress={() => onQuickAction(item.action)}
                padding={13}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: radii.md,
                      backgroundColor: colors.surfaceMuted,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <ChamberIcon name={item.icon} size={18} color={item.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
                      {item.label}
                    </Text>
                    <Text style={styles.muted}>{item.subtitle}</Text>
                  </View>
                  <ChamberIcon name="chevron-forward" size={17} color={colors.muted} />
                </View>
              </SurfaceCard>
            ))}
          </View>
        </View>
      ) : loading ? (
        <SkeletonRows count={4} />
      ) : error ? (
        <InlineBanner
          testID="global-search-error"
          tone="danger"
          message={error}
          actionLabel="Retry"
          onAction={() => setRetryNonce((n) => n + 1)}
        />
      ) : results && totalHits === 0 ? (
        <Empty
          icon="search-outline"
          title="No matches found"
          message={`Nothing in your permitted workspace matched "${query.trim()}". Try a matter code, party name, notice subject, or case citation.`}
        />
      ) : results ? (
        <View style={{ gap: 14 }}>
          {results.matters.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule title="Matters" count={results.matters.length} icon="briefcase-outline" />
              {results.matters.map((m) => (
                <SurfaceCard
                  key={m.id}
                  accentColor={colors.brand}
                  onPress={() => onOpenMatter(m)}
                  padding={12}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.mono, { color: colors.brand, fontFamily: fonts.sansBold, flex: 1, minWidth: 0 }]}>
                      {m.matter_code}
                    </Text>
                    <StatusMarker status={m.status} />
                  </View>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                    {m.title}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          ) : null}

          {results.clients.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule title="Clients" count={results.clients.length} icon="people-outline" />
              {results.clients.map((c) => (
                <SurfaceCard
                  key={c.id}
                  accentColor={colors.info}
                  onPress={() => onOpenClient(c.id)}
                  padding={12}
                >
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                    {c.name}
                  </Text>
                  <Text style={styles.muted}>
                    {[formatEnumLabel(c.client_type), c.city].filter(Boolean).join(" · ")}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          ) : null}

          {results.notices.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule title="Notices" count={results.notices.length} icon="mail-unread-outline" />
              {results.notices.map((n) => (
                <SurfaceCard
                  key={n.id}
                  accentColor={colors.warning}
                  onPress={() => onOpenNotice(n.id)}
                  padding={12}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.sectionLabel, { color: colors.warning, flex: 1, minWidth: 0 }]}>
                      {formatEnumLabel(n.direction)}
                    </Text>
                    <StatusMarker status={n.status} />
                  </View>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                    {n.subject}
                  </Text>
                  {n.reply_due_on ? (
                    <Text style={styles.mono}>Reply due {formatShortDate(n.reply_due_on)}</Text>
                  ) : null}
                </SurfaceCard>
              ))}
            </View>
          ) : null}

          {results.contracts.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule title="Contracts" count={results.contracts.length} icon="document-text-outline" />
              {results.contracts.map((c) => (
                <SurfaceCard
                  key={c.id}
                  accentColor={colors.success}
                  onPress={() => onOpenContract(c.id)}
                  padding={12}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.mono, { fontFamily: fonts.sansBold, flex: 1, minWidth: 0 }]}>{c.contract_code}</Text>
                    <StatusMarker status={c.status} />
                  </View>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                    {c.title}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          ) : null}

          {results.authorities.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule title="Legal Authorities" count={results.authorities.length} icon="library-outline" />
              {results.authorities.map((a) => (
                <SurfaceCard
                  key={a.id}
                  accentColor={colors.brand}
                  onPress={() => onOpenAuthority(a.id)}
                  padding={12}
                >
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 16 }}>
                    {a.title}
                  </Text>
                  <Text style={styles.muted}>
                    {[a.court_name, a.neutral_citation, a.decision_date ? formatShortDate(a.decision_date) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}
