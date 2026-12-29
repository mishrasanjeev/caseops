import type { AuthorizedRequest } from "../domain/repository";
import type { LocalSessionBinding, SessionIdentity } from "../auth/types";
import type { RecordLinkInbox } from "../domain/record-links";
import type { MatterFileSelection } from "../files/contracts";
import type { FileSelectionState, PickerIntent } from "../domain/file-picker";
import type { ViewerPorts } from "../viewer/contracts";
import type { NativeLinkPolicy } from "../../../web/lib/native-link-policy.cjs";

export type MobileApplicationProps = {
  request: AuthorizedRequest;
  identity: SessionIdentity;
  sessionKey: string;
  apiOrigin?: string;
  recordPolicy?: NativeLinkPolicy;
  initialFilesMatterId?: string;
  initialAccount?: boolean;
  recordLinks?: {
    inbox: RecordLinkInbox;
    binding: LocalSessionBinding;
  };
  selectedFile: MatterFileSelection | null;
  cameraPermissionDenial?: PickerIntent;
  onChooseFile: (matterId: string, expectedLifecycleVersion: number) => void;
  onCapturePhoto: (matterId: string, expectedLifecycleVersion: number) => void;
  selectingFile: boolean;
  selectionRevision: number;
  readFileSelection: () => FileSelectionState;
  localUnlock?: {
    enabled: boolean;
    busy: boolean;
    message: string;
    enable: () => Promise<void>;
  };
  onClearSelectedFile: () => void;
  viewer: Pick<
    ViewerPorts,
    "requestBytes" | "requestDocxPreview" | "sha256" | "subscribeInvalidation"
  >;
  fontsReady?: boolean;
  hasTopBanner?: boolean;
  onSignOut: () => Promise<void>;
};

export type CanonicalMatterSection =
  | "Overview"
  | "Hearings"
  | "Documents"
  | "Drafts"
  | "Tasks"
  | "Billing"
  | "Insights"
  | "Activity";

export type MatterSection =
  | CanonicalMatterSection
  | "Summary"
  | "Files"
  | "Work";

export function normalizeMatterSection(section: MatterSection): CanonicalMatterSection {
  if (section === "Summary") return "Overview";
  if (section === "Files") return "Documents";
  if (section === "Work") return "Tasks";
  return section;
}

export type LeaveGuard = (leave: () => void) => void;
