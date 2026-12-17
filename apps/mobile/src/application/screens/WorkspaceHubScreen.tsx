import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  RegisterHeader,
  SectionRule,
  type IconName,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";

export type WorkspaceDestination =
  | "search"
  | "assistant"
  | "research"
  | "statutes"
  | "courts"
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
  | "source-records"
  | "account";

type HubTile = {
  key: WorkspaceDestination;
  title: string;
  subtitle: string;
  icon: IconName;
  accent: string;
  capability?: string;
};

const GROUPS: { title: string; icon: IconName; items: HubTile[] }[] = [
  {
    title: "AI & Legal Research",
    icon: "library-outline",
    items: [
      {
        key: "assistant",
        title: "Ask Workspace",
        subtitle: "Grounded AI Q&A over matters & files",
        icon: "sparkles-outline",
        accent: colors.brand,
      },
      {
        key: "research",
        title: "Legal Research",
        subtitle: "Corpus search, treatments & AI answers",
        icon: "search-circle-outline",
        accent: colors.accent,
      },
      {
        key: "statutes",
        title: "Bare Acts & Statutes",
        subtitle: "Verified sections & statutory text",
        icon: "book-outline",
        accent: colors.info,
      },
      {
        key: "courts",
        title: "Courts Directory",
        subtitle: "High Courts, benches & recent judgments",
        icon: "business-outline",
        accent: colors.inkSecondary,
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
        accent: colors.violet,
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
    title: "Alerts & Settings",
    icon: "settings-outline",
    items: [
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
        subtitle: "Channels, digest cadence & alert categories",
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
  onNavigate,
}: {
  companyName: string;
  userName: string;
  role: string;
  onNavigate: (destination: WorkspaceDestination) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <RegisterHeader
        testID="screen-workspace"
        eyebrow={companyName}
        title="Workspace"
        subtitle={`Signed in as ${userName} · ${role}`}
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
          borderColor: colors.rule,
          borderRadius: 6,
          paddingHorizontal: 14,
          minHeight: 48,
        })}
      >
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <Text style={[styles.muted, { flex: 1 }]}>
          Search matters, clients, contracts, notices, judgments...
        </Text>
        <View
          style={{
            backgroundColor: colors.surfaceMuted,
            borderRadius: 4,
            paddingHorizontal: 7,
            paddingVertical: 3,
          }}
        >
          <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "700" }}>
            FIND
          </Text>
        </View>
      </Pressable>

      {GROUPS.map((group) => (
        <View key={group.title} style={{ gap: 8 }}>
          <SectionRule title={group.title} icon={group.icon} />
          <View style={{ gap: 8 }}>
            {group.items.map((tile) => (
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
                  borderLeftWidth: 3.5,
                  borderLeftColor: tile.accent,
                  borderRadius: 6,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  minHeight: 58,
                })}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 6,
                    backgroundColor: colors.surfaceMuted,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons name={tile.icon} size={19} color={tile.accent} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                    {tile.title}
                  </Text>
                  <Text style={[styles.muted, { fontSize: 13 }]}>{tile.subtitle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
