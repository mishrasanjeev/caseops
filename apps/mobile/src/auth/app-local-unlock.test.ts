import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import {
  createLocalUnlock,
  localUnlockMarker,
  sameServerBinding,
} from "./local-unlock.ts";
import type { LocalUnlockPolicy } from "./local-unlock.ts";
import type { LocalSessionBinding, SessionIdentity } from "./types.ts";
import {
  createFilePickerCoordinator,
  pickerIdentityMatches,
} from "../domain/file-picker.ts";
import { TempCleanupError } from "../files/staging.ts";
import { CameraCaptureError } from "../files/camera.ts";
import {
  createClientCompatibility,
  isCompatibilityExit,
} from "../network/client-compatibility.ts";
import {
  JsonTransport,
  MobileApiError,
  checkedOrigin,
  createExpoFetchAdapter,
} from "../network/http.ts";
import {
  createRecordLinkInbox,
  parseRecordLink,
  navigateRecordLink,
} from "../domain/record-links.ts";
import { LOCAL_NATIVE_LINK_POLICY } from "../../../web/lib/native-link-policy.cjs";
import { runPrivateFileCleanup } from "../files/private-imports.ts";
import {
  acquireDocumentPickerLease,
  clearDocumentPickerLeases,
  isDocumentPickerLeaseActive,
  remainingDocumentPickerLeaseMs,
} from "../files/picker-lease.ts";
import { createWelcomeBrowserLease } from "./welcome-browser-lease.ts";
import { PRIVACY_POLICY_OPEN_TIMEOUT_MS } from "../domain/privacy-policy.ts";

const installationId = "00000000-0000-4000-8000-000000000001";
const nonce = "00000000-0000-4000-8000-000000000002";
const original: SessionIdentity = {
  company: {
    id: "company",
    name: "Synthetic original workspace",
    slug: "synthetic",
  },
  user: {
    id: "person",
    full_name: "Synthetic original person",
    email: "synthetic@example.test",
  },
  membership: { id: "member", role: "admin" },
  capabilities: ["documents:upload"],
};
const originalBinding: LocalSessionBinding = {
  companyId: "company",
  userId: "person",
  membershipId: "member",
  sessionId: "server-session",
  sessionKey: "generation-1",
};
const foreign: SessionIdentity = {
  ...original,
  company: {
    ...original.company,
    id: "other-company",
    name: "Synthetic foreign workspace",
  },
  user: {
    ...original.user,
    id: "other-person",
    full_name: "Synthetic foreign person",
  },
  membership: { ...original.membership, id: "other-member" },
};
const foreignBinding: LocalSessionBinding = {
  companyId: foreign.company.id,
  userId: foreign.user.id,
  membershipId: foreign.membership.id,
  sessionId: "other-server-session",
  sessionKey: "generation-2",
};
const enabled: LocalUnlockPolicy = {
  version: 1,
  state: "enabled",
  installationId,
  nonce,
  binding: {
    companyId: "company",
    userId: "person",
    membershipId: "member",
    sessionId: "server-session",
  },
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// Execute the real App, local gate and picker. Only React/native hosts, SDK IO
// and the session endpoint are doubles. Real NativeSession is composed in the
// adjacent tests; this proves root callback ownership, not native acceptance.
function host(cold = false, appVersion: unknown = "1.10.0", signedOut = false) {
  const events: string[] = [];
  const browserOpens: { url: string; opened: ReturnType<typeof deferred> }[] =
    [];
  let restoreIdentity = original,
    restoreBinding = originalBinding;
  let serverIdentity: SessionIdentity | null =
    cold || signedOut ? null : original;
  let serverBinding: LocalSessionBinding | null =
    cold || signedOut ? null : originalBinding;
  let policy: unknown = cold ? structuredClone(enabled) : null;
  let marker: string | null = cold ? localUnlockMarker(enabled) : null;
  let markerRead: (() => Promise<string | null>) | null = null;
  let captureReturn: Promise<null> | null = null;
  let boundedPickerActive = false;
  let pendingCourtroomPurge: Promise<void> | null = null;
  let invalidated = () => {};
  let restoreRefusal: {
    error: MobileApiError;
    policy: "supported" | "update_required" | "unavailable";
  } | null = null;
  let sessionEnded: (cause: unknown) => Promise<void> = async () => {};
  let businessRefusal: {
    error: MobileApiError;
    cleanup: Promise<void>;
  } | null = null;
  const rejectBusiness = async (kind: string): Promise<never> => {
    events.push(kind);
    assert.ok(businessRefusal);
    serverIdentity = null;
    serverBinding = null;
    invalidated();
    await businessRefusal.cleanup;
    await sessionEnded(businessRefusal.error);
    throw businessRefusal.error;
  };
  const stateListeners = new Set<(state: string) => void>();
  let visibility = "active";
  let policyStatus: "supported" | "update_required" | "unavailable" =
    "supported";
  let pendingPolicy: Promise<Response> | null = null;
  let initialUrl: Promise<unknown> = Promise.resolve(null);
  const urlListeners = new Set<(event: { url: unknown }) => void>();
  const inboxes: ReturnType<typeof createRecordLinkInbox>[] = [];
  let transportAdmission: (
    path: string,
    method: string,
    purpose: "business" | "revalidation",
  ) => void = () => {};
  class Session {
    constructor(
      _transport: unknown,
      _store: unknown,
      _clock: unknown,
      onInvalidated: () => void,
      admit: typeof transportAdmission,
      onSessionEnded: (cause: unknown) => Promise<void> = async () => {},
    ) {
      invalidated = onInvalidated;
      sessionEnded = onSessionEnded;
      transportAdmission = admit;
    }
    get identity() {
      return serverIdentity ? structuredClone(serverIdentity) : null;
    }
    get localBinding() {
      return serverBinding ? { ...serverBinding } : null;
    }
    get sessionKey() {
      return serverBinding?.sessionKey || "signed-out";
    }
    async restore() {
      events.push("restore-credential");
      if (restoreRefusal) {
        serverIdentity = null;
        serverBinding = null;
        invalidated();
        policyStatus = restoreRefusal.policy;
        await sessionEnded(restoreRefusal.error);
        throw restoreRefusal.error;
      }
      if (signedOut) return null;
      serverIdentity = restoreIdentity;
      serverBinding = restoreBinding;
      return structuredClone(restoreIdentity);
    }
    async revalidate() {
      events.push("server-revalidate");
      assert.ok(serverIdentity);
      return structuredClone(serverIdentity);
    }
    async signOut() {
      events.push("server-sign-out");
      serverIdentity = null;
      serverBinding = null;
      invalidated();
    }
    async exchange() {
      assert.fail("No normal browser auth is requested by this source control");
    }
    async request(path: string, init: RequestInit = {}) {
      transportAdmission(path, init.method || "GET", "business");
      if (businessRefusal) return rejectBusiness("business-json");
      assert.fail("No business API is requested by this source control");
    }
    async requestBytes(path: string) {
      transportAdmission(path, "GET", "business");
      if (businessRefusal) return rejectBusiness("business-bytes");
      assert.fail("No private file read is requested by this source control");
    }
  }
  const store = {
    async readPolicy() {
      events.push("policy-read");
      return structuredClone(policy);
    },
    async writePolicy(value: unknown) {
      events.push("policy-write");
      policy = structuredClone(value);
    },
    async writeMarker(value: string) {
      events.push("marker-write");
      marker = value;
    },
    async clearMarker() {
      events.push("marker-clear");
      marker = null;
    },
    async readMarker() {
      events.push("protected-read");
      return markerRead ? markerRead() : marker;
    },
    async clear() {
      events.push("local-clear");
      policy = null;
      marker = null;
    },
    supported: () => true,
    nonce: () => nonce,
  };
  const hooks: any[] = [];
  let index = 0;
  const pendingEffects: (() => void)[] = [];
  const same = (a: unknown[] | undefined, b: unknown[]) =>
    a?.length === b.length && a.every((x, n) => x === b[n]);
  const react = {
    useState(value: any) {
      const key = index++;
      if (!(key in hooks))
        hooks[key] = typeof value === "function" ? value() : value;
      return [
        hooks[key],
        (next: any) => {
          hooks[key] = typeof next === "function" ? next(hooks[key]) : next;
        },
      ];
    },
    useRef(value: any) {
      const key = index++;
      return (hooks[key] ??= { current: value });
    },
    useMemo(fn: () => any, deps: unknown[]) {
      const key = index++,
        old = hooks[key];
      if (!old || !same(old.deps, deps)) hooks[key] = { deps, value: fn() };
      return hooks[key].value;
    },
    useCallback(fn: () => any, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(effect: () => any, deps: unknown[]) {
      const key = index++,
        old = hooks[key];
      if (!old || !same(old.deps, deps)) {
        const slot = { deps, cleanup: old?.cleanup };
        hooks[key] = slot;
        pendingEffects.push(() => {
          old?.cleanup?.();
          slot.cleanup = effect();
        });
      }
    },
  };
  const jsx = (type: any, props: any) => ({ type, props });
  const bindings: Record<string, any> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      AppState: {
        get currentState() {
          return visibility;
        },
        addEventListener(_name: string, listener: (state: string) => void) {
          stateListeners.add(listener);
          return { remove: () => stateListeners.delete(listener) };
        },
      },
      Platform: { OS: "ios", Version: "26.5" },
      Linking: {
        openURL(url: string) {
          events.push("browser-open");
          const opened = deferred();
          browserOpens.push({ url, opened });
          return opened.promise;
        },
        getInitialURL() {
          events.push("record-initial-read");
          return initialUrl;
        },
        addEventListener(
          _name: string,
          listener: (event: { url: unknown }) => void,
        ) {
          urlListeners.add(listener);
          return {
            remove() {
              urlListeners.delete(listener);
            },
          };
        },
      },
      StyleSheet: { create: (value: any) => value },
      Text: "Text",
      View: "View",
    },
    "expo-constants": {
      __esModule: true,
      default: {
        expoConfig: {
          extra: {
            apiOrigin: "https://caseops.ai",
            webOrigin: "https://caseops.ai",
            automatedTest: true,
            nativeLinkPolicy: LOCAL_NATIVE_LINK_POLICY,
          },
          version: appVersion,
        },
      },
    },
    "expo-crypto": {
      // Holds an admitted sign-in in flight before it reaches the browser.
      getRandomBytesAsync: () => new Promise(() => {}),
    },
    "expo-web-browser": {
      maybeCompleteAuthSession() {},
      openAuthSessionAsync() {
        events.push("browser-sign-in");
        assert.fail("No browser sign-in in this source control");
      },
    },
    "expo/fetch": {
      async fetch(url: string, init: RequestInit) {
        assert.match(
          url,
          /\/api\/auth\/native\/compatibility\?platform=ios&client_version=1\.10\.0$/,
        );
        assert.equal(new Headers(init.headers).get("Authorization"), null);
        assert.equal(
          new Headers(init.headers).get("X-CaseOps-Client-Version"),
          "1.10.0",
        );
        events.push("compatibility-public");
        if (pendingPolicy) return pendingPolicy;
        if (policyStatus === "unavailable")
          return new Response("unavailable", { status: 503 });
        return Response.json({
          protocol_version: 1,
          platform: "ios",
          client_version: "1.10.0",
          minimum_supported_version:
            policyStatus === "update_required" ? "2.0.0" : null,
          status: policyStatus,
        });
      },
    },
    "expo-screen-capture": {
      usePreventScreenCapture() {},
      async preventScreenCaptureAsync() {
        events.push("screen-capture-prevent");
      },
      async enableAppSwitcherProtectionAsync(blur: number) {
        events.push(`app-switcher-blur:${blur}`);
      },
    },
    "expo-status-bar": { StatusBar: "StatusBar" },
    "react-native-safe-area-context": {
      SafeAreaProvider: "SafeAreaProvider",
      SafeAreaView: "SafeAreaView",
    },
    "./src/application/MobileApplication": {
      MobileApplication: "PrivateApplication",
    },
    "./src/components/SignInPanel": { SignInPanel: "SignInPanel" },
    "./src/components/LocalLockPanel": { LocalLockPanel: "LocalLockPanel" },
    "./src/components/ClientCompatibilityPanel": {
      ClientCompatibilityPanel: "ClientCompatibilityPanel",
    },
    "./src/network/client-compatibility": {
      createClientCompatibility,
      isCompatibilityExit,
    },
    "./src/auth/local-unlock": { createLocalUnlock, sameServerBinding },
    "./src/auth/biometric-store": { createBiometricStore: () => store },
    "./src/auth/handoff": {
      authSessionCallback() {
        events.push("sign-in-admitted");
        return { redirectUri: "caseops://auth", options: {} };
      },
    },
    "./src/auth/welcome-browser-lease": { createWelcomeBrowserLease },
    "../web/lib/native-link-policy.cjs": {
      DISABLED_NATIVE_LINK_POLICY: { mode: "disabled" },
    },
    "./src/auth/session": { NativeSession: Session },
    "./src/auth/secure-store": {
      credentialStore: {},
      initializeDeviceStore: async () => installationId,
      resetDeviceStoreBinding: async () => {},
    },
    "./src/network/http": {
      checkedOrigin,
      createExpoFetchAdapter,
      JsonTransport,
      MobileApiError,
    },
    "./src/domain/file-picker": {
      createFilePickerCoordinator,
      pickerIdentityMatches,
    },
    "./src/domain/record-links": {
      createRecordLinkInbox: (
        ...args: Parameters<typeof createRecordLinkInbox>
      ) => {
        const inbox = createRecordLinkInbox(...args);
        inboxes.push(inbox);
        return inbox;
      },
      parseRecordLink,
    },
    "./src/files/native": {
      pickFile: async () => {
        events.push("picker");
        return null;
      },
      capturePhoto: async () => {
        events.push("capture");
        return captureReturn;
      },
      cleanupPickedFile() {},
      isBoundedDocumentPickerActive() {
        return boundedPickerActive;
      },
      purgeMatterFileTemps() {
        events.push("file-purge");
      },
    },
    "./src/files/private-export": {
      purgePrivateExportTemps() {
        events.push("export-purge");
      },
    },
    "./src/components/PrivateErrorBoundary": {
      PrivateErrorBoundary: ({ children }: { children?: unknown }) => children,
    },
    "./src/files/staging": { TempCleanupError },
    "./src/files/camera": { CameraCaptureError },
    "./src/files/private-imports": { runPrivateFileCleanup },
    "./src/files/picker-lease": {
      clearDocumentPickerLeases,
      isDocumentPickerLeaseActive,
      remainingDocumentPickerLeaseMs,
    },
    "./src/components/brand-fonts": { useBrandFonts: () => true },
    "./src/components/theme": {
      colors: {
        background: "background",
        danger: "danger",
        ink: "ink",
        line: "line",
        muted: "muted",
        sidebar: "sidebar",
        surface: "surface",
      },
    },
    "./src/storage/courtroom-cache": {
      purgeCourtroomCache: async () => {
        events.push("courtroom-cache-purge");
        if (pendingCourtroomPurge) await pendingCourtroomPurge;
      },
    },
  };
  const code = ts.transpileModule(
    readFileSync(new URL("../../App.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", "__DEV__", code)(
    (name: string) => {
      assert.ok(Object.hasOwn(bindings, name), name);
      return bindings[name];
    },
    module,
    module.exports,
    false,
  );
  let tree: any;
  const render = () => {
    index = 0;
    tree = module.exports.default();
    for (const effect of pendingEffects.splice(0)) effect();
  };
  return {
    events,
    browserOpens,
    refuseStoredSession(
      error: MobileApiError,
      nextPolicy: "supported" | "update_required" | "unavailable" = "supported",
    ) {
      serverIdentity = null;
      serverBinding = null;
      policy = null;
      marker = null;
      restoreRefusal = { error, policy: nextPolicy };
    },
    refuseBusinessSession(error: MobileApiError, cleanup = Promise.resolve()) {
      businessRefusal = { error, cleanup };
    },
    render,
    async flush() {
      await new Promise((resolve) => setImmediate(resolve));
      render();
    },
    props(type: string) {
      const result: any[] = [];
      const visit = (node: any) => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (!node || typeof node !== "object") return;
        if (node.type === type) result.push(node.props);
        visit(node.props?.children);
      };
      visit(tree);
      assert.equal(result.length, 1, JSON.stringify({ type, events, tree }));
      return result[0];
    },
    text: () => JSON.stringify(tree),
    adoptForeign() {
      serverIdentity = foreign;
      serverBinding = foreignBinding;
    },
    invalidate() {
      serverIdentity = null;
      serverBinding = null;
      invalidated();
    },
    appState(state: string) {
      visibility = state;
      for (const listener of stateListeners) listener(state);
    },
    holdMarker(fn: () => Promise<string | null>) {
      markerRead = fn;
    },
    holdCapture(value: Promise<null>) {
      captureReturn = value;
    },
    compatibility(status: typeof policyStatus) {
      policyStatus = status;
    },
    holdCompatibility(value: Promise<Response> | null) {
      pendingPolicy = value;
    },
    initialRecordUrl(value: Promise<unknown>) {
      initialUrl = value;
    },
    warmRecordUrl(url: unknown) {
      for (const listener of urlListeners) listener({ url });
    },
    recordInbox() {
      assert.equal(inboxes.length, 1);
      return inboxes[0];
    },
    retainedUrlListener() {
      assert.equal(urlListeners.size, 1);
      return [...urlListeners][0];
    },
    recordProfile(
      companyId = "00000000-0000-4000-8000-000000000100",
      sessionKey = originalBinding.sessionKey,
      sessionId = originalBinding.sessionId,
    ) {
      restoreIdentity = {
        ...original,
        company: { ...original.company, id: companyId },
      };
      restoreBinding = { ...originalBinding, companyId, sessionKey, sessionId };
      if (!cold || serverIdentity !== null) {
        serverIdentity = restoreIdentity;
        serverBinding = restoreBinding;
      }
      if (cold) {
        policy = { ...enabled, binding: { ...enabled.binding, companyId } };
        marker = localUnlockMarker(policy as LocalUnlockPolicy);
      }
      return { ...restoreBinding };
    },
    setBoundedPickerActive(active: boolean) {
      boundedPickerActive = active;
    },
    holdCourtroomPurge(value: Promise<void> | null) {
      pendingCourtroomPurge = value;
    },
    close() {
      for (const slot of hooks) slot?.cleanup?.();
    },
  };
}

test("actual App resumes the current Files route on camera denial and retires it on sign-in change", async () => {
  const f = host();
  const permission = deferred<null>();
  f.holdCapture(permission.promise);
  f.render();
  await f.flush();
  f.props("PrivateApplication").onCapturePhoto("owned-matter", 7);
  f.appState("inactive");
  await f.flush();
  assert.doesNotMatch(f.text(), /PrivateApplication/);
  f.appState("active");
  await f.flush();
  permission.reject(new CameraCaptureError("permission"));
  await f.flush();
  const restored = f.props("PrivateApplication");
  assert.equal(restored.initialFilesMatterId, "owned-matter");
  assert.deepEqual(restored.cameraPermissionDenial, {
    companyId: originalBinding.companyId,
    userId: originalBinding.userId,
    membershipId: originalBinding.membershipId,
    sessionKey: originalBinding.sessionKey,
    matterId: "owned-matter",
    expectedLifecycleVersion: 7,
  });
  assert.equal(restored.selectedFile, null);
  assert.doesNotMatch(f.text(), /app-operation-error/);
  assert.equal(f.events.filter((event) => event === "capture").length, 1);
  f.invalidate();
  f.adoptForeign();
  f.appState("inactive");
  f.appState("active");
  await f.flush();
  const next = f.props("PrivateApplication");
  assert.equal(next.identity.user.id, foreign.user.id);
  assert.equal(next.initialFilesMatterId, undefined);
  assert.equal(next.cameraPermissionDenial, undefined);
  f.close();
});

test("actual App retained Account/file callbacks cannot enable, sign out or capture for a newer revalidated principal", async () => {
  const f = host();
  f.render();
  await f.flush();
  const previous = f.props("PrivateApplication");
  f.adoptForeign();
  f.appState("inactive");
  f.appState("active");
  await f.flush();
  assert.equal(f.props("PrivateApplication").identity.user.id, foreign.user.id);
  await previous.localUnlock.enable();
  await previous.onSignOut();
  previous.onChooseFile("matter", 1);
  previous.onCapturePhoto("matter", 1);
  await f.flush();
  assert.equal(
    f.events.filter(
      (x) =>
        x === "policy-write" ||
        x === "marker-write" ||
        x === "server-sign-out" ||
        x === "picker" ||
        x === "capture",
    ).length,
    0,
  );
  assert.equal(f.props("PrivateApplication").identity.user.id, foreign.user.id);
  f.close();
});

test("actual App cold opt-in avoids credential restore and discards a stale prompt before another principal can appear", async () => {
  const f = host(true),
    pending = deferred<string | null>();
  f.holdMarker(() => pending.promise);
  f.render();
  await f.flush();
  const oldPanel = f.props("LocalLockPanel");
  assert.equal(f.events.includes("restore-credential"), false);
  assert.equal(f.events.includes("browser-sign-in"), false);
  oldPanel.onUnlock();
  await f.flush();
  assert.equal(f.events.filter((x) => x === "protected-read").length, 1);
  assert.equal(f.events.includes("restore-credential"), false);
  f.invalidate();
  f.adoptForeign();
  pending.resolve(localUnlockMarker(enabled));
  await f.flush();
  oldPanel.onUnlock();
  await f.flush();
  assert.equal(f.events.filter((x) => x === "protected-read").length, 1);
  assert.equal(f.events.includes("restore-credential"), false);
  assert.doesNotMatch(
    f.text(),
    /PrivateApplication|Synthetic original person|Synthetic foreign person|Synthetic foreign workspace/,
  );
  f.close();
});

test("actual App compatibility floor covers private screens and rejects retained business/camera callbacks until an explicit recheck", async () => {
  const f = host();
  f.render();
  await f.flush();
  const previous = f.props("PrivateApplication");
  f.compatibility("update_required");
  f.appState("background");
  f.appState("active");
  await f.flush();
  assert.doesNotMatch(
    f.text(),
    /PrivateApplication|Synthetic original person|Synthetic original workspace/,
  );
  assert.equal(
    f.props("ClientCompatibilityPanel").state.status,
    "update_required",
  );
  const revalidations = f.events.filter(
    (x) => x === "server-revalidate",
  ).length;
  await assert.rejects(
    previous.request("/api/matters/"),
    (e: unknown) => e instanceof MobileApiError && e.status === 426,
  );
  await assert.rejects(
    previous.viewer.requestBytes(
      "/api/matters/unused/attachments/unused/download",
      { maxBytes: 1 },
    ),
    (e: unknown) => e instanceof MobileApiError && e.status === 426,
  );
  previous.onChooseFile("matter", 1);
  previous.onCapturePhoto("matter", 1);
  await previous.localUnlock.enable();
  assert.equal(
    f.events.some((x) => ["picker", "capture", "marker-write"].includes(x)),
    false,
  );
  assert.equal(
    f.events.filter((x) => x === "server-revalidate").length,
    revalidations,
  );
  f.compatibility("supported");
  f.props("ClientCompatibilityPanel").onRetry();
  await f.flush();
  assert.equal(
    f.props("PrivateApplication").identity.user.id,
    original.user.id,
  );
  f.close();
});

test("actual App unavailable cold policy reads no refresh/marker; retry preserves biometric proof before private restore and does not cancel its owned inactive prompt", async () => {
  const f = host(true);
  f.compatibility("unavailable");
  f.render();
  await f.flush();
  assert.equal(f.props("ClientCompatibilityPanel").state.status, "unavailable");
  assert.equal(f.events.includes("restore-credential"), false);
  assert.equal(f.events.includes("protected-read"), false);
  f.compatibility("supported");
  f.props("ClientCompatibilityPanel").onRetry();
  await f.flush();
  const marker = deferred<string | null>();
  f.holdMarker(() => marker.promise);
  f.props("LocalLockPanel").onUnlock();
  await f.flush();
  const publicReads = f.events.filter(
    (x) => x === "compatibility-public",
  ).length;
  f.appState("inactive");
  f.appState("active");
  marker.resolve(localUnlockMarker(enabled));
  await f.flush();
  assert.equal(
    f.events.filter((x) => x === "compatibility-public").length,
    publicReads,
  );
  assert.equal(f.events.filter((x) => x === "protected-read").length, 1);
  assert.ok(
    f.events.indexOf("protected-read") < f.events.indexOf("restore-credential"),
  );
  assert.equal(
    f.props("PrivateApplication").identity.user.id,
    original.user.id,
  );
  f.close();
});

test("actual App below-floor signout stays explicit and never opens browser sign-in or private content", async () => {
  const f = host();
  f.compatibility("update_required");
  f.render();
  await f.flush();
  f.props("ClientCompatibilityPanel").onSignOut();
  await f.flush();
  assert.equal(f.events.filter((x) => x === "server-sign-out").length, 1);
  assert.equal(f.events.includes("restore-credential"), false);
  assert.equal(f.events.includes("browser-sign-in"), false);
  assert.doesNotMatch(f.text(), /PrivateApplication|Synthetic original person/);
  assert.equal(
    f.props("ClientCompatibilityPanel").state.status,
    "update_required",
  );
  f.close();
});

test("actual App retained business and security reads stay closed after public policy succeeds but before the enabled biometric marker is proved", async () => {
  const f = host();
  f.render();
  await f.flush();
  const previous = f.props("PrivateApplication");
  await previous.localUnlock.enable();
  await f.flush();
  f.appState("background");
  f.appState("active");
  await f.flush();
  assert.equal(f.props("LocalLockPanel").biometric, true);
  for (const path of [
    "/api/matters/",
    "/api/auth/me",
    "/api/auth/native/sessions",
  ])
    await assert.rejects(
      previous.request(path),
      (e: unknown) =>
        e instanceof MobileApiError && e.code === "local_device_locked",
    );
  await assert.rejects(
    previous.viewer.requestBytes(
      "/api/matters/unused/attachments/unused/download",
      { maxBytes: 1 },
    ),
    (e: unknown) =>
      e instanceof MobileApiError && e.code === "local_device_locked",
  );
  previous.onCapturePhoto("matter", 1);
  assert.equal(f.events.includes("capture"), false);
  f.props("LocalLockPanel").onUnlock();
  await f.flush();
  assert.equal(
    f.props("PrivateApplication").identity.user.id,
    original.user.id,
  );
  f.close();
});

test("actual App with missing build-version metadata offers honest retry/signout and performs zero policy or credential reads", async () => {
  const f = host(false, null);
  f.render();
  await f.flush();
  assert.equal(f.props("ClientCompatibilityPanel").state.status, "unavailable");
  f.props("ClientCompatibilityPanel").onRetry();
  await f.flush();
  assert.equal(
    f.events.some((x) =>
      [
        "compatibility-public",
        "restore-credential",
        "server-revalidate",
      ].includes(x),
    ),
    false,
  );
  assert.doesNotMatch(f.text(), /PrivateApplication|Synthetic original person/);
  f.close();
});

const linkedCompany = "00000000-0000-4000-8000-000000000100";
const linkedMatter = "00000000-0000-4000-8000-000000000101";
const linkedOtherMatter = "00000000-0000-4000-8000-000000000102";
const recordUrl = (matter = linkedMatter) =>
  `caseops://open/workspaces/${linkedCompany}/matters/${matter}/files`;

test("actual App cold record URL remains only a locator until compatibility and the biometric/server binding are proved", async () => {
  const f = host(true),
    binding = f.recordProfile();
  f.initialRecordUrl(Promise.resolve(recordUrl()));
  f.render();
  await f.flush();
  const inbox = f.recordInbox(),
    pending = inbox.snapshot.pending;
  assert.ok(pending);
  assert.equal(inbox.claim(pending.id, binding), null);
  assert.equal(f.events.includes("restore-credential"), false);
  assert.equal(f.events.includes("server-revalidate"), false);
  f.props("LocalLockPanel").onUnlock();
  await f.flush();
  const app = f.props("PrivateApplication"),
    routes: unknown[] = [];
  assert.equal(app.recordLinks.inbox, inbox);
  navigateRecordLink(
    inbox,
    app.recordLinks.binding,
    app.identity,
    app.sessionKey,
    (leave) => leave(),
    (route) => routes.push(route),
  );
  assert.deepEqual(routes, [
    { type: "matter", matterId: linkedMatter, section: "Files" },
  ]);
  assert.equal(inbox.snapshot.pending, null);
  assert.equal(f.events.filter((x) => x === "record-initial-read").length, 1);
  f.close();
});

test("actual App warm record listener filters OAuth callbacks, query tokens, foreign origins and malformed inputs before the record inbox", async () => {
  const f = host();
  f.recordProfile();
  f.render();
  await f.flush();
  const inbox = f.recordInbox(),
    receive = inbox.receive;
  let received = 0;
  inbox.receive = (value) => {
    ++received;
    return receive(value);
  };
  for (const input of [
    "caseops://oauth/callback?code=synthetic-code&state=synthetic-state",
    `${recordUrl()}?token=synthetic`,
    `https://foreign.invalid/native/open/workspaces/${linkedCompany}/matters/${linkedMatter}`,
    null,
    { url: recordUrl() },
    `${recordUrl()}\n`,
  ])
    f.warmRecordUrl(input);
  assert.equal(received, 0);
  assert.equal(inbox.snapshot.pending, null);
  f.warmRecordUrl(recordUrl());
  await f.flush();
  assert.equal(received, 1);
  const accepted = f.recordInbox().snapshot.pending;
  assert.ok(accepted);
  assert.equal(accepted.target.companyId, linkedCompany);
  assert.equal(f.events.filter((x) => x === "server-revalidate").length, 1);
  f.close();
});

test("actual App warm pending record cannot be claimed through a retained rendered binding while locally locked", async () => {
  const f = host();
  f.recordProfile();
  f.render();
  await f.flush();
  const previous = f.props("PrivateApplication");
  await previous.localUnlock.enable();
  await f.flush();
  f.appState("background");
  f.appState("active");
  await f.flush();
  f.warmRecordUrl(recordUrl());
  await f.flush();
  const inbox = f.recordInbox(),
    routes: unknown[] = [];
  navigateRecordLink(
    inbox,
    previous.recordLinks.binding,
    previous.identity,
    previous.sessionKey,
    (leave) => leave(),
    (route) => routes.push(route),
  );
  assert.equal(routes.length, 0);
  assert.ok(inbox.snapshot.pending);
  f.props("LocalLockPanel").onUnlock();
  await f.flush();
  const current = f.props("PrivateApplication");
  navigateRecordLink(
    inbox,
    current.recordLinks.binding,
    current.identity,
    current.sessionKey,
    (leave) => leave(),
    (route) => routes.push(route),
  );
  assert.deepEqual(routes, [
    { type: "matter", matterId: linkedMatter, section: "Files" },
  ]);
  f.close();
});

test("actual App newer warm record wins over a delayed initial URL without additional reads or navigation", async () => {
  const f = host(),
    initial = deferred<unknown>();
  f.recordProfile();
  f.initialRecordUrl(initial.promise);
  f.render();
  await f.flush();
  f.warmRecordUrl(recordUrl(linkedOtherMatter));
  await f.flush();
  const before = f.recordInbox().snapshot.pending;
  assert.ok(before);
  initial.resolve(recordUrl());
  await f.flush();
  assert.equal(f.recordInbox().snapshot.pending, before);
  assert.deepEqual(before.target.route, {
    type: "matter",
    matterId: linkedOtherMatter,
    section: "Files",
  });
  assert.equal(f.events.filter((x) => x === "record-initial-read").length, 1);
  f.close();
});

test("actual App logout and retirement discard pending records and fence late initial/warm callbacks", async () => {
  const f = host(),
    initial = deferred<unknown>();
  f.recordProfile();
  f.initialRecordUrl(initial.promise);
  f.render();
  await f.flush();
  const inbox = f.recordInbox(),
    retiredListener = f.retainedUrlListener();
  f.warmRecordUrl(recordUrl());
  await f.flush();
  assert.ok(inbox.snapshot.pending);
  await f.props("PrivateApplication").onSignOut();
  await f.flush();
  assert.equal(inbox.snapshot.pending, null);
  initial.resolve(recordUrl(linkedOtherMatter));
  await f.flush();
  assert.equal(inbox.snapshot.pending, null);
  f.close();
  retiredListener({ url: recordUrl() });
  assert.equal(inbox.snapshot.pending, null);
  assert.equal(f.events.filter((x) => x === "server-sign-out").length, 1);
});

test("actual App captured prelogout warm callback cannot reclassify its URL as cold while a new current listener still accepts a legitimate event", async () => {
  const f = host();
  f.recordProfile();
  f.render();
  await f.flush();
  const old = f.retainedUrlListener(),
    inbox = f.recordInbox();
  await f.props("PrivateApplication").onSignOut();
  await f.flush();
  old({ url: recordUrl() });
  assert.equal(inbox.snapshot.pending, null);
  assert.notEqual(f.retainedUrlListener(), old);
  f.warmRecordUrl(recordUrl(linkedOtherMatter));
  await f.flush();
  const next = f.recordInbox().snapshot.pending;
  assert.ok(next);
  assert.deepEqual(next.target.route, {
    type: "matter",
    matterId: linkedOtherMatter,
    section: "Files",
  });
  f.close();
});

test("actual App old warm callback remains refused after a new server session is adopted and validated, while its fresh listener routes normally", async () => {
  const f = host();
  f.recordProfile();
  f.render();
  await f.flush();
  const old = f.retainedUrlListener(),
    inbox = f.recordInbox();
  await f.props("PrivateApplication").onSignOut();
  await f.flush();
  f.recordProfile(linkedCompany, "generation-2", "server-session-2");
  f.appState("inactive");
  f.appState("active");
  await f.flush();
  const current = f.props("PrivateApplication");
  assert.equal(current.recordLinks.binding.sessionId, "server-session-2");
  old({ url: recordUrl() });
  assert.equal(inbox.snapshot.pending, null);
  f.warmRecordUrl(recordUrl(linkedOtherMatter));
  await f.flush();
  const routes: unknown[] = [];
  navigateRecordLink(
    inbox,
    current.recordLinks.binding,
    current.identity,
    current.sessionKey,
    (leave) => leave(),
    (route) => routes.push(route),
  );
  assert.deepEqual(routes, [
    { type: "matter", matterId: linkedOtherMatter, section: "Files" },
  ]);
  f.close();
});

test("actual App late initial URL rejection cannot add an obsolete error after a newer warm record is accepted and routed", async () => {
  const f = host(),
    initial = deferred<unknown>();
  f.recordProfile();
  f.initialRecordUrl(initial.promise);
  f.render();
  await f.flush();
  f.warmRecordUrl(recordUrl());
  await f.flush();
  const app = f.props("PrivateApplication"),
    inbox = f.recordInbox(),
    routes: unknown[] = [];
  navigateRecordLink(
    inbox,
    app.recordLinks.binding,
    app.identity,
    app.sessionKey,
    (leave) => leave(),
    (route) => routes.push(route),
  );
  assert.deepEqual(routes, [
    { type: "matter", matterId: linkedMatter, section: "Files" },
  ]);
  assert.equal(inbox.snapshot.pending, null);
  initial.reject(new Error("SYNTHETIC_PRIVATE_INITIAL_ERROR"));
  await f.flush();
  assert.doesNotMatch(
    f.text(),
    /initial record link could not be read|SYNTHETIC_PRIVATE_INITIAL_ERROR|app-operation-error/,
  );
  assert.equal(
    f.props("PrivateApplication").identity.user.id,
    original.user.id,
  );
  f.close();
});

const welcomePolicyUrl = "https://caseops.ai/privacy-policy";
const signInsAdmitted = (f: ReturnType<typeof host>) =>
  f.events.filter((x) => x === "sign-in-admitted").length;

test("actual App welcome privacy launch and sign-in each refuse the other while one is in flight", async () => {
  const f = host(false, "1.10.0", true);
  f.render();
  await f.flush();
  const welcome = f.props("SignInPanel");
  assert.equal(welcome.privacyOpening, false);
  assert.equal(welcome.canOpenBrowser(), true);
  const launch = welcome.openPrivacyPolicy(welcomePolicyUrl);
  const repeated = welcome.openPrivacyPolicy(welcomePolicyUrl);
  assert.equal(f.browserOpens.length, 1);
  await assert.rejects(repeated, /Browser action unavailable/);
  welcome.onContinue();
  f.render();
  const opening = f.props("SignInPanel");
  assert.equal(opening.privacyOpening, true);
  assert.equal(opening.canOpenBrowser(), false);
  opening.onContinue();
  assert.equal(signInsAdmitted(f), 0);
  assert.deepEqual(
    f.browserOpens.map(({ url }) => url),
    [welcomePolicyUrl],
  );

  f.browserOpens[0].opened.resolve(undefined);
  await launch;
  f.render();
  const ready = f.props("SignInPanel");
  assert.equal(ready.privacyOpening, false);
  ready.onContinue();
  assert.equal(signInsAdmitted(f), 1);
  f.render();
  const duringSignIn = [
    f.props("SignInPanel").openPrivacyPolicy(welcomePolicyUrl),
    ready.openPrivacyPolicy(welcomePolicyUrl),
  ];
  assert.equal(f.browserOpens.length, 1);
  for (const refused of duringSignIn)
    await assert.rejects(refused, /Browser action unavailable/);
  f.close();
});

test("actual App welcome browser lease ends at the privacy acknowledgement deadline and a late original settlement cannot end a newer launch", async (t) => {
  const f = host(false, "1.10.0", true);
  f.render();
  await f.flush();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => t.mock.timers.reset());
  const first = f.props("SignInPanel").openPrivacyPolicy(welcomePolicyUrl);
  t.mock.timers.tick(PRIVACY_POLICY_OPEN_TIMEOUT_MS - 1);
  f.render();
  assert.equal(f.props("SignInPanel").privacyOpening, true);
  f.props("SignInPanel").onContinue();
  assert.equal(signInsAdmitted(f), 0);
  t.mock.timers.tick(1);
  f.render();
  const released = f.props("SignInPanel");
  assert.equal(released.privacyOpening, false);
  assert.equal(released.canOpenBrowser(), true);

  const second = released.openPrivacyPolicy(welcomePolicyUrl);
  f.browserOpens[0].opened.resolve(undefined);
  await first;
  f.render();
  assert.equal(f.props("SignInPanel").privacyOpening, true);
  f.props("SignInPanel").onContinue();
  assert.equal(signInsAdmitted(f), 0);

  f.browserOpens[1].opened.resolve(undefined);
  await second;
  f.render();
  assert.equal(f.props("SignInPanel").privacyOpening, false);
  f.props("SignInPanel").onContinue();
  assert.equal(signInsAdmitted(f), 1);
  assert.equal(f.browserOpens.length, 2);
  f.close();
});

test("actual App welcome browser lease ends on return from the background, not on a transient inactive state", async () => {
  const f = host(false, "1.10.0", true);
  f.render();
  await f.flush();
  const launch = f.props("SignInPanel").openPrivacyPolicy(welcomePolicyUrl);
  f.appState("inactive");
  f.appState("active");
  await f.flush();
  await f.flush();
  assert.equal(f.props("SignInPanel").privacyOpening, true);
  f.props("SignInPanel").onContinue();
  assert.equal(signInsAdmitted(f), 0);

  f.appState("inactive");
  f.appState("background");
  await f.flush();
  assert.match(f.text(), /CaseOps locked/);
  f.appState("active");
  await f.flush();
  await f.flush();
  const returned = f.props("SignInPanel");
  assert.equal(returned.privacyOpening, false);
  returned.onContinue();
  assert.equal(signInsAdmitted(f), 1);

  f.browserOpens[0].opened.resolve(undefined);
  await launch;
  f.render();
  assert.equal(f.browserOpens.length, 1);
  f.close();
});

test("actual App returns to secure sign-in after a rejected stored session and a fresh public policy check", async () => {
  for (const status of [401, 403]) {
    const f = host();
    try {
      f.refuseStoredSession(
        new MobileApiError("Sign in again.", status, "native_mfa_required"),
      );
      f.render();
      await f.flush();
      await f.flush();
      const signIn = f.props("SignInPanel");
      assert.equal(signIn.busy, false);
      assert.equal(
        f.events.filter((x) => x === "restore-credential").length,
        1,
      );
      assert.equal(
        f.events.filter((x) => x === "compatibility-public").length,
        2,
      );
      assert.equal(f.events.includes("server-revalidate"), false);
      assert.equal(f.events.includes("browser-sign-in"), false);
      assert.doesNotMatch(
        f.text(),
        /PrivateApplication|ClientCompatibilityPanel|Synthetic original person/,
      );
    } finally {
      f.close();
    }
  }
});

test("actual App keeps cleanup failures and unknown refresh outcomes closed without automatic recovery", async () => {
  for (const error of [
    new MobileApiError("Clear failed.", 401, "native_storage_clear_failed"),
    new MobileApiError("Cleanup failed.", 401, "native_session_cleanup_failed"),
    new MobileApiError("Lost response.", 0, "network_failure", "unknown"),
    new MobileApiError("Unknown mutation.", 403, "unknown_refresh", "unknown"),
  ]) {
    const f = host();
    try {
      f.refuseStoredSession(error);
      f.render();
      await f.flush();
      await f.flush();
      assert.equal(
        f.props("ClientCompatibilityPanel").state.status,
        "checking",
      );
      assert.equal(
        f.events.filter((x) => x === "restore-credential").length,
        1,
      );
      assert.equal(
        f.events.filter((x) => x === "compatibility-public").length,
        1,
      );
      assert.equal(f.events.includes("server-revalidate"), false);
      assert.doesNotMatch(f.text(), /PrivateApplication|SignInPanel/);
    } finally {
      f.close();
    }
  }
});

test("actual App rechecks the current public policy after session rejection and preserves denial or failure", async () => {
  for (const policy of ["update_required", "unavailable"] as const) {
    const f = host();
    try {
      f.refuseStoredSession(
        new MobileApiError("Sign in again.", 403, "native_mfa_required"),
        policy,
      );
      f.render();
      await f.flush();
      await f.flush();
      assert.equal(f.props("ClientCompatibilityPanel").state.status, policy);
      assert.equal(
        f.events.filter((x) => x === "compatibility-public").length,
        2,
      );
      assert.equal(
        f.events.filter((x) => x === "restore-credential").length,
        1,
      );
      assert.equal(f.events.includes("server-revalidate"), false);
      assert.doesNotMatch(f.text(), /PrivateApplication|SignInPanel/);
    } finally {
      f.close();
    }
  }
});

test("actual App recovers rejected foreground JSON and private-file sessions without replaying either operation", async () => {
  for (const kind of ["json", "bytes"] as const)
    for (const status of [401, 403]) {
      const f = host();
      try {
        f.render();
        await f.flush();
        await f.flush();
        const app = f.props("PrivateApplication"),
          error = new MobileApiError(
            "Sign in again.",
            status,
            "native_mfa_required",
          );
        f.refuseBusinessSession(error);
        const operation =
          kind === "json"
            ? app.request("/api/account/deletion-requests")
            : app.viewer.requestBytes(
                "/api/matters/00000000-0000-4000-8000-000000000001/attachments/00000000-0000-4000-8000-000000000002/download",
                { maxBytes: 100 },
              );
        await assert.rejects(operation, (e) => e === error);
        await f.flush();
        await f.flush();
        assert.equal(f.props("SignInPanel").busy, false);
        assert.equal(
          f.events.filter((x) => x === "compatibility-public").length,
          2,
        );
        assert.equal(
          f.events.filter((x) => x === "business-" + kind).length,
          1,
        );
        assert.equal(f.events.includes("browser-sign-in"), false);
        assert.doesNotMatch(
          f.text(),
          /PrivateApplication|ClientCompatibilityPanel|Synthetic original person/,
        );
      } finally {
        f.close();
      }
    }
});

test("foreground session recovery waits for completed private cleanup and refuses unknown or failed cleanup", async () => {
  const f = host(),
    cleanup = deferred<void>();
  try {
    f.render();
    await f.flush();
    await f.flush();
    const app = f.props("PrivateApplication"),
      error = new MobileApiError("Sign in again.", 403, "native_mfa_required");
    f.refuseBusinessSession(error, cleanup.promise);
    const rejection = assert.rejects(
      app.request("/api/account/deletion-requests"),
      (e) => e === error,
    );
    await f.flush();
    assert.equal(
      f.events.filter((x) => x === "compatibility-public").length,
      1,
    );
    assert.doesNotMatch(f.text(), /PrivateApplication|SignInPanel/);
    cleanup.resolve();
    await rejection;
    await f.flush();
    assert.equal(f.props("SignInPanel").busy, false);
  } finally {
    f.close();
  }
  for (const error of [
    new MobileApiError("Clear failed.", 401, "native_storage_clear_failed"),
    new MobileApiError("Cleanup failed.", 401, "native_session_cleanup_failed"),
    new MobileApiError("Lost response.", 403, "unknown_refresh", "unknown"),
  ]) {
    const g = host();
    try {
      g.render();
      await g.flush();
      await g.flush();
      const app = g.props("PrivateApplication");
      g.refuseBusinessSession(error);
      await assert.rejects(
        app.request("/api/account/deletion-requests"),
        (e) => e === error,
      );
      await g.flush();
      assert.equal(
        g.props("ClientCompatibilityPanel").state.status,
        "checking",
      );
      assert.equal(
        g.events.filter((x) => x === "compatibility-public").length,
        1,
      );
      assert.doesNotMatch(g.text(), /PrivateApplication|SignInPanel/);
    } finally {
      g.close();
    }
  }
});

test("late foreground rejection recovery cannot run behind the app or across a newer identity", async () => {
  for (const changed of ["background", "identity"] as const) {
    const f = host(),
      cleanup = deferred<void>();
    try {
      f.render();
      await f.flush();
      await f.flush();
      const app = f.props("PrivateApplication");
      const error = new MobileApiError(
        "Sign in again.",
        403,
        "native_mfa_required",
      );
      f.refuseBusinessSession(error, cleanup.promise);
      const failure = assert.rejects(
        app.request("/api/account/deletion-requests"),
        (e) => e === error,
      );
      await f.flush();
      if (changed === "background") f.appState("background");
      else f.adoptForeign();
      cleanup.resolve();
      await failure;
      await f.flush();
      assert.equal(
        f.events.filter((x) => x === "compatibility-public").length,
        1,
      );
      assert.equal(f.events.includes("browser-sign-in"), false);
      assert.doesNotMatch(f.text(), /PrivateApplication|SignInPanel/);
    } finally {
      f.close();
    }
  }
});

test("actual App document picker lease keeps PrivateApplication mounted under privacy cover within TTL, fails closed on TTL expiry, and locks normally without lease", async (t) => {
  clearDocumentPickerLeases();
  // 1. Active picker lease prevents lock + unmount on background/return within TTL while displaying privacy cover.
  const f = host();
  try {
    f.render();
    await f.flush();
    await f.flush();
    assert.ok(f.props("PrivateApplication"));
    const revBefore = f.events.filter((x) => x === "server-revalidate").length;

    const release = acquireDocumentPickerLease(60_000);
    f.appState("inactive");
    f.render();
    assert.match(f.text(), /PrivateApplication/);
    assert.match(f.text(), /app-picker-privacy-cover/);

    f.appState("background");
    f.render();
    assert.match(f.text(), /PrivateApplication/);
    assert.match(f.text(), /app-picker-privacy-cover/);

    f.appState("active");
    release();
    f.render();
    await f.flush();
    assert.ok(f.props("PrivateApplication"));
    assert.doesNotMatch(f.text(), /app-picker-privacy-cover/);
    assert.doesNotMatch(f.text(), /LocalLockPanel/);
    assert.equal(
      f.events.filter((x) => x === "server-revalidate").length,
      revBefore,
    );
  } finally {
    clearDocumentPickerLeases();
    f.close();
  }

  // 2. Exceeding the lease TTL while backgrounded fails closed into lock + unmount.
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const g = host();
  try {
    g.render();
    await g.flush();
    await g.flush();
    assert.ok(g.props("PrivateApplication"));

    acquireDocumentPickerLease(120_000);
    g.appState("background");
    g.render();
    assert.match(g.text(), /PrivateApplication/);
    assert.match(g.text(), /app-picker-privacy-cover/);

    t.mock.timers.tick(120_000);
    g.render();
    assert.doesNotMatch(g.text(), /PrivateApplication/);
    assert.doesNotMatch(g.text(), /app-picker-privacy-cover/);
    assert.match(g.text(), /CaseOps locked/);
    assert.equal(isDocumentPickerLeaseActive(), false);
  } finally {
    clearDocumentPickerLeases();
    g.close();
    t.mock.timers.reset();
  }

  // 3. Normal background without picker lease still locks and unmounts immediately.
  const h = host();
  try {
    h.render();
    await h.flush();
    await h.flush();
    assert.ok(h.props("PrivateApplication"));
    h.appState("background");
    h.render();
    assert.doesNotMatch(h.text(), /PrivateApplication/);
    assert.doesNotMatch(h.text(), /app-picker-privacy-cover/);
    assert.match(h.text(), /CaseOps locked/);
  } finally {
    clearDocumentPickerLeases();
    h.close();
  }
});

test("actual App reinforces iOS screen protection, purges export temps on startup/invalidation/sign-out only, preserves bounded picker during checking, and awaits courtroom purge on sign-out", async () => {
  clearDocumentPickerLeases();
  const f = host();
  try {
    f.render();
    await f.flush();
    await f.flush();

    // Cold start calls preventScreenCaptureAsync, enableAppSwitcherProtectionAsync(0.8), and purgePrivateExportTemps
    assert.equal(
      f.events.filter((e) => e === "screen-capture-prevent").length,
      1,
    );
    assert.equal(
      f.events.filter((e) => e === "app-switcher-blur:0.8").length,
      1,
    );
    assert.equal(f.events.filter((e) => e === "export-purge").length, 1);

    // Backgrounding with active bounded picker does NOT purge export temps or matter file temps during checking
    f.setBoundedPickerActive(true);
    const exportPurgesBeforeBg = f.events.filter(
      (e) => e === "export-purge",
    ).length;
    const filePurgesBeforeBg = f.events.filter(
      (e) => e === "file-purge",
    ).length;
    f.appState("background");
    f.render();
    assert.equal(
      f.events.filter((e) => e === "export-purge").length,
      exportPurgesBeforeBg,
    );
    assert.equal(
      f.events.filter((e) => e === "file-purge").length,
      filePurgesBeforeBg,
    );

    // Returning to active reinforces screen protection again
    f.setBoundedPickerActive(false);
    f.appState("active");
    await f.flush();
    await f.flush();
    assert.equal(
      f.events.filter((e) => e === "screen-capture-prevent").length,
      2,
    );
    assert.equal(
      f.events.filter((e) => e === "app-switcher-blur:0.8").length,
      2,
    );

    // Sign-out awaits purgeCourtroomCache() before settling and runs purgePrivateExportTemps()
    const purgeGate = deferred<void>();
    f.holdCourtroomPurge(purgeGate.promise);
    let signOutSettled = false;
    const signOutPromise = f
      .props("PrivateApplication")
      .onSignOut()
      .then(() => {
        signOutSettled = true;
      });
    await f.flush();
    assert.equal(
      signOutSettled,
      false,
      "signOut must await purgeCourtroomCache() before completing",
    );
    purgeGate.resolve();
    await signOutPromise;
    assert.equal(signOutSettled, true);
    assert.ok(
      f.events.filter((e) => e === "export-purge").length > exportPurgesBeforeBg,
    );
  } finally {
    clearDocumentPickerLeases();
    f.close();
  }
});

