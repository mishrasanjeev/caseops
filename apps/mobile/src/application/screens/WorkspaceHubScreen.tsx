import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  ChamberIcon,
  RegisterHeader,
  SearchBar,
  SectionRule,
  formatEnumLabel,
  type IconName,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { cardShadow, colors, fonts, radii, styles, target } from "../../components/theme";

export type WorkspaceDestination =
  | "search"
  | "assistant"
  | "research"
  | "brief-analyzer"
  | "statutes"
  | "pit-statutes"
  | "courts"
  | "litigation-analytics"
  | "vaults"
  | "knowledge"
  | "agentic-workflows"
  | "shared-spaces"
  | "clients"
  | "notices"
  | "intake"
  | "cause-list"
  | "case-tracking"
  | "active-alerts"
  | "court-cards"
  | "related-matters"
  | "contracts"
  | "ip-hub"
  | "outside-counsel"
  | "inbox"
  | "notification-prefs"
  | "product-guide"
  | "admin-hub"
  // Retained in union for MobileApplication switch compatibility until route cleanup
  | "source-records"
  | "account";

type HubTile = {
  key: WorkspaceDestination;
  title: string;
  subtitle: string;
  icon: IconName;
  accent: string;
  /** Any of these capabilities grants visibility when capabilities are provided. */
  anyCapability?: string[];
};

const PINNED_QUICK_ITEMS: {
  key: WorkspaceDestination;
  label: string;
  icon: IconName;
  accent: string;
  anyCapability?: string[];
}[] = [
  {
    key: "cause-list",
    label: "Cause List",
    icon: "list-outline",
    accent: colors.accent,
  },
  {
    key: "assistant",
    label: "Ask Workspace",
    icon: "chatbubbles-outline",
    accent: colors.brand,
    anyCapability: ["ai:generate"],
  },
  {
    key: "research",
    label: "Research",
    icon: "library-outline",
    accent: colors.accent,
    anyCapability: ["authorities:search"],
  },
  {
    key: "notices",
    label: "Notices",
    icon: "mail-unread-outline",
    accent: colors.warning,
  },
];

const GROUPS: { title: string; icon: IconName; items: HubTile[] }[] = [
  {
    title: "Court & Practice Operations",
    icon: "briefcase-outline",
    items: [
      {
        key: "cause-list",
        title: "Cause List",
        subtitle: "Date-wise court schedule, official lists & VC join",
        icon: "list-outline",
        accent: colors.accent,
      },
      {
        key: "active-alerts",
        title: "Active Alerts",
        subtitle: "Live court orders, hearing alerts & party rules",
        icon: "notifications-outline",
        accent: colors.warning,
      },
      {
        key: "court-cards",
        title: "Court Monitoring & Reports",
        subtitle: "Pinned court cards & customisable portfolio reports",
        icon: "stats-chart-outline",
        accent: colors.brand,
      },
      {
        key: "related-matters",
        title: "Related Matters Search",
        subtitle: "Cross-India court registry & one-tap case import",
        icon: "search-outline",
        accent: colors.info,
      },
      {
        key: "case-tracking",
        title: "Case Tracking",
        subtitle: "eCourts CNR tracking & bulk order import",
        icon: "pulse-outline",
        accent: colors.success,
      },
      {
        key: "clients",
        title: "Clients & KYC",
        subtitle: "Directory, contacts, PAN/GSTIN & matters",
        icon: "people-outline",
        accent: colors.info,
        anyCapability: ["clients:view"],
      },
      {
        key: "notices",
        title: "Notices Register",
        subtitle: "Received & sent notices, reply due dates",
        icon: "mail-unread-outline",
        accent: colors.warning,
      },
      {
        key: "intake",
        title: "Legal Intake",
        subtitle: "Submit, triage & promote requests to matters",
        icon: "file-tray-full-outline",
        accent: colors.brand,
      },
      {
        key: "outside-counsel",
        title: "Outside Counsel",
        subtitle: "Empanelled panel, Indian directory & spend log",
        icon: "person-add-outline",
        accent: colors.brand,
      },
    ],
  },
  {
    title: "AI, Research & Intelligence",
    icon: "library-outline",
    items: [
      {
        key: "assistant",
        title: "Ask Workspace",
        subtitle: "Grounded AI Assistant over matters & files",
        icon: "chatbubbles-outline",
        accent: colors.brand,
        anyCapability: ["ai:generate"],
      },
      {
        key: "research",
        title: "Legal Research",
        subtitle: "Corpus search, 9-signal citator & AI memos",
        icon: "library-outline",
        accent: colors.accent,
        anyCapability: ["authorities:search"],
      },
      {
        key: "brief-analyzer",
        title: "Opposing Brief Analyzer",
        subtitle: "Audit opponent citations, quotes, IPC↔BNS & counters",
        icon: "shield-checkmark-outline",
        accent: colors.danger,
        anyCapability: ["authorities:search"],
      },
      {
        key: "statutes",
        title: "Bare Acts & Statutes",
        subtitle: "Verified sections & statutory text",
        icon: "book-outline",
        accent: colors.info,
      },
      {
        key: "pit-statutes",
        title: "Point-in-Time & Circulars",
        subtitle: "Historical statute redlines & RBI/SEBI/MCA chains",
        icon: "time-outline",
        accent: colors.accent,
        anyCapability: ["authorities:search"],
      },
      {
        key: "courts",
        title: "Courts Directory",
        subtitle: "High Courts, benches & recent judgments",
        icon: "business-outline",
        accent: colors.inkSecondary,
      },
      {
        key: "litigation-analytics",
        title: "Litigation Analytics",
        subtitle: "Judge grant rates, counsel records & tribunals",
        icon: "stats-chart-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search"],
      },
    ],
  },
  {
    title: "Contracts, IP, Vaults & Workflows",
    icon: "folder-open-outline",
    items: [
      {
        key: "contracts",
        title: "Contracts",
        subtitle: "Clauses, obligations, terms & playbook review",
        icon: "document-text-outline",
        accent: colors.success,
      },
      {
        key: "ip-hub",
        title: "IP & Trademarks",
        subtitle: "Portfolio, renewals, daily docket, patents & watch",
        icon: "ribbon-outline",
        accent: colors.brand,
      },
      {
        key: "vaults",
        title: "Vaults & Review Tables",
        subtitle: "Due diligence rooms, AI extraction & vault Q&A",
        icon: "folder-open-outline",
        accent: colors.brand,
      },
      {
        key: "knowledge",
        title: "Clause Bank & Precedents",
        subtitle: "Firm knowledge, clauses, 26 Indian precedents & benchmarks",
        icon: "bookmarks-outline",
        accent: colors.accent,
      },
      {
        key: "agentic-workflows",
        title: "Agentic Workflows & Audio",
        subtitle: "25 legal agents, Partner approval checkpoints & hearing audio",
        icon: "git-branch-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search", "ai:generate", "drafts:review"],
      },
      {
        key: "shared-spaces",
        title: "Shared Spaces & GC Panel",
        subtitle: "Bilateral client deal rooms, redlines & panel spend",
        icon: "people-outline",
        accent: colors.info,
      },
    ],
  },
  {
    title: "Governance, Alerts & Settings",
    icon: "settings-outline",
    items: [
      {
        key: "admin-hub",
        title: "Firm Admin & Governance",
        subtitle: "People, teams, ethical walls, legal holds & AI health",
        icon: "shield-outline",
        accent: colors.accent,
        anyCapability: [
          "workspace:admin",
          "company:manage_users",
          "teams:manage",
          "matter_access:manage",
          "legal_holds:manage",
        ],
      },
      {
        key: "inbox",
        title: "Alerts & Inbox",
        subtitle: "Hearing reminders & IP renewal notifications",
        icon: "notifications-outline",
        accent: colors.danger,
      },
      {
        key: "notification-prefs",
        title: "Notification Preferences",
        subtitle: "Channels, SMS/WhatsApp consent & digest cadence",
        icon: "options-outline",
        accent: colors.inkSecondary,
      },
      {
        key: "product-guide",
        title: "Product Guide & Commands",
        subtitle: "Search verified workflows & quick navigation commands",
        icon: "book-outline",
        accent: colors.info,
      },
      {
        key: "account",
        title: "Account & Security",
        subtitle: "Biometric lock, active devices & privacy",
        icon: "person-circle-outline",
        accent: colors.brand,
      },
    ],
  },
];

export function WorkspaceHubScreen({
  companyName,
  userName,
  role,
  capabilities,
  onNavigate,
}: {
  companyName: string;
  userName: string;
  role: string;
  capabilities?: string[];
  onNavigate: (destination: WorkspaceDestination) => void;
}) {
  const [moduleFilter, setModuleFilter] = useState("");

  const hasCapability = (anyCapability?: string[]) => {
    if (!capabilities || !anyCapability || anyCapability.length === 0) {
      return true;
    }
    return anyCapability.some((cap) => capabilities.includes(cap));
  };

  const visiblePinned = useMemo(
    () => PINNED_QUICK_ITEMS.filter((item) => hasCapability(item.anyCapability)),
    [capabilities],
  );

  const filterNeedle = moduleFilter.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return GROUPS.map((group) => {
      const visibleItems = group.items.filter((tile) => {
        if (!hasCapability(tile.anyCapability)) return false;
        if (!filterNeedle) return true;
        return (
          tile.title.toLowerCase().includes(filterNeedle) ||
          tile.subtitle.toLowerCase().includes(filterNeedle) ||
          tile.key.toLowerCase().includes(filterNeedle) ||
          group.title.toLowerCase().includes(filterNeedle)
        );
      });
      return { ...group, visibleItems };
    }).filter((group) => group.visibleItems.length > 0);
  }, [capabilities, filterNeedle]);

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-workspace"
        eyebrow={companyName}
        title="Workspace"
        subtitle={`Signed in as ${userName} · ${formatEnumLabel(role)}`}
      />

      <Pressable
        testID="workspace-global-search"
        accessibilityRole="button"
        accessibilityLabel="Search entire workspace"
        onPress={() => onNavigate("search")}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: radii.lg,
          paddingHorizontal: 14,
          minHeight: target,
          ...cardShadow,
        })}
      >
        <ChamberIcon name="search-outline" size={18} color={colors.muted} />
        <Text style={[styles.muted, { flex: 1 }]}>
          Search matters, clients, contracts, notices, judgments...
        </Text>
        <ChamberIcon name="chevron-forward" size={16} color={colors.muted} />
      </Pressable>

      {!filterNeedle && visiblePinned.length > 0 ? (
        <View testID="workspace-pinned-row" style={{ gap: 8 }}>
          <Text style={styles.sectionLabel}>Quick Access</Text>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            {visiblePinned.map((item) => (
              <Pressable
                key={item.key}
                testID={`workspace-pinned-${item.key}`}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                onPress={() => onNavigate(item.key)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  flexGrow: 1,
                  flexBasis: "46%",
                  minWidth: "46%",
                  minHeight: 52,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: radii.lg,
                  borderWidth: 1,
                  borderColor: colors.line,
                  backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                  ...cardShadow,
                })}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: radii.md,
                    backgroundColor: colors.surfaceMuted,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ChamberIcon name={item.icon} size={17} color={item.accent} />
                </View>
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.ink,
                    fontFamily: fonts.sansSemiBold,
                    fontSize: 14,
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <SearchBar
        testID="workspace-hub-filter"
        clearTestID="workspace-hub-filter-clear"
        value={moduleFilter}
        onChangeText={setModuleFilter}
        onClear={() => setModuleFilter("")}
        placeholder="Filter modules (contracts, IP, vaults, admin)..."
      />

      {filteredGroups.length === 0 ? (
        <Empty
          icon="search-outline"
          title="No matching modules"
          message="No workspace modules matched your filter. Clear the filter or use workspace search above."
        />
      ) : (
        filteredGroups.map((group) => (
          <View key={group.title} style={{ gap: 8 }}>
            <SectionRule
              title={group.title}
              count={group.visibleItems.length}
              icon={group.icon}
            />
            <View style={{ gap: 8 }}>
              {group.visibleItems.map((tile) => (
                <Pressable
                  key={tile.key}
                  testID={`workspace-tile-${tile.key}`}
                  accessibilityRole="button"
                  onPress={() => onNavigate(tile.key)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                    borderWidth: 1,
                    borderColor: colors.line,
                    borderRadius: radii.lg,
                    paddingHorizontal: 14,
                    paddingVertical: 13,
                    minHeight: 62,
                    ...cardShadow,
                  })}
                >
                  <View
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: radii.md,
                      backgroundColor: colors.surfaceMuted,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <ChamberIcon name={tile.icon} size={19} color={tile.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
                      {tile.title}
                    </Text>
                    <Text style={[styles.muted, { fontSize: 13 }]}>{tile.subtitle}</Text>
                  </View>
                  <ChamberIcon name="chevron-forward" size={17} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}
