"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { DocumentBrandingCard, documentBrandingKey } from "@/components/billing/DocumentBrandingCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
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
import {
  deleteMatterBillingRate,
  updateMatterBillingRate,
} from "@/lib/api/matter-billing-rates";
import { formatMoneyMinor } from "@/lib/billing-format";
import { useCapability } from "@/lib/capabilities";
import {
  addressTextError,
  invoicePrefixError,
  meaningfulTextError,
  sacHsnError,
} from "@/lib/field-validation";
import {
  compactTaxIdentifier,
  GSTIN_STATE_CODES,
  gstinError,
  panError,
} from "@/lib/tax-identifiers";

function rupeesToMinor(value: string): number {
  const parsed = Number(value || "0");
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

const profilesKey = ["admin", "matter-billing"] as const;
type ProfilesResponse = Awaited<ReturnType<typeof fetchMatterBillingProfiles>>;
type ProfileItem = ProfilesResponse["profiles"][number];
type RateItem = ProfileItem["rates"][number];
type BillingMode = "hourly" | "fixed_fee" | "milestone" | "mixed";
type EditableRateScope = "default" | "role" | "practice_area";

// The server's BillingModeLiteral, in the same order; nothing else is offered.
const BILLING_MODES: ReadonlyArray<{ value: BillingMode; label: string }> = [
  { value: "hourly", label: "Hourly" },
  { value: "fixed_fee", label: "Fixed fee" },
  { value: "milestone", label: "Milestone" },
  { value: "mixed", label: "Mixed" },
];

// Statutory Indian GST Places of Supply matching services/matter_billing.py.
const INDIAN_GST_PLACES_OF_SUPPLY: ReadonlyArray<{ code: string; name: string }> = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
  { code: "99", name: "Centre Jurisdiction" },
];

const PLACE_ALIAS_TO_CANONICAL: Record<string, string> = {
  "new delhi": "Delhi",
  "nct of delhi": "Delhi",
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
};

function normalisePlaceOfSupplyOption(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim();
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  if (PLACE_ALIAS_TO_CANONICAL[lower]) return PLACE_ALIAS_TO_CANONICAL[lower];
  const byName = INDIAN_GST_PLACES_OF_SUPPLY.find(
    (entry) => entry.name.toLowerCase() === lower || entry.code === cleaned,
  );
  return byName ? byName.name : cleaned;
}

function isValidPlaceOfSupply(value: string): boolean {
  const cleaned = value.trim();
  if (!cleaned) return true;
  const lower = cleaned.toLowerCase();
  if (PLACE_ALIAS_TO_CANONICAL[lower]) return true;
  return INDIAN_GST_PLACES_OF_SUPPLY.some(
    (entry) => entry.name.toLowerCase() === lower || entry.code === cleaned,
  );
}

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

function hourlyRateError(value: string, label: string, required: boolean): string | null {
  const typed = value.trim();
  if (!typed) return required ? `${label} is required.` : null;
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) {
    return `${label} must be a non-negative number with at most two decimals.`;
  }
  return null;
}

function gstStateCodeError(stateCode: string, gstin: string): string | null {
  const cleaned = stateCode.trim();
  if (!cleaned) return null;
  if (!GSTIN_STATE_CODES.includes(cleaned)) {
    return "The GST state code must be a valid two-digit GST state code (01 to 38, 97 or 99).";
  }
  const compactGstin = compactTaxIdentifier(gstin);
  if (compactGstin && gstinError(compactGstin) === null && compactGstin.slice(0, 2) !== cleaned) {
    return "GST state code must match the first two digits of the GSTIN.";
  }
  return null;
}

function rateScopeLabel(scope: string): string {
  if (scope === "default") return "Default";
  if (scope === "role") return "Role";
  if (scope === "practice_area") return "Practice Area";
  if (scope === "user") return "User";
  return scope;
}

function rateQualifierLabel(rate: RateItem): string {
  if (rate.rate_scope === "role") return rate.role?.trim() || "—";
  if (rate.rate_scope === "practice_area") return rate.practice_area?.trim() || "—";
  if (rate.rate_scope === "user") return rate.membership_id || "—";
  return "All matters & roles";
}

function validateRateFields(input: {
  scope: EditableRateScope | "user";
  role: string;
  practiceArea: string;
  rateValue: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const amountErr = hourlyRateError(input.rateValue, "Rate INR/hr", true);
  if (amountErr) errors.amount_minor_per_hour = amountErr;
  if (input.scope === "role") {
    const roleErr = meaningfulTextError(input.role, "Role", {
      required: true,
      minLength: 2,
      maxLength: 32,
    });
    if (roleErr) errors.role = roleErr;
  }
  if (input.scope === "practice_area") {
    const paErr = meaningfulTextError(input.practiceArea, "Practice area", {
      required: true,
      minLength: 2,
      maxLength: 120,
    });
    if (paErr) errors.practice_area = paErr;
  }
  return errors;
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
  const [rateScope, setRateScope] = useState<EditableRateScope>("default");
  const [rateValue, setRateValue] = useState("");
  const [ratePractice, setRatePractice] = useState("");
  const [rateRole, setRateRole] = useState("");
  const [rateErrors, setRateErrors] = useState<Record<string, string>>({});
  const [editingRate, setEditingRate] = useState<{
    profileId: string;
    profileName: string;
    rate: RateItem;
  } | null>(null);
  const [editRateScope, setEditRateScope] = useState<EditableRateScope | "user">("default");
  const [editRateMembershipId, setEditRateMembershipId] = useState<string | null>(null);
  const [editRateRole, setEditRateRole] = useState("");
  const [editRatePractice, setEditRatePractice] = useState("");
  const [editRateValue, setEditRateValue] = useState("");
  const [editRateErrors, setEditRateErrors] = useState<Record<string, string>>({});
  const [deletingRate, setDeletingRate] = useState<{
    profileId: string;
    profileName: string;
    rate: RateItem;
  } | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const loadedProfile = useRef<ProfileItem | null>(null);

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
      setDefaultRate(
        profile.default_rate_minor_per_hour == null
          ? ""
          : String(profile.default_rate_minor_per_hour / 100),
      );
      setSac(profile.default_sac_hsn ?? "");
      setPlaceOfSupply(normalisePlaceOfSupplyOption(profile.default_place_of_supply));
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

  const clearFieldError = (field: string) => {
    if (!fieldErrors[field]) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const buildProfilePayload = () => {
    const compactGstin = compactTaxIdentifier(firmGstin);
    const compactPan = compactTaxIdentifier(firmPan);
    return {
      name: name.trim(),
      is_default: true,
      currency: "INR",
      firm_legal_name: firmLegalName.trim(),
      firm_address: firmAddress.trim() || null,
      firm_gstin: compactGstin || null,
      firm_pan: compactPan || null,
      default_place_of_supply: placeOfSupply.trim() || null,
      default_sac_hsn: sac.trim() || null,
      gst_applicable: gstApplicable,
      gstin_state_code: gstStateCode.trim() || null,
      cgst_rate_bps: bpsFromPercent(cgstPercent),
      sgst_rate_bps: bpsFromPercent(sgstPercent),
      igst_rate_bps: bpsFromPercent(igstPercent),
      tax_rate_bps: bpsFromPercent(igstPercent),
      invoice_prefix: prefix.trim().toUpperCase(),
      next_invoice_sequence: 1,
      payment_terms_days: Number(paymentTermsDays),
      billing_mode: billingMode,
      default_rate_minor_per_hour: defaultRate.trim() ? rupeesToMinor(defaultRate) : null,
      expense_categories: ["court_fee", "filing_fee", "travel", "reimbursement"],
      retainer_adjustments_enabled: true,
    };
  };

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
          name: payload.name,
          firm_legal_name: payload.firm_legal_name || null,
          firm_address: payload.firm_address,
          firm_gstin: payload.firm_gstin,
          firm_pan: payload.firm_pan,
          default_place_of_supply: payload.default_place_of_supply,
          default_sac_hsn: payload.default_sac_hsn,
          gstin_state_code: payload.gstin_state_code,
          invoice_prefix: payload.invoice_prefix,
          igst_rate_bps: payload.igst_rate_bps,
          default_rate_minor_per_hour: payload.default_rate_minor_per_hour,
          gst_applicable: payload.gst_applicable,
          cgst_rate_bps: payload.cgst_rate_bps,
          sgst_rate_bps: payload.sgst_rate_bps,
          payment_terms_days: payload.payment_terms_days,
          billing_mode: payload.billing_mode,
        };
        const baseline = loadedProfile.current;
        const updateBody = Object.fromEntries(
          Object.entries(editable).filter(
            ([key, value]) => value !== baseline[key as keyof typeof baseline],
          ),
        );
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
            .map((item) => (profile.is_default ? { ...item, is_default: false } : item)),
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

  const validateProfileForm = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    const nameErr = meaningfulTextError(name, "Profile name", {
      required: true,
      minLength: 2,
      maxLength: 160,
    });
    if (nameErr) errors.name = nameErr;

    const prefixErr = invoicePrefixError(prefix);
    if (prefixErr) errors.invoice_prefix = prefixErr;

    const legalNameErr = meaningfulTextError(firmLegalName, "Firm legal name", {
      required: false,
      minLength: 2,
      maxLength: 255,
    });
    if (legalNameErr) errors.firm_legal_name = legalNameErr;

    const gstinErr = gstinError(firmGstin);
    if (gstinErr) errors.firm_gstin = gstinErr;

    const panErr = panError(firmPan, firmGstin);
    if (panErr) errors.firm_pan = panErr;

    const stateCodeErr = gstStateCodeError(gstStateCode, firmGstin);
    if (stateCodeErr) errors.gstin_state_code = stateCodeErr;

    if (placeOfSupply.trim() && !isValidPlaceOfSupply(placeOfSupply)) {
      errors.default_place_of_supply =
        "Select a valid Indian state or Union Territory for Place of Supply.";
    }

    const sacErr = sacHsnError(sac);
    if (sacErr) errors.default_sac_hsn = sacErr;

    const rateErr = hourlyRateError(defaultRate, "Default hourly rate INR", false);
    if (rateErr) errors.default_rate_minor_per_hour = rateErr;

    if (!BILLING_MODES.some((item) => item.value === billingMode)) {
      errors.billing_mode = "Select a valid billing mode.";
    }

    const policyValues: Record<PolicyField, string> = {
      cgst_rate_bps: cgstPercent,
      sgst_rate_bps: sgstPercent,
      igst_rate_bps: igstPercent,
      payment_terms_days: paymentTermsDays,
    };
    for (const field of Object.keys(policyValues) as PolicyField[]) {
      const error = policyValueError(field, policyValues[field]);
      if (error) errors[field] = error;
    }

    const addrErr = addressTextError(firmAddress, "Firm address", {
      required: false,
      maxLength: 4000,
    });
    if (addrErr) errors.firm_address = addrErr;

    return errors;
  };

  const saveProfile = () => {
    const errors = validateProfileForm();
    setFieldErrors(errors);
    if (Object.keys(errors).length === 0) saveProfileMutation.mutate();
  };

  const errorProps = (field: string) =>
    fieldErrors[field]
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
          practice_area: rateScope === "practice_area" ? ratePractice.trim() || null : null,
          role: rateScope === "role" ? rateRole.trim() || null : null,
        },
      });
    },
    onSuccess: async (rate) => {
      await queryClient.cancelQueries({ queryKey: profilesKey, exact: true });
      queryClient.setQueryData<ProfilesResponse>(profilesKey, (previous) =>
        previous && {
          profiles: previous.profiles.map((profile) =>
            profile.id === rate.billing_profile_id
              ? {
                  ...profile,
                  rates: [...profile.rates.filter((item) => item.id !== rate.id), rate],
                }
              : profile,
          ),
        },
      );
      await queryClient.invalidateQueries({ queryKey: profilesKey, exact: true });
      setRateValue("");
      setRateRole("");
      setRatePractice("");
      setRateErrors({});
      toast.success("Rate rule added.");
    },
    onError: (err) => {
      setRateErrors(apiFieldErrors(err));
      toast.error(apiErrorMessage(err, "Could not add rate."));
    },
  });

  const submitAddRate = () => {
    const errors = validateRateFields({
      scope: rateScope,
      role: rateRole,
      practiceArea: ratePractice,
      rateValue,
    });
    setRateErrors(errors);
    if (Object.keys(errors).length === 0) {
      addRateMutation.mutate();
    }
  };

  const updateRateMutation = useMutation({
    mutationFn: (input: {
      profileId: string;
      rateId: string;
      scope: EditableRateScope | "user";
      membershipId: string | null;
      role: string;
      practiceArea: string;
      rateValue: string;
    }) =>
      updateMatterBillingRate({
        profileId: input.profileId,
        rateId: input.rateId,
        body: {
          rate_scope: input.scope,
          ...(input.scope === "user" ? { membership_id: input.membershipId } : {}),
          role: input.scope === "role" ? input.role.trim() : null,
          practice_area: input.scope === "practice_area" ? input.practiceArea.trim() : null,
          amount_minor_per_hour: rupeesToMinor(input.rateValue),
        },
      }),
    onSuccess: async (updated) => {
      await queryClient.cancelQueries({ queryKey: profilesKey, exact: true });
      queryClient.setQueryData<ProfilesResponse>(profilesKey, (previous) =>
        previous && {
          profiles: previous.profiles.map((profile) =>
            profile.id === updated.billing_profile_id
              ? {
                  ...profile,
                  rates: profile.rates.map((item) => (item.id === updated.id ? updated : item)),
                }
              : profile,
          ),
        },
      );
      await queryClient.invalidateQueries({ queryKey: profilesKey, exact: true });
      setEditingRate(null);
      setEditRateErrors({});
      toast.success("Rate rule updated.");
    },
    onError: (err) => {
      setEditRateErrors(apiFieldErrors(err));
      toast.error(apiErrorMessage(err, "Could not update rate rule."));
    },
  });

  const openEditRate = (profile: ProfileItem, rate: RateItem) => {
    const scope: EditableRateScope | "user" =
      rate.rate_scope === "role" ||
      rate.rate_scope === "practice_area" ||
      rate.rate_scope === "user"
        ? rate.rate_scope
        : "default";
    setEditingRate({ profileId: profile.id, profileName: profile.name, rate });
    setEditRateScope(scope);
    setEditRateMembershipId(rate.membership_id ?? null);
    setEditRateRole(rate.role ?? "");
    setEditRatePractice(rate.practice_area ?? "");
    setEditRateValue(String(rate.amount_minor_per_hour / 100));
    setEditRateErrors({});
  };

  const submitEditRate = () => {
    if (!editingRate) return;
    const errors = validateRateFields({
      scope: editRateScope,
      role: editRateRole,
      practiceArea: editRatePractice,
      rateValue: editRateValue,
    });
    setEditRateErrors(errors);
    if (Object.keys(errors).length === 0) {
      updateRateMutation.mutate({
        profileId: editingRate.profileId,
        rateId: editingRate.rate.id,
        scope: editRateScope,
        membershipId: editRateMembershipId,
        role: editRateRole,
        practiceArea: editRatePractice,
        rateValue: editRateValue,
      });
    }
  };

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
    : profiles.length === 1
      ? profiles[0].id
      : "";

  const formBusy =
    !profileReady ||
    !profilesQuery.isSuccess ||
    saveProfileMutation.isPending ||
    addRateMutation.isPending;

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
            <fieldset className="grid min-w-0 gap-3 md:grid-cols-2" disabled={formBusy}>
              <Field
                label="Profile name"
                error={fieldErrors.name}
                errorId="matter-billing-name-error"
              >
                <Input
                  value={name}
                  {...errorProps("name")}
                  onChange={(event) => {
                    setName(event.target.value);
                    clearFieldError("name");
                  }}
                />
              </Field>
              <Field
                label="Invoice prefix"
                error={fieldErrors.invoice_prefix}
                errorId="matter-billing-invoice_prefix-error"
              >
                <Input
                  value={prefix}
                  {...errorProps("invoice_prefix")}
                  onChange={(event) => {
                    setPrefix(event.target.value);
                    clearFieldError("invoice_prefix");
                  }}
                />
              </Field>
              <Field
                label="Firm legal name"
                error={fieldErrors.firm_legal_name}
                errorId="matter-billing-firm_legal_name-error"
              >
                <Input
                  value={firmLegalName}
                  {...errorProps("firm_legal_name")}
                  onChange={(event) => {
                    setFirmLegalName(event.target.value);
                    clearFieldError("firm_legal_name");
                  }}
                />
              </Field>
              <Field
                label="PAN"
                error={fieldErrors.firm_pan}
                errorId="matter-billing-firm_pan-error"
              >
                <Input
                  value={firmPan}
                  placeholder="AAAFK1234Q"
                  {...errorProps("firm_pan")}
                  onChange={(event) => {
                    setFirmPan(event.target.value);
                    clearFieldError("firm_pan");
                  }}
                />
              </Field>
              <Field
                label="GSTIN"
                error={fieldErrors.firm_gstin}
                errorId="matter-billing-firm_gstin-error"
              >
                <Input
                  value={firmGstin}
                  placeholder="07AAAFK1234Q1Z2"
                  {...errorProps("firm_gstin")}
                  onChange={(event) => {
                    setFirmGstin(event.target.value);
                    clearFieldError("firm_gstin");
                    clearFieldError("firm_pan");
                    clearFieldError("gstin_state_code");
                  }}
                />
              </Field>
              <Field
                label="GST state code"
                error={fieldErrors.gstin_state_code}
                errorId="matter-billing-gstin_state_code-error"
              >
                <Input
                  value={gstStateCode}
                  placeholder="07"
                  inputMode="numeric"
                  maxLength={2}
                  {...errorProps("gstin_state_code")}
                  onChange={(event) => {
                    setGstStateCode(event.target.value);
                    clearFieldError("gstin_state_code");
                  }}
                />
              </Field>
              <Field
                label="Place of supply"
                error={fieldErrors.default_place_of_supply}
                errorId="matter-billing-default_place_of_supply-error"
              >
                <select
                  className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
                  value={placeOfSupply}
                  {...errorProps("default_place_of_supply")}
                  onChange={(event) => {
                    setPlaceOfSupply(event.target.value);
                    clearFieldError("default_place_of_supply");
                  }}
                >
                  <option value="">Select state / UT</option>
                  {INDIAN_GST_PLACES_OF_SUPPLY.map((entry) => (
                    <option key={entry.code} value={entry.name}>
                      {entry.code} — {entry.name}
                    </option>
                  ))}
                  {placeOfSupply && !isValidPlaceOfSupply(placeOfSupply) ? (
                    <option value={placeOfSupply}>{placeOfSupply}</option>
                  ) : null}
                </select>
              </Field>
              <Field
                label="Default SAC/HSN"
                error={fieldErrors.default_sac_hsn}
                errorId="matter-billing-default_sac_hsn-error"
              >
                <Input
                  value={sac}
                  placeholder="998211"
                  inputMode="numeric"
                  {...errorProps("default_sac_hsn")}
                  onChange={(event) => {
                    setSac(event.target.value);
                    clearFieldError("default_sac_hsn");
                  }}
                />
              </Field>
              <Field
                label="Default hourly rate INR"
                error={fieldErrors.default_rate_minor_per_hour}
                errorId="matter-billing-default_rate_minor_per_hour-error"
              >
                <Input
                  value={defaultRate}
                  inputMode="decimal"
                  {...errorProps("default_rate_minor_per_hour")}
                  onChange={(event) => {
                    setDefaultRate(event.target.value);
                    clearFieldError("default_rate_minor_per_hour");
                  }}
                />
              </Field>
              <label className="flex min-h-10 items-center gap-2 text-sm text-[var(--color-ink-2)] md:col-span-2">
                <input
                  type="checkbox"
                  checked={gstApplicable}
                  onChange={(event) => setGstApplicable(event.target.checked)}
                />
                <span>
                  GST applicable: charge CGST and SGST, or IGST, on invoices from this profile
                </span>
              </label>
              <Field
                label="Billing mode"
                error={fieldErrors.billing_mode}
                errorId="matter-billing-billing_mode-error"
              >
                <select
                  className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
                  value={billingMode}
                  {...errorProps("billing_mode")}
                  onChange={(event) => {
                    setBillingMode(event.target.value as BillingMode);
                    clearFieldError("billing_mode");
                  }}
                >
                  {BILLING_MODES.map((mode) => (
                    <option key={mode.value} value={mode.value}>
                      {mode.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="CGST (%)"
                error={fieldErrors.cgst_rate_bps}
                errorId="matter-billing-cgst_rate_bps-error"
              >
                <Input
                  value={cgstPercent}
                  inputMode="decimal"
                  {...errorProps("cgst_rate_bps")}
                  onChange={(event) => {
                    setCgstPercent(event.target.value);
                    clearFieldError("cgst_rate_bps");
                  }}
                />
              </Field>
              <Field
                label="SGST (%)"
                error={fieldErrors.sgst_rate_bps}
                errorId="matter-billing-sgst_rate_bps-error"
              >
                <Input
                  value={sgstPercent}
                  inputMode="decimal"
                  {...errorProps("sgst_rate_bps")}
                  onChange={(event) => {
                    setSgstPercent(event.target.value);
                    clearFieldError("sgst_rate_bps");
                  }}
                />
              </Field>
              <Field
                label="IGST (%)"
                error={fieldErrors.igst_rate_bps}
                errorId="matter-billing-igst_rate_bps-error"
              >
                <Input
                  value={igstPercent}
                  inputMode="decimal"
                  {...errorProps("igst_rate_bps")}
                  onChange={(event) => {
                    setIgstPercent(event.target.value);
                    clearFieldError("igst_rate_bps");
                  }}
                />
              </Field>
              <Field
                label="Payment terms (days)"
                error={fieldErrors.payment_terms_days}
                errorId="matter-billing-payment_terms_days-error"
              >
                <Input
                  value={paymentTermsDays}
                  inputMode="numeric"
                  {...errorProps("payment_terms_days")}
                  onChange={(event) => {
                    setPaymentTermsDays(event.target.value);
                    clearFieldError("payment_terms_days");
                  }}
                />
              </Field>
              <Field
                label="Firm address"
                className="md:col-span-2"
                error={fieldErrors.firm_address}
                errorId="matter-billing-firm_address-error"
              >
                <Input
                  value={firmAddress}
                  {...errorProps("firm_address")}
                  onChange={(event) => {
                    setFirmAddress(event.target.value);
                    clearFieldError("firm_address");
                  }}
                />
              </Field>
              <div className="md:col-span-2">
                <Button type="button" onClick={saveProfile} disabled={formBusy}>
                  {saveProfileMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="h-4 w-4" aria-hidden />
                  )}
                  Save default profile
                </Button>
              </div>
            </fieldset>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Invoice number</CardTitle>
            <CardDescription>
              Preview is based on the default billing profile sequence.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border border-[var(--color-line)] px-3 py-2 tabular-nums text-sm">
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
        <CardContent className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_1fr_auto] md:items-start">
          <Field label="Profile">
            <select
              className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={rateProfileId}
              disabled={!profiles.length}
              aria-describedby={profiles.length ? undefined : "matter-billing-rate-profile-reason"}
              onChange={(event) => setProfileForRate(event.target.value)}
            >
              {profiles.length === 1 ? null : (
                <option value="" disabled>
                  {profiles.length ? "Select a profile" : "No billing profile yet"}
                </option>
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
              className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
              value={rateScope}
              onChange={(event) => {
                setRateScope(event.target.value as EditableRateScope);
                setRateErrors({});
              }}
            >
              <option value="default">Default</option>
              <option value="role">Role</option>
              <option value="practice_area">Practice area</option>
            </select>
          </Field>
          <Field
            label={
              rateScope === "role"
                ? "Role"
                : rateScope === "practice_area"
                  ? "Practice area"
                  : "Qualifier"
            }
            error={rateScope === "role" ? rateErrors.role : rateErrors.practice_area}
            errorId="matter-billing-rate-qualifier-error"
          >
            <Input
              value={rateScope === "role" ? rateRole : ratePractice}
              disabled={rateScope === "default"}
              placeholder={
                rateScope === "role"
                  ? "e.g. Partner"
                  : rateScope === "practice_area"
                    ? "e.g. Arbitration"
                    : "Not applicable"
              }
              onChange={(event) => {
                if (rateScope === "role") setRateRole(event.target.value);
                else setRatePractice(event.target.value);
                setRateErrors((prev) => ({ ...prev, role: "", practice_area: "" }));
              }}
            />
          </Field>
          <Field
            label="Rate INR/hr"
            error={rateErrors.amount_minor_per_hour}
            errorId="matter-billing-rate-amount-error"
          >
            <Input
              value={rateValue}
              inputMode="decimal"
              onChange={(event) => {
                setRateValue(event.target.value);
                setRateErrors((prev) => ({ ...prev, amount_minor_per_hour: "" }));
              }}
            />
          </Field>
          <div className="md:pt-6">
            <Button
              type="button"
              onClick={submitAddRate}
              disabled={
                !profilesQuery.isSuccess ||
                !rateProfileId ||
                saveProfileMutation.isPending ||
                addRateMutation.isPending ||
                !rateValue
              }
            >
              Add rate
            </Button>
          </div>
          {profilesQuery.isSuccess && !profiles.length ? (
            <p
              id="matter-billing-rate-profile-reason"
              className="text-xs text-[var(--color-mute)] md:col-span-5"
            >
              Rates belong to a billing profile. Save the default profile above first.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured profiles</CardTitle>
          <CardDescription>
            View configured billing profiles and manage individual rate rules for each profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {profilesQuery.isPending ? (
            <p role="status">Loading billing profiles...</p>
          ) : profilesQuery.isError ? (
            <div role="alert" className="space-y-2">
              <p>{apiErrorMessage(profilesQuery.error, "Could not load billing profiles.")}</p>
              <Button
                type="button"
                onClick={() => void profilesQuery.refetch()}
                disabled={profilesQuery.isFetching}
              >
                Retry loading profiles
              </Button>
            </div>
          ) : profiles.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No billing profiles"
              description="Create the default profile to enable server-side invoice fields."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] text-left text-xs font-semibold text-[var(--color-mute)]">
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
                        <td className="px-3 py-2" data-testid={`profile-rates-count-${profile.id}`}>
                          {profile.rates.length}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-4" data-testid="configured-rate-rules">
                {profiles.map((profile) => (
                  <div
                    key={`rates-${profile.id}`}
                    className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4"
                    data-testid={`profile-rate-rules-${profile.id}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                      <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                        {profile.name} — Rate rules
                      </h3>
                      <Badge tone="neutral">
                        {profile.rates.length} {profile.rates.length === 1 ? "rule" : "rules"}
                      </Badge>
                    </div>
                    {profile.rates.length === 0 ? (
                      <p className="text-sm text-[var(--color-mute)]">
                        No individual rate rules configured yet. Use Rate rules above to add one.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)] bg-white">
                        {profile.rates.map((rate) => (
                          <div
                            key={rate.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm"
                            data-testid={`rate-rule-row-${rate.id}`}
                          >
                            <div className="flex flex-wrap items-center gap-3">
                              <Badge tone="brand">{rateScopeLabel(rate.rate_scope)}</Badge>
                              <span className="font-medium text-[var(--color-ink)]">
                                {rateQualifierLabel(rate)}
                              </span>
                              <span className="tabular-nums text-sm text-[var(--color-ink-2)]">
                                {formatMoneyMinor(rate.amount_minor_per_hour, rate.currency, 2)}/hr
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openEditRate(profile, rate)}
                                data-testid={`rate-rule-edit-${rate.id}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                                Edit
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setDeletingRate({
                                    profileId: profile.id,
                                    profileName: profile.name,
                                    rate,
                                  })
                                }
                                data-testid={`rate-rule-delete-${rate.id}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                Delete
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(editingRate)}
        onOpenChange={(open) => {
          if (!open && !updateRateMutation.isPending) {
            setEditingRate(null);
            setEditRateErrors({});
          }
        }}
      >
        <DialogContent className="sm:max-w-md" data-testid="edit-rate-rule-dialog">
          <DialogHeader>
            <DialogTitle>Edit rate rule</DialogTitle>
            <DialogDescription>
              Update scope, qualifier, or hourly rate for {editingRate?.profileName ?? "profile"}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <Field label="Scope">
              <select
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-sm"
                value={editRateScope}
                onChange={(event) => {
                  setEditRateScope(event.target.value as EditableRateScope | "user");
                  setEditRateErrors({});
                }}
              >
                {editingRate?.rate.rate_scope === "user" ? (
                  <option value="user">User (member-specific)</option>
                ) : null}
                <option value="default">Default</option>
                <option value="role">Role</option>
                <option value="practice_area">Practice area</option>
              </select>
            </Field>
            {editRateScope === "user" ? (
              <Field label="Member ID">
                <Input value={editRateMembershipId ?? ""} disabled />
              </Field>
            ) : editRateScope === "role" ? (
              <Field
                label="Role"
                error={editRateErrors.role}
                errorId="edit-rate-role-error"
              >
                <Input
                  value={editRateRole}
                  onChange={(event) => {
                    setEditRateRole(event.target.value);
                    setEditRateErrors((prev) => ({ ...prev, role: "" }));
                  }}
                />
              </Field>
            ) : editRateScope === "practice_area" ? (
              <Field
                label="Practice area"
                error={editRateErrors.practice_area}
                errorId="edit-rate-practice-error"
              >
                <Input
                  value={editRatePractice}
                  onChange={(event) => {
                    setEditRatePractice(event.target.value);
                    setEditRateErrors((prev) => ({ ...prev, practice_area: "" }));
                  }}
                />
              </Field>
            ) : null}
            <Field
              label="Rate INR/hr"
              error={editRateErrors.amount_minor_per_hour}
              errorId="edit-rate-amount-error"
            >
              <Input
                value={editRateValue}
                inputMode="decimal"
                onChange={(event) => {
                  setEditRateValue(event.target.value);
                  setEditRateErrors((prev) => ({ ...prev, amount_minor_per_hour: "" }));
                }}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={updateRateMutation.isPending}
              onClick={() => setEditingRate(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={updateRateMutation.isPending}
              onClick={submitEditRate}
              data-testid="edit-rate-rule-save"
            >
              {updateRateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : null}
              Save rate rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingRate)}
        onOpenChange={(open) => {
          if (!open) setDeletingRate(null);
        }}
        title={
          deletingRate
            ? `Delete ${rateScopeLabel(deletingRate.rate.rate_scope)} rate rule?`
            : "Delete rate rule?"
        }
        description={
          deletingRate
            ? `This removes the ${rateScopeLabel(deletingRate.rate.rate_scope)} rate (${rateQualifierLabel(deletingRate.rate)}) from ${deletingRate.profileName}. Existing time entries keep their recorded rates.`
            : ""
        }
        confirmLabel="Delete rate rule"
        pendingLabel="Deleting…"
        errorFallback="Could not delete rate rule."
        testId="delete-rate-rule-dialog"
        onConfirm={async () => {
          if (!deletingRate) return;
          const target = deletingRate;
          await deleteMatterBillingRate({
            profileId: target.profileId,
            rateId: target.rate.id,
          });
          await queryClient.cancelQueries({ queryKey: profilesKey, exact: true });
          queryClient.setQueryData<ProfilesResponse>(profilesKey, (previous) =>
            previous && {
              profiles: previous.profiles.map((profile) =>
                profile.id === target.profileId
                  ? {
                      ...profile,
                      rates: profile.rates.filter((item) => item.id !== target.rate.id),
                    }
                  : profile,
              ),
            },
          );
          await queryClient.invalidateQueries({ queryKey: profilesKey, exact: true });
          toast.success("Rate rule deleted.");
        }}
      />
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
    <div className={className ? `flex min-w-0 flex-col gap-1.5 ${className}` : "flex min-w-0 flex-col gap-1.5"}>
      <label className="flex min-w-0 flex-col gap-1.5">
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
