type HearingMatter = {
  id: string;
  cnr_number?: string | null;
  court_name?: string | null;
  case_number?: string | null;
  filing_number?: string | null;
  status: string;
};

/**
 * R6: show the hearing date or a quiet "—" on Matters rows instead of
 * repeating "Add court details" / "Add a case or filing number" links across
 * the list. Clicking the row opens the matter where court details are edited.
 */
export function NextHearingCell({ date }: { matter?: HearingMatter; date: string }) {
  const display = date.trim() || "—";
  return (
    <span className="whitespace-nowrap tabular-nums text-xs text-[var(--color-ink-2)]">
      {display}
    </span>
  );
}
