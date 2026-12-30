"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, RotateCcw, X } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { IconButton } from "@/components/ui/IconButton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { apiErrorMessage } from "@/lib/api/config";
import {
  listRecipientNotifications,
  updateRecipientNotification,
  type RecipientNotification,
} from "@/lib/api/in-app-notifications";
import { formatLegalDateTime } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";

export interface DocketAlertContext {
  markName?: string | null;
  docketTitle?: string | null;
  applicationNumber?: string | null;
  classes?: number[] | null;
}

interface ParsedAlertCard {
  cleanedBody: string;
  markName: string | null;
  applicationNumber: string | null;
  classesText: string | null;
  applicant: string | null;
  urgency: string | null;
  sourceDate: string | null;
  notVerifiedLegalDeadline: boolean;
}

function normalizeIsoDateInText(input: string): string {
  return input.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3-$2-$1");
}

function normalizeUrgencyGrammar(input: string): string {
  return input
    .replace(/\bRenewal due in -1 days?\b/gi, "Renewal overdue by 1 day")
    .replace(/\bRenewal due in -(\d+) days?\b/gi, "Renewal overdue by $1 days")
    .replace(/\bRenewal due in 1 days\b/gi, "Renewal due in 1 day")
    .replace(/\b1 days remaining\b/gi, "1 day remaining");
}

export function parseAlertCardDetails(
  rawBody: string | null,
  docketContext?: DocketAlertContext,
): ParsedAlertCard {
  if (!rawBody) {
    return {
      cleanedBody: "",
      markName: docketContext?.markName || docketContext?.docketTitle || null,
      applicationNumber: docketContext?.applicationNumber || null,
      classesText:
        docketContext?.classes && docketContext.classes.length > 0
          ? docketContext.classes.join(", ")
          : null,
      applicant: null,
      urgency: null,
      sourceDate: null,
      notVerifiedLegalDeadline: false,
    };
  }

  // Strip raw internal route paths dumped at the end of historical alert text.
  const withoutInternalPath = rawBody
    .replace(/\s*\/app\/[A-Za-z0-9/_?=&-]+\s*$/g, "")
    .trim();
  const normalizedBody = normalizeUrgencyGrammar(
    normalizeIsoDateInText(withoutInternalPath),
  );

  const notVerifiedLegalDeadline = /not a verified legal deadline/i.test(normalizedBody);
  const appMatch = normalizedBody.match(
    /;\s*application\s+(.+?)(?=;|\.\s+(?:Renewal|Source|\d+\s+days?)|$)/i,
  );
  const classesMatch = normalizedBody.match(
    /;\s*class(?:es)?\s+(.+?)(?=;|\.\s+(?:Renewal|Source|\d+\s+days?)|$)/i,
  );
  const applicantMatch = normalizedBody.match(
    /;\s*applicant\s+(.+?)(?=;|\.\s+(?:Renewal|Source|\d+\s+days?)|$)/i,
  );
  const sourceDateMatch = normalizedBody.match(
    /Source(?:\s+renewal)?\s+date\s+(\d{2}-\d{2}-\d{4})/i,
  );
  const urgencyMatch = normalizedBody.match(
    /\b(Renewal\s+(?:due\s+(?:today|in\s+\d+\s+days?)|overdue\s+by\s+\d+\s+days?)|\d+\s+days?\s+(?:remaining|overdue)\s+on\s+the\s+alert\s+date)\b/i,
  );

  let markName: string | null = null;
  if (appMatch) {
    const firstSegment = normalizedBody.split(";")[0]?.trim() ?? "";
    if (firstSegment) markName = firstSegment;
  }

  const isGenericHearingStub = /^A hearing reminder is due\.\s*Open CaseOps for the details\.?$/i.test(
    withoutInternalPath,
  );
  const fallbackMark = docketContext?.markName || docketContext?.docketTitle || null;
  const fallbackApp = docketContext?.applicationNumber || null;
  const fallbackClasses =
    docketContext?.classes && docketContext.classes.length > 0
      ? docketContext.classes.join(", ")
      : null;

  let displayBody = normalizedBody
    .replace(/;\s*application\s+/gi, "; Application ")
    .replace(/;\s*classes\s+(\d+)(?=[.;]|$)/gi, "; Class $1")
    .replace(/;\s*classes\s+/gi, "; Classes ")
    .replace(/;\s*applicant\s+/gi, "; Applicant ");

  if (isGenericHearingStub && (fallbackMark || fallbackApp || fallbackClasses)) {
    const contextBits: string[] = [];
    if (fallbackMark) contextBits.push(fallbackMark);
    if (fallbackApp) contextBits.push(`Application ${fallbackApp}`);
    if (fallbackClasses) {
      contextBits.push(
        `${fallbackClasses.includes(",") ? "Classes" : "Class"} ${fallbackClasses}`,
      );
    }
    displayBody = `${contextBits.join("; ")}. ${normalizedBody}`;
  }

  return {
    cleanedBody: displayBody,
    markName: markName || (isGenericHearingStub ? fallbackMark : null),
    applicationNumber: appMatch?.[1]?.trim() || (isGenericHearingStub ? fallbackApp : null),
    classesText: classesMatch?.[1]?.trim() || (isGenericHearingStub ? fallbackClasses : null),
    applicant: applicantMatch?.[1]?.trim() || null,
    urgency: urgencyMatch?.[1]?.trim() || null,
    sourceDate: sourceDateMatch?.[1]?.trim() || null,
    notVerifiedLegalDeadline,
  };
}

export function InAppNotificationCenter({
  docketId,
  membershipId,
  docketContext,
}: {
  docketId: string;
  membershipId: string | null;
  docketContext?: DocketAlertContext;
}) {
  const client = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  const [cursors, setCursors] = useState<Array<string | null>>([null]);
  const key = ["in-app-notifications", membershipId, docketId];
  const query = useQuery({
    queryKey: [...key, dismissed, cursors.at(-1)],
    queryFn: () => listRecipientNotifications({ docketId, dismissed, cursor: cursors.at(-1) }),
    retry: false,
    enabled: Boolean(membershipId),
  });
  const change = useMutation({
    mutationFn: ({
      note,
      status,
    }: {
      note: RecipientNotification;
      status: RecipientNotification["status"];
    }) =>
      updateRecipientNotification({
        docketId,
        notificationId: note.id,
        expectedStatus: note.status,
        status,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: key });
      await client.invalidateQueries({ queryKey: ["ip", "portfolio"] });
      await client.invalidateQueries({ queryKey: ["recipient-inbox", "bell"] });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: key });
    },
  });

  const items = query.isError ? [] : (query.data?.items ?? []);
  const showPagination = cursors.length > 1 || Boolean(query.data?.next_cursor);

  const renderAlertList = (isDismissedTab: boolean) => (
    <div className="space-y-3 pt-2">
      {!membershipId ? (
        <p className="text-sm text-[var(--color-mute)]">Sign in to view your in-app alerts.</p>
      ) : null}
      {query.isLoading ? (
        <p role="status" className="text-sm text-[var(--color-mute)]">
          Loading alerts...
        </p>
      ) : null}
      {query.isError ? (
        <p role="alert" className="break-words text-sm text-[var(--color-danger-700)]">
          {apiErrorMessage(query.error, "Could not load alerts.")}
        </p>
      ) : null}
      {change.isError ? (
        <p role="alert" className="break-words text-sm text-[var(--color-danger-700)]">
          {apiErrorMessage(change.error, "Could not update alert.")}
        </p>
      ) : null}
      {membershipId && !query.isLoading && !query.isError && items.length === 0 ? (
        <p className="text-sm text-[var(--color-mute)]">
          {isDismissedTab ? "No dismissed alerts." : "No current alerts."}
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="min-w-0 divide-y divide-[var(--color-line)]">
          {items.map((note) => {
            const parsed = parseAlertCardDetails(note.body, docketContext);
            const displayTitle = note.title?.trim() || "Docket alert";
            const isUnread = note.status === "unread";
            const hasStructuredMeta = Boolean(
              parsed.markName ||
                parsed.applicationNumber ||
                parsed.classesText ||
                parsed.sourceDate ||
                parsed.urgency,
            );
            return (
              <li
                key={note.id}
                data-testid={`in-app-notification-${note.id}`}
                className="min-w-0 py-3"
              >
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <h4 className="min-w-0 break-words text-sm font-semibold text-[var(--color-ink)]">
                    {displayTitle}
                  </h4>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {parsed.urgency ? (
                      <Badge
                        tone={/overdue|today/i.test(parsed.urgency) ? "warning" : "brand"}
                      >
                        {parsed.urgency}
                      </Badge>
                    ) : null}
                    <Badge tone={isUnread ? "brand" : "neutral"}>
                      {enumLabel(note.status)}
                    </Badge>
                  </div>
                </div>
                {hasStructuredMeta ? (
                  <dl
                    className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-mute)]"
                    data-testid={`in-app-notification-meta-${note.id}`}
                  >
                    {parsed.markName ? (
                      <div className="flex gap-1">
                        <dt className="font-medium text-[var(--color-ink)]">Record:</dt>
                        <dd>{parsed.markName}</dd>
                      </div>
                    ) : null}
                    {parsed.applicationNumber ? (
                      <div className="flex gap-1">
                        <dt className="font-medium text-[var(--color-ink)]">Application:</dt>
                        <dd className="tabular-nums">{parsed.applicationNumber}</dd>
                      </div>
                    ) : null}
                    {parsed.classesText ? (
                      <div className="flex gap-1">
                        <dt className="font-medium text-[var(--color-ink)]">
                          {parsed.classesText.includes(",") ? "Classes:" : "Class:"}
                        </dt>
                        <dd className="tabular-nums">{parsed.classesText}</dd>
                      </div>
                    ) : null}
                    {parsed.applicant ? (
                      <div className="flex gap-1">
                        <dt className="font-medium text-[var(--color-ink)]">Applicant:</dt>
                        <dd>{parsed.applicant}</dd>
                      </div>
                    ) : null}
                    {parsed.sourceDate ? (
                      <div className="flex gap-1">
                        <dt className="font-medium text-[var(--color-ink)]">Source date:</dt>
                        <dd className="tabular-nums">{parsed.sourceDate}</dd>
                      </div>
                    ) : null}
                  </dl>
                ) : null}
                {parsed.cleanedBody ? (
                  <p
                    className="mt-1.5 whitespace-pre-wrap break-words text-sm text-[var(--color-ink)]"
                    data-testid={`in-app-notification-body-${note.id}`}
                  >
                    {parsed.cleanedBody}
                  </p>
                ) : null}
                {parsed.notVerifiedLegalDeadline ? (
                  <p className="mt-1.5 inline-flex items-center gap-1 rounded bg-[var(--color-warning-50,#fffbeb)] px-2 py-0.5 text-xs font-medium text-[var(--color-warning-800,#92400e)]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    Source date only — not a verified legal deadline
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <time
                    className="text-xs text-[var(--color-mute)]"
                    dateTime={note.created_at}
                  >
                    {formatLegalDateTime(note.created_at)}
                  </time>
                  {note.read_at ? (
                    <span className="text-xs text-[var(--color-mute)]">
                      · Read {formatLegalDateTime(note.read_at)}
                    </span>
                  ) : null}
                  {note.status === "unread" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={change.isPending}
                      onClick={() => change.mutate({ note, status: "read" })}
                    >
                      <Check className="h-4 w-4" aria-hidden />
                      Mark read
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate({ note, status: isDismissedTab ? "unread" : "dismissed" })
                    }
                  >
                    {isDismissedTab ? (
                      <RotateCcw className="h-4 w-4" aria-hidden />
                    ) : (
                      <X className="h-4 w-4" aria-hidden />
                    )}
                    {isDismissedTab ? "Restore alert" : "Dismiss alert"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {showPagination ? (
        <div className="flex items-center gap-2 pt-1">
          <IconButton
            label="Previous alerts"
            type="button"
            size="sm"
            variant="ghost"
            disabled={cursors.length === 1 || query.isFetching}
            onClick={() => setCursors((current) => current.slice(0, -1))}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </IconButton>
          <IconButton
            label="Next alerts"
            type="button"
            size="sm"
            variant="ghost"
            disabled={!query.data?.next_cursor || query.isFetching}
            onClick={() => setCursors((current) => [...current, query.data!.next_cursor])}
          >
            <ArrowRight className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
      ) : null}
    </div>
  );

  return (
    <Card
      role="region"
      className="min-w-0 xl:col-span-2"
      aria-label="Your in-app alerts"
      data-testid="ip-recipient-notifications"
    >
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Your in-app alerts</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        <Tabs
          value={dismissed ? "dismissed" : "active"}
          onValueChange={(value) => {
            setDismissed(value === "dismissed");
            setCursors([null]);
            change.reset();
          }}
        >
          <TabsList aria-label="Notification status">
            <TabsTrigger value="active">Active alerts</TabsTrigger>
            <TabsTrigger value="dismissed">Dismissed alerts</TabsTrigger>
          </TabsList>
          <TabsContent value="active">{!dismissed ? renderAlertList(false) : null}</TabsContent>
          <TabsContent value="dismissed">{dismissed ? renderAlertList(true) : null}</TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

