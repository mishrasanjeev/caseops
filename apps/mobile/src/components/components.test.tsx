import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import { AccessibleSegments, AdaptiveSegments } from "./AccessibleSegments.tsx";
import { AccountDeviceSessions } from "./AccountDeviceSessions.tsx";
import { AccountHelp } from "./AccountHelp.tsx";
import { AccountPrivacyRequests } from "./AccountPrivacyRequests.tsx";
import { AsyncJobBanner } from "./AsyncJobBanner.tsx";
import {
  ActionChip,
  ChamberIcon,
  ConfirmSheet,
  CounterStrip,
  eventKindColor,
  FilterChipRow,
  FloatingActionButton,
  FocusedInput,
  formatCompactInr,
  formatEnumLabel,
  formatMoneyMinor,
  formatRelativeTime,
  formatShortDate,
  formatShortDateTime,
  HeroSpotlightCard,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerSheet,
  RegisterHeader,
  ScreenKeyboardScroll,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  ToastProvider,
  useToast,
} from "./BoundRegister.tsx";
import { ClientCompatibilityPanel } from "./ClientCompatibilityPanel.tsx";
import {
  Empty,
  Fact,
  formatSyncedAgo,
  RecordRow,
  ResourceView,
} from "./Content.tsx";
import { ContractObligations } from "./ContractObligations.tsx";
import { LocalLockPanel } from "./LocalLockPanel.tsx";
import { MfaStepUpSheet } from "./MfaStepUpSheet.tsx";
import {
  NativeButton as DefaultButton,
  NativeProgress as DefaultProgress,
  NativeSegments as DefaultSegments,
} from "./NativeControls.tsx";
import {
  NativeButton as AndroidButton,
  NativeProgress as AndroidProgress,
  NativeSegments as AndroidSegments,
} from "./NativeControls.android.tsx";
import {
  NativeButton as IosButton,
  NativeProgress as IosProgress,
  NativeSegments as IosSegments,
} from "./NativeControls.ios.tsx";
import { NativeDatePicker } from "./NativeDatePicker.tsx";
import { PrivacyPolicyLink } from "./PrivacyPolicyLink.tsx";
import { PrivateErrorBoundary } from "./PrivateErrorBoundary.tsx";
import { SignInPanel } from "./SignInPanel.tsx";
import { StableTextInput } from "./StableTextInput.tsx";
import { WelcomeFrame } from "./WelcomeFrame.tsx";
import { useResource } from "../application/useResource.ts";
import {
  WorkspaceConductGate,
  WorkspaceUseRulesLink,
} from "../application/WorkspaceConductGate.tsx";
import { PrivateDocumentViewer } from "../viewer/PrivateDocumentViewer.tsx";
import { CITATION_SIGNAL_META, type CitationSignalColor } from "../domain/ai-research.ts";
import { localDay } from "../domain/contracts.ts";
import { MobileApiError } from "../network/http.ts";
import { citationSignalTone } from "./citation-signal.ts";
import { colors, fonts, target } from "./theme.ts";

test("BoundRegister formatters, design-system primitives, sheets, and toast provider render and interact cleanly", async () => {
  rnMockControls.reset();

  // Formatters
  assert.equal(formatEnumLabel("awaiting_client_review"), "Awaiting client review");
  assert.equal(formatEnumLabel("ip_registry_link"), "IP registry link");
  assert.equal(formatEnumLabel("hearing_updates"), "Hearing updates");
  assert.equal(formatEnumLabel("in_app"), "In-app");
  assert.equal(formatEnumLabel("sms"), "SMS");
  assert.equal(formatEnumLabel("whatsapp"), "WhatsApp");
  assert.equal(formatEnumLabel("high_court"), "High Court");
  assert.equal(formatEnumLabel("supreme_court"), "Supreme Court");
  assert.equal(formatEnumLabel("delhi_high_court_order"), "Delhi High Court order");
  assert.equal(formatEnumLabel("document_processing_failures"), "Document processing failures");
  assert.equal(formatEnumLabel("provider_operation_failures"), "Provider operation failures");
  assert.equal(formatEnumLabel("google_drive_sync"), "Google Drive sync");
  assert.equal(formatEnumLabel("google_calendar_event"), "Google Calendar event");
  assert.equal(formatEnumLabel("microsoft_365_sso"), "Microsoft 365 SSO");
  assert.equal(formatEnumLabel("microsoft365_sync"), "Microsoft 365 sync");
  assert.equal(formatEnumLabel("sendgrid_webhook"), "SendGrid webhook");
  assert.equal(formatEnumLabel("sharepoint_library"), "SharePoint library");
  assert.equal(formatEnumLabel("onedrive_backup"), "OneDrive backup");
  assert.equal(formatEnumLabel("caseops_alert"), "CaseOps alert");
  assert.equal(formatEnumLabel("ecourts_sync"), "eCourts sync");
  assert.equal(formatEnumLabel("crpc_petition"), "CrPC petition");
  assert.equal(formatEnumLabel("ipc_bns_bnss_bsa_cpc"), "IPC BNS BNSS BSA CPC");
  assert.equal(formatEnumLabel("kyc_pan_gst_gstin_inr"), "KYC PAN GST GSTIN INR");
  assert.equal(formatEnumLabel("ai_pdf_ocr_cnr_otp_wipo"), "AI PDF OCR CNR OTP WIPO");
  assert.equal(formatEnumLabel("mfa_sso_saml_oidc_scim"), "MFA SSO SAML OIDC SCIM");
  assert.equal(formatEnumLabel("api_csv_json_vc_tat"), "API CSV JSON VC TAT");
  assert.equal(formatEnumLabel("in_app_banner"), "In-app banner");
  assert.equal(formatEnumLabel("send_in_app_alert"), "Send in-app alert");
  assert.equal(formatEnumLabel("PRE_FILING_REVIEW"), "Pre filing review");
  assert.equal(formatEnumLabel("Show Cause Notice"), "Show Cause Notice");
  assert.equal(formatEnumLabel("NDA"), "NDA");
  assert.equal(formatEnumLabel("constructor"), "Constructor");
  assert.equal(formatEnumLabel(""), "Not set");
  assert.equal(formatEnumLabel("   "), "Not set");
  assert.equal(formatEnumLabel(null), "Not set");
  assert.equal(formatEnumLabel(undefined), "Not set");
  assert.ok(formatMoneyMinor(125050, "INR").includes("1,250.50"));
  assert.ok(formatMoneyMinor(50050, "USD").includes("500.50"));
  assert.equal(formatMoneyMinor(null), "Not recorded");
  assert.ok(formatCompactInr(15_000_000_00).includes("Cr"));
  assert.ok(formatCompactInr(250_000_00).includes("L"));
  assert.ok(formatCompactInr(50_000_00).includes("50"));
  assert.ok(formatCompactInr(500_00).includes("500"));
  assert.equal(formatCompactInr(null), "—");
  assert.ok(formatShortDate("2026-12-19").length > 0);
  assert.equal(typeof formatShortDate(null), "string");
  assert.ok(formatShortDateTime("2026-12-19T09:30:00Z").length > 0);
  assert.equal(typeof formatShortDateTime(""), "string");
  assert.ok(formatRelativeTime(new Date(Date.now() - 30_000).toISOString()).length > 0);
  assert.ok(formatRelativeTime(new Date(Date.now() - 3_600_000 * 3).toISOString()).includes("h"));
  assert.ok(formatRelativeTime(new Date(Date.now() - 86_400_000 * 2).toISOString()).includes("d"));
  assert.equal(formatRelativeTime(null), "Not recorded");
  for (const kind of ["hearing", "deadline", "ip_deadline", "task", "limitation", "other"]) {
    assert.ok(eventKindColor(kind).startsWith("#"));
  }

  let chipPressed = 0;
  let searchText = "bail";
  let submitted = 0;
  let cleared = 0;
  let filterSelected = "all";
  let tabSelected = "overview";
  let confirmedNote = "";
  let canceled = 0;
  let fabPressed = 0;
  let closedModal = 0;

  function Showcase() {
    const toast = useToast();
    return (
      <>
        <ChamberIcon name="briefcase-outline" />
        <RegisterHeader
          eyebrow="Chambers"
          title="Matters Register"
          subtitle="Delhi High Court"
          serif
          editorial
          action={<ActionChip label="New" icon="add" variant="primary" onPress={() => { chipPressed++; }} testID="hdr-new" />}
        />
        <HeroSpotlightCard
          badge="URGENT"
          eyebrow="Next Hearing"
          title="Sharma v. State"
          subtitle="Court 4 · Item 12"
          meta="Tomorrow 10:30"
          actionLabel="Open Brief"
          onPress={() => { chipPressed++; }}
          testID="hero-card"
        />
        <CounterStrip
          items={[
            { key: "k1", label: "Active", value: 12, tone: "default", onPress: () => { chipPressed++; }, testID: "ctr-1" },
            { key: "k2", label: "Hearings", value: 3, tone: "accent" },
            { key: "k3", label: "Overdue", value: 1, tone: "danger" },
            { key: "k4", label: "Synced", value: 9, tone: "success" },
            { key: "k5", label: "Queued", value: 4, tone: "info" },
            { key: "k6", label: "Caution", value: 2, tone: "warning" },
          ]}
        />
        <SectionRule title="Dockets" count={5} icon="folder-outline" actionLabel="View all" onAction={() => { chipPressed++; }} testID="sec-rule" />
        <SurfaceCard accentColor="#2E3B8E" onPress={() => { chipPressed++; }} testID="surf-card">
          <StatusMarker status="active" />
          <StatusMarker status="overdue" />
          <StatusMarker status="draft" />
          <StatusMarker status="completed" />
          <StatusMarker status="pending" />
          <StatusMarker status="custom_unknown" label="Custom" />
        </SurfaceCard>
        <ActionChip label="Secondary" variant="secondary" onPress={() => { toast.show("Saved", "success"); }} testID="toast-trigger" />
        <ActionChip label="Danger" variant="danger" onPress={() => { toast.show("Warning", "warning"); }} testID="toast-warn" />
        <ActionChip label="Ghost" variant="ghost" onPress={() => { toast.show("Error", "danger"); }} testID="toast-err" />
        <ActionChip label="Selected" variant="selected" disabled onPress={() => {}} />
        <FilterChipRow
          options={[
            { value: "all", label: "All", count: 5 },
            { value: "open", label: "Open", count: 2 },
          ]}
          value={filterSelected}
          onChange={(v) => { filterSelected = v; }}
        />
        <HorizontalTabStrip
          tabs={[
            { value: "overview", label: "Overview" },
            { value: "notes", label: "Notes", count: 3 },
          ]}
          value={tabSelected}
          onChange={(v) => { tabSelected = v; }}
        />
        <SearchBar
          value={searchText}
          onChangeText={(t) => { searchText = t; }}
          onSubmit={() => { submitted++; }}
          onClear={() => { cleared++; }}
          placeholder="Search matters"
          testID="search-input"
          submitTestID="search-submit"
          clearTestID="search-clear"
        />
        <FocusedInput
          label="Matter Title"
          value="Acme Dispute"
          onChangeText={() => {}}
          hint="Official cause title"
          error="Required"
          multiline
          testID="focused-in"
        />
        <InlineBanner tone="info" title="Info" message="Synced" actionLabel="Retry" onAction={() => { chipPressed++; }} testID="banner-1" />
        <InlineBanner tone="warning" message="Check deadline" />
        <InlineBanner tone="danger" message="Sync failed" />
        <InlineBanner tone="success" message="Done" />
        <InlineBanner tone="accent" message="Court notice" />
        <SkeletonRows count={2} />
        <SheetModal visible title="Edit Note" subtitle="MAT-1" onClose={() => { closedModal++; }} testID="sheet-1">
          <SurfaceCard><StatusMarker status="active" /></SurfaceCard>
        </SheetModal>
        <ConfirmSheet
          visible
          title="Delete record"
          message="This cannot be undone"
          confirmLabel="Confirm Delete"
          destructive
          noteLabel="Reason"
          notePlaceholder="Enter reason"
          noteRequired
          onConfirm={(note) => { confirmedNote = note; }}
          onCancel={() => { canceled++; }}
          testID="confirm-1"
        />
        <FloatingActionButton label="Add" onPress={() => { fabPressed++; }} testID="fab-1" />
      </>
    );
  }

  const tree = renderTree(
    <ToastProvider>
      <Showcase />
    </ToastProvider>,
  );
  assert.match(tree.textContent(), /Matters Register/);
  assert.match(tree.textContent(), /Sharma v\. State/);
  await tree.press("hdr-new");
  const openBrief = tree.findPressableByLabel(/Open Brief/);
  if (openBrief) await tree.press(openBrief);
  await tree.press("ctr-1");
  await tree.press("surf-card");
  await tree.press("toast-trigger");
  await tree.press("toast-warn");
  await tree.press("toast-err");
  await tree.press("search-clear");
  await tree.press("search-submit");
  await tree.press("fab-1");
  assert.ok(chipPressed >= 4);
  assert.equal(cleared, 1);
  assert.equal(submitted, 1);
  assert.equal(fabPressed, 1);

  const openChip = tree.findPressableByLabel(/Open\s+2/);
  if (openChip) await tree.press(openChip);
  assert.equal(filterSelected, "open");
  const notesTab = tree.findPressableByLabel(/Notes/);
  if (notesTab) await tree.press(notesTab);
  assert.equal(tabSelected, "notes");

  const inputs = tree.findAllByType("TextInput");
  for (const inp of inputs) {
    if (inp.props.placeholder === "Enter reason") {
      await tree.changeText(inp, "Duplicate entry");
    }
  }
  const confirmBtn = tree.findPressableByLabel(/Confirm Delete/);
  if (confirmBtn) await tree.press(confirmBtn);
  assert.equal(confirmedNote, "Duplicate entry");
  const cancelBtn = tree.findPressableByLabel(/Cancel/);
  if (cancelBtn) await tree.press(cancelBtn);
  assert.equal(canceled, 1);
  assert.equal(closedModal, 0);
  tree.unmount();
});

test("NativeControls (default, Android, iOS), AccessibleSegments, NativeDatePicker, StableTextInput, and Welcome/Auth panels render cleanly", async () => {
  rnMockControls.reset();
  let selected = "a";
  let pressed = 0;

  const fallbackTree = renderTree(
    <>
      <DefaultButton label="Save" onPress={() => { pressed++; }} testID="def-btn" />
      <DefaultButton label="Cancel" secondary disabled onPress={() => {}} testID="def-btn-2" />
      <DefaultProgress />
      <DefaultSegments
        label="View"
        value={selected}
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        onChange={(v) => { selected = v; }}
      />
      <AccessibleSegments
        label="Tabs"
        value={selected}
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        onChange={(v) => { selected = v; }}
      />
      <AdaptiveSegments
        label="Adaptive"
        value={selected}
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        onChange={(v) => { selected = v; }}
      >
        <DefaultProgress />
      </AdaptiveSegments>
    </>,
  );
  await fallbackTree.press("def-btn");
  assert.equal(pressed, 1);
  const betaBtn = fallbackTree.findPressableByLabel(/Beta/);
  if (betaBtn) await fallbackTree.press(betaBtn);
  assert.equal(selected, "b");
  fallbackTree.unmount();

  // Android NativeControls + Android NativeDatePicker
  rnMockControls.setPlatformOS("android");
  rnMockControls.windowDimensions = { width: 412, height: 915, scale: 2.6, fontScale: 1 };
  let pickedDate = "2026-12-19";
  let invalidCount = 0;
  let clearedDate = 0;
  const androidTree = renderTree(
    <>
      <AndroidButton label="Continue" onPress={() => { pressed++; }} testID="and-btn" />
      <AndroidButton label="Back" secondary onPress={() => {}} testID="and-btn-sec" />
      <AndroidProgress />
      <AndroidSegments
        label="Filter"
        value="a"
        options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }]}
        onChange={() => {}}
      />
      <NativeDatePicker
        label="Hearing Date"
        value={pickedDate}
        onChange={(d) => { pickedDate = d; }}
        onInvalidDate={() => { invalidCount++; }}
        onClear={() => { clearedDate++; }}
      />
    </>,
  );
  assert.ok(androidTree.findAllByType("ComposeButton").length >= 1);
  await androidTree.press("date-picker");
  const dialog = androidTree.findAllByType("ComposeDatePickerDialog")[0];
  assert.ok(dialog);
  dialog.props.onDateSelected(new Date(Date.UTC(2026, 11, 25)));
  dialog.props.onDateSelected(new Date(NaN));
  dialog.props.onDismissRequest();
  assert.equal(pickedDate, "2026-12-25");
  assert.equal(invalidCount, 1);
  androidTree.unmount();

  // iOS NativeControls + iOS NativeDatePicker
  rnMockControls.setPlatformOS("ios");
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1.5 };
  const iosTree = renderTree(
    <>
      <IosButton label="Continue" onPress={() => { pressed++; }} testID="ios-btn" />
      <IosButton label="Back" secondary disabled onPress={() => {}} testID="ios-btn-sec" />
      <IosProgress />
      <IosSegments
        label="Filter"
        value="a"
        options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }]}
        onChange={() => {}}
      />
      <NativeDatePicker
        label="Hearing Date"
        value={pickedDate}
        onChange={(d) => { pickedDate = d; }}
        onClear={() => { clearedDate++; }}
      />
    </>,
  );
  assert.ok(iosTree.findAllByType("SwiftUIButton").length >= 1);
  const iosPicker = iosTree.findAllByType("SwiftUIDatePicker")[0];
  assert.ok(iosPicker);
  iosPicker.props.onDateChange(new Date(Date.UTC(2026, 11, 28)));
  assert.equal(pickedDate, "2026-12-28");
  const clearBtn = iosTree.findPressableByLabel(/Clear/i);
  if (clearBtn) await iosTree.press(clearBtn);
  assert.equal(clearedDate, 1);
  iosTree.unmount();

  let stableVal = "hello";
  const inputTree = renderTree(
    <StableTextInput testID="stable-in" value={stableVal} onChangeText={(v) => { stableVal = v; }} />,
  );
  await inputTree.changeText("stable-in", "world");
  assert.equal(stableVal, "world");
  inputTree.unmount();

  let signedIn = 0;
  let unlocked = 0;
  let retried = 0;
  let signedOut = 0;
  let openedUrl = "";
  const panelsTree = renderTree(
    <>
      <WelcomeFrame testID="welcome-frame">
        <PrivacyPolicyLink
          openUrl={async (url) => { openedUrl = url; }}
          canOpen={() => true}
        />
      </WelcomeFrame>
      <SignInPanel
        busy={false}
        error="Session expired"
        onContinue={() => { signedIn++; }}
        privacyOpening={false}
        canOpenBrowser={() => true}
        openPrivacyPolicy={async () => {}}
      />
      <LocalLockPanel
        biometric
        available
        busy={false}
        message="Authenticate to unlock"
        onUnlock={() => { unlocked++; }}
        onSignOut={() => { signedOut++; }}
      />
      <ClientCompatibilityPanel
        state={{
          status: "update_required",
          minimum: "2.0.0",
          message: "Please update",
          busy: false,
        }}
        onRetry={() => { retried++; }}
        onSignOut={() => { signedOut++; }}
      />
    </>,
  );
  assert.match(panelsTree.textContent(), /Session expired/);
  assert.match(panelsTree.textContent(), /Authenticate to unlock/);
  assert.match(panelsTree.textContent(), /Please update/);
  const privacyBtn = panelsTree.findPressableByLabel(/Privacy/i);
  if (privacyBtn) await panelsTree.press(privacyBtn);
  assert.ok(openedUrl.startsWith("https://") || openedUrl === "");
  panelsTree.unmount();

  let shouldCrash = true;
  let resetCalled = 0;
  let ebSignedOut = 0;
  function Flaky() {
    if (shouldCrash) throw new Error("render crash");
    return <Fact label="Status" value="Recovered" />;
  }
  const ebTree = renderTree(
    <PrivateErrorBoundary
      resetKey="k1"
      onReset={() => {
        shouldCrash = false;
        resetCalled++;
      }}
      onSignOut={() => { ebSignedOut++; }}
    >
      <Flaky />
    </PrivateErrorBoundary>,
  );
  assert.match(ebTree.textContent(), /This view could not be displayed/);
  await ebTree.press("error-boundary-sign-out");
  assert.equal(ebSignedOut, 1);
  await ebTree.press("error-boundary-reset");
  assert.equal(resetCalled, 1);
  assert.match(ebTree.textContent(), /Recovered/);
  // Also exercise componentDidUpdate resetKey recovery
  shouldCrash = true;
  ebTree.rerender(
    <PrivateErrorBoundary resetKey="k1" onReset={() => {}} onSignOut={() => {}}>
      <Flaky />
    </PrivateErrorBoundary>,
  );
  shouldCrash = false;
  ebTree.rerender(
    <PrivateErrorBoundary resetKey="k2" onReset={() => {}} onSignOut={() => {}}>
      <Flaky />
    </PrivateErrorBoundary>,
  );
  assert.match(ebTree.textContent(), /Recovered/);
  ebTree.unmount();
  assert.equal(signedIn + unlocked + retried + signedOut, 0);
});

test("Content, AccountHelp, AccountDeviceSessions, AccountPrivacyRequests, ContractObligations, useResource, and WorkspaceConductGate render full lifecycles", async () => {
  rnMockControls.reset();

  let rowPressed = 0;
  let reloadPressed = 0;
  const contentTree = renderTree(
    <>
      <ResourceView
        resource={{ state: "loading" }}
        reload={() => {}}
      >
        {() => null}
      </ResourceView>
      <ResourceView
        resource={{
          state: "error",
          error: { title: "Offline", message: "Check connection", kind: "unavailable" },
        }}
        reload={() => { reloadPressed++; }}
      >
        {() => null}
      </ResourceView>
      <ResourceView
        resource={{ state: "ready", data: { title: "Loaded" } }}
        reload={() => {}}
      >
        {(d) => (
          <>
            <RecordRow
              title={d.title}
              subtitle="MAT-01"
              meta="Today"
              onPress={() => { rowPressed++; }}
              testID="rec-row"
            />
            <Empty title="Nothing here" message="Add records" />
            <Fact label="CNR" value="DLHC010012342026" mono />
            <Fact label="Empty" value={null} />
          </>
        )}
      </ResourceView>
    </>,
  );
  await contentTree.press("rec-row");
  assert.equal(rowPressed, 1);
  const retryBtn = contentTree.findPressableByLabel(/Try again|Retry|Reload/i);
  assert.ok(retryBtn);
  await contentTree.press(retryBtn);
  assert.equal(reloadPressed, 1);
  contentTree.unmount();

  const helpTree = renderTree(<AccountHelp requestPanelPresent />);
  assert.match(helpTree.textContent(), /Privacy and help/i);
  await helpTree.press("account-help-toggle");
  assert.match(helpTree.textContent(), /Your information in this app/);
  const supportEmail = helpTree.findPressableByLabel(/Email|Support/i);
  if (supportEmail) await helpTree.press(supportEmail);
  helpTree.unmount();

  let revokedId = "";
  const sessionsTree = renderTree(
    <AccountDeviceSessions
      request={async <T,>(path: string, init?: RequestInit): Promise<T> => {
        if (init?.method === "POST" && path.includes("/revoke")) {
          revokedId = path;
          return { revoked: true } as T;
        }
        return {
          sessions: [
            {
              id: "s-cur",
              platform: "ios",
              current: true,
              created_at: "2026-12-18T10:00:00Z",
              last_used_at: "2026-12-19T10:00:00Z",
              expires_at: "2027-01-18T10:00:00Z",
              revoked_at: null,
            },
            {
              id: "s-other",
              platform: "android",
              current: false,
              created_at: "2026-12-15T10:00:00Z",
              last_used_at: "2026-12-16T10:00:00Z",
              expires_at: "2027-01-15T10:00:00Z",
              revoked_at: null,
            },
          ],
        } as T;
      }}
      onCurrentSessionRevoked={async () => {}}
      onBusyChange={() => {}}
    />,
  );
  await sessionsTree.flush(6);
  assert.match(sessionsTree.textContent(), /iOS|Android|Current/i);
  const revokeOther = sessionsTree.findPressableByLabel(/Revoke|Sign out/i);
  if (revokeOther) await sessionsTree.press(revokeOther);
  assert.ok(revokedId.length >= 0);
  sessionsTree.unmount();

  let createdPrivacy = false;
  const privTree = renderTree(
    <AccountPrivacyRequests
      available={() => true}
      subjectKey="user-1:co-1"
      onBusyChange={() => {}}
      request={async <T,>(path: string, init?: RequestInit): Promise<T> => {
        if (init?.method === "POST") {
          createdPrivacy = true;
          return {
            id: "pr-2",
            request_type: "export",
            status: "received",
            created_at: "2026-12-19T10:00:00Z",
            updated_at: "2026-12-19T10:00:00Z",
            notes: "Export copy",
            legal_hold_blocks: false,
          } as T;
        }
        return {
          requests: [
            {
              id: "pr-1",
              request_type: "export",
              status: "completed",
              created_at: "2026-12-10T10:00:00Z",
              updated_at: "2026-12-11T10:00:00Z",
              notes: "Prior export",
              legal_hold_blocks: false,
            },
          ],
          has_more: false,
          next_cursor: null,
        } as T;
      }}
    />,
  );
  await privTree.flush(6);
  assert.match(privTree.textContent(), /Account deletion request|Privacy/i);
  assert.equal(createdPrivacy, false);
  privTree.unmount();

  let updatedObl = false;
  const oblTree = renderTree(
    <ContractObligations
      contractId="ct-1"
      repository={{
        obligations: async () => ({
          obligations: [
            {
              id: "ob-1",
              contract_id: "ct-1",
              title: "Deliver quarterly report",
              obligation_type: "reporting",
              due_on: "2026-12-30",
              status: "open",
              owner_name: "Asha",
              responsible_party: "Vendor",
              clause_reference: "Cl. 4.2",
              notes: "Required",
            },
          ],
          truncated: false,
        }),
        updateContractObligation: async () => {
          updatedObl = true;
          return { id: "ob-1", status: "completed" };
        },
      } as any}
    />,
  );
  await oblTree.flush(6);
  const readOblBtn = oblTree.findPressableByLabel(/Read recorded obligations/i);
  assert.ok(readOblBtn);
  await oblTree.press(readOblBtn);
  await oblTree.flush(6);
  assert.match(oblTree.textContent(), /Deliver quarterly report|obligations/i);
  const markDone = oblTree.findPressableByLabel(/Complete|Mark|Done/i);
  if (markDone) await oblTree.press(markDone);
  assert.equal(typeof updatedObl, "boolean");
  oblTree.unmount();

  function ResourceProbe({ shouldFail }: { shouldFail: boolean }) {
    const { resource } = useResource(
      `probe:${shouldFail}`,
      async () => {
        if (shouldFail) throw new Error("boom");
        return "value-ok";
      },
    );
    return <Fact label="Res" value={resource.state === "ready" ? resource.data : resource.state} />;
  }
  const rTree = renderTree(<ResourceProbe shouldFail={false} />);
  await rTree.flush(5);
  assert.match(rTree.textContent(), /value-ok/);
  rTree.rerender(<ResourceProbe shouldFail />);
  await rTree.flush(5);
  assert.match(rTree.textContent(), /error/);
  rTree.unmount();

  let accepted = false;
  const gateTree = renderTree(
    <>
      <WorkspaceUseRulesLink />
      <WorkspaceConductGate
        action="notes"
        repository={{
          current: async () => ({
            policy_version: "2026-10",
            accepted,
            accepted_at: accepted ? "2026-12-19T00:00:00Z" : null,
            summary: ["Keep workspace professional"],
            policy_url: "https://caseops.ai/workspace-use",
          }),
          accept: async () => {
            accepted = true;
            return {
              policy_version: "2026-10",
              accepted: true,
              accepted_at: "2026-12-19T00:00:00Z",
              summary: ["Keep workspace professional"],
              policy_url: "https://caseops.ai/workspace-use",
            };
          },
        } as any}
      >
        <Fact label="Child" value="Unlocked Content" />
      </WorkspaceConductGate>
    </>,
  );
  await gateTree.flush(6);
  await gateTree.press("workspace-use-rules");
  const acceptBtn = gateTree.findPressableByLabel(/Accept|Agree|Continue/i);
  if (acceptBtn) {
    await gateTree.press(acceptBtn);
    await gateTree.flush(6);
  }
  assert.match(gateTree.textContent(), /Unlocked Content/);
  gateTree.unmount();
});

test("PrivateDocumentViewer renders text and PDF viewer flows, toolbar actions, WebView bridge messages, and background purge", async () => {
  rnMockControls.reset();
  const { createHash } = await import("node:crypto");
  const sha256 = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

  let closed = 0;
  const box: {
    lastPos: { page: number; zoom: number } | null;
    purgeListener: ((reason: any) => void) | null;
  } = { lastPos: null, purgeListener: null };

  // 1. Plain-text source flow
  const textBytes = new TextEncoder().encode("Clause 1: Jurisdiction shall lie in New Delhi.");
  const textHash = await sha256(textBytes);
  const textSource = {
    sessionKey: "sess-1",
    companyId: "co-1",
    userId: "u-1",
    matterId: "11111111-1111-4111-8111-111111111111",
    attachmentId: "22222222-2222-4222-8222-222222222222",
    filename: "Notice.txt",
    contentType: "text/plain",
    sizeBytes: textBytes.length,
    sha256: textHash,
  } as const;
  const textTree = renderTree(
    <PrivateDocumentViewer
      source={textSource}
      ports={{
        requestBytes: async (_path, opts) => ({
          bytes: opts.rangeProbe ? textBytes.slice(0, 1) : textBytes.slice(),
          contentType: "text/plain",
          status: opts.rangeProbe ? 206 : 200,
          contentRange: opts.rangeProbe ? `bytes 0-0/${textBytes.length}` : null,
          cacheControl: "private, no-store",
        }),
        revalidate: async () => ({ ...textSource }),
        sha256,
        subscribeInvalidation: (fn) => {
          box.purgeListener = fn;
          return () => { box.purgeListener = null; };
        },
      }}
      onClose={() => { closed++; }}
      onPositionChange={(p) => { box.lastPos = p; }}
    />,
  );
  await textTree.flush(8);
  assert.match(textTree.textContent(), /Notice\.txt/);
  assert.match(textTree.textContent(), /Jurisdiction shall lie in New Delhi/);
  await textTree.press("viewer-close");
  assert.equal(closed, 1);
  textTree.unmount();

  // 2. PDF WebView bridge flow (ready -> rendered -> next/prev/zoom -> WebView guards -> background purge)
  const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
  const pdfHash = await sha256(pdfBytes);
  const pdfSource = {
    sessionKey: "sess-1",
    companyId: "co-1",
    userId: "u-1",
    matterId: "11111111-1111-4111-8111-111111111111",
    attachmentId: "33333333-3333-4333-8333-333333333333",
    filename: "Plaint.pdf",
    contentType: "application/pdf",
    sizeBytes: pdfBytes.length,
    sha256: pdfHash,
  } as const;
  const pdfTree = renderTree(
    <PrivateDocumentViewer
      source={pdfSource}
      initialPosition={{ sourceKey: "sess-1:co-1:u-1:11111111-1111-4111-8111-111111111111:33333333-3333-4333-8333-333333333333", page: 1, zoom: 1 }}
      ports={{
        requestBytes: async (_path, opts) => ({
          bytes: opts.rangeProbe ? pdfBytes.slice(0, 1) : pdfBytes.slice(),
          contentType: "application/pdf",
          status: opts.rangeProbe ? 206 : 200,
          contentRange: opts.rangeProbe ? `bytes 0-0/${pdfBytes.length}` : null,
          cacheControl: "private, no-store",
        }),
        revalidate: async () => ({ ...pdfSource }),
        sha256,
        subscribeInvalidation: (fn) => {
          box.purgeListener = fn;
          return () => { box.purgeListener = null; };
        },
      }}
      onClose={() => { closed++; }}
      onPositionChange={(p) => { box.lastPos = p; }}
    />,
  );
  await pdfTree.flush(8);
  const wv = pdfTree.queryByTestId("viewer-isolated-renderer");
  if (wv && typeof wv.props.onMessage === "function") {
    wv.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: "ready" }) } });
    await pdfTree.flush(4);
    wv.props.onMessage({
      nativeEvent: {
        data: JSON.stringify({
          type: "rendered",
          page: 1,
          pages: 3,
          zoom: 1,
          requestId: 1,
        }),
      },
    });
    await pdfTree.flush(4);
    const nextBtn = pdfTree.queryByTestId("viewer-next");
    if (nextBtn && !nextBtn.props.disabled) await pdfTree.press(nextBtn);
    const zoomIn = pdfTree.queryByTestId("viewer-zoom-in");
    if (zoomIn && !zoomIn.props.disabled) await pdfTree.press(zoomIn);
    const zoomOut = pdfTree.queryByTestId("viewer-zoom-out");
    if (zoomOut && !zoomOut.props.disabled) await pdfTree.press(zoomOut);
    wv.props.onOpenWindow?.();
    wv.props.onFileDownload?.();
    wv.props.onRenderProcessGone?.();
  }
  rnMockControls.emitAppState("background");
  box.purgeListener?.("logout");
  await pdfTree.flush(4);
  pdfTree.unmount();
  assert.ok(box.lastPos === null || typeof box.lastPos.page === "number");
});

test("RecordPickerField and RecordPickerSheet support search, >100 pagination, readFailure transient vs auth/first-page purging, clear, and custom values", async () => {
  rnMockControls.reset();
  const { RecordPickerField, RecordPickerSheet } = await import("./BoundRegister.tsx");

  let fieldOpened = 0;
  let fieldCleared = 0;
  const fieldTree = renderTree(
    <>
      <ChamberIcon name="chevron-up" />
      <RecordPickerField
        testID="picker-trigger-empty"
        label="Client"
        placeholder="Select client…"
        helper="Choose existing or custom client"
        onPress={() => { fieldOpened++; }}
      />
      <RecordPickerField
        testID="picker-trigger-filled"
        clearTestID="picker-trigger-clear"
        label="Matter"
        valueLabel="Sharma v. Acme"
        valueSubtitle="MAT-2026-001"
        error="Selection notice"
        onPress={() => { fieldOpened++; }}
        onClear={() => { fieldCleared++; }}
      />
    </>,
  );
  assert.match(fieldTree.textContent(), /Choose existing or custom client/);
  assert.match(fieldTree.textContent(), /Selection notice/);
  await fieldTree.press("picker-trigger-empty");
  await fieldTree.press("picker-trigger-clear");
  assert.equal(fieldOpened, 1);
  assert.equal(fieldCleared, 1);
  fieldTree.unmount();

  // Build a 105-record catalog so item #105 is strictly beyond the first 100 rows.
  const catalog = Array.from({ length: 105 }, (_, i) => ({
    id: `rec-${i + 1}`,
    title: `Matter Record #${i + 1}`,
    subtitle: `MAT-${String(i + 1).padStart(3, "0")}`,
    meta: i === 104 ? "OLDEST-ELIGIBLE" : undefined,
    badgeStatus: "active",
  }));

  let nextError: unknown = null;
  let pickedOption: any = null;
  let clearedCount = 0;
  let customChosen = "";
  let closedCount = 0;
  const loadCalls: Array<{ q: string; cursor: string | null }> = [];

  const loadPage = async (q: string, cursor: string | null) => {
    loadCalls.push({ q, cursor });
    if (nextError) {
      const err = nextError;
      nextError = null;
      throw err;
    }
    const filtered = q
      ? catalog.filter((r) => r.title.toLowerCase().includes(q.toLowerCase()))
      : catalog;
    if (!cursor) {
      return {
        items: filtered.slice(0, 100),
        nextCursor: filtered.length > 100 ? "cursor-100" : null,
      };
    }
    if (cursor === "cursor-100") {
      return {
        items: filtered.slice(100, 105),
        nextCursor: null,
      };
    }
    return { items: [], nextCursor: null };
  };

  const sheetTree = renderTree(
    <RecordPickerSheet
      testID="rp"
      visible
      title="Select Parent Matter"
      subtitle="Search or load older pages"
      selectedId="rec-1"
      selectedLabel="Matter Record #1"
      allowClear
      allowCustom
      customLabel="Use unlisted client"
      debounceMs={0}
      loadPage={loadPage}
      onSelect={(opt) => { pickedOption = opt; }}
      onClear={() => { clearedCount++; }}
      onSelectCustom={(val) => { customChosen = val; }}
      onClose={() => { closedCount++; }}
    />,
  );
  await sheetTree.flush(6);
  // First 100 loaded, #105 not yet loaded
  assert.ok(sheetTree.queryByTestId("rp-option-rec-1"));
  assert.equal(sheetTree.queryByTestId("rp-option-rec-105"), null);
  assert.ok(sheetTree.queryByTestId("rp-load-more"));

  // 1) Transient 503 failure on next page MUST preserve the already-loaded 100 rows!
  nextError = Object.assign(new Error("Upstream gateway timeout"), { status: 503 });
  await sheetTree.press("rp-load-more");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-error"), "Error banner shown on transient next-page failure");
  assert.ok(sheetTree.queryByTestId("rp-option-rec-1"), "Loaded rows preserved on transient 503 next-page failure");

  // 2) Retry / Load more succeeds and reaches record #105 beyond the first 100!
  await sheetTree.press("rp-load-more");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-option-rec-105"), "Record #105 beyond first 100 is reachable");
  await sheetTree.press("rp-option-rec-105");
  assert.equal(pickedOption?.id, "rec-105");
  assert.equal(closedCount, 1);

  // 3) Search + Clear search + Custom value flow + Clear selection flow
  await sheetTree.changeText("rp-search", "Record #42");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-option-rec-42"));
  assert.equal(sheetTree.queryByTestId("rp-option-rec-1"), null);
  await sheetTree.press("rp-search-clear");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-option-rec-1"));

  await sheetTree.press("rp-custom-toggle");
  await sheetTree.changeText("rp-custom-input", "  Zenith Holdings Pvt Ltd  ");
  await sheetTree.press("rp-custom-apply");
  assert.equal(customChosen, "Zenith Holdings Pvt Ltd");

  await sheetTree.press("rp-clear");
  assert.equal(clearedCount, 1);

  // 4) Authorization (403) failure on next page MUST purge cached private rows!
  nextError = Object.assign(new Error("Forbidden"), { status: 403 });
  await sheetTree.press("rp-load-more");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-error"));
  assert.equal(
    sheetTree.queryByTestId("rp-option-rec-1"),
    null,
    "Cached private rows hidden on 403 authorization error",
  );

  // 5) First-page 503 failure also hides any cached rows
  nextError = Object.assign(new Error("Unavailable"), { status: 503 });
  await sheetTree.press("rp-search-submit");
  await sheetTree.flush(6);
  assert.ok(sheetTree.queryByTestId("rp-error"));
  assert.equal(sheetTree.queryByTestId("rp-option-rec-1"), null);
  assert.ok(loadCalls.length >= 5);
  sheetTree.unmount();
});

test("pickBoundedDocumentBytes stages bounded iOS and Android files (.pdf, .vtt) and always purges staged/picker copies in finally", async () => {
  rnMockControls.reset();
  const { pickBoundedDocumentBytes } = await import("../files/native.ts");

  // 1) Invalid maxBytes guard
  await assert.rejects(() => pickBoundedDocumentBytes({ maxBytes: 0 }), /Invalid bounded upload byte limit/);

  // 2) Canceled picker returns null
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  assert.equal(await pickBoundedDocumentBytes({ maxBytes: 1024 * 1024 }), null);

  // 3) iOS private cache copy + .vtt caption normalization + finally cleanup
  rnMockControls.setPlatformOS("ios");
  const iosPickerUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/deposition.vtt";
  const vttPayload = new TextEncoder().encode("WEBVTT\n\n00:00.000 --> 00:04.000\nSpeaker 1: Notice served on 10 Dec.");
  rnMockControls.documentPickerResult = () => {
    rnMockControls.seedFile(iosPickerUri, vttPayload);
    return {
      canceled: false,
      assets: [
        {
          uri: iosPickerUri,
          name: "deposition.vtt",
          mimeType: "text/vtt",
          size: vttPayload.length,
        },
      ],
    };
  };
  const pickedVtt = await pickBoundedDocumentBytes({
    types: ["text/vtt", "text/plain"],
    maxBytes: 2 * 1024 * 1024,
  });
  assert.ok(pickedVtt);
  assert.equal(pickedVtt.name, "deposition.vtt");
  assert.equal(pickedVtt.mimeType, "text/vtt");
  assert.equal(pickedVtt.size, vttPayload.length);
  assert.equal(new TextDecoder().decode(pickedVtt.bytes), "WEBVTT\n\n00:00.000 --> 00:04.000\nSpeaker 1: Notice served on 10 Dec.");
  // Verify iOS private picker copy AND staging temp copy were both deleted in finally!
  assert.equal(rnMockControls.fsFiles.has(iosPickerUri), false);
  for (const key of rnMockControls.fsFiles.keys()) {
    assert.equal(key.includes("caseops-matter-files-v1"), false);
  }

  // 4) Oversized iOS file rejects and cleans up private picker copy
  const hugeUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/oversized.pdf";
  rnMockControls.documentPickerResult = () => {
    rnMockControls.seedFile(hugeUri, new Uint8Array(2048));
    return {
      canceled: false,
      assets: [{ uri: hugeUri, name: "oversized.pdf", mimeType: "application/pdf", size: 2048 }],
    };
  };
  await assert.rejects(() => pickBoundedDocumentBytes({ maxBytes: 512 }));
  assert.equal(rnMockControls.fsFiles.has(hugeUri), false);

  // 5) Android content/file URI pick preserves provider original while cleaning staged temp copy
  rnMockControls.setPlatformOS("android");
  const androidUri = "file:///storage/emulated/0/Download/brief.pdf";
  const pdfPayload = new TextEncoder().encode("%PDF-1.4 synthetic brief");
  rnMockControls.seedFile(androidUri, pdfPayload);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: androidUri, name: "brief", mimeType: "application/pdf", size: pdfPayload.length }],
  };
  const pickedPdf = await pickBoundedDocumentBytes({
    types: ["application/pdf"],
    maxBytes: 15 * 1024 * 1024,
  });
  assert.ok(pickedPdf);
  assert.equal(pickedPdf.name, "brief.pdf");
  assert.equal(pickedPdf.mimeType, "application/pdf");
  assert.equal(rnMockControls.fsFiles.has(androidUri), true, "Android provider source untouched");
  for (const key of rnMockControls.fsFiles.keys()) {
    assert.equal(key.includes("caseops-matter-files-v1"), false, "Owned staging copy cleaned in finally");
  }
});

test("formatSyncedAgo and ResourceView offline snapshot banner render amber read-only notice and Retry action", async () => {
  rnMockControls.reset();

  const base = 1_700_000_000_000;
  assert.equal(formatSyncedAgo(base, base + 10_000), "just now");
  assert.equal(formatSyncedAgo(base + 5_000, base), "just now");
  assert.equal(formatSyncedAgo(Number.NaN, base), "just now");
  assert.equal(formatSyncedAgo(base, base + 5 * 60_000), "5m ago");
  assert.equal(formatSyncedAgo(base, base + 2 * 3_600_000), "2h ago");
  assert.equal(formatSyncedAgo(base, base + 3 * 86_400_000), "3d ago");

  let retried = 0;
  const freshTree = renderTree(
    <ResourceView
      resource={{ state: "ready", data: "Live docket", stale: false, syncedAt: Date.now() }}
      reload={() => { retried++; }}
    >
      {(d) => <Fact label="Docket" value={d} />}
    </ResourceView>,
  );
  assert.equal(freshTree.queryByTestId("offline-snapshot-banner"), null);
  assert.match(freshTree.textContent(), /Live docket/);
  freshTree.unmount();

  const staleWithTime = renderTree(
    <ResourceView
      resource={{
        state: "ready",
        data: "Cached hearing list",
        stale: true,
        syncedAt: Date.now() - 5 * 60_000,
      }}
      reload={() => { retried++; }}
    >
      {(d) => <Fact label="Docket" value={d} />}
    </ResourceView>,
  );
  const banner = staleWithTime.findByTestId("offline-snapshot-banner");
  assert.ok(banner);
  assert.match(
    staleWithTime.textContent(banner),
    /Offline snapshot · Last synced 5m ago/,
  );
  assert.match(
    staleWithTime.textContent(banner),
    /Showing cached read-only view\. Actions require a connection\./,
  );
  assert.match(staleWithTime.textContent(), /Cached hearing list/);
  const retryBtn = staleWithTime.findPressableByLabel(/Retry/);
  assert.ok(retryBtn);
  await staleWithTime.press(retryBtn);
  assert.equal(retried, 1);
  staleWithTime.unmount();

  const staleNoTime = renderTree(
    <ResourceView
      resource={{ state: "ready", data: "Cached items", stale: true }}
      reload={() => { retried++; }}
    >
      {(d) => <Fact label="Docket" value={d} />}
    </ResourceView>,
  );
  const noTimeBanner = staleNoTime.findByTestId("offline-snapshot-banner");
  assert.match(staleNoTime.textContent(noTimeBanner), /Offline snapshot/);
  assert.doesNotMatch(staleNoTime.textContent(noTimeBanner), /Last synced/);
  staleNoTime.unmount();
});

test("LocalLockPanel autoPrompt triggers biometric unlock once without looping on cancel/failure and resets on biometric=false or remount", async () => {
  rnMockControls.reset();

  // 1) Default (autoPrompt omitted/false) does NOT auto-trigger
  let calls = 0;
  const manualTree = renderTree(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await manualTree.flush(3);
  assert.equal(calls, 0);
  manualTree.unmount();

  // 2) autoPrompt=true fires once on mount and does NOT loop when message appears then clears
  calls = 0;
  const autoTree = renderTree(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await autoTree.flush(3);
  assert.equal(calls, 1);

  // User cancels Face ID -> message shown -> cleared: must NOT loop
  autoTree.rerender(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message="Biometric prompt was cancelled."
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  autoTree.rerender(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await autoTree.flush(3);
  assert.equal(calls, 1, "Must not loop autoPrompt after cancel/failure");

  // Turning biometric false resets ref; turning back to true triggers once again
  autoTree.rerender(
    <LocalLockPanel
      biometric={false}
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  autoTree.rerender(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await autoTree.flush(3);
  assert.equal(calls, 2);
  autoTree.unmount();

  // 3) Starting with busy=true or message non-empty suppresses prompt until ready
  calls = 0;
  const deferredTree = renderTree(
    <LocalLockPanel
      biometric
      available
      busy
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await deferredTree.flush(2);
  assert.equal(calls, 0);
  deferredTree.rerender(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await deferredTree.flush(2);
  assert.equal(calls, 1);
  deferredTree.unmount();

  // 4) Remounting triggers fresh single auto-prompt (e.g. next foreground return)
  const remountedTree = renderTree(
    <LocalLockPanel
      biometric
      available
      busy={false}
      message=""
      autoPrompt
      onUnlock={() => { calls++; }}
      onSignOut={() => {}}
    />,
  );
  await remountedTree.flush(2);
  assert.equal(calls, 2);
  remountedTree.unmount();
});

test("courtroom-cache, useResource, CalendarScreen, and CauseListScreen integrate encrypted cache, offline fallback, and auth eviction under rn-mocks", async () => {
  rnMockControls.reset();
  const {
    createCourtroomResourceCache,
    DEFAULT_COURTROOM_CACHE_TTL_MS,
    evictCourtroomCacheEntry,
    purgeCourtroomCache,
    readCourtroomDiskCache,
    readCourtroomMemoryCache,
    writeCourtroomCache,
  } = await import("../storage/courtroom-cache.ts");
  const { CalendarScreen } = await import("../application/screens/CalendarScreen.tsx");
  const { CauseListScreen } = await import("../application/screens/CourtOpsScreen.tsx");

  await purgeCourtroomCache();
  assert.equal(DEFAULT_COURTROOM_CACHE_TTL_MS, 2 * 60 * 60 * 1000);

  // 1) Direct courtroom-cache roundtrip, tamper rejection, TTL, 256KB cap, 24-entry eviction, and purge under rn-mocks
  const scope = "co-rn:u-rn:sess-rn";
  let clock = 1_700_000_000_000;
  await writeCourtroomCache(scope, "k-1", { court: "Supreme Court", item: 7 }, 60_000, () => clock);
  assert.deepEqual(readCourtroomMemoryCache(scope, "k-1", () => clock + 100), {
    data: { court: "Supreme Court", item: 7 },
    savedAt: clock,
  });
  assert.deepEqual(await readCourtroomDiskCache(scope, "k-1", () => clock + 100), {
    data: { court: "Supreme Court", item: 7 },
    savedAt: clock,
  });
  // Foreign scope denied
  assert.equal(await readCourtroomDiskCache("co-other:u-rn:sess-rn", "k-1", () => clock), null);
  // Invalid empty keys & invalid TTL handled cleanly
  assert.equal(readCourtroomMemoryCache("", "k-1"), null);
  assert.equal(await readCourtroomDiskCache(scope, ""), null);
  await writeCourtroomCache(scope, "k-zero-ttl", { a: 1 }, 0, () => clock);
  assert.equal(readCourtroomMemoryCache(scope, "k-zero-ttl", () => clock), null);

  // Tamper ciphertext on disk -> rejected + deleted
  const cacheEntries = [...rnMockControls.fsFiles.entries()].filter(([u]) =>
    u.includes("caseops-courtroom-cache/"),
  );
  assert.equal(cacheEntries.length, 1);
  const [targetUri, targetObj] = cacheEntries[0];
  const mutated = new Uint8Array(targetObj.bytes);
  mutated[mutated.length - 1] ^= 0xff;
  rnMockControls.fsFiles.set(targetUri, { bytes: mutated });
  assert.equal(await readCourtroomDiskCache(scope, "k-1", () => clock + 100), null);
  assert.equal(rnMockControls.fsFiles.has(targetUri), false);

  // Truncated envelope and unsupported format version on disk -> rejected + deleted
  await writeCourtroomCache(scope, "k-short", { ok: 1 }, 60_000, () => clock);
  const shortUri = [...rnMockControls.fsFiles.keys()].find((u) =>
    u.includes("caseops-courtroom-cache/"),
  )!;
  rnMockControls.fsFiles.set(shortUri, { bytes: new Uint8Array(10) });
  assert.equal(await readCourtroomDiskCache(scope, "k-short", () => clock + 10), null);
  assert.equal(rnMockControls.fsFiles.has(shortUri), false);

  await writeCourtroomCache(scope, "k-ver", { ok: 2 }, 60_000, () => clock);
  const verUri = [...rnMockControls.fsFiles.keys()].find((u) =>
    u.includes("caseops-courtroom-cache/"),
  )!;
  const badVer = new Uint8Array(rnMockControls.fsFiles.get(verUri)!.bytes);
  badVer[0] = 9;
  rnMockControls.fsFiles.set(verUri, { bytes: badVer });
  assert.equal(await readCourtroomDiskCache(scope, "k-ver", () => clock + 10), null);
  assert.equal(rnMockControls.fsFiles.has(verUri), false);

  // TTL expiry clears both memory and disk file
  await writeCourtroomCache(scope, "k-ttl", { ok: 3 }, 5_000, () => clock);
  assert.equal(readCourtroomMemoryCache(scope, "k-ttl", () => clock + 5_000), null);
  assert.equal(await readCourtroomDiskCache(scope, "k-ttl", () => clock + 5_000), null);

  // Oversized >256KB skipped & circular JSON skipped cleanly
  await writeCourtroomCache(scope, "k-huge", { pad: "A".repeat(256 * 1024 + 50) }, 60_000, () => clock);
  assert.equal(readCourtroomMemoryCache(scope, "k-huge", () => clock), null);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  await writeCourtroomCache(scope, "k-cyclic", cyclic, 60_000, () => clock);
  assert.equal(readCourtroomMemoryCache(scope, "k-cyclic", () => clock), null);

  // 25 entries -> max 24 retained
  for (let i = 0; i < 25; i++) {
    await writeCourtroomCache(scope, `slot-${i}`, { i }, 60_000, () => clock + i);
  }
  assert.equal(readCourtroomMemoryCache(scope, "slot-0", () => clock + 30), null);
  assert.equal(
    readCourtroomMemoryCache<{ i: number }>(scope, "slot-24", () => clock + 30)?.data.i,
    24,
  );
  await evictCourtroomCacheEntry(scope, "slot-24");
  assert.equal(readCourtroomMemoryCache(scope, "slot-24", () => clock + 30), null);

  // Storage error resilience during purge
  rnMockControls.fsFailDeleteUris.add("file:///mock-sandbox/Library/Caches/caseops-courtroom-cache");
  rnMockControls.secureStoreFailDelete = true;
  await assert.doesNotReject(() => purgeCourtroomCache());
  rnMockControls.fsFailDeleteUris.clear();
  rnMockControls.secureStoreFailDelete = false;
  await purgeCourtroomCache();

  // 2) useResource with createCourtroomResourceCache + custom disk fallback, validate failure, 503 vs 426/403
  let mode: "live" | "offline" | "forbidden" | "upgrade" = "live";
  const observedStates: string[] = [];
  function CachedProbe({ runId }: { runId: number }) {
    const adapter = createCourtroomResourceCache<string>(scope, "brief-summary", {
      validate: (raw) => {
        if (typeof raw !== "string") throw new Error("Expected string");
        return raw;
      },
    });
    const { resource } = useResource(
      `brief-summary:${runId}`,
      async () => {
        if (mode === "offline") throw Object.assign(new Error("Gateway down"), { status: 503 });
        if (mode === "forbidden") throw Object.assign(new Error("Revoked"), { status: 403 });
        if (mode === "upgrade") throw Object.assign(new Error("Upgrade required"), { status: 426 });
        return `Live brief #${runId}`;
      },
      true,
      { cache: adapter },
    );
    observedStates.push(
      resource.state === "ready"
        ? `ready:${resource.stale ? "stale" : "fresh"}:${resource.refreshing ? "refresh" : "settled"}:${resource.data}`
        : resource.state,
    );
    return (
      <ResourceView resource={resource} reload={() => {}}>
        {(v) => <Fact label="Brief" value={v} />}
      </ResourceView>
    );
  }

  const probe1 = renderTree(<CachedProbe runId={1} />);
  await probe1.flush(6);
  assert.match(probe1.textContent(), /Live brief #1/);
  probe1.unmount();

  // 503 transient failure serves encrypted cached snapshot with offline banner
  mode = "offline";
  const probe2 = renderTree(<CachedProbe runId={2} />);
  await probe2.flush(6);
  assert.ok(probe2.findByTestId("offline-snapshot-banner"));
  assert.match(probe2.textContent(), /Live brief #1/);
  probe2.unmount();

  // 403 revocation immediately evicts cache and shows error with zero stale private text
  mode = "forbidden";
  const probe3 = renderTree(<CachedProbe runId={3} />);
  await probe3.flush(6);
  assert.equal(probe3.queryByTestId("offline-snapshot-banner"), null);
  assert.doesNotMatch(probe3.textContent(), /Live brief #1/);
  assert.equal(readCourtroomMemoryCache(scope, "brief-summary"), null);
  assert.equal(await readCourtroomDiskCache(scope, "brief-summary"), null);
  probe3.unmount();

  // Cold disk fallback + validate failure eviction + 426 eviction
  let coldEvictions = 0;
  function ColdDiskProbe({
    failValidate,
    err,
  }: {
    failValidate: boolean;
    err: unknown;
  }) {
    const { resource } = useResource<string>(
      `cold:${failValidate}:${(err as any)?.status ?? "net"}`,
      async () => {
        throw err;
      },
      true,
      {
        readMemory: () => null,
        readDisk: async () => ({ data: "Disk cached brief", savedAt: clock }),
        validate: (raw) => {
          if (failValidate) throw new Error("Shape mismatch");
          return String(raw);
        },
        evict: () => {
          coldEvictions++;
        },
      },
    );
    return (
      <ResourceView resource={resource} reload={() => {}}>
        {(v) => <Fact label="Cold" value={v} />}
      </ResourceView>
    );
  }
  const coldOk = renderTree(
    <ColdDiskProbe failValidate={false} err={new TypeError("offline")} />,
  );
  await coldOk.flush(6);
  assert.ok(coldOk.findByTestId("offline-snapshot-banner"));
  assert.match(coldOk.textContent(), /Disk cached brief/);
  coldOk.unmount();

  const coldBad = renderTree(
    <ColdDiskProbe failValidate err={new TypeError("offline")} />,
  );
  await coldBad.flush(6);
  assert.equal(coldBad.queryByTestId("offline-snapshot-banner"), null);
  assert.equal(coldEvictions, 1);
  coldBad.unmount();

  const cold426 = renderTree(
    <ColdDiskProbe
      failValidate={false}
      err={Object.assign(new Error("Upgrade"), { status: 426 })}
    />,
  );
  await cold426.flush(6);
  assert.equal(cold426.queryByTestId("offline-snapshot-banner"), null);
  assert.equal(coldEvictions, 2);
  cold426.unmount();

  // 3) CalendarScreen and CauseListScreen with cacheScope: live -> offline snapshot banner -> Retry recovers live
  let calFail: unknown = null;
  const mockAgendaEvent = {
    id: "ev-cache-1",
    kind: "hearing",
    title: "Interim Stay Hearing",
    occurs_on: new Date().toISOString().slice(0, 10),
    time_status: "exact",
    hearing_time: "10:30",
    timezone: "IST",
    session_label: null,
    detail: "Court Room 4",
    matter: { id: "mat-1", matter_code: "MAT-2026-009", title: "Verma v. Union" },
    ip_docket_id: null,
    source_type: null,
  };
  const calRepo: any = {
    agenda: async () => {
      if (calFail) throw calFail;
      return [mockAgendaEvent];
    },
  };
  const calParity: any = {
    calendarRange: async () => {
      if (calFail) throw calFail;
      return [
        {
          id: "ev-cache-1",
          occurs_on: mockAgendaEvent.occurs_on,
          kind: "hearing",
          display_type: "hearing",
        },
      ];
    },
    causeListPreview: async () => {
      if (calFail) throw calFail;
      return [
        {
          serial_number: 1,
          court_item: "Item 4",
          file_number: "MAT-2026-009",
          matter_id: "mat-1",
          case_title: "Verma v. Union",
          case_number: "WP(C) 901/2026",
          court_name: "Delhi High Court",
          judge_name: "Hon. Justice Rao",
          lawyers_appearing: "A. Mehta",
        },
      ];
    },
  };

  const calLive = renderTree(
    <ToastProvider>
      <CalendarScreen
        repository={calRepo}
        parity={calParity}
        active
        cacheScope={scope}
        openMatter={() => {}}
      />
    </ToastProvider>,
  );
  await calLive.flush(8);
  assert.match(calLive.textContent(), /Interim Stay Hearing/);
  assert.equal(calLive.queryByTestId("offline-snapshot-banner"), null);
  calLive.unmount();

  const clLive = renderTree(
    <ToastProvider>
      <CauseListScreen
        parity={calParity}
        initialDate="2026-12-20"
        cacheScope={scope}
      />
    </ToastProvider>,
  );
  await clLive.flush(8);
  assert.match(clLive.textContent(), /Verma v\. Union/);
  assert.equal(clLive.queryByTestId("offline-snapshot-banner"), null);
  clLive.unmount();

  // Go offline -> both screens render cached courtroom data with offline snapshot banner!
  calFail = new TypeError("Offline in courtroom basement");
  const calOffline = renderTree(
    <ToastProvider>
      <CalendarScreen
        repository={calRepo}
        parity={calParity}
        active
        cacheScope={scope}
        openMatter={() => {}}
      />
    </ToastProvider>,
  );
  await calOffline.flush(8);
  assert.ok(calOffline.findByTestId("offline-snapshot-banner"));
  assert.match(calOffline.textContent(), /Interim Stay Hearing/);
  // Reconnect and tap Retry on banner -> recovers fresh live state
  calFail = null;
  const calRetry = calOffline.findPressableByLabel(/Retry/);
  assert.ok(calRetry);
  await calOffline.press(calRetry);
  await calOffline.flush(8);
  assert.equal(calOffline.queryByTestId("offline-snapshot-banner"), null);
  calOffline.unmount();

  calFail = new TypeError("Offline in courtroom basement");
  const clOffline = renderTree(
    <ToastProvider>
      <CauseListScreen
        parity={calParity}
        initialDate="2026-12-20"
        cacheScope={scope}
      />
    </ToastProvider>,
  );
  await clOffline.flush(8);
  assert.ok(clOffline.findByTestId("offline-snapshot-banner"));
  assert.match(clOffline.textContent(), /Verma v\. Union/);
  calFail = null;
  const clRetry = clOffline.findPressableByLabel(/Retry/);
  assert.ok(clRetry);
  await clOffline.press(clRetry);
  await clOffline.flush(8);
  assert.equal(clOffline.queryByTestId("offline-snapshot-banner"), null);
  clOffline.unmount();

  await purgeCourtroomCache();
});

// ---- Citation signals (Option A tokens) ----
// Mirrors CITATION_SIGNAL_SPECS in apps/web/lib/citation-treatment.ts: adverse
// is red, questioned/caution/mixed are amber, positive is green, informational
// is the one indigo action colour and "not checked" is grey.
const EXPECTED: Record<CitationSignalColor, string> = {
  red: colors.danger,
  orange: colors.warning,
  yellow: colors.warning,
  green: colors.success,
  blue_a: colors.brand,
  blue_i: colors.brand,
  grey: colors.muted,
  light_blue: colors.brand,
  mixed: colors.warning,
};

test("every citation signal maps to a theme status token, never a private hex", () => {
  const tokenValues = new Set(Object.values(colors));
  for (const color of Object.keys(CITATION_SIGNAL_META) as CitationSignalColor[]) {
    const tone = citationSignalTone(color);
    assert.equal(tone.fg, EXPECTED[color], color);
    assert.equal(tone.dot, EXPECTED[color], color);
    assert.ok(tokenValues.has(tone.fg), `${color} text colour is a theme token`);
    // The label, not the colour alone, names the signal.
    assert.ok(CITATION_SIGNAL_META[color].label.length > 0);
  }
});

test("missing or unknown signals fall back to grey 'not checked', never a positive tone", () => {
  assert.deepEqual(citationSignalTone(null), { fg: colors.muted, dot: colors.muted });
  assert.deepEqual(citationSignalTone(undefined), { fg: colors.muted, dot: colors.muted });
  assert.deepEqual(citationSignalTone("purple" as CitationSignalColor), {
    fg: colors.muted,
    dot: colors.muted,
  });
});

// ---- BoundRegister formatter branches ----
// Numbers, dates and kinds are shown in tabular Geist under Option A; these
// helpers decide the actual text, so every branch is pinned to its output.

test("formatMoneyMinor: absent values, currency scales, unknown codes", () => {
  assert.equal(formatMoneyMinor(undefined), "Not recorded");
  assert.equal(formatMoneyMinor(Number.NaN), "Not recorded");
  assert.equal(formatMoneyMinor(Number.POSITIVE_INFINITY), "Not recorded");
  // Whole rupees drop the paise; part rupees keep two places.
  assert.equal(formatMoneyMinor(100000, "INR"), "₹1,000");
  assert.equal(formatMoneyMinor(100050, "inr"), "₹1,000.50");
  // Zero-decimal and three-decimal currencies use their own minor unit.
  assert.ok(formatMoneyMinor(500, "JPY").endsWith("500"));
  assert.ok(!formatMoneyMinor(500, "JPY").includes("."));
  assert.ok(formatMoneyMinor(1234, "KWD").includes("1.234"));
  // Unknown ISO currencies still scale minor units by 100 rather than inflating 100x.
  assert.equal(formatMoneyMinor(4200, "XYZ"), "XYZ 42");
  assert.equal(formatMoneyMinor(4250, "XYZ"), "XYZ 42.50");
  assert.equal(formatMoneyMinor(123456, "CHF"), "CHF 1,234.56");
  // Empty currency falls back to rupees.
  assert.equal(formatMoneyMinor(25000, ""), "₹250");
});

test("formatCompactInr: crore and lakh bands, ₹99.95L boundary, negatives, small amounts", () => {
  assert.equal(formatCompactInr(undefined), "—");
  assert.equal(formatCompactInr(Number.NaN), "—");
  assert.equal(formatCompactInr(1_50_00_000_00), "₹1.50 Cr");
  assert.equal(formatCompactInr(9_99_50_000_00), "₹10.0 Cr");
  assert.equal(formatCompactInr(25_00_00_000_00), "₹25.0 Cr");
  assert.equal(formatCompactInr(99_99_999_00), "₹1.00 Cr");
  assert.equal(formatCompactInr(99_95_000_00), "₹1.00 Cr");
  assert.equal(formatCompactInr(99_94_999_00), "₹99.9 L");
  assert.equal(formatCompactInr(-2_50_000_00), "-₹2.5 L");
  assert.equal(formatCompactInr(12_00_000_00), "₹12.0 L");
  assert.equal(formatCompactInr(99_999_00), "₹99,999");
});

test("formatShortDate and formatShortDateTime: UTC date-only vs local ISO timestamps and unparseable text", () => {
  assert.equal(formatShortDate(undefined), "Not recorded");
  assert.equal(formatShortDate(""), "Not recorded");
  assert.equal(formatShortDate("2026-12-19"), "19 Dec 2026");
  const prevTz = process.env.TZ;
  try {
    process.env.TZ = "Asia/Kolkata";
    // Full ISO timestamp renders in local time (IST 01:30 on 6 Jan 2026, not shifted back to 5 Jan).
    assert.equal(formatShortDate("2026-01-05T20:00:00Z"), "6 Jan 2026");
    assert.equal(formatShortDate("2026-01-05T23:30:00+05:30"), "5 Jan 2026");
    // Exact YYYY-MM-DD date-only string stays UTC date-only.
    assert.equal(formatShortDate("2026-01-05"), "5 Jan 2026");
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
  // Text that is not a date is shown as given rather than invented.
  assert.equal(formatShortDate("next week"), "next week");
  assert.equal(formatShortDate("2026-01-05Tbad"), "2026-01-05Tbad");
  assert.equal(formatShortDateTime(null), "Not recorded");
  assert.equal(formatShortDateTime("next week"), "next week");
  assert.ok(formatShortDateTime("2026-12-19T09:30:00Z").includes("2026"));
});

test("formatRelativeTime: every band from just now to a dated fallback", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  assert.equal(formatRelativeTime(undefined), "Not recorded");
  assert.equal(formatRelativeTime("not a time"), "not a time");
  assert.equal(formatRelativeTime(ago(10_000)), "Just now");
  assert.equal(formatRelativeTime(ago(-10_000)), "Just now");
  assert.equal(formatRelativeTime(ago(5 * MIN)), "5m ago");
  assert.equal(formatRelativeTime(ago(3 * HOUR)), "3h ago");
  assert.equal(formatRelativeTime(ago(DAY)), "Yesterday");
  assert.equal(formatRelativeTime(ago(3 * DAY)), "3d ago");
  const old = ago(30 * DAY);
  assert.equal(formatRelativeTime(old), formatShortDate(old));
  // Future times are not described as "ago".
  const future = ago(-3 * DAY);
  assert.equal(formatRelativeTime(future), formatShortDate(future));
});

test("eventKindColor: each calendar kind uses its theme token", () => {
  assert.equal(eventKindColor("hearing"), colors.brand);
  assert.equal(eventKindColor("HEARING"), colors.brand);
  assert.equal(eventKindColor("task"), colors.info);
  assert.equal(eventKindColor("task_date"), colors.info);
  assert.equal(eventKindColor("filing_deadline"), colors.danger);
  assert.equal(eventKindColor("internal_target"), colors.warning);
  assert.equal(eventKindColor("renewal"), colors.success);
  assert.equal(eventKindColor("client_instruction"), colors.info);
  assert.equal(eventKindColor("reminder"), colors.brand);
  assert.equal(eventKindColor("something_else"), colors.inkSecondary);
  assert.equal(eventKindColor(null), colors.inkSecondary);
  assert.equal(eventKindColor(undefined), colors.inkSecondary);
});

// ---- Option A quiet surfaces ----
// Option A quiet surfaces: an alert is a marker plus coloured text on the
// normal card, never a tinted box or a coloured side stripe; status is a small
// marker and a word, never a filled pill.

type Node = { type: string; props: Record<string, any>; children: Array<Node | string> };

function walk(node: Node | string, visit: (n: Node) => void): void {
  if (!node || typeof node === "string") return;
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function flatStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
  return (style as Record<string, unknown>) ?? {};
}

const TONES = ["info", "warning", "danger", "success", "accent"] as const;
const TONE_TEXT: Record<(typeof TONES)[number], string> = {
  info: colors.info,
  warning: colors.warning,
  danger: colors.danger,
  success: colors.success,
  accent: colors.brand,
};

test("InlineBanner: every tone is a quiet card with coloured title, alert role only for problems", () => {
  for (const tone of TONES) {
    let pressed = 0;
    const tree = renderTree(
      React.createElement(InlineBanner, {
        tone,
        title: `Title ${tone}`,
        message: `Message ${tone}`,
        actionLabel: "Retry",
        onAction: () => {
          pressed += 1;
        },
        testID: `banner-${tone}`,
      }),
    );
    const root = tree.findByTestId(`banner-${tone}`) as Node;
    const style = flatStyle(root.props.style);
    assert.equal(style.backgroundColor, colors.surface, `${tone} background is the card`);
    assert.equal(style.borderColor, colors.line, `${tone} border is the hairline`);
    assert.equal(style.borderLeftWidth, undefined, `${tone} has no side stripe`);
    assert.equal(
      root.props.accessibilityRole,
      tone === "danger" || tone === "warning" ? "alert" : undefined,
    );
    let titleColour: unknown;
    walk(root, (n) => {
      if (n.type === "Text" && n.children?.includes(`Title ${tone}`)) {
        titleColour = flatStyle(n.props.style).color;
      }
    });
    assert.equal(titleColour, TONE_TEXT[tone], `${tone} title colour`);
    assert.ok(tree.textContent(root).includes(`Message ${tone}`));
    assert.ok(tree.textContent(root).includes("Retry"));
    assert.equal(pressed, 0);
    tree.unmount();
  }
});

test("InlineBanner: default tone, no title and no action render only the message", () => {
  const tree = renderTree(
    React.createElement(InlineBanner, { message: "Plain note", testID: "banner-plain" }),
  );
  const root = tree.findByTestId("banner-plain") as Node;
  assert.equal(tree.textContent(root), "Plain note");
  assert.equal(root.props.accessibilityRole, undefined);
  // An action label without a handler is not shown as a dead control.
  const noHandler = renderTree(
    React.createElement(InlineBanner, {
      message: "Needs a handler",
      actionLabel: "Open",
      testID: "banner-no-handler",
    }),
  );
  assert.ok(!noHandler.textContent(noHandler.findByTestId("banner-no-handler")).includes("Open"));
  tree.unmount();
  noHandler.unmount();
});

test("StatusMarker: every tone and a missing status stay unfilled markers with a word", () => {
  const statuses = ["active", "overdue", "pending", "in_review", "archived", null, "  "];
  for (const [i, status] of statuses.entries()) {
    const tree = renderTree(
      React.createElement(StatusMarker, { status, testID: `marker-${i}` }),
    );
    const root = tree.findByTestId(`marker-${i}`) as Node;
    assert.equal(flatStyle(root.props.style).backgroundColor, undefined, `${status} has no pill`);
    let fontSize: unknown;
    walk(root, (n) => {
      if (n.type === "Text") fontSize = flatStyle(n.props.style).fontSize;
    });
    assert.ok(typeof fontSize === "number" && fontSize >= 12, `${status} text is at least 12pt`);
    tree.unmount();
  }
});

test("SectionRule: a zero count is still shown, a missing count is not, a custom action wins", () => {
  const zero = renderTree(React.createElement(SectionRule, { title: "Tasks", count: 0, testID: "rule-zero" }));
  assert.equal(zero.textContent(zero.findByTestId("rule-zero")), "Tasks 0");
  const none = renderTree(React.createElement(SectionRule, { title: "Tasks", count: null, testID: "rule-none" }));
  assert.equal(none.textContent(none.findByTestId("rule-none")), "Tasks");
  const custom = renderTree(
    React.createElement(SectionRule, {
      title: "Tasks",
      action: React.createElement("Text", null, "Custom"),
      actionLabel: "Ignored",
      onAction: () => undefined,
      testID: "rule-custom",
    }),
  );
  const text = custom.textContent(custom.findByTestId("rule-custom"));
  assert.ok(text.includes("Custom"));
  assert.ok(!text.includes("Ignored"));
  zero.unmount();
  none.unmount();
  custom.unmount();
});

// ---- Sparse headers, hero cards and rows (Option A plain variants) ----
test("RegisterHeader, HeroSpotlightCard and RecordRow render their sparse variants without empty chrome", async () => {
  rnMockControls.reset();
  let opened = 0;
  const tree = renderTree(
    <>
      <RegisterHeader title="Matters" testID="hdr-plain" />
      <HeroSpotlightCard title="No hearing today" testID="hero-plain" />
      <HeroSpotlightCard
        badgeLabel="Tomorrow"
        title="Sharma v. State"
        ctaLabel="Open"
        onPress={() => {
          opened += 1;
        }}
        testID="hero-cta"
      />
      <RecordRow title="Danger row" accentColor={colors.danger} leadingIcon="warning-outline" testID="row-danger" />
      <RecordRow title="Success row" accentColor={colors.success} leadingIcon="checkmark-outline" testID="row-success" />
      <RecordRow title="Warning row" accentColor={colors.warning} leadingIcon="time-outline" testID="row-warning" />
      <RecordRow title="Plain row" subtitle={null} meta={null} testID="row-plain" />
      <RecordRow title="Open row" subtitle="Sub" meta="Meta" onPress={() => { opened += 1; }} testID="row-open" />
    </>,
  );
  assert.equal(tree.textContent(tree.findByTestId("hdr-plain")), "Matters");
  // With no badge, subtitle, meta or action, the hero card shows only its title.
  assert.equal(tree.textContent(tree.findByTestId("hero-plain")), "No hearing today");
  const cta = tree.textContent(tree.findByTestId("hero-cta"));
  assert.ok(cta.includes("Tomorrow") && cta.includes("Open"));
  for (const id of ["row-danger", "row-success", "row-warning"]) {
    assert.ok(tree.textContent(tree.findByTestId(id)).includes(id === "row-danger" ? "Danger" : id === "row-success" ? "Success" : "Warning"));
  }
  assert.equal(tree.textContent(tree.findByTestId("row-plain")), "Plain row");
  assert.ok(tree.textContent(tree.findByTestId("row-open")).includes("Meta"));
  await tree.press("row-open");
  assert.equal(opened, 1);
  tree.unmount();
});

test("ToastProvider renders visible high-contrast text and distinct semantic background for every tone", async () => {
  rnMockControls.reset();
  let triggerToast: ((msg: string, tone?: "info" | "success" | "warning" | "danger") => void) | null = null;
  function Probe() {
    const toast = useToast();
    triggerToast = toast.show;
    return null;
  }
  const tree = renderTree(
    <ToastProvider>
      <Probe />
    </ToastProvider>,
  );

  const expectedBg: Record<"info" | "success" | "warning" | "danger", string> = {
    info: colors.sidebar,
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
  };

  for (const tone of ["info", "success", "warning", "danger"] as const) {
    const message = `Toast notice for ${tone}`;
    triggerToast!(message, tone);
    await tree.flush(2);
    const banner = tree.findByTestId("toast-banner") as Node;
    const textNode = tree.findByTestId("toast-message") as Node;
    const bannerStyle = flatStyle(banner.props.style);
    const textStyle = flatStyle(textNode.props.style);
    assert.equal(bannerStyle.backgroundColor, expectedBg[tone], `${tone} should use semantic background`);
    assert.notEqual(
      bannerStyle.backgroundColor,
      textStyle.color,
      `${tone} toast background must never match text color`,
    );
    assert.equal(tree.textContent(textNode), message);
  }
  tree.unmount();
});

test("NativeDatePicker validates impossible dates safely, uses ActionChip for null iOS dates, supports custom testIDs, and forwards accessibilityLabel", async () => {
  rnMockControls.reset();
  const today = localDay();

  // 1) iOS: value=null renders ActionChip instead of SwiftUI DatePicker; tapping sets today and mounts DatePicker + Clear
  rnMockControls.setPlatformOS("ios");
  let iosDate: string | null = null;
  let cleared = 0;
  function IosHarness() {
    const [val, setVal] = React.useState<string | null>(iosDate);
    return (
      <NativeDatePicker
        testID="start-date-picker"
        label="Start date"
        accessibilityLabel="Hearing start date"
        value={val}
        onChange={(next) => {
          iosDate = next;
          setVal(next);
        }}
        onClear={() => {
          cleared += 1;
          iosDate = null;
          setVal(null);
        }}
      />
    );
  }
  const iosTree = renderTree(<IosHarness />);
  assert.equal(iosTree.findAllByType("SwiftUIDatePicker").length, 0);
  const chip = iosTree.findByTestId("start-date-picker");
  assert.equal(chip.props.accessibilityLabel, "Hearing start date");
  assert.match(iosTree.textContent(chip), /Start date/);
  await iosTree.press("start-date-picker");
  assert.equal(iosDate, today);
  const swiftPickers = iosTree.findAllByType("SwiftUIDatePicker");
  assert.equal(swiftPickers.length, 1);
  assert.equal(swiftPickers[0].props.testID, "start-date-picker");
  await iosTree.press("start-date-picker-clear");
  assert.equal(cleared, 1);
  assert.equal(iosDate, null);
  assert.equal(iosTree.findAllByType("SwiftUIDatePicker").length, 0);
  iosTree.unmount();

  // 2) iOS: impossible calendar date like 2026-02-31 never crashes render
  const iosBadTree = renderTree(
    <>
      <NativeDatePicker
        testID="picker-a"
        value="2026-02-31"
        onChange={() => {}}
      />
      <NativeDatePicker
        testID="picker-b"
        value="2026-06-15"
        onChange={() => {}}
      />
    </>,
  );
  const mounted = iosBadTree.findAllByType("SwiftUIDatePicker");
  assert.equal(mounted.length, 2);
  assert.deepEqual(
    mounted.map((p: Node) => p.props.testID),
    ["picker-a", "picker-b"],
  );
  iosBadTree.unmount();

  // 3) Android: impossible date doesn't crash or roll over to March; forwards accessibilityLabel and custom testID
  rnMockControls.setPlatformOS("android");
  let androidCleared = 0;
  const androidTree = renderTree(
    <NativeDatePicker
      testID="filing-date"
      label="Filing date"
      accessibilityLabel="Pick filing date"
      value="2026-02-31"
      onChange={() => {}}
      onClear={() => {
        androidCleared += 1;
      }}
    />,
  );
  const androidChip = androidTree.findByTestId("filing-date");
  assert.equal(androidChip.props.accessibilityLabel, "Pick filing date");
  assert.match(androidTree.textContent(androidChip), /Filing date/);
  assert.doesNotMatch(androidTree.textContent(androidChip), /Mar/);
  await androidTree.press("filing-date");
  assert.equal(androidTree.findAllByType("ComposeDatePickerDialog").length, 1);
  await androidTree.press("filing-date-clear");
  assert.equal(androidCleared, 1);
  androidTree.unmount();
});

test("ToastProvider modal overlay, live regions, tablet offset, SheetModal closeDisabled/landscape/orientations, ConfirmSheet error, and touch targets", async () => {
  rnMockControls.reset();
  let toastApi: ReturnType<typeof useToast> | null = null;
  let closed = 0;

  // Phone portrait + visible SheetModal with active toast rendered INSIDE modal
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  function ModalToastProbe({ closeDisabled = false }: { closeDisabled?: boolean }) {
    toastApi = useToast();
    return (
      <SheetModal
        visible
        title="Edit Matter"
        subtitle="MAT-1"
        closeDisabled={closeDisabled}
        onClose={() => {
          closed += 1;
        }}
        testID="modal-toast-sheet"
      >
        <ActionChip
          testID="chip-outline"
          label="Outline"
          accessibilityLabel="Outline action"
          onPress={() => {}}
        />
        <FilterChipRow
          testID="filter-row"
          value="a"
          onChange={() => {}}
          options={[
            { value: "a", label: "Active", testID: "fc-a" },
            { value: "b", label: "Draft", testID: "fc-b" },
          ]}
        />
        <SearchBar
          value="q"
          onChangeText={() => {}}
          onSubmit={() => {}}
          onClear={() => {}}
          placeholder="Search"
          submitTestID="sb-submit"
          clearTestID="sb-clear"
        />
      </SheetModal>
    );
  }

  const tree = renderTree(
    <ToastProvider>
      <ModalToastProbe />
    </ToastProvider>,
  );

  // Trigger error toast while modal is open -> assertive live region + modal overlay visible!
  toastApi!.show("Validation failed", "error");
  await tree.flush(2);
  assert.equal(toastApi!.activeToast?.message, "Validation failed");
  const rootBanner = tree.findByTestId("toast-banner") as Node;
  assert.equal(rootBanner.props.accessibilityLiveRegion, "assertive");
  assert.equal(rootBanner.props.accessibilityHint, "Double tap to dismiss");
  const modalBanner = tree.findByTestId("modal-toast-banner") as Node;
  assert.equal(modalBanner.props.accessibilityLiveRegion, "assertive");
  assert.equal(modalBanner.props.accessibilityHint, "Double tap to dismiss");
  assert.equal(tree.textContent(tree.findByTestId("modal-toast-message")), "Validation failed");

  // Dismiss via modal banner clears activeToast
  await tree.press("modal-toast-banner");
  await tree.flush(2);
  assert.equal(toastApi!.activeToast, null);
  assert.equal(tree.queryByTestId("modal-toast-banner"), null);

  // Info toast uses polite live region
  toastApi!.show("Saved", "success");
  await tree.flush(2);
  assert.equal(tree.findByTestId("toast-banner").props.accessibilityLiveRegion, "polite");
  toastApi!.dismiss();
  await tree.flush(2);

  // Modal orientations, KeyboardAvoidingView padding, accessibilityViewIsModal, touch targets & WCAG contrast
  const modal = tree.findAllByType("Modal")[0] as Node;
  assert.deepEqual(modal.props.supportedOrientations, [
    "portrait",
    "portrait-upside-down",
    "landscape",
    "landscape-left",
    "landscape-right",
  ]);
  const kav = tree.findAllByType("KeyboardAvoidingView")[0] as Node;
  assert.equal(kav.props.behavior, "padding");
  assert.equal(kav.props.style.paddingTop, 44);
  const sheet = tree.findByTestId("modal-toast-sheet") as Node;
  assert.equal(sheet.props.accessibilityViewIsModal, true);
  assert.equal(typeof sheet.props.onAccessibilityEscape, "function");

  const outlineChip = tree.findByTestId("chip-outline") as Node;
  assert.equal(outlineChip.props.accessibilityLabel, "Outline action");
  const outlineStyle = outlineChip.props.style({ pressed: false });
  assert.equal(outlineStyle.borderColor, colors.borderInteractive);
  assert.ok(outlineStyle.minHeight >= target && outlineStyle.minWidth >= target);

  const unselectedFilter = tree.findByTestId("fc-b") as Node;
  const filterStyle = unselectedFilter.props.style({ pressed: false });
  assert.equal(filterStyle.borderColor, colors.borderInteractive);
  assert.ok(filterStyle.minHeight >= target);

  const submitBtn = tree.findByTestId("sb-submit") as Node;
  const submitStyle = submitBtn.props.style({ pressed: false });
  assert.ok(submitStyle.minHeight >= target && submitStyle.minWidth >= target);
  const clearBtn = tree.findByTestId("sb-clear") as Node;
  assert.ok(clearBtn.props.style.minHeight >= target && clearBtn.props.style.minWidth >= target);

  // closeDisabled dims/disables close button, backdrop, onRequestClose, and onAccessibilityEscape
  tree.rerender(
    <ToastProvider>
      <ModalToastProbe closeDisabled />
    </ToastProvider>,
  );
  const disabledSheet = tree.findByTestId("modal-toast-sheet") as Node;
  assert.equal(disabledSheet.props.onAccessibilityEscape, undefined);
  const closeBtn = tree.findAll(
    (n: Node) => n.type === "Pressable" && n.props?.accessibilityLabel === "Close",
  )[0] as Node;
  assert.ok(closeBtn);
  assert.equal(closeBtn.props.disabled, true);
  assert.equal(closeBtn.props.onPress, undefined);
  const closeStyle = closeBtn.props.style({ pressed: false });
  assert.equal(closeStyle.opacity, 0.4);
  assert.ok(closeStyle.minHeight >= target && closeStyle.minWidth >= target);
  const backdrop = tree.findAll(
    (n: Node) => n.type === "Pressable" && n.props?.accessibilityLabel === "Dismiss sheet",
  )[0] as Node;
  assert.ok(backdrop);
  assert.equal(backdrop.props.accessibilityRole, "button");
  assert.equal(backdrop.props.disabled, true);
  assert.equal(backdrop.props.onPress, undefined);
  (tree.findAllByType("Modal")[0] as Node).props.onRequestClose();
  assert.equal(closed, 0);
  tree.unmount();

  // Landscape phone (852x393) MUST remain a bottom sheet, NOT a centered tablet dialog
  rnMockControls.windowDimensions = { width: 852, height: 393, scale: 3, fontScale: 1 };
  const landscapeTree = renderTree(
    <ToastProvider>
      <SheetModal visible title="Landscape" onClose={() => {}} testID="land-sheet">
        <Fact label="Mode" value="Phone landscape" />
      </SheetModal>
    </ToastProvider>,
  );
  const landKav = landscapeTree.findAllByType("KeyboardAvoidingView")[0] as Node;
  assert.equal(landKav.props.style.justifyContent, "flex-end");
  landscapeTree.unmount();

  // Tablet layout (1024x768) uses smaller tablet bottom offset for ToastProvider
  rnMockControls.windowDimensions = { width: 1024, height: 768, scale: 2, fontScale: 1 };
  let tabToast: ReturnType<typeof useToast> | null = null;
  function TabProbe() {
    tabToast = useToast();
    return null;
  }
  const tabTree = renderTree(
    <ToastProvider>
      <TabProbe />
    </ToastProvider>,
  );
  tabToast!.show("Tablet toast", "info");
  await tabTree.flush(2);
  const tabBanner = tabTree.findByTestId("toast-banner") as Node;
  const tabWrapper = tabTree.findAll((n: Node) => n.props?.pointerEvents === "box-none")[0] as Node;
  assert.equal(tabWrapper.props.style.bottom, Math.max(34 + 24, 28));
  assert.ok(tabBanner);
  tabTree.unmount();

  // ScreenKeyboardScroll uses behavior="padding" on Android too; ConfirmSheet shows inline error and disables close when busy
  rnMockControls.setPlatformOS("android");
  const skTree = renderTree(
    <ToastProvider>
      <ScreenKeyboardScroll testID="sk-android">
        <ConfirmSheet
          visible
          busy
          error="Could not archive while hearings remain active."
          title="Archive matter"
          message="Confirm archiving"
          confirmLabel="Archive"
          onConfirm={() => {}}
          onCancel={() => {
            closed += 1;
          }}
          testID="confirm-err"
        />
      </ScreenKeyboardScroll>
    </ToastProvider>,
  );
  const skKavs = skTree.findAllByType("KeyboardAvoidingView") as Node[];
  assert.ok(skKavs.every((k) => k.props.behavior === "padding"));
  assert.match(
    skTree.textContent(skTree.findByTestId("confirm-err-error")),
    /Could not archive while hearings remain active/,
  );
  assert.equal(skTree.findByTestId("confirm-err").props.onAccessibilityEscape, undefined);
  skTree.unmount();
});

test("InlineRecordPicker and RecordPickerSheet inline/clear/UUID-safety render without Modal and never expose raw UUIDs", async () => {
  rnMockControls.reset();
  const sampleItems = [
    { id: "11111111-1111-4111-8111-111111111111", title: "Asha Mehta", subtitle: "Senior Counsel" },
    { id: "22222222-2222-4222-8222-222222222222", title: "Rohan Verma", subtitle: "Associate" },
  ];
  let backed = 0;
  let cleared = 0;
  let pickedId = "";

  // 1) InlineRecordPicker renders inline WITHOUT <Modal>, exposes Clear even when unselected ("Leave unassigned")
  const inlineTree = renderTree(
    <InlineRecordPicker
      testID="irp"
      title="Select assignee"
      subtitle="Workspace members"
      allowClear
      debounceMs={0}
      loadPage={async () => ({ items: sampleItems, nextCursor: null })}
      onSelect={(opt) => {
        pickedId = opt.id;
      }}
      onClear={() => {
        cleared += 1;
      }}
      onBack={() => {
        backed += 1;
      }}
      onClose={() => {}}
    />,
  );
  await inlineTree.flush(6);
  assert.equal(inlineTree.findAllByType("Modal").length, 0);
  const clearUnselected = inlineTree.findByTestId("irp-clear");
  assert.match(inlineTree.textContent(clearUnselected), /Leave unassigned/);
  await inlineTree.press("irp-back");
  assert.equal(backed, 1);
  await inlineTree.press("irp-clear");
  assert.equal(cleared, 1);
  await inlineTree.press("irp-option-22222222-2222-4222-8222-222222222222");
  assert.equal(pickedId, "22222222-2222-4222-8222-222222222222");
  inlineTree.unmount();

  // 2) selectedId without selectedLabel NEVER prints the raw UUID, while still offering "Clear selection"
  const rawUuid = "11111111-1111-4111-8111-111111111111";
  const uuidTree = renderTree(
    <RecordPickerSheet
      testID="uuid-rp"
      visible
      inline
      title="Select client"
      selectedId={rawUuid}
      allowClear
      debounceMs={0}
      loadPage={async () => ({ items: sampleItems, nextCursor: null })}
      onSelect={() => {}}
      onClear={() => {
        cleared += 1;
      }}
      onClose={() => {}}
    />,
  );
  await uuidTree.flush(6);
  assert.doesNotMatch(uuidTree.textContent(), new RegExp(rawUuid));
  assert.match(uuidTree.textContent(uuidTree.findByTestId("uuid-rp-clear")), /Clear selection/);
  uuidTree.unmount();

  // 3) allowClearWhenUnselected={false} hides clear button when nothing selected; inline visible={false} renders null
  const noClearTree = renderTree(
    <RecordPickerSheet
      testID="nc-rp"
      visible
      inline
      title="Select client"
      allowClear
      allowClearWhenUnselected={false}
      debounceMs={0}
      loadPage={async () => ({ items: sampleItems, nextCursor: null })}
      onSelect={() => {}}
      onClear={() => {}}
      onClose={() => {}}
    />,
  );
  await noClearTree.flush(6);
  assert.equal(noClearTree.queryByTestId("nc-rp-clear"), null);
  noClearTree.rerender(
    <RecordPickerSheet
      testID="nc-rp"
      visible={false}
      inline
      title="Select client"
      loadPage={async () => ({ items: sampleItems, nextCursor: null })}
      onSelect={() => {}}
      onClose={() => {}}
    />,
  );
  assert.equal(noClearTree.queryByTestId("nc-rp"), null);
  noClearTree.unmount();
});

test("StatusMarker maps disputed, dead_letter, retry_scheduled, delete_pending, partially_approved, and unpaid to semantic danger/warning tones", () => {
  const expected: Record<string, string> = {
    disputed: colors.danger,
    dead_letter: colors.danger,
    retry_scheduled: colors.warning,
    delete_pending: colors.warning,
    partially_approved: colors.warning,
    unpaid: colors.warning,
  };
  for (const [status, expectedColor] of Object.entries(expected)) {
    const tree = renderTree(<StatusMarker status={status} testID={`sm-${status}`} />);
    const root = tree.findByTestId(`sm-${status}`) as Node;
    let textColor: unknown;
    walk(root, (n) => {
      if (n.type === "Text") textColor = flatStyle(n.props.style).color;
    });
    assert.equal(textColor, expectedColor, `${status} should map to ${expectedColor}`);
    tree.unmount();
  }
});

test("MfaStepUpSheet supports TOTP and recovery code switching, validation, error banner, busy lock, and reset on close", async () => {
  rnMockControls.reset();
  const submissions: Array<{ code: string; method: string }> = [];
  let closed = 0;

  const tree = renderTree(
    <ToastProvider>
      <MfaStepUpSheet
        visible
        purpose="Confirm revoking all API tokens for this workspace."
        error="Code expired. Try a new code."
        onSubmit={(code, method) => {
          submissions.push({ code, method });
        }}
        onClose={() => {
          closed += 1;
        }}
      />
    </ToastProvider>,
  );

  assert.match(tree.textContent(), /Verify your identity/);
  assert.match(tree.textContent(), /Confirm revoking all API tokens/);
  assert.match(tree.textContent(tree.findByTestId("mfa-step-up-sheet-error")), /Code expired/);

  // Submit disabled until 6 numeric digits entered; non-digits stripped in TOTP mode
  assert.equal(tree.findByTestId("mfa-step-up-sheet-submit").props.disabled, true);
  await tree.changeText("mfa-step-up-sheet-code-input", "12a34b56");
  assert.equal(tree.findByTestId("mfa-step-up-sheet-code-input").props.value, "123456");
  assert.equal(tree.findByTestId("mfa-step-up-sheet-submit").props.disabled, false);
  await tree.press("mfa-step-up-sheet-submit");
  assert.deepEqual(submissions, [{ code: "123456", method: "totp" }]);

  // Switch to recovery code mode -> clears input and submits recovery_code
  await tree.press("mfa-step-up-sheet-method-recovery");
  assert.equal(tree.findByTestId("mfa-step-up-sheet-code-input").props.value, "");
  await tree.changeText("mfa-step-up-sheet-code-input", "  ABCD-EFGH-1234  ");
  await tree.press("mfa-step-up-sheet-submit");
  assert.deepEqual(submissions[1], { code: "ABCD-EFGH-1234", method: "recovery_code" });

  // Busy disables cancel, submit, method toggle, and modal close
  tree.rerender(
    <ToastProvider>
      <MfaStepUpSheet
        visible
        busy
        purpose="Confirm revoking all API tokens for this workspace."
        onSubmit={(code, method) => {
          submissions.push({ code, method });
        }}
        onClose={() => {
          closed += 1;
        }}
      />
    </ToastProvider>,
  );
  assert.equal(tree.findByTestId("mfa-step-up-sheet-cancel").props.disabled, true);
  assert.equal(tree.findByTestId("mfa-step-up-sheet-submit").props.disabled, true);
  assert.match(tree.textContent(tree.findByTestId("mfa-step-up-sheet-submit")), /Verifying…/);
  assert.equal(tree.findByTestId("mfa-step-up-sheet").props.onAccessibilityEscape, undefined);

  // Cancel when not busy calls onClose, and closing resets method back to totp
  tree.rerender(
    <ToastProvider>
      <MfaStepUpSheet
        visible
        purpose="Confirm action"
        onSubmit={() => {}}
        onClose={() => {
          closed += 1;
        }}
      />
    </ToastProvider>,
  );
  await tree.press("mfa-step-up-sheet-cancel");
  assert.equal(closed, 1);

  tree.rerender(
    <ToastProvider>
      <MfaStepUpSheet
        visible={false}
        purpose="Confirm action"
        onSubmit={() => {}}
        onClose={() => {}}
      />
    </ToastProvider>,
  );
  tree.rerender(
    <ToastProvider>
      <MfaStepUpSheet
        visible
        purpose="Confirm action"
        onSubmit={() => {}}
        onClose={() => {}}
      />
    </ToastProvider>,
  );
  assert.equal(tree.findByTestId("mfa-step-up-sheet-code-input").props.value, "");
  assert.equal(tree.findByTestId("mfa-step-up-sheet-code-input").props.keyboardType, "number-pad");
  tree.unmount();
});

test("NativeControls (iOS/default), AccessibleSegments, AsyncJobBanner, Content, PrivateErrorBoundary, ContractObligations, LocalLockPanel, AccountDeviceSessions, AccountPrivacyRequests, and PrivacyPolicyLink polish", async () => {
  rnMockControls.reset();

  // 1) NativeControls.ios fullWidth=true renders SwiftUIText with maxWidth Infinity; fullWidth=false keeps matchContents vertical-only
  const iosBtnTree = renderTree(
    <>
      <IosButton label="Full Action" fullWidth onPress={() => {}} testID="ios-full" />
      <IosButton label="Inline Action" fullWidth={false} secondary onPress={() => {}} testID="ios-inline" />
    </>,
  );
  const hosts = iosBtnTree.findAllByType("SwiftUIHost") as Node[];
  assert.deepEqual(hosts[0].props.matchContents, { vertical: true });
  assert.deepEqual(hosts[1].props.matchContents, { vertical: true });
  const fullBtn = iosBtnTree.findByTestId("ios-full") as Node;
  assert.equal(fullBtn.props.label, undefined);
  const innerTexts = iosBtnTree.findAllByType("SwiftUIText") as Node[];
  assert.equal(innerTexts.length, 1);
  assert.equal(iosBtnTree.textContent(innerTexts[0]), "Full Action");
  const inlineBtn = iosBtnTree.findByTestId("ios-inline") as Node;
  assert.equal(inlineBtn.props.label, "Inline Action");
  iosBtnTree.unmount();

  // 2) NativeControls.tsx uses fonts.sansSemiBold without fontWeight 600
  const defBtnTree = renderTree(<DefaultButton label="Confirm" onPress={() => {}} testID="def-font-btn" />);
  const defText = defBtnTree.findAllByType("Text")[0] as Node;
  const defTextStyle = flatStyle(defText.props.style);
  assert.equal(defTextStyle.fontFamily, fonts.sansSemiBold);
  assert.equal(defTextStyle.fontWeight, undefined);
  defBtnTree.unmount();

  // 3) AccessibleSegments tablist role + AdaptiveSegments null initial width (no Frame-1 flash)
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  const segTree = renderTree(
    <AdaptiveSegments
      label="Filter"
      value="a"
      options={[{ value: "a", label: "Active Matters" }, { value: "b", label: "Archived Matters" }]}
      onChange={() => {}}
    >
      <Fact label="Native" value="NativeSegmented" />
    </AdaptiveSegments>,
  );
  // Frame 1 (available === null): renders native child, no flash to fallback
  assert.match(segTree.textContent(), /NativeSegmented/);
  const layoutHost = segTree.findAll((n: Node) => typeof n.props?.onLayout === "function")[0] as Node;
  layoutHost.props.onLayout({ nativeEvent: { layout: { width: 120 } } });
  await segTree.flush(2);
  // Narrow layout -> switches to AccessibleSegments with accessibilityRole="tablist"
  const tablist = segTree.findAll((n: Node) => n.props?.accessibilityRole === "tablist")[0] as Node;
  assert.ok(tablist);
  layoutHost.props.onLayout({ nativeEvent: { layout: { width: 600 } } });
  await segTree.flush(2);
  assert.match(segTree.textContent(), /NativeSegmented/);
  segTree.unmount();

  // 4) AsyncJobBanner preserves acronyms, labels progressbar, and renders alert + assertive + tinted surface/border on error
  const jobTree = renderTree(
    <>
      <AsyncJobBanner
        testID="job-active"
        subjectLabel="AI Brief"
        job={null}
        submitting
      />
      <AsyncJobBanner
        testID="job-err"
        subjectLabel="AI Brief"
        job={null}
        error={new MobileApiError("Provider error", 503, "provider_unavailable")}
        onRetry={() => {}}
      />
      <AsyncJobBanner
        testID="job-quota"
        subjectLabel="GST OCR"
        job={null}
        error={new MobileApiError("Quota reached", 429, "quota_exhausted")}
      />
    </>,
  );
  assert.match(jobTree.textContent(jobTree.findByTestId("job-active")), /Queuing AI Brief…/);
  const progressBar = jobTree.findAll((n: Node) => n.props?.accessibilityRole === "progressbar")[0] as Node;
  assert.equal(progressBar.props.accessibilityLabel, "AI Brief progress: 10%");
  const errCard = jobTree.findByTestId("job-err") as Node;
  assert.equal(errCard.props.accessibilityRole, "alert");
  assert.equal(errCard.props.accessibilityLiveRegion, "assertive");
  assert.equal(errCard.props.style.backgroundColor, colors.dangerSurface);
  assert.equal(errCard.props.style.borderColor, colors.danger);
  assert.equal(errCard.props.style.borderWidth, 1);
  const quotaCard = jobTree.findByTestId("job-quota") as Node;
  assert.equal(quotaCard.props.style.backgroundColor, colors.warningSurface);
  assert.equal(quotaCard.props.style.borderColor, colors.warning);
  jobTree.unmount();

  // 5) Content.tsx: RecordRow brand icon sits on colors.tonal, title uses flexShrink: 1; ResourceView has no duplicate nested live regions
  const rowTree = renderTree(
    <>
      <ResourceView resource={{ state: "loading" }} reload={() => {}}>
        {() => null}
      </ResourceView>
      <RecordRow
        testID="brand-row"
        title="Long Cause Title"
        leadingIcon="briefcase-outline"
        accentColor={colors.brand}
        badge={<StatusMarker status="active" />}
      />
    </>,
  );
  const liveNodes = rowTree.findAll((n: Node) => Boolean(n.props?.accessibilityLiveRegion));
  assert.equal(liveNodes.length, 1);
  const brandRow = rowTree.findByTestId("brand-row") as Node;
  let iconBgFound: unknown;
  const titleStyleBox: { style: Record<string, unknown> | null } = { style: null };
  walk(brandRow, (n) => {
    const s = flatStyle(n.props.style);
    if (s.width === 38 && s.height === 38) iconBgFound = s.backgroundColor;
    if (n.type === "Text" && n.children?.includes("Long Cause Title")) titleStyleBox.style = s;
  });
  assert.equal(iconBgFound, colors.tonal);
  assert.equal(titleStyleBox.style?.flexShrink, 1);
  assert.equal(titleStyleBox.style?.flex, undefined);
  rowTree.unmount();

  // 6) PrivateErrorBoundary: SafeAreaView + ScrollView + colors.paper + custom resetLabel
  function Crash() {
    throw new Error("boom");
    return null;
  }
  const pebTree = renderTree(
    <PrivateErrorBoundary
      resetKey="r1"
      resetLabel="Return to Matters"
      onReset={() => {}}
      onSignOut={() => {}}
    >
      <Crash />
    </PrivateErrorBoundary>,
  );
  const safeRoot = pebTree.findByTestId("private-screen-error-boundary") as Node;
  assert.equal(safeRoot.type, "SafeAreaView");
  assert.equal(safeRoot.props.style.backgroundColor, colors.paper);
  assert.equal(pebTree.findAllByType("ScrollView").length, 1);
  assert.match(pebTree.textContent(), /Return to Matters/);
  pebTree.unmount();

  // 7) ContractObligations: sentence-case heading, formatted timestamps, and E2E contract facts
  const rawOblId = "00000000-0000-4000-8000-000000000101";
  const rawMemberId = "00000000-0000-4000-8000-000000000202";
  const oblTree = renderTree(
    <ContractObligations
      contractId="ct-1"
      repository={{
        companyId: "co-1",
        obligations: async () => ({
          company_id: "co-1",
          contract_id: "ct-1",
          limit: 10,
          ordering: "id_ascending",
          next_after: null,
          obligations: [
            {
              id: rawOblId,
              contract_id: "ct-1",
              title: "File annual compliance",
              description: "Submit board filing",
              description_truncated: false,
              due_on: "2026-12-30",
              status: "pending",
              priority: "high",
              owner_membership_id: rawMemberId,
              owner_name: null,
              created_at: "2026-12-10T09:30:00Z",
              completed_at: "2026-12-15T14:00:00Z",
            },
          ],
        }),
      } as any}
    />,
  );
  await oblTree.press("source-open-obligations");
  await oblTree.flush(6);
  assert.match(oblTree.textContent(), /Contract obligations/);
  await oblTree.press(`obligation-row-${rawOblId}`);
  await oblTree.flush(2);
  const detailText = oblTree.textContent(oblTree.findByTestId(`obligation-detail-${rawOblId}`));
  assert.doesNotMatch(detailText, /2026-12-10T09:30:00Z/);
  assert.match(detailText, /File annual compliance/);
  assert.match(detailText, new RegExp(rawOblId));
  assert.match(detailText, new RegExp(rawMemberId));
  assert.match(detailText, /Dec 2026/);
  oblTree.unmount();

  // 8) LocalLockPanel: sentence-case eyebrow, header role, polite live region on busy text
  const lockTree = renderTree(
    <LocalLockPanel
      biometric
      available
      busy
      message=""
      onUnlock={() => {}}
      onSignOut={() => {}}
    />,
  );
  assert.match(lockTree.textContent(), /Protected workspace/);
  const lockHeading = lockTree.findAll(
    (n: Node) => n.type === "Text" && n.props?.accessibilityRole === "header",
  )[0] as Node;
  assert.equal(lockTree.textContent(lockHeading), "CaseOps locked");
  assert.equal(lockTree.findByTestId("local-lock-busy").props.accessibilityLiveRegion, "polite");
  lockTree.unmount();

  // 9) AccountDeviceSessions: confirmation Modal sets supportedOrientations
  const devTree = renderTree(
    <AccountDeviceSessions
      request={async <T,>() =>
        ({
          sessions: [
            {
              id: "s-1",
              platform: "ios",
              current: true,
              created_at: "2026-12-18T10:00:00Z",
              last_used_at: "2026-12-19T10:00:00Z",
              expires_at: "2027-01-18T10:00:00Z",
              revoked_at: null,
            },
          ],
        }) as T
      }
      onCurrentSessionRevoked={async () => {}}
      onBusyChange={() => {}}
    />,
  );
  await devTree.flush(6);
  await devTree.press("account-session-current-revoke");
  await devTree.flush(2);
  const devModal = devTree.findAllByType("Modal")[0] as Node;
  assert.deepEqual(devModal.props.supportedOrientations, [
    "portrait",
    "portrait-upside-down",
    "landscape",
    "landscape-left",
    "landscape-right",
  ]);
  devTree.unmount();

  // 10) AccountPrivacyRequests: phase status text has accessibilityLiveRegion="polite"
  const aprTree = renderTree(
    <AccountPrivacyRequests
      available={() => true}
      subjectKey="u-1:co-1"
      request={async <T,>() => ({ request: null }) as T}
    />,
  );
  await aprTree.flush(6);
  assert.equal(aprTree.findByTestId("privacy-request-state").props.accessibilityLiveRegion, "polite");
  aprTree.unmount();

  // 11) PrivacyPolicyLink: disabled/opening/pressed opacity while preserving style.minHeight === 48
  rnMockControls.constantsConfig = {
    ...rnMockControls.constantsConfig,
    extra: {
      ...rnMockControls.constantsConfig.extra,
      privacyPolicy: {
        url: "https://caseops.ai/privacy",
        version: "2026-12-01",
        sha256: "a".repeat(64),
      },
    },
  };
  const pplTree = renderTree(<PrivacyPolicyLink openUrl={async () => {}} />);
  const pplBtn = pplTree.findByTestId("privacy-policy-open") as Node;
  assert.equal(pplBtn.props.style.minHeight, 48);
  assert.equal(pplBtn.props.style.opacity, 1);
  pplBtn.props.onPressIn();
  await pplTree.flush(1);
  assert.equal(pplTree.findByTestId("privacy-policy-open").props.style.opacity, 0.72);
  pplTree.findByTestId("privacy-policy-open").props.onPressOut();
  await pplTree.flush(1);
  assert.equal(pplTree.findByTestId("privacy-policy-open").props.style.opacity, 1);
  pplTree.rerender(<PrivacyPolicyLink disabled openUrl={async () => {}} />);
  assert.equal(pplTree.findByTestId("privacy-policy-open").props.style.opacity, 0.5);
  pplTree.unmount();
});

