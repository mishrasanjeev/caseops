import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { fetch as expoFetch } from "expo/fetch";
import * as ScreenCapture from "expo-screen-capture";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { MobileApplication } from "./src/application/MobileApplication";
import { SignInPanel } from "./src/components/SignInPanel";
import { colors } from "./src/components/theme";
import { LocalLockPanel } from "./src/components/LocalLockPanel";
import { PrivateErrorBoundary } from "./src/components/PrivateErrorBoundary";
import { ClientCompatibilityPanel } from "./src/components/ClientCompatibilityPanel";
import { createClientCompatibility } from "./src/network/client-compatibility";
import { createLocalUnlock, sameServerBinding } from "./src/auth/local-unlock";
import type { LocalUnlockController } from "./src/auth/local-unlock";
import { createBiometricStore } from "./src/auth/biometric-store";
import { createWelcomeBrowserLease } from "./src/auth/welcome-browser-lease";
import {
  authorizationUrl,
  authSessionCallback,
  parseCallback,
} from "./src/auth/handoff";
import {
  DISABLED_NATIVE_LINK_POLICY,
  type NativeLinkPolicy,
} from "../web/lib/native-link-policy.cjs";
import { NativeSession } from "./src/auth/session";
import {
  credentialStore,
  initializeDeviceStore,
  resetDeviceStoreBinding,
} from "./src/auth/secure-store";
import type { LocalSessionBinding, SessionIdentity } from "./src/auth/types";
import type { PurgeReason } from "./src/viewer/contracts";
import {
  checkedOrigin,
  createExpoFetchAdapter,
  JsonTransport,
  MobileApiError,
} from "./src/network/http";
import {
  createFilePickerCoordinator,
  pickerIdentityMatches,
} from "./src/domain/file-picker";
import {
  cleanupPickedFile,
  capturePhoto,
  isBoundedDocumentPickerActive,
  pickFile,
  purgeMatterFileTemps,
} from "./src/files/native";
import { purgePrivateExportTemps } from "./src/files/private-export";
import { TempCleanupError } from "./src/files/staging";
import { CameraCaptureError } from "./src/files/camera";
import {
  createRecordLinkInbox,
  parseRecordLink,
} from "./src/domain/record-links";
import { runPrivateFileCleanup } from "./src/files/private-imports";
import {
  clearDocumentPickerLeases,
  isDocumentPickerLeaseActive,
  remainingDocumentPickerLeaseMs,
} from "./src/files/picker-lease";
import { useBrandFonts } from "./src/components/brand-fonts";
import { purgeCourtroomCache } from "./src/storage/courtroom-cache";

WebBrowser.maybeCompleteAuthSession();
type LocalUiCommand = {
  lock: LocalUnlockController | null;
  epoch: number | null;
  binding: LocalSessionBinding | null;
};

export default function App() {
  ScreenCapture.usePreventScreenCapture();
  const fontsReady = useBrandFonts();
  const [privateView, setPrivateView] = useState<{
    identity: SessionIdentity;
    entry: "default" | "account";
  } | null>(null);
  const privateViewRef = useRef(privateView);
  privateViewRef.current = privateView;
  const identity = privateView?.identity ?? null;
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isForeground, setIsForeground] = useState(
    AppState.currentState === "active",
  );
  const foreground = useRef(isForeground);
  const [pickerPrivacyCover, setPickerPrivacyCover] = useState(false);
  const pickerLeaseBackgrounded = useRef(false);
  const pickerLeaseDeadline = useRef(0);
  const pickerLeaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPickerLeaseTimer = useCallback(() => {
    if (pickerLeaseTimer.current) {
      clearTimeout(pickerLeaseTimer.current);
      pickerLeaseTimer.current = null;
    }
  }, []);
  const loginInFlight = useRef(false);
  const [welcomePrivacyOpening, setWelcomePrivacyOpening] = useState(false);
  const welcomeBrowser = useMemo(
    () =>
      createWelcomeBrowserLease((held) => {
        if (alive.current) setWelcomePrivacyOpening(held);
      }),
    [],
  );
  const signOutInFlight = useRef(false);
  const localLock = useRef<LocalUnlockController | null>(null);
  const [, setLockRevision] = useState(0);
  const [, setCompatibilityRevision] = useState(0);
  const [, setRecordRevision] = useState(0);
  const [localStoreFailed, setLocalStoreFailed] = useState(false);
  const alive = useRef(true);
  const viewerEvents = useMemo(() => {
    const listeners = new Set<(reason: PurgeReason) => void>();
    return {
      subscribe: (listener: (reason: PurgeReason) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      notify: (reason: PurgeReason) => {
        runPrivateFileCleanup(
          [...listeners].map((listener) => () => listener(reason)),
        );
      },
    };
  }, []);
  const [, setPickerRevision] = useState(0);
  const picker = useMemo(
    () =>
      createFilePickerCoordinator(
        pickFile,
        cleanupPickedFile,
        () => {
          if (alive.current) setPickerRevision((value) => value + 1);
        },
        capturePhoto,
      ),
    [],
  );
  const clearSelection = useCallback(() => {
    try {
      picker.clear();
    } catch {
      setError(
        "Private temporary-file cleanup could not be confirmed. Close the app and try again.",
      );
    }
  }, [picker]);
  const readFileSelection = useCallback(() => picker.selectionState, [picker]);
  const runtime = useMemo(() => {
    let compatibility: ReturnType<typeof createClientCompatibility> | null =
      null;
    let recordLinks: ReturnType<typeof createRecordLinkInbox> | null = null;
    let recordEpoch = 0;
    const recordRetirementListeners = new Set<() => void>();
    const retireRecordLinks = () => {
      ++recordEpoch;
      recordLinks?.invalidate();
      for (const notify of [...recordRetirementListeners]) notify();
    };
    const extra = Constants.expoConfig?.extra;
    const productionApiOrigin = "https://api.caseops.ai";
    const origin = checkedOrigin(
      String(extra?.apiOrigin || productionApiOrigin),
      __DEV__,
    );
    const webOrigin = checkedOrigin(
      String(
        extra?.webOrigin ||
          (origin === productionApiOrigin ? "https://caseops.ai" : origin),
      ),
      __DEV__,
    );
    const transport = new JsonTransport(
      origin,
      __DEV__,
      extra?.automatedTest === true,
      { platform: Platform.OS, version: Constants.expoConfig?.version },
      createExpoFetchAdapter(expoFetch),
      20_000,
      {
        admit: (path, method) => {
          if (!compatibility)
            throw new MobileApiError(
              "App compatibility is unavailable.",
              503,
              "native_compatibility_unavailable",
            );
          compatibility.admit(path, method);
        },
        incompatible: (body) => compatibility?.incompatible(body),
      },
    );
    const recoverEndedSession = async (cause: unknown) => {
      // Session owns credential/private cleanup and calls this only after it
      // finishes. Recover public policy, never an authenticated request or token.
      if (
        cause instanceof MobileApiError &&
        [401, 403].includes(cause.status) &&
        cause.outcome === "rejected" &&
        ![
          "native_storage_clear_failed",
          "native_session_cleanup_failed",
        ].includes(cause.code) &&
        session.localBinding === null &&
        compatibility?.getSnapshot().status === "checking" &&
        alive.current &&
        foreground.current
      )
        await compatibility.refresh();
    };
    const session: NativeSession = new NativeSession(
      transport,
      credentialStore,
      Date.now,
      () => {
        clearPickerLeaseTimer();
        pickerLeaseBackgrounded.current = false;
        pickerLeaseDeadline.current = 0;
        clearDocumentPickerLeases();
        if (alive.current) {
          setPickerPrivacyCover(false);
          setPrivateView(null);
        }
        try {
          runPrivateFileCleanup([
            retireRecordLinks,
            () => compatibility?.invalidate(),
            () => localLock.current?.invalidate(),
            () => viewerEvents.notify("logout"),
            () => {
              void purgeCourtroomCache().catch(() => {});
            },
            () => picker.clear(),
            purgeMatterFileTemps,
            purgePrivateExportTemps,
          ]);
        } catch {
          if (alive.current)
            setError(
              "Private temporary-file cleanup could not be confirmed. Restart before signing in.",
            );
        }
      },
      (path, method, purpose) => {
        compatibility?.admit(path, method);
        if (
          purpose === "business" &&
          !localLock.current?.allows(session.localBinding)
        )
          throw new MobileApiError(
            "Unlock CaseOps before continuing.",
            423,
            "local_device_locked",
          );
      },
      recoverEndedSession,
    );
    compatibility = createClientCompatibility(
      { platform: Platform.OS, version: Constants.expoConfig?.version },
      (path) => transport.request(path),
      () => JSON.stringify(session.localBinding),
      (status) => {
        if (alive.current) {
          setPrivateView(null);
          setError(null);
        }
        localLock.current?.invalidate();
        if (status === "update_required") {
          void purgeCourtroomCache().catch(() => {});
        }
        try {
          runPrivateFileCleanup([
            () => viewerEvents.notify("background"),
            () => {
              // A routine public recheck does not steal the SDK's opaque picker
              // lease, including the recheck after Android's picker returns.
              // A real denial/unknown policy cancels it normally.
              if (
                status !== "checking" ||
                (!picker.leased && !isBoundedDocumentPickerActive())
              ) {
                picker.clear();
                purgeMatterFileTemps();
              }
            },
          ]);
        } catch {
          if (alive.current)
            setError(
              "Private temporary-file cleanup could not be confirmed. Restart CaseOps.",
            );
        }
      },
      () => {
        if (alive.current) setCompatibilityRevision((value) => value + 1);
      },
    );
    const recordPolicy: NativeLinkPolicy = Object.freeze({
      ...(extra?.nativeLinkPolicy || DISABLED_NATIVE_LINK_POLICY),
    });
    recordLinks = createRecordLinkInbox(
      recordPolicy,
      () => ({
        binding: session.localBinding,
        allowed:
          alive.current &&
          foreground.current &&
          compatibility?.supported === true &&
          localLock.current?.allows(session.localBinding) === true,
      }),
      () => {
        if (alive.current) setRecordRevision((value) => value + 1);
      },
    );
    return {
      session,
      compatibility,
      recordLinks,
      recordPolicy,
      apiOrigin: origin,
      get recordEpoch() {
        return recordEpoch;
      },
      retireRecordLinks,
      subscribeRecordRetirement(notify: () => void) {
        recordRetirementListeners.add(notify);
        return () => {
          recordRetirementListeners.delete(notify);
        };
      },
      webOrigin,
      request: session.request.bind(session),
      viewer: {
        requestBytes: session.requestBytes.bind(session),
        requestDocxPreview:
          typeof session.requestDocxPreview === "function"
            ? session.requestDocxPreview.bind(session)
            : undefined,
        subscribeInvalidation: viewerEvents.subscribe,
        sha256: async (bytes: Uint8Array) => {
          const copy = bytes.slice();
          try {
            const digest = await Crypto.digest(
              Crypto.CryptoDigestAlgorithm.SHA256,
              copy.buffer,
            );
            return Array.from(new Uint8Array(digest), (byte) =>
              byte.toString(16).padStart(2, "0"),
            ).join("");
          } finally {
            copy.fill(0);
          }
        },
      },
    };
  }, [picker, viewerEvents]);
  // "background": only an in-flight SDK pick survives. "resume": the local
  // lock covering a return also keeps the opaque picker return lease.
  const coverPrivate = useCallback(
    async (mode: "background" | "resume" = "background") => {
      if (alive.current) setPrivateView(null);
      runPrivateFileCleanup([
        () => viewerEvents.notify("background"),
        () => {
          const activePicker = isBoundedDocumentPickerActive();
          if (
            mode === "resume"
              ? !picker.leased && !activePicker
              : !picker.picking && !activePicker
          ) {
            picker.clear();
            purgeMatterFileTemps();
          }
        },
      ]);
    },
    [picker, viewerEvents],
  );

  const openServerSession = useCallback(async () => {
    runtime.compatibility.admit("/api/auth/me", "GET");
    if (!runtime.session.identity && !(await runtime.session.restore()))
      return null;
    return await runtime.session.revalidate();
  }, [runtime]);
  const publishUnlocked = useCallback(
    (
      current: SessionIdentity | null,
      owner: LocalUnlockController,
      expectedEpoch: number,
      entry: "default" | "account" = "default",
    ) => {
      const binding = runtime.session.localBinding;
      if (
        current &&
        binding &&
        current.user.id === binding.userId &&
        current.company.id === binding.companyId &&
        current.membership.id === binding.membershipId &&
        alive.current &&
        foreground.current &&
        localLock.current === owner &&
        owner.commandEpoch === expectedEpoch &&
        owner.allows(binding) &&
        runtime.compatibility.supported
      ) {
        setPrivateView({ identity: current, entry });
        // The returned picker result is now published with its identity; a
        // later background, recheck or cover clears it as usual.
        picker.settle();
      }
    },
    [runtime, picker],
  );
  const currentUiCommand = useCallback(
    (command: LocalUiCommand) => {
      const lock = localLock.current,
        binding = runtime.session.localBinding;
      if (!alive.current || !foreground.current || lock !== command.lock)
        return false;
      if (lock)
        return (
          command.epoch !== null &&
          lock.commandCurrent(command.epoch, command.binding)
        );
      return command.binding === null
        ? binding === null
        : !!binding &&
            binding.sessionKey === command.binding.sessionKey &&
            sameServerBinding(command.binding, binding);
    },
    [runtime],
  );
  const resumeServer = useCallback(
    async (biometric = false, command?: LocalUiCommand) => {
      if (command && !currentUiCommand(command)) return;
      const lock = localLock.current;
      if (
        !lock ||
        lock.busy ||
        signOutInFlight.current ||
        !runtime.compatibility.supported
      )
        return;
      const expectedEpoch = lock.commandEpoch;
      setBusy(true);
      try {
        publishUnlocked(
          await (biometric
            ? lock.unlock(openServerSession)
            : lock.resume(openServerSession)),
          lock,
          expectedEpoch,
        );
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [openServerSession, publishUnlocked, currentUiCommand],
  );
  const checkCompatibilityAndResume = useCallback(async () => {
    const lock = localLock.current,
      sessionKey = runtime.session.sessionKey;
    const supported = await runtime.compatibility.refresh();
    if (
      !supported ||
      !alive.current ||
      !foreground.current ||
      !lock ||
      localLock.current !== lock ||
      runtime.session.sessionKey !== sessionKey ||
      lock.required ||
      lock.busy ||
      loginInFlight.current ||
      signOutInFlight.current
    )
      return;
    const expectedEpoch = lock.commandEpoch;
    publishUnlocked(await lock.resume(openServerSession), lock, expectedEpoch);
  }, [runtime, openServerSession, publishUnlocked]);
  const uiCommand: LocalUiCommand = {
    lock: localLock.current,
    epoch: localLock.current?.commandEpoch ?? null,
    binding: runtime.session.localBinding,
  };
  const selectionSessionKey = runtime.session.sessionKey;
  const fileState = identity
    ? picker.snapshot(identity, selectionSessionKey)
    : null;

  const chooseFile = (
    matterId: string,
    expectedLifecycleVersion: number,
    source: "file" | "camera",
  ) => {
    if (!identity) return;
    const intent = {
      companyId: identity.company.id,
      userId: identity.user.id,
      membershipId: identity.membership.id,
      sessionKey: selectionSessionKey,
      matterId,
      expectedLifecycleVersion,
    };
    const current = runtime.session.identity;
    if (
      !alive.current ||
      !foreground.current ||
      !current ||
      !runtime.compatibility.supported ||
      !localLock.current?.allows(runtime.session.localBinding) ||
      !pickerIdentityMatches(intent, current, runtime.session.sessionKey) ||
      !current.capabilities.includes("documents:upload")
    )
      return;
    setError(null);
    void picker.choose(intent, source).catch((cause) => {
      if (alive.current)
        setError(
          cause instanceof TempCleanupError
            ? "Private temporary-file cleanup could not be confirmed. Restart CaseOps before choosing another file."
            : cause instanceof CameraCaptureError
              ? cause.message
              : "The file could not be selected. Please choose it again.",
        );
    });
  };

  useEffect(() => {
    alive.current = true;
    let disposed = false;
    let ownedLock: LocalUnlockController | null = null;
    const reinforceScreenProtection = () => {
      try {
        void Promise.resolve(
          ScreenCapture.preventScreenCaptureAsync?.(),
        ).catch(() => {});
      } catch {
        // Optional native screen-capture bridge unavailable in unit tests.
      }
      if (Platform.OS === "ios") {
        try {
          void Promise.resolve(
            ScreenCapture.enableAppSwitcherProtectionAsync?.(0.8),
          ).catch(() => {});
        } catch {
          // Optional iOS app-switcher blur bridge unavailable in unit tests.
        }
      }
    };
    reinforceScreenProtection();
    void (async () => {
      try {
        const installationId = await initializeDeviceStore();
        if (disposed) return;
        purgeMatterFileTemps();
        purgePrivateExportTemps();
        ownedLock = createLocalUnlock(
          installationId,
          createBiometricStore(installationId),
          {
            current: () => runtime.session.localBinding,
            revalidate: () => runtime.session.revalidate(),
          },
          () => coverPrivate("resume"),
          () => {
            if (!disposed) setLockRevision((value) => value + 1);
          },
        );
        localLock.current = ownedLock;
        ownedLock.visibility(
          AppState.currentState === "active"
            ? "active"
            : AppState.currentState === "inactive"
              ? "inactive"
              : "background",
        );
        await ownedLock.initialize();
        const compatible = await runtime.compatibility.refresh();
        if (
          !compatible ||
          disposed ||
          localLock.current !== ownedLock ||
          !foreground.current ||
          ownedLock.required
        )
          return;
        const expectedEpoch = ownedLock.commandEpoch;
        publishUnlocked(
          await ownedLock.resume(openServerSession),
          ownedLock,
          expectedEpoch,
        );
      } catch {
        if (!disposed) {
          setLocalStoreFailed(true);
          setError(
            "Local device storage could not be verified. Private access remains locked. Sign out and restart CaseOps.",
          );
        }
      } finally {
        if (!disposed) setBusy(false);
      }
    })();
    const listener = AppState.addEventListener("change", (state) => {
      welcomeBrowser.visibility(state);
      if (state === "active") {
        reinforceScreenProtection();
      }
      if (state !== "active") {
        const unlockedNow =
          Boolean(privateViewRef.current) &&
          runtime.compatibility.supported &&
          localLock.current?.allows(runtime.session.localBinding) === true;
        const remainingLeaseMs = remainingDocumentPickerLeaseMs();
        if (
          (unlockedNow || pickerLeaseBackgrounded.current) &&
          isDocumentPickerLeaseActive() &&
          remainingLeaseMs > 0
        ) {
          pickerLeaseBackgrounded.current = true;
          pickerLeaseDeadline.current = Date.now() + remainingLeaseMs;
          foreground.current = false;
          setIsForeground(false);
          setPickerPrivacyCover(true);
          viewerEvents.notify("background");
          clearPickerLeaseTimer();
          pickerLeaseTimer.current = setTimeout(() => {
            pickerLeaseTimer.current = null;
            if (
              !alive.current ||
              foreground.current ||
              !pickerLeaseBackgrounded.current
            ) {
              return;
            }
            pickerLeaseBackgrounded.current = false;
            pickerLeaseDeadline.current = 0;
            setPickerPrivacyCover(false);
            clearDocumentPickerLeases();
            runtime.compatibility.visibility(false, true);
            localLock.current?.visibility("background");
            void coverPrivate("background").catch(() =>
              setError(
                "Private temporary-file cleanup could not be confirmed. Restart CaseOps.",
              ),
            );
          }, remainingLeaseMs);
          return;
        }
      } else if (pickerLeaseBackgrounded.current) {
        clearPickerLeaseTimer();
        const expiredWhileSuspended =
          pickerLeaseDeadline.current > 0 &&
          Date.now() >= pickerLeaseDeadline.current;
        pickerLeaseBackgrounded.current = false;
        pickerLeaseDeadline.current = 0;
        setPickerPrivacyCover(false);
        if (!expiredWhileSuspended) {
          foreground.current = true;
          setIsForeground(true);
          return;
        }
        clearDocumentPickerLeases();
        runtime.compatibility.visibility(false, true);
        localLock.current?.visibility("background");
        void coverPrivate("background").catch(() =>
          setError(
            "Private temporary-file cleanup could not be confirmed. Restart CaseOps.",
          ),
        );
      }

      foreground.current = state === "active";
      setIsForeground(foreground.current);
      runtime.compatibility.visibility(
        state === "active",
        state === "background",
      );
      localLock.current?.visibility(
        state === "active"
          ? "active"
          : state === "inactive"
            ? "inactive"
            : "background",
      );
      if (state !== "active") {
        // SDK camera/picker ownership survives only its existing opaque intent.
        // Transient inactive transitions owned by an active biometric prompt
        // also keep the opaque picker return lease; actual background clears it.
        const mode =
          state === "inactive" && localLock.current?.busy && picker.leased
            ? "resume"
            : "background";
        void coverPrivate(mode).catch(() =>
          setError(
            "Private temporary-file cleanup could not be confirmed. Restart CaseOps.",
          ),
        );
      } else if (!loginInFlight.current) {
        // Face ID's owned transient inactive state must not cancel its own
        // prompt. Actual background already invalidated the policy and epoch.
        if (
          !localLock.current?.busy ||
          runtime.compatibility.getSnapshot().status !== "supported"
        )
          void checkCompatibilityAndResume();
      }
    });
    return () => {
      alive.current = false;
      disposed = true;
      clearPickerLeaseTimer();
      pickerLeaseBackgrounded.current = false;
      pickerLeaseDeadline.current = 0;
      listener.remove();
      ownedLock?.invalidate();
      if (localLock.current === ownedLock) localLock.current = null;
      picker.clear();
    };
  }, [
    runtime,
    picker,
    welcomeBrowser,
    clearPickerLeaseTimer,
    coverPrivate,
    openServerSession,
    publishUnlocked,
    resumeServer,
    checkCompatibilityAndResume,
  ]);

  useEffect(() => {
    let disposed = false,
      warmSerial = 0;
    let listener: ReturnType<typeof Linking.addEventListener> | null = null;
    const initialEpoch = runtime.recordEpoch;
    const receive = (url: unknown, expectedEpoch: number) => {
      if (
        disposed ||
        !alive.current ||
        runtime.recordEpoch !== expectedEpoch ||
        !parseRecordLink(url, runtime.recordPolicy)
      )
        return false;
      // Only validated record locators reach this inbox. OAuth callbacks and
      // their state/code/query are left entirely to the existing PKCE handler.
      return runtime.recordLinks.receive(url);
    };
    const listeningFailed = () => {
      if (!disposed && alive.current)
        setError(
          "Record-link listening could not be confirmed. Reopen CaseOps before opening the link again.",
        );
    };
    const detach = () => {
      const previous = listener;
      listener = null;
      try {
        previous?.remove();
      } catch {
        listeningFailed();
      }
    };
    const bindWarm = () => {
      detach();
      if (disposed) return;
      const ownerEpoch = runtime.recordEpoch;
      try {
        listener = Linking.addEventListener("url", (event) => {
          if (
            disposed ||
            !alive.current ||
            runtime.recordEpoch !== ownerEpoch ||
            !parseRecordLink(event.url, runtime.recordPolicy)
          )
            return;
          ++warmSerial;
          receive(event.url, ownerEpoch);
        });
      } catch {
        listeningFailed();
      }
    };
    // Retirement advances the epoch synchronously before replacing the native
    // subscription. Even a retained/late old callback cannot become a cold link.
    const unsubscribe = runtime.subscribeRecordRetirement(bindWarm);
    bindWarm();
    try {
      void Linking.getInitialURL()
        .then((url) => {
          if (
            !disposed &&
            runtime.recordEpoch === initialEpoch &&
            warmSerial === 0
          )
            receive(url, initialEpoch);
        })
        .catch(() => {
          if (
            !disposed &&
            alive.current &&
            runtime.recordEpoch === initialEpoch &&
            warmSerial === 0
          )
            setError(
              "The initial record link could not be read. Open it again when ready.",
            );
        });
    } catch {
      if (
        !disposed &&
        alive.current &&
        runtime.recordEpoch === initialEpoch &&
        warmSerial === 0
      )
        setError(
          "The initial record link could not be read. Open it again when ready.",
        );
    }
    return () => {
      disposed = true;
      unsubscribe();
      detach();
      runtime.retireRecordLinks();
    };
  }, [runtime]);

  async function signOut(command = uiCommand) {
    if (signOutInFlight.current || !currentUiCommand(command)) return;
    signOutInFlight.current = true;
    clearPickerLeaseTimer();
    pickerLeaseBackgrounded.current = false;
    pickerLeaseDeadline.current = 0;
    setPickerPrivacyCover(false);
    clearDocumentPickerLeases();
    localLock.current?.invalidate();
    const initialCachePurge = purgeCourtroomCache().catch(() => {});
    purgePrivateExportTemps();
    setPrivateView(null);
    setError(null);
    setBusy(true);
    let signOutError: string | null = null;
    try {
      try {
        await runtime.session.signOut();
      } catch (cause) {
        signOutError =
          cause instanceof Error
            ? cause.message
            : "Server revocation could not be confirmed.";
        if (alive.current) setError(signOutError);
      }
      await initialCachePurge;
      try {
        await purgeCourtroomCache();
      } catch {
        // Best-effort purge; already caught internally.
      }
      try {
        await localLock.current?.reset();
        if (localStoreFailed) {
          await resetDeviceStoreBinding();
          const installationId = await initializeDeviceStore();
          if (alive.current && !localLock.current) {
            purgeMatterFileTemps();
            purgePrivateExportTemps();
            const recoveredLock = createLocalUnlock(
              installationId,
              createBiometricStore(installationId),
              {
                current: () => runtime.session.localBinding,
                revalidate: () => runtime.session.revalidate(),
              },
              () => coverPrivate("resume"),
              () => {
                if (alive.current) setLockRevision((value) => value + 1);
              },
            );
            localLock.current = recoveredLock;
            recoveredLock.visibility(
              AppState.currentState === "active"
                ? "active"
                : AppState.currentState === "inactive"
                  ? "inactive"
                  : "background",
            );
            await recoveredLock.initialize();
            await recoveredLock.reset();
            setLocalStoreFailed(false);
          }
        }
        await runtime.compatibility.refresh();
      } catch {
        signOutError =
          "Signed out locally, but local lock removal could not be confirmed. Restart CaseOps before signing in.";
      }
      if (signOutError && alive.current) setError(signOutError);
    } finally {
      signOutInFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function enableLocalLock(command = uiCommand) {
    const lock = localLock.current;
    if (
      !lock ||
      lock.busy ||
      signOutInFlight.current ||
      !identity ||
      !currentUiCommand(command) ||
      !lock.allows(runtime.session.localBinding) ||
      !runtime.compatibility.supported
    )
      return;
    const expectedEpoch = lock.commandEpoch;
    // The protected prompt unmounts all private screens. After a successful
    // opt-in, reopen only Account with the freshly revalidated identity.
    publishUnlocked(await lock.enable(), lock, expectedEpoch, "account");
  }

  function canOpenWelcomeBrowser() {
    return (
      !loginInFlight.current &&
      !signOutInFlight.current &&
      !welcomeBrowser.held &&
      currentUiCommand(uiCommand)
    );
  }

  async function openWelcomePrivacyPolicy(url: string) {
    if (!canOpenWelcomeBrowser()) throw Error("Browser action unavailable");
    await welcomeBrowser.launch(() => Linking.openURL(url));
  }

  async function signIn() {
    if (
      !canOpenWelcomeBrowser() ||
      localStoreFailed ||
      !runtime.compatibility.supported ||
      !localLock.current ||
      localLock.current.required ||
      localLock.current.busy ||
      !["android", "ios"].includes(Platform.OS)
    )
      return;
    loginInFlight.current = true;
    const owner = localLock.current;
    const loginSessionKey = runtime.session.sessionKey;
    setBusy(true);
    setError(null);
    let signInMessage: string | null = null;
    try {
      const nativeLinkPolicy: NativeLinkPolicy =
        Constants.expoConfig?.extra?.nativeLinkPolicy ||
        DISABLED_NATIVE_LINK_POLICY;
      const callback = authSessionCallback(
        nativeLinkPolicy,
        Platform.OS,
        Platform.Version,
      );
      picker.clear();
      purgeMatterFileTemps();
      const bytes = await Crypto.getRandomBytesAsync(32);
      const verifier = Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const challenge = (
        await Crypto.digestStringAsync(
          Crypto.CryptoDigestAlgorithm.SHA256,
          verifier,
          { encoding: Crypto.CryptoEncoding.BASE64 },
        )
      )
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      const state =
        Crypto.randomUUID().replace(/-/g, "") +
        Crypto.randomUUID().replace(/-/g, "");
      const platform = Platform.OS as "android" | "ios";
      const result = await WebBrowser.openAuthSessionAsync(
        authorizationUrl(
          runtime.webOrigin,
          {
            verifier,
            challenge,
            state,
            platform,
          },
          nativeLinkPolicy,
        ),
        callback.redirectUri,
        callback.options,
      );
      if (result.type !== "success") {
        signInMessage =
          "Sign-in was cancelled. No new device session was retained.";
        if (alive.current) setError(signInMessage);
        return;
      }
      if (
        !alive.current ||
        localLock.current !== owner ||
        runtime.session.sessionKey !== loginSessionKey ||
        signOutInFlight.current
      )
        return;
      if (
        !(await runtime.compatibility.refresh()) ||
        localLock.current !== owner ||
        runtime.session.sessionKey !== loginSessionKey ||
        signOutInFlight.current ||
        !alive.current
      )
        return;
      const code = parseCallback(result.url, state, nativeLinkPolicy);
      await runtime.session.exchange({
        code,
        code_verifier: verifier,
        redirect_uri: callback.redirectUri,
        platform,
      });
      if (
        !alive.current ||
        localLock.current !== owner ||
        signOutInFlight.current
      )
        return;
      const expectedEpoch = owner.commandEpoch;
      publishUnlocked(
        await owner.resume(() => runtime.session.revalidate()),
        owner,
        expectedEpoch,
      );
    } catch (cause) {
      signInMessage =
        cause instanceof Error
          ? cause.message === "IOS_HTTPS_CALLBACK_REQUIRES_17_4"
            ? "Secure sign-in requires iOS 17.4 or later. Update iOS before signing in."
            : cause.message === "NATIVE_SIGN_IN_NOT_CONFIGURED"
              ? "Native sign-in is not configured for this app build."
              : cause.message
          : "The secure sign-in could not be completed.";
      if (alive.current) setError(signInMessage);
    } finally {
      loginInFlight.current = false;
      if (alive.current) setBusy(false);
      if (
        alive.current &&
        foreground.current &&
        !signOutInFlight.current &&
        !runtime.compatibility.supported
      ) {
        const preserved = signInMessage;
        void runtime.compatibility.refresh().finally(() => {
          if (alive.current && preserved) setError(preserved);
        });
      }
    }
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <PrivateErrorBoundary
        resetKey={`${identity?.company.id ?? "anon"}:${identity?.user.id ?? "anon"}:${isForeground}`}
        resetLabel="Reload screen"
        onReset={() => {
          setError(null);
        }}
        onSignOut={() => {
          void signOut();
        }}
      >
      {isForeground && !runtime.compatibility.supported ? (
        <ClientCompatibilityPanel
          state={{
            ...runtime.compatibility.getSnapshot(),
            message: error || runtime.compatibility.getSnapshot().message,
          }}
          onRetry={() => {
            void checkCompatibilityAndResume();
          }}
          onSignOut={() => {
            void signOut();
          }}
        />
      ) : identity &&
        (isForeground || pickerPrivacyCover) &&
        localLock.current?.allows(runtime.session.localBinding) ? (
        <View style={{ flex: 1 }}>
          {error ? (
            <SafeAreaView
              edges={["top", "left", "right"]}
              style={{
                backgroundColor: colors.surface,
                borderBottomWidth: 1,
                borderBottomColor: colors.line,
              }}
            >
              <Text
                testID="app-operation-error"
                accessibilityRole="alert"
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                  color: colors.danger,
                  fontFamily: fontsReady ? "Geist-Medium" : undefined,
                  fontSize: 14,
                  lineHeight: 20,
                }}
              >
                {error}
              </Text>
            </SafeAreaView>
          ) : null}
          <MobileApplication
            key={`${identity.company.id}:${identity.user.id}:${identity.membership.id}`}
            identity={identity}
            request={runtime.request}
            viewer={runtime.viewer}
            fontsReady={fontsReady}
            hasTopBanner={Boolean(error)}
            apiOrigin={runtime.apiOrigin}
            recordPolicy={runtime.recordPolicy}
            recordLinks={
              uiCommand.binding
                ? { inbox: runtime.recordLinks, binding: uiCommand.binding }
                : undefined
            }
            sessionKey={runtime.session.sessionKey}
            initialFilesMatterId={fileState?.intent.matterId}
            initialAccount={privateView?.entry === "account"}
            selectedFile={fileState?.selection ?? null}
            cameraPermissionDenial={
              fileState?.cameraPermissionDenied ? fileState.intent : undefined
            }
            onClearSelectedFile={clearSelection}
            selectingFile={picker.picking}
            selectionRevision={
              fileState?.revision ?? picker.selectionState.revision
            }
            readFileSelection={readFileSelection}
            localUnlock={{
              enabled: localLock.current.getSnapshot().enabled,
              busy: localLock.current.busy,
              message: localLock.current.getSnapshot().message,
              enable: enableLocalLock,
            }}
            onChooseFile={(matterId, version) =>
              chooseFile(matterId, version, "file")
            }
            onCapturePhoto={(matterId, version) =>
              chooseFile(matterId, version, "camera")
            }
            onSignOut={signOut}
          />
          {pickerPrivacyCover ? (
            <View
              testID="app-picker-privacy-cover"
              accessibilityLabel="CaseOps privacy cover"
              style={styles.coverOverlay}
            >
              <View style={styles.coverMark}>
                <Text style={styles.coverMonogram}>C</Text>
              </View>
              <Text style={styles.brand}>CaseOps</Text>
              <Text style={styles.coverSubtitle}>Private Legal Workspace</Text>
            </View>
          ) : null}
        </View>
      ) : isForeground &&
        (localStoreFailed ||
          localLock.current?.required ||
          runtime.session.identity) ? (
        <LocalLockPanel
          autoPrompt
          biometric={!!localLock.current?.required}
          available={
            !localStoreFailed &&
            (!localLock.current?.required ||
              localLock.current.getSnapshot().enabled)
          }
          busy={busy || !!localLock.current?.busy}
          message={error || localLock.current?.getSnapshot().message || ""}
          onUnlock={() => {
            void resumeServer(!!localLock.current?.required, uiCommand);
          }}
          onSignOut={() => {
            void signOut();
          }}
        />
      ) : isForeground ? (
        <SignInPanel
          busy={busy}
          error={error || localLock.current?.getSnapshot().message || null}
          onContinue={() => void signIn()}
          privacyOpening={welcomePrivacyOpening}
          canOpenBrowser={canOpenWelcomeBrowser}
          openPrivacyPolicy={openWelcomePrivacyPolicy}
        />
      ) : (
        <View style={styles.cover} accessibilityLabel="CaseOps locked">
          <View style={styles.coverMark}>
            <Text style={styles.coverMonogram}>C</Text>
          </View>
          <Text style={styles.brand}>CaseOps</Text>
          <Text style={styles.coverSubtitle}>Private Legal Workspace</Text>
        </View>
      )}
      </PrivateErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  cover: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
    gap: 8,
  },
  coverOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
    gap: 8,
  },
  coverMark: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: colors.sidebar,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  coverMonogram: {
    fontSize: 28,
    fontFamily: "Geist-Bold",
    color: colors.surface,
  },
  brand: {
    fontSize: 28,
    fontFamily: "Geist-Bold",
    color: colors.ink,
    letterSpacing: -0.3,
  },
  coverSubtitle: {
    fontSize: 13,
    fontFamily: "Geist-Medium",
    color: colors.muted,
  },
});
