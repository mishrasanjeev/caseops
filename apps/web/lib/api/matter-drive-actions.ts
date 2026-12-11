import { apiRequest } from "./client";
import {
  fetchDriveCandidateContent,
  fetchDriveCandidatePreview,
  type DriveCandidatePreviewResponse,
} from "./mailbox-drive-preview";
import {
  driveCandidateListResponse,
  driveCandidateSyncResponse,
  type DriveCandidateRecord,
} from "./schemas";

export type DriveCandidatePreview = DriveCandidatePreviewResponse;
export { fetchDriveCandidateContent, fetchDriveCandidatePreview };

/**
 * Find an existing Google Drive candidate matching `providerFileId`, syncing
 * metadata once if the candidate queue has not ingested it yet.
 */
export async function ensureGoogleDriveCandidate(
  providerFileId: string,
): Promise<DriveCandidateRecord | null> {
  const qs = new URLSearchParams({ provider: "google_drive", limit: "100" });
  const existingRaw = await apiRequest<unknown>(`/api/drive/candidates?${qs.toString()}`);
  const existing = driveCandidateListResponse.parse(existingRaw);
  const matched = existing.candidates.find(
    (candidate) => candidate.provider_file_id === providerFileId,
  );
  if (matched) return matched;

  const syncedRaw = await apiRequest<unknown>("/api/drive/google/candidates/sync", {
    method: "POST",
    body: { limit: 50 },
  });
  const synced = driveCandidateSyncResponse.parse(syncedRaw);
  return (
    synced.candidates.find(
      (candidate) => candidate.provider_file_id === providerFileId,
    ) ?? null
  );
}

/**
 * Import a reviewed Google Drive candidate directly into a matter as a MatterAttachment.
 */
export async function importGoogleDriveCandidateToMatter(input: {
  candidateId: string;
  matterId: string;
}): Promise<DriveCandidateRecord> {
  const data = await apiRequest<{ candidate?: unknown }>(
    `/api/drive/candidates/${encodeURIComponent(input.candidateId)}`,
    {
      method: "PATCH",
      body: {
        action: "import_file",
        matter_id: input.matterId,
      },
    },
  );
  return driveCandidateSyncResponse.shape.candidates.element.parse(data.candidate);
}
