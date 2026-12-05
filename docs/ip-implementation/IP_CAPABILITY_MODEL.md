# IP capability, entitlement, and rollout contract

Status: IPLF-020A implementation contract, 6 August 2026

## Purpose and security boundary

An IP operation is available only when three independently observable gates
pass:

1. the authenticated membership has every required server-side capability;
2. the tenant holds an enabled entitlement. Since the owner decision of
   2026-12-03 every plan includes the IP module, so every company holds every
   IP entitlement key (`included_ip_entitlements`) whatever its plan or
   subscription status, and this gate no longer refuses any company;
3. the environment rollout flag is enabled and its optional pilot expiry has
   not elapsed.

Frontend visibility is never authorization. Every mutation route must resolve
the membership capability again on the API. Provider readiness, tenant policy,
record access, ethical walls, and lifecycle state remain additional fail-closed
checks in the behavior slice that owns the operation.

`evaluate_ip_feature` returns a stable reason (`missing_capability`,
`missing_entitlement`, `rollout_disabled`, `rollout_expired`, or `available`),
the responsible owner, the flag name, and its expiry. Unknown feature IDs fail
closed. Billing values are deliberately explicit: accepted enabled values are
boolean `true`, the strings `enabled`, `included`, `ready`, or `true`, and a
JSON object whose `enabled` member is boolean `true`. Numeric and generically
truthy values do not activate a feature.

## Canonical capabilities and default roles

| Capability | Owner/admin | Partner | Member/paralegal | Viewer |
|---|---:|---:|---:|---:|
| `ip:read` | Yes | Yes | Yes | Yes |
| `ip:write` | Yes | Yes | Yes | No |
| `ip:import` | Yes | No | No | No |
| `ip:approve` | Yes | Yes | No | No |
| `ip:filing_prepare` | Yes | Yes | Yes | No |
| `ip:filing_confirm` | Yes | Yes | No | No |
| `ip:fees_view` | Yes | Yes | No | No |
| `ip:fees_manage` | Yes | No | No | No |
| `ip:rules_propose` | Yes | No | No | No |
| `ip:rules_activate` | Yes | Yes | No | No |
| `ip:taxonomy_admin` | Yes | No | No | No |
| `ip:registry_sync` | Yes | No | No | No |
| `ip:watch_manage` | Yes | No | No | No |

The bounded pre-PRD names `ip:view`, `ip:review`, and `ip:finance` remain
compatibility aliases for `ip:read`, `ip:approve`, and `ip:fees_view`. They may
be retired only after custom-role backfill, mixed-revision proof, and explicit
usage evidence show the old names are absent.

## Feature catalogue

| Feature | Capability | Entitlement | Rollout flag | Owner | Manual fallback |
|---|---|---|---|---|---|
| Workspace core | `ip:read` | `ip_workspace` | `ip_workspace_enabled` | product-ip | n/a |
| Manual docketing | `ip:write` | `ip_workspace` | `ip_workspace_enabled` | product-ip | n/a |
| Registry sync | `ip:registry_sync` | `ip_registry_sync` | `ip_registry_sync_enabled` | integrations | manual docketing |
| Deadline automation | `ip:approve` | `ip_deadline_automation` | `ip_deadline_automation_enabled` | legal-rules | manual docketing |
| Notification automation | `ip:approve` | `ip_notification_automation` | `ip_notification_automation_enabled` | notifications | manual docketing |
| Filing preparation | `ip:filing_prepare` | `ip_filing_operations` | `ip_filing_operations_enabled` | product-ip | n/a |
| Filing confirmation | `ip:filing_confirm` | `ip_filing_operations` | `ip_filing_operations_enabled` | product-ip | n/a |
| Watch operations | `ip:watch_manage` | `ip_watch` | `ip_watch_enabled` | product-ip | manual docketing |
| Cost operations | `ip:fees_view` | `ip_costs` | `ip_costs_enabled` | billing | n/a |
| Rule governance | `ip:rules_propose` | `ip_rule_governance` | `ip_rule_governance_enabled` | legal-rules | n/a |
| Taxonomy administration | `ip:taxonomy_admin` | `ip_workspace` | `ip_workspace_enabled` | product-ip | n/a |

Since the owner decision of 2026-12-03, every flag defaults to true (see
"Every IP feature on by default" below).
Every flag has a companion optional ISO-8601 expiry setting. Missing providers
never block manual docketing: provider-backed automation is separately disabled
with its reason and manual fallback.

## Rollout and rollback

IPLF-020A makes no schema or tenant-data change and seeds no production
entitlement. Deployment is therefore dark by default. A later release may
enable a feature only after its behavior, provider/policy readiness, tenant
allowlist, and dated acceptance evidence pass. Immediate rollback is the
feature's flag; code rollback is safe because existing aliases remain and no
persisted representation changed.

## Every plan includes IP (2026-12-03)

The owner decision of 2026-12-03 supersedes the paid `addon_ip_workspace`
of 2026-11-22. The IP gates read `included_ip_entitlements()` instead of
the company's billing subscription, so `missing_entitlement` is no longer
reported by a current API. The gate stays in the evaluation order so that
the readiness contract and the writer fences keep their shape.

Capability, tenant workspace setup and record access are unchanged.
Workspace Assistant private retrieval keeps its explicit billing
`ip_workspace` grant. The add-on is no longer listed or sold.

## Every IP feature on by default (2026-12-03)

A second owner decision on 2026-12-03 turns on every IP and trade mark
feature by default.

**On by default (code default true).** Production sets no override for
these, so the code default applies:
- workspace and manual docketing
- registry sync
- deadline automation
- notification automation
- trademark watch
- the public Trade Marks Journal feed (`ip_journal_feed_enabled`)
- costs
- versioned IP workflow commands

Rule governance also defaults to true. In production it still follows
`deploy/ip-rule-governance-state.json` and that file's approved expiry.

**Each flag is now a kill switch.** Setting a flag to false, or giving it an
expiry that has passed, turns the feature off for every tenant. Tenants still
opt in through their own IP workspace setup.

**Automations that follow the workspace (2026-12-04).** Deadline automation and
notification automation are available as soon as the workspace is enabled; the
workspace's `enabled_automations_json` no longer gates them, and enabling needs
no dry-run test for them. Registry sync is the only automation still listed
there. An incident kill switch stops any of the three until its evidenced
release.

**Registry provider.** Registry sync needs an IP office registry provider that
can pass the workspace connection test. Since 2026-12-04 one can: the
`ipindia-tm-journal` adapter, which reads the public Trade Marks Journal store
(partial coverage: publication facts, never register status). The
`ipindia-registry` adapter is still `blocked_pending_provider_contract`. If no
adapter were connectable, readiness would add `provider_not_configured` to
registry sync's `blocked_reasons`, after the tenant setup reason and never as
`reason`, because the released mobile app validates `reason` strictly; the web
reads that as "Waiting on a provider".

**Filing operations.** `ip_filing_operations_enabled` also defaults on, now
that the IP docket's filing record (`components/ip/IpFilingRecord.tsx`)
records submission, acknowledgement and acceptance.
- While it is on, the generic phase change to "filed" returns 409
  `ip_filing_transaction_required`. Filed comes only from a recorded office
  acceptance.
- Switched off, the phase control offers "Filed" again and the filing record
  is hidden.

**Still off.** `domain_outbox_consumers_enabled`: the outbox serves every
module, not only IP.

**What the switches do today.** Turning them on starts no paid provider call,
AI spend or external message:
- The registry, deadline-automation, notification-automation and cost flags
  change only readiness.
- External IP email still needs `notification_external_delivery_enabled` and
  SendGrid.
- The journal feed fetches the public, unauthenticated IP India journal only
  for workspaces that opt in.

## Tenant readiness API and user-visible gate

IPLF-020B exposes `GET /api/ip/readiness` to authenticated members with
`ip:read`. The response is tenant- and membership-specific, side-effect free,
and includes every independent decision field. It never creates a billing
account or grandfathered subscription while checking access.

The `/app/ip` page reads readiness before requesting any docket record. If
workspace core is red, no operational API request is issued and the user sees
the disabled reason, owner, timezone, and any manual fallback. When workspace
core and manual docketing are green but an automation such as registry sync is
red, manual docketing remains available and the affected automation is visibly
labelled disabled with its reason. The cards are full-width, shrinkable, and
wrapping on narrow mobile.

Existing IP routes and navigation now use canonical capability names. The old
names remain catalogue aliases solely for mixed revisions and custom-role
backfill. Generated OpenAPI TypeScript types are regenerated whenever the
readiness contract changes.

## Source of truth

- Backend role catalogue: `apps/api/src/caseops_api/services/capability_catalog.py`
- Independent gate evaluation: `apps/api/src/caseops_api/services/ip_capability_catalog.py`
- Rollout settings: `apps/api/src/caseops_api/core/settings.py`
- Frontend display catalogue: `apps/web/lib/capabilities.ts`
- Environment reference: `apps/api/.env.example`
