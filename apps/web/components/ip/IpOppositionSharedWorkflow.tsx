"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Check, FileArchive, Gavel, Link2, TimerReset } from "lucide-react";
import { cloneElement, useEffect, useId, useMemo, useState, type ReactElement } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import { ExplainedSelect, enabledChoice, type ExplainedOption } from "@/components/ip/ExplainedSelect";
import { IpMatterLinkRequired } from "@/components/ip/IpDeadlineProposalBlockers";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PersonChecklist, PersonPicker } from "@/components/ui/PersonPicker";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDate } from "@/lib/dates";
import {
  datetimeLocalError,
  evidenceReferenceError,
  meaningfulTextError,
} from "@/lib/field-validation";
import {
  createIpSharedHearing,
  fetchIpDeadlineWorkspace,
  fetchIpOppositionSharedWorkflow,
  recordIpOppositionSharedAction,
  type IpDocket,
  type IpOppositionSharedWorkflow as SharedWorkflow,
  type IpOppositionWorkspace,
} from "@/lib/api/endpoints";

type ActionKind = Parameters<typeof recordIpOppositionSharedAction>[0]["actionKind"];

const SELECT_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm";
const ACTIONS: Array<{ value: ActionKind; label: string }> = [
  { value: "deadline_extended", label: "Deadline extension" },
  { value: "further_evidence_leave_recorded", label: "Further-evidence leave" },
  { value: "evidence_package_recorded", label: "Evidence package" },
  { value: "hearing_preparation_recorded", label: "Hearing preparation" },
  { value: "post_hearing_note_recorded", label: "Post-hearing note" },
  { value: "order_recorded", label: "Opposition order" },
  { value: "appeal_linked", label: "Appeal link" },
];

function FieldError({ id, message }: { id: string; message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="min-w-0 break-words text-xs text-[var(--color-danger-500)]">
      {message}
    </p>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string | null;
  children: ReactElement<{ id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string }>;
}) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [children.props["aria-describedby"], errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        ...(error ? { "aria-invalid": true } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      })}
      {errorId ? <FieldError id={errorId} message={error} /> : null}
    </div>
  );
}

function refs(value: string) {
  return value.split(",").map((row) => row.trim()).filter(Boolean);
}

function csvRefsError(raw: string, label: string, required: boolean): string | null {
  const items = refs(raw);
  if (items.length === 0) {
    if (raw.trim().length > 0) return `${label} must contain valid comma-separated references.`;
    return required ? `${label} is required.` : null;
  }
  for (const item of items) {
    const err = evidenceReferenceError(item, label, {
      required: true,
      minLength: 2,
      maxLength: 500,
      requireLetter: true,
    });
    if (err) return err;
  }
  return null;
}

function safeDateTimeIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

function readable(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function localDateTime() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  return now.toISOString().slice(0, 16);
}

function suggestedAction(next: SharedWorkflow["next_required_action"]): ActionKind {
  if (next === "record_evidence_package") return "evidence_package_recorded";
  if (next === "record_hearing_preparation") return "hearing_preparation_recorded";
  if (next === "record_post_hearing_note") return "post_hearing_note_recorded";
  if (next === "record_order") return "order_recorded";
  if (next === "link_appeal") return "appeal_linked";
  return "deadline_extended";
}

export function IpOppositionSharedWorkflow({
  docket,
  workspace,
  canReview,
  currentMembershipId,
}: {
  docket: IpDocket;
  workspace: IpOppositionWorkspace;
  canReview: boolean;
  currentMembershipId: string | null;
}) {
  const queryClient = useQueryClient();
  const proceeding = workspace.proceeding;
  const queryKey = ["ip", "opposition-shared-workflow", docket.id, proceeding.id];
  const workflow = useQuery({
    queryKey,
    queryFn: () => fetchIpOppositionSharedWorkflow({ docketId: docket.id, proceedingId: proceeding.id }),
  });
  // An extension re-confirms the deadline: offer exactly the people its
  // confirmation accepts (stable Matter and IP-record access).
  const deadlineWorkspace = useQuery({
    queryKey: ["ip", "deadline-workspace", docket.id],
    queryFn: () => fetchIpDeadlineWorkspace(docket.id),
  });
  const responsibleIds = deadlineWorkspace.data?.eligible_responsible_membership_ids;
  const responsibleEmpty = "No colleague has lasting access to this matter and IP record. An owner or admin can grant access on the matter.";

  const [actionKind, setActionKind] = useState<ActionKind>("deadline_extended");
  const [sourceReference, setSourceReference] = useState("");
  const [effectiveAt, setEffectiveAt] = useState(localDateTime);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [evidenceRefs, setEvidenceRefs] = useState("");
  const [documentRefs, setDocumentRefs] = useState("");
  const [acknowledgeBackdated, setAcknowledgeBackdated] = useState(false);

  const [deadlineId, setDeadlineId] = useState("");
  const [newDeadlineOn, setNewDeadlineOn] = useState("");
  const [primaryId, setPrimaryId] = useState(currentMembershipId ?? "");
  const [backupId, setBackupId] = useState("");

  const [packageKind, setPackageKind] = useState<"rule_45" | "rule_46" | "rule_47" | "further_evidence">(
    proceeding.side === "applicant" ? "rule_46" : "rule_45",
  );
  const [packageVersion, setPackageVersion] = useState(1);
  const [deponent, setDeponent] = useState("");
  const [affidavitRef, setAffidavitRef] = useState("");
  const [exhibitRefs, setExhibitRefs] = useState("");
  const [indexRef, setIndexRef] = useState("");
  const [reliedRefs, setReliedRefs] = useState("");
  const [foreignLanguageRefs, setForeignLanguageRefs] = useState("");
  const [filingReference, setFilingReference] = useState("");
  const [filedOn, setFiledOn] = useState("");
  const [signatory, setSignatory] = useState("");
  const [authority, setAuthority] = useState("");
  const [place, setPlace] = useState("");
  const [paragraphs, setParagraphs] = useState("");
  const [knowledgeBasis, setKnowledgeBasis] = useState("");
  const [signedRef, setSignedRef] = useState("");
  const [serviceMethod, setServiceMethod] = useState("");
  const [serviceDestination, setServiceDestination] = useState("");
  const [serviceRefs, setServiceRefs] = useState("");
  const [leaveReference, setLeaveReference] = useState("");
  const [leaveScope, setLeaveScope] = useState("");
  const [leaveGrantedOn, setLeaveGrantedOn] = useState("");

  const [hearingId, setHearingId] = useState("");
  const [checklist, setChecklist] = useState("");
  const [issues, setIssues] = useState("");
  const [hearingEvidenceRefs, setHearingEvidenceRefs] = useState("");
  const [authorityRefs, setAuthorityRefs] = useState("");
  const [submissionRefs, setSubmissionRefs] = useState("");
  const [attendanceIds, setAttendanceIds] = useState(currentMembershipId ?? "");
  const [causeListSource, setCauseListSource] = useState("");
  const [postHearingNotes, setPostHearingNotes] = useState("");
  const [hearingOn, setHearingOn] = useState("");
  const [hearingForum, setHearingForum] = useState(workspace.profile?.forum ?? proceeding.office);
  const [hearingPurpose, setHearingPurpose] = useState("Opposition hearing");

  const [operativeResult, setOperativeResult] = useState("");
  const [costDirections, setCostDirections] = useState("");
  const [complianceDirection, setComplianceDirection] = useState("");
  const [complianceDueOn, setComplianceDueOn] = useState("");
  const [orderDocumentRef, setOrderDocumentRef] = useState("");
  const [appealReview, setAppealReview] = useState<"required" | "not_required" | "pending">("pending");
  const [appealTargetKind, setAppealTargetKind] = useState<"" | "appeal_proceeding" | "matter">("");
  const [appealTargetId, setAppealTargetId] = useState("");
  const [appealIdentifier, setAppealIdentifier] = useState("");
  const [orderEventId, setOrderEventId] = useState("");

  // The record type follows the next required step; no deadline, hearing or
  // order is ever chosen on the user's behalf (B4-ADJ-22).
  useEffect(() => {
    if (!workflow.data) return;
    setActionKind(suggestedAction(workflow.data.next_required_action));
  }, [workflow.data]);

  const deadlineOptions: ExplainedOption[] = (workflow.data?.active_deadlines ?? []).map((row) => ({
    value: row.id,
    label: `${row.title} - ${row.result_on ?? "date unresolved"}`,
  }));
  // The hearing statuses this record accepts come from the API's own
  // validator table (hearing_statuses_by_action); with no table every
  // hearing is refused rather than guessed.
  const allowedHearingStatuses = new Set(workflow.data?.hearing_statuses_by_action?.[actionKind] ?? []);
  const hearingOptions: ExplainedOption[] = (workflow.data?.shared_hearings ?? []).map((row) => ({
    value: row.id,
    label: `${row.hearing_on} - ${row.forum_name} - ${row.status}`,
    reason: !allowedHearingStatuses.has(row.status)
      ? actionKind === "post_hearing_note_recorded"
        ? "mark the hearing completed first"
        : "only a scheduled or adjourned hearing can be prepared"
      : null,
  }));
  const orderOptions: ExplainedOption[] = (workflow.data?.shared_actions ?? [])
    .filter((event) => event.payload_json.action_kind === "order_recorded")
    .map((event) => ({
      value: event.id,
      label: `${event.source_reference ?? "Opposition order"} - ${formatLegalDate(event.effective_at)}`,
    }));
  const appealProceedings = workflow.data?.appeal_proceedings ?? [];
  const appealProceedingOptions: ExplainedOption[] = appealProceedings.map((row) => ({
    value: row.id,
    label: `Appeal before ${row.office} - ${readable(row.stage)}`,
    reason: row.appeal_identifiers.length ? null : "no appeal number recorded",
  }));
  const appealNumberOptions: ExplainedOption[] = (
    appealProceedings.find((row) => row.id === appealTargetId)?.appeal_identifiers ?? []
  ).map((value) => ({ value, label: value }));
  const appealProceedingAvailable = appealProceedingOptions.some((option) => !option.reason);
  const chosenDeadlineId = enabledChoice(deadlineOptions, deadlineId);
  const chosenHearingId = enabledChoice(hearingOptions, hearingId);
  const chosenOrderEventId = enabledChoice(orderOptions, orderEventId);
  const chosenAppealTargetId = appealTargetKind === "appeal_proceeding"
    ? enabledChoice(appealProceedingOptions, appealTargetId)
    : appealTargetKind === "matter" ? appealTargetId : "";
  const chosenAppealIdentifier = appealTargetKind === "appeal_proceeding"
    ? enabledChoice(appealNumberOptions, appealIdentifier)
    : appealIdentifier;

  const selectedDeadline = workflow.data?.active_deadlines.find((row) => row.id === chosenDeadlineId);
  const selectedHearing = workflow.data?.shared_hearings.find((row) => row.id === chosenHearingId);
  const eventDetails = useMemo(() => {
    const verification = {
      signatory,
      authority,
      place,
      verified_on: filedOn,
      verified_paragraph_ranges: refs(paragraphs),
      knowledge_basis: knowledgeBasis,
      signed_document_ref: signedRef,
    };
    const service = {
      method: serviceMethod,
      destination: serviceDestination,
      served_on: filedOn,
      starts_response_period: false,
      evidence_refs: refs(serviceRefs),
    };
    const preparation = {
      shared_hearing_id: chosenHearingId,
      checklist_items: refs(checklist),
      issues: refs(issues),
      evidence_document_refs: refs(hearingEvidenceRefs),
      authority_refs: refs(authorityRefs),
      written_submission_document_refs: refs(submissionRefs),
      attendance_membership_ids: refs(attendanceIds),
      cause_list_source: causeListSource,
      post_hearing_notes: actionKind === "post_hearing_note_recorded" ? postHearingNotes : null,
    };
    return {
      deadlineExtension: selectedDeadline ? {
        deadline_id: selectedDeadline.id,
        expected_deadline_version: selectedDeadline.version,
        new_result_on: newDeadlineOn,
        responsibilities: [
          { membership_id: primaryId, role: "primary", accepted: true },
          { membership_id: backupId, role: "backup", accepted: true },
        ],
        reminder_offsets_days: [7, 1, 0],
      } : null,
      furtherEvidenceLeave: {
        leave_or_order_reference: leaveReference,
        permitted_scope: leaveScope,
        granted_on: leaveGrantedOn,
      },
      evidencePackage: {
        package_kind: packageKind,
        package_version: packageVersion,
        affidavit_deponent: deponent,
        affidavit_document_ref: affidavitRef,
        exhibit_document_refs: refs(exhibitRefs),
        index_document_ref: indexRef,
        verification,
        relied_on_document_refs: refs(reliedRefs),
        foreign_language_document_refs: refs(foreignLanguageRefs),
        filing_reference: filingReference,
        filed_on: filedOn,
        service,
        leave_or_order_reference: packageKind === "further_evidence" ? leaveReference : null,
      },
      hearingPreparation: preparation,
      orderDetails: {
        operative_result: operativeResult,
        affected_application_id: proceeding.application_id,
        affected_proceeding_id: proceeding.id,
        costs_and_directions: refs(costDirections),
        compliance_directions: complianceDirection.trim() && complianceDueOn
          ? [{ direction: complianceDirection, due_on: complianceDueOn }]
          : [],
        appeal_review: appealReview,
        order_document_ref: orderDocumentRef,
      },
      appealLink: {
        target_kind: appealTargetKind || "matter",
        target_id: chosenAppealTargetId,
        appeal_identifier: chosenAppealIdentifier,
        order_event_id: chosenOrderEventId,
      },
    };
  }, [actionKind, affidavitRef, chosenAppealIdentifier, appealReview, chosenAppealTargetId, appealTargetKind, attendanceIds, authority, authorityRefs, backupId, causeListSource, checklist, complianceDirection, complianceDueOn, costDirections, deponent, exhibitRefs, filedOn, filingReference, foreignLanguageRefs, hearingEvidenceRefs, chosenHearingId, indexRef, issues, knowledgeBasis, leaveGrantedOn, leaveReference, leaveScope, newDeadlineOn, operativeResult, orderDocumentRef, chosenOrderEventId, packageKind, packageVersion, paragraphs, place, postHearingNotes, primaryId, proceeding.application_id, proceeding.id, reliedRefs, selectedDeadline, serviceDestination, serviceMethod, serviceRefs, signatory, signedRef, submissionRefs]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: ["ip", "opposition-workspace", docket.id, proceeding.id] }),
      queryClient.invalidateQueries({ queryKey: ["ip", "opposition-applicant-workflow", docket.id, proceeding.id] }),
      queryClient.invalidateQueries({ queryKey: ["ip", "opposition-opponent-workflow", docket.id, proceeding.id] }),
      queryClient.invalidateQueries({ queryKey: ["ip", "shared-hearings", docket.id] }),
    ]);
  };
  const mutationOptions = {
    onSuccess: async () => { toast.success("Opposition record updated."); await refresh(); },
    onError: (error: unknown) => toast.error(apiErrorMessage(error, "The opposition record was rejected.")),
  };
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const markTouched = (key: string) =>
    setTouched((current) => (current[key] ? current : { ...current, [key]: true }));
  const effectiveAtIso = safeDateTimeIso(effectiveAt);
  const effectiveAtError = datetimeLocalError(effectiveAt, "Effective at", { required: true });
  const sourceRefError = evidenceReferenceError(sourceReference, "Source reference", {
    required: true,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const confirmationError = meaningfulTextError(confirmation, "Lawyer confirmation", {
    required: true,
    minLength: 2,
    maxLength: 500,
  });
  const evidenceRefsError = csvRefsError(evidenceRefs, "Evidence references", true);
  const documentRefsError = csvRefsError(documentRefs, "Document references", false);
  const reasonError = meaningfulTextError(reason, "Reason", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });

  const record = useMutation({
    mutationFn: () => {
      if (!currentMembershipId || !effectiveAtIso) throw new Error("A responsible member and valid date are required.");
      return recordIpOppositionSharedAction({
        docketId: docket.id,
        proceedingId: proceeding.id,
        lifecycleVersion: docket.lifecycle_version,
        proceedingVersion: proceeding.version,
        responsibleMembershipId: currentMembershipId,
        actionKind,
        sourceReference: sourceReference.trim(),
        effectiveAt: effectiveAtIso,
        reason: reason.trim(),
        authorizedConfirmation: confirmation.trim(),
        evidenceRefs: refs(evidenceRefs),
        documentRefs: refs(documentRefs),
        acknowledgeBackdated,
        ...(actionKind === "deadline_extended" ? { deadlineExtension: eventDetails.deadlineExtension } : {}),
        ...(actionKind === "further_evidence_leave_recorded" ? { furtherEvidenceLeave: eventDetails.furtherEvidenceLeave } : {}),
        ...(actionKind === "evidence_package_recorded" ? { evidencePackage: eventDetails.evidencePackage } : {}),
        ...(["hearing_preparation_recorded", "post_hearing_note_recorded"].includes(actionKind) ? { hearingPreparation: eventDetails.hearingPreparation } : {}),
        ...(actionKind === "order_recorded" ? { orderDetails: eventDetails.orderDetails } : {}),
        ...(actionKind === "appeal_linked" ? { appealLink: eventDetails.appealLink } : {}),
      });
    },
    ...mutationOptions,
  });
  const scheduleHearing = useMutation({
    mutationFn: () => {
      if (!currentMembershipId) throw new Error("A responsible member is required.");
      return createIpSharedHearing({
        docketId: docket.id,
        hearingOn,
        timeStatus: "time_not_published",
        timezone: "Asia/Kolkata",
        forumName: hearingForum,
        purpose: hearingPurpose,
        hearingMode: "unknown",
        source: "manual",
        responsibleMembershipId: currentMembershipId,
        attendeeMembershipIds: [currentMembershipId],
        reminderOffsetsHours: [168, 24],
        reminderChannels: ["in_app", "email"],
        reminderRecipientMembershipIds: [currentMembershipId],
      });
    },
    ...mutationOptions,
  });

  if (workflow.isLoading) return <Skeleton className="h-36 w-full" />;
  if (workflow.isError) return <QueryErrorState error={workflow.error} onRetry={() => workflow.refetch()} />;
  if (!workflow.data) return null;

  const commonReady = Boolean(
    canReview &&
      currentMembershipId &&
      effectiveAtIso &&
      !effectiveAtError &&
      !sourceRefError &&
      !confirmationError &&
      !evidenceRefsError &&
      !documentRefsError &&
      !reasonError,
  );
  const detailReady = actionKind === "deadline_extended"
    ? Boolean(docket.matter_id && selectedDeadline && newDeadlineOn && primaryId.trim() && backupId.trim() && primaryId.trim() !== backupId.trim())
    : actionKind === "further_evidence_leave_recorded"
      ? Boolean(leaveReference.trim() && leaveScope.trim().length >= 5 && leaveGrantedOn)
      : actionKind === "evidence_package_recorded"
        ? Boolean(deponent.trim() && affidavitRef.trim() && refs(exhibitRefs).length && indexRef.trim() && refs(reliedRefs).length && filingReference.trim() && filedOn && signatory.trim() && authority.trim() && place.trim() && refs(paragraphs).length && knowledgeBasis.trim() && signedRef.trim() && serviceMethod.trim() && serviceDestination.trim() && refs(serviceRefs).length && (packageKind !== "further_evidence" || leaveReference.trim()))
        : ["hearing_preparation_recorded", "post_hearing_note_recorded"].includes(actionKind)
          ? Boolean(selectedHearing && refs(checklist).length && refs(issues).length && refs(hearingEvidenceRefs).length && refs(authorityRefs).length && refs(attendanceIds).length && causeListSource.trim() && (actionKind !== "post_hearing_note_recorded" || postHearingNotes.trim()))
          : actionKind === "order_recorded"
            ? Boolean(operativeResult.trim().length >= 5 && proceeding.application_id && orderDocumentRef.trim())
            : Boolean(appealTargetKind && chosenAppealTargetId && chosenAppealIdentifier.trim() && chosenOrderEventId);

  return (
    <section data-testid="ip-opposition-shared-workflow" className="min-w-0 space-y-4 border-t border-[var(--color-line)] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="font-semibold">Evidence, hearing and decision</h4><p className="text-sm text-[var(--color-mute)]">Next: {readable(workflow.data.next_required_action)}</p></div>
        <Badge tone={workflow.data.current_stage === "closed" ? "neutral" : "brand"}>{readable(workflow.data.current_stage)}</Badge>
      </div>

      {workflow.data.next_required_action === "schedule_hearing" ? <form className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => { event.preventDefault(); scheduleHearing.mutate(); }}>
        <Field label="Hearing date"><Input type="date" value={hearingOn} onChange={(event) => setHearingOn(event.target.value)} /></Field>
        <Field label="Forum"><Input value={hearingForum} onChange={(event) => setHearingForum(event.target.value)} /></Field>
        <Field label="Purpose"><Input value={hearingPurpose} onChange={(event) => setHearingPurpose(event.target.value)} /></Field>
        <div className="flex items-end"><Button type="submit" disabled={!canReview || !currentMembershipId || !hearingOn || hearingForum.trim().length < 2 || hearingPurpose.trim().length < 2 || scheduleHearing.isPending}><CalendarPlus className="h-4 w-4" /> Schedule hearing</Button></div>
      </form> : null}

      <form noValidate className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!commonReady || !detailReady) return; record.mutate(); }}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Record type"><select className={SELECT_CLASS} value={actionKind} onChange={(event) => setActionKind(event.target.value as ActionKind)}>{ACTIONS.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}</select></Field>
          <Field label="Effective at" error={touched.effectiveAt ? effectiveAtError : null}>
            <Input type="datetime-local" value={effectiveAt} onBlur={() => markTouched("effectiveAt")} onChange={(event) => { setEffectiveAt(event.target.value); markTouched("effectiveAt"); }} />
          </Field>
          <Field label="Source reference" error={touched.sourceReference ? sourceRefError : null}>
            <Input value={sourceReference} onBlur={() => markTouched("sourceReference")} onChange={(event) => { setSourceReference(event.target.value); markTouched("sourceReference"); }} />
          </Field>
          <Field label="Lawyer confirmation" error={touched.confirmation ? confirmationError : null}>
            <Input value={confirmation} onBlur={() => markTouched("confirmation")} onChange={(event) => { setConfirmation(event.target.value); markTouched("confirmation"); }} />
          </Field>
        </div>

        {actionKind === "deadline_extended" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <ExplainedSelect id="shared-extension-deadline" label="Active deadline" className={SELECT_CLASS} value={chosenDeadlineId} onChange={setDeadlineId} options={deadlineOptions} placeholder="Select a deadline" emptyText="This opposition has no confirmed deadline to extend. Propose and confirm one in the applicant or opponent workflow above, or on the Hearings and deadlines tab." />
          <Field label="Extended result date"><Input type="date" value={newDeadlineOn} onChange={(event) => setNewDeadlineOn(event.target.value)} /></Field>
          <div className="flex min-w-0 flex-col gap-1"><Label htmlFor="shared-extension-primary">Responsible lawyer</Label><PersonPicker id="shared-extension-primary" value={primaryId} onChange={setPrimaryId} onlyMembershipIds={responsibleIds ?? []} disabled={!responsibleIds} emptyText={responsibleEmpty} /></div>
          <div className="flex min-w-0 flex-col gap-1"><Label htmlFor="shared-extension-backup">Backup lawyer</Label><PersonPicker id="shared-extension-backup" value={backupId} onChange={setBackupId} excludeMembershipIds={[primaryId]} onlyMembershipIds={responsibleIds ?? []} disabled={!responsibleIds} emptyText={responsibleEmpty} placeholder="Select a backup…" /></div>
          {docket.matter_id ? null : <IpMatterLinkRequired id="shared-extension-matter-required" docketId={docket.id} />}
          {deadlineWorkspace.isError ? <p className="text-xs text-[var(--color-danger)] md:col-span-2 xl:col-span-4" role="alert">Colleagues who can own this deadline could not be loaded. <button type="button" className="underline" onClick={() => deadlineWorkspace.refetch()}>Retry</button></p> : null}
        </div> : null}

        {actionKind === "further_evidence_leave_recorded" ? <div className="grid gap-3 md:grid-cols-3">
          <Field label="Leave or order reference"><Input value={leaveReference} onChange={(event) => setLeaveReference(event.target.value)} /></Field>
          <Field label="Granted on"><Input type="date" value={leaveGrantedOn} onChange={(event) => setLeaveGrantedOn(event.target.value)} /></Field>
          <Field label="Permitted scope"><Textarea value={leaveScope} onChange={(event) => setLeaveScope(event.target.value)} /></Field>
        </div> : null}

        {actionKind === "evidence_package_recorded" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Evidence rule"><select className={SELECT_CLASS} value={packageKind} onChange={(event) => setPackageKind(event.target.value as typeof packageKind)}><option value="rule_45">Rule 45</option><option value="rule_46">Rule 46</option><option value="rule_47">Rule 47</option><option value="further_evidence">Further evidence</option></select></Field>
          <Field label="Package version"><Input type="number" min={1} value={packageVersion} onChange={(event) => setPackageVersion(Number(event.target.value))} /></Field>
          <Field label="Affidavit deponent"><Input value={deponent} onChange={(event) => setDeponent(event.target.value)} /></Field>
          <Field label="Affidavit document"><Input value={affidavitRef} onChange={(event) => setAffidavitRef(event.target.value)} /></Field>
          <Field label="Exhibit documents"><Input value={exhibitRefs} onChange={(event) => setExhibitRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Evidence index"><Input value={indexRef} onChange={(event) => setIndexRef(event.target.value)} /></Field>
          <Field label="Relied-on documents"><Input value={reliedRefs} onChange={(event) => setReliedRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Foreign-language documents"><Input value={foreignLanguageRefs} onChange={(event) => setForeignLanguageRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Filing reference"><Input value={filingReference} onChange={(event) => setFilingReference(event.target.value)} /></Field>
          <Field label="Filed and verified on"><Input type="date" value={filedOn} onChange={(event) => setFiledOn(event.target.value)} /></Field>
          <Field label="Signatory"><Input value={signatory} onChange={(event) => setSignatory(event.target.value)} /></Field>
          <Field label="Authority"><Input value={authority} onChange={(event) => setAuthority(event.target.value)} /></Field>
          <Field label="Place"><Input value={place} onChange={(event) => setPlace(event.target.value)} /></Field>
          <Field label="Verified paragraphs"><Input value={paragraphs} onChange={(event) => setParagraphs(event.target.value)} placeholder="1-12, verification" /></Field>
          <Field label="Knowledge basis"><Textarea value={knowledgeBasis} onChange={(event) => setKnowledgeBasis(event.target.value)} /></Field>
          <Field label="Signed affidavit reference"><Input value={signedRef} onChange={(event) => setSignedRef(event.target.value)} /></Field>
          <Field label="Service method"><Input value={serviceMethod} onChange={(event) => setServiceMethod(event.target.value)} /></Field>
          <Field label="Service destination"><Input value={serviceDestination} onChange={(event) => setServiceDestination(event.target.value)} /></Field>
          <Field label="Service evidence"><Input value={serviceRefs} onChange={(event) => setServiceRefs(event.target.value)} placeholder="Comma separated" /></Field>
          {packageKind === "further_evidence" ? <Field label="Leave or order reference"><Input value={leaveReference} onChange={(event) => setLeaveReference(event.target.value)} /></Field> : null}
        </div> : null}

        {["hearing_preparation_recorded", "post_hearing_note_recorded"].includes(actionKind) ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <ExplainedSelect id="shared-hearing" label="Shared hearing" className={SELECT_CLASS} value={chosenHearingId} onChange={setHearingId} options={hearingOptions} placeholder="Select a hearing" emptyText={hearingOptions.length === 0 ? "No hearing is recorded for this IP record. Schedule one on the Hearings and deadlines tab, or above once the opposition is pending hearing." : actionKind === "post_hearing_note_recorded" ? "No hearing is completed yet. Mark the hearing completed on the Hearings and deadlines tab first." : "No hearing is scheduled or adjourned. Schedule one on the Hearings and deadlines tab."} />
          <Field label="Checklist items"><Input value={checklist} onChange={(event) => setChecklist(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Issues"><Input value={issues} onChange={(event) => setIssues(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Evidence documents"><Input value={hearingEvidenceRefs} onChange={(event) => setHearingEvidenceRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Authorities"><Input value={authorityRefs} onChange={(event) => setAuthorityRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Written submissions"><Input value={submissionRefs} onChange={(event) => setSubmissionRefs(event.target.value)} placeholder="Comma separated" /></Field>
          <PersonChecklist id="shared-hearing-attendance" legend="Attending colleagues" value={refs(attendanceIds)} onChange={(ids) => setAttendanceIds(ids.join(","))} />
          <Field label="Cause-list source"><Input value={causeListSource} onChange={(event) => setCauseListSource(event.target.value)} /></Field>
          {actionKind === "post_hearing_note_recorded" ? <Field label="Post-hearing note"><Textarea value={postHearingNotes} onChange={(event) => setPostHearingNotes(event.target.value)} /></Field> : null}
        </div> : null}

        {actionKind === "order_recorded" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Operative result"><Textarea value={operativeResult} onChange={(event) => setOperativeResult(event.target.value)} /></Field>
          <Field label="Costs and directions"><Input value={costDirections} onChange={(event) => setCostDirections(event.target.value)} placeholder="Comma separated" /></Field>
          <Field label="Compliance direction"><Textarea value={complianceDirection} onChange={(event) => setComplianceDirection(event.target.value)} /></Field>
          <Field label="Compliance due date"><Input type="date" value={complianceDueOn} onChange={(event) => setComplianceDueOn(event.target.value)} /></Field>
          <Field label="Order document"><Input value={orderDocumentRef} onChange={(event) => setOrderDocumentRef(event.target.value)} /></Field>
          <Field label="Appeal review"><select className={SELECT_CLASS} value={appealReview} onChange={(event) => setAppealReview(event.target.value as typeof appealReview)}><option value="pending">Pending</option><option value="required">Required</option><option value="not_required">Not required</option></select></Field>
        </div> : null}

        {actionKind === "appeal_linked" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <ExplainedSelect id="shared-appeal-target-kind" label="Appeal target" className={SELECT_CLASS} value={appealTargetKind} onChange={(value) => { setAppealTargetKind(value as typeof appealTargetKind); setAppealTargetId(""); setAppealIdentifier(""); }} options={[{ value: "appeal_proceeding", label: "Appeal proceeding on this IP record", reason: appealProceedingAvailable ? null : appealProceedings.length ? "no appeal number recorded yet" : "none recorded yet" }, { value: "matter", label: "Matter" }]} placeholder="Select where the appeal is tracked" emptyText="" />
          {appealTargetKind === "appeal_proceeding" ? <>
            <ExplainedSelect id="shared-appeal-proceeding" label="Appeal proceeding" className={SELECT_CLASS} value={chosenAppealTargetId} onChange={(value) => { setAppealTargetId(value); setAppealIdentifier(""); }} options={appealProceedingOptions} placeholder="Select an appeal proceeding" emptyText="No appeal proceeding with an appeal number is recorded on this IP record. Link the appeal as a Matter instead." />
            <ExplainedSelect id="shared-appeal-number" label="Appeal number" className={SELECT_CLASS} value={chosenAppealIdentifier} onChange={setAppealIdentifier} options={appealNumberOptions} placeholder="Select the appeal number" emptyText="Choose an appeal proceeding first." />
          </> : null}
          {appealTargetKind === "matter" ? <>
            <MatterPicker className="md:col-span-2" id="shared-appeal-matter" label="Appeal Matter" searchLabel="Search Matters for the appeal" value={appealTargetId} onChange={(next) => setAppealTargetId(next)} />
            <Field label="Appeal number"><Input value={appealIdentifier} onChange={(event) => setAppealIdentifier(event.target.value)} placeholder="e.g. C.A.(COMM.IPD-TM) 12/2026" /></Field>
          </> : null}
          <ExplainedSelect id="shared-appeal-order" label="Opposition order event" className={SELECT_CLASS} value={chosenOrderEventId} onChange={setOrderEventId} options={orderOptions} placeholder="Select the order appealed" emptyText="No opposition order is recorded yet. Record it with Record type: Opposition order first." />
        </div> : null}

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Evidence references" error={touched.evidenceRefs ? evidenceRefsError : null}>
            <Input value={evidenceRefs} onBlur={() => markTouched("evidenceRefs")} onChange={(event) => { setEvidenceRefs(event.target.value); markTouched("evidenceRefs"); }} placeholder="Comma separated" />
          </Field>
          <Field label="Document references" error={touched.documentRefs ? documentRefsError : null}>
            <Input value={documentRefs} onBlur={() => markTouched("documentRefs")} onChange={(event) => { setDocumentRefs(event.target.value); markTouched("documentRefs"); }} placeholder="Comma separated" />
          </Field>
          <Field label="Reason" error={touched.reason ? reasonError : null}>
            <Textarea value={reason} onBlur={() => markTouched("reason")} onChange={(event) => { setReason(event.target.value); markTouched("reason"); }} />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={acknowledgeBackdated} onChange={(event) => setAcknowledgeBackdated(event.target.checked)} /> Recalculation preview reviewed</label>
        </div>
        <Button type="submit" disabled={!commonReady || !detailReady || record.isPending}>
          {actionKind === "deadline_extended" ? <TimerReset className="h-4 w-4" /> : actionKind === "order_recorded" ? <Gavel className="h-4 w-4" /> : actionKind === "appeal_linked" ? <Link2 className="h-4 w-4" /> : actionKind.includes("hearing") ? <Check className="h-4 w-4" /> : <FileArchive className="h-4 w-4" />}
          Record {ACTIONS.find((row) => row.value === actionKind)?.label.toLowerCase()}
        </Button>
      </form>

      {workflow.data.shared_actions.length ? <section className="border-t border-[var(--color-line)] pt-4"><h5 className="font-semibold">Shared event history</h5><ol className="mt-2 space-y-2">{[...workflow.data.shared_actions].reverse().map((event) => <li key={event.id} className="grid min-w-0 gap-1 rounded-md bg-[var(--color-bg-2)] p-3 text-sm md:grid-cols-[1fr_auto]"><div><strong>{readable(String(event.payload_json.action_kind ?? event.event_kind))}</strong><p className="break-words text-xs text-[var(--color-mute)]">{event.reason}</p></div><time className="text-xs text-[var(--color-mute)]">{formatLegalDate(event.effective_at)}</time></li>)}</ol></section> : null}
    </section>
  );
}
