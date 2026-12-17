import { Platform, StyleSheet } from "react-native";

// CaseOps "Bound Register" mobile palette — aligned with apps/web/app/globals.css
// and .impeccable.md: cool indigo-tinted register paper, deep courtroom ink,
// crisp rules, muted walnut accents for hearings/citations, WCAG 2.1 AA contrast.
export const colors = {
  // Paper & surfaces
  background: "#F5F6FA",
  paper: "#F9F9FC",
  surface: "#FFFFFF",
  surfaceMuted: "#F2F3F8",

  // Ink & rules
  ink: "#1E2235",
  inkSecondary: "#32374D",
  muted: "#575C72",
  line: "#DCE0EC",
  lineSubtle: "#E9ECF4",
  rule: "#B8BFCE",
  borderInteractive: "#767C91",

  // Dark indigo register chrome (mirrors web sidebar)
  sidebar: "#1D2442",
  sidebarActive: "#2D3766",
  sidebarLine: "#36416E",
  sidebarText: "#ECEFF9",
  sidebarMuted: "#B7C0DC",

  // Primary brand indigo
  brand: "#3B4A9E",
  brandDark: "#2B3678",
  tonal: "#ECEFFB",

  // Secondary walnut accent (hearings & verified citations)
  accent: "#8A5E32",
  accentSurface: "#F8F2EA",

  // Semantic statuses (WCAG AA on paper/white)
  info: "#2A6099",
  infoSurface: "#EBF3FA",
  success: "#1F6347",
  successSurface: "#EAF5EF",
  warning: "#8B5B17",
  warningSurface: "#FCF4E1",
  danger: "#A82633",
  dangerSurface: "#FCECEE",
  violet: "#6640A8",
  violetSurface: "#F3EEFA",
  overlay: "rgba(29, 36, 66, 0.52)",
};

export const fonts = {
  serif: Platform.select({
    ios: "Georgia",
    android: "serif",
    default: "serif",
  }),
  mono: Platform.select({
    ios: "Menlo",
    android: "monospace",
    default: "monospace",
  }),
};

export const target = Platform.OS === "ios" ? 44 : 48;

export const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0, backgroundColor: colors.paper },
  body: { color: colors.ink, fontSize: 16, lineHeight: 24, letterSpacing: 0 },
  muted: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    letterSpacing: 0,
  },
  title: {
    color: colors.ink,
    fontSize: 25,
    lineHeight: 32,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  registerTitle: {
    color: colors.ink,
    fontFamily: fonts.serif,
    fontSize: 26,
    lineHeight: 33,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  heading: {
    color: colors.ink,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: "700",
    letterSpacing: -0.1,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    letterSpacing: 0.7,
    textTransform: "uppercase",
  },
  label: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    letterSpacing: 0,
  },
  fieldLabel: {
    color: colors.inkSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    letterSpacing: 0,
  },
  mono: {
    color: colors.inkSecondary,
    fontFamily: fonts.mono,
    fontSize: 13,
    lineHeight: 19,
    fontVariant: ["tabular-nums"],
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 32,
    gap: 14,
    maxWidth: 860,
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
    borderBottomWidth: 2,
    borderBottomColor: colors.ink,
    paddingBottom: 2,
  },
  doubleRuleInner: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.ink,
    paddingBottom: 10,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 6,
    padding: 14,
    gap: 10,
  },
  field: {
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 6,
    backgroundColor: colors.surface,
    minHeight: target,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.ink,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: 0,
    width: "100%",
  },
  status: {
    backgroundColor: colors.tonal,
    color: colors.brand,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "600",
    alignSelf: "flex-start",
    borderRadius: 4,
    overflow: "hidden",
  },
});
