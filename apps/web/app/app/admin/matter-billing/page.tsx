"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Loader2, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { DocumentBrandingCard, documentBrandingKey } from "@/components/billing/DocumentBrandingCard";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { apiErrorMessage, apiFieldErrors } from "@/lib/api/config";
import {
  createMatterBillingProfile,
  createMatterBillingRate,
  fetchMatterBillingProfiles,
  fetchMatterInvoiceNumberPreview,
  updateMatterBillingProfile,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";

function rupeesToMinor(value: string): number {
  const parsed = Number(value || "0");
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

const profilesKey = ["admin", "matter-billing"] as const;
type ProfilesResponse = Awaited<ReturnType<typeof fetchMatterBillingProfiles>>;
type BillingMode = "hourly" | "fixed_fee" | "milestone" | "mixed";

// The server's BillingModeLiteral, in the same order; nothing else is offered.
const BILLING_MODES: ReadonlyArray<{ value: BillingMode; label: string }> = [
  { value: "hourly", label: "Hourly" },
  { value: "fixed_fee", label: "Fixed fee" },
  { value: "milestone", label: "Milestone" },
  { value: "mixed", label: "Mixed" },
];

// BUG-016: GST, tax rates, terms and billing mode were create-only, so a
// profile saved with GST off and 47-day terms could not be corrected here.
// Bounds mirror MatterBillingProfileUpdateRequest.
// Tax rates are typed as percentages ("9", "12.5") and stored as basis
// points, which is the unit the API and the invoice arithmetic use. A person
// filling in a GST rate thinks in per cent, not in hundredths of one.
const POLICY_LIMITS = {
  cgst_rate_bps: { label: "CGST (%)", max: 100, percent: true },
  sgst_rate_bps: { label: "SGST (%)", max: 100, percent: true },
  igst_rate_bps: { label: "IGST (%)", max: 100, percent: true },
  payment_terms_days: { label: "Payment terms (days)", max: 365, percent: false },
} as const;
type PolicyField = keyof typeof POLICY_LIMITS;

const percentFromBps = (bps: number): string => String(bps / 100);
const bpsFromPercent = (percent: string): number => Math.round(Number(percent.trim() || "0") * 100);

function policyValueError(field: PolicyField, value: string): string | null {
  const { label, max, percent } = POLICY_LIMITS[field];
  const typed = value.trim();
  if (percent) {
    if (!/^\d+(\.\d{1,2})?$/.test(typed)) {
      return `${label} must be a number with at most two decimals, such as 9 or 12.5.`;
    }
  } else if (!/^\d+$/.test(typed)) {
    return `${label} must be a whole number.`;
  }
  if (Number(typed) > max) return `${label} must be ${max} or less.`;
  return null;
}

export default function AdminMatterBillingPage() {
  const canAdmin = useCapability("workspace:admin");
  const queryClient = useQueryClient();
  const [name, setName] = useState("Default");
  const [firmLegalName, setFirmLegalName] = useState("");
  const [firmAddress, setFirmAddress] = useState("");
  const [firmGstin, setFirmGstin] = useState("");
  const [firmPan, setFirmPan] = useState("");
  const [prefix, setPrefix] = useState("INV");
  const [defaultRate, setDefaultRate] = useState("");
  const [sac, setSac] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [gstStateCode, setGstStateCode] = useState("");
  const [igstPercent, setIgstPercent] = useState("18");
  const [cgstPercent, setCgstPercent] = useState("9");
  const [sgstPercent, setSgstPercent] = useState("9");
  const [gstApplicable, setGstApplicable] = useState(true);
  const [paymentTermsDays, setPaymentTermsDays] = useState("30");
  const [billingMode, setBillingMode] = useState<BillingMode>("hourly");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [profileForRate, setProfileForRate] = useState("");
  const [rateScope, setRateScope] = useState<"default" | "role" | "practice_area">("default");
  const [rateValue, setRateValue] = useState("");
  const [ratePractice, setRatePractice] = useState("");
  const [rateRole, setRateRole] = useState("");
  const [profileReady, setProfileReady] = useState(false);
  const loadedProfile = useRef<ProfilesResponse["profiles"][number] | null>(null);

  const profilesQuery = useQuery({
    queryKey: profilesKey,
    queryFn: fetchMatterBillingProfiles,
    enabled: canAdmin,
  });
  const previewQuery = useQuery({
    queryKey: ["admin", "matter-billing", "invoice-preview"],
    queryFn: () => fetchMatterInvoiceNumberPreview(),
    enabled: canAdmin,
  });

  useEffect(() => {
    if (profileReady || !profilesQuery.isSuccess) return;
    const profile = profilesQuery.data.profiles.find((item) => item.is_default) ?? null;
    loadedProfile.current = profile;
    if (profile) {
      setName(profile.name);
      setFirmLegalName(profile.firm_legal_name ?? "");
      setFirmAddress(profile.firm_address ?? "");
      setFirmGstin(profile.firm_gstin ?? "");
      setFirmPan(profile.firm_pan ?? "");
      setPrefix(profile.invoice_prefix);
      setDefaultRate(profile.default_rate_minor_per_hour == null ? "" : String(profile.default_rate_minor_per_hour / 100));
      setSac(profile.default_sac_hsn ?? "");
      setPlaceOfSupply(profile.default_place_of_supply ?? "");
      setGstStateCode(profile.gstin_state_code ?? "");
      setIgstPercent(percentFromBps(profile.igst_rate_bps));
      setCgstPercent(percentFromBps(profile.cgst_rate_bps));
      setSgstPercent(percentFromBps(profile.sgst_rate_bps));
      setGstApplicable(profile.gst_applicable);
      setPaymentTermsDays(String(profile.payment_terms_days));
      setBillingMode(profile.billing_mode as BillingMode);
    }
    setProfileReady(true);
  }, [profileReady, profilesQuery.data, profilesQuery.isSuccess]);

  const buildProfilePayload = () => ({
    name,
    is_default: true,
    currency: "INR",
    firm_legal_name: firmLegalName,
    firm_address: firmAddress || null,
    firm_gstin: firmGstin || null,
    firm_pan: firmPan || null,
    default_place_of_supply: placeOfSupply || null,
    default_sac_hsn: sac || null,
    gst_applicable: gstApplicable,
    gstin_state_code: gstStateCode || null,
    cgst_rate_bps: bpsFromPercent(cgstPercent),
    sgst_rate_bps: bpsFromPercent(sgstPercent),
    igst_rate_bps: bpsFromPercent(igstPercent),
    tax_rate_bps: bpsFromPercent(igstPercent),
    invoice_prefix: prefix,
    next_invoice_sequence: 1,
    payment_terms_days: Number(paymentTermsDays),
    billing_mode: billingMode,
    default_rate_minor_per_hour: defaultRate ? rupeesToMinor(defaultRate) : null,
    expense_categories: ["court_fee", "filing_fee", "travel", "reimbursement"],
    retainer_adjustments_enabled: true,
  });
  const saveProfileMutation = useMutation({
    mutationFn: () => {
      if (!profileReady || !profilesQuery.isSuccess) {
        throw new Error("Load billing profiles before saving.");
      }
      const payload = buildProfilePayload();
      const existingProfile =
        profilesQuery.data?.profiles.find((profile) => profile.is_default) ??
        profilesQuery.data?.profiles.find(
          (profile) => profile.name.trim().toLowerCase() === name.trim().toLowerCase(),
      );
      if (existingProfile) {
        if (loadedProfile.current?.id !== existingProfile.id) {
          throw new Error("The default billing profile changed. Reload before saving.");
        }
        const editable = {
          name: payload.name, firm_legal_name: payload.firm_legal_name || null,
          firm_address: payload.firm_address, firm_gstin: payload.firm_gstin,
          firm_pan: payload.firm_pan, default_place_of_supply: payload.default_place_of_supply,
          default_sac_hsn: payload.default_sac_hsn, gstin_state_code: payload.gstin_state_code,
          invoice_prefix: payload.invoice_prefix, igst_rate_bps: payload.igst_rate_bps,
          default_rate_minor_per_hour: payload.default_rate_minor_per_hour,
          gst_applicable: payload.gst_applicable, cgst_rate_bps: payload.cgst_rate_bps,
          sgst_rate_bps: payload.sgst_rate_bps, payment_terms_days: payload.payment_terms_days,
          billing_mode: payload.billing_mode,
        };
        const baseline = loadedProfile.current;
        const updateBody = Object.fromEntries(Object.entries(editable).filter(
          ([key, value]) => value !== baseline[key as keyof typeof baseline],
        ));
        return updateMatterBillingProfile({
          profileId: existingProfile.id,
          body: updateBody,
        });
      }
      return createMatterBillingProfile(payload);
    },
    onSuccess: async (profile) => {
      loadedProfile.current = profile;
      setProfileForRate(profile.id);
      // A read started before this write must not replace the committed record.
      await queryClient.cancelQueries({ queryKey: profilesKey, exact: true });
      queryClient.setQueryData<ProfilesResponse>(profilesKey, (previous) => ({
        profiles: [
          ...(previous?.profiles ?? [])
            .filter((item) => item.id !== profile.id)
            .map((item) => profile.is_default ? { ...item, is_default: false } : item),
          profile,
        ],
      }));
      await queryClient.invalidateQueries({ queryKey: profilesKey, exact: true });
      await queryClient.invalidateQueries({
        queryKey: ["admin", "matter-billing", "invoice-preview"],
      });
      // ENH-001: the letterhead printed on invoices is read from this profile.
      await queryClient.invalidateQueries({ queryKey: documentBrandingKey, exact: true });
      toast.success("Matter billing profile saved.");
    },
    onError: (err) => {
      setFieldErrors(apiFieldErrors(err));
      toast.error(apiErrorMessage(err, "Could not save billing profile."));
    },
  });
  const saveProfile = () => {
    const values: Record<PolicyField, string> = {
      cgst_rate_bps: cgstPercent, sgst_rate_bps: sgstPercent, igst_rate_bps: igstPercent,
      payment_terms_days: paymentTermsDays,
    };
    const errors: Record<string, string> = {};
    for (const field of Object.keys(values) as PolicyField[]) {
      const error = policyValueError(field, values[field]);
      if (error) errors[field] = error;
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length === 0) saveProfileMutation.mutate();
  };
  const errorProps = (field: string) => fieldErrors[field]
    ? { "aria-invalid": true, "aria-describedby": `matter-billing-${field}-error` }
    : {};

  const addRateMutation = useMutation({
    mutationFn: () => {
      if (!profilesQuery.isSuccess || !profilesQuery.data.profiles.length) {
        throw new Error("Load a billing profile before adding a rate.");
      }
      return createMatterBillingRate({
        profileId: rateProfileId,
        body: {
          rate_scope: rateScope,
          amount_minor_per_hour: rupeesToMinor(rateValue),
          currency: "INR",
          practice_area: rateScope === "practice_area" ? ratePractice || null : null,
          role: rateScope === "role" ? rateRole || null : null,
        },
      });
    },
    onSuccess: async (rate) => {
      await queryClient.cancelQueries({ queryKey: profilesKey, exact: true });
      queryClient.setQueryData<ProfilesResponse>(profilesKey, (previous) => previous && ({
        profiles: previous.profiles.map((profile) =>
          profile.id === rate.billing_profile_id
            ? { ...profile, rates: [...profile.rates.filter((item) => item.id !== rate.id), rate] }
            : profile,
        ),
      }));
      await queryClient.invalidateQueries({ queryKey: profilesKey, exact: true });
      setRateValue("");
      toast.success("Rate rule added.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not add rate.")),
  });

  if (!canAdmin) {
    return (
      <EmptyState
        icon={CreditCard}
        title="Matter billing is admin-only"
        description="Ask a workspace admin to configure law-firm billing profiles and rates."
      />
    );
  }

  const profiles = profilesQuery.data?.profiles ?? [];
  // The single default profile is the only possible target; with several, the
  // user chooses (never the first by default). No profile: nothing to choose.
  const rateProfileId = profiles.some((profile) => profile.id === profileForRate)
    ? profileForRate
    : profiles.length === 1 ? profiles[0].id : "";

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Matter billing"
        description="Configure law-firm billing profiles, rate cards, GST invoice fields, and invoice numbering."
      />

      <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle>Billing profile</CardTitle>
            <CardDescription>
              Server-side invoice data uses this profile when a matter has no explicit profile.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset className="grid min-w-0 gap-3 md:grid-cols-2" disabled={!profileReady || !profilesQuery.isSuccess || saveProfileMutation.isPending || addRateMutation.isPending}>
            <Field label="Profile name">
              <Input value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            <Field label="Invoice prefix">
              <Input value={prefix} onChange={(event) => setPrefix(event.target.value)} />
            </Field>
            <Field label="Firm legal name">
              <Input value={firmLegalName} onChange={(event) => setFirmLegalName(event.target.value)} />
            </Field>
            <Field label="PAN">
              <Input value={firmPan} onChange={(event) => setFirmPan(event.target.value)} />
            </Field>
            <Field label="GSTIN">
              <Input value={firmGstin} onChange={(event) => setFirmGstin(event.target.value)} />
            </Field>
            <Field label="GST state code">
              <Input value={gstStateCode} onChange={(event) => setGstStateCode(event.target.value)} />
            </Field>
            <Field label="Place of supply">
              <Input value={placeOfSupply} onChange={(event) => setPlaceOfSupply(event.target.value)} />
            </Field>
            <Field label="Default SAC/HSN">
              <Input value={sac} onChange={(event) => setSac(event.target.value)} />
            </Field>
            <Field label="Default hourly rate INR">
              <Input value={defaultRate} inputMode="decimal" onChange={(event) => setDefaultRate(event.target.value)} />
            </Field>
            <label className="flex min-h-10 items-center gap-2 text-sm text-[var(--color-ink-2)] md:col-span-2">
              <input
                type="checkbox"
                checked={gstApplicable}
                onChange={(event) => setGstApplicable(event.target.checked)}
              />
              <span>GST applicable: charge CGST and SGST, or IGST, on invoices from this profile</span>
            </label>
            <Field label="Billing mode">
              <select
                className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
                value={billingMode}
                onChange={(event) => setBillingMode(event.target.value as BillingMode)}
              >
                {BILLING_MODES.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="CGST (%)" error={fieldErrors.cgst_rate_bps} errorId="matter-billing-cgst_rate_bps-error">
              <Input value={cgstPercent} inputMode="decimal" {...errorProps("cgst_rate_bps")} onChange={(event) => setCgstPercent(event.target.value)} />
            </Field>
            <Field label="SGST (%)" error={fieldErrors.sgst_rate_bps} errorId="matter-billing-sgst_rate_bps-error">
              <Input value={sgstPercent} inputMode="decimal" {...errorProps("sgst_rate_bps")} onChange={(event) => setSgstPercent(event.target.value)} />
            </Field>
            <Field label="IGST (%)" error={fieldErrors.igst_rate_bps} errorId="matter-billing-igst_rate_bps-error">
              <Input value={igstPercent} inputMode="decimal" {...errorProps("igst_rate_bps")} onChange={(event) => setIgstPercent(event.target.value)} />
            </Field>
            <Field label="Payment terms (days)" error={fieldErrors.payment_terms_days} errorId="matter-billing-payment_terms_days-error">
              <Input value={paymentTermsDays} inputMode="numeric" {...errorProps("payment_terms_days")} onChange={(event) => setPaymentTermsDays(event.target.value)} />
            </Field>
            <Field label="Firm address" className="md:col-span-2">
              <Input value={firmAddress} onChange={(event) => setFirmAddress(event.target.value)} />
            </Field>
            <div className="md:col-span-2">
              <Button
                type="button"
                onClick={saveProfile}
                disabled={!profileReady || !profilesQuery.isSuccess || saveProfileMutation.isPending || addRateMutation.isPending}
              >
                {saveProfileMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Save default profile
              </Button>
            </div>
            </fieldset>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Invoice number</CardTitle>
            <CardDescription>Preview is based on the default billing profile sequence.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border border-[var(--color-line)] px-3 py-2 font-mono text-sm">
              {previewQuery.data?.invoice_number ?? "INV-0001"}
            </div>
            <div className="text-sm text-[var(--color-mute)]">
              Next sequence: {previewQuery.data?.next_invoice_sequence ?? 1}
            </div>
          </CardContent>
        </Card>
      </section>

      <DocumentBrandingCard enabled={canAdmin} />

      <Card>
        <CardHeader>
          <CardTitle>Rate rules</CardTitle>
          <CardDescription>Resolution order is user, role, practice area, then default.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
          <Field label="Profile">
            <select
              className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={rateProfileId}
              disabled={!profiles.length}
              aria-describedby={profiles.length ? undefined : "matter-billing-rate-profile-reason"}
              onChange={(event) => setProfileForRate(event.target.value)}
            >
              {profiles.length === 1 ? null : (
                <option value="" disabled>{profiles.length ? "Select a profile" : "No billing profile yet"}</option>
              )}
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Scope">
            <select
              className="h-10 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={rateScope}
              onChange={(event) => setRateScope(event.target.value as typeof rateScope)}
            >
              <option value="default">Default</option>
              <option value="role">Role</option>
              <option value="practice_area">Practice area</option>
            </select>
          </Field>
          <Field label={rateScope === "role" ? "Role" : rateScope === "practice_area" ? "Practice area" : "Qualifier"}>
            <Input
              value={rateScope === "role" ? rateRole : ratePractice}
              disabled={rateScope === "default"}
              onChange={(event) =>
                rateScope === "role"
                  ? setRateRole(event.target.value)
                  : setRatePractice(event.target.value)
              }
            />
          </Field>
          <Field label="Rate INR/hr">
            <Input value={rateValue} inputMode="decimal" onChange={(event) => setRateValue(event.target.value)} />
          </Field>
          <Button
            type="button"
            onClick={() => addRateMutation.mutate()}
            disabled={!profilesQuery.isSuccess || !rateProfileId || saveProfileMutation.isPending || addRateMutation.isPending || !rateValue}
          >
            Add rate
          </Button>
          {profilesQuery.isSuccess && !profiles.length ? (
            <p id="matter-billing-rate-profile-reason" className="text-xs text-[var(--color-mute)] md:col-span-4">
              Rates belong to a billing profile. Save the default profile above first.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured profiles</CardTitle>
        </CardHeader>
        <CardContent>
          {profilesQuery.isPending ? (
            <p role="status">Loading billing profiles...</p>
          ) : profilesQuery.isError ? (
            <div role="alert" className="space-y-2">
              <p>{apiErrorMessage(profilesQuery.error, "Could not load billing profiles.")}</p>
              <Button type="button" onClick={() => void profilesQuery.refetch()} disabled={profilesQuery.isFetching}>
                Retry loading profiles
              </Button>
            </div>
          ) : profiles.length === 0 ? (
            <EmptyState icon={CreditCard} title="No billing profiles" description="Create the default profile to enable server-side invoice fields." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-left text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    <th className="px-3 py-2">Profile</th>
                    <th className="px-3 py-2">Firm GSTIN</th>
                    <th className="px-3 py-2">SAC/HSN</th>
                    <th className="px-3 py-2">Rates</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((profile) => (
                    <tr key={profile.id} className="border-b border-[var(--color-line-2)]">
                      <td className="px-3 py-2 font-medium">
                        {profile.name} {profile.is_default ? "(default)" : ""}
                      </td>
                      <td className="px-3 py-2">{profile.firm_gstin ?? "Not available"}</td>
                      <td className="px-3 py-2">{profile.default_sac_hsn ?? "Not available"}</td>
                      <td className="px-3 py-2">{profile.rates.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({
  label,
  children,
  className,
  error,
  errorId,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  error?: string;
  errorId?: string;
}) {
  // The error sits outside the label so it describes the control
  // (aria-describedby) without becoming part of its name.
  return (
    <div className={className ? `flex flex-col gap-1.5 ${className}` : "flex flex-col gap-1.5"}>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-[var(--color-ink-2)]">{label}</span>
        {children}
      </label>
      {error ? (
        <span id={errorId} className="text-xs text-[var(--color-danger)]">
          {error}
        </span>
      ) : null}
    </div>
  );
}
