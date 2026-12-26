/**
 * Shared product wording between web (`apps/web`) and mobile (`apps/mobile`).
 *
 * Simplification WS7 (R10): page names, status labels, empty states and
 * disabled-button reasons come from one canonical vocabulary so a lawyer sees
 * the same words on desktop and on phone. `apps/mobile/src/domain/wording-parity.test.ts`
 * verifies that the mobile copy matches this file entry for entry.
 */

export const SHARED_PAGE_NAMES = {
  today: "Today",
  matters: "Matters",
  calendar: "Calendar",
  notices: "Notices",
  research: "Research",
  documents: "Documents",
  clients: "Clients",
  ip: "IP",
  settings: "Settings",
  tasks: "Tasks",
  more: "More",
  drafting: "Drafting",
  causeList: "Cause list",
  caseTracking: "Case tracking",
  hearings: "Hearings",
} as const;

export const SHARED_MATTER_TABS = {
  overview: "Overview",
  hearings: "Hearings",
  documents: "Documents",
  tasks: "Tasks",
  billing: "Billing",
  insights: "Insights",
  activity: "Activity",
} as const;

export const SHARED_MATTER_STATUSES = {
  intake: "Intake",
  active: "Active",
  on_hold: "On hold",
  disposed: "Disposed",
} as const;

export const SHARED_TASK_STATUSES = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;

export const SHARED_EMPTY_STATES = {
  todayClear: "Nothing demanding attention today",
  noMattersAssigned: "No matters assigned to you yet",
  noUpcomingHearings: "No upcoming hearings",
  noMatchingMatters: "No matters match the current filters",
  noDraftsWaiting: "No drafts waiting for review",
  noNotices: "No notices recorded yet",
} as const;

export const SHARED_DISABLED_REASONS = {
  matterFieldsRequired: "Add a title, matter code, practice area and court to continue.",
  clientNameRequired: "Enter a client name to continue.",
  draftMatterRequired: "Choose a matter before creating a draft.",
  permissionRequired: "Your role does not permit this action.",
} as const;
