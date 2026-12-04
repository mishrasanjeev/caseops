/**
 * Visible name of the publisher an official statute link opens.
 *
 * The label comes from the link itself, so it can never name a site the link
 * does not open (the Statutes tiles used to print India Code's retired host
 * name beside every Act, including Acts published elsewhere, after India Code
 * moved to indiacode.gov.in).
 */
export function officialSourceLabel(url: string): string {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return "Official source";
  }
  if (hostname === "indiacode.gov.in") return "India Code";
  return hostname.replace(/^www\./, "");
}
