"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileSignature,
  FolderSync,
  Lock,
  PlugZap,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { codeLabel, enumLabel } from "@/lib/display-labels";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type ConnectorSyncPreviewResponse,
  type DmsCheckinResponse,
  type ESignHandoffResponse,
  checkinDocumentToDms,
  createESignHandoff,
  fetchEnterpriseConnectors,
  fetchGoogleWorkspaceExportMap,
  fetchOfficeAddinManifestXml,
  runEnterpriseConnectorSync,
  upsertEnterpriseConnector,
} from "@/lib/api/workflows-office-dms";
import { formatLegalDateTime } from "@/lib/dates";
import { saveBlob } from "@/lib/download";

const PROVIDER_CARDS: Array<{
  key: string;
  label: string;
  categoryLabel: string;
  defaultEndpoint: string;
}> = [
  {
    key: "m365_outlook",
    label: "Microsoft 365 Graph — Outlook & Exchange",
    categoryLabel: "Microsoft 365",
    defaultEndpoint: "https://graph.microsoft.com/v1.0/me/messages",
  },
  {
    key: "m365_onedrive",
    label: "Microsoft 365 Graph — OneDrive for Business",
    categoryLabel: "Microsoft 365",
    defaultEndpoint: "https://graph.microsoft.com/v1.0/me/drive",
  },
  {
    key: "m365_sharepoint",
    label: "Microsoft 365 Graph — SharePoint Matter Libraries",
    categoryLabel: "Microsoft 365",
    defaultEndpoint: "https://contoso.sharepoint.com/sites/legal-matters",
  },
  {
    key: "imanage_work",
    label: "iManage Work 10 Legal DMS",
    categoryLabel: "Legal DMS",
    defaultEndpoint: "https://cloudimanage.com/work/api/v2",
  },
  {
    key: "netdocuments",
    label: "NetDocuments Cloud Legal DMS",
    categoryLabel: "Legal DMS",
    defaultEndpoint: "https://api.eu.netdocuments.com/v1",
  },
  {
    key: "docusign",
    label: "DocuSign eSignature Enterprise",
    categoryLabel: "e-Signature",
    defaultEndpoint: "https://na4.docusign.net/restapi/v2.1",
  },
  {
    key: "aadhaar_esign",
    label: "Aadhaar eSign (CCA / IT Act Schedule II) & e-Stamp",
    categoryLabel: "India e-Signature",
    defaultEndpoint: "https://esign-esp.cca.gov.in/v2",
  },
];

export default function EnterpriseConnectorsAdminPage() {
  const queryClient = useQueryClient();

  // Connector editor state
  const [selectedProvider, setSelectedProvider] = useState<string>("imanage_work");
  const [displayName, setDisplayName] = useState<string>("iManage Work 10 Legal DMS");
  const [endpointUrl, setEndpointUrl] = useState<string>(
    "https://cloudimanage.com/work/api/v2",
  );
  const [tenantExternalId, setTenantExternalId] = useState<string>("FIRM-CABINET-IN-01");
  const [mirrorEthicalWalls, setMirrorEthicalWalls] = useState<boolean>(true);
  const [syncMatterId, setSyncMatterId] = useState<string>("");
  const [syncPreview, setSyncPreview] =
    useState<ConnectorSyncPreviewResponse | null>(null);

  // DMS check-in state
  const [dmsProvider, setDmsProvider] = useState<string>("imanage_work");
  const [dmsMatterId, setDmsMatterId] = useState<string>("");
  const [dmsDocTitle, setDmsDocTitle] = useState<string>(
    "Vendor MSA — CaseOps Redline v2",
  );
  const [dmsFilename, setDmsFilename] = useState<string>("Vendor_MSA_Redline.docx");
  const [dmsCheckinResult, setDmsCheckinResult] =
    useState<DmsCheckinResponse | null>(null);

  // eSign state
  const [esignProvider, setEsignProvider] = useState<"docusign" | "aadhaar_esign">(
    "aadhaar_esign",
  );
  const [esignTitle, setEsignTitle] = useState<string>(
    "Settlement & Non-Disclosure Agreement",
  );
  const [signerName, setSignerName] = useState<string>("Aarav Mehta");
  const [signerEmail, setSignerEmail] = useState<string>("aarav.mehta@client.example.in");
  const [signerVidLast4, setSignerVidLast4] = useState<string>("4829");
  const [estampState, setEstampState] = useState<string>("MH");
  const [esignResult, setEsignResult] = useState<ESignHandoffResponse | null>(null);

  const connectorsQuery = useQuery({
    queryKey: ["enterprise-connectors"],
    queryFn: () => fetchEnterpriseConnectors(),
  });

  const exportMapQuery = useQuery({
    queryKey: ["gdrive-export-map"],
    queryFn: () => fetchGoogleWorkspaceExportMap(),
  });

  const saveConnectorMutation = useMutation({
    mutationFn: () =>
      upsertEnterpriseConnector(selectedProvider, {
        display_name: displayName.trim(),
        status: "active",
        endpoint_url: endpointUrl.trim() || null,
        tenant_external_id: tenantExternalId.trim() || null,
        mirror_ethical_walls: mirrorEthicalWalls,
      }),
    onSuccess: (rec) => {
      toast.success(
        `Saved ${rec.display_name} (Ethical-Wall Mirroring: ${rec.mirror_ethical_walls ? "ON" : "OFF"})`,
      );
      queryClient.invalidateQueries({ queryKey: ["enterprise-connectors"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not save enterprise connector.")),
  });

  const syncMutation = useMutation({
    mutationFn: (providerKey: string) =>
      runEnterpriseConnectorSync(providerKey, {
        matter_id: syncMatterId.trim() || null,
      }),
    onSuccess: (preview) => {
      setSyncPreview(preview);
      toast.success(`Synced ${preview.provider_key} (${preview.workspace_target})`);
      queryClient.invalidateQueries({ queryKey: ["enterprise-connectors"] });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Connector sync preview failed.")),
  });

  const dmsCheckinMutation = useMutation({
    mutationFn: () =>
      checkinDocumentToDms(dmsProvider, {
        matter_id: dmsMatterId.trim(),
        document_title: dmsDocTitle.trim(),
        filename: dmsFilename.trim(),
        content_text_or_ooxml: "Redlined OOXML / DOCX legal agreement body.",
        version_comment: "Checked in from CaseOps Enterprise Hub",
      }),
    onSuccess: (res) => {
      setDmsCheckinResult(res);
      toast.success(
        `Checked in ${res.dms_document_number} v${res.version_number} (${res.checked_in_at_dmy})`,
      );
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "DMS document version check-in failed.")),
  });

  const esignMutation = useMutation({
    mutationFn: () =>
      createESignHandoff({
        provider_key: esignProvider,
        matter_id: syncMatterId.trim() || null,
        document_title: esignTitle.trim(),
        document_text: `Execution copy of ${esignTitle.trim()}`,
        estamp_state_code: estampState,
        signers: [
          {
            name: signerName.trim(),
            email: signerEmail.trim(),
            role_label: "Authorized Signatory",
            routing_order: 1,
            aadhaar_virtual_id_last4:
              esignProvider === "aadhaar_esign" ? signerVidLast4.trim() : null,
          },
        ],
      }),
    onSuccess: (res) => {
      setEsignResult(res);
      toast.success(`Created ${res.provider_key} envelope ${res.envelope_id}`);
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not create eSign ceremony handoff.")),
  });

  async function handleDownloadManifest() {
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://caseops.ai";
      const xml = await fetchOfficeAddinManifestXml(origin);
      saveBlob(
        new Blob([xml], { type: "application/xml" }),
        "caseops-office-addin-manifest.xml",
      );
      toast.success("Downloaded unified Word & Outlook manifest.xml");
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not download manifest.xml."));
    }
  }

  const configuredByKey = new Map(
    (connectorsQuery.data?.connectors ?? []).map((c) => [c.provider_key, c]),
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Workspace Administration"
        title="Enterprise DMS, Microsoft 365, eSign & Office Add-in Hub"
        description="Configure iManage Work, NetDocuments, Microsoft 365 SharePoint/OneDrive/Outlook with Ethical-Wall ACL Mirroring, DocuSign & Aadhaar eSign, Google Workspace Native Export, and centralized Word/Outlook Add-in deployment."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={handleDownloadManifest}
            data-testid="admin-download-manifest-btn"
          >
            <Download className="h-4 w-4" aria-hidden />
            Download Word &amp; Outlook manifest.xml
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle as="h2">Enterprise Connectors &amp; Ethical-Wall Mirroring</CardTitle>
            <CardDescription>
              Select a provider to configure endpoints and mirror CaseOps EthicalWall + MatterAccessGrant ACLs automatically.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {PROVIDER_CARDS.map((p) => {
                const existing = configuredByKey.get(p.key);
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => {
                      setSelectedProvider(p.key);
                      setDisplayName(existing?.display_name ?? p.label);
                      setEndpointUrl(existing?.endpoint_url ?? p.defaultEndpoint);
                      setTenantExternalId(
                        existing?.tenant_external_id ?? "FIRM-CABINET-IN-01",
                      );
                      setMirrorEthicalWalls(existing?.mirror_ethical_walls ?? true);
                    }}
                    className={`rounded-md border p-3 text-left transition ${
                      selectedProvider === p.key
                        ? "border-indigo-600 bg-indigo-50"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                    data-testid={`select-provider-${p.key}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {p.label}
                      </span>
                      <Badge tone={existing ? "success" : "neutral"}>
                        {enumLabel(existing ? existing.status : "not_configured")}
                      </Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                      <span>{p.categoryLabel}</span>
                      {existing?.last_synced_at && (
                        <span>
                          Synced {formatLegalDateTime(existing.last_synced_at)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="conn-display-name">Connector Display Name</Label>
                  <Input
                    id="conn-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="conn-tenant-id">
                    External Tenant / Cabinet / Library ID
                  </Label>
                  <Input
                    id="conn-tenant-id"
                    value={tenantExternalId}
                    onChange={(e) => setTenantExternalId(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="conn-endpoint">Provider API / Library Endpoint URL</Label>
                <Input
                  id="conn-endpoint"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={mirrorEthicalWalls}
                  onChange={(e) => setMirrorEthicalWalls(e.target.checked)}
                  data-testid="mirror-ethical-walls-toggle"
                />
                <Lock className="h-3.5 w-3.5 text-indigo-700" aria-hidden />
                Mirror CaseOps Ethical Walls &amp; MatterAccessGrants to external DMS / SharePoint ACLs
              </label>

              <div>
                <Label htmlFor="sync-matter-id">
                  Optional Matter ID for Ethical-Wall ACL Sync Test
                </Label>
                <Input
                  id="sync-matter-id"
                  placeholder="Enter Matter ID to compute live ethical-wall ACL digest..."
                  value={syncMatterId}
                  onChange={(e) => setSyncMatterId(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={saveConnectorMutation.isPending}
                  onClick={() => saveConnectorMutation.mutate()}
                  data-testid="save-connector-btn"
                >
                  <PlugZap className="h-4 w-4" aria-hidden />
                  Save Connector Configuration
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={syncMutation.isPending}
                  onClick={() => syncMutation.mutate(selectedProvider)}
                  data-testid="test-connector-sync-btn"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  Run Sync &amp; Ethical-Wall Preview
                </Button>
              </div>

              {syncPreview && (
                <div
                  className="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
                  data-testid="connector-sync-preview"
                >
                  <p className="font-semibold">
                    Synced Target: {syncPreview.workspace_target} ({syncPreview.provider_key})
                  </p>
                  {syncPreview.ethical_wall_acl && (
                    <p className="mt-1 font-mono">
                      ACL Policy SHA-256: {syncPreview.ethical_wall_acl.policy_digest_sha256.slice(0, 24)}...
                      (Excluded Memberships: {syncPreview.ethical_wall_acl.excluded_membership_ids.length})
                    </p>
                  )}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6 lg:col-span-5">
          <Card>
            <CardHeader>
              <CardTitle as="h2">DMS Document Version Check-In</CardTitle>
              <CardDescription>
                Check redlined `.docx` versions into iManage, NetDocuments, SharePoint, or OneDrive with mirrored ethical walls.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="dms-provider">Target DMS Provider</Label>
                <select
                  id="dms-provider"
                  value={dmsProvider}
                  onChange={(e) => setDmsProvider(e.target.value)}
                  className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                >
                  <option value="imanage_work">iManage Work 10</option>
                  <option value="netdocuments">NetDocuments</option>
                  <option value="m365_sharepoint">SharePoint Matter Library</option>
                  <option value="m365_onedrive">OneDrive for Business</option>
                </select>
              </div>
              <div>
                <Label htmlFor="dms-matter-id">Matter ID</Label>
                <Input
                  id="dms-matter-id"
                  placeholder="Required Matter ID"
                  value={dmsMatterId}
                  onChange={(e) => setDmsMatterId(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="dms-doc-title">Document Title</Label>
                  <Input
                    id="dms-doc-title"
                    value={dmsDocTitle}
                    onChange={(e) => setDmsDocTitle(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="dms-filename">Filename</Label>
                  <Input
                    id="dms-filename"
                    value={dmsFilename}
                    onChange={(e) => setDmsFilename(e.target.value)}
                  />
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={dmsCheckinMutation.isPending || !dmsMatterId.trim()}
                onClick={() => dmsCheckinMutation.mutate()}
                data-testid="dms-checkin-btn"
              >
                <UploadCloud className="h-4 w-4" aria-hidden />
                Check In New DMS Version
              </Button>
              {dmsCheckinResult && (
                <div
                  className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs"
                  data-testid="dms-checkin-result"
                >
                  <p className="font-semibold text-slate-900">
                    {dmsCheckinResult.dms_document_number} — Version v{dmsCheckinResult.version_number}
                  </p>
                  <p className="text-slate-600">
                    Checked in {dmsCheckinResult.checked_in_at_dmy} | Ethical Wall Mirrored:{" "}
                    {dmsCheckinResult.ethical_wall_acl_mirrored ? "Yes" : "No"}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2">DocuSign &amp; Aadhaar eSign Ceremony Handoff</CardTitle>
              <CardDescription>
                IT Act Schedule II Aadhaar eSign (masked 4-digit Virtual ID + State e-Stamp) and DocuSign Enterprise envelopes.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="esign-provider">eSign Provider</Label>
                  <select
                    id="esign-provider"
                    value={esignProvider}
                    onChange={(e) =>
                      setEsignProvider(e.target.value as "docusign" | "aadhaar_esign")
                    }
                    className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="aadhaar_esign">Aadhaar eSign + e-Stamp</option>
                    <option value="docusign">DocuSign Enterprise</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="estamp-state">e-Stamp State Code</Label>
                  <Input
                    id="estamp-state"
                    value={estampState}
                    onChange={(e) => setEstampState(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="esign-doc-title">Execution Document Title</Label>
                <Input
                  id="esign-doc-title"
                  value={esignTitle}
                  onChange={(e) => setEsignTitle(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="signer-name">Signatory Name</Label>
                  <Input
                    id="signer-name"
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="signer-email">Signatory Email</Label>
                  <Input
                    id="signer-email"
                    value={signerEmail}
                    onChange={(e) => setSignerEmail(e.target.value)}
                  />
                </div>
              </div>
              {esignProvider === "aadhaar_esign" && (
                <div>
                  <Label htmlFor="signer-vid">
                    Masked Aadhaar Virtual ID (Last 4 Digits Only — UIDAI Redacted)
                  </Label>
                  <Input
                    id="signer-vid"
                    maxLength={4}
                    value={signerVidLast4}
                    onChange={(e) => setSignerVidLast4(e.target.value)}
                  />
                </div>
              )}
              <Button
                type="button"
                size="sm"
                disabled={esignMutation.isPending}
                onClick={() => esignMutation.mutate()}
                data-testid="create-esign-btn"
              >
                <FileSignature className="h-4 w-4" aria-hidden />
                Create Signing Envelope Handoff
              </Button>
              {esignResult && (
                <div
                  className="rounded border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900"
                  data-testid="esign-handoff-result"
                >
                  <p className="flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    Envelope: {esignResult.envelope_id} ({esignResult.created_at_dmy})
                  </p>
                  <p className="mt-0.5 font-mono text-[11px]">
                    SHA-256: {esignResult.document_sha256.slice(0, 24)}...
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2" className="flex items-center gap-1.5 text-base">
                <FolderSync className="h-4 w-4" aria-hidden />
                Google Workspace Native MIME Export Table
              </CardTitle>
              <CardDescription>
                Native Google Docs, Sheets, and Slides automatically convert without HTTP 409 rejection.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {(exportMapQuery.data?.exports ?? []).map((item) => (
                <div
                  key={item.source_mime_type}
                  className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                >
                  <span className="font-mono text-slate-700">
                    {codeLabel(item.source_mime_type)}
                  </span>
                  <Badge tone="brand">
                    {item.target_format} ({item.file_extension})
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
