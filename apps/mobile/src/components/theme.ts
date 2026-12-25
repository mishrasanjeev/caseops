import { Platform, StyleSheet } from "react-native";

// CaseOps mobile design system, Option A (owner decision, 24 December 2026).
// One visual system with the web: every colour below equals its token in
// apps/web/app/globals.css (asserted by theme-parity.test.ts). Warm paper
// canvas, white cards, navy chrome, one indigo action colour, and red, amber
// and green only for status. Geist is the only face; numbers, codes and
// dates use tabular figures. All text and controls meet WCAG 2.1 AA.
export const colors = {
  // Canvas & elevated surfaces
  background: "#f9f8f4",
  paper: "#f9f8f4",
  surface: "#ffffff",
  surfaceMuted: "#f1efea",

  // Ink & hairlines
  ink: "#111620",
  inkSecondary: "#262c36",
  muted: "#5c5751",
  line: "#dbd8d2",
  lineSubtle: "#eae8e5",
  rule: "#c3bfb7",
  borderInteractive: "#7B8399",

  // Navy chrome (hero next-hearing card, dark surfaces)
  sidebar: "#0f192c",
  sidebarActive: "#1e2d4a",
  sidebarLine: "#293345",
  sidebarText: "#ebe7e0",
  sidebarMuted: "#beb8ae",

  // The one action colour (indigo)
  brand: "#1d3d95",
  brandDark: "#132d73",
  tonal: "#eff5ff",

  // Status only: danger, warning, success; info is neutral grey
  info: "#434851",
  infoSurface: "#ECF4FC",
  success: "#2f7d4f",
  successSurface: "#effaf2",
  warning: "#9f5c0c",
  warningSurface: "#fff5eb",
  danger: "#b42318",
  dangerSurface: "#fff1ed",
  // Legacy alias kept for existing callers; same indigo as brand
  violet: "#1d3d95",
  violetSurface: "#eff5ff",
  overlay: "rgba(17, 22, 32, 0.48)",
};

export const radii = {
  sm: 8,
  md: 10,
  lg: 12,
  xl: 14,
  sheet: 20,
  pill: 999,
} as const;

export const cardShadow = Platform.select({
  ios: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
  },
  android: {
    elevation: 1,
  },
  default: {},
});

export const floatingShadow = Platform.select({
  ios: {
    shadowColor: colors.sidebar,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
  },
  android: {
    elevation: 5,
  },
  default: {},
});

export const fonts = {
  sans: "Geist-Regular",
  sansMedium: "Geist-Medium",
  sansSemiBold: "Geist-SemiBold",
  sansBold: "Geist-Bold",
};

/** Numbers, codes and dates line up without a monospace face. */
export const tabular = { fontVariant: ["tabular-nums" as const] };

export const target = Platform.OS === "ios" ? 44 : 48;

export const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0, backgroundColor: colors.paper },
  body: {
    color: colors.ink,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: -0.1,
  },
  readingBody: {
    color: colors.ink,
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 26,
    letterSpacing: 0,
  },
  muted: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 20,
    letterSpacing: 0,
  },
  title: {
    color: colors.ink,
    fontFamily: fonts.sansBold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.4,
  },
  registerTitle: {
    color: colors.ink,
    fontFamily: fonts.sansBold,
    fontSize: 26,
    lineHeight: 32,
    letterSpacing: -0.5,
  },
  editorialTitle: {
    color: colors.ink,
    fontFamily: fonts.sansBold,
    fontSize: 26,
    lineHeight: 32,
    letterSpacing: -0.4,
  },
  heading: {
    color: colors.ink,
    fontFamily: fonts.sansSemiBold,
    fontSize: 17,
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  sectionLabel: {
    color: colors.muted,
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
  },
  label: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
  },
  fieldLabel: {
    color: colors.inkSecondary,
    fontFamily: fonts.sansSemiBold,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
  },
  mono: {
    color: colors.inkSecondary,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 36,
    gap: 14,
    maxWidth: 740,
    width: "100%",
    alignSelf: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    minWidth: 0,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  doubleRule: {
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingBottom: 10,
  },
  doubleRuleInner: {
    paddingBottom: 0,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.lg,
    padding: 15,
    gap: 10,
    ...cardShadow,
  },
  field: {
    borderWidth: 1,
    borderColor: colors.borderInteractive,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    minHeight: target,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: colors.ink,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    letterSpacing: 0,
    width: "100%",
  },
  status: {
    backgroundColor: colors.tonal,
    color: colors.brand,
    fontFamily: fonts.sansSemiBold,
    paddingHorizontal: 9,
    paddingVertical: 3,
    fontSize: 12,
    lineHeight: 17,
    alignSelf: "flex-start",
    borderRadius: radii.pill,
    overflow: "hidden",
  },
  surfaceInset: {
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    padding: 13,
    gap: 8,
  },
  alertBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    padding: 13,
    gap: 6,
  },
  alertDangerBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    padding: 13,
    gap: 6,
  },
  alertSuccessBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    padding: 13,
    gap: 6,
  },
  monogramBadge: {
    width: 52,
    height: 52,
    borderRadius: radii.xl,
    backgroundColor: colors.sidebar,
    alignItems: "center",
    justifyContent: "center",
    ...cardShadow,
  },
  monogramText: {
    color: colors.sidebarText,
    fontFamily: fonts.sansBold,
    fontSize: 26,
    lineHeight: 32,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.borderInteractive,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  radioOuterSelected: {
    borderColor: colors.brand,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.brand,
  },
});
