import React, { useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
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
import { isInAppCheckoutAllowedForPlatform } from "../../domain/billing";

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
  | "bulk-matter-import"
  | "bulk-matter-update"
  | "litigant-lookup"
  | "contracts"
  | "ip-hub"
  | "outside-counsel"
  | "inbox"
  | "notification-prefs"
  | "product-guide"
  | "admin-hub"
  | "billing-checkout"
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
  /** Strictly Android-only tile (omitted completely on iOS for App Store 3.1.1 compliance). */
  androidOnly?: boolean;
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
    label: "Cause list",
    icon: "list-outline",
    accent: colors.brand,
  },
  {
    key: "assistant",
    label: "Ask",
    icon: "chatbubbles-outline",
    accent: colors.brand,
    anyCapability: ["ai:generate"],
  },
  {
    key: "research",
    label: "Research",
    icon: "library-outline",
    accent: colors.brand,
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
    title: "Notices",
    icon: "mail-unread-outline",
    items: [
      {
        key: "notices",
        title: "Notices",
        subtitle: "Received and sent notices, reply dates",
        icon: "mail-unread-outline",
        accent: colors.warning,
      },
      {
        key: "active-alerts",
        title: "Alerts",
        subtitle: "New orders and hearing changes",
        icon: "notifications-outline",
        accent: colors.warning,
      },
      {
        key: "inbox",
        title: "Inbox",
        subtitle: "Reminders and notifications",
        icon: "mail-outline",
        accent: colors.danger,
      },
    ],
  },
  {
    title: "Research",
    icon: "library-outline",
    items: [
      {
        key: "assistant",
        title: "Ask",
        subtitle: "Questions about your matters and files",
        icon: "chatbubbles-outline",
        accent: colors.brand,
        anyCapability: ["ai:generate"],
      },
      {
        key: "research",
        title: "Research",
        subtitle: "Search judgments and check citations",
        icon: "library-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search"],
      },
      {
        key: "brief-analyzer",
        title: "Check opposing brief",
        subtitle: "Review the other side's citations and quotes",
        icon: "shield-checkmark-outline",
        accent: colors.danger,
        anyCapability: ["authorities:search"],
      },
      {
        key: "statutes",
        title: "Statutes",
        subtitle: "Bare acts and sections",
        icon: "book-outline",
        accent: colors.info,
      },
      {
        key: "pit-statutes",
        title: "Statute history and circulars",
        subtitle: "Past versions and regulator circulars",
        icon: "time-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search"],
      },
      {
        key: "courts",
        title: "Courts",
        subtitle: "Courts, benches and recent judgments",
        icon: "business-outline",
        accent: colors.inkSecondary,
      },
      {
        key: "litigation-analytics",
        title: "Analytics",
        subtitle: "Outcomes by judge, counsel and tribunal",
        icon: "stats-chart-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search"],
      },
    ],
  },
  {
    title: "Documents",
    icon: "folder-open-outline",
    items: [
      {
        key: "contracts",
        title: "Contracts",
        subtitle: "Clauses, obligations and reviews",
        icon: "document-text-outline",
        accent: colors.success,
      },
      {
        key: "vaults",
        title: "Vaults",
        subtitle: "Document sets for review",
        icon: "folder-open-outline",
        accent: colors.brand,
      },
      {
        key: "knowledge",
        title: "Clauses and precedents",
        subtitle: "Your firm's saved clauses and precedents",
        icon: "bookmarks-outline",
        accent: colors.brand,
      },
      {
        key: "shared-spaces",
        title: "Shared spaces",
        subtitle: "Work with clients in one place",
        icon: "people-outline",
        accent: colors.info,
      },
    ],
  },
  {
    title: "Clients",
    icon: "people-outline",
    items: [
      {
        key: "clients",
        title: "Clients",
        subtitle: "Contacts, tax IDs and matters",
        icon: "people-outline",
        accent: colors.info,
        anyCapability: ["clients:view"],
      },
      {
        key: "outside-counsel",
        title: "Outside counsel",
        subtitle: "Your panel and what you spend",
        icon: "person-add-outline",
        accent: colors.brand,
      },
    ],
  },
  {
    title: "Matters and court",
    icon: "briefcase-outline",
    items: [
      {
        key: "cause-list",
        title: "Cause list",
        subtitle: "Your hearings by date",
        icon: "list-outline",
        accent: colors.brand,
      },
      {
        key: "case-tracking",
        title: "Case tracking",
        subtitle: "Track cases by CNR and import orders",
        icon: "pulse-outline",
        accent: colors.success,
      },
      {
        key: "intake",
        title: "Intake",
        subtitle: "New requests and turning them into matters",
        icon: "file-tray-full-outline",
        accent: colors.brand,
      },
      {
        key: "court-cards",
        title: "Court reports",
        subtitle: "Courts you follow and portfolio reports",
        icon: "stats-chart-outline",
        accent: colors.brand,
      },
      {
        key: "related-matters",
        title: "Find related cases",
        subtitle: "Search court records and import a case",
        icon: "search-outline",
        accent: colors.info,
      },
      {
        key: "litigant-lookup",
        title: "Litigant lookup",
        subtitle: "Search all cases filed against or by any company",
        icon: "business-outline",
        accent: colors.brand,
      },
      {
        key: "bulk-matter-import",
        title: "Bulk create matters",
        subtitle: "Upload CSV/Excel or add multiple matters at once",
        icon: "cloud-upload-outline",
        accent: colors.success,
        anyCapability: ["matters:bulk_import", "matters:write"],
      },
      {
        key: "bulk-matter-update",
        title: "Bulk update matters",
        subtitle: "Preview and apply spreadsheet updates by Matter Code",
        icon: "create-outline",
        accent: colors.brand,
        anyCapability: ["matters:edit", "matters:write"],
      },
    ],
  },
  {
    title: "IP",
    icon: "ribbon-outline",
    items: [
      {
        key: "ip-hub",
        title: "IP",
        subtitle: "Trademarks, patents and renewals",
        icon: "ribbon-outline",
        accent: colors.brand,
      },
    ],
  },
  {
    title: "Settings",
    icon: "settings-outline",
    items: [
      {
        key: "agentic-workflows",
        title: "Workflows",
        subtitle: "Multi-step tasks with approvals",
        icon: "git-branch-outline",
        accent: colors.brand,
        anyCapability: ["authorities:search", "ai:generate", "drafts:review"],
      },
      {
        key: "admin-hub",
        title: "Firm admin",
        subtitle: "People, teams, access and legal holds",
        icon: "shield-outline",
        accent: colors.brand,
        anyCapability: [
          "workspace:admin",
          "company:manage_users",
          "teams:manage",
          "matter_access:manage",
          "legal_holds:manage",
        ],
      },
      {
        key: "billing-checkout",
        title: "Billing & Wallet",
        subtitle: "Load wallet, UPI AutoPay, and GST invoices",
        icon: "card-outline",
        accent: colors.success,
        anyCapability: ["workspace:admin"],
        androidOnly: true,
      },
      {
        key: "notification-prefs",
        title: "Notifications",
        subtitle: "How and when we contact you",
        icon: "options-outline",
        accent: colors.inkSecondary,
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
  onStartTour,
}: {
  companyName: string;
  userName: string;
  role: string;
  capabilities?: string[];
  onNavigate: (destination: WorkspaceDestination) => void;
  onStartTour?: () => void;
}) {
  const [moduleFilter, setModuleFilter] = useState("");
  const allowAndroidCheckout = isInAppCheckoutAllowedForPlatform(Platform.OS);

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
        if (tile.androidOnly && !allowAndroidCheckout) return false;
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
  }, [allowAndroidCheckout, capabilities, filterNeedle]);

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-workspace"
        eyebrow={companyName}
        title="More"
        subtitle={`Signed in as ${userName} · ${formatEnumLabel(role)}`}
      />

      {!filterNeedle ? (
        <View
          testID="workspace-profile-bar"
          style={{
            flexDirection: "row",
            gap: 8,
          }}
        >
          <Pressable
            testID="workspace-tile-account"
            accessibilityRole="button"
            accessibilityLabel="Account"
            onPress={() => onNavigate("account")}
            style={({ pressed }) => ({
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              minHeight: target,
              paddingHorizontal: 12,
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
              ...cardShadow,
            })}
          >
            <ChamberIcon name="person-circle-outline" size={18} color={colors.brand} />
            <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
              Account
            </Text>
          </Pressable>
          <Pressable
            testID="workspace-tile-product-guide"
            accessibilityRole="button"
            accessibilityLabel="Help"
            onPress={() => onNavigate("product-guide")}
            style={({ pressed }) => ({
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              minHeight: target,
              paddingHorizontal: 12,
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
              ...cardShadow,
            })}
          >
            <ChamberIcon name="book-outline" size={18} color={colors.info} />
            <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
              Help
            </Text>
          </Pressable>
          {onStartTour ? (
            <Pressable
              testID="hub-platform-tour"
              accessibilityRole="button"
              accessibilityLabel="Start interactive app tour"
              onPress={onStartTour}
              style={({ pressed }) => ({
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                minHeight: target,
                paddingHorizontal: 10,
                borderRadius: radii.lg,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                ...cardShadow,
              })}
            >
              <ChamberIcon name="compass-outline" size={18} color={colors.brand} />
              <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
                Tour
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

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
          <Text style={styles.sectionLabel}>Quick access</Text>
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
