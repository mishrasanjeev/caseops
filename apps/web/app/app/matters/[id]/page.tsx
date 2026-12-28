"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChevronDown,
  ClipboardList,
  Loader2,
  MessageSquareText,
  Pencil,
  Save,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";

import { CounselRecommendationsCard } from "@/components/app/CounselRecommendationsCard";
import { ClientPicker } from "@/components/clients/ClientPicker";
import { BenchStrategyPanel } from "@/components/matter/BenchStrategyPanel";
import { ConflictCheckCard } from "@/components/matters/ConflictCheckCard";
import { MatterClientsCard, useMatterClients } from "@/components/matters/MatterClientsCard";
import { MatterForumCard } from "@/components/matters/MatterForumCard";
import { MatterTagsSection } from "@/components/matters/MatterTagsSection";
import { NextActionCard } from "@/components/matters/NextActionCard";
import { OrderBadges } from "@/components/matters/OrderBadges";
import { ScheduleHearingDialog } from "@/components/matters/ScheduleHearingDialog";
import { MatterIpLinksPanel } from "@/components/ip/IpMatterLinksPanel";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import { EmptyState } from "@/components/ui/EmptyState";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PersonPicker, personLabel } from "@/components/ui/PersonPicker";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  assignClientToMatter,
  fetchResponsibleLawyerCandidates,
  listCompanyUsers,
  updateMatter,
} from "@/lib/api/endpoints";
import { CLIENT_KYC_LINK_REQUIRED_MESSAGE } from "@/lib/api/matters-ext";
import type { Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import {
  formatLegalDate,
  formatLegalDateTime,
  hearingTimeLabel,
  isCalendarDate,
  todayLocalDateInput,
} from "@/lib/dates";
import {
  caseNumberError,
  cnrError,
  ipIdentifierError,
  meaningfulTextError,
  personOrOrgNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
import {
  claimAmountInputValue,
  claimCurrencyOptions,
  formatClaimAmount,
  parseClaimAmountInput,
} from "@/lib/matter-claim";
import { MATTER_CODE_MESSAGE, normalizeMatterCodeInput } from "@/lib/matter-code";
import { externalHref, internalAppHref } from "@/lib/safe-href";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import {
  UnsavedDraftBanner,
  UnsavedNavigationDialog,
  useUnsavedChangesGuard,
} from "@/lib/use-unsaved-changes-guard";
import {
  DISPOSED_MATTER_LABEL,
  enumLabel,
  forumLevelLabel,
} from "@/lib/display-labels";

const COURT_ORDER_SOURCE_LABELS: Record<string, string> = {
  delhi_high_court_live: "Delhi High Court",
  delhi_high_court_recent_judgments: "Delhi High Court",
  bombay_high_court_live: "Bombay High Court",
  bombay_high_court_recent_orders_judgments: "Bombay High Court",
  karnataka_high_court_live: "Karnataka High Court",
  karnataka_high_court_latest_judgments: "Karnataka High Court",
  madras_high_court_live: "Madras High Court",
  madras_high_court_operational_orders: "Madras High Court",
  telangana_high_court_live: "Telangana High Court",
  telangana_high_court_judgments: "Telangana High Court",
  supreme_court_live: "Supreme Court of India",
  supreme_court_latest_orders: "Supreme Court of India",
  ecourts_live: "eCourts",
  "ecourts-hc": "eCourts (High Courts)",
  "ecourts-sc": "eCourts (Supreme Court)",
  manual_upload: "Manual upload",
  manual_remarks: "Manual remarks",
};

/** BUG-015: Human-friendly court order source without raw snake_case or _live suffix. */
function formatCourtOrderSource(source: string | null | undefined): string {
  if (!source?.trim()) return "";
  const normalized = source.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(COURT_ORDER_SOURCE_LABELS, normalized)) {
    return COURT_ORDER_SOURCE_LABELS[normalized];
  }
  const withoutLive = normalized.replace(/(?:_live|_orders|_judgments|_operational)+$/i, "");
  return enumLabel(withoutLive || source);
}

/** Extract bare YYYY-MM-DD calendar date from a hearing's date fields. */
function hearingCalendarDate(hearing: {
  hearing_on?: string | null;
  scheduled_for?: string | null;
  listing_date?: string | null;
}): string | null {
  const raw = hearing.hearing_on ?? hearing.scheduled_for ?? hearing.listing_date;
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match ? match[1] : null;
}

function formatDate(
  value: string | null | undefined,
  withTime = false,
): string {
  if (!value) return "—";
  // Standardized DD-MM-YYYY / DD-MM-YYYY, HH:MM (BUG-044).
  if (!withTime || isCalendarDate(value)) {
    return formatLegalDate(value);
  }
  return formatLegalDateTime(value);
}

type MatterEditDraft = {
  title: string;
  matterCode: string;
  clientName: string;
  /** An existing client to link as primary on save; replaces clientName. */
  linkClientId: string;
  linkClientKycStatus: string | null;
  opposingParty: string;
  caseNumber: string;
  temporaryECaseNumber: string;
  filingDate: string;
  cnrNumber: string;
  status: "intake" | "active" | "on_hold" | "disposed";
  practiceArea: string;
  courtForumNumber: string;
  itemNumber: string;
  judgeName: string;
  nextHearingOn: string;
  /** Claim in major units as typed ("2,50,000.50"); blank clears it. */
  claimAmount: string;
  claimCurrency: string;
  claimNotes: string;
  /** Membership id of the responsible lawyer; blank means none. */
  responsibleLawyerId: string;
  description: string;
};

const STATUS_OPTIONS: Array<{
  value: MatterEditDraft["status"];
  label: string;
}> = [
  { value: "intake", label: "Intake" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
];

const MATTER_EDIT_DETAIL_ERROR_KEYS: Array<keyof MatterEditDraft> = [
  "opposingParty",
  "temporaryECaseNumber",
  "filingDate",
  "caseNumber",
  "cnrNumber",
  "courtForumNumber",
  "itemNumber",
  "judgeName",
  "nextHearingOn",
  "claimAmount",
  "claimNotes",
  "description",
];

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function draftFromMatter(matter: Matter): MatterEditDraft {
  return {
    title: matter.title ?? "",
    matterCode: matter.matter_code ?? "",
    clientName: matter.client_name ?? "",
    linkClientId: "",
    linkClientKycStatus: null,
    opposingParty: matter.opposing_party ?? "",
    caseNumber: matter.case_number ?? "",
    temporaryECaseNumber: matter.temporary_e_case_number ?? "",
    filingDate: matter.filing_date ?? "",
    cnrNumber: matter.cnr_number ?? "",
    status: matter.status as MatterEditDraft["status"],
    practiceArea: matter.practice_area ?? "",
    courtForumNumber: matter.court_forum_number ?? "",
    itemNumber: matter.item_number ?? "",
    judgeName: matter.judge_name ?? "",
    nextHearingOn: matter.next_hearing_on ?? "",
    claimAmount: claimAmountInputValue(matter.claim_amount_minor),
    claimCurrency: matter.claim_currency || "INR",
    claimNotes: matter.claim_amount_notes ?? "",
    responsibleLawyerId: matter.responsible_lawyer_membership_id ?? "",
    description: matter.description ?? "",
  };
}

type MatterUpdateInput = Parameters<typeof updateMatter>[0];

/** Build a PATCH from fields the user actually changed.
 *
 * Sending a whole record from a stale editor was the primary accidental
 * reopening path: a title edit could replay an old Active status after another
 * user disposed the matter. The timestamp precondition is still mandatory,
 * but omitting untouched fields also makes the intent explicit.
 */
function buildMatterUpdateInput(
  matterId: string,
  matter: Matter,
  draft: MatterEditDraft,
): MatterUpdateInput {
  const input: MatterUpdateInput = {
    matterId,
    expected_updated_at: matter.updated_at,
  };
  const title = draft.title.trim();
  const matterCode = normalizeMatterCodeInput(draft.matterCode);
  const practiceArea = draft.practiceArea.trim();
  const clientName = blankToNull(draft.clientName);
  const opposingParty = blankToNull(draft.opposingParty);
  const caseNumber = blankToNull(draft.caseNumber);
  const temporaryECaseNumber = blankToNull(draft.temporaryECaseNumber);
  const filingDate = draft.filingDate || null;
  const cnrNumber = blankToNull(draft.cnrNumber);
  const courtForumNumber = blankToNull(draft.courtForumNumber);
  const itemNumber = blankToNull(draft.itemNumber);
  const judgeName = blankToNull(draft.judgeName);
  const nextHearingOn = draft.nextHearingOn || null;
  const description = blankToNull(draft.description);

  if (title !== matter.title) input.title = title;
  if (matterCode !== matter.matter_code) input.matter_code = matterCode;
  // A linked client's name reaches client_name through the link itself.
  if (!draft.linkClientId && clientName !== (matter.client_name ?? null))
    input.client_name = clientName;
  if (opposingParty !== (matter.opposing_party ?? null)) {
    input.opposing_party = opposingParty;
  }
  if (caseNumber !== (matter.case_number ?? null))
    input.case_number = caseNumber;
  if (temporaryECaseNumber !== (matter.temporary_e_case_number ?? null))
    input.temporary_e_case_number = temporaryECaseNumber;
  if (filingDate !== (matter.filing_date ?? null))
    input.filing_date = filingDate;
  if (cnrNumber !== (matter.cnr_number ?? null)) input.cnr_number = cnrNumber;
  if (practiceArea !== (matter.practice_area ?? "")) {
    input.practice_area = practiceArea;
  }
  if (courtForumNumber !== (matter.court_forum_number ?? null)) {
    input.court_forum_number = courtForumNumber;
  }
  if (itemNumber !== (matter.item_number ?? null)) {
    input.item_number = itemNumber;
  }
  if (judgeName !== (matter.judge_name ?? null)) input.judge_name = judgeName;
  if (nextHearingOn !== (matter.next_hearing_on ?? null)) {
    input.next_hearing_on = nextHearingOn;
  }
  if (description !== (matter.description ?? null))
    input.description = description;
  // The form refuses to submit an unparseable amount (claimDraftError), so a
  // failed parse here only means "leave the stored claim alone".
  const claim = parseClaimAmountInput(draft.claimAmount);
  if (claim.ok && claim.minor !== (matter.claim_amount_minor ?? null)) {
    input.claim_amount_minor = claim.minor;
  }
  if (draft.claimCurrency !== (matter.claim_currency || "INR")) {
    input.claim_currency = draft.claimCurrency;
  }
  const claimNotes = blankToNull(draft.claimNotes);
  if (claimNotes !== (matter.claim_amount_notes ?? null)) {
    input.claim_amount_notes = claimNotes;
  }
  const responsibleLawyerId = draft.responsibleLawyerId || null;
  if (responsibleLawyerId !== (matter.responsible_lawyer_membership_id ?? null)) {
    input.responsible_lawyer_membership_id = responsibleLawyerId;
  }
  if (
    draft.status !== matter.status &&
    draft.status !== "disposed" &&
    matter.status !== "disposed"
  ) {
    input.status = draft.status;
  }
  return input;
}

/** Why the typed claim cannot be saved, or null. */
function claimDraftError(draft: MatterEditDraft): string | null {
  const claim = parseClaimAmountInput(draft.claimAmount);
  return claim.ok ? null : claim.error;
}

const MATTER_CODE_PATTERN = /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])$/;

function courtForumNumberError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes("##")) {
    return "Court / forum number contains unsupported special characters; use letters, numbers, spaces, or separators (-, /, ., _, :).";
  }
  if (trimmed.length > 120) {
    return "Court / forum number must be at most 120 characters.";
  }
  const probe = trimmed.replace(/#(?=[A-Za-z0-9])/g, "");
  return ipIdentifierError(probe, "Court / forum number", {
    required: false,
    minLength: 1,
    maxLength: 120,
  });
}

/** BUG-008 / BUG-007: Field-wise validation on Edit Matter for all changed/required fields. */
function validateMatterEditDraft(
  draft: MatterEditDraft,
  base: Matter,
): Partial<Record<keyof MatterEditDraft, string>> {
  const errors: Partial<Record<keyof MatterEditDraft, string>> = {};
  const titleErr = meaningfulTextError(draft.title, "Title", {
    required: true,
    minLength: 3,
    maxLength: 255,
  });
  if (titleErr) errors.title = titleErr;

  const normalizedCode = normalizeMatterCodeInput(draft.matterCode);
  if (normalizedCode.includes("--")) {
    errors.matterCode = "Matter code cannot contain consecutive hyphens ('--').";
  } else if (
    normalizedCode.length < 2 ||
    normalizedCode.length > 80 ||
    !MATTER_CODE_PATTERN.test(normalizedCode)
  ) {
    errors.matterCode = MATTER_CODE_MESSAGE;
  }

  const practiceErr = meaningfulTextError(draft.practiceArea, "Practice area", {
    required: true,
    minLength: 2,
    maxLength: 120,
  });
  if (practiceErr) errors.practiceArea = practiceErr;

  if (draft.linkClientId && draft.linkClientKycStatus && draft.linkClientKycStatus !== "verified") {
    errors.linkClientId = CLIENT_KYC_LINK_REQUIRED_MESSAGE;
  }

  if (!draft.linkClientId && draft.clientName.trim() !== (base.client_name ?? "").trim()) {
    const err = personOrOrgNameError(draft.clientName, "Client name", {
      minLength: 2,
      maxLength: 255,
    });
    if (err) errors.clientName = err;
  }
  if (draft.opposingParty.trim() !== (base.opposing_party ?? "").trim()) {
    const err = personOrOrgNameError(draft.opposingParty, "Opposing party", {
      minLength: 2,
      maxLength: 255,
    });
    if (err) errors.opposingParty = err;
  }
  if (draft.caseNumber.trim() !== (base.case_number ?? "").trim()) {
    const err = caseNumberError(draft.caseNumber, "Case number");
    if (err) errors.caseNumber = err;
  }
  if (draft.temporaryECaseNumber.trim() !== (base.temporary_e_case_number ?? "").trim()) {
    const err = caseNumberError(draft.temporaryECaseNumber, "Temporary E-Case number");
    if (err) errors.temporaryECaseNumber = err;
  }
  if (draft.filingDate !== (base.filing_date ?? "")) {
    const err = validCalendarDateError(draft.filingDate, "Date of filing");
    if (err) errors.filingDate = err;
  }
  if (draft.cnrNumber.trim() !== (base.cnr_number ?? "").trim()) {
    const err = cnrError(draft.cnrNumber);
    if (err) errors.cnrNumber = err;
  }
  if (draft.courtForumNumber.trim() !== (base.court_forum_number ?? "").trim()) {
    const err = courtForumNumberError(draft.courtForumNumber);
    if (err) errors.courtForumNumber = err;
  }
  if (draft.judgeName.trim() !== (base.judge_name ?? "").trim()) {
    const err = personOrOrgNameError(draft.judgeName, "Judge / bench", {
      minLength: 2,
      maxLength: 255,
    });
    if (err) errors.judgeName = err;
  }
  if (draft.nextHearingOn !== (base.next_hearing_on ?? "")) {
    const err = validCalendarDateError(draft.nextHearingOn, "Next hearing");
    if (err) errors.nextHearingOn = err;
  }
  if (draft.claimNotes.trim() !== (base.claim_amount_notes ?? "").trim()) {
    const err = meaningfulTextError(draft.claimNotes, "Claim notes", {
      minLength: 2,
      maxLength: 2000,
      allowMultiline: true,
    });
    if (err) errors.claimNotes = err;
  }
  if (draft.description.trim() !== (base.description ?? "").trim()) {
    const err = meaningfulTextError(draft.description, "Summary", {
      minLength: 2,
      maxLength: 4000,
      allowMultiline: true,
    });
    if (err) errors.description = err;
  }
  const claimErr = claimDraftError(draft);
  if (claimErr) errors.claimAmount = claimErr;
  return errors;
}

function hasMatterChanges(input: MatterUpdateInput): boolean {
  return Object.keys(input).some(
    (key) => key !== "matterId" && key !== "expected_updated_at",
  );
}

type MatterSaveInput = { input: MatterUpdateInput; linkClientId: string };

/** The matter details saved, then linking the chosen client failed. */
class ClientLinkAfterSaveError extends Error {}

function MatterDetail({
  label,
  value,
  href,
}: {
  label: string;
  value: string | null | undefined;
  href?: string | null;
}) {
  return (
    // One ruled row to a detail: the name on the left, the value beside it.
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 border-b border-[var(--color-line-2)] py-1.5">
      <div className="text-xs leading-5 text-[var(--color-mute)]">
        {label}
      </div>
      <div
        title={value || undefined}
        className="break-words text-sm text-[var(--color-ink)]"
      >
        {value && href ? (
          // BUG-007 (2026-12-21): navigate to internal Case Tracking in the same browser tab.
          <Link
            href={href}
            title={value}
            className="font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
          >
            {value}
          </Link>
        ) : (
          value || "-"
        )}
      </div>
    </div>
  );
}

/** The responsible lawyer's name from the workspace payload or staff directory. */
function ResponsibleLawyerDetail({
  membershipId,
  embeddedName,
  embeddedEmail,
  hasEmbeddedName = false,
}: {
  membershipId: string | null | undefined;
  embeddedName?: string | null;
  embeddedEmail?: string | null;
  hasEmbeddedName?: boolean;
}) {
  const users = useQuery({
    queryKey: ["company-users"],
    queryFn: () => listCompanyUsers(),
    enabled: Boolean(membershipId) && !hasEmbeddedName,
    staleTime: 5 * 60_000,
  });
  const person = (users.data?.users ?? []).find((user) => user.membership_id === membershipId);
  const embeddedLabel = embeddedName
    ? embeddedEmail
      ? `${embeddedName} — ${embeddedEmail}`
      : embeddedName
    : null;
  const value = !membershipId
    ? null
    : hasEmbeddedName
      ? embeddedLabel || "A former member of this workspace"
      : person
        ? personLabel(person)
        : users.isPending
          ? "Loading…"
          : users.isError
            ? "Could not load the staff list"
            : "A former member of this workspace";
  return <MatterDetail label="Responsible lawyer" value={value} />;
}

function caseTrackingHrefForMatter(matter: {
  id: string;
  court_name?: string | null;
  cnr_number?: string | null;
  case_number?: string | null;
}): string | null {
  if (!matter.cnr_number && !(matter.case_number && matter.court_name)) return null;
  const params = new URLSearchParams({ matterId: matter.id });
  if (matter.cnr_number) params.set("cnr", matter.cnr_number);
  if (matter.case_number) params.set("caseNumber", matter.case_number);
  if (matter.court_name) params.set("court", matter.court_name);
  return `/app/case-tracking?${params.toString()}`;
}

/** States how much of a capped overview summary is shown and links to the full tab. */
function OverviewSummaryCount({
  shown,
  total,
  noun,
  href,
  linkLabel,
  testId,
}: {
  shown: number;
  total: number;
  noun: string;
  href: string;
  linkLabel: string;
  testId: string;
}) {
  if (total <= shown) return null;
  return (
    <div
      className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-mute)]"
      data-testid={testId}
    >
      <span>
        Showing {shown} of {total} {noun}.
      </span>
      <Link
        href={href}
        className="font-semibold text-[var(--color-ink-2)] underline-offset-2 hover:underline"
      >
        {linkLabel}
      </Link>
    </div>
  );
}

export default function MatterOverviewPage() {
  const params = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { data } = useMatterWorkspace(params.id);
  const canEditMatter = useCapability("matters:edit");
  const canEditClients = useCapability("clients:edit");
  const matterClients = useMatterClients(params.id, Boolean(data));
  const primaryClient =
    matterClients.data?.clients.find((client) => client.is_primary) ?? null;
  const editDetailsId = useId();
  const [isEditingMatter, setIsEditingMatter] = useState(false);
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  // Offer only members the save accepts (walls, restriction, team, linked IP).
  const responsibleCandidates = useQuery({
    queryKey: ["matters", params.id, "responsible-lawyer-candidates"],
    queryFn: () => fetchResponsibleLawyerCandidates(params.id),
    enabled: isEditingMatter && canEditMatter,
  });
  const [matterDraft, setMatterDraft] = useState<MatterEditDraft | null>(null);
  const [matterEditBase, setMatterEditBase] = useState<Matter | null>(null);
  const [supportSequence, setSupportSequence] = useState({
    matterId: params.id,
    stage: 0,
  });
  const supportStage =
    supportSequence.matterId === params.id ? supportSequence.stage : 0;
  const advanceSupportSequence = useCallback(
    (matterId: string, stage: number) => {
      if (matterId !== params.id) return;
      setSupportSequence((current) => ({
        matterId,
        stage:
          current.matterId === matterId
            ? Math.max(current.stage, stage)
            : stage,
      }));
    },
    [params.id],
  );
  const [matterEditConcurrencyError, setMatterEditConcurrencyError] = useState<
    string | null
  >(null);
  const isMatterEditDirty =
    isEditingMatter &&
    Boolean(
      matterDraft &&
        matterEditBase &&
        (hasMatterChanges(
          buildMatterUpdateInput(params.id, matterEditBase, matterDraft),
        ) ||
          Boolean(matterDraft.linkClientId)),
    );
  const guard = useUnsavedChangesGuard<Partial<MatterEditDraft> | null>({
    storageKey: `matter-edit:${params.id}`,
    isDirty: isMatterEditDirty,
    value: matterDraft,
    equalsBaseline: (candidate) => {
      if (!candidate || typeof candidate !== "object") return true;
      const baselineMatter =
        matterEditBase ?? (data?.matter as Matter | undefined);
      if (!baselineMatter) return false;
      const merged: MatterEditDraft = {
        ...draftFromMatter(baselineMatter),
        ...candidate,
      };
      return (
        !hasMatterChanges(
          buildMatterUpdateInput(params.id, baselineMatter, merged),
        ) && !merged.linkClientId
      );
    },
    onRestore: (restored) => {
      if (!restored || typeof restored !== "object") return;
      setMatterDraft((current) => {
        const baseMatter =
          matterEditBase ?? (data?.matter as Matter | undefined);
        const baseDraft =
          current ?? (baseMatter ? draftFromMatter(baseMatter) : null);
        if (!baseDraft) return current;
        return { ...baseDraft, ...restored };
      });
      setEditDetailsOpen(true);
    },
  });
  const matterMutation = useMutation({
    mutationFn: async ({ input, linkClientId }: MatterSaveInput) => {
      const savedDetails = hasMatterChanges(input);
      const updated = savedDetails ? await updateMatter(input) : null;
      if (!linkClientId) return updated;
      try {
        await assignClientToMatter({
          matterId: input.matterId,
          clientId: linkClientId,
          isPrimary: true,
        });
      } catch (err) {
        const reason = apiErrorMessage(err, "Request failed.");
        throw new ClientLinkAfterSaveError(
          savedDetails
            ? `Matter details were saved, but the client was not linked: ${reason}`
            : `The client was not linked: ${reason}`,
        );
      }
      return updated;
    },
    onSuccess: async (updated, { linkClientId }) => {
      guard.clearSavedDraft();
      const movedToConflictHold =
        updated &&
        updated.status === "on_hold" &&
        matterEditBase?.status !== "on_hold" &&
        matterDraft?.status !== "on_hold";
      setIsEditingMatter(false);
      setEditDetailsOpen(false);
      setMatterDraft(null);
      setMatterEditBase(null);
      setMatterEditConcurrencyError(null);
      toast.success(
        movedToConflictHold
          ? "Matter updated and placed on conflict hold pending Partner/Admin/Owner review."
          : linkClientId
            ? "Matter updated and client linked."
            : "Matter updated.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["matters"] }),
        ...(linkClientId
          ? [queryClient.invalidateQueries({ queryKey: ["clients"] })]
          : []),
      ]);
    },
    onError: async (err) => {
      if (err instanceof ClientLinkAfterSaveError) {
        // Saved details moved the concurrency token; close the editor on the
        // fresh record instead of inviting a stale retry.
        setIsEditingMatter(false);
        setEditDetailsOpen(false);
        setMatterDraft(null);
        setMatterEditBase(null);
        setMatterEditConcurrencyError(null);
        toast.error(err.message);
        await queryClient.invalidateQueries({ queryKey: ["matters"] });
        return;
      }
      const message = apiErrorMessage(err, "Could not update the matter.");
      const isStaleWrite = isApiErrorShape(err) && err.status === 409;
      setMatterEditConcurrencyError(isStaleWrite ? message : null);
      if (isStaleWrite) {
        await queryClient.invalidateQueries({ queryKey: ["matters"] });
      }
      toast.error(message);
    },
  });

  // Dispose matter is in the matter's menu in the header, outside this page.
  // A disposed matter cannot be edited, so an edit left open ends with it.
  const matterStatus = data?.matter.status;
  // The exception is a save the server has just refused as stale: reloading
  // then shows the matter disposed by someone else, and the message saying why
  // the save failed must stay until the person cancels.
  useEffect(() => {
    if (matterStatus !== "disposed") return;
    if (matterEditConcurrencyError) return;
    setIsEditingMatter(false);
    setEditDetailsOpen(false);
    setMatterDraft(null);
    setMatterEditBase(null);
  }, [matterStatus, matterEditConcurrencyError]);

  if (!data) return null;

  // Overview summaries: each card states "N of M" and links to its full tab.
  const openTasks = data.tasks.filter(
    (task) => !["completed", "cancelled"].includes(task.status),
  );
  const activeTasks = openTasks.slice(0, 5);
  // BUG-016 / BUG-024 / BUG-025: Strictly separate future/today scheduled hearings
  // from past/completed hearings using the user's local calendar day.
  const todayIso = todayLocalDateInput();
  const scheduledHearings = data.hearings.filter((h) => {
    if (h.status === "completed" || h.status === "cancelled") return false;
    const day = hearingCalendarDate(h);
    return Boolean(day && day >= todayIso);
  });
  const upcomingHearings = scheduledHearings.slice(0, 4);
  const completedHearings = data.hearings.filter((h) => {
    if (h.status === "cancelled") return false;
    if (h.status === "completed") return true;
    const day = hearingCalendarDate(h);
    return Boolean(day && day < todayIso);
  });
  const latestOrder = data.court_orders[0];
  // Newest first, as the server sends them; removed documents are not sent.
  const allDocuments = data.attachments ?? [];
  const latestDocuments = allDocuments.slice(0, 3);
  const matterEditErrors =
    isEditingMatter && matterDraft && matterEditBase
      ? validateMatterEditDraft(matterDraft, matterEditBase)
      : {};
  const hasMatterEditErrors = Object.keys(matterEditErrors).length > 0;
  const hasMatterEditDetailErrors = MATTER_EDIT_DETAIL_ERROR_KEYS.some((key) =>
    Boolean(matterEditErrors[key]),
  );

  function beginMatterEdit(matter: Matter) {
    // Freeze both the comparison record and OCC token for the lifetime of the
    // editor. A background query refetch must not silently adopt a newer token
    // while retaining the user's older draft.
    setMatterEditBase({ ...matter });
    setMatterDraft(draftFromMatter(matter));
    setEditDetailsOpen(true);
    setIsEditingMatter(true);
    setMatterEditConcurrencyError(null);
  }

  function updateMatterDraft(patch: Partial<MatterEditDraft>) {
    setMatterDraft((current) => (current ? { ...current, ...patch } : current));
  }

  // Open tasks and the last order appear only when there are some, so the
  // hearings card takes whatever width of the row they leave.
  const cardsBesideHearings = (activeTasks.length > 0 ? 1 : 0) + (latestOrder ? 1 : 0);
  const hearingsSpan =
    cardsBesideHearings === 0 ? "lg:col-span-3" : cardsBesideHearings === 1 ? "lg:col-span-2" : "";

  const hasEmbeddedNextAction =
    "next_action" in data && data.next_action !== undefined;
  const effectiveSupportStage = hasEmbeddedNextAction
    ? Math.max(supportStage, 1)
    : supportStage;
  const hasEmbeddedResponsibleLawyerName =
    data.responsible_lawyer_name !== undefined ||
    data.matter.responsible_lawyer_name !== undefined;
  const embeddedResponsibleLawyerName =
    data.responsible_lawyer_name ?? data.matter.responsible_lawyer_name ?? null;
  const embeddedResponsibleLawyerEmail =
    data.responsible_lawyer_email ??
    data.matter.responsible_lawyer_email ??
    (data.available_assignees ?? []).find(
      (u) => u.membership_id === data.matter.responsible_lawyer_membership_id,
    )?.email ??
    null;

  return (
    <>
      <UnsavedNavigationDialog
        open={guard.pendingHref !== null}
        onCancel={guard.cancelPendingNavigation}
        onConfirmLeave={guard.confirmPendingNavigation}
        recordLabel={`your edits to "${data.matter.title}"`}
      />
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-3">
      {/* PG-004 follow-up (2026-05-01) — single highest-priority
          item demanding attention on this matter, derived from the
          /api/me/today feed. The card auto-hides when nothing is
          queued so it doesn't leave dead space. */}
      <div className="lg:col-span-3">
        <NextActionCard
          matterId={data.matter.id}
          embeddedAction={data.next_action}
          hasEmbeddedAction={hasEmbeddedNextAction}
          onLoadSettled={() => advanceSupportSequence(data.matter.id, 1)}
        />
      </div>

      {/* R9: Research and Statutes sit on Overview as quick actions rather than extra tabs. */}
      <div
        className="flex flex-wrap items-center gap-2 lg:col-span-3"
        data-testid="matter-overview-actions"
      >
        <Button
          href={`/app/research?tab=answer&matter=${encodeURIComponent(data.matter.id)}`}
          variant="outline"
          size="sm"
          data-testid="matter-overview-research"
        >
          <Search className="h-3.5 w-3.5" aria-hidden />
          Research
        </Button>
        <Button
          href={`/app/matters/${encodeURIComponent(data.matter.id)}/statutes`}
          variant="outline"
          size="sm"
          data-testid="matter-overview-statutes"
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden />
          Statutes
        </Button>
      </div>

      {/* The working cards come first (UX rework Phase 3): what is listed
          next, what is open, what the court last ordered. The summary and
          the analysis cards follow. */}
      {/* Upcoming hearings: when there are some, show the next four.
          When empty, show a dedicated empty-state card with a "+ Add
          hearing" CTA — BUG-019/025 durable closure (workflow-as-fix,
          not UX-as-fix). The empty-state card is bounded to this row
          and renders ONLY here, so populated matters stay clean per
          BUG-011's invariant. */}
      {upcomingHearings.length > 0 || completedHearings.length > 0 ? (
        <Card className={hearingsSpan}>
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Upcoming hearings</CardTitle>
              <CardDescription>
                {upcomingHearings.length > 0
                  ? "Next four on the calendar."
                  : "No upcoming hearings scheduled."}
              </CardDescription>
            </div>
            {data.matter.status !== "disposed" ? (
              <ScheduleHearingDialog matterId={params.id} />
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {upcomingHearings.length > 0 ? (
              <div>
                <ul className="flex flex-col gap-3" data-testid="matter-overview-upcoming-hearings">
                  {upcomingHearings.map((h) => (
                    <li key={h.id}>
                      <Link
                        href={`/app/matters/${params.id}/hearings?hearing=${encodeURIComponent(h.id)}`}
                        data-testid={`matter-overview-hearing-link-${h.id}`}
                        className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-bg-2)]/50"
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-medium text-[var(--color-ink)]">
                            {h.purpose || enumLabel(h.hearing_type) || "Hearing"}
                          </span>
                          <span
                            className="text-xs text-[var(--color-mute)]"
                            data-testid={`matter-overview-hearing-when-${h.id}`}
                          >
                            {[
                              formatDate(h.hearing_on ?? h.scheduled_for ?? h.listing_date),
                              hearingTimeLabel(h),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {(h.forum_name || h.judge_name) ? (
                            <span
                              className="text-xs text-[var(--color-ink-2)]"
                              data-testid={`matter-overview-hearing-meta-${h.id}`}
                            >
                              {[h.forum_name, h.judge_name].filter(Boolean).join(" · ")}
                            </span>
                          ) : null}
                        </div>
                        <StatusBadge status={h.status ?? "scheduled"} />
                      </Link>
                    </li>
                  ))}
                </ul>
                <OverviewSummaryCount
                  shown={upcomingHearings.length}
                  total={scheduledHearings.length}
                  noun="upcoming hearings"
                  href={`/app/matters/${params.id}/hearings`}
                  linkLabel="View all hearings"
                  testId="matter-overview-hearings-count"
                />
              </div>
            ) : null}

            {completedHearings.length > 0 ? (
              <div
                className={upcomingHearings.length > 0 ? "border-t border-[var(--color-line)] pt-4" : ""}
                data-testid="matter-overview-completed-hearings"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--color-mute)]">
                    Completed hearings
                  </h3>
                  <Link
                    href={`/app/matters/${params.id}/hearings`}
                    className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                  >
                    View all hearings
                  </Link>
                </div>
                <CappedList
                  items={completedHearings}
                  cap={4}
                  noun="completed hearings"
                  testId="matter-overview-completed-hearings-cap"
                  className="mt-2"
                >
                  {(visibleCompleted) => (
                    <ul className="flex flex-col gap-2.5">
                      {visibleCompleted.map((h) => (
                        <li key={h.id}>
                          <Link
                            href={`/app/matters/${params.id}/hearings?hearing=${encodeURIComponent(h.id)}`}
                            data-testid={`matter-overview-hearing-link-${h.id}`}
                            className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-bg-2)]/50"
                          >
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="text-sm font-medium text-[var(--color-ink)]">
                                {h.purpose || enumLabel(h.hearing_type) || "Hearing"}
                              </span>
                              <span
                                className="text-xs text-[var(--color-mute)]"
                                data-testid={`matter-overview-hearing-when-${h.id}`}
                              >
                                {[
                                  formatDate(h.hearing_on ?? h.scheduled_for ?? h.listing_date),
                                  hearingTimeLabel(h),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                              {(h.forum_name || h.judge_name) ? (
                                <span
                                  className="text-xs text-[var(--color-ink-2)]"
                                  data-testid={`matter-overview-hearing-meta-${h.id}`}
                                >
                                  {[h.forum_name, h.judge_name].filter(Boolean).join(" · ")}
                                </span>
                              ) : null}
                            </div>
                            <StatusBadge status="completed" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CappedList>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card className={hearingsSpan} data-testid="matter-overview-no-hearings">
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Upcoming hearings</CardTitle>
              <CardDescription>
                {data.matter.status === "disposed"
                  ? "No hearings are scheduled on this matter."
                  : "No hearings scheduled yet — add one to populate the calendar and unlock the hearing-pack workflow."}
              </CardDescription>
            </div>
            {data.matter.status !== "disposed" ? (
              <ScheduleHearingDialog
                matterId={params.id}
                triggerLabel="Add hearing"
              />
            ) : null}
          </CardHeader>
        </Card>
      )}

      {/* BUG-011: Open tasks card only renders when there ARE tasks —
          there's no task-creation UI on the overview today, so an
          always-visible empty card reads as a broken promise. */}
      {activeTasks.length > 0 ? (
        <Card data-testid="matter-overview-open-tasks">
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Open tasks</CardTitle>
              <CardDescription>Across this matter.</CardDescription>
            </div>
            <Link
              href={`/app/matters/${params.id}/tasks`}
              data-testid="matter-overview-view-all-tasks"
              className="shrink-0 text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
            >
              View all tasks
            </Link>
          </CardHeader>
          <CardContent className="py-2">
            <ul className="flex flex-col gap-2" data-testid="matter-overview-open-tasks-list">
              {activeTasks.map((task) => (
                <li key={task.id}>
                  <Link
                    href={`/app/matters/${params.id}/tasks?task=${encodeURIComponent(task.id)}`}
                    data-testid={`matter-overview-task-link-${task.id}`}
                    className="flex flex-col gap-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-bg-2)]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        title={task.title}
                        className="text-sm font-semibold text-[var(--color-ink)]"
                      >
                        {task.title}
                      </span>
                      <StatusBadge status={task.status} />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[var(--color-mute)]">
                      <span>{task.owner_name ?? "Unassigned"}</span>
                      <span>
                        {task.due_on ? formatDate(task.due_on) : "No due date"}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <OverviewSummaryCount
              shown={activeTasks.length}
              total={openTasks.length}
              noun="open tasks"
              href={`/app/matters/${params.id}/tasks`}
              linkLabel="View all tasks"
              testId="matter-overview-tasks-count"
            />
          </CardContent>
        </Card>
      ) : null}

      {/* BUG-011 (Hari 2026-04-22 reopen): hide the "Last court order"
          card on matters with no order yet, mirroring the Open tasks
          treatment. The empty state with "Go to court sync" CTA reads
          as a broken promise on a fresh matter — court sync only
          works for adapter-backed courts (Delhi, Bombay, Karnataka,
          Madras) and only after a court_name is set, which most
          fresh matters don't have. When an order exists we render the
          card; otherwise we keep the overview lean. */}
      {latestOrder ? (
        <Card data-testid="matter-overview-last-order">
          <CardHeader>
            <CardTitle>Last court order</CardTitle>
            <CardDescription>
              Most recent imported or attached order.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-1.5">
              <div className="text-xs font-medium text-[var(--color-mute-2)]">
                {formatDate(latestOrder.order_date)}
              </div>
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                {latestOrder.title ?? "Order"}
              </h3>
              {latestOrder.summary ? (
                <p
                  title={latestOrder.summary}
                  className="line-clamp-4 text-sm text-[var(--color-mute)]"
                >
                  {latestOrder.summary}
                </p>
              ) : null}
              <OrderBadges order={latestOrder} />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {latestOrder.source ? (
                  <span
                    className="inline-flex w-fit items-center rounded-full border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-ink-2)]"
                    data-testid="matter-overview-last-order-source"
                  >
                    {formatCourtOrderSource(latestOrder.source)}
                  </span>
                ) : null}
                {latestOrder.source_reference ? (
                  externalHref(latestOrder.source_reference) ? (
                    <ExternalSourceLink
                      href={latestOrder.source_reference}
                      className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                      data-testid="matter-overview-last-order-link"
                    >
                      Open court order source
                    </ExternalSourceLink>
                  ) : internalAppHref(latestOrder.source_reference) ? (
                    <Link
                      href={internalAppHref(latestOrder.source_reference) ?? `/app/matters/${params.id}/hearings`}
                      className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                      data-testid="matter-overview-last-order-link"
                    >
                      Open court order
                    </Link>
                  ) : (
                    <Link
                      href={`/app/matters/${params.id}/hearings`}
                      className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                      data-testid="matter-overview-last-order-link"
                    >
                      {latestOrder.source_reference}
                    </Link>
                  )
                ) : latestOrder.order_attachment_id && !latestOrder.order_attachment_removed ? (
                  <Link
                    href={`/app/matters/${params.id}/documents/${latestOrder.order_attachment_id}/view`}
                    className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                    data-testid="matter-overview-last-order-link"
                  >
                    View order document
                  </Link>
                ) : (
                  <Link
                    href={`/app/matters/${params.id}/hearings`}
                    className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                    data-testid="matter-overview-last-order-link"
                  >
                    View in hearings
                  </Link>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* The three most recent documents. Shown only when the matter has
          documents, and across the full row, so it never leaves a gap
          beside the cards above and below it. */}
      {latestDocuments.length > 0 ? (
        <Card className="lg:col-span-3" data-testid="matter-overview-documents">
          <CardHeader>
            <CardTitle>Latest documents</CardTitle>
            <CardDescription>The most recent uploads on this matter.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3 sm:grid-cols-3">
              {latestDocuments.map((doc) => (
                <li
                  key={doc.id}
                  className="min-w-0 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2"
                >
                  <Link
                    href={`/app/matters/${params.id}/documents/${doc.id}/view`}
                    className="block truncate text-sm font-medium text-[var(--color-ink)] underline-offset-2 hover:underline"
                    title={doc.original_filename ?? doc.filename ?? undefined}
                  >
                    {doc.original_filename ?? doc.filename ?? "Document"}
                  </Link>
                  <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                    Added {formatDate(doc.created_at)}
                  </div>
                </li>
              ))}
            </ul>
            <OverviewSummaryCount
              shown={latestDocuments.length}
              total={allDocuments.length}
              noun="documents"
              href={`/app/matters/${params.id}/documents`}
              linkLabel="View all documents"
              testId="matter-overview-documents-count"
            />
          </CardContent>
        </Card>
      ) : null}

      <MatterIpLinksPanel
        matterId={data.matter.id}
        loadEnabled={effectiveSupportStage >= 1}
        onLoadSettled={() => advanceSupportSequence(data.matter.id, 2)}
      />

      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Matter summary</CardTitle>
            <CardDescription>
              The brief a partner should get in 30 seconds before a status call.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canEditMatter && data.matter.status !== "disposed" ? (
              <Button
                type="button"
                variant={isEditingMatter ? "ghost" : "outline"}
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => {
                  if (isEditingMatter) {
                    setIsEditingMatter(false);
                    setEditDetailsOpen(false);
                    setMatterDraft(null);
                    setMatterEditBase(null);
                    setMatterEditConcurrencyError(null);
                  } else {
                    beginMatterEdit(data.matter as Matter);
                  }
                }}
                data-testid="matter-edit-open"
              >
                {isEditingMatter ? (
                  <X className="h-4 w-4" aria-hidden />
                ) : (
                  <Pencil className="h-4 w-4" aria-hidden />
                )}
                {isEditingMatter ? "Cancel" : "Edit matter"}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          {isEditingMatter && matterDraft && matterEditBase ? (
            <form
              className="grid gap-3 md:grid-cols-2"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (hasMatterEditErrors) {
                  if (hasMatterEditDetailErrors) {
                    setEditDetailsOpen(true);
                  }
                  return;
                }
                const input = buildMatterUpdateInput(
                  params.id,
                  matterEditBase,
                  matterDraft,
                );
                if (!hasMatterChanges(input) && !matterDraft.linkClientId) {
                  setIsEditingMatter(false);
                  setEditDetailsOpen(false);
                  setMatterDraft(null);
                  setMatterEditBase(null);
                  toast.success("No matter changes to save.");
                  return;
                }
                matterMutation.mutate({
                  input,
                  linkClientId: matterDraft.linkClientId,
                });
              }}
              data-testid="matter-edit-form"
            >
              {guard.restorableDraft ? (
                <div className="md:col-span-2">
                  <UnsavedDraftBanner
                    savedAt={guard.restorableDraft.savedAt}
                    onRestore={guard.restoreSavedDraft}
                    onDiscard={guard.discardSavedDraft}
                  />
                </div>
              ) : null}
              {matterEditConcurrencyError ? (
                <div
                  className="rounded-md border border-[var(--color-line)] p-3 text-sm text-[var(--color-danger-700)] md:col-span-2"
                  role="alert"
                  data-testid="matter-edit-stale-write"
                >
                  <p className="font-medium">
                    This matter changed in another session.
                  </p>
                  <p className="mt-1 text-xs leading-5">
                    {matterEditConcurrencyError} Your stale values were not
                    applied.{" "}
                    {data.matter.status === "disposed"
                      ? `The matter is now ${DISPOSED_MATTER_LABEL} and cannot be edited. Cancel to close this form.`
                      : "Cancel and reopen the editor to use the latest record."}
                  </p>
                </div>
              ) : null}
              <div className="md:col-span-2">
                <Label htmlFor="matter-edit-title">Title</Label>
                <Input
                  id="matter-edit-title"
                  className="mt-1.5"
                  value={matterDraft.title}
                  aria-invalid={Boolean(matterEditErrors.title) || undefined}
                  aria-describedby={matterEditErrors.title ? "matter-edit-title-error" : undefined}
                  onChange={(event) =>
                    updateMatterDraft({ title: event.target.value })
                  }
                  data-testid="matter-edit-title"
                  required
                />
                {matterEditErrors.title ? (
                  <p id="matter-edit-title-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                    {matterEditErrors.title}
                  </p>
                ) : null}
              </div>
              <div>
                <Label htmlFor="matter-edit-code">Matter code</Label>
                <Input
                  id="matter-edit-code"
                  className="mt-1.5"
                  value={matterDraft.matterCode}
                  aria-invalid={Boolean(matterEditErrors.matterCode) || undefined}
                  aria-describedby={matterEditErrors.matterCode ? "matter-edit-code-error" : undefined}
                  onChange={(event) =>
                    updateMatterDraft({ matterCode: event.target.value })
                  }
                  data-testid="matter-edit-code"
                  required
                />
                {matterEditErrors.matterCode ? (
                  <p id="matter-edit-code-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                    {matterEditErrors.matterCode}
                  </p>
                ) : null}
              </div>
              <div>
                <Label htmlFor="matter-edit-status">Status</Label>
                <select
                  id="matter-edit-status"
                  className="mt-1.5 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={matterDraft.status}
                  onChange={(event) =>
                    updateMatterDraft({
                      status: event.target.value as MatterEditDraft["status"],
                    })
                  }
                  data-testid="matter-edit-status"
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="matter-edit-practice-area">Practice area</Label>
                <Input
                  id="matter-edit-practice-area"
                  className="mt-1.5"
                  value={matterDraft.practiceArea}
                  aria-invalid={Boolean(matterEditErrors.practiceArea) || undefined}
                  aria-describedby={matterEditErrors.practiceArea ? "matter-edit-practice-error" : undefined}
                  onChange={(event) =>
                    updateMatterDraft({ practiceArea: event.target.value })
                  }
                  data-testid="matter-edit-practice-area"
                  required
                />
                {matterEditErrors.practiceArea ? (
                  <p id="matter-edit-practice-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                    {matterEditErrors.practiceArea}
                  </p>
                ) : null}
              </div>
              {primaryClient ? (
                <div>
                  <div className="text-sm font-medium text-[var(--color-ink)]">
                    Client
                  </div>
                  <p
                    className="mt-1.5 break-words text-sm text-[var(--color-ink-2)]"
                    data-testid="matter-edit-client-linked"
                  >
                    {primaryClient.client_name} (linked primary client). Change it
                    from the Clients card.
                  </p>
                </div>
              ) : (
                <div className="flex min-w-0 flex-col gap-3">
                  <div>
                    <Label htmlFor="matter-edit-client">Client name</Label>
                    <Input
                      id="matter-edit-client"
                      className="mt-1.5"
                      value={matterDraft.clientName}
                      disabled={Boolean(matterDraft.linkClientId)}
                      aria-invalid={Boolean(matterEditErrors.clientName) || undefined}
                      aria-describedby={matterEditErrors.clientName ? "matter-edit-client-error" : undefined}
                      onChange={(event) =>
                        updateMatterDraft({ clientName: event.target.value })
                      }
                      data-testid="matter-edit-client"
                    />
                    {matterEditErrors.clientName ? (
                      <p id="matter-edit-client-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                        {matterEditErrors.clientName}
                      </p>
                    ) : null}
                  </div>
                  {/* Offered only once the links are known: with no primary
                      client loaded yet, a link saved as primary could replace
                      one the user never saw. */}
                  {canEditClients && matterClients.isSuccess ? (
                    <ClientPicker
                      id="matter-edit-client-link"
                      label="Or link an existing client"
                      emptyOptionLabel="Keep the typed client name"
                      value={matterDraft.linkClientId}
                      requireVerifiedKyc
                      onChange={(clientId, client) =>
                        updateMatterDraft({
                          linkClientId: clientId,
                          linkClientKycStatus: client ? client.kyc_status : null,
                          clientName: client
                            ? client.name
                            : (matterEditBase.client_name ?? ""),
                        })
                      }
                    />
                  ) : null}
                  {matterEditErrors.linkClientId ? (
                    <p role="alert" className="text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.linkClientId}
                    </p>
                  ) : matterDraft.linkClientId ? (
                    <p
                      className="break-words text-xs text-[var(--color-mute)]"
                      data-testid="matter-edit-client-link-caption"
                    >
                      {matterEditBase.client_name
                        ? `${matterDraft.clientName} becomes this matter's primary client and its name replaces the typed client name “${matterEditBase.client_name}”.`
                        : `${matterDraft.clientName} becomes this matter's primary client and its name becomes the matter's client name.`}
                    </p>
                  ) : null}
                </div>
              )}
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2.5 md:col-span-2"
                data-testid="matter-edit-forum-summary"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--color-mute)]">
                    Forum &amp; court
                  </div>
                  <div className="mt-0.5 break-words text-sm font-medium text-[var(--color-ink)]">
                    {data.matter.court_name || "No court selected"}
                    {" · "}
                    <span className="font-normal text-[var(--color-ink-2)]">
                      {forumLevelLabel(data.matter.forum_level, "Uncategorized")}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const forumSection = document.getElementById("matter-forum-card");
                    forumSection?.scrollIntoView?.({ behavior: "smooth", block: "start" });
                    const focusTarget =
                      (forumSection?.querySelector(
                        '[data-testid="matter-forum-edit"], select, input, button',
                      ) as HTMLElement | null) ?? forumSection;
                    focusTarget?.focus({ preventScroll: true });
                  }}
                  data-testid="matter-edit-forum-jump"
                >
                  Edit in Forum &amp; Court section
                </Button>
              </div>
              <div className="border-t border-[var(--color-line-2)] pt-2 md:col-span-2">
                <button
                  type="button"
                  aria-expanded={editDetailsOpen}
                  aria-controls={editDetailsId}
                  onClick={() => setEditDetailsOpen((open) => !open)}
                  data-testid="matter-edit-more-details"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
                >
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "h-4 w-4 transition-transform",
                      editDetailsOpen ? "" : "-rotate-90",
                    )}
                  />
                  More details
                </button>
                <p className="text-xs text-[var(--color-mute)]">
                  Opposing party, case &amp; CNR numbers, bench, next hearing, claim, responsible lawyer, summary and tags.
                </p>
                {!editDetailsOpen && hasMatterEditDetailErrors ? (
                  <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                    Expand More details to review validation errors before saving.
                  </p>
                ) : null}
              </div>
              <div
                id={editDetailsId}
                hidden={!editDetailsOpen}
                data-testid="matter-edit-details"
                className={cn(
                  "grid gap-3 md:col-span-2 md:grid-cols-2",
                  !editDetailsOpen && "hidden",
                )}
              >
                <div>
                  <Label htmlFor="matter-edit-opposing">Opposing party</Label>
                  <Input
                    id="matter-edit-opposing"
                    className="mt-1.5"
                    value={matterDraft.opposingParty}
                    aria-invalid={Boolean(matterEditErrors.opposingParty) || undefined}
                    aria-describedby={matterEditErrors.opposingParty ? "matter-edit-opposing-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ opposingParty: event.target.value })
                    }
                    data-testid="matter-edit-opposing"
                  />
                  {matterEditErrors.opposingParty ? (
                    <p id="matter-edit-opposing-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.opposingParty}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-temporary-e-case-number">
                    Temporary E-Case number
                  </Label>
                  <Input
                    id="matter-edit-temporary-e-case-number"
                    className="mt-1.5"
                    value={matterDraft.temporaryECaseNumber}
                    maxLength={120}
                    aria-invalid={Boolean(matterEditErrors.temporaryECaseNumber) || undefined}
                    aria-describedby={matterEditErrors.temporaryECaseNumber ? "matter-edit-temp-case-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({
                        temporaryECaseNumber: event.target.value,
                      })
                    }
                    data-testid="matter-edit-temporary-e-case-number"
                  />
                  {matterEditErrors.temporaryECaseNumber ? (
                    <p id="matter-edit-temp-case-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.temporaryECaseNumber}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-case-number">Case number</Label>
                  <Input
                    id="matter-edit-case-number"
                    className="mt-1.5"
                    value={matterDraft.caseNumber}
                    aria-invalid={Boolean(matterEditErrors.caseNumber) || undefined}
                    aria-describedby={matterEditErrors.caseNumber ? "matter-edit-case-number-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ caseNumber: event.target.value })
                    }
                    data-testid="matter-edit-case-number"
                  />
                  {matterEditErrors.caseNumber ? (
                    <p id="matter-edit-case-number-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.caseNumber}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-cnr-number">CNR number</Label>
                  <Input
                    id="matter-edit-cnr-number"
                    className="mt-1.5"
                    value={matterDraft.cnrNumber}
                    aria-invalid={Boolean(matterEditErrors.cnrNumber) || undefined}
                    aria-describedby={matterEditErrors.cnrNumber ? "matter-edit-cnr-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ cnrNumber: event.target.value })
                    }
                    data-testid="matter-edit-cnr-number"
                  />
                  {matterEditErrors.cnrNumber ? (
                    <p id="matter-edit-cnr-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.cnrNumber}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-court-forum-number">
                    Court / forum number
                  </Label>
                  <Input
                    id="matter-edit-court-forum-number"
                    className="mt-1.5"
                    value={matterDraft.courtForumNumber}
                    maxLength={120}
                    aria-invalid={Boolean(matterEditErrors.courtForumNumber) || undefined}
                    aria-describedby={
                      matterEditErrors.courtForumNumber
                        ? "matter-edit-court-forum-number-error"
                        : undefined
                    }
                    onChange={(event) =>
                      updateMatterDraft({ courtForumNumber: event.target.value })
                    }
                    data-testid="matter-edit-court-forum-number"
                  />
                  {matterEditErrors.courtForumNumber ? (
                    <p
                      id="matter-edit-court-forum-number-error"
                      role="alert"
                      className="mt-1 text-xs text-[var(--color-danger-500)]"
                    >
                      {matterEditErrors.courtForumNumber}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-item-number">Item number</Label>
                  <Input
                    id="matter-edit-item-number"
                    className="mt-1.5"
                    value={matterDraft.itemNumber}
                    maxLength={80}
                    placeholder="e.g. Item 14"
                    onChange={(event) =>
                      updateMatterDraft({ itemNumber: event.target.value })
                    }
                    data-testid="matter-edit-item-number"
                  />
                </div>
                <div>
                  <Label htmlFor="matter-edit-filing-date">Date of filing</Label>
                  <Input
                    id="matter-edit-filing-date"
                    className="mt-1.5"
                    type="date"
                    value={matterDraft.filingDate}
                    aria-invalid={Boolean(matterEditErrors.filingDate) || undefined}
                    aria-describedby={matterEditErrors.filingDate ? "matter-edit-filing-date-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ filingDate: event.target.value })
                    }
                    data-testid="matter-edit-filing-date"
                  />
                  {matterEditErrors.filingDate ? (
                    <p id="matter-edit-filing-date-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.filingDate}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-judge">Judge / bench</Label>
                  <Input
                    id="matter-edit-judge"
                    className="mt-1.5"
                    value={matterDraft.judgeName}
                    aria-invalid={Boolean(matterEditErrors.judgeName) || undefined}
                    aria-describedby={matterEditErrors.judgeName ? "matter-edit-judge-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ judgeName: event.target.value })
                    }
                    data-testid="matter-edit-judge"
                  />
                  {matterEditErrors.judgeName ? (
                    <p id="matter-edit-judge-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.judgeName}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-next-hearing">Next hearing</Label>
                  <Input
                    id="matter-edit-next-hearing"
                    className="mt-1.5"
                    type="date"
                    value={matterDraft.nextHearingOn}
                    aria-invalid={Boolean(matterEditErrors.nextHearingOn) || undefined}
                    aria-describedby={matterEditErrors.nextHearingOn ? "matter-edit-hearing-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ nextHearingOn: event.target.value })
                    }
                    data-testid="matter-edit-next-hearing"
                  />
                  {matterEditErrors.nextHearingOn ? (
                    <p id="matter-edit-hearing-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.nextHearingOn}
                    </p>
                  ) : null}
                </div>
                <div>
                  <Label htmlFor="matter-edit-claim-amount">Claim amount</Label>
                  <Input
                    id="matter-edit-claim-amount"
                    className="mt-1.5"
                    inputMode="decimal"
                    placeholder="e.g. 2,50,000"
                    value={matterDraft.claimAmount}
                    aria-invalid={claimDraftError(matterDraft) ? true : undefined}
                    aria-describedby="matter-edit-claim-help"
                    onChange={(event) =>
                      updateMatterDraft({ claimAmount: event.target.value })
                    }
                    data-testid="matter-edit-claim-amount"
                  />
                  <p
                    id="matter-edit-claim-help"
                    className={
                      claimDraftError(matterDraft)
                        ? "mt-1 text-xs text-[var(--color-danger-500)]"
                        : "mt-1 text-xs text-[var(--color-mute)]"
                    }
                    role={claimDraftError(matterDraft) ? "alert" : undefined}
                  >
                    {claimDraftError(matterDraft) ??
                      "Amount in dispute. Leave blank if there is no claim."}
                  </p>
                </div>
                <div>
                  <Label htmlFor="matter-edit-claim-currency">Claim currency</Label>
                  <select
                    id="matter-edit-claim-currency"
                    className="mt-1.5 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={matterDraft.claimCurrency}
                    onChange={(event) =>
                      updateMatterDraft({ claimCurrency: event.target.value })
                    }
                    data-testid="matter-edit-claim-currency"
                  >
                    {claimCurrencyOptions(matterEditBase.claim_currency).map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="matter-edit-claim-notes">Claim notes</Label>
                  <Input
                    id="matter-edit-claim-notes"
                    className="mt-1.5"
                    value={matterDraft.claimNotes}
                    maxLength={2000}
                    placeholder="Basis of the amount, e.g. principal plus interest to filing"
                    aria-invalid={Boolean(matterEditErrors.claimNotes) || undefined}
                    aria-describedby={
                      matterEditErrors.claimNotes ? "matter-edit-claim-notes-error" : undefined
                    }
                    onChange={(event) =>
                      updateMatterDraft({ claimNotes: event.target.value })
                    }
                    data-testid="matter-edit-claim-notes"
                  />
                  {matterEditErrors.claimNotes ? (
                    <p
                      id="matter-edit-claim-notes-error"
                      role="alert"
                      className="mt-1 text-xs text-[var(--color-danger-500)]"
                    >
                      {matterEditErrors.claimNotes}
                    </p>
                  ) : null}
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="matter-edit-responsible-lawyer">Responsible lawyer</Label>
                  <PersonPicker
                    id="matter-edit-responsible-lawyer"
                    className="mt-1.5"
                    value={matterDraft.responsibleLawyerId}
                    onlyMembershipIds={responsibleCandidates.data?.membership_ids ?? []}
                    disabled={!responsibleCandidates.isSuccess}
                    emptyText={
                      responsibleCandidates.isError
                        ? "Could not check who can be responsible for this matter."
                        : responsibleCandidates.isSuccess
                          ? "No colleague with access to this matter can be named."
                          : "Checking who can be responsible for this matter…"
                    }
                    placeholder="No responsible lawyer"
                    onChange={(membershipId) =>
                      updateMatterDraft({ responsibleLawyerId: membershipId })
                    }
                  />
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="matter-edit-description">Summary</Label>
                  <Textarea
                    id="matter-edit-description"
                    className="mt-1.5 min-h-28"
                    value={matterDraft.description}
                    aria-invalid={Boolean(matterEditErrors.description) || undefined}
                    aria-describedby={matterEditErrors.description ? "matter-edit-description-error" : undefined}
                    onChange={(event) =>
                      updateMatterDraft({ description: event.target.value })
                    }
                    data-testid="matter-edit-description"
                  />
                  {matterEditErrors.description ? (
                    <p id="matter-edit-description-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                      {matterEditErrors.description}
                    </p>
                  ) : null}
                </div>
                {/* BUG-010: Tag management lives exclusively inside Edit Matter mode */}
                <div className="md:col-span-2">
                  <MatterTagsSection matter={data.matter} editable />
                </div>
              </div>
              <div className="flex justify-end gap-2 md:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsEditingMatter(false);
                    setEditDetailsOpen(false);
                    setMatterDraft(null);
                    setMatterEditConcurrencyError(null);
                  }}
                  data-testid="matter-edit-cancel"
                >
                  <X className="h-4 w-4" aria-hidden />
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={matterMutation.isPending || hasMatterEditErrors}
                  data-testid="matter-edit-save"
                >
                  {matterMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden />
                  )}
                  Save
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              {data.matter.description ? (
                <p className="text-prose-wide whitespace-pre-line text-sm leading-relaxed text-[var(--color-ink-2)]">
                  {data.matter.description}
                </p>
              ) : (
                <EmptyState
                  icon={ClipboardList}
                  title="No summary yet"
                  description={
                    canEditMatter
                      ? "Use Edit matter to add the summary and correct matter details."
                      : "Matter details will appear here when the team adds a summary."
                  }
                />
              )}
              <div className="grid gap-x-8 sm:grid-cols-2">
                <MatterDetail
                  label="Matter code"
                  value={data.matter.matter_code}
                />
                <MatterDetail label="Client" value={data.matter.client_name} />
                <MatterDetail
                  label="Opposing party"
                  value={data.matter.opposing_party}
                />
                <MatterDetail
                  label="Practice area"
                  value={data.matter.practice_area}
                />
                <MatterDetail
                  label="Case number"
                  value={data.matter.case_number}
                />
                <MatterDetail
                  label="Temporary E-Case number"
                  value={data.matter.temporary_e_case_number}
                />
                <MatterDetail
                  label="Date of filing"
                  value={formatDate(data.matter.filing_date)}
                />
                <MatterDetail
                  label="CNR number"
                  value={data.matter.cnr_number}
                />
                <MatterDetail
                  label="Court / forum"
                  value={data.matter.court_name}
                  href={caseTrackingHrefForMatter(data.matter)}
                />
                <MatterDetail
                  label="Court / forum number"
                  value={data.matter.court_forum_number}
                />
                <MatterDetail
                  label="Item number"
                  value={data.matter.item_number}
                />
                <MatterDetail
                  label="Judge / bench"
                  value={data.matter.judge_name}
                />
                <MatterDetail
                  label="Next hearing"
                  value={formatDate(data.matter.next_hearing_on)}
                />
                <MatterDetail
                  label="Claim"
                  value={
                    data.matter.claim_amount_minor == null
                      ? null
                      : formatClaimAmount(
                          data.matter.claim_amount_minor,
                          data.matter.claim_currency,
                        )
                  }
                />
                <MatterDetail
                  label="Claim notes"
                  value={data.matter.claim_amount_notes}
                />
                <ResponsibleLawyerDetail
                  membershipId={data.matter.responsible_lawyer_membership_id}
                  embeddedName={embeddedResponsibleLawyerName}
                  embeddedEmail={embeddedResponsibleLawyerEmail}
                  hasEmbeddedName={hasEmbeddedResponsibleLawyerName}
                />
              </div>
              <MatterTagsSection matter={data.matter} editable={false} />
            </div>
          )}
        </CardContent>
      </Card>

      <ConflictCheckCard
        key={data.matter.id}
        matterId={data.matter.id}
        matterLifecycleVersion={data.matter.lifecycle_version}
        matterStatus={data.matter.status}
        opposingParty={data.matter.opposing_party}
        loadEnabled={effectiveSupportStage >= 2}
        onLoadSettled={() => advanceSupportSequence(data.matter.id, 3)}
      />

      <MatterClientsCard className="lg:col-span-3" matter={data.matter} />

      <div
        id="matter-forum-card"
        tabIndex={-1}
        className="min-w-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
      >
        <MatterForumCard matter={data.matter} />
      </div>

      {/* Nov 24 workbook row 6: in a one-third column (335px at 1366px)
          Suggested Counsel could only stack its cards. Bench strategy
          takes the rest of the forum row, and counsel gets a full-width
          row so its cards sit side by side. Load order is unchanged. */}
      <div className="min-w-0 lg:col-span-2">
        <BenchStrategyPanel
          matterId={data.matter.id}
          loadEnabled={effectiveSupportStage >= 4}
        />
      </div>

      <CounselRecommendationsCard
        className="lg:col-span-3"
        matterId={data.matter.id}
        loadEnabled={effectiveSupportStage >= 3}
        onLoadSettled={() => advanceSupportSequence(data.matter.id, 4)}
      />

      <Card className="lg:col-span-3">
        <CardHeader className="flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Recent activity</CardTitle>
            <CardDescription>
              Every state change on this matter. Audit on by default.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {data.activity.length === 0 ? (
            <EmptyState
              icon={MessageSquareText}
              title="No activity yet"
              description="As you update this matter, structured events appear here."
            />
          ) : (
            <CappedList items={data.activity} cap={6} noun="events" testId="matter-activity-cap" className="mt-3">
              {(visibleActivity) => (
            <ol className="relative flex flex-col gap-4 border-l border-[var(--color-line)] pl-5">
              {visibleActivity.map((event) => (
                <li key={event.id} className="relative">
                  <span
                    aria-hidden
                    className="absolute -left-[22px] top-1.5 h-2 w-2 rounded-full bg-[var(--color-brand-500)]"
                  />
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-semibold text-[var(--color-ink)]">
                      {event.title}
                    </span>
                    <span className="text-xs text-[var(--color-mute-2)]">
                      {formatDate(event.created_at, true)}
                    </span>
                  </div>
                  {event.detail ? (
                    <p className="mt-0.5 text-sm text-[var(--color-mute)]">
                      {event.detail}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-xs text-[var(--color-mute-2)]">
                    {event.actor_name ?? "CaseOps (automatic)"}
                  </p>
                </li>
              ))}
            </ol>
              )}
            </CappedList>
          )}
        </CardContent>
      </Card>

      {data.notes.length > 0 ? (
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Recent notes</CardTitle>
            <CardDescription>
              Your team's private thinking on this matter.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CappedList items={data.notes} cap={3} noun="notes" testId="matter-notes-cap" className="mt-3">
              {(visibleNotes) => (
            <ul className="flex flex-col gap-4">
              {visibleNotes.map((note) => (
                <li
                  key={note.id}
                  className="rounded-xl border border-[var(--color-line)] bg-[var(--color-bg)] p-4 text-sm text-[var(--color-ink-2)]"
                >
                  <div className="mb-1 flex items-center justify-between text-xs text-[var(--color-mute)]">
                    <span>{note.author_name ?? "Unknown"}</span>
                    <span>{formatDate(note.created_at, true)}</span>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed">
                    {note.body}
                  </p>
                </li>
              ))}
            </ul>
              )}
            </CappedList>
          </CardContent>
        </Card>
      ) : null}
      </div>
    </>
  );
}
