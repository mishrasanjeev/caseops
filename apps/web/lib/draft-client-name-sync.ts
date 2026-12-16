/**
 * Propagates a single edited client-name change across all remaining
 * occurrences in a draft body on save (BUG-10).
 *
 * Delegates to the generalized template-agnostic entity sync engine
 * (`draft-entity-sync.ts`, BUG-12) with client-name scope only for
 * backward-compatible callers and unit tests.
 *
 * Strictly scoped to the draft body text — never mutates matter, client,
 * party, or metadata records.
 */

import { syncEditedEntitiesInDraftBody } from "./draft-entity-sync";

export type ClientNameSyncResult = {
  body: string;
  replacementsApplied: number;
  updatedName: string | null;
};

export function syncEditedClientNameInDraftBody(
  originalBody: string,
  editedBody: string,
  clientName: string | null | undefined,
): ClientNameSyncResult {
  const normalizedClient = clientName?.trim() ?? "";
  if (normalizedClient.length < 3 || originalBody === editedBody) {
    return {
      body: editedBody,
      replacementsApplied: 0,
      updatedName: null,
    };
  }
  const result = syncEditedEntitiesInDraftBody(
    originalBody,
    editedBody,
    [{ kind: "client_name", label: "client name", value: normalizedClient }],
    { discoverFromBody: false },
  );
  if (result.replacementsApplied === 0 || result.changes.length === 0) {
    return {
      body: editedBody,
      replacementsApplied: 0,
      updatedName: null,
    };
  }
  return {
    body: result.body,
    replacementsApplied: result.replacementsApplied,
    updatedName: result.changes[0].updatedValue,
  };
}
