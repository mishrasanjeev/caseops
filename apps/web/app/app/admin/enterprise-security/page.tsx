"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  CheckCircle2,
  FileCode2,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Scale,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { enumLabel } from "@/lib/display-labels";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { useCapability } from "@/lib/capabilities";
import {
  cosignOwnerProofWallPolicy,
  createDpdpJob,
  executeDpdpJob,
  getEnterpriseIamPolicy,
  getSamlMetadataXml,
  getSiemPreview,
  initiateOwnerProofWallPolicy,
  issueScimBearerToken,
  listAccessReviewMembersCursor,
  listDpdpJobs,
  listLegalBenchSuites,
  listOwnerProofWallPolicies,
  listScimUsers,
  patchScimUserStatus,
  provisionScimUser,
  runLegalBenchEvaluation,
  scanPromptDlp,
  updateEnterpriseIamPolicy,
  validateSamlOrOidcAssertion,
  verifyCmekEnvelope,
  type CmekEnvelopeVerifyResponse,
  type DlpPromptScanResponse,
  type LegalBenchEvaluationReport,
  type SamlAssertionValidateResponse,
  type ScimTokenIssueResponse,
} from "@/lib/api/enterprise-spaces";
import { listMatterEthicalWalls } from "@/lib/api/matter-ethical-walls";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";

type ConsoleTab =
  | "sso-scim"
  | "walls-reviews"
  | "cmek-dlp-siem"
  | "dpdp"
  | "legalbench";

export default function EnterpriseSecurityConsolePage() {
  const canAdmin = useCapability("workspace:admin");
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ConsoleTab>("sso-scim");
  const [alertMessage, setAlertMessage] = useState<string | null>(null);

  const reportMutationError = (err: unknown, fallback: string) => {
    const message = apiErrorMessage(err, fallback);
    setAlertMessage(message);
    toast.error(message);
  };

  // Tab 1: SSO & SCIM state
  const [ssoProtocol, setSsoProtocol] = useState<"disabled" | "saml2" | "oidc">(
    "saml2",
  );
  const [idpProvider, setIdpProvider] = useState("okta");
  const [idpEntityId, setIdpEntityId] = useState("");
  const [idpSsoUrl, setIdpSsoUrl] = useState("");
  const [oidcIssuerUrl, setOidcIssuerUrl] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [verifiedDomainsInput, setVerifiedDomainsInput] = useState("");
  const [enforceSsoOnly, setEnforceSsoOnly] = useState(false);
  const [scimEnabled, setScimEnabled] = useState(true);
  const [metadataXmlPreview, setMetadataXmlPreview] = useState<string | null>(
    null,
  );
  const [samlTestXml, setSamlTestXml] = useState("");
  const [samlValidationResult, setSamlValidationResult] =
    useState<SamlAssertionValidateResponse | null>(null);
  const [issuedScimToken, setIssuedScimToken] =
    useState<ScimTokenIssueResponse | null>(null);
  const [scimNewEmail, setScimNewEmail] = useState("");
  const [scimNewName, setScimNewName] = useState("");
  const [scimNewRole, setScimNewRole] = useState("member");

  // Tab 2: Owner-Proof Walls & Cursor Access Reviews
  const [wallIdInput, setWallIdInput] = useState("");
  const [wallSearch, setWallSearch] = useState("");
  const [reviewCursor, setReviewCursor] = useState<string | null>(null);

  // Tab 3: CMEK, DLP & SIEM
  const [kmsKeyUriInput, setKmsKeyUriInput] = useState("");
  const [residencyRegion, setResidencyRegion] = useState("asia-south1");
  const [cmekAttestation, setCmekAttestation] =
    useState<CmekEnvelopeVerifyResponse | null>(null);
  const [dlpSamplePrompt, setDlpSamplePrompt] = useState(
    "Draft tax opinion for PAN ABCDE1234F, Aadhaar 2345 6789 0123, GSTIN 27ABCDE1234F1Z5 and PROJECT HELIOS.",
  );
  const [dlpMode, setDlpMode] = useState<"redact" | "block">("redact");
  const [dlpScanResult, setDlpScanResult] =
    useState<DlpPromptScanResponse | null>(null);
  const [siemFormat, setSiemFormat] = useState<"cef" | "json">("cef");

  // Tab 4: India DPDP Act 2023
  const [dpdpJobType, setDpdpJobType] = useState<
    "dsar_export" | "subject_erasure"
  >("subject_erasure");
  const [dpdpPrincipal, setDpdpPrincipal] = useState("");
  const [dpdpReason, setDpdpReason] = useState("");

  // Tab 5: CaseOps LegalBench
  const [legalBenchReport, setLegalBenchReport] =
    useState<LegalBenchEvaluationReport | null>(null);

  const policyQuery = useQuery({
    queryKey: ["enterprise-security", "iam-policy"],
    queryFn: () => getEnterpriseIamPolicy(),
    enabled: canAdmin,
  });

  useEffect(() => {
    const p = policyQuery.data;
    if (!p) return;
    setSsoProtocol(p.sso_protocol);
    setIdpProvider(p.idp_provider ?? "okta");
    setIdpEntityId(p.idp_entity_id ?? "");
    setIdpSsoUrl(p.idp_sso_url ?? "");
    setOidcIssuerUrl(p.oidc_issuer_url ?? "");
    setOidcClientId(p.oidc_client_id ?? "");
    setVerifiedDomainsInput(p.verified_domains.join(", "));
    setEnforceSsoOnly(p.enforce_sso_only);
    setScimEnabled(p.scim_enabled);
    setKmsKeyUriInput(p.cmek_kms_key_uri ?? "");
    setResidencyRegion(p.data_residency_region || "asia-south1");
    if (p.dlp_policy?.action === "block" || p.dlp_policy?.action === "redact") {
      setDlpMode(p.dlp_policy.action);
    }
    if (p.siem_config?.format === "cef" || p.siem_config?.format === "json") {
      setSiemFormat(p.siem_config.format);
    }
  }, [policyQuery.data]);

  const scimUsersQuery = useQuery({
    queryKey: ["enterprise-security", "scim-users"],
    queryFn: () => listScimUsers(),
    enabled: canAdmin && activeTab === "sso-scim",
  });

  const ownerProofWallsQuery = useQuery({
    queryKey: ["enterprise-security", "owner-proof-walls"],
    queryFn: () => listOwnerProofWallPolicies(),
    enabled: canAdmin && activeTab === "walls-reviews",
  });

  const trimmedWallSearch = wallSearch.trim();
  const ethicalWallsDirectoryQuery = useQuery({
    queryKey: ["enterprise-security", "ethical-walls-directory", trimmedWallSearch],
    queryFn: ({ signal }) =>
      listMatterEthicalWalls(signal, { q: trimmedWallSearch || undefined }),
    enabled: canAdmin && activeTab === "walls-reviews",
    placeholderData: (previousData) => previousData,
  });
  const directoryWalls = ethicalWallsDirectoryQuery.data?.walls ?? [];

  const cursorReviewsQuery = useQuery({
    queryKey: ["enterprise-security", "cursor-reviews", reviewCursor],
    queryFn: () =>
      listAccessReviewMembersCursor({ limit: 50, cursor: reviewCursor }),
    enabled: canAdmin && activeTab === "walls-reviews",
  });

  const siemQuery = useQuery({
    queryKey: ["enterprise-security", "siem", siemFormat],
    queryFn: () => getSiemPreview(siemFormat, 15),
    enabled: canAdmin && activeTab === "cmek-dlp-siem",
  });

  const dpdpJobsQuery = useQuery({
    queryKey: ["enterprise-security", "dpdp-jobs"],
    queryFn: () => listDpdpJobs(),
    enabled: canAdmin && activeTab === "dpdp",
  });

  const [confirmOffboardUser, setConfirmOffboardUser] = useState<{
    id: string;
    displayName: string;
  } | null>(null);
  const [confirmDpdpJob, setConfirmDpdpJob] = useState<{
    id: string;
    principal: string;
  } | null>(null);

  const legalBenchSuitesQuery = useQuery({
    queryKey: ["enterprise-security", "legalbench-suites"],
    queryFn: () => listLegalBenchSuites(),
    enabled: canAdmin && activeTab === "legalbench",
  });

  const savePolicyMutation = useMutation({
    mutationFn: () => {
      const current = policyQuery.data;
      const domains = verifiedDomainsInput
        .split(",")
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      return updateEnterpriseIamPolicy({
        sso_protocol: ssoProtocol,
        idp_provider: idpProvider.trim() || null,
        idp_entity_id: idpEntityId.trim() || null,
        idp_sso_url: idpSsoUrl.trim() || null,
        oidc_issuer_url: oidcIssuerUrl.trim() || null,
        oidc_client_id: oidcClientId.trim() || null,
        verified_domains: domains,
        enforce_sso_only: enforceSsoOnly,
        scim_enabled: scimEnabled,
        cmek_enabled: Boolean(kmsKeyUriInput.trim()),
        cmek_kms_key_uri: kmsKeyUriInput.trim() || null,
        data_residency_region: residencyRegion,
        dlp_policy: {
          enabled: current?.dlp_policy?.enabled ?? true,
          detect_indian_pan: current?.dlp_policy?.detect_indian_pan ?? true,
          detect_aadhaar: current?.dlp_policy?.detect_aadhaar ?? true,
          detect_gstin: current?.dlp_policy?.detect_gstin ?? true,
          detect_contact_pii: current?.dlp_policy?.detect_contact_pii ?? true,
          detect_secrets: current?.dlp_policy?.detect_secrets ?? true,
          detect_mnpi: current?.dlp_policy?.detect_mnpi ?? true,
          mnpi_codenames: current?.dlp_policy?.mnpi_codenames ?? [],
          action: dlpMode,
        },
        ip_allowlist_cidrs: current?.ip_allowlist_cidrs ?? [],
        siem_config: {
          enabled: current?.siem_config?.enabled ?? true,
          sink_provider: current?.siem_config?.sink_provider ?? "sentinel",
          format: siemFormat,
        },
      });
    },
    onSuccess: () => {
      setAlertMessage(null);
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "iam-policy"],
      });
    },
    onError: (err) => reportMutationError(err, "Failed to update IAM policy."),
  });

  const loadMetadataMutation = useMutation({
    mutationFn: () => getSamlMetadataXml(),
    onSuccess: (xml) => {
      setAlertMessage(null);
      setMetadataXmlPreview(xml);
    },
    onError: (err) =>
      reportMutationError(err, "Could not load SAML metadata."),
  });

  const validateSamlMutation = useMutation({
    mutationFn: () =>
      validateSamlOrOidcAssertion({ saml_xml: samlTestXml.trim() }),
    onSuccess: (res) => {
      setAlertMessage(null);
      setSamlValidationResult(res);
    },
    onError: (err) =>
      reportMutationError(err, "SAML assertion validation failed."),
  });

  const issueTokenMutation = useMutation({
    mutationFn: () => issueScimBearerToken(),
    onSuccess: (tok) => {
      setAlertMessage(null);
      setIssuedScimToken(tok);
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "iam-policy"],
      });
    },
    onError: (err) => reportMutationError(err, "Failed to issue SCIM token."),
  });

  const provisionScimMutation = useMutation({
    mutationFn: () =>
      provisionScimUser({
        userName: scimNewEmail.trim(),
        displayName: scimNewName.trim() || undefined,
        role: scimNewRole,
        active: true,
      }),
    onSuccess: () => {
      setAlertMessage(null);
      setScimNewEmail("");
      setScimNewName("");
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "scim-users"],
      });
    },
    onError: (err) =>
      reportMutationError(err, "SCIM user provisioning failed."),
  });

  const offboardScimMutation = useMutation({
    mutationFn: (membershipId: string) =>
      patchScimUserStatus(membershipId, false),
    onSuccess: () => {
      setAlertMessage(null);
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "scim-users"],
      });
    },
    onError: (err) => reportMutationError(err, "SCIM deactivation failed."),
  });

  const initiateWallMutation = useMutation({
    mutationFn: () => initiateOwnerProofWallPolicy(wallIdInput.trim(), true),
    onSuccess: () => {
      setAlertMessage(null);
      setWallIdInput("");
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "owner-proof-walls"],
      });
    },
    onError: (err) =>
      reportMutationError(
        err,
        "Could not initiate Owner-Proof wall policy.",
      ),
  });

  const cosignWallMutation = useMutation({
    mutationFn: (ethicalWallId: string) =>
      cosignOwnerProofWallPolicy(ethicalWallId),
    onSuccess: () => {
      setAlertMessage(null);
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "owner-proof-walls"],
      });
    },
    onError: (err) =>
      reportMutationError(err, "Dual-custodian co-sign rejected."),
  });

  const verifyCmekMutation = useMutation({
    mutationFn: () =>
      verifyCmekEnvelope({
        kms_key_uri: kmsKeyUriInput.trim() || null,
        data_residency_region: residencyRegion,
      }),
    onSuccess: (res) => {
      setAlertMessage(null);
      setCmekAttestation(res);
    },
    onError: (err) => reportMutationError(err, "CMEK envelope test failed."),
  });

  const scanDlpMutation = useMutation({
    mutationFn: () =>
      scanPromptDlp({
        prompt_text: dlpSamplePrompt,
        action_override: dlpMode,
      }),
    onSuccess: (res) => {
      setAlertMessage(null);
      setDlpScanResult(res);
    },
    onError: (err) => reportMutationError(err, "DLP prompt scan failed."),
  });

  const createDpdpMutation = useMutation({
    mutationFn: () =>
      createDpdpJob({
        job_type: dpdpJobType,
        data_principal_identifier: dpdpPrincipal.trim(),
        reason: dpdpReason.trim() || undefined,
      }),
    onSuccess: () => {
      setAlertMessage(null);
      setDpdpPrincipal("");
      setDpdpReason("");
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "dpdp-jobs"],
      });
    },
    onError: (err) => reportMutationError(err, "Could not create DPDP job."),
  });

  const executeDpdpMutation = useMutation({
    mutationFn: (jobId: string) => executeDpdpJob(jobId),
    onSuccess: () => {
      setAlertMessage(null);
      void queryClient.invalidateQueries({
        queryKey: ["enterprise-security", "dpdp-jobs"],
      });
    },
    onError: (err) => reportMutationError(err, "DPDP job execution failed."),
  });

  const runLegalBenchMutation = useMutation({
    mutationFn: () =>
      runLegalBenchEvaluation({ release_gate_threshold: 0.9 }),
    onSuccess: (report) => {
      setAlertMessage(null);
      setLegalBenchReport(report);
    },
    onError: (err) =>
      reportMutationError(err, "LegalBench evaluation run failed."),
  });

  const handleSaveIam = (e: FormEvent) => {
    e.preventDefault();
    savePolicyMutation.mutate();
  };

  const handleProvisionScim = (e: FormEvent) => {
    e.preventDefault();
    if (!scimNewEmail.includes("@")) return;
    provisionScimMutation.mutate();
  };

  const handleInitiateWall = (e: FormEvent) => {
    e.preventDefault();
    if (!wallIdInput.trim()) return;
    initiateWallMutation.mutate();
  };

  const handleCreateDpdp = (e: FormEvent) => {
    e.preventDefault();
    if (dpdpPrincipal.trim().length < 3) return;
    createDpdpMutation.mutate();
  };

  if (!canAdmin) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="You don't have access to enterprise security settings"
        description="Ask a workspace owner or admin for workspace:admin to manage SSO, SCIM, CMEK, DLP, and DPDP policies."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enterprise IAM & DPDP"
        description="Govern SAML 2.0 / OIDC SSO, SCIM 2.0 instant offboarding, dual-custodian owner-proof ethical walls, Mumbai Cloud KMS CMEK, outbound prompt DLP, India DPDP Act 2023 compliance, and the 6-suite CaseOps LegalBench harness."
      />

      {policyQuery.isError ? (
        <QueryErrorState
          error={policyQuery.error}
          title="Could not load enterprise security policy"
          onRetry={() => void policyQuery.refetch()}
        />
      ) : null}

      {alertMessage ? (
        <div
          role="alert"
          className="rounded-md border border-[var(--color-line)] px-4 py-3 text-sm text-[var(--color-warning-700)]"
        >
          {alertMessage}
        </div>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as ConsoleTab)}
      >
        <TabsList className="flex-wrap">
          <TabsTrigger
            value="sso-scim"
            onClick={() => setActiveTab("sso-scim")}
            data-testid="tab-sso-scim"
          >
            1. SAML 2.0 / OIDC &amp; SCIM 2.0
          </TabsTrigger>
          <TabsTrigger
            value="walls-reviews"
            onClick={() => setActiveTab("walls-reviews")}
            data-testid="tab-walls-reviews"
          >
            2. Owner-proof walls &amp; 10k access reviews
          </TabsTrigger>
          <TabsTrigger
            value="cmek-dlp-siem"
            onClick={() => setActiveTab("cmek-dlp-siem")}
            data-testid="tab-cmek-dlp-siem"
          >
            3. Cloud KMS CMEK, DLP &amp; SIEM
          </TabsTrigger>
          <TabsTrigger
            value="dpdp"
            onClick={() => setActiveTab("dpdp")}
            data-testid="tab-dpdp"
          >
            4. India DPDP Act 2023
          </TabsTrigger>
          <TabsTrigger
            value="legalbench"
            onClick={() => setActiveTab("legalbench")}
            data-testid="tab-legalbench"
          >
            5. CaseOps LegalBench
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: SAML 2.0 / OIDC SSO & SCIM 2.0 */}
        <TabsContent value="sso-scim" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card boxed>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Shield className="h-4 w-4" aria-hidden />
                  Enterprise SSO (SAML 2.0 / OIDC) configuration
                </CardTitle>
                <CardDescription>
                  SP Entity ID:{" "}
                  <code className="tabular-nums text-xs">
                    {policyQuery.data?.sp_entity_id ?? "Loading..."}
                  </code>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="space-y-3" onSubmit={handleSaveIam}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="iam-sso-protocol">SSO protocol</Label>
                      <select
                        id="iam-sso-protocol"
                        data-testid="iam-sso-protocol"
                        className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                        value={ssoProtocol}
                        onChange={(e) =>
                          setSsoProtocol(
                            e.target.value as "disabled" | "saml2" | "oidc",
                          )
                        }
                      >
                        <option value="disabled">Disabled</option>
                        <option value="saml2">SAML 2.0</option>
                        <option value="oidc">OpenID Connect (OIDC)</option>
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="iam-idp-provider">IdP provider</Label>
                      <Input
                        id="iam-idp-provider"
                        placeholder="okta / entra_id / google_workspace"
                        value={idpProvider}
                        onChange={(e) => setIdpProvider(e.target.value)}
                      />
                    </div>
                  </div>
                  {ssoProtocol === "oidc" ? (
                    <>
                      <div>
                        <Label htmlFor="iam-oidc-issuer">
                          OIDC issuer URL
                        </Label>
                        <Input
                          id="iam-oidc-issuer"
                          data-testid="iam-oidc-issuer"
                          placeholder="https://login.microsoftonline.com/tenant-id/v2.0"
                          value={oidcIssuerUrl}
                          onChange={(e) => setOidcIssuerUrl(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="iam-oidc-client-id">
                          OIDC client ID
                        </Label>
                        <Input
                          id="iam-oidc-client-id"
                          data-testid="iam-oidc-client-id"
                          placeholder="00000000-0000-0000-0000-000000000000"
                          value={oidcClientId}
                          onChange={(e) => setOidcClientId(e.target.value)}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <Label htmlFor="iam-idp-entity">
                          SAML IdP entity ID / issuer
                        </Label>
                        <Input
                          id="iam-idp-entity"
                          placeholder="https://idp.okta.com/exk123"
                          value={idpEntityId}
                          onChange={(e) => setIdpEntityId(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="iam-idp-sso-url">SAML IdP SSO URL</Label>
                        <Input
                          id="iam-idp-sso-url"
                          placeholder="https://corp.okta.com/app/caseops/sso/saml"
                          value={idpSsoUrl}
                          onChange={(e) => setIdpSsoUrl(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                  <div>
                    <Label htmlFor="iam-verified-domains">
                      Verified corporate domains (comma-separated)
                    </Label>
                    <Input
                      id="iam-verified-domains"
                      data-testid="iam-verified-domains"
                      placeholder="asterlegal.in, corp.in"
                      value={verifiedDomainsInput}
                      onChange={(e) => setVerifiedDomainsInput(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-wrap gap-4 pt-1 text-xs">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={enforceSsoOnly}
                        onChange={(e) => setEnforceSsoOnly(e.target.checked)}
                      />
                      Enforce SSO-only sign-in
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={scimEnabled}
                        onChange={(e) => setScimEnabled(e.target.checked)}
                      />
                      Enable SCIM 2.0 directory sync
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={savePolicyMutation.isPending}
                      data-testid="save-iam-policy-btn"
                    >
                      Save enterprise IAM policy
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => loadMetadataMutation.mutate()}
                      data-testid="preview-saml-metadata-btn"
                    >
                      <FileCode2 className="h-4 w-4" aria-hidden />
                      Preview SP metadata XML
                    </Button>
                  </div>
                </form>

                {metadataXmlPreview ? (
                  <pre
                    className="mt-3 max-h-40 overflow-auto rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 tabular-nums text-xs"
                    data-testid="saml-metadata-preview"
                  >
                    {metadataXmlPreview}
                  </pre>
                ) : null}

                <div className="mt-4 space-y-2 border-t border-[var(--color-line)] pt-4">
                  <Label htmlFor="saml-assertion-xml">
                    XXE-safe SAML 2.0 assertion validator
                  </Label>
                  <Textarea
                    id="saml-assertion-xml"
                    rows={3}
                    placeholder="Paste signed <saml:Assertion> XML to verify Audience, NotOnOrAfter & domain enforcement..."
                    value={samlTestXml}
                    onChange={(e) => setSamlTestXml(e.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!samlTestXml.trim()}
                    onClick={() => validateSamlMutation.mutate()}
                  >
                    Validate SAML assertion
                  </Button>
                  {samlValidationResult ? (
                    <div className="rounded bg-[var(--color-success-50)] p-2.5 text-xs text-[var(--color-success-700)]">
                      Verified {samlValidationResult.subject_email} (Issuer:{" "}
                      {samlValidationResult.issuer}) · XXE guard active
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card boxed>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <KeyRound className="h-4 w-4" aria-hidden />
                    SCIM 2.0 automated provisioning &amp; instant offboarding
                  </CardTitle>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => issueTokenMutation.mutate()}
                    data-testid="issue-scim-token-btn"
                  >
                    Rotate SCIM token
                  </Button>
                </div>
                <CardDescription>
                  SHA-256 hashed bearer token; plaintext is displayed once upon
                  issuance.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {issuedScimToken ? (
                  <div
                    className="rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] p-3 text-xs text-[var(--color-success-700)]"
                    data-testid="issued-scim-token-box"
                  >
                    <div className="font-semibold">
                      One-time SCIM 2.0 bearer token:
                    </div>
                    <code className="mt-1 block break-all tabular-nums font-bold">
                      {issuedScimToken.token}
                    </code>
                  </div>
                ) : null}

                <form
                  className="grid gap-2 sm:grid-cols-4"
                  onSubmit={handleProvisionScim}
                >
                  <Input
                    aria-label="SCIM user email"
                    placeholder="counsel@asterlegal.in"
                    value={scimNewEmail}
                    onChange={(e) => setScimNewEmail(e.target.value)}
                    data-testid="scim-email-input"
                  />
                  <Input
                    aria-label="SCIM full name"
                    placeholder="Full name"
                    value={scimNewName}
                    onChange={(e) => setScimNewName(e.target.value)}
                  />
                  <select
                    aria-label="SCIM role"
                    className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm"
                    value={scimNewRole}
                    onChange={(e) => setScimNewRole(e.target.value)}
                  >
                    <option value="member">{enumLabel("member")}</option>
                    <option value="partner">{enumLabel("partner")}</option>
                    <option value="admin">{enumLabel("admin")}</option>
                    <option value="paralegal">{enumLabel("paralegal")}</option>
                    <option value="viewer">{enumLabel("viewer")}</option>
                  </select>
                  <Button
                    type="submit"
                    size="sm"
                    data-testid="scim-provision-btn"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden />
                    Provision
                  </Button>
                </form>

                <div className="space-y-2">
                  {(scimUsersQuery.data?.Resources ?? []).map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between rounded border border-[var(--color-line)] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[var(--color-ink)]">
                          {u.displayName}
                        </span>{" "}
                        <span className="text-[var(--color-mute)]">
                          ({u.userName}) · {enumLabel(u.role)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={u.active ? "success" : "warning"}>
                          {u.active ? "Active" : "Suspended"}
                        </Badge>
                        {u.active ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setConfirmOffboardUser({
                                id: u.id,
                                displayName: u.displayName || u.userName,
                              })
                            }
                            data-testid={`scim-offboard-${u.id}`}
                          >
                            <UserMinus className="h-3.5 w-3.5" aria-hidden />
                            Offboard
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: DUAL-CUSTODIAN OWNER-PROOF WALLS & ACCESS REVIEWS */}
        <TabsContent value="walls-reviews" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card boxed>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4" aria-hidden />
                  Dual-custodian owner-proof ethical walls
                </CardTitle>
                <CardDescription>
                  Screens even Workspace Owners when two distinct admin/owner
                  custodians initiate and co-sign enforcement.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form className="space-y-3" onSubmit={handleInitiateWall}>
                  <div className="space-y-1">
                    <Label htmlFor="owner-proof-wall-search">
                      Find ethical wall (optional)
                    </Label>
                    <Input
                      id="owner-proof-wall-search"
                      data-testid="owner-proof-wall-search"
                      type="search"
                      placeholder="Filter by Matter code, member, or reason…"
                      value={wallSearch}
                      onChange={(e) => setWallSearch(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1 space-y-1">
                      <Label htmlFor="owner-proof-wall-id-input">
                        Ethical wall
                      </Label>
                      <select
                        id="owner-proof-wall-id-input"
                        data-testid="owner-proof-wall-id-input"
                        className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                        value={wallIdInput}
                        disabled={
                          (ethicalWallsDirectoryQuery.isPending ||
                            ethicalWallsDirectoryQuery.isError ||
                            directoryWalls.length === 0) &&
                          !wallIdInput
                        }
                        onChange={(e) => setWallIdInput(e.target.value)}
                      >
                        <option value="">
                          {ethicalWallsDirectoryQuery.isPending
                            ? "Loading ethical walls…"
                            : directoryWalls.length === 0
                              ? "No ethical walls found"
                              : "Select an ethical wall to initiate Owner-Proof lock…"}
                        </option>
                        {wallIdInput &&
                        !directoryWalls.some((w) => w.id === wallIdInput) ? (
                          <option value={wallIdInput}>{wallIdInput}</option>
                        ) : null}
                        {directoryWalls.map((w) => (
                          <option key={w.id} value={w.id}>
                            {`${w.matter_code} · ${w.excluded_full_name} (${enumLabel(w.excluded_role)}) — ${w.reason ?? "Ethical screen"}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!wallIdInput.trim() || initiateWallMutation.isPending}
                      data-testid="initiate-owner-proof-btn"
                    >
                      Initiate (Custodian 1)
                    </Button>
                  </div>
                </form>

                <div className="space-y-2">
                  {(ownerProofWallsQuery.data?.policies ?? []).map((pol) => (
                    <div
                      key={pol.id}
                      className="space-y-1.5 rounded-md border border-[var(--color-line)] p-3 text-xs"
                      data-testid={`owner-proof-policy-${pol.ethical_wall_id}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--color-ink)]">
                          Matter {pol.matter_code || pol.matter_id || "Scoped"}{" "}
                          · Screening {pol.excluded_email || "Subject"} (
                          {enumLabel(pol.excluded_role)})
                        </span>
                        <Badge
                          tone={
                            pol.approval_status === "active"
                              ? "success"
                              : "warning"
                          }
                        >
                          {enumLabel(pol.approval_status)}
                        </Badge>
                      </div>
                      <div className="text-[var(--color-mute)]">
                        Custodian 1: {pol.primary_custodian_name || "Assigned"}{" "}
                        · Custodian 2:{" "}
                        {pol.secondary_custodian_name || "Pending co-sign"}
                        {pol.second_approved_at
                          ? ` · Activated ${formatLegalDateTime(pol.second_approved_at)}`
                          : ""}
                      </div>
                      {pol.approval_status !== "active" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            cosignWallMutation.mutate(pol.ethical_wall_id)
                          }
                          data-testid={`cosign-wall-${pol.ethical_wall_id}`}
                        >
                          Co-sign &amp; activate (Custodian 2)
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card boxed>
              <CardHeader>
                <CardTitle className="text-base">
                  Enterprise access review feed (10,000+ seats)
                </CardTitle>
                <CardDescription>
                  Paginated access review across large workspaces with no 200-seat ceiling.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2">
                  {(cursorReviewsQuery.data?.members ?? []).map((m) => (
                    <div
                      key={m.membership_id}
                      className="flex items-center justify-between rounded border border-[var(--color-line)] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[var(--color-ink)]">
                          {m.full_name}
                        </span>{" "}
                        <span className="text-[var(--color-mute)]">
                          ({m.email}) · Joined {formatLegalDate(m.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="neutral">{enumLabel(m.role)}</Badge>
                        <Badge tone="brand">{m.active_grant_count} grants</Badge>
                        <Badge tone="warning">{m.active_wall_count} walls</Badge>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!reviewCursor}
                    onClick={() => setReviewCursor(null)}
                  >
                    First page
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!cursorReviewsQuery.data?.has_more}
                    onClick={() =>
                      setReviewCursor(
                        cursorReviewsQuery.data?.next_cursor ?? null,
                      )
                    }
                    data-testid="cursor-next-page-btn"
                  >
                    Next page
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 3: CLOUD KMS CMEK, OUTBOUND PROMPT DLP & SIEM */}
        <TabsContent value="cmek-dlp-siem" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card boxed>
              <CardHeader>
                <CardTitle className="text-base">
                  Cloud KMS CMEK / BYOK &amp; Mumbai residency attestation
                </CardTitle>
                <CardDescription>
                  AES-256-GCM envelope key wrap and unwrap verification with tenant binding.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label htmlFor="cmek-region-select">
                    Data residency region
                  </Label>
                  <select
                    id="cmek-region-select"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={residencyRegion}
                    onChange={(e) => setResidencyRegion(e.target.value)}
                  >
                    <option value="asia-south1">
                      asia-south1 (Mumbai, India — Primary Sovereign)
                    </option>
                    <option value="asia-south2">
                      asia-south2 (Delhi NCR, India)
                    </option>
                    <option value="eu-west1">eu-west1 (EU Sovereign)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="cmek-uri-input">Cloud KMS key URI</Label>
                  <Input
                    id="cmek-uri-input"
                    placeholder="gcp-kms://projects/firm/locations/asia-south1/keyRings/..."
                    value={kmsKeyUriInput}
                    onChange={(e) => setKmsKeyUriInput(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => verifyCmekMutation.mutate()}
                  data-testid="verify-cmek-btn"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden />
                  Verify AES-256-GCM CMEK envelope
                </Button>

                {cmekAttestation ? (
                  <div
                    className="space-y-1 rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] p-3 text-xs text-[var(--color-success-700)]"
                    data-testid="cmek-attestation-box"
                  >
                    <div className="font-semibold">
                      {cmekAttestation.algorithm} round-trip verified · Mumbai
                      residency:{" "}
                      {cmekAttestation.mumbai_residency_compliant
                        ? "Compliant (asia-south1)"
                        : cmekAttestation.data_residency_region}
                    </div>
                    <div className="tabular-nums">
                      Wrapped DEK SHA-256:{" "}
                      {cmekAttestation.wrapped_dek_sha256.slice(0, 24)}...
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card boxed>
              <CardHeader>
                <CardTitle className="text-base">
                  Outbound prompt DLP live scanner (PAN / Aadhaar / GSTIN / MNPI)
                </CardTitle>
                <CardDescription>
                  Deterministic linear-time scrubbing before external AI egress.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label htmlFor="dlp-mode-select">DLP enforcement action</Label>
                  <select
                    id="dlp-mode-select"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={dlpMode}
                    onChange={(e) =>
                      setDlpMode(e.target.value as "redact" | "block")
                    }
                  >
                    <option value="redact">Redact PII, secrets &amp; MNPI</option>
                    <option value="block">Block egress fail-closed</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="dlp-prompt-textarea">Test outbound prompt</Label>
                  <Textarea
                    id="dlp-prompt-textarea"
                    data-testid="dlp-prompt-textarea"
                    rows={3}
                    value={dlpSamplePrompt}
                    onChange={(e) => setDlpSamplePrompt(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => scanDlpMutation.mutate()}
                  data-testid="run-dlp-scan-btn"
                >
                  Scan &amp; scrub outbound prompt
                </Button>

                {dlpScanResult ? (
                  <div
                    className="space-y-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs"
                    data-testid="dlp-scan-result"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">
                        Action: {dlpScanResult.action_applied} · Findings:{" "}
                        {dlpScanResult.total_findings}
                      </span>
                      <Badge tone="warning">
                        Risk: {enumLabel(dlpScanResult.risk_level)}
                      </Badge>
                    </div>
                    <pre className="whitespace-pre-wrap rounded bg-white p-2 tabular-nums text-xs">
                      {dlpScanResult.redacted_prompt}
                    </pre>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>

          <Card boxed>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">
                  SIEM audit stream preview (Sentinel / Splunk / Datadog)
                </CardTitle>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    aria-pressed={siemFormat === "cef"}
                    variant={siemFormat === "cef" ? "selected" : "outline"}
                    onClick={() => setSiemFormat("cef")}
                  >
                    ArcSight CEF
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    aria-pressed={siemFormat === "json"}
                    variant={siemFormat === "json" ? "selected" : "outline"}
                    onClick={() => setSiemFormat("json")}
                  >
                    Structured JSON
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <pre
                className="max-h-52 overflow-auto rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 tabular-nums text-xs"
                data-testid="siem-preview-output"
              >
                {siemFormat === "cef"
                  ? (siemQuery.data?.cef_lines ?? []).join("\n") ||
                    "No audit events yet."
                  : JSON.stringify(siemQuery.data?.json_events ?? [], null, 2)}
              </pre>
              <div className="flex items-center justify-end border-t border-[var(--color-line)] pt-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={savePolicyMutation.isPending}
                  onClick={() => savePolicyMutation.mutate()}
                  data-testid="save-security-controls-btn"
                >
                  Save encryption, DLP &amp; SIEM policy
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: INDIA DPDP ACT 2023 DSAR & LEGAL-HOLD-AWARE RIGHT-TO-ERASURE */}
        <TabsContent value="dpdp" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <Card boxed className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="text-base">
                  New India DPDP Act 2023 compliance job
                </CardTitle>
                <CardDescription>
                  Right-to-erasure checks live legal holds first and blocks
                  fail-closed when preservation obligations apply.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="space-y-3" onSubmit={handleCreateDpdp}>
                  <div>
                    <Label htmlFor="dpdp-job-type">Statutory workflow</Label>
                    <select
                      id="dpdp-job-type"
                      data-testid="dpdp-job-type"
                      className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                      value={dpdpJobType}
                      onChange={(e) =>
                        setDpdpJobType(
                          e.target.value as "dsar_export" | "subject_erasure",
                        )
                      }
                    >
                      <option value="dsar_export">
                        Section 11 — Data Principal access &amp; export (DSAR)
                      </option>
                      <option value="subject_erasure">
                        Section 12(3) — Right-to-erasure (legal-hold gated)
                      </option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="dpdp-principal-input">
                      Data Principal email / identifier
                    </Label>
                    <Input
                      id="dpdp-principal-input"
                      data-testid="dpdp-principal-input"
                      placeholder="principal@clientcorp.in"
                      value={dpdpPrincipal}
                      onChange={(e) => setDpdpPrincipal(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="dpdp-reason-input">
                      Grievance / ticket reference
                    </Label>
                    <Input
                      id="dpdp-reason-input"
                      placeholder="DPDP-REQ-2026-104"
                      value={dpdpReason}
                      onChange={(e) => setDpdpReason(e.target.value)}
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={createDpdpMutation.isPending}
                    data-testid="create-dpdp-job-btn"
                  >
                    Register DPDP compliance job
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card boxed className="lg:col-span-7">
              <CardHeader>
                <CardTitle className="text-base">
                  DPDP compliance ledger &amp; cryptographic receipts
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(dpdpJobsQuery.data?.jobs ?? []).map((job) => (
                  <div
                    key={job.id}
                    className="space-y-2 rounded-md border border-[var(--color-line)] p-3.5 text-xs"
                    data-testid={`dpdp-job-${job.id}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[var(--color-ink)]">
                          {job.job_type === "dsar_export"
                            ? "DSAR export"
                            : "Right-to-erasure"}
                        </span>{" "}
                        · {job.data_principal_identifier}
                      </div>
                      <Badge
                        tone={
                          job.status === "completed"
                            ? "success"
                            : job.status === "blocked_by_legal_hold"
                              ? "warning"
                              : "brand"
                        }
                      >
                        {enumLabel(job.status)}
                      </Badge>
                    </div>

                    {job.blocking_hold_ids.length > 0 ? (
                      <div className="flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[var(--color-warning-700)]">
                        <ShieldAlert className="h-4 w-4" aria-hidden />
                        Blocked fail-closed by active legal hold(s):{" "}
                        {job.blocking_hold_ids.join(", ")}
                      </div>
                    ) : null}

                    {job.receipt_sha256 ? (
                      <div className="tabular-nums text-[var(--color-ink-2)]">
                        Receipt SHA-256: {job.receipt_sha256} · Executed{" "}
                        {formatLegalDateTime(job.executed_at)}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--color-mute)]">
                          Created {formatLegalDateTime(job.created_at)}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setConfirmDpdpJob({
                              id: job.id,
                              principal: job.data_principal_identifier,
                            })
                          }
                          data-testid={`execute-dpdp-${job.id}`}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                          Execute job
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 5: CASEOPS LEGALBENCH 6-SUITE SUBSTANTIVE EVALUATION CONSOLE */}
        <TabsContent value="legalbench" className="space-y-6">
          <Card boxed>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Scale className="h-5 w-5" aria-hidden />
                    CaseOps LegalBench continuous substantive evaluation harness
                  </CardTitle>
                  <CardDescription>
                    {legalBenchSuitesQuery.data?.suites.length ?? 6} lawyer-curated
                    benchmark suites ({legalBenchSuitesQuery.data?.total_golden_tasks ?? 31}{" "}
                    golden tasks) across India, UK, US &amp; Singapore common law ·
                    Release-gate threshold: 90.0% F1 &amp; rubric.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  onClick={() => runLegalBenchMutation.mutate()}
                  disabled={runLegalBenchMutation.isPending}
                  data-testid="run-legalbench-btn"
                >
                  <Play className="h-4 w-4" aria-hidden />
                  Run all 6 LegalBench suites
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {legalBenchReport ? (
                <div
                  className="space-y-4"
                  data-testid="legalbench-scorecard"
                >
                  <div className="grid gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 sm:grid-cols-5">
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Release gate
                      </div>
                      <div className="mt-1">
                        <Badge
                          tone={
                            legalBenchReport.release_gate_passed
                              ? "success"
                              : "warning"
                          }
                        >
                          {legalBenchReport.release_gate_passed ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                              GATE PASSED
                            </>
                          ) : (
                            "GATE FAILED"
                          )}
                        </Badge>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Aggregate F1
                      </div>
                      <div className="mt-0.5 text-xl font-bold text-[var(--color-ink)]">
                        {(legalBenchReport.aggregate_f1 * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Precision / recall
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
                        {(legalBenchReport.aggregate_precision * 100).toFixed(1)}%
                        {" / "}
                        {(legalBenchReport.aggregate_recall * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Rubric score
                      </div>
                      <div className="mt-0.5 text-xl font-bold text-[var(--color-ink)]">
                        {legalBenchReport.aggregate_rubric_score.toFixed(1)} / 100
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Tasks &amp; latency
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
                        {legalBenchReport.total_passed_tasks}/
                        {legalBenchReport.total_tasks} ·{" "}
                        {legalBenchReport.total_latency_ms} ms
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {legalBenchReport.suites.map((suite) => (
                      <div
                        key={suite.suite_id}
                        className="space-y-2 rounded-md border border-[var(--color-line)] p-4 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--color-ink)]">
                            {suite.suite_number}. {suite.title}
                          </span>
                          <Badge
                            tone={suite.suite_passed ? "success" : "warning"}
                          >
                            F1 {(suite.f1 * 100).toFixed(0)}%
                          </Badge>
                        </div>
                        <div className="text-[var(--color-mute)]">
                          Jurisdictions: {suite.jurisdictions.join(", ")} ·
                          Rubric {suite.rubric_score}/100 · {suite.passed_count}/
                          {suite.task_count} tasks ({suite.latency_ms} ms)
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {(legalBenchSuitesQuery.data?.suites ?? []).map((s) => (
                    <div
                      key={s.suite_id}
                      className="rounded-md border border-[var(--color-line)] p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--color-ink)]">
                          <Award
                            className="mr-1 inline h-3.5 w-3.5"
                            aria-hidden
                          />
                          {s.suite_number}. {s.title}
                        </span>
                        <Badge tone="brand">{s.task_count} tasks</Badge>
                      </div>
                      <p className="mt-1 text-[var(--color-mute)]">
                        {s.description}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmOffboardUser !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmOffboardUser(null);
        }}
        title={
          confirmOffboardUser
            ? `Offboard ${confirmOffboardUser.displayName}?`
            : "Offboard workspace member?"
        }
        description="Suspending this SCIM identity revokes active sessions and blocks workspace sign-in immediately."
        confirmLabel="Offboard member"
        pendingLabel="Offboarding…"
        errorFallback="SCIM deactivation failed."
        testId="confirm-scim-offboard-dialog"
        onConfirm={async () => {
          if (!confirmOffboardUser) return;
          await offboardScimMutation.mutateAsync(confirmOffboardUser.id);
          setConfirmOffboardUser(null);
        }}
      />

      <ConfirmDialog
        open={confirmDpdpJob !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDpdpJob(null);
        }}
        title={
          confirmDpdpJob
            ? `Execute DPDP job for ${confirmDpdpJob.principal}?`
            : "Execute DPDP compliance job?"
        }
        description="Runs the registered statutory Data Principal workflow after checking active Legal Holds and records a cryptographic SHA-256 receipt."
        confirmLabel="Execute DPDP job"
        pendingLabel="Executing…"
        errorFallback="DPDP job execution failed."
        testId="confirm-dpdp-execute-dialog"
        onConfirm={async () => {
          if (!confirmDpdpJob) return;
          await executeDpdpMutation.mutateAsync(confirmDpdpJob.id);
          setConfirmDpdpJob(null);
        }}
      />
    </div>
  );
}
