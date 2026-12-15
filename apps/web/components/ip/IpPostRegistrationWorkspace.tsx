"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FileCheck2, Plus, Save, ShieldAlert } from "lucide-react";
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { NiceClassPicker } from "@/components/ip/NiceClassPicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { RecordSelect } from "@/components/ui/RecordSelect";
import { Textarea } from "@/components/ui/Textarea";
import {
  createIpPostRegistrationProceeding,
  fetchIpCoreRecords,
  fetchIpPostRegistrationWorkspace,
  recordIpPostRegistrationAction,
  saveIpPostRegistrationWorkspace,
  type IpDocket,
  type IpPostRegistrationActionKind,
  type IpPostRegistrationKind,
} from "@/lib/api/endpoints";
import { formatLegalDateTime, todayLocalDateInput } from "@/lib/dates";
import { apiErrorMessage, apiFieldErrors } from "@/lib/api/config";
import {
  evidenceReferenceError,
  ipIdentifierError,
  meaningfulTextError,
  personOrOrgNameError,
  validCalendarDateError,
} from "@/lib/field-validation";

const SELECT_CLASS =
  "h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]";
const POST_REGISTRATION_KINDS: IpPostRegistrationKind[] = [
  "rectification",
  "cancellation",
  "non_use_removal",
];
const ACTIONS: IpPostRegistrationActionKind[] = [
  "stage_update",
  "parallel_proceeding_link",
  "interim_stay",
  "stay_lifted",
  "order_recorded",
  "closure",
  "disposition_candidate",
  "disposition_review",
];
const STAGES = [
  "petition_filed",
  "service_pending",
  "counterstatement_due",
  "counterstatement_filed",
  "claimant_evidence_due",
  "claimant_evidence_filed",
  "respondent_evidence_due",
  "respondent_evidence_filed",
  "reply_evidence_due",
  "reply_evidence_filed",
  "hearing_pending",
  "hearing_scheduled",
  "reserved_for_order",
  "decided",
  "compliance_pending",
  "appeal_pending",
];
const DISPOSITIONS: Record<
  IpPostRegistrationKind,
  Array<
    "rectify_registration" | "cancel_registration" | "remove_for_non_use" | "no_change"
  >
> = {
  rectification: ["rectify_registration", "no_change"],
  cancellation: ["cancel_registration", "no_change"],
  non_use_removal: ["remove_for_non_use", "no_change"],
};

function readable(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function refs(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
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
  const items = refs(raw);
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

function groundsLinesError(raw: string): string | null {
  const lines = raw
    .split("\n")
    .map((row) => row.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return "Enter at least one legal ground.";
  }
  for (const line of lines) {
    const err = meaningfulTextError(line, "Grounds", {
      required: true,
      minLength: 5,
      maxLength: 2000,
    });
    if (err) return err;
  }
  return null;
}

const CLASS_PICKER_ID = "ip-post-registration-class";
// The challenged scope's class number, wherever the API reports it.
const PROFILE_FIELD_MAP = { "challenged_scope.class_number": CLASS_PICKER_ID } as const;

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
  children: ReactNode;
}) {
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {isValidElement(children)
        ? cloneElement(
            children as ReactElement<{
              id?: string;
              "aria-invalid"?: boolean;
              "aria-describedby"?: string;
            }>,
            {
              id,
              ...(error ? { "aria-invalid": true } : {}),
              ...(errorId
                ? {
                    "aria-describedby": [
                      (children.props as { "aria-describedby"?: string })["aria-describedby"],
                      errorId,
                    ]
                      .filter(Boolean)
                      .join(" "),
                  }
                : {}),
            },
          )
        : children}
      {errorId ? <FieldError id={errorId} message={error} /> : null}
    </div>
  );
}

export function IpPostRegistrationWorkspace({
  docket,
  canWrite,
  canReview,
  currentMembershipId,
}: {
  docket: IpDocket;
  canWrite: boolean;
  canReview: boolean;
  currentMembershipId: string | null;
}) {
  const queryClient = useQueryClient();
  const core = useQuery({
    queryKey: ["ip", "core-records", docket.id],
    queryFn: () => fetchIpCoreRecords(docket.id),
  });
  const proceedings = useMemo(
    () =>
      (core.data?.proceedings ?? []).filter((row) =>
        POST_REGISTRATION_KINDS.includes(
          row.proceeding_kind as IpPostRegistrationKind,
        ),
      ),
    [core.data?.proceedings],
  );
  const [selectedId, setSelectedId] = useState("");
  useEffect(() => {
    if (!selectedId && proceedings[0]) setSelectedId(proceedings[0].id);
    if (selectedId && !proceedings.some((row) => row.id === selectedId)) {
      setSelectedId(proceedings[0]?.id ?? "");
    }
  }, [proceedings, selectedId]);

  const workspace = useQuery({
    queryKey: ["ip", "post-registration-workspace", docket.id, selectedId],
    queryFn: () =>
      fetchIpPostRegistrationWorkspace({
        docketId: docket.id,
        proceedingId: selectedId,
      }),
    enabled: Boolean(selectedId),
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["ip", "core-records", docket.id],
      }),
      queryClient.invalidateQueries({
        queryKey: ["ip", "post-registration-workspace", docket.id, selectedId],
      }),
    ]);
  };

  const [applicationId, setApplicationId] = useState("");
  const [proceedingKind, setProceedingKind] =
    useState<IpPostRegistrationKind>("rectification");
  const [side, setSide] = useState<"claimant" | "respondent">("claimant");
  const [number, setNumber] = useState("");
  const [numberSource, setNumberSource] = useState("registry record");
  const [office, setOffice] = useState("Trade Marks Registry Delhi");
  const [createSubmitted, setCreateSubmitted] = useState(false);
  const [createTouched, setCreateTouched] = useState({
    office: false,
    number: false,
    numberSource: false,
  });
  useEffect(() => {
    if (!applicationId && core.data?.applications[0]) {
      setApplicationId(core.data.applications[0].id);
    }
  }, [applicationId, core.data?.applications]);
  const createOfficeError = meaningfulTextError(office, "Office", {
    required: true,
    minLength: 2,
    maxLength: 160,
  });
  const createNumberError = ipIdentifierError(number, "Proceeding number", {
    required: false,
    minLength: 2,
    maxLength: 120,
  });
  const createNumberSourceError = meaningfulTextError(numberSource, "Number source", {
    required: Boolean(number.trim()),
    minLength: 2,
    maxLength: 160,
  });
  const createValid = Boolean(
    applicationId && !createOfficeError && !createNumberError && !createNumberSourceError,
  );
  const create = useMutation({
    mutationFn: createIpPostRegistrationProceeding,
    onSuccess: async (row) => {
      setSelectedId(row.id);
      setNumber("");
      setCreateSubmitted(false);
      setCreateTouched({ office: false, number: false, numberSource: false });
      toast.success(`${readable(row.proceeding_kind)} proceeding created.`);
      await refresh();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not create the proceeding.")),
  });

  const profile = workspace.data?.profile;
  const [legalBasis, setLegalBasis] = useState("");
  const [targetRight, setTargetRight] = useState("");
  const [applicantName, setApplicantName] = useState("");
  const [respondentName, setRespondentName] = useState("");
  // Chosen from the Nice catalogue; nothing is preselected (BUG-002).
  const [classNumber, setClassNumber] = useState<number | null>(null);
  const [classError, setClassError] = useState<string | null>(null);
  const [scope, setScope] = useState("");
  const [grounds, setGrounds] = useState("");
  const [forum, setForum] = useState("Trade Marks Registry Delhi");
  const [formKey, setFormKey] = useState("TM-O");
  const [feeStatus, setFeeStatus] = useState<
    "required" | "paid" | "not_required" | "manual_review"
  >("manual_review");
  const [feeReference, setFeeReference] = useState("");
  const [serviceStatus, setServiceStatus] = useState<
    "not_started" | "prepared" | "served" | "not_required"
  >("not_started");
  const [serviceReference, setServiceReference] = useState("");
  const [ruleVersion, setRuleVersion] = useState("lawyer-reviewed-v1");
  const [authorityReference, setAuthorityReference] = useState("");
  const [legalSource, setLegalSource] = useState("");
  const [mutatis, setMutatis] = useState(false);
  const [mappedFrom, setMappedFrom] = useState("");
  const [mappedProvisions, setMappedProvisions] = useState("");
  const [excludedProvisions, setExcludedProvisions] = useState("");
  const [mappingConfirmation, setMappingConfirmation] = useState("");
  const [profileSource, setProfileSource] = useState("");
  const [profileDocument, setProfileDocument] = useState("");
  const [profileReason, setProfileReason] = useState(
    "Counsel confirmed the post-registration profile from the source record.",
  );
  const [profileSubmitted, setProfileSubmitted] = useState(false);
  const [profileTouched, setProfileTouched] = useState<Record<string, boolean>>({});
  const markProfileTouched = (key: string) =>
    setProfileTouched((current) => (current[key] ? current : { ...current, [key]: true }));
  useEffect(() => {
    if (!profile) return;
    setLegalBasis(profile.legal_basis);
    setTargetRight(profile.target_right_reference);
    setApplicantName(profile.applicant_name);
    setRespondentName(profile.respondent_name);
    setClassNumber(profile.challenged_scope[0]?.class_number ?? null);
    setScope(profile.challenged_scope[0]?.goods_services_segment ?? "");
    setGrounds(profile.grounds.join("\n"));
    setForum(profile.forum);
    setFormKey(profile.form_key);
    setFeeStatus(profile.fee_status);
    setFeeReference(profile.fee_reference ?? "");
    setServiceStatus(profile.service_status);
    setServiceReference(profile.service_reference ?? "");
    setRuleVersion(profile.rule_map.template_version);
    setAuthorityReference(profile.rule_map.authority_reference);
    setLegalSource(profile.rule_map.source_reference);
    setMutatis(profile.rule_map.mutatis_mutandis);
    setMappedFrom(profile.rule_map.mapped_from_rule ?? "");
    setMappedProvisions(profile.rule_map.mapped_provisions.join(", "));
    setExcludedProvisions(profile.rule_map.excluded_provisions.join(", "));
    setMappingConfirmation(profile.rule_map.lawyer_confirmation ?? "");
    setProfileSubmitted(false);
    setProfileTouched({});
  }, [profile]);

  const legalBasisError = meaningfulTextError(legalBasis, "Legal basis", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });
  const targetRightError = evidenceReferenceError(targetRight, "Target right", {
    required: true,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const applicantNameError = strictPartyNameError(applicantName, "Applicant", true);
  const respondentNameError = strictPartyNameError(respondentName, "Respondent", true);
  const scopeError = meaningfulTextError(scope, "Challenged scope", {
    required: true,
    minLength: 2,
    maxLength: 2000,
    allowMultiline: true,
  });
  const groundsError = groundsLinesError(grounds);
  const forumError = meaningfulTextError(forum, "Forum", {
    required: true,
    minLength: 2,
    maxLength: 160,
  });
  const formKeyError = ipIdentifierError(formKey, "Form", {
    required: true,
    minLength: 2,
    maxLength: 64,
  });
  const feeReferenceError = evidenceReferenceError(feeReference, "Fee reference", {
    required: feeStatus === "paid",
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const serviceReferenceError = evidenceReferenceError(serviceReference, "Service reference", {
    required: serviceStatus === "served",
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const ruleVersionError = meaningfulTextError(ruleVersion, "Rule version", {
    required: true,
    minLength: 2,
    maxLength: 120,
  });
  const authorityReferenceError = meaningfulTextError(authorityReference, "Legal authority", {
    required: true,
    minLength: 2,
    maxLength: 255,
  });
  const legalSourceError = evidenceReferenceError(legalSource, "Legal source", {
    required: true,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const mappedFromError = mutatis
    ? meaningfulTextError(mappedFrom, "Mapped from rule", {
        required: true,
        minLength: 2,
        maxLength: 255,
      })
    : null;
  const mappedProvisionsError = mutatis
    ? csvRefsError(mappedProvisions, "Mapped provisions", {
        required: true,
        requireLetter: true,
      })
    : null;
  const excludedProvisionsError = mutatis
    ? csvRefsError(excludedProvisions, "Excluded provisions", {
        required: true,
        requireLetter: true,
      })
    : null;
  const mappingConfirmationError = mutatis
    ? meaningfulTextError(mappingConfirmation, "Lawyer confirmation", {
        required: true,
        minLength: 5,
        maxLength: 2000,
        allowMultiline: true,
      })
    : null;
  const profileSourceError = evidenceReferenceError(profileSource, "Record source", {
    required: true,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const profileDocumentError = csvRefsError(profileDocument, "Source documents", {
    required: true,
    requireLetter: true,
  });
  const profileReasonError = meaningfulTextError(profileReason, "Reason", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });
  const profileValid = Boolean(
    classNumber !== null &&
      !legalBasisError &&
      !targetRightError &&
      !applicantNameError &&
      !respondentNameError &&
      !scopeError &&
      !groundsError &&
      !forumError &&
      !formKeyError &&
      !feeReferenceError &&
      !serviceReferenceError &&
      !ruleVersionError &&
      !authorityReferenceError &&
      !legalSourceError &&
      !mappedFromError &&
      !mappedProvisionsError &&
      !excludedProvisionsError &&
      !mappingConfirmationError &&
      !profileSourceError &&
      !profileDocumentError &&
      !profileReasonError,
  );

  const save = useMutation({
    mutationFn: saveIpPostRegistrationWorkspace,
    onMutate: () => setClassError(null),
    onSuccess: async () => {
      toast.success("Post-registration profile confirmed.");
      setProfileSubmitted(false);
      await refresh();
    },
    onError: (error) => {
      const anchored = apiFieldErrors(error, PROFILE_FIELD_MAP)[CLASS_PICKER_ID] ?? null;
      setClassError(anchored);
      toast.error(anchored ? "Check the highlighted class." : apiErrorMessage(error, "Could not save the profile."));
    },
  });

  const [actionKind, setActionKind] =
    useState<IpPostRegistrationActionKind>("stage_update");
  const [stage, setStage] = useState("petition_filed");
  const [actionSource, setActionSource] = useState("");
  const [actionDocument, setActionDocument] = useState("");
  const [actionAuthority, setActionAuthority] = useState("");
  const [parallelId, setParallelId] = useState("");
  // services/ip_post_registration.py: another proceeding on this docket.
  const parallelOptions = (core.data?.proceedings ?? []).filter(row => row.id !== selectedId).map(row => ({
    value: row.id, label: `${readable(row.proceeding_kind)} · ${row.stage}`,
  }));
  const [legalEffect, setLegalEffect] = useState("");
  const [legalEffectDate, setLegalEffectDate] = useState("");
  const [candidateDisposition, setCandidateDisposition] = useState<
    | "rectify_registration"
    | "cancel_registration"
    | "remove_for_non_use"
    | "no_change"
  >("rectify_registration");
  const [candidateEventId, setCandidateEventId] = useState("");
  const [reviewDecision, setReviewDecision] = useState<"approved" | "rejected">(
    "approved",
  );
  const [authorizedConfirmation, setAuthorizedConfirmation] = useState("");
  const [actionReason, setActionReason] = useState(
    "Counsel reviewed and confirmed the sourced procedural action.",
  );
  const [actionSubmitted, setActionSubmitted] = useState(false);
  const [actionTouched, setActionTouched] = useState<Record<string, boolean>>({});
  const markActionTouched = (key: string) =>
    setActionTouched((current) => (current[key] ? current : { ...current, [key]: true }));

  const candidates = (workspace.data?.action_events ?? []).filter(
    (row) => row.payload_json.action_kind === "disposition_candidate",
  );
  const selectedKind = workspace.data?.proceeding
    .proceeding_kind as IpPostRegistrationKind | undefined;
  const availableDispositions = selectedKind
    ? DISPOSITIONS[selectedKind]
    : DISPOSITIONS.rectification;
  useEffect(() => {
    if (!availableDispositions.includes(candidateDisposition)) {
      setCandidateDisposition(availableDispositions[0]);
    }
  }, [availableDispositions, candidateDisposition]);

  const actionRequiresDocuments = [
    "interim_stay",
    "stay_lifted",
    "order_recorded",
    "closure",
    "disposition_candidate",
  ].includes(actionKind);
  const actionRequiresAuthority = [
    "interim_stay",
    "stay_lifted",
    "order_recorded",
  ].includes(actionKind);
  const actionSourceError = evidenceReferenceError(actionSource, "Source reference", {
    required: true,
    minLength: 2,
    maxLength: 255,
    requireLetter: true,
  });
  const actionDocumentError = csvRefsError(actionDocument, "Source documents", {
    required: actionRequiresDocuments,
    requireLetter: true,
  });
  const actionAuthorityError = meaningfulTextError(actionAuthority, "Authority reference", {
    required: actionRequiresAuthority,
    minLength: 2,
    maxLength: 255,
  });
  const parallelIdError =
    actionKind === "parallel_proceeding_link" && !parallelId
      ? "Select a parallel proceeding to link."
      : null;
  const candidateEventIdError =
    actionKind === "disposition_review" && !candidateEventId
      ? "Select a disposition candidate to review."
      : null;
  const legalEffectError =
    actionKind === "closure" || actionKind === "disposition_candidate"
      ? meaningfulTextError(legalEffect, "Legal effect", {
          required: true,
          minLength: 5,
          maxLength: 2000,
          allowMultiline: true,
        })
      : null;
  const legalEffectDateError =
    actionKind === "closure"
      ? validCalendarDateError(legalEffectDate, "Legal effect date", { required: true })
      : null;
  const authorizedConfirmationError =
    actionKind === "closure" || actionKind === "disposition_review"
      ? meaningfulTextError(authorizedConfirmation, "Authorized confirmation", {
          required: true,
          minLength: 5,
          maxLength: 500,
          allowMultiline: true,
        })
      : null;
  const actionReasonError = meaningfulTextError(actionReason, "Reason", {
    required: true,
    minLength: 5,
    maxLength: 2000,
    allowMultiline: true,
  });
  const actionValid = Boolean(
    !actionSourceError &&
      !actionDocumentError &&
      !actionAuthorityError &&
      !parallelIdError &&
      !candidateEventIdError &&
      !legalEffectError &&
      !legalEffectDateError &&
      !authorizedConfirmationError &&
      !actionReasonError,
  );

  const action = useMutation({
    mutationFn: recordIpPostRegistrationAction,
    onSuccess: async () => {
      toast.success("Post-registration action recorded.");
      setActionSubmitted(false);
      setActionTouched({});
      await refresh();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not record the action.")),
  });

  return (
    <Card
      className="min-w-0 xl:col-span-2"
      data-testid="ip-post-registration-workspace"
    >
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle as="h3">Rectification, cancellation and non-use</CardTitle>
          {workspace.data?.active_stay ? (
            <Badge tone="warning">
              <ShieldAlert className="h-3.5 w-3.5" /> Interim stay
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <form
          noValidate
          data-testid="ip-post-registration-create-form"
          className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            setCreateSubmitted(true);
            if (!createValid) return;
            create.mutate({
              docketId: docket.id,
              applicationId,
              proceedingKind,
              side,
              office: office.trim(),
              jurisdiction: "IN",
              originKind: "registry_event",
              proceedingNumber: number.trim() || null,
              identifierSource: numberSource.trim(),
              identifierEffectiveFrom: todayLocalDateInput(),
            });
          }}
        >
          <RecordSelect label="Target application" className={SELECT_CLASS} value={applicationId}
            onChange={event => setApplicationId(event.target.value)} options={(core.data?.applications ?? []).map(row => ({
              value: row.id, label: `${row.office} · ${row.filing_phase}`,
            }))} />
          <Field label="Proceeding type">
            <select
              className={SELECT_CLASS}
              value={proceedingKind}
              onChange={(event) =>
                setProceedingKind(event.target.value as IpPostRegistrationKind)
              }
            >
              {POST_REGISTRATION_KINDS.map((value) => (
                <option key={value} value={value}>
                  {readable(value)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Represented side">
            <select
              className={SELECT_CLASS}
              value={side}
              onChange={(event) => setSide(event.target.value as typeof side)}
            >
              <option value="claimant">Claimant</option>
              <option value="respondent">Respondent</option>
            </select>
          </Field>
          <Field label="Office" error={createTouched.office || createSubmitted ? createOfficeError : null}>
            <Input
              value={office}
              onBlur={() => setCreateTouched((current) => ({ ...current, office: true }))}
              onChange={(event) => {
                setOffice(event.target.value);
                setCreateTouched((current) => ({ ...current, office: true }));
              }}
            />
          </Field>
          <Field label="Proceeding number" error={createTouched.number || createSubmitted ? createNumberError : null}>
            <Input
              value={number}
              onBlur={() => setCreateTouched((current) => ({ ...current, number: true }))}
              onChange={(event) => {
                setNumber(event.target.value);
                setCreateTouched((current) => ({ ...current, number: true }));
              }}
              placeholder="Pending allocation when blank"
            />
          </Field>
          <Field label="Number source" error={createTouched.numberSource || createSubmitted ? createNumberSourceError : null}>
            <Input
              value={numberSource}
              onBlur={() => setCreateTouched((current) => ({ ...current, numberSource: true }))}
              onChange={(event) => {
                setNumberSource(event.target.value);
                setCreateTouched((current) => ({ ...current, numberSource: true }));
              }}
            />
          </Field>
          <div className="flex items-end">
            <Button
              className="w-full"
              type="submit"
              disabled={!canWrite || !createValid || create.isPending}
            >
              <Plus className="h-4 w-4" /> Create proceeding
            </Button>
          </div>
        </form>

        {proceedings.length ? (
          <RecordSelect label="Selected proceeding" className={SELECT_CLASS} value={selectedId}
            onChange={event => setSelectedId(event.target.value)} options={proceedings.map(row => ({
              value: row.id, label: `${readable(row.proceeding_kind)} · ${row.stage}`,
            }))} />
        ) : null}
        {workspace.isError ? (
          <QueryErrorState
            error={workspace.error}
            onRetry={() => workspace.refetch()}
          />
        ) : null}
        {workspace.data ? (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge
                tone={
                  workspace.data.ready_for_stage_progression
                    ? "success"
                    : "warning"
                }
              >
                {workspace.data.ready_for_stage_progression
                  ? "Profile ready"
                  : "Profile incomplete"}
              </Badge>
              <Badge>
                {readable(workspace.data.proceeding.proceeding_kind)}
              </Badge>
              <Badge>{readable(workspace.data.proceeding.stage)}</Badge>
              {workspace.data.identifiers.map((row) => (
                <Badge key={row.id}>{row.raw_value}</Badge>
              ))}
            </div>

            <form
              noValidate
              data-testid="ip-post-registration-profile-form"
              className="grid min-w-0 gap-3 border-t border-[var(--color-line)] pt-4 md:grid-cols-2 xl:grid-cols-4"
              onSubmit={(event) => {
                event.preventDefault();
                setProfileSubmitted(true);
                if (!currentMembershipId || !profileValid || classNumber === null) return;
                const kind = workspace.data.proceeding
                  .proceeding_kind as IpPostRegistrationKind;
                save.mutate({
                  docketId: docket.id,
                  proceedingId: workspace.data.proceeding.id,
                  lifecycleVersion: docket.lifecycle_version,
                  proceedingVersion: workspace.data.proceeding.version,
                  expectedProfileEventId:
                    workspace.data.profile_event?.id ?? null,
                  effectiveAt: new Date().toISOString(),
                  responsibleMembershipId: currentMembershipId,
                  source: "manual",
                  sourceReference: profileSource.trim(),
                  reason: profileReason.trim(),
                  documentRefs: refs(profileDocument),
                  profile: {
                    proceeding_type: kind,
                    legal_basis: legalBasis.trim(),
                    target_right_reference: targetRight.trim(),
                    applicant_name: applicantName.trim(),
                    respondent_name: respondentName.trim(),
                    challenged_scope: [
                      {
                        class_number: classNumber,
                        goods_services_segment: scope.trim(),
                      },
                    ],
                    grounds: grounds
                      .split("\n")
                      .map((row) => row.trim())
                      .filter(Boolean),
                    forum: forum.trim(),
                    form_key: formKey.trim(),
                    fee_status: feeStatus,
                    fee_reference: feeReference.trim() || null,
                    service_status: serviceStatus,
                    service_reference: serviceReference.trim() || null,
                    rule_map: {
                      template_key: `post-registration/${kind}`,
                      template_version: ruleVersion.trim(),
                      authority_reference: authorityReference.trim(),
                      source_reference: legalSource.trim(),
                      mutatis_mutandis: mutatis,
                      mapped_from_rule: mutatis ? mappedFrom.trim() : null,
                      mapped_provisions: mutatis ? refs(mappedProvisions) : [],
                      excluded_provisions: mutatis
                        ? refs(excludedProvisions)
                        : [],
                      lawyer_confirmation: mutatis ? mappingConfirmation.trim() : null,
                    },
                  },
                });
              }}
            >
              <div className="md:col-span-2 xl:col-span-4">
                <h4 className="flex items-center gap-2 font-semibold">
                  <FileCheck2 className="h-4 w-4" /> Proceeding profile
                </h4>
              </div>
              <Field label="Legal basis" error={profileTouched.legalBasis || profileSubmitted ? legalBasisError : null}>
                <Textarea
                  value={legalBasis}
                  onBlur={() => markProfileTouched("legalBasis")}
                  onChange={(event) => {
                    setLegalBasis(event.target.value);
                    markProfileTouched("legalBasis");
                  }}
                />
              </Field>
              <Field label="Target right" error={profileTouched.targetRight || profileSubmitted ? targetRightError : null}>
                <Input
                  value={targetRight}
                  onBlur={() => markProfileTouched("targetRight")}
                  onChange={(event) => {
                    setTargetRight(event.target.value);
                    markProfileTouched("targetRight");
                  }}
                />
              </Field>
              <Field label="Applicant" error={profileTouched.applicantName || profileSubmitted ? applicantNameError : null}>
                <Input
                  value={applicantName}
                  onBlur={() => markProfileTouched("applicantName")}
                  onChange={(event) => {
                    setApplicantName(event.target.value);
                    markProfileTouched("applicantName");
                  }}
                />
              </Field>
              <Field label="Respondent" error={profileTouched.respondentName || profileSubmitted ? respondentNameError : null}>
                <Input
                  value={respondentName}
                  onBlur={() => markProfileTouched("respondentName")}
                  onChange={(event) => {
                    setRespondentName(event.target.value);
                    markProfileTouched("respondentName");
                  }}
                />
              </Field>
              <div className="min-w-0 space-y-1.5">
                <NiceClassPicker
                  id={CLASS_PICKER_ID}
                  label="Class"
                  value={classNumber}
                  onChange={(value) => {
                    setClassNumber(value);
                    setClassError(null);
                  }}
                  invalid={Boolean(classError)}
                  errorId={classError ? `${CLASS_PICKER_ID}-error` : undefined}
                />
                {classError ? (
                  <p id={`${CLASS_PICKER_ID}-error`} className="break-words text-xs text-[var(--color-danger-text)]">
                    {classError}
                  </p>
                ) : classNumber === null ? (
                  <p className="text-xs text-[var(--color-mute)]">Choose the Nice class of the challenged goods or services.</p>
                ) : null}
              </div>
              <Field label="Challenged scope" error={profileTouched.scope || profileSubmitted ? scopeError : null}>
                <Textarea
                  value={scope}
                  onBlur={() => markProfileTouched("scope")}
                  onChange={(event) => {
                    setScope(event.target.value);
                    markProfileTouched("scope");
                  }}
                />
              </Field>
              <Field label="Grounds" error={profileTouched.grounds || profileSubmitted ? groundsError : null}>
                <Textarea
                  value={grounds}
                  onBlur={() => markProfileTouched("grounds")}
                  onChange={(event) => {
                    setGrounds(event.target.value);
                    markProfileTouched("grounds");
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
              <Field label="Form" error={profileTouched.formKey || profileSubmitted ? formKeyError : null}>
                <Input
                  value={formKey}
                  onBlur={() => markProfileTouched("formKey")}
                  onChange={(event) => {
                    setFormKey(event.target.value);
                    markProfileTouched("formKey");
                  }}
                />
              </Field>
              <Field label="Fee status">
                <select
                  className={SELECT_CLASS}
                  value={feeStatus}
                  onChange={(event) => {
                    setFeeStatus(event.target.value as typeof feeStatus);
                    markProfileTouched("feeReference");
                  }}
                >
                  {["required", "paid", "not_required", "manual_review"].map(
                    (value) => (
                      <option key={value} value={value}>
                        {readable(value)}
                      </option>
                    ),
                  )}
                </select>
              </Field>
              <Field label="Fee reference" error={profileTouched.feeReference || profileSubmitted ? feeReferenceError : null}>
                <Input
                  value={feeReference}
                  onBlur={() => markProfileTouched("feeReference")}
                  onChange={(event) => {
                    setFeeReference(event.target.value);
                    markProfileTouched("feeReference");
                  }}
                />
              </Field>
              <Field label="Service status">
                <select
                  className={SELECT_CLASS}
                  value={serviceStatus}
                  onChange={(event) => {
                    setServiceStatus(event.target.value as typeof serviceStatus);
                    markProfileTouched("serviceReference");
                  }}
                >
                  {["not_started", "prepared", "served", "not_required"].map(
                    (value) => (
                      <option key={value} value={value}>
                        {readable(value)}
                      </option>
                    ),
                  )}
                </select>
              </Field>
              <Field label="Service reference" error={profileTouched.serviceReference || profileSubmitted ? serviceReferenceError : null}>
                <Input
                  value={serviceReference}
                  onBlur={() => markProfileTouched("serviceReference")}
                  onChange={(event) => {
                    setServiceReference(event.target.value);
                    markProfileTouched("serviceReference");
                  }}
                />
              </Field>
              <Field label="Rule version" error={profileTouched.ruleVersion || profileSubmitted ? ruleVersionError : null}>
                <Input
                  value={ruleVersion}
                  onBlur={() => markProfileTouched("ruleVersion")}
                  onChange={(event) => {
                    setRuleVersion(event.target.value);
                    markProfileTouched("ruleVersion");
                  }}
                />
              </Field>
              <Field label="Legal authority" error={profileTouched.authorityReference || profileSubmitted ? authorityReferenceError : null}>
                <Input
                  value={authorityReference}
                  onBlur={() => markProfileTouched("authorityReference")}
                  onChange={(event) => {
                    setAuthorityReference(event.target.value);
                    markProfileTouched("authorityReference");
                  }}
                />
              </Field>
              <Field label="Legal source" error={profileTouched.legalSource || profileSubmitted ? legalSourceError : null}>
                <Input
                  value={legalSource}
                  onBlur={() => markProfileTouched("legalSource")}
                  onChange={(event) => {
                    setLegalSource(event.target.value);
                    markProfileTouched("legalSource");
                  }}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={mutatis}
                  onChange={(event) => setMutatis(event.target.checked)}
                />{" "}
                Mutatis mutandis mapping
              </label>
              {mutatis ? (
                <>
                  <Field label="Mapped from rule" error={profileTouched.mappedFrom || profileSubmitted ? mappedFromError : null}>
                    <Input
                      value={mappedFrom}
                      onBlur={() => markProfileTouched("mappedFrom")}
                      onChange={(event) => {
                        setMappedFrom(event.target.value);
                        markProfileTouched("mappedFrom");
                      }}
                    />
                  </Field>
                  <Field label="Mapped provisions" error={profileTouched.mappedProvisions || profileSubmitted ? mappedProvisionsError : null}>
                    <Input
                      value={mappedProvisions}
                      onBlur={() => markProfileTouched("mappedProvisions")}
                      onChange={(event) => {
                        setMappedProvisions(event.target.value);
                        markProfileTouched("mappedProvisions");
                      }}
                    />
                  </Field>
                  <Field label="Excluded provisions" error={profileTouched.excludedProvisions || profileSubmitted ? excludedProvisionsError : null}>
                    <Input
                      value={excludedProvisions}
                      onBlur={() => markProfileTouched("excludedProvisions")}
                      onChange={(event) => {
                        setExcludedProvisions(event.target.value);
                        markProfileTouched("excludedProvisions");
                      }}
                    />
                  </Field>
                  <Field label="Lawyer confirmation" error={profileTouched.mappingConfirmation || profileSubmitted ? mappingConfirmationError : null}>
                    <Textarea
                      value={mappingConfirmation}
                      onBlur={() => markProfileTouched("mappingConfirmation")}
                      onChange={(event) => {
                        setMappingConfirmation(event.target.value);
                        markProfileTouched("mappingConfirmation");
                      }}
                    />
                  </Field>
                </>
              ) : null}
              <Field label="Record source" error={profileTouched.profileSource || profileSubmitted ? profileSourceError : null}>
                <Input
                  value={profileSource}
                  onBlur={() => markProfileTouched("profileSource")}
                  onChange={(event) => {
                    setProfileSource(event.target.value);
                    markProfileTouched("profileSource");
                  }}
                />
              </Field>
              <Field label="Source documents" error={profileTouched.profileDocument || profileSubmitted ? profileDocumentError : null}>
                <Input
                  value={profileDocument}
                  onBlur={() => markProfileTouched("profileDocument")}
                  onChange={(event) => {
                    setProfileDocument(event.target.value);
                    markProfileTouched("profileDocument");
                  }}
                />
              </Field>
              <Field label="Reason" error={profileTouched.profileReason || profileSubmitted ? profileReasonError : null}>
                <Textarea
                  value={profileReason}
                  onBlur={() => markProfileTouched("profileReason")}
                  onChange={(event) => {
                    setProfileReason(event.target.value);
                    markProfileTouched("profileReason");
                  }}
                />
              </Field>
              <div className="flex items-end">
                <Button
                  className="w-full"
                  type="submit"
                  disabled={!canReview || !currentMembershipId || !profileValid || save.isPending}
                >
                  <Save className="h-4 w-4" /> Confirm profile
                </Button>
              </div>
            </form>

            <form
              noValidate
              data-testid="ip-post-registration-action-form"
              className="grid min-w-0 gap-3 border-t border-[var(--color-line)] pt-4 md:grid-cols-2 xl:grid-cols-4"
              onSubmit={(event) => {
                event.preventDefault();
                setActionSubmitted(true);
                if (!currentMembershipId || !actionValid) return;
                action.mutate({
                  docketId: docket.id,
                  proceedingId: workspace.data.proceeding.id,
                  lifecycleVersion: docket.lifecycle_version,
                  proceedingVersion: workspace.data.proceeding.version,
                  actionKind,
                  effectiveAt: new Date().toISOString(),
                  responsibleMembershipId: currentMembershipId,
                  source: "manual",
                  sourceReference: actionSource.trim(),
                  reason: actionReason.trim(),
                  documentRefs: refs(actionDocument),
                  stage:
                    actionKind === "stage_update" || actionKind === "closure"
                      ? stage
                      : null,
                  authorityReference: actionAuthority.trim() || null,
                  parallelProceedingId: parallelId || null,
                  legalEffect: legalEffect.trim() || null,
                  legalEffectiveDate: legalEffectDate || null,
                  candidateDisposition:
                    actionKind === "disposition_candidate"
                      ? candidateDisposition
                      : null,
                  candidateEventId: candidateEventId || null,
                  reviewDecision:
                    actionKind === "disposition_review" ? reviewDecision : null,
                  authorizedConfirmation: authorizedConfirmation.trim() || null,
                });
              }}
            >
              <div className="md:col-span-2 xl:col-span-4">
                <h4 className="flex items-center gap-2 font-semibold">
                  <ArrowRight className="h-4 w-4" /> Procedural action
                </h4>
              </div>
              <Field label="Action">
                <select
                  className={SELECT_CLASS}
                  value={actionKind}
                  onChange={(event) => {
                    const value = event.target
                      .value as IpPostRegistrationActionKind;
                    setActionKind(value);
                    if (value === "closure") setStage("settled");
                  }}
                >
                  {ACTIONS.map((value) => (
                    <option key={value} value={value}>
                      {readable(value)}
                    </option>
                  ))}
                </select>
              </Field>
              {actionKind === "stage_update" || actionKind === "closure" ? (
                <Field label="Stage">
                  <select
                    className={SELECT_CLASS}
                    value={stage}
                    onChange={(event) => setStage(event.target.value)}
                  >
                    {(actionKind === "closure"
                      ? ["withdrawn", "settled", "closed"]
                      : STAGES
                    ).map((value) => (
                      <option key={value} value={value}>
                        {readable(value)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              {actionKind === "parallel_proceeding_link" ? (
                <div className="min-w-0">
                  <RecordSelect label="Parallel proceeding" className={SELECT_CLASS} value={parallelId}
                    disabled={!parallelOptions.length}
                    aria-describedby={parallelOptions.length ? undefined : "post-registration-parallel-reason"}
                    onChange={event => {
                      setParallelId(event.target.value);
                      markActionTouched("parallelId");
                    }} options={[
                      { value: "", label: "Select" },
                      ...parallelOptions,
                    ]} />
                  {parallelOptions.length ? (
                    <FieldError id="post-registration-parallel-error" message={actionTouched.parallelId || actionSubmitted ? parallelIdError : null} />
                  ) : (
                    <p id="post-registration-parallel-reason" className="mt-1 text-xs text-[var(--color-mute)]">
                      This IP record has no other proceeding to link. Open the parallel proceeding on this docket first.
                    </p>
                  )}
                </div>
              ) : null}
              {actionKind === "disposition_candidate" ? (
                <Field label="Candidate disposition">
                  <select
                    className={SELECT_CLASS}
                    value={candidateDisposition}
                    onChange={(event) =>
                      setCandidateDisposition(
                        event.target.value as typeof candidateDisposition,
                      )
                    }
                  >
                    {availableDispositions.map((value) => (
                      <option key={value} value={value}>
                        {readable(value)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              {actionKind === "disposition_review" ? (
                <>
                  <Field label="Disposition candidate" error={actionTouched.candidateEventId || actionSubmitted ? candidateEventIdError : null}>
                    <select
                      className={SELECT_CLASS}
                      value={candidateEventId}
                      onBlur={() => markActionTouched("candidateEventId")}
                      onChange={(event) => {
                        setCandidateEventId(event.target.value);
                        markActionTouched("candidateEventId");
                      }}
                    >
                      <option value="">Select</option>
                      {candidates.map((row) => (
                        <option key={row.id} value={row.id}>
                          {String(
                            row.payload_json.candidate_disposition ?? row.id,
                          )}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Review decision">
                    <select
                      className={SELECT_CLASS}
                      value={reviewDecision}
                      onChange={(event) =>
                        setReviewDecision(
                          event.target.value as typeof reviewDecision,
                        )
                      }
                    >
                      <option value="approved">Approved</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </Field>
                </>
              ) : null}
              <Field label="Source reference" error={actionTouched.actionSource || actionSubmitted ? actionSourceError : null}>
                <Input
                  value={actionSource}
                  onBlur={() => markActionTouched("actionSource")}
                  onChange={(event) => {
                    setActionSource(event.target.value);
                    markActionTouched("actionSource");
                  }}
                />
              </Field>
              <Field label="Source documents" error={actionTouched.actionDocument || actionSubmitted ? actionDocumentError : null}>
                <Input
                  value={actionDocument}
                  onBlur={() => markActionTouched("actionDocument")}
                  onChange={(event) => {
                    setActionDocument(event.target.value);
                    markActionTouched("actionDocument");
                  }}
                />
              </Field>
              <Field label="Authority reference" error={actionTouched.actionAuthority || actionSubmitted ? actionAuthorityError : null}>
                <Input
                  value={actionAuthority}
                  onBlur={() => markActionTouched("actionAuthority")}
                  onChange={(event) => {
                    setActionAuthority(event.target.value);
                    markActionTouched("actionAuthority");
                  }}
                />
              </Field>
              {actionKind === "closure" ||
              actionKind === "disposition_candidate" ? (
                <Field label="Legal effect" error={actionTouched.legalEffect || actionSubmitted ? legalEffectError : null}>
                  <Textarea
                    value={legalEffect}
                    onBlur={() => markActionTouched("legalEffect")}
                    onChange={(event) => {
                      setLegalEffect(event.target.value);
                      markActionTouched("legalEffect");
                    }}
                  />
                </Field>
              ) : null}
              {actionKind === "closure" ? (
                <Field label="Legal effect date" error={actionTouched.legalEffectDate || actionSubmitted ? legalEffectDateError : null}>
                  <Input
                    type="date"
                    value={legalEffectDate}
                    onBlur={() => markActionTouched("legalEffectDate")}
                    onChange={(event) => {
                      setLegalEffectDate(event.target.value);
                      markActionTouched("legalEffectDate");
                    }}
                  />
                </Field>
              ) : null}
              {actionKind === "closure" ||
              actionKind === "disposition_review" ? (
                <Field label="Authorized confirmation" error={actionTouched.authorizedConfirmation || actionSubmitted ? authorizedConfirmationError : null}>
                  <Textarea
                    value={authorizedConfirmation}
                    onBlur={() => markActionTouched("authorizedConfirmation")}
                    onChange={(event) => {
                      setAuthorizedConfirmation(event.target.value);
                      markActionTouched("authorizedConfirmation");
                    }}
                  />
                </Field>
              ) : null}
              <Field label="Reason" error={actionTouched.actionReason || actionSubmitted ? actionReasonError : null}>
                <Textarea
                  value={actionReason}
                  onBlur={() => markActionTouched("actionReason")}
                  onChange={(event) => {
                    setActionReason(event.target.value);
                    markActionTouched("actionReason");
                  }}
                />
              </Field>
              <div className="flex items-end">
                <Button
                  className="w-full"
                  type="submit"
                  disabled={
                    !canReview ||
                    !currentMembershipId ||
                    !workspace.data.ready_for_stage_progression ||
                    !actionValid ||
                    action.isPending
                  }
                >
                  <ArrowRight className="h-4 w-4" /> Record action
                </Button>
              </div>
            </form>

            {workspace.data.action_events.length ? (
              <section className="border-t border-[var(--color-line)] pt-4">
                <h4 className="font-semibold">Proceeding history</h4>
                <ol className="mt-2 space-y-2">
                  {[...workspace.data.action_events].reverse().map((row) => (
                    <li
                      key={row.id}
                      className="rounded-md bg-[var(--color-bg-2)] p-3 text-sm"
                    >
                      <strong>
                        {readable(
                          String(
                            row.payload_json.action_kind ?? row.event_kind,
                          ),
                        )}
                      </strong>
                      <div className="break-words text-xs text-[var(--color-mute)]">
                        {formatLegalDateTime(row.effective_at)} ·{" "}
                        {row.reason}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
