import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  ChamberIcon,
  RegisterHeader,
  SectionRule,
  formatEnumLabel,
  type IconName,
} from "../../components/BoundRegister";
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
  | "contracts"
  | "ip-hub"
  | "outside-counsel"
  | "inbox"
  | "notification-prefs"
  | "product-guide"
  | "admin-hub"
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

const GROUPS: { title: string; icon: IconName; items: HubTile[] }[] = [
  {
    title: "AI, Research & Intelligence",
    icon: "library-outline",
    items: [
      {
        key: "assistant",
        title: "Ask Workspace",
        subtitle: "Grounded AI Q&A over matters & files",
        icon: "chatbubbles-outline",
        accent: colors.brand,
        anyCapability: ["ai:use", "matters:read"],
      },
      {
        key: "research",
        title: "Legal Research",
        subtitle: "Corpus search, 9-signal citator & AI memos",
        icon: "library-outline",
        accent: colors.accent,
        anyCapability: ["authorities:search", "matters:read"],
      },
      {
        key: "brief-analyzer",
        title: "Opposing Brief Analyzer",
        subtitle: "Audit opponent citations, quotes, IPC↔BNS & counters",
        icon: "shield-checkmark-outline",
        accent: colors.danger,
        anyCapability: ["authorities:search", "matters:read"],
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
        anyCapability: ["authorities:search", "matters:read"],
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
        anyCapability: ["authorities:search", "matters:read"],
      },
    ],
  },
  {
    title: "Vaults, Workflows & Collaboration",
    icon: "folder-open-outline",
    items: [
      {
        key: "vaults",
        title: "Vaults & Review Tables",
        subtitle: "Due diligence rooms, AI extraction & vault Q&A",
        icon: "folder-open-outline",
        accent: colors.brand,
        anyCapability: ["matters:read", "documents:read"],
      },
      {
        key: "knowledge",
        title: "Clause Bank & Precedents",
        subtitle: "Firm clauses, 26 Indian precedents & market benchmarks",
        icon: "bookmarks-outline",
        accent: colors.accent,
        anyCapability: ["matters:read", "drafts:read"],
      },
      {
        key: "agentic-workflows",
        title: "Agentic Workflows & Audio",
        subtitle: "25 legal agents, Partner HITL checkpoints & hearing audio",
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
        anyCapability: ["matters:read", "matters:write"],
      },
    ],
  },
  {
    title: "Practice & Court Operations",
    icon: "briefcase-outline",
    items: [
      {
        key: "clients",
        title: "Clients & KYC",
        subtitle: "Directory, contacts, PAN/GSTIN & matters",
        icon: "people-outline",
        accent: colors.info,
        anyCapability: ["clients:view", "matters:read"],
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
        key: "cause-list",
        title: "Cause List",
        subtitle: "Date-wise court schedule & item numbers",
        icon: "list-outline",
        accent: colors.accent,
      },
      {
        key: "case-tracking",
        title: "Case Tracking",
        subtitle: "eCourts CNR tracking & live updates",
        icon: "pulse-outline",
        accent: colors.success,
      },
      {
        key: "outside-counsel",
        title: "Outside Counsel",
        subtitle: "Empanelled counsel directory & spend log",
        icon: "person-add-outline",
        accent: colors.brand,
        anyCapability: ["matters:read", "outside_counsel:read"],
      },
    ],
  },
  {
    title: "Contracts & Intellectual Property",
    icon: "shield-checkmark-outline",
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
        key: "source-records",
        title: "Verified Source Records",
        subtitle: "Read-only trademark & contract source snapshots",
        icon: "layers-outline",
        accent: colors.muted,
      },
    ],
  },
  {
    title: "Governance, Help & Settings",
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
        key: "product-guide",
        title: "Product Guide & Commands",
        subtitle: "Search verified workflows & quick navigation commands",
        icon: "book-outline",
        accent: colors.info,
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
  const canSeeTile = (tile: HubTile) => {
    if (!capabilities || !tile.anyCapability || tile.anyCapability.length === 0) {
      return true;
    }
    return tile.anyCapability.some((cap) => capabilities.includes(cap));
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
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

      {GROUPS.map((group) => {
        const visibleItems = group.items.filter(canSeeTile);
        if (visibleItems.length === 0) return null;
        return (
          <View key={group.title} style={{ gap: 8 }}>
            <SectionRule title={group.title} icon={group.icon} />
            <View style={{ gap: 8 }}>
              {visibleItems.map((tile) => (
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
        );
      })}
    </ScrollView>
  );
}
