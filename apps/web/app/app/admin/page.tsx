"use client";

import { useMutation } from "@tanstack/react-query";
import {
  CalendarCheck,
  Download,
  HardDrive,
  MailPlus,
  MessageSquareWarning,
  PlugZap,
  ServerCog,
  Shield,
  ShieldCheck,
  UserPlus,
  Users as UsersIcon,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { MatterEthicalWallsCard } from "@/components/app/MatterEthicalWallsCard";
import { MatterPicker } from "@/components/app/MatterPicker";
import { RoadmapStub } from "@/components/app/RoadmapStub";
import { TenantAIPolicyCard } from "@/components/app/TenantAIPolicyCard";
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
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  invitePortalUser,
  type PortalUserRole,
} from "@/lib/api/portal";
import { useCapability } from "@/lib/capabilities";

type AdminLink = {
  href: string;
  label: string;
  /** One line on what the page is for. Kept outside the link, so the link's name stays its label. */
  about: string;
  icon?: LucideIcon;
  show: boolean;
};

// The pages under Admin, grouped by what they are for. Each card is one link:
// the whole card answers a tap, and a screen reader hears the label alone.
function AdminLinkGroup({
  title,
  links,
  testId,
  lead = false,
}: {
  title: string;
  links: AdminLink[];
  testId: string;
  lead?: boolean;
}) {
  const shown = links.filter((link) => link.show);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby={`${testId}-title`} data-testid={testId}>
      <h2 id={`${testId}-title`} className="text-sm font-semibold text-[var(--color-ink)]">
        {title}
      </h2>
      <ul className={`mt-3 grid gap-3 ${lead ? "md:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
        {shown.map((link) => (
          <li
            key={link.href}
            className="relative min-w-0 rounded-lg border border-[var(--color-line)] bg-white p-4 hover:border-[var(--color-ink-3)] focus-within:border-[var(--color-ink-3)]"
          >
            <Link
              href={link.href}
              className={`inline-flex max-w-full items-center gap-1.5 font-semibold text-[var(--color-ink)] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-brand-500)] ${lead ? "text-base" : "text-sm"}`}
            >
              {link.icon ? <link.icon className="h-4 w-4 shrink-0 text-[var(--color-brand-700)]" aria-hidden /> : null}
              {link.label}
            </Link>
            <p className="mt-1 text-sm leading-5 text-[var(--color-mute)]">{link.about}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AdminPage() {
  const canAdmin = useCapability("workspace:admin");
  const canAudit = useCapability("audit:export");
  const canManageHolds = useCapability("legal_holds:manage");
  const canReviewAccess = useCapability("matter_access:manage");
  const canManageUsers = useCapability("company:manage_users");
  const canTeamsManage = useCapability("teams:manage");
  const canPortalInvite = useCapability("portal:invite");
  const canManageNotifications = useCapability("notifications:manage");
  const [portalEmail, setPortalEmail] = useState("");
  const [portalFullName, setPortalFullName] = useState("");
  const [portalRole, setPortalRole] = useState<PortalUserRole>("client");
  const [portalMatterId, setPortalMatterId] = useState("");
  const [portalMatterError, setPortalMatterError] = useState<string | null>(null);
  const [portalCanReply, setPortalCanReply] = useState(true);
  const [portalCanUpload, setPortalCanUpload] = useState(false);
  const [portalCanInvoice, setPortalCanInvoice] = useState(false);
  // Honor the 2-in-flight Cloud Run read budget on mount: Portal MatterPicker
  // and TenantAIPolicyCard run first (<=2 in-flight), then MatterEthicalWallsCard
  // starts once they settle.
  const [portalPickerSettled, setPortalPickerSettled] = useState(false);
  const [aiPolicySettled, setAiPolicySettled] = useState(false);
  const markPortalPickerSettled = useCallback(() => setPortalPickerSettled(true), []);
  const markAiPolicySettled = useCallback(() => setAiPolicySettled(true), []);
  const wallsLoadEnabled =
    (!canPortalInvite || portalPickerSettled) && (!canAdmin || aiPolicySettled);

  const portalInviteMutation = useMutation({
    mutationFn: () =>
      invitePortalUser({
        email: portalEmail.trim().toLowerCase(),
        fullName: portalFullName.trim(),
        role: portalRole,
        matterIds: [portalMatterId],
        canReply: portalCanReply,
        canUpload: portalRole === "outside_counsel" && portalCanUpload,
        canInvoice: portalRole === "outside_counsel" && portalCanInvoice,
      }),
    onSuccess: (result) => {
      toast.success(
        `${result.portal_user.full_name} invited to the ${portalRole === "outside_counsel" ? "outside-counsel" : "client"} portal.`,
      );
      setPortalEmail("");
      setPortalFullName("");
      setPortalMatterId("");
      setPortalRole("client");
      setPortalCanReply(true);
      setPortalCanUpload(false);
      setPortalCanInvoice(false);
      setPortalMatterError(null);
    },
    onError: (err) => {
      // The server answers a Matter you can no longer see (an ethical wall or
      // restriction added after you chose it) exactly like a missing one.
      if (isApiErrorShape(err) && err.status === 404) {
        setPortalMatterError("This Matter is no longer available to you. Choose another Matter, or ask a workspace owner to send this invite.");
      }
      toast.error(apiErrorMessage(err, "Could not invite portal user."));
    },
  });

  const portalInviteReady =
    portalEmail.includes("@") &&
    portalFullName.trim().length > 0 &&
    portalMatterId.trim().length > 0 &&
    !portalInviteMutation.isPending;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Workspace"
        title="Admin & governance"
        description="People, roles and teams first. Then the workspace's records, its connections, and the settings that apply to everyone."
      />

      <AdminLinkGroup
        lead
        title="People, roles and teams"
        testId="admin-people"
        links={[
          {
            href: "/app/admin/employees",
            label: "Employees",
            about: "Add people, set each person's role, and send setup or password-reset links.",
            icon: UserPlus,
            show: canManageUsers,
          },
          {
            href: "/app/admin/roles",
            label: "Roles",
            about: "See what each role may do, and make roles of your own.",
            icon: ShieldCheck,
            show: canManageUsers,
          },
          {
            href: "/app/admin/teams",
            label: "Manage teams",
            about: "Group people into teams, and limit matters to a team when you need to.",
            icon: UsersIcon,
            show: canTeamsManage,
          },
        ]}
      />

      <AdminLinkGroup
        title="Records and audit"
        testId="admin-records"
        links={[
          {
            href: "/app/admin/audit-export",
            label: "Audit export",
            about: "Download the record of who did what, for the dates you choose.",
            icon: Download,
            show: canAudit,
          },
          {
            href: "/app/admin/access-reviews",
            label: "Access reviews",
            about: "Check who can open which matters and withdraw access no longer needed.",
            icon: Shield,
            show: canReviewAccess,
          },
          {
            href: "/app/admin/data-governance/holds",
            label: "Legal holds",
            about: "Keep records from being deleted while a dispute or inquiry is open.",
            icon: Shield,
            show: canManageHolds,
          },
          {
            href: "/app/admin/data-governance",
            label: "Data governance",
            about: "Trial runs of record exports and deletions. A trial changes nothing.",
            icon: Shield,
            show: canAudit,
          },
          {
            href: "/app/admin/storage",
            label: "Storage",
            about: "The space the workspace's files use, and the firm's limit.",
            icon: HardDrive,
            show: canAdmin,
          },
          {
            href: "/app/admin/readiness",
            label: "Enterprise readiness",
            about: "Where single sign-on, agent controls and AI approvals stand.",
            icon: ShieldCheck,
            show: canAdmin,
          },
        ]}
      />

      <AdminLinkGroup
        title="Connections and messages"
        testId="admin-connections"
        links={[
          {
            href: "/app/admin/integrations",
            label: "Integrations",
            about: "What each connection to an outside service still needs before it works.",
            icon: PlugZap,
            show: canAdmin,
          },
          {
            href: "/app/admin/outlook",
            label: "Outlook",
            about: "Set up Outlook calendar sign-in for the firm.",
            icon: CalendarCheck,
            show: canAdmin,
          },
          {
            href: "/app/admin/notifications",
            label: "Notifications",
            about: "Every reminder the workspace meant to send, and whether it arrived.",
            icon: MailPlus,
            show: canManageNotifications,
          },
          {
            href: "/app/admin/provider-operations",
            label: "Provider ops",
            about: "Court-data runs that failed or were skipped, and how to run them again.",
            icon: ServerCog,
            show: canAdmin,
          },
        ]}
      />

      <AdminLinkGroup
        title="Reference and feedback"
        testId="admin-reference"
        links={[
          {
            href: "/app/admin/judge-aliases",
            label: "Judge aliases",
            about: "The spellings of a judge's name that count as the same judge.",
            show: true,
          },
          {
            href: "/app/admin/ai-feedback",
            label: "AI feedback",
            about: "What people said about guide and assistant answers.",
            icon: MessageSquareWarning,
            show: canAdmin,
          },
        ]}
      />

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">External portal access</CardTitle>
            <CardDescription>
              Invite a client or outside counsel and grant access to one
              matter. Clients land in the read-only matter portal; outside
              counsel land in the assigned-matters portal.
            </CardDescription>
          </div>
          <MailPlus className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent>
          {!canPortalInvite ? (
            <p className="text-sm text-[var(--color-mute)]">
              Your role cannot invite people to the portal. Ask the
              workspace owner or an admin to invite them.
            </p>
          ) : (
            <form
              className="grid gap-4 md:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!portalInviteReady) {
                  toast.error("Name, email, and matter are required.");
                  return;
                }
                portalInviteMutation.mutate();
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="portal-invite-name">Full name</Label>
                <Input
                  id="portal-invite-name"
                  value={portalFullName}
                  onChange={(e) => setPortalFullName(e.target.value)}
                  placeholder="Asha Rao"
                  data-testid="portal-invite-name"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="portal-invite-email">Email</Label>
                <Input
                  id="portal-invite-email"
                  type="email"
                  value={portalEmail}
                  onChange={(e) => setPortalEmail(e.target.value)}
                  placeholder="asha@example.com"
                  data-testid="portal-invite-email"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="portal-invite-role">Portal role</Label>
                <select
                  id="portal-invite-role"
                  className="w-full min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  value={portalRole}
                  onChange={(e) => {
                    const next = e.target.value as PortalUserRole;
                    setPortalRole(next);
                    setPortalCanReply(next === "client");
                    setPortalCanUpload(next === "outside_counsel");
                    setPortalCanInvoice(next === "outside_counsel");
                  }}
                  data-testid="portal-invite-role"
                >
                  <option value="client">Client portal</option>
                  <option value="outside_counsel">Outside counsel portal</option>
                </select>
              </div>
              <MatterPicker
                id="portal-invite-matter"
                className="md:col-span-2"
                label="Matter grant"
                searchLabel="Search Matters to grant"
                value={portalMatterId}
                error={portalMatterError}
                onLoadSettled={markPortalPickerSettled}
                onChange={(matterId) => { setPortalMatterId(matterId); setPortalMatterError(null); }}
              />
              <div className="md:col-span-2">
                <fieldset className="grid gap-2 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm sm:grid-cols-3">
                  <legend className="px-1 text-xs font-medium text-[var(--color-mute)]">
                    Grant options
                  </legend>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={portalCanReply}
                      onChange={(e) => setPortalCanReply(e.target.checked)}
                      data-testid="portal-invite-can-reply"
                    />
                    Can reply
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={portalCanUpload}
                      disabled={portalRole !== "outside_counsel"}
                      onChange={(e) => setPortalCanUpload(e.target.checked)}
                      data-testid="portal-invite-can-upload"
                    />
                    Can upload
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={portalCanInvoice}
                      disabled={portalRole !== "outside_counsel"}
                      onChange={(e) => setPortalCanInvoice(e.target.checked)}
                      data-testid="portal-invite-can-invoice"
                    />
                    Can invoice
                  </label>
                </fieldset>
              </div>
              <div className="md:col-span-2">
                <Button
                  type="submit"
                  disabled={!portalInviteReady}
                  data-testid="portal-invite-submit"
                >
                  <MailPlus className="h-4 w-4" aria-hidden />
                  {portalInviteMutation.isPending ? "Sending..." : "Send portal invite"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <MatterEthicalWallsCard loadEnabled={wallsLoadEnabled} />

      <TenantAIPolicyCard onLoadSettled={markAiPolicySettled} />

      {canAdmin ? null : (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Read-only</CardTitle>
            <CardDescription>
              You are viewing the Admin page as a member. Management
              actions stay hidden unless your role is owner or admin.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <RoadmapStub
        icon={Wrench}
        eyebrow="Coming soon"
        title="More admin controls on the way"
        description="Enterprise identity readiness, tenant AI policy, and plan management continue behind explicit status gates."
        prdSection="§10.9"
        bullets={[
          "OIDC / SAML with JIT provisioning and role mapping is planned until IdP UAT evidence exists.",
          "Tenant AI policy — allowed models, prompt audit, external-share approvals.",
          "Plan entitlements — seat limits, matter limits, feature flags.",
        ]}
      />
    </div>
  );
}
