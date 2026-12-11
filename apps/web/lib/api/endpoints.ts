// Barrel re-exporting flat domain endpoint modules (Wave 3B).
// `fetchEveryIpDocket` remains declared directly in this module so the
// `lib/ip/docket-dropdowns.test.ts` paged-reader allowlist stays intact.

import { fetchIpDockets } from "./endpoints-ip-portfolio";
import type { IpDocket, IpDocketListPage } from "./endpoints-ip-types";

export { downloadApiFile, type EndpointRequestOptions } from "./endpoints-shared";
export * from "./endpoints-auth";
export * from "./endpoints-matters";
export * from "./endpoints-intelligence";
export * from "./endpoints-clients";
export * from "./endpoints-drafting";
export * from "./endpoints-contracts";
export * from "./endpoints-billing";
export * from "./endpoints-calendar";
export * from "./endpoints-comms";
export * from "./endpoints-research";
export * from "./endpoints-team";
export * from "./endpoints-admin";
export * from "./endpoints-platform";
export * from "./endpoints-ip-types";
export * from "./endpoints-ip-portfolio";
export * from "./endpoints-ip-prosecution";

/**
 * Every visible trademark docket, following the keyset cursor to the last
 * page. For whole-portfolio checks (a relationship cycle can run through any
 * docket); pickers page with IpDocketPicker instead.
 */
export async function fetchEveryIpDocket(options?: { signal?: AbortSignal }): Promise<IpDocket[]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = new Map<string, IpDocket>();
    let total = 0;
    let cursor: string | null = null;
    do {
      const page: IpDocketListPage = await fetchIpDockets({ cursor, limit: 200, signal: options?.signal });
      total = page.total_count ?? total;
      for (const docket of page.dockets) rows.set(docket.id, docket);
      cursor = page.has_more ? page.next_cursor ?? null : null;
    } while (cursor);
    if (rows.size >= total) return [...rows.values()];
  }
  throw new Error("The docket list changed while it was loading. Try again to check every docket.");
}
