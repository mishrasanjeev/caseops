/**
 * CaseOps Citation Treatment Colour & Label System
 * (CaseOps_Shepards_Citation_Rule_Implementation.docx).
 *
 * CaseOps-owned labels, descriptions, and WCAG-accessible colour pairings.
 * Never relies on colour alone — every indicator pairs colour + text label.
 * Keeps treatment indicators separate from court hierarchy and binding status.
 */

export type CitationSignalColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "blue_a"
  | "blue_i"
  | "grey"
  | "light_blue"
  | "mixed";

export interface CitationSignalSpec {
  color: CitationSignalColor;
  shortCode: string;
  categoryLabel: string;
  defaultLabel: string;
  meaning: string;
  guidance: string;
  badgeClassName: string;
  dotClassName: string;
}

export const CITATION_SIGNAL_SPECS: Record<CitationSignalColor, CitationSignalSpec> = {
  red: {
    color: "red",
    shortCode: "RED",
    categoryLabel: "Adverse treatment",
    defaultLabel: "Adverse treatment",
    meaning:
      "Overruled, reversed, superseded, revoked, obsolete, rescinded, or equivalent appellate displacement.",
    guidance:
      "Strong warning. Read the later decision before relying on this authority or proposition.",
    badgeClassName:
      "border-[var(--color-line)] text-[var(--color-danger-700)]",
    dotClassName: "bg-[var(--color-danger-600)]",
  },
  orange: {
    color: "orange",
    shortCode: "ORANGE",
    categoryLabel: "Questioned",
    defaultLabel: "Questioned",
    meaning:
      "A later court questions the continuing validity, correctness, or precedential value of the authority.",
    guidance:
      "Caution required. The authority is not necessarily overruled, but its continued use needs careful review.",
    badgeClassName:
      "border-[var(--color-line)] text-[var(--color-warning-700)]",
    dotClassName: "bg-[var(--color-warning-500)]",
  },
  yellow: {
    color: "yellow",
    shortCode: "YELLOW",
    categoryLabel: "Caution",
    defaultLabel: "Caution",
    meaning:
      "Limited, criticised, distinguished, modified, corrected, or otherwise restricted in application.",
    guidance:
      "Read the affected legal issue and distinction. Distinguished alone does not mean overruled.",
    badgeClassName:
      "border-[var(--color-line)] text-[var(--color-warning-700)]",
    dotClassName: "bg-[var(--color-warning-500)]",
  },
  green: {
    color: "green",
    shortCode: "GREEN",
    categoryLabel: "Positive treatment",
    defaultLabel: "Positive treatment",
    meaning:
      "Followed, affirmed, approved, or equivalent positive application of the same legal proposition.",
    guidance:
      "Later court accepted or applied this proposition. Check court hierarchy and jurisdiction separately.",
    badgeClassName:
      "border-[var(--color-success-300)] bg-[var(--color-success-50)] text-[var(--color-success-900)]",
    dotClassName: "bg-[var(--color-success-600)]",
  },
  blue_a: {
    color: "blue_a",
    shortCode: "BLUE-A",
    categoryLabel: "Analysis available",
    defaultLabel: "Explained",
    meaning:
      "A later court explained or analysed the authority without clearly classifying treatment as positive or negative.",
    guidance:
      "Informational. Open the citing discussion; explanation alone is not approval.",
    badgeClassName:
      "border-[var(--color-brand-300)] bg-[var(--color-brand-50)] text-[var(--color-brand-900)]",
    dotClassName: "bg-[var(--color-brand-600)]",
  },
  blue_i: {
    color: "blue_i",
    shortCode: "BLUE-I",
    categoryLabel: "Cited – no treatment analysis",
    defaultLabel: "Cited only",
    meaning:
      "The authority is cited or referred to without substantive positive, negative, or analytical treatment.",
    guidance:
      "Citation frequency alone is not positive treatment. Do not read this as Followed or Approved.",
    badgeClassName:
      "border-[var(--color-brand-300)] bg-[var(--color-brand-50)] text-[var(--color-brand-900)]",
    dotClassName: "bg-[var(--color-brand-500)]",
  },
  grey: {
    color: "grey",
    shortCode: "GREY",
    categoryLabel: "Not checked",
    defaultLabel: "Not checked",
    meaning:
      "No usable citation-treatment status is currently available in this CaseOps view.",
    guidance:
      "CaseOps information state only. Do not interpret as good law or as an absence of adverse treatment.",
    badgeClassName:
      "border-[var(--color-rule)] bg-[var(--color-bg-3)] text-[var(--color-ink-2)]",
    dotClassName: "bg-[var(--color-mute)]",
  },
  light_blue: {
    color: "light_blue",
    shortCode: "LIGHT BLUE",
    categoryLabel: "No phrase exists",
    defaultLabel: "No phrase exists",
    meaning:
      "No editorial treatment phrase is assigned to this citation in the phrase-level view.",
    guidance: "Neutral phrase-level indicator; neither positive nor adverse.",
    badgeClassName:
      "border-[var(--color-brand-200)] bg-[var(--color-brand-50)] text-[var(--color-brand-900)]",
    dotClassName: "bg-[var(--color-brand-400)]",
  },
  mixed: {
    color: "mixed",
    shortCode: "MIXED",
    categoryLabel: "Mixed treatment",
    defaultLabel: "Mixed treatment",
    meaning:
      "Different legal propositions or citing decisions treated this authority differently; one colour never cancels another.",
    guidance:
      "Inspect each proposition and citing decision separately before relying on a specific holding.",
    badgeClassName:
      "border-[var(--color-line)] text-[var(--color-warning-700)]",
    dotClassName: "bg-[var(--color-warning-600)]",
  },
};

const TREATMENT_TO_COLOR: Record<string, CitationSignalColor> = {
  overruled: "red",
  reversed: "red",
  superseded: "red",
  revoked: "red",
  obsolete: "red",
  rescinded: "red",
  unconstitutional: "red",
  invalid: "red",
  doubted: "orange",
  questioned: "orange",
  distinguished: "yellow",
  limited: "yellow",
  criticised: "yellow",
  modified: "yellow",
  corrected: "yellow",
  dissented: "yellow",
  read_down: "yellow",
  followed: "green",
  affirmed: "green",
  approved: "green",
  considered: "blue_a",
  explained: "blue_a",
  interpreted: "blue_a",
  neutral: "blue_i",
  cited_only: "blue_i",
  not_checked: "grey",
  no_phrase: "light_blue",
  mixed: "mixed",
};

const TREATMENT_TEXT_LABELS: Record<string, string> = {
  overruled: "Overruled",
  reversed: "Reversed",
  superseded: "Superseded",
  revoked: "Revoked",
  obsolete: "Obsolete",
  rescinded: "Rescinded",
  unconstitutional: "Unconstitutional",
  invalid: "Invalid",
  doubted: "Questioned",
  questioned: "Questioned",
  distinguished: "Distinguished",
  limited: "Limited",
  criticised: "Criticised",
  modified: "Modified",
  corrected: "Corrected",
  dissented: "Dissented",
  read_down: "Read down",
  followed: "Followed",
  affirmed: "Affirmed",
  approved: "Approved",
  considered: "Explained",
  explained: "Explained",
  interpreted: "Interpreted",
  neutral: "Cited only",
  cited_only: "Cited only",
  not_checked: "Not checked",
  no_phrase: "No phrase exists",
  mixed: "Mixed treatment",
};

export function signalColorForTreatment(treatment: string | null | undefined): CitationSignalColor {
  if (!treatment) return "grey";
  return TREATMENT_TO_COLOR[treatment.trim().toLowerCase()] ?? "grey";
}

export function treatmentLabelForCode(treatment: string | null | undefined): string {
  if (!treatment) return "Not checked";
  const key = treatment.trim().toLowerCase();
  return TREATMENT_TEXT_LABELS[key] ?? "Not checked";
}

export function signalSpecForTreatment(treatment: string | null | undefined): CitationSignalSpec {
  return CITATION_SIGNAL_SPECS[signalColorForTreatment(treatment)];
}

export function summarizeMixedSignals(
  countsByTreatment: Record<string, number>,
): {
  overallColor: CitationSignalColor;
  overallLabel: string;
  presentColors: CitationSignalColor[];
  isMixed: boolean;
} {
  const colorOrder: CitationSignalColor[] = [
    "red",
    "orange",
    "yellow",
    "green",
    "blue_a",
    "blue_i",
  ];
  const activeColors = new Set<CitationSignalColor>();
  let strongestTreatment: string | null = null;
  let strongestRank = 999;

  for (const [treatment, count] of Object.entries(countsByTreatment)) {
    if (!count || count <= 0) continue;
    const color = signalColorForTreatment(treatment);
    if (color === "grey" || color === "light_blue") continue;
    activeColors.add(color);
    const rank = colorOrder.indexOf(color);
    if (rank !== -1 && rank < strongestRank) {
      strongestRank = rank;
      strongestTreatment = treatment;
    }
  }

  const presentColors = colorOrder.filter((c) => activeColors.has(c));
  if (presentColors.length === 0) {
    return {
      overallColor: "grey",
      overallLabel: "Not checked",
      presentColors: [],
      isMixed: false,
    };
  }

  const hasSubstantiveNegative =
    activeColors.has("red") || activeColors.has("orange") || activeColors.has("yellow");
  const hasPositive = activeColors.has("green");
  const isMixed =
    (hasSubstantiveNegative && hasPositive) ||
    (activeColors.has("red") && (activeColors.has("orange") || activeColors.has("yellow")));

  if (isMixed) {
    return {
      overallColor: "mixed",
      overallLabel: "Mixed treatment",
      presentColors,
      isMixed: true,
    };
  }

  const overallColor = presentColors[0];
  return {
    overallColor,
    overallLabel: treatmentLabelForCode(strongestTreatment),
    presentColors,
    isMixed: false,
  };
}
