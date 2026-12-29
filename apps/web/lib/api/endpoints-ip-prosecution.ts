import { apiDownloadRequest, apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import type { DraftCompareResponse, Transition } from "./endpoints-drafting";
import type { IpAccessChangeInput, IpAccessChangeResult, IpAccessPanel, IpAccessPreview, IpAsset, IpAssignedCoverage, IpCalendarDriftFinding, IpCalendarReconciliationCandidate, IpCompanyRulePolicy, IpControlReview, IpCoreRecords, IpCostReconciliationReport, IpCoverageAcknowledgeOutcome, IpCoverageTransferAwaiting, IpDailyDocket, IpDeadlineDependencies, IpDeadlineImpact, IpDeadlineRuleImpact, IpDeadlineRuleVersion, IpDeadlineWorkspace, IpDocket, IpDocketEvent, IpDocketEventInput, IpDocketEventPreview, IpDocketQueue, IpDuplicatePreview, IpEvidenceCandidate, IpFilingConfirmationKind, IpFilingPreparationKind, IpFilingTransactionList, IpFilingTransactionMutation, IpIdentifier, IpLegalDeadline, IpLifecycleInput, IpLifecyclePreview, IpLifecycleTransition, IpOppositionApplicantWorkflow, IpOppositionGround, IpOppositionOpponentWorkflow, IpOppositionProfile, IpOppositionSharedWorkflow, IpOppositionWorkspace, IpPostRegistrationActionKind, IpPostRegistrationKind, IpPostRegistrationProfile, IpPostRegistrationWorkspace, IpProceeding, IpProsecutionWorkspace, IpReportFoundationContract, IpReportKind, IpReportPreview, IpResponsibilityAssignmentInput, IpSharedHearing, IpWorkingCalendarVersion, TrademarkApplication } from "./endpoints-ip-types";
import { draft, type Draft, draftList, type DraftList } from "./schemas-drafting";
import { ipDraftValidationReport, type IpDraftValidationReport, ipNiceClassCatalogue, type IpNiceClassCatalogue, ipPleadingTemplateList, type IpPleadingTemplateList } from "./schemas-ip";

function ipPleadingBase(docketId: string, proceedingId: string): string {
  return `/api/ip/dockets/${encodeURIComponent(docketId)}/proceedings/${encodeURIComponent(proceedingId)}`;
}

export async function listIpPleadingTemplates(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpPleadingTemplateList> {
  const data = await apiGetRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/pleading-templates`, options,
  );
  return ipPleadingTemplateList.parse(data);
}

export async function listIpPleadingDrafts(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<DraftList> {
  const data = await apiGetRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts`, options,
  );
  return draftList.parse(data);
}

export async function getIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}, options?: EndpointRequestOptions): Promise<Draft> {
  const data = await apiGetRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}`, options,
  );
  return draft.parse(data);
}

export async function createIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  title: string;
  templateKey: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts`,
    {
      method: "POST",
      body: {
        title: input.title,
        template_key: input.templateKey,
        facts: null,
      },
    },
  );
  return draft.parse(data);
}

export async function generateIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  focusNote?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/generate`,
    { method: "POST", body: { focus_note: input.focusNote ?? null } },
  );
  return draft.parse(data);
}

export async function saveIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  body: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}`,
    { method: "PATCH", body: { body: input.body } },
  );
  return draft.parse(data);
}

export async function updateIpPleadingDraftTitle(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  title: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/title`,
    { method: "PATCH", body: { title: input.title } },
  );
  return draft.parse(data);
}

export async function transitionIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  action: Transition;
  notes?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/${input.action}`,
    { method: "POST", body: { notes: input.notes ?? null } },
  );
  return draft.parse(data);
}

export async function downloadIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/export.docx`,
  );
  return blob;
}

export async function validateIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  versionId?: string;
}, options?: EndpointRequestOptions): Promise<IpDraftValidationReport> {
  const params = new URLSearchParams();
  if (input.versionId) params.set("version_id", input.versionId);
  const suffix = params.size ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/validate${suffix}`, options,
  );
  return ipDraftValidationReport.parse(data);
}

export async function compareIpPleadingDraftRevisions(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  prevRevision: number;
  nextRevision: number;
}, options?: EndpointRequestOptions): Promise<DraftCompareResponse> {
  const params = new URLSearchParams({
    prev_revision: String(input.prevRevision),
    next_revision: String(input.nextRevision),
  });
  return apiGetRequest<DraftCompareResponse>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/compare?${params.toString()}`, options,
  );
}

export async function downloadIpPleadingFilingBundle(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/filing-bundle.zip`,
  );
  return blob;
}

export async function transitionIpPleadingLifecycle(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  action: "file" | "reject-filing" | "serve";
  reference: string;
  occurredAt?: string | null;
  method?: string | null;
  notes?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/${input.action}`,
    {
      method: "POST",
      body: {
        reference: input.reference,
        occurred_at: input.occurredAt ?? null,
        method: input.method ?? null,
        notes: input.notes ?? null,
      },
    },
  );
  return draft.parse(data);
}

export async function fetchIpSharedHearings(
  docketId: string,
  options?: EndpointRequestOptions,
): Promise<{ docket_id: string; hearings: IpSharedHearing[] }> {
  const params = new URLSearchParams({ docket_id: docketId });
  return apiGetRequest(`/api/ip/hearings?${params.toString()}`, options);
}

export async function createIpSharedHearing(input: {
  docketId: string;
  hearingOn: string;
  timeStatus: "exact" | "session" | "time_not_published";
  hearingTime?: string | null;
  sessionLabel?: string | null;
  timezone: string;
  forumName: string;
  judgeName?: string | null;
  purpose: string;
  hearingMode: "physical" | "virtual" | "hybrid" | "unknown";
  locationText?: string | null;
  meetingUrl?: string | null;
  source: string;
  sourceRefType?: string | null;
  sourceRefId?: string | null;
  responsibleMembershipId?: string | null;
  attendeeMembershipIds: string[];
  reminderOffsetsHours: number[];
  reminderChannels: Array<"in_app" | "email" | "sms" | "whatsapp">;
  reminderRecipientMembershipIds: string[];
}): Promise<IpSharedHearing> {
  return apiRequest("/api/ip/hearings", {
    method: "POST",
    body: {
      docket_id: input.docketId,
      hearing_on: input.hearingOn,
      time_status: input.timeStatus,
      hearing_time: input.hearingTime ?? null,
      session_label: input.sessionLabel ?? null,
      timezone: input.timezone,
      forum_name: input.forumName,
      judge_name: input.judgeName ?? null,
      purpose: input.purpose,
      hearing_mode: input.hearingMode,
      location_text: input.locationText ?? null,
      meeting_url: input.meetingUrl ?? null,
      source: input.source,
      source_ref_type: input.sourceRefType ?? null,
      source_ref_id: input.sourceRefId ?? null,
      responsible_membership_id: input.responsibleMembershipId ?? null,
      attendee_membership_ids: input.attendeeMembershipIds,
      reminder_policy: {
        offsets_hours: input.reminderOffsetsHours,
        channels: input.reminderChannels,
        recipient_membership_ids: input.reminderRecipientMembershipIds,
        escalation_membership_id: input.responsibleMembershipId ?? null,
        date_reminder_local_time: "18:00:00",
        critical: true,
      },
    },
  });
}

export async function updateIpSharedHearing(input: {
  docketId: string;
  hearingId: string;
  hearingOn?: string;
  timeStatus?: "exact" | "session" | "time_not_published";
  hearingTime?: string | null;
  sessionLabel?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
}): Promise<IpSharedHearing> {
  return apiRequest(`/api/ip/hearings/${encodeURIComponent(input.hearingId)}`, {
    method: "PATCH",
    body: {
      docket_id: input.docketId,
      ...(input.hearingOn ? { hearing_on: input.hearingOn } : {}),
      ...(input.timeStatus ? { time_status: input.timeStatus } : {}),
      ...(input.hearingTime !== undefined ? { hearing_time: input.hearingTime } : {}),
      ...(input.sessionLabel !== undefined ? { session_label: input.sessionLabel } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
  });
}

export async function fetchIpDeadlineWorkspace(
  docketId: string,
  options?: EndpointRequestOptions,
): Promise<IpDeadlineWorkspace> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/deadline-workspace`, options,
  );
}

export async function proposeIpWorkingCalendar(input: {
  key: string;
  name: string;
  jurisdiction: string;
  office: string;
  timezone: string;
  holidays: string[];
  sourceReference: string;
  sourceHash: string;
  effectiveFrom: string;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest("/api/ip/working-calendars", {
    method: "POST",
    body: {
      key: input.key,
      name: input.name,
      jurisdiction: input.jurisdiction,
      office: input.office || null,
      timezone: input.timezone,
      weekend_days: [5, 6],
      holidays: input.holidays,
      exceptional_working_days: [],
      source_priority: ["official_source"],
      source_reference: input.sourceReference,
      source_hash: input.sourceHash,
      effective_from: input.effectiveFrom,
      effective_until: null,
    },
  });
}

export async function activateIpWorkingCalendar(input: {
  calendarVersionId: string;
  reason: string;
  conflictReviewed: boolean;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest(
    `/api/ip/working-calendars/${encodeURIComponent(input.calendarVersionId)}/activate`,
    {
      method: "POST",
      body: { reason: input.reason, conflict_reviewed: input.conflictReviewed },
    },
  );
}

/** The proposer withdraws its own candidate calendar; it is retired, never deleted. */
export async function withdrawIpWorkingCalendar(input: {
  calendarVersionId: string;
  reason: string;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest(
    `/api/ip/working-calendars/${encodeURIComponent(input.calendarVersionId)}/withdraw`,
    { method: "POST", body: { reason: input.reason } },
  );
}

export async function proposeIpDeadlineRule(input: {
  key: string;
  jurisdiction: string;
  office: string;
  rightKind: string;
  /** Opposition rules carry their exact scope; docket-level rules send null. */
  proceedingKind?: string | null;
  role?: string | null;
  stage: string;
  sourceRecordId: string;
  sourceReference: string;
  sourceHash: string;
  effectiveFrom: string;
  triggerKind: string;
  durationValue: number;
  calendarMethod: "calendar_days" | "business_days" | "month_anniversary";
  ruleCitation: string;
  fixtureCalculation: Record<string, unknown>;
  fixtureExpectedState: "candidate" | "provisional";
  fixtureExpectedResultOn: string | null;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest("/api/ip/deadline-rules", {
    method: "POST",
    body: {
      key: input.key,
      rule_kind: "deadline",
      jurisdiction: input.jurisdiction,
      office: input.office || null,
      right_kind: input.rightKind,
      proceeding_kind: input.proceedingKind ?? null,
      role: input.role ?? null,
      stage: input.stage,
      source_record_id: input.sourceRecordId,
      source_hash: input.sourceHash,
      source_reference: input.sourceReference,
      effective_from: input.effectiveFrom,
      effective_until: null,
      engine_compatibility: "caseops-ip-deadline-v1",
      definition: {
        deadline_kind: "legal_deadline",
        trigger_kind: input.triggerKind,
        duration_value: input.durationValue,
        duration_unit: input.calendarMethod === "month_anniversary" ? "months" : "days",
        calendar_method: input.calendarMethod,
        direction: "after",
        include_base_date: false,
        next_working_day: true,
        extension_days: 0,
        rule_citation: input.ruleCitation,
      },
      fixtures: [
        {
          id: "ui-governance-fixture",
          fixture_kind: "boundary",
          calculation: input.fixtureCalculation,
          expected_state: input.fixtureExpectedState,
          expected_result_on: input.fixtureExpectedResultOn,
          evidence_reference: input.sourceReference,
        },
      ],
    },
  });
}

export async function fetchIpDeadlineRuleImpact(
  ruleVersionId: string,
  options?: EndpointRequestOptions,
): Promise<IpDeadlineRuleImpact> {
  return apiGetRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(ruleVersionId)}/impact`, options,
  );
}

export async function activateIpDeadlineRule(input: {
  ruleVersionId: string;
  reviewerMembershipId: string;
  impactAcknowledged: boolean;
  impactReason: string;
  /** From the impact preview the activator saw; required once the rule set has policies or open deadlines. */
  impactToken?: string | null;
  /** Retire the overlapping active versions the preview named. */
  supersedeOverlapping?: boolean;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(input.ruleVersionId)}/activate`,
    {
      method: "POST",
      body: {
        reviewer_membership_id: input.reviewerMembershipId,
        impact_acknowledged: input.impactAcknowledged,
        impact_reason: input.impactReason,
        impact_token: input.impactToken ?? null,
        supersede_overlapping: input.supersedeOverlapping ?? false,
        select_for_company: true,
        auto_confirm_eligible: false,
        internal_target_policy: {},
      },
    },
  );
}

export async function fetchIpRulePolicies(options?: EndpointRequestOptions): Promise<IpCompanyRulePolicy[]> {
  return apiGetRequest("/api/ip/rule-policies", options);
}

/** RULE-GOV-04 compare-and-swap: null `expectedPolicyVersion` asserts no policy exists yet. */
export async function selectIpRulePolicy(input: {
  ruleVersionId: string;
  expectedPolicyVersion: number | null;
  autoConfirmEligible: boolean;
}): Promise<IpCompanyRulePolicy> {
  return apiRequest("/api/ip/rule-policies", {
    method: "PUT",
    body: {
      rule_version_id: input.ruleVersionId,
      expected_policy_version: input.expectedPolicyVersion,
      auto_confirm_eligible: input.autoConfirmEligible,
      internal_target_policy: {},
    },
  });
}

export async function transitionIpDeadlineRule(input: {
  ruleVersionId: string;
  impactToken: string;
  reason: string;
  emergencyDisable: boolean;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(input.ruleVersionId)}/transition`,
    {
      method: "POST",
      body: {
        impact_token: input.impactToken,
        reason: input.reason,
        emergency_disable: input.emergencyDisable,
      },
    },
  );
}

export async function proposeIpLegalDeadline(input: {
  docketId: string;
  title: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  baseDateCertainty: "certain" | "uncertain" | "conflicting" | "unknown";
  critical: boolean;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadlines`, {
    method: "POST",
    body: {
      title: input.title,
      trigger_event_id: null,
      rule_version_id: input.ruleVersionId,
      calendar_version_id: input.calendarVersionId,
      base_date: input.baseDate,
      base_date_certainty: input.baseDateCertainty,
      date_precision: input.baseDate ? "date" : "unknown",
      is_critical: input.critical,
    },
  });
}

export async function fetchIpDeadlineImpact(
  deadlineId: string,
  options?: EndpointRequestOptions,
): Promise<IpDeadlineImpact> {
  return apiGetRequest(`/api/ip/deadlines/${encodeURIComponent(deadlineId)}/impact`, options);
}

export async function fetchIpDeadlineDependencies(
  deadlineId: string,
  options?: EndpointRequestOptions,
): Promise<IpDeadlineDependencies> {
  return apiGetRequest(
    `/api/ip/deadlines/${encodeURIComponent(deadlineId)}/dependencies`, options,
  );
}

export async function confirmIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  responsibilities: IpResponsibilityAssignmentInput[];
  internalTargetOn: string | null;
  reminderOffsetsDays: number[];
  correctedResultOn?: string | null;
  correctionReason?: string | null;
  correctionEvidenceReference?: string | null;
  impactToken?: string | null;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/confirm`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      responsibilities: input.responsibilities,
      internal_target_on: input.internalTargetOn,
      reminder_offsets_days: input.reminderOffsetsDays,
      corrected_result_on: input.correctedResultOn ?? null,
      correction_reason: input.correctionReason ?? null,
      correction_evidence_reference: input.correctionEvidenceReference ?? null,
      impact_token: input.impactToken ?? null,
    },
  });
}

export async function overrideIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  newResultOn: string;
  reason: string;
  evidenceReference: string;
  impactToken: string;
  responsibilities: IpResponsibilityAssignmentInput[];
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/override`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      new_result_on: input.newResultOn,
      reason: input.reason,
      evidence_reference: input.evidenceReference,
      impact_token: input.impactToken,
      responsibilities: input.responsibilities,
      internal_target_on: null,
      reminder_offsets_days: [7, 1, 0],
    },
  });
}

export async function recalculateIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
  reason: string;
  evidenceReference: string;
}): Promise<IpLegalDeadline> {
  return apiRequest(
    `/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/recalculate`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        trigger_event_id: null,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        reason: input.reason,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function completeIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  evidenceReference: string;
  attestation: string;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/complete`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      evidence_reference: input.evidenceReference,
      attestation: input.attestation,
    },
  });
}

export async function fetchIpCoreRecords(docketId: string, options?: EndpointRequestOptions): Promise<IpCoreRecords> {
  return apiGetRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/core-records`, options);
}

export async function createIpOppositionProceeding(input: {
  docketId: string;
  applicationId: string;
  side: "applicant" | "opponent";
  office: string;
  jurisdiction: string;
  originKind: "linked_application" | "registry_event" | "watch_hit" | "manual_intake";
  oppositionNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
}): Promise<IpProceeding> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings`, {
    method: "POST",
    body: {
      application_id: input.applicationId,
      proceeding_kind: "opposition",
      side: input.side,
      office: input.office,
      jurisdiction: input.jurisdiction,
      stage: "draft",
      origin_kind: input.originKind,
      source_pending_identifier_allocation: !input.oppositionNumber?.trim(),
      opposition_number: input.oppositionNumber?.trim()
        ? {
            raw_value: input.oppositionNumber.trim(),
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
    },
  });
}

export async function fetchIpOppositionWorkspace(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpOppositionWorkspace> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-workspace`, options,
  );
}

export async function createIpPostRegistrationProceeding(input: {
  docketId: string;
  applicationId: string;
  proceedingKind: IpPostRegistrationKind;
  side: "claimant" | "respondent";
  office: string;
  jurisdiction: string;
  originKind: "linked_application" | "registry_event" | "watch_hit" | "manual_intake";
  proceedingNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
}): Promise<IpProceeding> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings`, {
    method: "POST",
    body: {
      application_id: input.applicationId,
      proceeding_kind: input.proceedingKind,
      side: input.side,
      office: input.office,
      jurisdiction: input.jurisdiction,
      stage: "draft",
      origin_kind: input.originKind,
      source_pending_identifier_allocation: !input.proceedingNumber?.trim(),
      proceeding_number: input.proceedingNumber?.trim()
        ? {
            raw_value: input.proceedingNumber.trim(),
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
    },
  });
}

export async function fetchIpPostRegistrationWorkspace(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpPostRegistrationWorkspace> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-workspace`, options,
  );
}

export async function saveIpPostRegistrationWorkspace(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  expectedProfileEventId?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference: string;
  reason: string;
  evidenceRefs?: string[];
  documentRefs: string[];
  profile: Omit<IpPostRegistrationProfile, "lawyer_confirmed_by_membership_id">;
}): Promise<IpPostRegistrationWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-workspace`,
    {
      method: "PUT",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        expected_profile_event_id: input.expectedProfileEventId ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        source: input.source,
        source_reference: input.sourceReference,
        reason: input.reason,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs,
        profile: input.profile,
      },
    },
  );
}

export async function recordIpPostRegistrationAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  actionKind: IpPostRegistrationActionKind;
  effectiveAt: string;
  responsibleMembershipId: string;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference: string;
  reason: string;
  evidenceRefs?: string[];
  documentRefs?: string[];
  stage?: string | null;
  authorityReference?: string | null;
  parallelProceedingId?: string | null;
  legalEffect?: string | null;
  legalEffectiveDate?: string | null;
  candidateDisposition?:
    | "rectify_registration"
    | "cancel_registration"
    | "remove_for_non_use"
    | "no_change"
    | null;
  candidateEventId?: string | null;
  reviewDecision?: "approved" | "rejected" | null;
  authorizedConfirmation?: string | null;
}): Promise<IpPostRegistrationWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        source: input.source,
        source_reference: input.sourceReference,
        reason: input.reason,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        stage: input.stage ?? null,
        authority_reference: input.authorityReference ?? null,
        parallel_proceeding_id: input.parallelProceedingId ?? null,
        legal_effect: input.legalEffect ?? null,
        legal_effective_date: input.legalEffectiveDate ?? null,
        candidate_disposition: input.candidateDisposition ?? null,
        candidate_event_id: input.candidateEventId ?? null,
        review_decision: input.reviewDecision ?? null,
        authorized_confirmation: input.authorizedConfirmation ?? null,
      },
    },
  );
}

export async function fetchIpOppositionApplicantWorkflow(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpOppositionApplicantWorkflow> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-workflow`, options,
  );
}

export async function fetchIpOppositionOpponentWorkflow(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpOppositionOpponentWorkflow> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-workflow`, options,
  );
}

export async function fetchIpOppositionSharedWorkflow(input: {
  docketId: string;
  proceedingId: string;
}, options?: EndpointRequestOptions): Promise<IpOppositionSharedWorkflow> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-shared-workflow`, options,
  );
}

export async function recordIpOppositionSharedAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "deadline_extended"
    | "further_evidence_leave_recorded"
    | "evidence_package_recorded"
    | "hearing_preparation_recorded"
    | "post_hearing_note_recorded"
    | "order_recorded"
    | "appeal_linked"
    | "scope_review_recorded"
    | "translation_recorded"
    | "hearing_notice_recorded"
    | "adjournment_recorded"
    | "written_arguments_recorded"
    | "attendance_recorded"
    | "security_for_costs_recorded"
    | "disposition_review_recorded"
    | "madrid_designation_link_recorded";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  authorizedConfirmation: string;
  evidenceRefs: string[];
  documentRefs?: string[];
  acknowledgeBackdated?: boolean;
  deadlineExtension?: Record<string, unknown> | null;
  furtherEvidenceLeave?: Record<string, unknown> | null;
  evidencePackage?: Record<string, unknown> | null;
  hearingPreparation?: Record<string, unknown> | null;
  orderDetails?: Record<string, unknown> | null;
  appealLink?: Record<string, unknown> | null;
  scopeReview?: Record<string, unknown> | null;
  translation?: Record<string, unknown> | null;
  hearingNotice?: Record<string, unknown> | null;
  adjournment?: Record<string, unknown> | null;
  writtenArguments?: Record<string, unknown> | null;
  attendance?: Record<string, unknown> | null;
  securityForCosts?: Record<string, unknown> | null;
  dispositionReview?: Record<string, unknown> | null;
  madridDesignation?: Record<string, unknown> | null;
}): Promise<IpOppositionSharedWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-shared-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        authorized_confirmation: input.authorizedConfirmation,
        evidence_refs: input.evidenceRefs,
        document_refs: input.documentRefs ?? [],
        acknowledged_exception_codes: input.acknowledgeBackdated
          ? ["backdated_recalculation_review_required"]
          : [],
        deadline_extension: input.deadlineExtension ?? null,
        further_evidence_leave: input.furtherEvidenceLeave ?? null,
        evidence_package: input.evidencePackage ?? null,
        hearing_preparation: input.hearingPreparation ?? null,
        order_details: input.orderDetails ?? null,
        appeal_link: input.appealLink ?? null,
        scope_review: input.scopeReview ?? null,
        translation: input.translation ?? null,
        hearing_notice: input.hearingNotice ?? null,
        adjournment: input.adjournment ?? null,
        written_arguments: input.writtenArguments ?? null,
        attendance: input.attendance ?? null,
        security_for_costs: input.securityForCosts ?? null,
        disposition_review: input.dispositionReview ?? null,
        madrid_designation: input.madridDesignation ?? null,
      },
    },
  );
}

export async function createIpOppositionIdentifier(input: {
  docketId: string;
  proceedingId: string;
  rawValue: string;
  office: string;
  jurisdiction: string;
  source: string;
  effectiveFrom: string;
}): Promise<{ identifier: IpIdentifier; duplicate_candidates: IpIdentifier[] }> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers`, {
    method: "POST",
    body: {
      identifier_kind: "opposition",
      raw_value: input.rawValue,
      office: input.office,
      jurisdiction: input.jurisdiction,
      source: input.source,
      effective_from: input.effectiveFrom,
      is_primary: true,
      proceeding_id: input.proceedingId,
    },
  });
}

export async function proposeIpOppositionApplicantDeadline(input: {
  docketId: string;
  proceedingId: string;
  workflowStage: "counterstatement_due" | "applicant_evidence_due";
  triggerEventId: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
}): Promise<IpOppositionApplicantWorkflow["deadlines"][number]> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-deadlines`,
    {
      method: "POST",
      body: {
        workflow_stage: input.workflowStage,
        trigger_event_id: input.triggerEventId,
        rule_version_id: input.ruleVersionId,
        calendar_version_id: input.calendarVersionId,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        date_precision: "date",
        is_critical: true,
      },
    },
  );
}

export async function recordIpOppositionApplicantAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "counterstatement_filed"
    | "counterstatement_served"
    | "applicant_evidence_decision";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  filingReference?: string | null;
  filedOn?: string | null;
  verification?: Record<string, unknown> | null;
  service?: Record<string, unknown> | null;
  evidenceElection?: "file_evidence" | "rely_on_pleaded_facts" | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionApplicantWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        filing_reference: input.filingReference ?? null,
        filed_on: input.filedOn ?? null,
        verification: input.verification ?? null,
        service: input.service ?? null,
        evidence_election: input.evidenceElection ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function proposeIpOppositionOpponentDeadline(input: {
  docketId: string;
  proceedingId: string;
  workflowStage: "notice_filing_due" | "opponent_evidence_due" | "reply_evidence_due";
  triggerEventId: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
}): Promise<IpOppositionOpponentWorkflow["deadlines"][number]> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-deadlines`,
    {
      method: "POST",
      body: {
        workflow_stage: input.workflowStage,
        trigger_event_id: input.triggerEventId,
        rule_version_id: input.ruleVersionId,
        calendar_version_id: input.calendarVersionId,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        date_precision: "date",
        is_critical: true,
      },
    },
  );
}

export async function recordIpOppositionOpponentAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "watch_hit_closed"
    | "client_instruction_escalated"
    | "notice_filed"
    | "notice_filing_rejected"
    | "notice_refiled"
    | "notice_served"
    | "opponent_evidence_decision"
    | "reply_evidence_decision";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  filingReference?: string | null;
  filedOn?: string | null;
  verification?: Record<string, unknown> | null;
  service?: Record<string, unknown> | null;
  evidenceElection?: "file_evidence" | "rely_on_pleaded_facts" | "file_reply_evidence" | "no_reply_evidence" | null;
  rejectionReference?: string | null;
  correctiveDueOn?: string | null;
  escalationReference?: string | null;
  escalationDueOn?: string | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionOpponentWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        filing_reference: input.filingReference ?? null,
        filed_on: input.filedOn ?? null,
        verification: input.verification ?? null,
        service: input.service ?? null,
        evidence_election: input.evidenceElection ?? null,
        rejection_reference: input.rejectionReference ?? null,
        corrective_due_on: input.correctiveDueOn ?? null,
        escalation_reference: input.escalationReference ?? null,
        escalation_due_on: input.escalationDueOn ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function saveIpOppositionWorkspace(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  expectedProfileEventId?: string | null;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference?: string | null;
  sourceNoticeReference?: string | null;
  sourceNoticeDocumentRef?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  applicableRuleVersion: string;
  forum: string;
  clientInstructionState: "pending" | "confirmed" | "not_required";
  clientInstructionReference?: string | null;
  limitationDate?: string | null;
  parties: Array<{
    role: "applicant" | "opponent" | "agent" | "counsel";
    party_name: string;
    source: string;
  }>;
  grounds: IpOppositionGround[];
  challengedScope: Array<{ class_number: number; goods_services_segment: string }>;
  reliedOnRights: IpOppositionProfile["relied_on_rights"];
  service: IpOppositionProfile["service"];
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-workspace`,
    {
      method: "PUT",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        expected_profile_event_id: input.expectedProfileEventId ?? null,
        source: input.source,
        source_reference: input.sourceReference ?? null,
        source_notice_reference: input.sourceNoticeReference ?? null,
        source_notice_document_ref: input.sourceNoticeDocumentRef ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        applicable_rule_version: input.applicableRuleVersion,
        forum: input.forum,
        client_instruction_state: input.clientInstructionState,
        client_instruction_reference: input.clientInstructionReference ?? null,
        limitation_date: input.limitationDate ?? null,
        parties: input.parties,
        grounds: input.grounds,
        challenged_scope: input.challengedScope,
        relied_on_rights: input.reliedOnRights,
        service: input.service,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function transitionIpOppositionStage(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  toStage: string;
  transitionKind?: "normal" | "skipped" | "waived" | "extended" | "superseded";
  source?: "manual" | "registry" | "integration" | "system";
  sourceReference?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  authorityReference?: string | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
  outcome?: string | null;
  outcomeEffectiveDate?: string | null;
  authorizedConfirmation?: string | null;
}): Promise<{ proceeding: IpProceeding; event: IpDocketEvent }> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/stage`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        to_stage: input.toStage,
        transition_kind: input.transitionKind ?? "normal",
        source: input.source ?? "manual",
        source_reference: input.sourceReference ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        authority_reference: input.authorityReference ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        outcome: input.outcome ?? null,
        outcome_effective_date: input.outcomeEffectiveDate ?? null,
        authorized_confirmation: input.authorizedConfirmation ?? null,
      },
    },
  );
}

/**
 * The WIPO Nice class catalogue: the only source of selectable classes.
 * Without `edition` the server returns the edition in force; with one it
 * returns that held edition, for example the edition a class row recorded.
 */
export async function fetchIpNiceClasses(edition?: string, options?: EndpointRequestOptions): Promise<IpNiceClassCatalogue> {
  const data = await apiGetRequest<unknown>(
    edition ? `/api/ip/nice-classes?edition=${encodeURIComponent(edition)}` : "/api/ip/nice-classes", options,
  );
  return ipNiceClassCatalogue.parse(data);
}

/** The mark kinds TrademarkParticularPayload.mark_kind accepts. */
export const TRADEMARK_MARK_KINDS = [
  "word", "device", "composite", "label", "colour", "shape", "sound", "other",
] as const;

export type TrademarkMarkKind = (typeof TRADEMARK_MARK_KINDS)[number];

export async function createManualTrademarkApplication(input: {
  title: string;
  matterId?: string | null;
  restricted: boolean;
  assetTitle: string;
  jurisdiction: string;
  office: string;
  filingPhase: "draft" | "pre_filing" | "filed";
  sourcePendingIdentifierAllocation: boolean;
  applicationNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
  markKind: TrademarkMarkKind;
  markText: string;
  /** One row per Nice class, validated against `niceEdition` (BUG-002). */
  classes: Array<{ classNumber: number; specification: string }>;
  /** Edition of the catalogue the classes were chosen from (GET /api/ip/nice-classes). */
  niceEdition: string;
  applicantName: string;
  evidenceReference: string;
  confirmDuplicate?: boolean;
}): Promise<{
  docket: IpDocket;
  asset: IpAsset;
  application: TrademarkApplication;
  identifier: IpIdentifier | null;
  duplicate_candidates: IpIdentifier[];
}> {
  return apiRequest("/api/ip/trademark-applications/manual", {
    method: "POST",
    body: {
      title: input.title,
      matter_id: input.matterId ?? null,
      restricted: input.restricted,
      asset_title: input.assetTitle,
      jurisdiction: input.jurisdiction,
      office: input.office,
      filing_phase: input.filingPhase,
      source_pending_identifier_allocation: input.sourcePendingIdentifierAllocation,
      confirm_duplicate: input.confirmDuplicate ?? false,
      application_number: input.applicationNumber
        ? {
            raw_value: input.applicationNumber,
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: input.markKind,
        representation: {
          text: input.markText,
          evidence_reference: input.evidenceReference,
        },
        classes: input.classes.map((row) => ({
          class_number: row.classNumber,
          specification: row.specification,
          nice_edition: input.niceEdition,
        })),
        use_priority: null,
        parties: [{ role: "applicant", name: input.applicantName }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: input.evidenceReference,
          },
        ],
      },
    },
  });
}

export async function previewIpIdentifierDuplicates(
  docketId: string,
  identifierId: string,
  options?: EndpointRequestOptions,
): Promise<IpDuplicatePreview> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/identifiers/${encodeURIComponent(identifierId)}/duplicates`, options,
  );
}

export async function resolveIpIdentifierDuplicate(input: {
  docketId: string;
  identifierId: string;
  decision: "distinct" | "supersede";
  decisionToken: string;
  reason: string;
  supersededByIdentifierId?: string | null;
}): Promise<{
  identifier: IpIdentifier;
  decision: string;
  resolved_candidate_ids: string[];
}> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers/${encodeURIComponent(input.identifierId)}/reconcile`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        decision_token: input.decisionToken,
        reason: input.reason,
        superseded_by_identifier_id: input.supersededByIdentifierId ?? null,
      },
    },
  );
}

export async function correctIpIdentifier(input: {
  docketId: string;
  identifier: IpIdentifier;
  rawValue: string;
  reason: string;
  effectiveFrom: string;
}): Promise<{ identifier: IpIdentifier; duplicate_candidates: IpIdentifier[] }> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers/${encodeURIComponent(input.identifier.id)}/corrections`,
    {
      method: "POST",
      body: {
        identifier_kind: input.identifier.identifier_kind,
        raw_value: input.rawValue,
        office: input.identifier.office,
        jurisdiction: input.identifier.jurisdiction,
        source: "manual_correction",
        effective_from: input.effectiveFrom,
        is_primary: input.identifier.is_primary,
        application_id: input.identifier.application_id,
        proceeding_id: input.identifier.proceeding_id,
        supersedes_identifier_id: input.identifier.id,
        correction_reason: input.reason,
      },
    },
  );
}

export async function updateTrademarkApplicationPhase(input: {
  applicationId: string;
  expectedVersion: number;
  filingPhase: "draft" | "pre_filing" | "filed";
  sourcePendingIdentifierAllocation: boolean;
}): Promise<TrademarkApplication> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-phase`,
    {
      method: "PATCH",
      body: {
        expected_version: input.expectedVersion,
        filing_phase: input.filingPhase,
        source_pending_identifier_allocation: input.sourcePendingIdentifierAllocation,
      },
    },
  );
}

type IpFilingTransactionCommon = {
  applicationId: string;
  expectedLifecycleVersion: number;
  expectedApplicationVersion: number;
  attemptKey: string;
  idempotencyKey: string;
  relatedTransactionId: string | null;
  externalReference: string;
  evidenceReference: string;
  /** ISO-8601 with an offset; the API rejects a naive time. */
  occurredAt: string;
};

function ipFilingTransactionBody(input: IpFilingTransactionCommon) {
  return {
    expected_lifecycle_version: input.expectedLifecycleVersion,
    expected_application_version: input.expectedApplicationVersion,
    attempt_key: input.attemptKey,
    idempotency_key: input.idempotencyKey,
    related_transaction_id: input.relatedTransactionId,
    external_reference: input.externalReference,
    evidence_reference: input.evidenceReference,
    occurred_at: input.occurredAt,
  };
}

export async function fetchIpFilingTransactions(applicationId: string, options?: EndpointRequestOptions): Promise<IpFilingTransactionList> {
  return apiGetRequest(`/api/ip/applications/${encodeURIComponent(applicationId)}/filing-transactions`, options);
}

export async function recordIpFilingPreparation(
  input: IpFilingTransactionCommon & { transactionKind: IpFilingPreparationKind },
): Promise<IpFilingTransactionMutation> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-transactions/preparation`,
    {
      method: "POST",
      body: { ...ipFilingTransactionBody(input), transaction_kind: input.transactionKind },
    },
  );
}

export async function recordIpFilingConfirmation(
  input: IpFilingTransactionCommon & {
    transactionKind: IpFilingConfirmationKind;
    authorizedConfirmation: string | null;
    documentRefs: string[];
    formRefs: string[];
    feeEvidenceRefs: string[];
    approvalReference: string | null;
  },
): Promise<IpFilingTransactionMutation> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-transactions/confirmation`,
    {
      method: "POST",
      body: {
        ...ipFilingTransactionBody(input),
        transaction_kind: input.transactionKind,
        authorized_confirmation: input.authorizedConfirmation,
        document_refs: input.documentRefs,
        form_refs: input.formRefs,
        fee_evidence_refs: input.feeEvidenceRefs,
        approval_reference: input.approvalReference,
      },
    },
  );
}

export async function correctIpFilingTransaction(input: {
  applicationId: string;
  transactionId: string;
  lifecycleVersion: number;
  applicationVersion: number;
  externalReference: string;
  evidenceReference: string;
  occurredAt: string;
  correctionReason: string;
}): Promise<IpFilingTransactionMutation> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-transactions/${encodeURIComponent(input.transactionId)}/corrections`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_application_version: input.applicationVersion,
        external_reference: input.externalReference,
        evidence_reference: input.evidenceReference,
        occurred_at: input.occurredAt,
        correction_reason: input.correctionReason,
      },
    },
  );
}

export async function fetchIpProsecutionWorkspace(
  docketId: string,
  options?: EndpointRequestOptions,
): Promise<IpProsecutionWorkspace> {
  return apiGetRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/prosecution`, options);
}

function ipDocketEventBody(input: IpDocketEventInput) {
  return {
    expected_lifecycle_version: input.lifecycleVersion,
    expected_application_version: input.applicationVersion ?? null,
    application_id: input.applicationId ?? null,
    event_kind: input.eventKind,
    source: input.source ?? "manual",
    source_reference: input.sourceReference ?? null,
    effective_at: input.effectiveAt,
    responsible_membership_id: input.responsibleMembershipId,
    reason: input.reason,
    evidence_refs: input.evidenceRefs,
    document_refs: input.documentRefs,
    candidate_status: input.candidateStatus ?? "confirmed",
    supersedes_event_id: input.supersedesEventId ?? null,
    correction_reason: input.correctionReason ?? null,
    reconciles_event_id: input.reconcilesEventId ?? null,
    reconciliation_decision: input.reconciliationDecision ?? null,
    acknowledged_exception_codes: input.acknowledgedExceptionCodes ?? [],
    correspondence: input.correspondence ?? null,
    payload: { deadlines_confirmed: false },
  };
}

export async function previewIpDocketEvent(
  docketId: string,
  input: IpDocketEventInput,
): Promise<IpDocketEventPreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/events/preview`, {
    method: "POST",
    body: ipDocketEventBody(input),
  });
}

export async function appendIpDocketEvent(
  docketId: string,
  input: IpDocketEventInput,
): Promise<IpDocketEvent> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/events`, {
    method: "POST",
    body: ipDocketEventBody(input),
  });
}

function ipLifecycleBody(input: IpLifecycleInput) {
  return {
    expected_lifecycle_version: input.lifecycleVersion,
    to_status: input.toStatus,
    effective_at: input.effectiveAt,
    reason: input.reason,
    outcome: input.outcome,
    source: "manual_review",
    evidence_ref: input.evidenceRef,
    successor_docket_id: input.successorDocketId ?? null,
    acknowledged_exception_codes: input.acknowledgedExceptionCodes ?? [],
    second_approver_membership_id: input.secondApproverMembershipId ?? null,
    client_report_handling: input.toStatus === "transferred" ? "successor" : "retain",
    linked_matter_handling: input.linkedMatterHandling,
  };
}

export async function previewIpDocketLifecycle(
  docketId: string,
  input: IpLifecycleInput,
): Promise<IpLifecyclePreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle/preview`, {
    method: "POST",
    body: ipLifecycleBody(input),
  });
}

export async function transitionIpDocketLifecycle(
  docketId: string,
  input: IpLifecycleInput,
): Promise<IpLifecycleTransition> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle`, {
    method: "POST",
    body: ipLifecycleBody(input),
  });
}

export async function createIpDocket(input: {
  title: string;
  matterId?: string | null;
  primaryIdentifier?: string | null;
  restricted?: boolean;
  markText: string;
  classNumber: number;
  specification: string;
  applicantName: string;
  evidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest("/api/ip/dockets", {
    method: "POST",
    body: {
      title: input.title,
      matter_id: input.matterId ?? null,
      primary_identifier: input.primaryIdentifier ?? null,
      restricted: input.restricted ?? false,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "word",
        representation: {
          text: input.markText,
          evidence_reference: input.evidenceReference,
        },
        classes: [
          { class_number: input.classNumber, specification: input.specification },
        ],
        use_priority: null,
        parties: [{ role: "applicant", name: input.applicantName }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: input.evidenceReference,
          },
        ],
      },
    },
  });
}

export async function createIpDeadlineIncident(input: {
  docketId: string;
  severity: "low" | "medium" | "high" | "critical";
  summary: string;
  defectScope: "record_specific" | "shared_rule" | "shared_source" | "platform_wide";
  defectFingerprint: string;
  sourceReference: string;
  killSwitchFeatures: string[];
  killSwitchEvidenceReference: string | null;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents`,
    {
      method: "POST",
      body: {
        severity: input.severity,
        summary: input.summary,
        impact: { affected_rights: [], assessment: "pending_human_review" },
        defect_scope: input.defectScope,
        defect_fingerprint: input.defectFingerprint,
        evidence_snapshot: {
          source_refs: [input.sourceReference],
          calculation_version_refs: [],
          rule_version_refs: [],
          calendar_version_refs: [],
          message_refs: [],
          provider_event_refs: [],
          audit_refs: [],
        },
        kill_switch_features: input.killSwitchFeatures,
        kill_switch_evidence_reference: input.killSwitchEvidenceReference,
      },
    },
  );
}

export async function recordIpDeadlineIncidentAction(input: {
  docketId: string;
  incidentId: string;
  actionType: "containment" | "corrective_task" | "filing" | "external_advice" | "prevention";
  actionStatus: "planned" | "completed" | "not_available";
  actionReference: string;
  details: string;
  evidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/actions`,
    {
      method: "POST",
      body: {
        action_type: input.actionType,
        action_status: input.actionStatus,
        action_reference: input.actionReference,
        details: input.details,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function recordIpDeadlineIncidentImpact(input: {
  docketId: string;
  incidentId: string;
  recordType: string;
  recordReference: string;
  relationship: string;
  assessment: "affected" | "not_affected" | "pending";
  scanMethod: string;
  evidenceReference: string;
  complete: boolean;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/impact-scan`,
    {
      method: "POST",
      body: {
        complete: input.complete,
        items: [{
          record_type: input.recordType,
          record_reference: input.recordReference,
          relationship: input.relationship,
          assessment: input.assessment,
          scan_method: input.scanMethod,
          evidence_reference: input.evidenceReference,
        }],
      },
    },
  );
}

export async function decideIpDeadlineIncidentNotification(input: {
  docketId: string;
  incidentId: string;
  recipientType: "client" | "insurer" | "regulator" | "court" | "external_counsel";
  recipientReference: string;
  decision: "pending" | "notify" | "do_not_notify" | "not_applicable";
  rationale: string;
  approvalEvidenceReference: string;
  communicationReference: string | null;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/notification-decisions`,
    {
      method: "POST",
      body: {
        recipient_type: input.recipientType,
        recipient_reference: input.recipientReference,
        decision: input.decision,
        rationale: input.rationale,
        approval_evidence_reference: input.approvalEvidenceReference,
        communication_reference: input.communicationReference,
      },
    },
  );
}

export async function resolveIpDeadlineIncident(input: {
  docketId: string;
  incidentId: string;
  outcome: "verified" | "disproved";
  correctiveAction: string;
  rootCause: string;
  preventiveAction: string;
  resolutionEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/verify`,
    {
      method: "POST",
      body: {
        outcome: input.outcome,
        corrective_action: input.correctiveAction,
        root_cause: input.rootCause,
        preventive_action: input.preventiveAction,
        resolution_evidence_reference: input.resolutionEvidenceReference,
      },
    },
  );
}

export async function releaseIpIncidentKillSwitch(input: {
  docketId: string;
  incidentId: string;
  featureId: string;
  expectedVersion: number;
  releaseReason: string;
  releaseEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/kill-switches/`
      + `${encodeURIComponent(input.featureId)}/release`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        release_reason: input.releaseReason,
        release_evidence_reference: input.releaseEvidenceReference,
      },
    },
  );
}

function ipAccessChangeBody(input: IpAccessChangeInput) {
  return {
    action: input.action,
    expected_access_policy_version: input.expectedAccessPolicyVersion,
    reason: input.reason,
    subject_type: input.subjectType ?? null,
    subject_id: input.subjectId ?? null,
    grant_id: input.grantId ?? null,
    wall_id: input.wallId ?? null,
    restricted: input.restricted ?? null,
    effective_from: input.effectiveFrom ?? null,
    expires_at: input.expiresAt ?? null,
  };
}

export async function fetchIpAccessPanel(docketId: string, options?: EndpointRequestOptions): Promise<IpAccessPanel> {
  return apiGetRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access`, options);
}

export async function previewIpAccessChange(
  docketId: string,
  input: IpAccessChangeInput,
): Promise<IpAccessPreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access/preview`, {
    method: "POST",
    body: ipAccessChangeBody(input),
  });
}

export async function applyIpAccessChange(
  docketId: string,
  input: IpAccessChangeInput,
  previewToken: string,
): Promise<IpAccessChangeResult> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access/apply`, {
    method: "POST",
    body: { ...ipAccessChangeBody(input), preview_token: previewToken },
  });
}

export async function addIpTitleInterest(
  docketId: string,
  input: {
    interestType: "ownership" | "assignment" | "licence" | "encumbrance" | "security";
    partyName: string;
    effectiveFrom: string;
    evidenceReference: string;
  },
): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/title-interests`, {
    method: "POST",
    body: {
      interest_type: input.interestType,
      party_name: input.partyName,
      effective_from: input.effectiveFrom,
      evidence_reference: input.evidenceReference,
      recordal_status: "not_required",
    },
  });
}

export async function addIpCostItem(
  docketId: string,
  input: {
    category: "official_fee" | "professional_fee" | "associate_fee" | "disbursement" | "other";
    description: string;
    amountMinor: number;
    /** The currency the cost was incurred in. Keep it the original — a
     * conversion is recorded through the `fx*`/`base*` fields, never by
     * overwriting this. */
    currency?: string;
    evidenceReference: string;
    billingLinkType?: "invoice" | "invoice_line_item" | "time_entry" | null;
    billingLinkId?: string | null;
    billable?: boolean;
    costNature?: "actual" | "estimate";
    rateConfidential?: boolean;
    fxRate?: string | null;
    fxRateSource?: string | null;
    fxConvertedAt?: string | null;
    baseAmountMinor?: number | null;
    baseCurrency?: string | null;
  },
): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items`, {
    method: "POST",
    body: {
      category: input.category,
      description: input.description,
      amount_minor: input.amountMinor,
      currency: input.currency ?? "INR",
      evidence_reference: input.evidenceReference,
      billing_link_type: input.billingLinkType ?? null,
      billing_link_id: input.billingLinkId ?? null,
      billable: input.billable ?? true,
      cost_nature: input.costNature ?? "actual",
      rate_confidential: input.rateConfidential ?? false,
      fx_rate: input.fxRate ?? null,
      fx_rate_source: input.fxRateSource ?? null,
      fx_converted_at: input.fxConvertedAt ?? null,
      base_amount_minor: input.baseAmountMinor ?? null,
      base_currency: input.baseCurrency ?? null,
    },
  });
}

export async function correctIpCostItem(
  docketId: string,
  costItemId: string,
  input: {
    action: "void" | "supersede";
    reason: string;
    correctionEvidenceReference: string;
    replacement?: Parameters<typeof addIpCostItem>[1] | null;
  },
): Promise<IpDocket> {
  const replacement = input.replacement;
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items/${encodeURIComponent(costItemId)}/corrections`,
    {
      method: "POST",
      body: {
        action: input.action,
        reason: input.reason,
        evidence_reference: input.correctionEvidenceReference,
        replacement: replacement
          ? {
              category: replacement.category,
              description: replacement.description,
              amount_minor: replacement.amountMinor,
              currency: replacement.currency ?? "INR",
              evidence_reference: replacement.evidenceReference,
              billing_link_type: replacement.billingLinkType ?? null,
              billing_link_id: replacement.billingLinkId ?? null,
              billable: replacement.billable ?? true,
              cost_nature: replacement.costNature ?? "actual",
              rate_confidential: replacement.rateConfidential ?? false,
              fx_rate: replacement.fxRate ?? null,
              fx_rate_source: replacement.fxRateSource ?? null,
              fx_converted_at: replacement.fxConvertedAt ?? null,
              base_amount_minor: replacement.baseAmountMinor ?? null,
              base_currency: replacement.baseCurrency ?? null,
            }
          : null,
      },
    },
  );
}

export async function discoverIpEvidence(docketId: string): Promise<{
  candidates: IpEvidenceCandidate[];
  discovered_count: number;
  duplicate_count: number;
}> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/evidence/discover`, {
    method: "POST",
  });
}

export async function reviewIpEvidenceCandidate(input: {
  docketId: string;
  candidate: IpEvidenceCandidate;
  action: "accept" | "reject";
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/evidence/${encodeURIComponent(input.candidate.id)}/review`,
    {
      method: "POST",
      body: {
        expected_status: input.candidate.status,
        action: input.action,
        link_kind: input.action === "accept" ? input.candidate.suggested_link_kind : null,
        accepted_effect: input.action === "accept" ? "linked_to_ip_docket" : null,
      },
    },
  );
}

export async function fetchIpDailyDocket(input?: {
  team?: string | null;
  staleSources?: string[];
}, options?: EndpointRequestOptions): Promise<IpDailyDocket> {
  const params = new URLSearchParams();
  if (input?.team) params.set("team", input.team);
  for (const source of input?.staleSources ?? []) params.append("stale_source", source);
  const query = params.toString();
  return apiGetRequest(`/api/ip/daily-docket${query ? `?${query}` : ""}`, options);
}

export async function fetchIpReportFoundation(options?: EndpointRequestOptions): Promise<IpReportFoundationContract> {
  return apiGetRequest("/api/ip/reports/foundation-contract", options);
}

export async function previewIpReport(input: {
  reportKind: IpReportKind;
  rowLimit: number;
  confidentiality: "internal" | "restricted";
  filters?: Record<string, unknown>;
  renewalStates?: string[];
}): Promise<IpReportPreview> {
  return apiRequest("/api/ip/reports/preview", {
    method: "POST",
    body: {
      report_kind: input.reportKind,
      row_limit: input.rowLimit,
      audience: "internal",
      confidentiality: input.confidentiality,
      filters: input.filters ?? {},
      renewal_states: input.renewalStates ?? [],
    },
  });
}

export async function fetchIpAssignedCoverage(input?: {
  unacknowledgedOnly?: boolean;
}, options?: EndpointRequestOptions): Promise<{ coverages: IpAssignedCoverage[] }> {
  const query = input?.unacknowledgedOnly ? "?unacknowledged_only=true" : "";
  return apiGetRequest(`/api/ip/deadline-coverages/mine${query}`, options);
}

export async function bulkAcknowledgeIpCoverage(input: {
  coverageIds: string[];
  expectedVersions?: Record<string, number>;
}): Promise<{
  acknowledged_count: number;
  rejected_count: number;
  outcomes: IpCoverageAcknowledgeOutcome[];
}> {
  return apiRequest("/api/ip/deadline-coverages/bulk-acknowledge", {
    method: "POST",
    body: {
      coverage_ids: input.coverageIds,
      expected_versions: input.expectedVersions ?? {},
    },
  });
}

export async function fetchIpDocketQueues(options?: EndpointRequestOptions): Promise<{ queues: IpDocketQueue[] }> {
  return apiGetRequest("/api/ip/docket-queues", options);
}

export async function saveIpDocketQueue(input: {
  name: string;
  description?: string | null;
  filters: Record<string, unknown>;
  teamId?: string | null;
}): Promise<IpDocketQueue> {
  return apiRequest("/api/ip/docket-queues", {
    method: "POST",
    body: {
      name: input.name,
      description: input.description ?? null,
      filters: input.filters,
      team_id: input.teamId ?? null,
    },
  });
}

export async function deleteIpDocketQueue(queueId: string): Promise<void> {
  await apiRequest(`/api/ip/docket-queues/${queueId}`, { method: "DELETE" });
}

export async function checkIpCalendarDrift(): Promise<{
  checked_at: string;
  findings: IpCalendarDriftFinding[];
}> {
  return apiRequest("/api/ip/calendar-projections/drift-check", { method: "POST" });
}

export async function fetchIpCalendarReconciliationCandidates(input?: {
  includeResolved?: boolean;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<{ candidates: IpCalendarReconciliationCandidate[]; total: number }> {
  const params = new URLSearchParams();
  if (input?.includeResolved) params.set("include_resolved", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const query = params.size ? `?${params.toString()}` : "";
  return apiGetRequest(`/api/ip/calendar-projections/reconciliation-candidates${query}`, options);
}

export async function decideIpCalendarReconciliationCandidate(
  candidateId: string,
  input: {
    action: "accept" | "reject";
    evidenceReference: string;
    expectedSnapshotSha256: string;
  },
): Promise<IpCalendarReconciliationCandidate> {
  return apiRequest(
    `/api/ip/calendar-projections/reconciliation-candidates/${candidateId}/decision`,
    {
      method: "POST",
      body: {
        action: input.action,
        evidence_reference: input.evidenceReference,
        expected_snapshot_sha256: input.expectedSnapshotSha256,
      },
    },
  );
}

export async function createIpControlReview(input: {
  filters?: Record<string, unknown>;
  staleSources?: string[];
  failedQueries?: string[];
}): Promise<IpControlReview> {
  return apiRequest("/api/ip/control-reviews", {
    method: "POST",
    body: {
      filters: input.filters ?? {},
      stale_sources: input.staleSources ?? [],
      failed_queries: input.failedQueries ?? [],
    },
  });
}

export async function fetchIpControlReviews(options?: EndpointRequestOptions): Promise<{ reviews: IpControlReview[] }> {
  return apiGetRequest("/api/ip/control-reviews", options);
}

export async function decideIpControlReviewException(
  reviewId: string,
  docketId: string,
  exceptionKind: string,
  input: {
    expectedVersion: number;
    disposition: "resolved" | "annotated";
    annotation: string;
    evidenceReference: string;
  },
): Promise<IpControlReview> {
  return apiRequest(
    `/api/ip/control-reviews/${reviewId}/exceptions/${docketId}/${exceptionKind}/decision`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        disposition: input.disposition,
        annotation: input.annotation,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function recordIpControlReviewSample(
  reviewId: string,
  input: {
    expectedVersion: number;
    docketId: string;
    sourceEvidenceReference: string;
    calculationEvidenceReference: string;
    coverageEvidenceReference: string;
    notes?: string | null;
  },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/samples`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      docket_id: input.docketId,
      source_evidence_reference: input.sourceEvidenceReference,
      calculation_evidence_reference: input.calculationEvidenceReference,
      coverage_evidence_reference: input.coverageEvidenceReference,
      notes: input.notes ?? null,
    },
  });
}

export async function recordIpControlReviewExport(
  reviewId: string,
  // The API records the outcome; it does not produce the artifact. Only report
  // "generated" once a document has actually been produced.
  input: { outcome: "generated" | "failed"; errorRedacted?: string | null },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/export`, {
    method: "POST",
    body: {
      outcome: input.outcome,
      error_redacted: input.errorRedacted ?? null,
    },
  });
}

export async function signOffIpControlReview(
  reviewId: string,
  // The attestation is the point of a sign-off, not paperwork around it: it is
  // what the signer is putting their name to.
  input: { expectedVersion: number; attestation: string },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/sign-off`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      attestation: input.attestation,
    },
  });
}

export async function fetchIpCoverageTransfersAwaitingMe(options?: EndpointRequestOptions): Promise<{
  transfers: IpCoverageTransferAwaiting[];
}> {
  return apiGetRequest("/api/ip/deadline-coverages/awaiting-me", options);
}

export async function decideIpCoverageTransfer(
  coverageId: string,
  input: { decision: "accepted" | "rejected"; reason?: string },
): Promise<unknown> {
  return apiRequest(`/api/ip/deadline-coverages/${coverageId}/replacement-decision`, {
    method: "POST",
    body: {
      decision: input.decision,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  });
}

export async function bulkReassignIpCoverage(input: {
  fromMembershipId: string;
  toMembershipId: string;
  reason: string;
  expectedVersions: Record<string, number>;
  // Defaults to "proposed": responsibility moves only once the replacement
  // accepts. "immediate" is for departure and emergency and requires an
  // escalation owner.
  transferMode?: "proposed" | "immediate";
  escalationMembershipId?: string;
}): Promise<{
  reassigned_count: number;
  responsible_count: number;
  backup_count: number;
  coverage_ids: string[];
  transfer_mode: "proposed" | "immediate";
  pending_count: number;
}> {
  return apiRequest("/api/ip/deadline-coverages/bulk-reassign", {
    method: "POST",
    body: {
      from_membership_id: input.fromMembershipId,
      to_membership_id: input.toMembershipId,
      reason: input.reason,
      expected_versions: input.expectedVersions,
      ...(input.transferMode ? { transfer_mode: input.transferMode } : {}),
      ...(input.escalationMembershipId
        ? { escalation_membership_id: input.escalationMembershipId }
        : {}),
    },
  });
}

export async function addIpRelatedRightObligation(
  docketId: string,
  input: {
    title: string;
    obligationType: "renewal" | "royalty" | "recordal" | "consent" | "quality_control" | "termination" | "other";
    ownerMembershipId: string;
    dueOn?: string | null;
    evidenceReference: string;
  },
): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/related-right-obligations`,
    {
      method: "POST",
      body: {
        title: input.title,
        obligation_type: input.obligationType,
        owner_membership_id: input.ownerMembershipId,
        due_on: input.dueOn ?? null,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function completeIpRelatedRightObligation(input: {
  docketId: string;
  obligationId: string;
  completionEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/related-right-obligations/${encodeURIComponent(input.obligationId)}/complete`,
    {
      method: "POST",
      body: {
        expected_status: "open",
        completion_evidence_reference: input.completionEvidenceReference,
      },
    },
  );
}

export async function reconcileIpCosts(
  docketId: string,
): Promise<IpCostReconciliationReport> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items/reconcile`,
    { method: "POST" },
  );
}
