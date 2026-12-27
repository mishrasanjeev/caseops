"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ExternalLink, Plus, Save, Scale, Trash2 } from "lucide-react";
import { cloneElement, useEffect, useId, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { RecordSelect } from "@/components/ui/RecordSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import { IpOppositionApplicantWorkflow } from "@/components/ip/IpOppositionApplicantWorkflow";
import { IpOppositionOpponentWorkflow } from "@/components/ip/IpOppositionOpponentWorkflow";
import { IpOppositionSharedWorkflow } from "@/components/ip/IpOppositionSharedWorkflow";
import { IpOppositionSpecializedPaths } from "@/components/ip/IpOppositionSpecializedPaths";
import { IpPleadingWorkspace } from "@/components/ip/IpPleadingWorkspace";
import { NiceClassPicker } from "@/components/ip/NiceClassPicker";
import { ApiError, apiErrorMessage, apiValidationIssues } from "@/lib/api/config";
import { formatLegalDateTime } from "@/lib/dates";
import {
  createIpOppositionProceeding,
  fetchIpCoreRecords,
  fetchIpOppositionWorkspace,
  saveIpOppositionWorkspace,
  transitionIpOppositionStage,
  type IpDocket,
  type IpOppositionGround,
  type IpOppositionProfile,
} from "@/lib/api/endpoints";
import { todayLocalDateInput } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import {
  evidenceReferenceError,
  ipIdentifierError,
  isoJurisdictionCodeError,
  meaningfulTextError,
  personOrOrgNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
import { externalHref } from "@/lib/safe-href";

const TODAY = todayLocalDateInput();
const SELECT_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";

type PartyDraft = {
  role: "applicant" | "opponent" | "agent" | "counsel";
  party_name: string;
  source: string;
};
// The class is chosen from the Nice catalogue; null until chosen (BUG-002).
type ScopeDraft = { class_number: number | null; goods_services_segment: string };
type RightDraft = IpOppositionProfile["relied_on_rights"][number];

const EMPTY_PARTIES: PartyDraft[] = [
  { role: "applicant", party_name: "", source: "opposition notice" },
  { role: "opponent", party_name: "", source: "opposition notice" },
];
const EMPTY_GROUND: IpOppositionGround = {
  category: "earlier_mark",
  lawyer_detail: "",
  classification_source: "manual",
};
const EMPTY_SCOPE: ScopeDraft = { class_number: null, goods_services_segment: "" };
const EMPTY_RIGHT: RightDraft = {
  mark_or_right: "",
  jurisdiction: "IN",
  identifier: null,
  status: "registered",
  owner: "",
  goods_services: "",
  reputation_claim: null,
  use_claim: null,
  evidence_refs: [],
};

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
    <div className="block min-w-0 space-y-1.5">
      <Label className="block break-words leading-snug" htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        ...(error ? { "aria-invalid": true } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      })}
      {errorId ? <FieldError id={errorId} message={error} /> : null}
    </div>
  );
}

function splitRefs(value: string): string[] {
  return value.split(",").map((row) => row.trim()).filter(Boolean);
}

function strictPartyNameError(
  value: string | null | undefined,
  label: string,
  required = true,
): string | null {
  const base = personOrOrgNameError(value, label, { required, minLength: 2, maxLength: 255 });
  if (base) return base;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const letterCount = (trimmed.match(/\p{L}/gu) ?? []).length;
  if (letterCount < 2) {
    return `${label} must include at least two letters.`;
  }
  return null;
}

function csvRefsError(
  raw: string,
  label: string,
  opts: { required?: boolean; requireLetter?: boolean } = {},
): string | null {
  const { required = false, requireLetter = true } = opts;
  const items = splitRefs(raw);
  if (items.length === 0) {
    if (raw.trim().length > 0) {
      return `${label} must contain valid comma-separated references.`;
    }
    return required ? `${label} is required.` : null;
  }
  for (const item of items) {
    const err = evidenceReferenceError(item, label, {
      required: true,
      minLength: 2,
      maxLength: 500,
      requireLetter,
    });
    if (err) return err;
  }
  return null;
}

function readable(value: string): string {
  return enumLabel(value);
}

export function IpOppositionWorkspace({
  docket,
  canWrite,
  canReview,
  canCreateDraft = false,
  canEditDraft = false,
  canGenerateDraft = false,
  canReviewDraft = false,
  canFinalizeDraft = false,
  currentMembershipId,
  initialProceedingId = null,
  initialDraftId = null,
  focusDraftOnly = false,
}: {
  docket: IpDocket;
  canWrite: boolean;
  canReview: boolean;
  canCreateDraft?: boolean;
  canEditDraft?: boolean;
  canGenerateDraft?: boolean;
  canReviewDraft?: boolean;
  canFinalizeDraft?: boolean;
  currentMembershipId: string | null;
  initialProceedingId?: string | null;
  initialDraftId?: string | null;
  focusDraftOnly?: boolean;
}) {
  const queryClient = useQueryClient();
  const core = useQuery({
    queryKey: ["ip", "core-records", docket.id],
    queryFn: () => fetchIpCoreRecords(docket.id),
  });
  const oppositions = useMemo(
    () => (core.data?.proceedings ?? []).filter((row) => row.proceeding_kind === "opposition"),
    [core.data?.proceedings],
  );
  const [selectedId, setSelectedId] = useState(initialProceedingId ?? "");
  const oppositionOptions = oppositions.map(row => ({ value: row.id,
    label: `${readable(row.side)} · ${readable(row.stage)} · ${row.office}` }));
  const selectedOpposition = oppositions.find((row) => row.id === selectedId) ?? null;
  const pleadingProceedingId = selectedOpposition?.id ?? (
    selectedId === initialProceedingId ? initialProceedingId : null
  );
  useEffect(() => {
    if (!core.data) return;
    if (!selectedId && oppositions[0]) setSelectedId(oppositions[0].id);
    if (selectedId && !oppositions.some((row) => row.id === selectedId)) {
      setSelectedId(oppositions[0]?.id ?? "");
    }
  }, [core.data, oppositions, selectedId]);

  const workspace = useQuery({
    queryKey: ["ip", "opposition-workspace", docket.id, selectedId],
    queryFn: () => fetchIpOppositionWorkspace({ docketId: docket.id, proceedingId: selectedId }),
    enabled: Boolean(selectedOpposition) && !focusDraftOnly,
  });

  const [applicationId, setApplicationId] = useState("");
  const [side, setSide] = useState<"applicant" | "opponent">("applicant");
  const [originKind, setOriginKind] = useState<
    "linked_application" | "registry_event" | "watch_hit" | "manual_intake"
  >("registry_event");
  const [office, setOffice] = useState("Trade Marks Registry Delhi");
  const [jurisdiction, setJurisdiction] = useState("IN");
  const [oppositionNumber, setOppositionNumber] = useState("");
  const [numberSource, setNumberSource] = useState("registry notice");
  const [createSubmitted, setCreateSubmitted] = useState(false);
  const [createTouched, setCreateTouched] = useState({
    oppositionNumber: false,
    office: false,
    jurisdiction: false,
    numberSource: false,
  });

  useEffect(() => {
    if (!applicationId && core.data?.applications[0]) {
      setApplicationId(core.data.applications[0].id);
    }
  }, [applicationId, core.data?.applications]);

  const createOppositionNumberError = ipIdentifierError(oppositionNumber, "Opposition number", {
    required: false,
    minLength: 2,
    maxLength: 120,
  });
  const createOfficeError = meaningfulTextError(office, "Registry office", {
    required: true,
    minLength: 2,
    maxLength: 160,
  });
  const createJurisdictionError = isoJurisdictionCodeError(jurisdiction, "Jurisdiction", true);
  const createNumberSourceError = meaningfulTextError(numberSource, "Number source", {
    required: Boolean(oppositionNumber.trim()),
    minLength: 2,
    maxLength: 160,
  });
  const createValid = Boolean(
    applicationId &&
      !createOppositionNumberError &&
      !createOfficeError &&
      !createJurisdictionError &&
      !createNumberSourceError,
  );

  const refreshCore = () => queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] });
  const refreshWorkspace = () => queryClient.invalidateQueries({ queryKey: ["ip", "opposition-workspace", docket.id, selectedId] });
  const refreshApplicantWorkflow = () => queryClient.invalidateQueries({ queryKey: ["ip", "opposition-applicant-workflow", docket.id, selectedId] });
  const refreshOpponentWorkflow = () => queryClient.invalidateQueries({ queryKey: ["ip", "opposition-opponent-workflow", docket.id, selectedId] });
  const refreshSharedWorkflow = () => queryClient.invalidateQueries({ queryKey: ["ip", "opposition-shared-workflow", docket.id, selectedId] });
  const create = useMutation({
    mutationFn: createIpOppositionProceeding,
    onSuccess: async (row) => {
      setSelectedId(row.id);
      setOppositionNumber("");
      setCreateSubmitted(false);
      setCreateTouched({
        oppositionNumber: false,
        office: false,
        jurisdiction: false,
        numberSource: false,
      });
      toast.success("Opposition proceeding created.");
      await refreshCore();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not create the opposition.")),
  });

  const profile = workspace.data?.profile;
  const [ruleVersion, setRuleVersion] = useState("");
  const [forum, setForum] = useState("");
  const [noticeRef, setNoticeRef] = useState("");
  const [noticeDocumentRef, setNoticeDocumentRef] = useState("");
  const [profileSource, setProfileSource] = useState<"manual" | "registry" | "integration" | "system">("manual");
  const [profileSourceRef, setProfileSourceRef] = useState("");
  const [profileReason, setProfileReason] = useState("Lawyer confirmed the opposition profile from the source record.");
  const [instructionState, setInstructionState] = useState<"pending" | "confirmed" | "not_required">("pending");
  const [instructionRef, setInstructionRef] = useState("");
  const [limitationDate, setLimitationDate] = useState("");
  const [parties, setParties] = useState<PartyDraft[]>(EMPTY_PARTIES);
  const [grounds, setGrounds] = useState<IpOppositionGround[]>([EMPTY_GROUND]);
  const [scope, setScope] = useState<ScopeDraft[]>([EMPTY_SCOPE]);
  const [scopeErrors, setScopeErrors] = useState<Record<number, string>>({});
  const scopeIdPrefix = useId().replace(/:/g, "");
  const [rights, setRights] = useState<RightDraft[]>([]);
  const [serviceMethod, setServiceMethod] = useState("");
  const [serviceDestination, setServiceDestination] = useState("");
  const [servedOn, setServedOn] = useState("");
  const [serviceEvidence, setServiceEvidence] = useState("");
  const [startsResponse, setStartsResponse] = useState(true);
  const [evidenceRefs, setEvidenceRefs] = useState("");
  const [documentRefs, setDocumentRefs] = useState("");
  const [profileSubmitted, setProfileSubmitted] = useState(false);
  const [profileTouched, setProfileTouched] = useState<Record<string, boolean>>({});
  const markProfileTouched = (key: string) =>
    setProfileTouched((current) => (current[key] ? current : { ...current, [key]: true }));

  useEffect(() => {
    if (!workspace.data) return;
    const current = workspace.data.profile;
    setRuleVersion(current?.applicable_rule_version ?? "");
    setForum(current?.forum ?? workspace.data.proceeding.office);
    setNoticeRef(current?.source_notice_reference ?? "");
    setNoticeDocumentRef(current?.source_notice_document_ref ?? "");
    setInstructionState(current?.client_instruction_state ?? (workspace.data.proceeding.side === "applicant" ? "not_required" : "pending"));
    setInstructionRef(current?.client_instruction_reference ?? "");
    setLimitationDate(current?.limitation_date ?? "");
    setParties(workspace.data.parties.length
      ? workspace.data.parties.map(({ role, party_name, source }) => ({ role, party_name, source }))
      : EMPTY_PARTIES);
    setGrounds(current?.grounds.length ? current.grounds : [EMPTY_GROUND]);
    setScope(current?.challenged_scope.length ? current.challenged_scope : [EMPTY_SCOPE]);
    setRights(current?.relied_on_rights ?? []);
    setServiceMethod(current?.service?.method ?? "");
    setServiceDestination(current?.service?.destination ?? "");
    setServedOn(current?.service?.served_on ?? "");
    setServiceEvidence(current?.service?.evidence_refs.join(", ") ?? "");
    setStartsResponse(current?.service?.starts_response_period ?? true);
    setEvidenceRefs(workspace.data.profile_event?.evidence_refs_json.join(", ") ?? "");
    setDocumentRefs(workspace.data.profile_event?.document_refs_json.join(", ") ?? "");
    setProfileSubmitted(false);
    setProfileTouched({});
  }, [workspace.data]);

  // Field-level profile validation (BUG-14).
  const ruleVersionError = meaningfulTextError(ruleVersion, "Applicable rule version", {
    required: true,
    minLength: 2,
    maxLength: 120,
  });
  const forumError = meaningfulTextError(forum, "Forum", {
    required: true,
    minLength: 2,
    maxLength: 160,
  });
  const noticeRefError = evidenceReferenceError(noticeRef, "Notice source reference", {
    required: false,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const noticeDocRefError = evidenceReferenceError(noticeDocumentRef, "Notice document reference", {
    required: false,
    minLength: 2,
    maxLength: 500,
    requireLetter: true,
  });
  const profileSourceRefError = evidenceReferenceError(
    profileSourceRef,
    "Profile source URL or reference",
    {
      required: profileSource !== "manual",
      minLength: 2,
      maxLength: 500,
      requireLetter: true,
    },
  );
  const instructionRefError = evidenceReferenceError(instructionRef, "Instruction reference", {
    required: instructionState === "confirmed",
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const limitationDateError = validCalendarDateError(limitationDate, "Limitation date", {
    required: false,
  });
  const evidenceRefsError = csvRefsError(evidenceRefs, "Evidence references", {
    required: false,
    requireLetter: true,
  });
  const documentRefsError = csvRefsError(documentRefs, "Document references", {
    required: false,
    requireLetter: true,
  });
  const profileReasonError = meaningfulTextError(profileReason, "Revision reason", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });

  const partyRowErrors = useMemo(() => {
    const seen = new Set<string>();
    return parties.map((party) => {
      const nameTrimmed = party.party_name.trim();
      let nameError: string | null = null;
      if (nameTrimmed) {
        nameError = strictPartyNameError(nameTrimmed, "Party name", true);
        const key = `${party.role}:${nameTrimmed.toLowerCase()}`;
        if (!nameError && seen.has(key)) {
          nameError = "Duplicate party name for this role.";
        } else {
          seen.add(key);
        }
      } else {
        nameError = "Party name is required.";
      }
      const sourceError = nameTrimmed
        ? meaningfulTextError(party.source, "Party source", {
            required: true,
            minLength: 2,
            maxLength: 160,
          })
        : null;
      return { nameError, sourceError };
    });
  }, [parties]);
  const validParties = parties.filter((party, index) =>
    party.party_name.trim().length > 0 && !partyRowErrors[index]?.nameError && !partyRowErrors[index]?.sourceError,
  );
  const partiesRoleError =
    validParties.some((row) => row.role === "applicant") &&
    validParties.some((row) => row.role === "opponent")
      ? null
      : "Record at least one valid applicant and one valid opponent.";
  const hasPartyValidationError =
    Boolean(partiesRoleError) ||
    parties.some((party, index) =>
      (party.party_name.trim().length > 0 &&
        Boolean(partyRowErrors[index]?.nameError || partyRowErrors[index]?.sourceError)),
    );

  const groundRowErrors = useMemo(() => {
    const seen = new Set<string>();
    return grounds.map((ground) => {
      const trimmed = ground.lawyer_detail.trim();
      if (!trimmed) return "Enter the lawyer-confirmed pleaded ground.";
      const detailErr = meaningfulTextError(trimmed, "Ground detail", {
        required: true,
        minLength: 5,
        maxLength: 2000,
        allowMultiline: true,
      });
      if (detailErr) return detailErr;
      const key = `${ground.category}:${trimmed.toLowerCase()}`;
      if (seen.has(key)) return "Duplicate ground entry.";
      seen.add(key);
      return null;
    });
  }, [grounds]);
  const hasAnyGround = grounds.some((row) => row.lawyer_detail.trim().length > 0);
  const hasGroundValidationError =
    !hasAnyGround ||
    grounds.some((row, index) => row.lawyer_detail.trim().length > 0 && Boolean(groundRowErrors[index]));

  const scopeSegmentErrors = useMemo(() => {
    const seen = new Set<string>();
    return scope.map((row) => {
      const trimmed = row.goods_services_segment.trim();
      if (!trimmed) {
        return row.class_number !== null ? "Enter the challenged goods or services segment." : null;
      }
      const textErr = meaningfulTextError(trimmed, "Challenged goods and services", {
        required: true,
        minLength: 2,
        maxLength: 2000,
        allowMultiline: true,
      });
      if (textErr) return textErr;
      if (row.class_number !== null) {
        const key = `${row.class_number}:${trimmed.toLowerCase()}`;
        if (seen.has(key)) return "Duplicate class and challenged segment.";
        seen.add(key);
      }
      return null;
    });
  }, [scope]);

  const rightRowErrors = useMemo(
    () =>
      rights.map((right) => ({
        markError: meaningfulTextError(right.mark_or_right, "Relied-on mark or right", {
          required: true,
          minLength: 2,
          maxLength: 255,
        }),
        identifierError: ipIdentifierError(right.identifier, "Registration number", {
          required: false,
          minLength: 2,
          maxLength: 120,
        }),
        ownerError: strictPartyNameError(right.owner, "Right owner", true),
        statusError: meaningfulTextError(right.status, "Right status", {
          required: true,
          minLength: 2,
          maxLength: 120,
        }),
        goodsError: meaningfulTextError(right.goods_services, "Right goods and services", {
          required: true,
          minLength: 2,
          maxLength: 2000,
          allowMultiline: true,
        }),
      })),
    [rights],
  );
  const hasRightValidationError =
    workspace.data?.proceeding.side === "opponent" &&
    rightRowErrors.some((err) =>
      Boolean(err.markError || err.identifierError || err.ownerError || err.statusError || err.goodsError),
    );

  const anyServiceInput = Boolean(
    serviceMethod.trim() || serviceDestination.trim() || servedOn.trim() || serviceEvidence.trim(),
  );
  const serviceMethodError = anyServiceInput
    ? meaningfulTextError(serviceMethod, "Service method", { required: true, minLength: 2, maxLength: 120 })
    : null;
  const serviceDestinationError = anyServiceInput
    ? meaningfulTextError(serviceDestination, "Service destination", { required: true, minLength: 2, maxLength: 255 })
    : null;
  const servedOnError = anyServiceInput
    ? validCalendarDateError(servedOn, "Served on", { required: true })
    : null;
  const serviceEvidenceError = anyServiceInput
    ? csvRefsError(serviceEvidence, "Service evidence", { required: true, requireLetter: true })
    : null;
  const hasServiceValidationError =
    workspace.data?.proceeding.side === "applicant" &&
    Boolean(serviceMethodError || serviceDestinationError || servedOnError || serviceEvidenceError);

  // Segments sent to the API, with their row on screen so a refusal lands there.
  const submittedScope = scope
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.goods_services_segment.trim() && row.class_number !== null);
  const scopeMissingClass = scope.some((row) => row.goods_services_segment.trim() && row.class_number === null);
  const hasScopeValidationError =
    scopeMissingClass || scopeSegmentErrors.some((err) => Boolean(err));

  const profileValid = Boolean(
    !ruleVersionError &&
      !forumError &&
      !noticeRefError &&
      !noticeDocRefError &&
      !profileSourceRefError &&
      !instructionRefError &&
      !limitationDateError &&
      !evidenceRefsError &&
      !documentRefsError &&
      !profileReasonError &&
      !hasPartyValidationError &&
      !hasGroundValidationError &&
      !hasScopeValidationError &&
      !hasRightValidationError &&
      !hasServiceValidationError,
  );

  const saveInput = workspace.data && currentMembershipId ? {
    docketId: docket.id,
    proceedingId: workspace.data.proceeding.id,
    lifecycleVersion: docket.lifecycle_version,
    proceedingVersion: workspace.data.proceeding.version,
    expectedProfileEventId: workspace.data.profile_event?.id ?? null,
    source: profileSource,
    sourceReference: profileSourceRef.trim() || null,
    sourceNoticeReference: noticeRef.trim() || null,
    sourceNoticeDocumentRef: noticeDocumentRef.trim() || null,
    effectiveAt: new Date().toISOString(),
    responsibleMembershipId: currentMembershipId,
    reason: profileReason.trim(),
    applicableRuleVersion: ruleVersion.trim(),
    forum: forum.trim(),
    clientInstructionState: instructionState,
    clientInstructionReference: instructionRef.trim() || null,
    limitationDate: limitationDate || null,
    parties: parties.filter((row) => row.party_name.trim()).map((row) => ({ ...row, party_name: row.party_name.trim(), source: row.source.trim() })),
    grounds: grounds.filter((row) => row.lawyer_detail.trim()).map((row) => ({ ...row, lawyer_detail: row.lawyer_detail.trim() })),
    challengedScope: submittedScope.map(({ row }) => ({ class_number: row.class_number!, goods_services_segment: row.goods_services_segment.trim() })),
    reliedOnRights: rights.filter((row) => row.mark_or_right.trim()),
    service: serviceMethod.trim() && serviceDestination.trim() && servedOn && serviceEvidence.trim()
      ? {
          method: serviceMethod.trim(),
          destination: serviceDestination.trim(),
          served_on: servedOn,
          acknowledgement: null,
          defect: null,
          reservice_on: null,
          starts_response_period: startsResponse,
          evidence_refs: splitRefs(serviceEvidence),
        }
      : null,
    evidenceRefs: splitRefs(evidenceRefs),
    documentRefs: splitRefs(documentRefs),
  } : null;
  const save = useMutation({
    mutationFn: saveIpOppositionWorkspace,
    onMutate: () => setScopeErrors({}),
    onSuccess: async () => {
      toast.success("Lawyer-confirmed opposition profile saved.");
      setProfileSubmitted(false);
      await refreshWorkspace();
    },
    onError: (error) => {
      const byRow: Record<number, string> = {};
      for (const issue of error instanceof ApiError ? apiValidationIssues(error.data) : []) {
        const at = issue.loc.indexOf("challenged_scope");
        const position = issue.loc[at + 1];
        const row = at >= 0 && typeof position === "number" ? submittedScope[position] : undefined;
        if (row && issue.loc[at + 2] === "class_number") byRow[row.index] = issue.msg;
      }
      setScopeErrors(byRow);
      toast.error(Object.keys(byRow).length ? "Check the highlighted class." : apiErrorMessage(error, "Could not save the opposition profile."));
    },
  });

  const [toStage, setToStage] = useState("notice_filed");
  const [transitionKind, setTransitionKind] = useState<"normal" | "skipped" | "waived" | "extended" | "superseded">("normal");
  const [transitionReason, setTransitionReason] = useState("");
  const [transitionSourceRef, setTransitionSourceRef] = useState("");
  const [authorityRef, setAuthorityRef] = useState("");
  const [transitionEvidence, setTransitionEvidence] = useState("");
  const [outcome, setOutcome] = useState("");
  const [outcomeDate, setOutcomeDate] = useState("");
  const [authorizedConfirmation, setAuthorizedConfirmation] = useState("");
  const [transitionSubmitted, setTransitionSubmitted] = useState(false);
  const [transitionTouched, setTransitionTouched] = useState<Record<string, boolean>>({});
  const markTransitionTouched = (key: string) =>
    setTransitionTouched((current) => (current[key] ? current : { ...current, [key]: true }));

  const transitionRequiresEvidence = transitionKind !== "normal" || toStage === "closed";
  const transitionSourceRefError = evidenceReferenceError(transitionSourceRef, "Source reference", {
    required: transitionRequiresEvidence,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const transitionEvidenceError = csvRefsError(transitionEvidence, "Evidence references", {
    required: transitionRequiresEvidence,
    requireLetter: true,
  });
  const transitionReasonError = meaningfulTextError(transitionReason, "Reason", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });
  const authorityRefError =
    transitionKind !== "normal"
      ? meaningfulTextError(authorityRef, "Authority reference", {
          required: true,
          minLength: 2,
          maxLength: 255,
        })
      : null;
  const authorizedConfirmationError =
    transitionKind !== "normal" || toStage === "closed"
      ? meaningfulTextError(authorizedConfirmation, "Authorized confirmation", {
          required: true,
          minLength: 2,
          maxLength: 255,
        })
      : null;
  const outcomeError =
    toStage === "closed"
      ? meaningfulTextError(outcome, "Outcome", { required: true, minLength: 2, maxLength: 160 })
      : null;
  const outcomeDateError =
    toStage === "closed"
      ? validCalendarDateError(outcomeDate, "Outcome date", { required: true })
      : null;
  const transitionValid = Boolean(
    !transitionSourceRefError &&
      !transitionEvidenceError &&
      !transitionReasonError &&
      !authorityRefError &&
      !authorizedConfirmationError &&
      !outcomeError &&
      !outcomeDateError,
  );

  const transitionInput = workspace.data && currentMembershipId ? {
    docketId: docket.id,
    proceedingId: workspace.data.proceeding.id,
    lifecycleVersion: docket.lifecycle_version,
    proceedingVersion: workspace.data.proceeding.version,
    toStage,
    transitionKind,
    source: "manual" as const,
    sourceReference: transitionSourceRef.trim() || null,
    effectiveAt: new Date().toISOString(),
    responsibleMembershipId: currentMembershipId,
    reason: transitionReason.trim(),
    authorityReference: authorityRef.trim() || null,
    evidenceRefs: splitRefs(transitionEvidence),
    outcome: outcome.trim() || null,
    outcomeEffectiveDate: outcomeDate || null,
    authorizedConfirmation: authorizedConfirmation.trim() || null,
  } : null;
  const transition = useMutation({
    mutationFn: transitionIpOppositionStage,
    onSuccess: async () => {
      toast.success("Opposition stage updated.");
      setTransitionReason("");
      setTransitionSubmitted(false);
      setTransitionTouched({});
      await Promise.all([
        refreshCore(),
        refreshWorkspace(),
        refreshApplicantWorkflow(),
        refreshOpponentWorkflow(),
        refreshSharedWorkflow(),
      ]);
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not update the opposition stage.")),
  });

  const pleadingWorkspace = pleadingProceedingId ? (
    <IpPleadingWorkspace
      docketId={docket.id}
      proceedingId={pleadingProceedingId}
      canCreate={canWrite && canCreateDraft}
      canEdit={canWrite && canEditDraft}
      canGenerate={canWrite && canGenerateDraft}
      canReview={canReview && canReviewDraft}
      canFinalize={canReview && canFinalizeDraft}
      initialDraftId={pleadingProceedingId === initialProceedingId ? initialDraftId : null}
    />
  ) : null;

  if (focusDraftOnly && initialProceedingId && initialDraftId) {
    return (
      <Card id="ip-opposition-workspace" className="min-w-0 scroll-mt-24 xl:col-span-2" data-testid="ip-opposition-workspace">
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <CardTitle as="h3">Trademark opposition</CardTitle>
            <Badge tone="brand">Focused draft</Badge>
          </div>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-5">
          {core.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {core.isError ? <QueryErrorState error={core.error} title="Could not load opposition records" onRetry={() => core.refetch()} /> : null}
          {oppositions.length ? (
            <RecordSelect label="Opposition proceeding" className={SELECT_CLASS} value={selectedId}
              onChange={event => setSelectedId(event.target.value)} options={oppositionOptions} />
          ) : null}
          {pleadingWorkspace}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card id="ip-opposition-workspace" className="min-w-0 scroll-mt-24 xl:col-span-2" data-testid="ip-opposition-workspace">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <CardTitle as="h3">Trademark opposition</CardTitle>
          {workspace.data ? <Badge tone={workspace.data.ready_for_stage_progression ? "success" : "warning"}>{workspace.data.ready_for_stage_progression ? "Ready" : "Incomplete"}</Badge> : null}
        </div>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5 [&_form_button]:h-auto [&_form_button]:min-h-10 [&_form_button]:max-w-full [&_form_button]:whitespace-normal [&_form_button]:py-2">
        {core.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {core.isError ? <QueryErrorState error={core.error} title="Could not load opposition records" onRetry={() => core.refetch()} /> : null}

        {oppositions.length ? (
          <RecordSelect label="Opposition proceeding" className={SELECT_CLASS} value={selectedId}
            onChange={event => setSelectedId(event.target.value)} options={oppositionOptions} />
        ) : null}

        {canWrite && core.data?.applications.length ? (
          <form
            noValidate
            className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 border-t border-[var(--color-line)] pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              setCreateSubmitted(true);
              if (!createValid) return;
              create.mutate({
                docketId: docket.id,
                applicationId,
                side,
                office: office.trim(),
                jurisdiction: jurisdiction.trim().toUpperCase(),
                originKind,
                oppositionNumber: oppositionNumber.trim() || null,
                identifierSource: numberSource.trim(),
                identifierEffectiveFrom: TODAY,
              });
            }}
          >
            <RecordSelect label="Trademark application" className={SELECT_CLASS} value={applicationId}
              onChange={event => setApplicationId(event.target.value)} options={core.data.applications.map(row => ({
                value: row.id, label: `${core.data.identifiers.find(id => id.application_id === row.id && id.identifier_kind === "application")?.raw_value ?? "Application number pending"} · ${row.office}`,
              }))} />
            <fieldset className="block min-w-0 space-y-1.5">
              <legend className="text-sm font-medium">Represented side</legend>
              <div className="grid h-10 grid-cols-2 overflow-hidden rounded-md border border-[var(--color-line)]">
                <button
                  type="button"
                  aria-pressed={side === "applicant"}
                  className={side === "applicant" ? "bg-[var(--color-primary)] text-white" : "bg-white"}
                  onClick={() => setSide("applicant")}
                >
                  Applicant
                </button>
                <button
                  type="button"
                  aria-pressed={side === "opponent"}
                  className={side === "opponent" ? "bg-[var(--color-primary)] text-white" : "bg-white"}
                  onClick={() => setSide("opponent")}
                >
                  Opponent
                </button>
              </div>
            </fieldset>
            <Field label="Intake source"><select className={SELECT_CLASS} value={originKind} onChange={(event) => setOriginKind(event.target.value as typeof originKind)}><option value="registry_event">Registry event</option><option value="linked_application">Linked application</option><option value="watch_hit">Watch hit</option><option value="manual_intake">Manual intake</option></select></Field>
            <Field
              label="Opposition number"
              error={createTouched.oppositionNumber || createSubmitted ? createOppositionNumberError : null}
            >
              <Input
                value={oppositionNumber}
                onBlur={() => setCreateTouched((current) => ({ ...current, oppositionNumber: true }))}
                onChange={(event) => {
                  setOppositionNumber(event.target.value);
                  setCreateTouched((current) => ({ ...current, oppositionNumber: true }));
                }}
                placeholder="Pending allocation"
              />
            </Field>
            <Field
              label="Registry office"
              error={createTouched.office || createSubmitted ? createOfficeError : null}
            >
              <Input
                value={office}
                onBlur={() => setCreateTouched((current) => ({ ...current, office: true }))}
                onChange={(event) => {
                  setOffice(event.target.value);
                  setCreateTouched((current) => ({ ...current, office: true }));
                }}
              />
            </Field>
            <Field
              label="Jurisdiction"
              error={createTouched.jurisdiction || createSubmitted ? createJurisdictionError : null}
            >
              <Input
                value={jurisdiction}
                onBlur={() => setCreateTouched((current) => ({ ...current, jurisdiction: true }))}
                onChange={(event) => {
                  setJurisdiction(event.target.value);
                  setCreateTouched((current) => ({ ...current, jurisdiction: true }));
                }}
              />
            </Field>
            <Field
              label="Number source"
              error={createTouched.numberSource || createSubmitted ? createNumberSourceError : null}
            >
              <Input
                value={numberSource}
                onBlur={() => setCreateTouched((current) => ({ ...current, numberSource: true }))}
                onChange={(event) => {
                  setNumberSource(event.target.value);
                  setCreateTouched((current) => ({ ...current, numberSource: true }));
                }}
              />
            </Field>
            <div className="col-span-full flex min-w-0 items-end"><Button className="h-auto min-h-10 max-w-full whitespace-normal py-2" type="submit" disabled={!createValid || create.isPending}><Plus className="h-4 w-4 shrink-0" /> Create opposition</Button></div>
          </form>
        ) : null}

        {workspace.isPending ? <Skeleton className="h-80 w-full" /> : null}
        {workspace.isError ? <QueryErrorState error={workspace.error} title="Could not load the opposition workspace" onRetry={() => workspace.refetch()} /> : null}
        {pleadingWorkspace}
        {workspace.data ? (
          <>
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3"><div className="text-xs text-[var(--color-mute)]">Application number</div><div className="break-all tabular-nums text-sm font-semibold">{workspace.data.application_identifiers.map((row) => row.raw_value).join(", ") || "Pending"}</div></div>
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3"><div className="text-xs text-[var(--color-mute)]">Opposition number</div><div className="break-all tabular-nums text-sm font-semibold">{workspace.data.opposition_identifiers.map((row) => row.raw_value).join(", ") || "Pending allocation"}</div></div>
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3"><div className="text-xs text-[var(--color-mute)]">Stage</div><div className="text-sm font-semibold">{readable(workspace.data.proceeding.stage)}</div></div>
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3"><div className="text-xs text-[var(--color-mute)]">Matter</div><div className="break-all text-sm font-semibold">{workspace.data.linked_matter_id ?? "Not linked"}</div></div>
            </div>
            {externalHref(workspace.data.profile_event?.source_reference) ? (
              <a className="inline-flex w-fit items-center gap-1 break-all text-sm font-semibold text-[var(--color-primary)] underline" href={externalHref(workspace.data.profile_event?.source_reference) ?? undefined} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                Open profile source <ExternalLink className="h-4 w-4 shrink-0" />
              </a>
            ) : null}

            {workspace.data.readiness_gaps.length ? <div className="rounded-md border border-[var(--color-line)] p-3 text-sm"><strong>Stage progression blocked</strong><div className="mt-1 flex flex-wrap gap-2">{workspace.data.readiness_gaps.map((gap) => <span key={gap}>{readable(gap)}</span>)}</div></div> : null}

            <form
              noValidate
              className="flex min-w-0 flex-col gap-4 border-t border-[var(--color-line)] pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                setProfileSubmitted(true);
                if (!profileValid || !saveInput) return;
                save.mutate(saveInput);
              }}
            >
              <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
                <Field label="Applicable rule version" error={profileTouched.ruleVersion || profileSubmitted ? ruleVersionError : null}>
                  <Input
                    value={ruleVersion}
                    onBlur={() => markProfileTouched("ruleVersion")}
                    onChange={(event) => {
                      setRuleVersion(event.target.value);
                      markProfileTouched("ruleVersion");
                    }}
                  />
                </Field>
                <Field label="Forum" error={profileTouched.forum || profileSubmitted ? forumError : null}>
                  <Input
                    value={forum}
                    onBlur={() => markProfileTouched("forum")}
                    onChange={(event) => {
                      setForum(event.target.value);
                      markProfileTouched("forum");
                    }}
                  />
                </Field>
                <Field label="Notice source reference" error={profileTouched.noticeRef || profileSubmitted ? noticeRefError : null}>
                  <Input
                    value={noticeRef}
                    onBlur={() => markProfileTouched("noticeRef")}
                    onChange={(event) => {
                      setNoticeRef(event.target.value);
                      markProfileTouched("noticeRef");
                    }}
                  />
                </Field>
                <Field label="Notice document reference" error={profileTouched.noticeDocumentRef || profileSubmitted ? noticeDocRefError : null}>
                  <Input
                    value={noticeDocumentRef}
                    onBlur={() => markProfileTouched("noticeDocumentRef")}
                    onChange={(event) => {
                      setNoticeDocumentRef(event.target.value);
                      markProfileTouched("noticeDocumentRef");
                    }}
                  />
                </Field>
                <Field label="Profile source">
                  <select
                    className={SELECT_CLASS}
                    value={profileSource}
                    onChange={(event) => {
                      setProfileSource(event.target.value as typeof profileSource);
                      markProfileTouched("profileSourceRef");
                    }}
                  >
                    <option value="manual">Manual</option><option value="registry">Registry</option><option value="integration">Integration</option><option value="system">System</option>
                  </select>
                </Field>
                <Field label="Profile source URL or reference" error={profileTouched.profileSourceRef || profileSubmitted ? profileSourceRefError : null}>
                  <Input
                    value={profileSourceRef}
                    onBlur={() => markProfileTouched("profileSourceRef")}
                    onChange={(event) => {
                      setProfileSourceRef(event.target.value);
                      markProfileTouched("profileSourceRef");
                    }}
                  />
                </Field>
                <Field label="Client instruction">
                  <select
                    className={SELECT_CLASS}
                    value={instructionState}
                    onChange={(event) => {
                      setInstructionState(event.target.value as typeof instructionState);
                      markProfileTouched("instructionRef");
                    }}
                  >
                    <option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="not_required">Not required</option>
                  </select>
                </Field>
                <Field label="Instruction reference" error={profileTouched.instructionRef || profileSubmitted ? instructionRefError : null}>
                  <Input
                    value={instructionRef}
                    onBlur={() => markProfileTouched("instructionRef")}
                    onChange={(event) => {
                      setInstructionRef(event.target.value);
                      markProfileTouched("instructionRef");
                    }}
                  />
                </Field>
                <Field label="Limitation date" error={profileTouched.limitationDate || profileSubmitted ? limitationDateError : null}>
                  <Input
                    type="date"
                    value={limitationDate}
                    onBlur={() => markProfileTouched("limitationDate")}
                    onChange={(event) => {
                      setLimitationDate(event.target.value);
                      markProfileTouched("limitationDate");
                    }}
                  />
                </Field>
                <Field label="Evidence references" error={profileTouched.evidenceRefs || profileSubmitted ? evidenceRefsError : null}>
                  <Input
                    value={evidenceRefs}
                    onBlur={() => markProfileTouched("evidenceRefs")}
                    onChange={(event) => {
                      setEvidenceRefs(event.target.value);
                      markProfileTouched("evidenceRefs");
                    }}
                  />
                </Field>
                <Field label="Document references" error={profileTouched.documentRefs || profileSubmitted ? documentRefsError : null}>
                  <Input
                    value={documentRefs}
                    onBlur={() => markProfileTouched("documentRefs")}
                    onChange={(event) => {
                      setDocumentRefs(event.target.value);
                      markProfileTouched("documentRefs");
                    }}
                  />
                </Field>
                <Field label="Revision reason" error={profileTouched.profileReason || profileSubmitted ? profileReasonError : null}>
                  <Textarea
                    value={profileReason}
                    onBlur={() => markProfileTouched("profileReason")}
                    onChange={(event) => {
                      setProfileReason(event.target.value);
                      markProfileTouched("profileReason");
                    }}
                  />
                </Field>
              </div>

              <section className="min-w-0 space-y-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Parties and roles</h4>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setParties((rows) => [...rows, { role: "counsel", party_name: "", source: "client instruction" }])}><Plus className="h-4 w-4" /> Add party</Button>
                </div>
                {parties.map((party, index) => {
                  const rowErr = partyRowErrors[index];
                  const showNameError =
                    (profileTouched[`party-name-${index}`] || profileSubmitted) && rowErr?.nameError
                      ? rowErr.nameError
                      : null;
                  const showSourceError =
                    (profileTouched[`party-source-${index}`] || profileSubmitted) && rowErr?.sourceError
                      ? rowErr.sourceError
                      : null;
                  return (
                    <div key={`${party.role}-${index}`} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2 rounded-md border border-[var(--color-line)] p-3">
                      <select
                        aria-label={`Party ${index + 1} role`}
                        className={SELECT_CLASS}
                        value={party.role}
                        onChange={(event) => {
                          setParties((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, role: event.target.value as PartyDraft["role"] } : row));
                          markProfileTouched(`party-name-${index}`);
                        }}
                      >
                        <option value="applicant">Applicant</option><option value="opponent">Opponent</option><option value="agent">Agent</option><option value="counsel">Counsel</option>
                      </select>
                      <div className="min-w-0 space-y-1">
                        <Input
                          aria-label={`Party ${index + 1} name`}
                          aria-invalid={showNameError ? true : undefined}
                          aria-describedby={showNameError ? `${scopeIdPrefix}-party-${index}-name-error` : undefined}
                          value={party.party_name}
                          onBlur={() => markProfileTouched(`party-name-${index}`)}
                          onChange={(event) => {
                            setParties((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, party_name: event.target.value } : row));
                            markProfileTouched(`party-name-${index}`);
                          }}
                          placeholder="Party name"
                        />
                        <FieldError id={`${scopeIdPrefix}-party-${index}-name-error`} message={showNameError} />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Input
                          aria-label={`Party ${index + 1} source`}
                          aria-invalid={showSourceError ? true : undefined}
                          aria-describedby={showSourceError ? `${scopeIdPrefix}-party-${index}-source-error` : undefined}
                          value={party.source}
                          onBlur={() => markProfileTouched(`party-source-${index}`)}
                          onChange={(event) => {
                            setParties((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, source: event.target.value } : row));
                            markProfileTouched(`party-source-${index}`);
                          }}
                          placeholder="Source"
                        />
                        <FieldError id={`${scopeIdPrefix}-party-${index}-source-error`} message={showSourceError} />
                      </div>
                      <IconButton label="Remove party" type="button" size="sm" className="w-10 px-0" variant="ghost" onClick={() => setParties((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="h-4 w-4" /></IconButton>
                    </div>
                  );
                })}
                {profileSubmitted || Object.keys(profileTouched).some((key) => key.startsWith("party-")) ? (
                  <FieldError id={`${scopeIdPrefix}-parties-role-error`} message={partiesRoleError} />
                ) : null}
              </section>

              <section className="min-w-0 space-y-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Grounds</h4>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setGrounds((rows) => [...rows, { ...EMPTY_GROUND }])}><Plus className="h-4 w-4" /> Add ground</Button>
                </div>
                {grounds.map((ground, index) => {
                  const showGroundError =
                    (profileTouched[`ground-${index}`] || profileSubmitted) && groundRowErrors[index]
                      ? groundRowErrors[index]
                      : null;
                  return (
                    <div key={index} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2 rounded-md border border-[var(--color-line)] p-3">
                      <select
                        aria-label={`Ground ${index + 1} category`}
                        className={SELECT_CLASS}
                        value={ground.category}
                        onChange={(event) => {
                          setGrounds((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, category: event.target.value as IpOppositionGround["category"] } : row));
                          markProfileTouched(`ground-${index}`);
                        }}
                      >
                        {["earlier_mark", "passing_off", "well_known_mark", "descriptiveness", "non_distinctive", "prohibited_mark", "bad_faith", "other"].map((value) => <option key={value} value={value}>{readable(value)}</option>)}
                      </select>
                      <select aria-label={`Ground ${index + 1} classification source`} className={SELECT_CLASS} value={ground.classification_source} onChange={(event) => setGrounds((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, classification_source: event.target.value as IpOppositionGround["classification_source"] } : row))}><option value="manual">Manual</option><option value="ai_assisted">AI assisted</option></select>
                      <Textarea
                        aria-label={`Ground ${index + 1} lawyer detail`}
                        aria-invalid={showGroundError ? true : undefined}
                        aria-describedby={showGroundError ? `${scopeIdPrefix}-ground-${index}-error` : undefined}
                        value={ground.lawyer_detail}
                        onBlur={() => markProfileTouched(`ground-${index}`)}
                        onChange={(event) => {
                          setGrounds((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, lawyer_detail: event.target.value } : row));
                          markProfileTouched(`ground-${index}`);
                        }}
                        placeholder="Lawyer-confirmed pleaded ground"
                      />
                      <IconButton label="Remove ground" type="button" size="sm" className="w-10 px-0" variant="ghost" onClick={() => setGrounds((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="h-4 w-4" /></IconButton>
                      {showGroundError ? (
                        <div className="col-span-full">
                          <FieldError id={`${scopeIdPrefix}-ground-${index}-error`} message={showGroundError} />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>

              <section className="min-w-0 space-y-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Challenged goods and services</h4>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setScope((rows) => [...rows, { ...EMPTY_SCOPE }])}><Plus className="h-4 w-4" /> Add class segment</Button>
                </div>
                {scope.map((row, index) => {
                  const showSegError =
                    (profileTouched[`scope-${index}`] || profileSubmitted) && scopeSegmentErrors[index]
                      ? scopeSegmentErrors[index]
                      : null;
                  return (
                    <div key={index} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2 rounded-md border border-[var(--color-line)] p-3">
                      <div className="min-w-0">
                        <NiceClassPicker
                          id={`${scopeIdPrefix}-scope-${index}-class`}
                          label={`Scope ${index + 1} class`}
                          value={row.class_number}
                          invalid={Boolean(scopeErrors[index])}
                          errorId={scopeErrors[index] ? `${scopeIdPrefix}-scope-${index}-class-error` : undefined}
                          onChange={(value) => {
                            setScope((rows) => rows.map((item, rowIndex) => rowIndex === index ? { ...item, class_number: value } : item));
                            setScopeErrors((current) => { const next = { ...current }; delete next[index]; return next; });
                            markProfileTouched(`scope-${index}`);
                          }}
                        />
                        {scopeErrors[index] ? (
                          <p id={`${scopeIdPrefix}-scope-${index}-class-error`} className="mt-1 break-words text-xs text-[var(--color-danger-text)]">{scopeErrors[index]}</p>
                        ) : row.goods_services_segment.trim() && row.class_number === null ? (
                          <p className="mt-1 text-xs text-[var(--color-mute)]">Choose the Nice class of this segment.</p>
                        ) : null}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Textarea
                          aria-label={`Scope ${index + 1} goods and services`}
                          aria-invalid={showSegError ? true : undefined}
                          aria-describedby={showSegError ? `${scopeIdPrefix}-scope-${index}-segment-error` : undefined}
                          value={row.goods_services_segment}
                          onBlur={() => markProfileTouched(`scope-${index}`)}
                          onChange={(event) => {
                            setScope((rows) => rows.map((item, rowIndex) => rowIndex === index ? { ...item, goods_services_segment: event.target.value } : item));
                            markProfileTouched(`scope-${index}`);
                          }}
                          placeholder="Challenged segment"
                        />
                        <FieldError id={`${scopeIdPrefix}-scope-${index}-segment-error`} message={showSegError} />
                      </div>
                      <IconButton label="Remove class segment" type="button" size="sm" className="w-10 px-0" variant="ghost" onClick={() => setScope((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="h-4 w-4" /></IconButton>
                    </div>
                  );
                })}
              </section>

              {workspace.data.proceeding.side === "opponent" ? (
                <section className="min-w-0 space-y-3">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold">Relied-on rights</h4>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setRights((rows) => [...rows, { ...EMPTY_RIGHT }])}><Plus className="h-4 w-4" /> Add right</Button>
                  </div>
                  {rights.map((right, index) => {
                    const err = rightRowErrors[index];
                    const showMarkErr = (profileTouched[`right-mark-${index}`] || profileSubmitted) ? err?.markError : null;
                    const showIdErr = (profileTouched[`right-id-${index}`] || profileSubmitted) ? err?.identifierError : null;
                    const showOwnerErr = (profileTouched[`right-owner-${index}`] || profileSubmitted) ? err?.ownerError : null;
                    const showStatusErr = (profileTouched[`right-status-${index}`] || profileSubmitted) ? err?.statusError : null;
                    const showGoodsErr = (profileTouched[`right-goods-${index}`] || profileSubmitted) ? err?.goodsError : null;
                    return (
                      <div key={index} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2 rounded-md border border-[var(--color-line)] p-3">
                        <div className="min-w-0 space-y-1">
                          <Input aria-label={`Right ${index + 1} mark`} aria-invalid={showMarkErr ? true : undefined} aria-describedby={showMarkErr ? `${scopeIdPrefix}-right-${index}-mark-error` : undefined} value={right.mark_or_right} onBlur={() => markProfileTouched(`right-mark-${index}`)} onChange={(event) => { setRights((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, mark_or_right: event.target.value } : row)); markProfileTouched(`right-mark-${index}`); }} placeholder="Mark or right" />
                          <FieldError id={`${scopeIdPrefix}-right-${index}-mark-error`} message={showMarkErr} />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <Input aria-label={`Right ${index + 1} identifier`} aria-invalid={showIdErr ? true : undefined} aria-describedby={showIdErr ? `${scopeIdPrefix}-right-${index}-id-error` : undefined} value={right.identifier ?? ""} onBlur={() => markProfileTouched(`right-id-${index}`)} onChange={(event) => { setRights((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, identifier: event.target.value || null } : row)); markProfileTouched(`right-id-${index}`); }} placeholder="Registration number" />
                          <FieldError id={`${scopeIdPrefix}-right-${index}-id-error`} message={showIdErr} />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <Input aria-label={`Right ${index + 1} owner`} aria-invalid={showOwnerErr ? true : undefined} aria-describedby={showOwnerErr ? `${scopeIdPrefix}-right-${index}-owner-error` : undefined} value={right.owner} onBlur={() => markProfileTouched(`right-owner-${index}`)} onChange={(event) => { setRights((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, owner: event.target.value } : row)); markProfileTouched(`right-owner-${index}`); }} placeholder="Owner" />
                          <FieldError id={`${scopeIdPrefix}-right-${index}-owner-error`} message={showOwnerErr} />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <Input aria-label={`Right ${index + 1} status`} aria-invalid={showStatusErr ? true : undefined} aria-describedby={showStatusErr ? `${scopeIdPrefix}-right-${index}-status-error` : undefined} value={right.status} onBlur={() => markProfileTouched(`right-status-${index}`)} onChange={(event) => { setRights((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, status: event.target.value } : row)); markProfileTouched(`right-status-${index}`); }} placeholder="Status" />
                          <FieldError id={`${scopeIdPrefix}-right-${index}-status-error`} message={showStatusErr} />
                        </div>
                        <div className="col-span-full min-w-0 space-y-1">
                          <Textarea aria-label={`Right ${index + 1} goods and services`} aria-invalid={showGoodsErr ? true : undefined} aria-describedby={showGoodsErr ? `${scopeIdPrefix}-right-${index}-goods-error` : undefined} value={right.goods_services} onBlur={() => markProfileTouched(`right-goods-${index}`)} onChange={(event) => { setRights((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, goods_services: event.target.value } : row)); markProfileTouched(`right-goods-${index}`); }} placeholder="Goods and services" />
                          <FieldError id={`${scopeIdPrefix}-right-${index}-goods-error`} message={showGoodsErr} />
                        </div>
                        <IconButton label="Remove relied-on right" type="button" size="sm" className="w-10 px-0" variant="ghost" onClick={() => setRights((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="h-4 w-4" /></IconButton>
                      </div>
                    );
                  })}
                </section>
              ) : null}

              {workspace.data.proceeding.side === "applicant" ? (
                <section className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
                  <h4 className="col-span-full font-semibold">Service</h4>
                  <Field label="Method" error={profileTouched.serviceMethod || profileSubmitted ? serviceMethodError : null}>
                    <Input value={serviceMethod} onBlur={() => markProfileTouched("serviceMethod")} onChange={(event) => { setServiceMethod(event.target.value); markProfileTouched("serviceMethod"); }} />
                  </Field>
                  <Field label="Destination" error={profileTouched.serviceDestination || profileSubmitted ? serviceDestinationError : null}>
                    <Input value={serviceDestination} onBlur={() => markProfileTouched("serviceDestination")} onChange={(event) => { setServiceDestination(event.target.value); markProfileTouched("serviceDestination"); }} />
                  </Field>
                  <Field label="Served on" error={profileTouched.servedOn || profileSubmitted ? servedOnError : null}>
                    <Input type="date" value={servedOn} onBlur={() => markProfileTouched("servedOn")} onChange={(event) => { setServedOn(event.target.value); markProfileTouched("servedOn"); }} />
                  </Field>
                  <Field label="Service evidence" error={profileTouched.serviceEvidence || profileSubmitted ? serviceEvidenceError : null}>
                    <Input value={serviceEvidence} onBlur={() => markProfileTouched("serviceEvidence")} onChange={(event) => { setServiceEvidence(event.target.value); markProfileTouched("serviceEvidence"); }} />
                  </Field>
                  <label className="flex items-center gap-2 text-sm col-span-full"><input type="checkbox" checked={startsResponse} onChange={(event) => setStartsResponse(event.target.checked)} /> Starts response period</label>
                </section>
              ) : null}

              <Button className="w-full sm:w-auto sm:self-start" type="submit" disabled={!canReview || !currentMembershipId || !profileValid || save.isPending}><Save className="h-4 w-4" /> {profile ? "Save profile revision" : "Confirm opposition profile"}</Button>
            </form>

            {workspace.data.proceeding.side === "applicant" && workspace.data.profile ? <IpOppositionApplicantWorkflow docket={docket} workspace={workspace.data} canReview={canReview} currentMembershipId={currentMembershipId} /> : null}
            {workspace.data.proceeding.side === "opponent" && workspace.data.profile ? <IpOppositionOpponentWorkflow docket={docket} workspace={workspace.data} canReview={canReview} currentMembershipId={currentMembershipId} /> : null}
            {workspace.data.profile ? <IpOppositionSharedWorkflow docket={docket} workspace={workspace.data} canReview={canReview} currentMembershipId={currentMembershipId} /> : null}
            {workspace.data.profile ? <IpOppositionSpecializedPaths docket={docket} workspace={workspace.data} canReview={canReview} currentMembershipId={currentMembershipId} /> : null}

            <form
              noValidate
              data-testid="ip-opposition-stage-form"
              className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 border-t border-[var(--color-line)] pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                setTransitionSubmitted(true);
                if (!transitionValid || !transitionInput) return;
                transition.mutate(transitionInput);
              }}
            >
              <div className="col-span-full"><h4 className="flex items-center gap-2 font-semibold"><Scale className="h-4 w-4" /> Stage transition</h4></div>
              <Field label="Next stage"><select className={SELECT_CLASS} value={toStage} onChange={(event) => setToStage(event.target.value)}>{["notice_filed", "service_pending", "counterstatement_due", "counterstatement_filed", "opponent_evidence_due", "opponent_evidence_filed", "applicant_evidence_due", "applicant_evidence_filed", "reply_evidence_due", "reply_evidence_filed", "hearing_pending", "hearing_scheduled", "reserved_for_order", "decided", "appeal_pending", "appealed", "withdrawn", "closed"].map((value) => <option key={value} value={value}>{readable(value)}</option>)}</select></Field>
              <Field label="Transition kind"><select className={SELECT_CLASS} value={transitionKind} onChange={(event) => setTransitionKind(event.target.value as typeof transitionKind)}><option value="normal">Normal</option><option value="skipped">Skipped</option><option value="waived">Waived</option><option value="extended">Extended</option><option value="superseded">Superseded</option></select></Field>
              <Field label="Source reference" error={transitionTouched.sourceRef || transitionSubmitted ? transitionSourceRefError : null}>
                <Input value={transitionSourceRef} onBlur={() => markTransitionTouched("sourceRef")} onChange={(event) => { setTransitionSourceRef(event.target.value); markTransitionTouched("sourceRef"); }} />
              </Field>
              <Field label="Evidence references" error={transitionTouched.evidence || transitionSubmitted ? transitionEvidenceError : null}>
                <Input value={transitionEvidence} onBlur={() => markTransitionTouched("evidence")} onChange={(event) => { setTransitionEvidence(event.target.value); markTransitionTouched("evidence"); }} />
              </Field>
              <Field label="Reason" error={transitionTouched.reason || transitionSubmitted ? transitionReasonError : null}>
                <Textarea value={transitionReason} onBlur={() => markTransitionTouched("reason")} onChange={(event) => { setTransitionReason(event.target.value); markTransitionTouched("reason"); }} />
              </Field>
              {transitionKind !== "normal" ? (
                <>
                  <Field label="Authority reference" error={transitionTouched.authorityRef || transitionSubmitted ? authorityRefError : null}>
                    <Input value={authorityRef} onBlur={() => markTransitionTouched("authorityRef")} onChange={(event) => { setAuthorityRef(event.target.value); markTransitionTouched("authorityRef"); }} />
                  </Field>
                  <Field label="Authorized confirmation" error={transitionTouched.authorizedConfirmation || transitionSubmitted ? authorizedConfirmationError : null}>
                    <Input value={authorizedConfirmation} onBlur={() => markTransitionTouched("authorizedConfirmation")} onChange={(event) => { setAuthorizedConfirmation(event.target.value); markTransitionTouched("authorizedConfirmation"); }} />
                  </Field>
                </>
              ) : null}
              {toStage === "closed" ? (
                <>
                  <Field label="Outcome" error={transitionTouched.outcome || transitionSubmitted ? outcomeError : null}>
                    <Input value={outcome} onBlur={() => markTransitionTouched("outcome")} onChange={(event) => { setOutcome(event.target.value); markTransitionTouched("outcome"); }} />
                  </Field>
                  <Field label="Outcome date" error={transitionTouched.outcomeDate || transitionSubmitted ? outcomeDateError : null}>
                    <Input type="date" value={outcomeDate} onBlur={() => markTransitionTouched("outcomeDate")} onChange={(event) => { setOutcomeDate(event.target.value); markTransitionTouched("outcomeDate"); }} />
                  </Field>
                  {transitionKind === "normal" ? (
                    <Field label="Authorized confirmation" error={transitionTouched.authorizedConfirmation || transitionSubmitted ? authorizedConfirmationError : null}>
                      <Input value={authorizedConfirmation} onBlur={() => markTransitionTouched("authorizedConfirmation")} onChange={(event) => { setAuthorizedConfirmation(event.target.value); markTransitionTouched("authorizedConfirmation"); }} />
                    </Field>
                  ) : null}
                </>
              ) : null}
              <div className="flex items-end"><Button className="w-full" type="submit" disabled={!canReview || !workspace.data.ready_for_stage_progression || !transitionValid || transition.isPending}><ArrowRight className="h-4 w-4" /> Apply stage</Button></div>
            </form>

            {workspace.data.stage_events.length ? <section className="border-t border-[var(--color-line)] pt-4"><h4 className="font-semibold">Stage history</h4><ol className="mt-2 space-y-2">{[...workspace.data.stage_events].reverse().map((event) => <li key={event.id} className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3 text-sm"><strong>{readable(event.before_phase ?? "intake")} → {readable(event.after_phase ?? event.resulting_stage ?? "recorded")}</strong><div className="break-words text-xs text-[var(--color-mute)]">{formatLegalDateTime(event.effective_at)} · {event.reason}</div></li>)}</ol></section> : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
