import type { CitationSignalColor } from "../domain/ai-research.ts";
import { colors } from "./theme";

// Option A: a citation signal is a small marker plus coloured text, drawn only
// from theme tokens (mirrors CITATION_SIGNAL_SPECS in
// apps/web/lib/citation-treatment.ts). Red is adverse, amber is caution,
// green is positive, indigo is informational and grey is "not checked". The
// text label always names the signal, so colour is never the only cue.
export type CitationSignalTone = { fg: string; dot: string };

const TONES: Record<CitationSignalColor, CitationSignalTone> = {
  red: { fg: colors.danger, dot: colors.danger },
  orange: { fg: colors.warning, dot: colors.warning },
  yellow: { fg: colors.warning, dot: colors.warning },
  green: { fg: colors.success, dot: colors.success },
  blue_a: { fg: colors.brand, dot: colors.brand },
  blue_i: { fg: colors.brand, dot: colors.brand },
  grey: { fg: colors.muted, dot: colors.muted },
  light_blue: { fg: colors.brand, dot: colors.brand },
  mixed: { fg: colors.warning, dot: colors.warning },
};

export function citationSignalTone(color: CitationSignalColor | null | undefined): CitationSignalTone {
  return (color && TONES[color]) || TONES.grey;
}
