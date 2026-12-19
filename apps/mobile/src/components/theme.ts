import { Platform, StyleSheet } from "react-native";

// CaseOps "Modern Chambers" mobile design system —
// Airy cool-alabaster canvas (#F5F6FA), elevated white cards (#FFFFFF) with
// subtle hairline borders (#E5E8F0) & whisper elevation, deep obsidian ink
// (#111827), CaseOps Royal Indigo primary accent (#2E3B8E), warm amber (#B45309)
// reserved for court hearings/citations, and SIL OFL Geist + Newsreader +
// JetBrains Mono typography. All text and interactive controls meet WCAG 2.1 AA.
export const colors = {
  // Canvas & elevated surfaces
  background: "#F5F6FA",
  paper: "#F5F6FA",
  surface: "#FFFFFF",
  surfaceMuted: "#EEF0F6",

  // Ink & hairlines
  ink: "#111827",
  inkSecondary: "#374151",
  muted: "#5B6478",
  line: "#E5E8F0",
  lineSubtle: "#EDF0F6",
  rule: "#CBD2E1",
  borderInteractive: "#7B8399",

  // Deep Royal Indigo spotlight surface (Hero Next-Hearing card, dark accents)
  sidebar: "#1B2344",
  sidebarActive: "#273261",
  sidebarLine: "#323E70",
  sidebarText: "#F3F5FC",
  sidebarMuted: "#B8C2E0",

  // Primary brand Royal Indigo (9.1:1 contrast with white text)
  brand: "#2E3B8E",
  brandDark: "#222D70",
  tonal: "#EEF0FA",

  // Secondary warm amber/walnut (hearings, court dates & caution signals)
  accent: "#B45309",
  accentSurface: "#FEF6E7",

  // Semantic statuses (WCAG 2.1 AA on white & alabaster)
  info: "#1D5B9E",
  infoSurface: "#ECF4FC",
  success: "#047857",
  successSurface: "#ECFDF5",
  warning: "#B45309",
  warningSurface: "#FEF6E7",
  danger: "#B91C1C",
  dangerSurface: "#FEF2F2",
  // Mapped cleanly to Royal Indigo (no unapproved violet in product UI)
  violet: "#2E3B8E",
  violetSurface: "#EEF0FA",
  overlay: "rgba(17, 24, 39, 0.48)",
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
    shadowColor: "#111827",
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
    shadowColor: "#1B2344",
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
  serif: "Newsreader-Regular",
  serifItalic: "Newsreader-Italic",
  serifSemiBold: "Newsreader-SemiBold",
  mono: "JetBrainsMono-Regular",
  monoMedium: "JetBrainsMono-Medium",
  monoBold: "JetBrainsMono-Bold",
};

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
    fontFamily: fonts.serif,
    fontSize: 17,
    lineHeight: 28,
    letterSpacing: 0,
  },
  muted: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 13.5,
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
    fontFamily: fonts.serifSemiBold,
    fontSize: 26,
    lineHeight: 33,
    letterSpacing: -0.3,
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
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  label: {
    color: colors.muted,
    fontFamily: fonts.sans,
    fontSize: 12.5,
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
    fontFamily: fonts.mono,
    fontSize: 12.5,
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
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.line,
    borderLeftWidth: 3.5,
    borderLeftColor: colors.warning,
    borderRadius: radii.md,
    padding: 13,
    gap: 6,
  },
  alertDangerBox: {
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.line,
    borderLeftWidth: 3.5,
    borderLeftColor: colors.danger,
    borderRadius: radii.md,
    padding: 13,
    gap: 6,
  },
  alertSuccessBox: {
    backgroundColor: colors.successSurface,
    borderWidth: 1,
    borderColor: colors.line,
    borderLeftWidth: 3.5,
    borderLeftColor: colors.success,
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
    fontFamily: fonts.serifSemiBold,
    fontSize: 28,
    lineHeight: 34,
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
