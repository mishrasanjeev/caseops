"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import { Card, CardContent } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { apiErrorMessage } from "@/lib/api/config";
import {
  getStorageGovernance,
  updateStorageGovernance,
  type FirmStorageUsageSummary,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";

// Moved here from the Admin page on 5 December 2026 so that page can open on
// people, roles and teams. What the page shows and saves is unchanged.

const GIB = 1024 ** 3;

function humanSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "Unlimited";
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i += 1;
  }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function quotaGbInput(summary: FirmStorageUsageSummary | undefined): string {
  if (!summary || summary.quota_bytes === null) return "";
  const value = summary.quota_bytes / GIB;
  return value.toFixed(2).replace(/\.?0+$/, "");
}

function quotaBytesFromInput(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error("Quota must be a non-negative number of GiB.");
  }
  return Math.round(parsed * GIB);
}

function storageStateLabel(state: string): string {
  if (state === "hard_limit") return "Hard limit";
  if (state === "warning") return "Warning";
  if (state === "unlimited") return "Unlimited";
  return "OK";
}

export default function StoragePage() {
  const queryClient = useQueryClient();
  const canAdmin = useCapability("workspace:admin");
  const [storageQuotaGb, setStorageQuotaGb] = useState("");

  const storageQuery = useQuery({
    queryKey: ["admin", "storage-governance"],
    queryFn: getStorageGovernance,
    enabled: canAdmin,
  });
  useEffect(() => {
    setStorageQuotaGb(quotaGbInput(storageQuery.data));
  }, [storageQuery.data?.quota_bytes]);

  const storageMutation = useMutation({
    mutationFn: () =>
      updateStorageGovernance({
        quotaBytes: quotaBytesFromInput(storageQuotaGb),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(["admin", "storage-governance"], data);
      toast.success("Storage quota updated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update storage quota."));
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/admin"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        Back to admin
      </Link>
      <PageHeader
        eyebrow="Admin"
        title="Storage"
        description="How much space this workspace's files use, the firm's limit, and its largest matters and files."
      />
      {canAdmin ? (
        <Card data-testid="storage-governance-card">
        <CardContent className="pt-6">
          {storageQuery.isPending ? (
            <p className="text-sm text-[var(--color-mute)]">
              Loading storage usage...
            </p>
          ) : storageQuery.data ? (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 md:grid-cols-4">
                <div className="rounded-md border border-[var(--color-line)] px-3 py-2">
                  <div className="text-xs text-[var(--color-mute)]">Used</div>
                  <div className="text-lg font-semibold text-[var(--color-ink)]">
                    {humanSize(storageQuery.data.used_bytes)}
                  </div>
                </div>
                <div className="rounded-md border border-[var(--color-line)] px-3 py-2">
                  <div className="text-xs text-[var(--color-mute)]">Quota</div>
                  <div className="text-lg font-semibold text-[var(--color-ink)]">
                    {humanSize(storageQuery.data.quota_bytes)}
                  </div>
                </div>
                <div className="rounded-md border border-[var(--color-line)] px-3 py-2">
                  <div className="text-xs text-[var(--color-mute)]">Remaining</div>
                  <div className="text-lg font-semibold text-[var(--color-ink)]">
                    {humanSize(storageQuery.data.remaining_bytes)}
                  </div>
                </div>
                <div className="rounded-md border border-[var(--color-line)] px-3 py-2">
                  <div className="text-xs text-[var(--color-mute)]">State</div>
                  <div className="text-lg font-semibold text-[var(--color-ink)]">
                    {storageStateLabel(storageQuery.data.state)}
                  </div>
                </div>
              </div>

              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  storageMutation.mutate();
                }}
              >
                <div className="flex min-w-48 flex-col gap-1.5">
                  <Label htmlFor="storage-quota-gb">
                    Firm quota in GiB
                  </Label>
                  <Input
                    id="storage-quota-gb"
                    type="number"
                    min={0}
                    step="0.01"
                    value={storageQuotaGb}
                    onChange={(event) => setStorageQuotaGb(event.target.value)}
                    placeholder="Blank for unlimited"
                    data-testid="storage-quota-input"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={storageMutation.isPending}
                  data-testid="storage-quota-save"
                >
                  {storageMutation.isPending ? "Saving..." : "Save quota"}
                </Button>
              </form>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                    Usage by matter
                  </h2>
                  {/* The API returns the 25 largest matters (storage_governance). */}
                  <CappedList
                    items={storageQuery.data.usage_by_matter}
                    cap={5}
                    noun="matters"
                    serverLimit={25}
                    limitNote="Only the 25 largest matters are returned."
                    testId="storage-usage-by-matter-cap"
                    className="mt-1"
                  >
                    {(visibleMatters) => (
                  <div className="mt-2 overflow-hidden rounded-md border border-[var(--color-line)]">
                    {visibleMatters.map((matter) => (
                      <div
                        key={matter.matter_id}
                        className="flex items-center justify-between gap-3 border-b border-[var(--color-line-2)] px-3 py-2 text-sm last:border-0"
                      >
                        <span className="min-w-0 truncate">
                          {matter.matter_code} - {matter.matter_title}
                        </span>
                        <span className="shrink-0 text-[var(--color-mute)]">
                          {humanSize(matter.used_bytes)}
                        </span>
                      </div>
                    ))}
                    {storageQuery.data.usage_by_matter.length === 0 ? (
                      <div className="px-3 py-2 text-sm text-[var(--color-mute)]">
                        No stored matter files yet.
                      </div>
                    ) : null}
                  </div>
                    )}
                  </CappedList>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                    Largest files
                  </h2>
                  {/* The API returns the 10 largest files (storage_governance). */}
                  <CappedList
                    items={storageQuery.data.largest_files}
                    cap={5}
                    noun="files"
                    serverLimit={10}
                    limitNote="Only the 10 largest files are returned."
                    testId="storage-largest-files-cap"
                    className="mt-1"
                  >
                    {(visibleFiles) => (
                  <div className="mt-2 overflow-hidden rounded-md border border-[var(--color-line)]">
                    {visibleFiles.map((file) => (
                      <div
                        key={file.attachment_id}
                        className="flex items-center justify-between gap-3 border-b border-[var(--color-line-2)] px-3 py-2 text-sm last:border-0"
                      >
                        <span className="min-w-0 truncate">
                          {file.original_filename}
                        </span>
                        <span className="shrink-0 text-[var(--color-mute)]">
                          {humanSize(file.size_bytes)}
                        </span>
                      </div>
                    ))}
                    {storageQuery.data.largest_files.length === 0 ? (
                      <div className="px-3 py-2 text-sm text-[var(--color-mute)]">
                        No files to report.
                      </div>
                    ) : null}
                  </div>
                    )}
                  </CappedList>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-mute)]">
              Storage usage could not be loaded.
            </p>
          )}
        </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-[var(--color-mute)]" data-testid="storage-not-allowed">
              Only a workspace owner or admin can see storage use.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
