"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, Mail, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchPlatformSellerProfile,
  resolvePlatformReconciliationException,
  sendPlatformManualInvoicePaymentLink,
  triggerPlatformPineLabsReconciliation,
  updatePlatformSellerProfile,
} from "@/lib/api/endpoints";
import { enumLabel } from "@/lib/display-labels";

export function PineLabsReconciliationPanel({
  exceptions,
}: {
  exceptions: Array<Record<string, unknown>>;
}) {
  const queryClient = useQueryClient();
  const sellerQuery = useQuery({
    queryKey: ["platform", "seller-profile"],
    queryFn: fetchPlatformSellerProfile,
  });

  const [legalName, setLegalName] = useState("Orchestrum Technologies LLP");
  const [tradeName, setTradeName] = useState("CaseOps");
  const [gstin, setGstin] = useState("09AANCM5923C1ZD");
  const [pan, setPan] = useState("AANCM5923C");
  const [stateName, setStateName] = useState("Uttar Pradesh");
  const [stateCode, setStateCode] = useState("09");
  const [sacCode, setSacCode] = useState("998314");
  const [address, setAddress] = useState("Noida, Uttar Pradesh, India");
  const [billingEmail, setBillingEmail] = useState("billing@caseops.ai");
  const [reason, setReason] = useState("Updated seller tax profile");
  const [invoiceIdToSend, setInvoiceIdToSend] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState("Verified against Pine Labs UTR batch");

  useEffect(() => {
    const s = sellerQuery.data;
    if (!s) return;
    setLegalName(s.legal_name);
    setTradeName(s.trade_name);
    setGstin(s.gstin);
    setPan(s.pan ?? "");
    setStateName(s.state_name);
    setStateCode(s.state_code);
    setSacCode(s.sac_code);
    setAddress(s.registered_address);
    setBillingEmail(s.billing_email);
  }, [sellerQuery.data]);

  const reconcileMutation = useMutation({
    mutationFn: () => triggerPlatformPineLabsReconciliation({ days_back: 7 }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["platform"] });
      toast.success(
        `Pine Labs reconciliation complete (settled=${res.pending_orders.settled ?? 0}, batches=${res.settlements.batches_fetched ?? 0}).`,
      );
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Pine Labs reconciliation failed.")),
  });

  const saveSellerMutation = useMutation({
    mutationFn: () =>
      updatePlatformSellerProfile({
        legal_name: legalName,
        trade_name: tradeName,
        gstin,
        pan: pan || null,
        state_name: stateName,
        state_code: stateCode || null,
        sac_code: sacCode,
        registered_address: address,
        billing_email: billingEmail,
        reason,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform", "seller-profile"] });
      toast.success("Seller GST profile updated in database.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not update seller profile.")),
  });

  const sendInvoiceLinkMutation = useMutation({
    mutationFn: () =>
      sendPlatformManualInvoicePaymentLink(invoiceIdToSend.trim(), { sendEmail: true }),
    onSuccess: (res) => {
      setInvoiceIdToSend("");
      toast.success(`Payment link ready for ${res.invoice_number}.`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not send invoice payment link.")),
  });

  const resolveExceptionMutation = useMutation({
    mutationFn: (exceptionId: string) =>
      resolvePlatformReconciliationException(exceptionId, {
        resolution_status: "resolved",
        resolution_notes: resolutionNotes,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform"] });
      toast.success("Reconciliation exception resolved.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not resolve exception.")),
  });

  const openExceptions = exceptions.filter((row) => String(row.status ?? "") === "open");

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Pine Labs Reconciliation &amp; Payment Links</CardTitle>
            <CardDescription>
              Poll pending Pine Labs orders, sync bank settlement UTRs, verify UPI mandates,
              resolve exceptions, and email payment links for pending invoices.
            </CardDescription>
          </div>
          <Button
            type="button"
            disabled={reconcileMutation.isPending}
            onClick={() => reconcileMutation.mutate()}
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            Run Pine Labs Reconcile
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[200px]">
              <Label htmlFor="platform-send-link-invoice-id">Pending Invoice ID</Label>
              <Input
                id="platform-send-link-invoice-id"
                value={invoiceIdToSend}
                onChange={(e) => setInvoiceIdToSend(e.target.value)}
                placeholder="Invoice UUID"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={!invoiceIdToSend.trim() || sendInvoiceLinkMutation.isPending}
              onClick={() => sendInvoiceLinkMutation.mutate()}
            >
              <Mail className="h-4 w-4" aria-hidden />
              Send Payment Link
            </Button>
          </div>

          {openExceptions.length > 0 ? (
            <div className="space-y-2 border-t border-[var(--color-line)] pt-3">
              <Label htmlFor="exception-resolution-note">Exception resolution note</Label>
              <Input
                id="exception-resolution-note"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
              />
              <CappedList
                items={openExceptions}
                cap={5}
                noun="open exceptions"
                testId="pinelabs-open-exceptions-cap"
              >
                {(visible) => (
                  <div className="space-y-2">
                    {visible.map((exc) => {
                      const id = String(exc.id ?? "");
                      return (
                        <div
                          key={id}
                          className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] p-2 text-xs"
                        >
                          <span>
                            <strong>
                              {`${enumLabel(String(exc.exception_type ?? "exception"))} · ${id.slice(0, 8)}`}
                            </strong>
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={resolveExceptionMutation.isPending}
                            onClick={() => resolveExceptionMutation.mutate(id)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                            Resolve
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CappedList>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Seller GST Tax Entity (DB-Persisted)</CardTitle>
            <CardDescription>
              Snapshotted onto every GST Tax Invoice and Payment Receipt issued by CaseOps.
            </CardDescription>
          </div>
          <Building2 className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveSellerMutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="seller-legal-name">Legal name</Label>
              <Input
                id="seller-legal-name"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="seller-gstin">GSTIN</Label>
              <Input
                id="seller-gstin"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
              />
            </div>
            <div>
              <Label htmlFor="seller-pan">PAN</Label>
              <Input
                id="seller-pan"
                value={pan}
                onChange={(e) => setPan(e.target.value.toUpperCase())}
              />
            </div>
            <div>
              <Label htmlFor="seller-sac">SAC Code</Label>
              <Input id="seller-sac" value={sacCode} onChange={(e) => setSacCode(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="seller-state">State</Label>
              <Input
                id="seller-state"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="seller-email">Billing email</Label>
              <Input
                id="seller-email"
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="seller-address">Registered address</Label>
              <Input
                id="seller-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" disabled={saveSellerMutation.isPending}>
                Save Seller Entity
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
