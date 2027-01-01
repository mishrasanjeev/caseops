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
  | { type: "statutes" }
  | { type: "pit-statutes" }
  | { type: "brief-analyzer" }
  | { type: "litigation-analytics" }
  | { type: "cause-list" }
  | { type: "case-tracking" }
  | { type: "litigant-lookup" }
  | { type: "court-cards" }
  | { type: "related-matters" }
  | { type: "active-alerts" }
  | { type: "notices" }
  | { type: "intake" }
  | { type: "clients" }
  | { type: "contracts" }
  | { type: "outside-counsel" }
  | { type: "vaults" }
  | { type: "knowledge" }
  | { type: "agentic-workflows" }
  | { type: "shared-spaces" }
  | { type: "matters" }
  | { type: "calendar" }
  | { type: "work" }
  | { type: "bulk-matter-import" }
  | { type: "bulk-matter-update" }
  | { type: "admin-hub" }
  | { type: "notification-prefs" }
  | { type: "product-guide" }
  | {
      type: "ip-hub";
      initialTab?:
        | "portfolio"
        | "renewals"
        | "docket"
        | "patents"
        | "watch"
        | "foreign_associates"
        | "madrid"
        | "post_registration"
        | "registry"
        | "client_portal";
    };

type WorkspaceModuleEntry = {
  key: string;
  label: string;
  group: string;
  subtitle: string;
  keywords: string[];
  icon: IconName;
  accent: string;
  action: GlobalSearchAction;
  requiredAnyCap?: string[];
  visible?: boolean;
};

function hasAnyCap(capabilities: string[] | undefined, required?: string[]): boolean {
  if (!required || required.length === 0) return true;
  if (!capabilities) return true;
  return required.some((c) => capabilities.includes(c));
}

export function GlobalSearchScreen({
  parity,
  canCreateMatter = true,
  capabilities,
  onOpenMatter,
  onOpenClient,
  onOpenContract,
  onOpenNotice,
  onOpenAuthority,
  onQuickAction,
}: {
  parity: WorkspaceParityRepository;
  canCreateMatter?: boolean;
  capabilities?: string[];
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

  const moduleCatalog: WorkspaceModuleEntry[] = [
    {
      key: "matters",
      label: "Matters Register",
      group: "Litigation",
      subtitle: "All litigation & advisory matters, hearings, tasks, files",
      keywords: ["matters", "cases", "litigation", "docket", "files", "register"],
      icon: "briefcase-outline",
      accent: colors.brand,
      action: { type: "matters" },
    },
    {
      key: "new-matter",
      label: "New Matter",
      group: "Litigation",
      subtitle: "Open a new matter in the register with eCourts auto-fill",
      keywords: ["new matter", "create matter", "add case", "ecourts"],
      icon: "add-circle-outline",
      accent: colors.success,
      action: { type: "new-matter" },
      visible: canCreateMatter,
    },
    {
      key: "cause-list",
      label: "Cause List",
      group: "Court Ops",
      subtitle: "Date-wise hearings across courts with PDF export & official sync",
      keywords: ["cause list", "causelist", "board", "hearings", "pdf", "item number", "court room"],
      icon: "list-outline",
      accent: colors.info,
      action: { type: "cause-list" },
    },
    {
      key: "case-tracking",
      label: "Case Tracking (eCourts)",
      group: "Court Ops",
      subtitle: "Live eCourts India tracking, CNR bookmarks, and order sync",
      keywords: ["case tracking", "ecourts", "cnr", "court orders", "bookmarks"],
      icon: "pulse-outline",
      accent: colors.brand,
      action: { type: "case-tracking" },
    },
    {
      key: "litigant-lookup",
      label: "Litigant & Company Search",
      group: "Court Ops",
      subtitle: "Search Indian court cases by party, company, CIN, or CNR",
      keywords: ["litigant", "company litigation", "party search", "cin", "court lookup"],
      icon: "business-outline",
      accent: colors.info,
      action: { type: "litigant-lookup" },
    },
    {
      key: "court-cards",
      label: "Court Monitoring Cards",
      group: "Court Ops",
      subtitle: "Court-wise pending, intake, and disposed matter dashboards",
      keywords: ["court cards", "court monitoring", "high court", "supreme court", "tribunal"],
      icon: "layers-outline",
      accent: colors.brand,
      action: { type: "court-cards" },
    },
    {
      key: "related-matters",
      label: "Related Matters Search",
      group: "Court Ops",
      subtitle: "Find connected proceedings by party, advocate, court, or CNR",
      keywords: ["related matters", "connected cases", "advocate search"],
      icon: "git-branch-outline",
      accent: colors.brand,
      action: { type: "related-matters" },
    },
    {
      key: "active-alerts",
      label: "Active Alerts & Party Watch",
      group: "Court Ops",
      subtitle: "Court alerts, deadline escalations, and party watch rules",
      keywords: ["alerts", "active alerts", "party watch", "warnings"],
      icon: "alert-circle-outline",
      accent: colors.warning,
      action: { type: "active-alerts" },
    },
    {
      key: "calendar",
      label: "Calendar & Hearings",
      group: "Practice Ops",
      subtitle: "Schedule of hearings, deadlines, and statutory reminders",
      keywords: ["calendar", "schedule", "hearings", "dates", "deadlines"],
      icon: "calendar-outline",
      accent: colors.info,
      action: { type: "calendar" },
    },
    {
      key: "work",
      label: "Tasks & Draft Queue",
      group: "Practice Ops",
      subtitle: "Assigned tasks, drafting queue, and pending reviews",
      keywords: ["work", "tasks", "drafts", "todo", "queue"],
      icon: "checkbox-outline",
      accent: colors.brand,
      action: { type: "work" },
    },
    {
      key: "clients",
      label: "Clients Directory",
      group: "Practice Ops",
      subtitle: "Client profiles, contacts, KYC, and linked matters",
      keywords: ["clients", "contacts", "kyc", "directory"],
      icon: "people-outline",
      accent: colors.info,
      action: { type: "clients" },
    },
    {
      key: "notices",
      label: "Legal Notices",
      group: "Practice Ops",
      subtitle: "Received & sent notices with reply deadlines and attachments",
      keywords: ["notices", "legal notice", "reply due", "demand notice"],
      icon: "mail-unread-outline",
      accent: colors.warning,
      action: { type: "notices" },
    },
    {
      key: "intake",
      label: "Legal Intake",
      group: "Practice Ops",
      subtitle: "Triage incoming requests & promote to matters",
      keywords: ["intake", "triage", "requests", "new inquiry"],
      icon: "file-tray-full-outline",
      accent: colors.brand,
      action: { type: "intake" },
    },
    {
      key: "contracts",
      label: "Contracts & Playbook AI",
      group: "Contracts & IP",
      subtitle: "Contract repository, AI clause extraction, obligations, and playbooks",
      keywords: ["contracts", "clauses", "obligations", "playbook", "redline", "msa", "nda"],
      icon: "document-text-outline",
      accent: colors.success,
      action: { type: "contracts" },
    },
    {
      key: "outside-counsel",
      label: "Outside Counsel & Spend",
      group: "Practice Ops",
      subtitle: "Empanelled advocates, active/archived panel, assignments, and spend",
      keywords: ["outside counsel", "advocate", "empanelled", "panel", "spend", "fee"],
      icon: "person-add-outline",
      accent: colors.brand,
      action: { type: "outside-counsel" },
    },
    {
      key: "ip-portfolio",
      label: "IP Portfolio (Trademarks)",
      group: "IP Suite",
      subtitle: "Trademark portfolio, dockets, classes, and status overview",
      keywords: ["ip", "trademark", "trademarks", "portfolio", "brand", "nice class"],
      icon: "ribbon-outline",
      accent: colors.brand,
      action: { type: "ip-hub", initialTab: "portfolio" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-renewals",
      label: "IP Renewals Tracker",
      group: "IP Suite",
      subtitle: "Upcoming trademark and patent renewals, grace windows, and action dates",
      keywords: ["ip renewals", "renewal", "grace period", "trademark renewal"],
      icon: "refresh-outline",
      accent: colors.warning,
      action: { type: "ip-hub", initialTab: "renewals" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-docket",
      label: "IP Daily Docket & Deadlines",
      group: "IP Suite",
      subtitle: "Counsel queues, escalations, and IP statutory deadlines",
      keywords: ["ip docket", "ip deadlines", "daily docket", "escalations"],
      icon: "alarm-outline",
      accent: colors.danger,
      action: { type: "ip-hub", initialTab: "docket" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-patents",
      label: "IP Patents & Prosecution",
      group: "IP Suite",
      subtitle: "Patent families, applications, office actions, and proceedings",
      keywords: ["patents", "patent family", "prosecution", "fer", "pct"],
      icon: "bulb-outline",
      accent: colors.brand,
      action: { type: "ip-hub", initialTab: "patents" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-watch",
      label: "IP Journal Watch",
      group: "IP Suite",
      subtitle: "Trademark journal monitoring, watch hits, and opposition triage",
      keywords: ["watch", "journal watch", "trademark journal", "opposition"],
      icon: "eye-outline",
      accent: colors.info,
      action: { type: "ip-hub", initialTab: "watch" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-foreign-associates",
      label: "IP Foreign Associates",
      group: "IP Suite",
      subtitle: "Overseas counsel instructions, filings, estimates, and reminders",
      keywords: ["foreign associates", "overseas counsel", "international filing", "associate instruction"],
      icon: "globe-outline",
      accent: colors.brand,
      action: { type: "ip-hub", initialTab: "foreign_associates" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-madrid",
      label: "IP Madrid & Merged Families",
      group: "IP Suite",
      subtitle: "WIPO Madrid registrations, designations, and mark/client family groups",
      keywords: ["madrid", "wipo", "international registration", "merged portfolio", "families"],
      icon: "globe-outline",
      accent: colors.info,
      action: { type: "ip-hub", initialTab: "madrid" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-post-registration",
      label: "IP Post-Registration (Recordals)",
      group: "IP Suite",
      subtitle: "Assignments, licences, registered users, and proprietor changes",
      keywords: ["post registration", "recordals", "assignment", "licence", "registered user", "tm-p"],
      icon: "document-attach-outline",
      accent: colors.brand,
      action: { type: "ip-hub", initialTab: "post_registration" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-registry",
      label: "IP Registry Reconciliation & Official Search",
      group: "IP Suite",
      subtitle: "IP India registry links, status diffs, and All-India official IP search",
      keywords: ["registry", "reconciliation", "ip india", "official search", "cgpdtm", "gi"],
      icon: "git-compare-outline",
      accent: colors.success,
      action: { type: "ip-hub", initialTab: "registry" },
      requiredAnyCap: ["ip:read"],
    },
    {
      key: "ip-client-portal",
      label: "IP Client Portal",
      group: "IP Suite",
      subtitle: "Manage client portal grants, shared documents, and client instructions",
      keywords: ["ip portal", "client portal", "portal grants", "client instructions"],
      icon: "lock-closed-outline",
      accent: colors.brand,
      action: { type: "ip-hub", initialTab: "client_portal" },
      requiredAnyCap: ["portal:manage_grants"],
    },
    {
      key: "assistant",
      label: "Ask AI Assistant",
      group: "AI & Research",
      subtitle: "Grounded AI Q&A over your matters, contracts, and files",
      keywords: ["ask", "assistant", "ai", "chat", "copilot"],
      icon: "chatbubbles-outline",
      accent: colors.brand,
      action: { type: "assistant" },
    },
    {
      key: "research",
      label: "Legal Research",
      group: "AI & Research",
      subtitle: "Search Supreme Court & High Court judgments, citations, and AI memos",
      keywords: ["research", "judgments", "case law", "authorities", "citations", "precedents"],
      icon: "library-outline",
      accent: colors.brand,
      action: { type: "research" },
    },
    {
      key: "statutes",
      label: "Bare Acts & Statutes",
      group: "AI & Research",
      subtitle: "Browse Indian bare acts, BNS/BNSS/BSA mappings, and sections",
      keywords: ["statutes", "bare acts", "bns", "ipc", "crpc", "cpc", "sections"],
      icon: "book-outline",
      accent: colors.brand,
      action: { type: "statutes" },
    },
    {
      key: "pit-statutes",
      label: "Point-in-Time Statutes",
      group: "AI & Research",
      subtitle: "Inspect statutory text as in force on a historical date",
      keywords: ["point in time", "historical statute", "amendments", "as on date"],
      icon: "time-outline",
      accent: colors.info,
      action: { type: "pit-statutes" },
    },
    {
      key: "brief-analyzer",
      label: "Brief Analyzer",
      group: "AI & Research",
      subtitle: "Verify citations, check authorities, and spot counter-arguments",
      keywords: ["brief", "brief analyzer", "citation check", "pleading review"],
      icon: "scan-outline",
      accent: colors.brand,
      action: { type: "brief-analyzer" },
    },
    {
      key: "litigation-analytics",
      label: "Litigation Analytics",
      group: "AI & Research",
      subtitle: "Judge benches, court statistics, and hearing timelines",
      keywords: ["analytics", "litigation analytics", "judges", "courts"],
      icon: "stats-chart-outline",
      accent: colors.info,
      action: { type: "litigation-analytics" },
    },
    {
      key: "vaults",
      label: "Document Vaults",
      group: "Knowledge & Collaboration",
      subtitle: "Bulk document review grids and AI extraction tables",
      keywords: ["vaults", "review table", "due diligence", "bulk review"],
      icon: "folder-open-outline",
      accent: colors.brand,
      action: { type: "vaults" },
    },
    {
      key: "knowledge",
      label: "Knowledge & Clause Bank",
      group: "Knowledge & Collaboration",
      subtitle: "Firm templates, approved clauses, and precedent library",
      keywords: ["knowledge", "clause bank", "precedents", "templates"],
      icon: "bookmarks-outline",
      accent: colors.brand,
      action: { type: "knowledge" },
    },
    {
      key: "agentic-workflows",
      label: "AI Workflows",
      group: "Knowledge & Collaboration",
      subtitle: "Multi-step automated legal research and drafting workflows",
      keywords: ["workflows", "agentic", "automation", "playbooks"],
      icon: "git-branch-outline",
      accent: colors.brand,
      action: { type: "agentic-workflows" },
    },
    {
      key: "shared-spaces",
      label: "Shared Spaces",
      group: "Knowledge & Collaboration",
      subtitle: "Secure external collaboration rooms with clients and counsel",
      keywords: ["shared spaces", "deal room", "collaboration"],
      icon: "share-outline",
      accent: colors.info,
      action: { type: "shared-spaces" },
    },
    {
      key: "bulk-matter-import",
      label: "Bulk Matter Import",
      group: "Bulk Tools",
      subtitle: "Upload spreadsheets to create matters in bulk",
      keywords: ["bulk import", "import matters", "excel", "csv"],
      icon: "cloud-upload-outline",
      accent: colors.brand,
      action: { type: "bulk-matter-import" },
      visible: canCreateMatter,
    },
    {
      key: "bulk-matter-update",
      label: "Bulk Matter Update",
      group: "Bulk Tools",
      subtitle: "Batch update existing matters via CSV/XLSX",
      keywords: ["bulk update", "batch update"],
      icon: "refresh-outline",
      accent: colors.brand,
      action: { type: "bulk-matter-update" },
      visible: canCreateMatter,
    },
    {
      key: "notification-prefs",
      label: "Notification Preferences",
      group: "Settings",
      subtitle: "Configure email, SMS, WhatsApp, and category alert channels",
      keywords: ["notifications", "preferences", "whatsapp", "sms", "email alerts"],
      icon: "notifications-outline",
      accent: colors.brand,
      action: { type: "notification-prefs" },
    },
    {
      key: "admin-hub",
      label: "Admin & Governance",
      group: "Settings",
      subtitle: "Team members, roles, policies, and audit governance",
      keywords: ["admin", "governance", "users", "teams", "roles", "employees"],
      icon: "settings-outline",
      accent: colors.brand,
      action: { type: "admin-hub" },
      requiredAnyCap: ["users:manage", "company:manage", "audit:view", "employees:manage"],
    },
    {
      key: "product-guide",
      label: "Product Guide & Help",
      group: "Settings",
      subtitle: "Feature walkthroughs and workflow guides",
      keywords: ["guide", "help", "documentation", "how to"],
      icon: "information-circle-outline",
      accent: colors.info,
      action: { type: "product-guide" },
    },
  ];

  const permittedModules = moduleCatalog.filter(
    (m) => m.visible !== false && hasAnyCap(capabilities, m.requiredAnyCap),
  );

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const queryTokens = normalizedQuery.split(/\s+/).filter(Boolean);

  const matchedModules =
    trimmedQuery.length >= 2
      ? permittedModules.filter((m) => {
          const haystack = `${m.label} ${m.group} ${m.subtitle} ${m.keywords.join(" ")}`.toLowerCase();
          return queryTokens.every((tok) => haystack.includes(tok));
        })
      : [];

  const quickActions = permittedModules.filter((m) =>
    ["assistant", "research", "cause-list", "new-matter", "notices", "intake"].includes(m.key),
  );

  const entityHits = results
    ? results.matters.length +
      results.clients.length +
      results.contracts.length +
      results.notices.length +
      results.authorities.length
    : 0;
  const totalHits = entityHits + matchedModules.length;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-global-search"
        eyebrow="Workspace command"
        title="Search"
        subtitle="Jump to any module or search matters, clients, contracts, notices, and authorities."
      />
      <SearchBar
        testID="global-search-input"
        value={query}
        onChangeText={setQuery}
        onClear={() => setQuery("")}
        placeholder="Search modules, matters, clients, IP, or citations..."
        autoFocus
      />

      {trimmedQuery.length < 2 ? (
        <View style={{ gap: 10 }}>
          <SectionRule title="Quick jumps" icon="flash-outline" />
          <View style={{ gap: 8 }}>
            {quickActions.map((item) => (
              <SurfaceCard
                key={item.key}
                testID={`global-search-quick-${item.key}`}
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
      ) : (
        <View style={{ gap: 14 }}>
          {matchedModules.length > 0 ? (
            <View style={{ gap: 8 }} testID="global-search-modules-section">
              <SectionRule
                title="Modules & Pages"
                count={matchedModules.length}
                icon="grid-outline"
              />
              {matchedModules.map((mod) => (
                <SurfaceCard
                  key={mod.key}
                  testID={`global-search-module-${mod.key}`}
                  accentColor={mod.accent}
                  onPress={() => onQuickAction(mod.action)}
                  padding={12}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: radii.md,
                        backgroundColor: colors.surfaceMuted,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <ChamberIcon name={mod.icon} size={17} color={mod.accent} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                          {mod.label}
                        </Text>
                        <Text style={[styles.sectionLabel, { color: mod.accent }]}>
                          {mod.group}
                        </Text>
                      </View>
                      <Text style={styles.muted}>{mod.subtitle}</Text>
                    </View>
                    <ChamberIcon name="chevron-forward" size={17} color={colors.muted} />
                  </View>
                </SurfaceCard>
              ))}
            </View>
          ) : null}

          {loading ? (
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
              message={`Nothing in your permitted workspace matched "${trimmedQuery}". Try a module name, matter code, party name, notice subject, or case citation.`}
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
        </View>
      )}
    </ScrollView>
  );
}
