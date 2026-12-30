import { createHash, randomBytes, randomUUID as nodeRandomUUID } from "node:crypto";
import React from "react";

function host(name) {
  const Component = React.forwardRef(function MockHost(props, ref) {
    return React.createElement(name, ref ? { ...props, ref } : props, props?.children);
  });
  Component.displayName = name;
  return Component;
}

// Controllable shared mock state for deterministic unit and component tests.
const appStateListeners = new Set();
const backHandlerListeners = new Set();
const linkingListeners = new Set();
const keyboardListeners = new Set();
const a11yListeners = new Set();

class MockFileHandle {
  constructor(entry) {
    this.entry = entry;
    this.offset = 0;
    this.closed = false;
  }
  async readBytes(length) {
    if (this.closed) throw new Error("Handle closed");
    const data = this.entry.bytes;
    if (this.offset >= data.length) return new Uint8Array(0);
    const slice = data.slice(this.offset, this.offset + length);
    this.offset += slice.length;
    return slice;
  }
  async writeBytes(chunk) {
    if (this.closed) throw new Error("Handle closed");
    const next = new Uint8Array(this.entry.bytes.length + chunk.length);
    next.set(this.entry.bytes, 0);
    next.set(chunk, this.entry.bytes.length);
    this.entry.bytes = next;
  }
  close() {
    this.closed = true;
  }
}

function joinUri(base, name) {
  const cleanBase = String(base).replace(/\/+$/, "");
  const cleanName = String(name).replace(/^\/+/, "");
  return `${cleanBase}/${cleanName}`;
}

export const rnMockControls = {
  platformOS: "ios",
  platformVersion: 18,
  windowDimensions: { width: 393, height: 852, scale: 3, fontScale: 1 },
  appState: "active",
  alertCalls: [],
  linkingCalls: [],
  shareCalls: [],
  filePreviewCalls: [],
  filePreviewFail: false,
  linkingCanOpen: true,
  linkingInitialUrl: null,
  keyboardDismissCount: 0,
  announcements: [],
  reduceMotionEnabled: false,
  biometricSupported: true,
  secureStoreMap: new Map(),
  secureStoreFailGet: false,
  secureStoreFailSet: false,
  secureStoreFailDelete: false,
  fsFiles: new Map(), // uri -> { bytes: Uint8Array }
  fsDirs: new Set([
    "file:///mock-sandbox/Documents",
    "file:///mock-sandbox/Library/Caches",
    "file:///mock-sandbox/Library/Caches/DocumentPicker",
    "file:///mock-sandbox/Library/Caches/ImagePicker",
  ]),
  fsFailWriteUris: new Set(),
  fsFailDeleteUris: new Set(),
  documentPickerResult: { canceled: true, assets: [] },
  imagePickerPermission: { granted: true, canAskAgain: true, status: "granted" },
  imagePickerResult: { canceled: true, assets: [] },
  webBrowserCalls: [],
  webBrowserAuthResult: { type: "cancel" },
  expoFontLoaded: false,
  expoFontFail: false,
  expoFetchImpl: async () => new Response("{}", { status: 200 }),
  constantsConfig: {
    version: "1.3.0",
    ios: { bundleIdentifier: "ai.caseops.mobile" },
    android: { package: "ai.caseops.mobile" },
    extra: {
      apiOrigin: "https://api.caseops.ai",
      webOrigin: "https://caseops.ai",
      automatedTest: false,
    },
  },
  reset() {
    this.platformOS = "ios";
    this.platformVersion = 18;
    this.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
    this.appState = "active";
    this.alertCalls.length = 0;
    this.linkingCalls.length = 0;
    this.shareCalls.length = 0;
    this.filePreviewCalls.length = 0;
    this.filePreviewFail = false;
    this.linkingCanOpen = true;
    this.linkingInitialUrl = null;
    this.keyboardDismissCount = 0;
    this.announcements.length = 0;
    this.reduceMotionEnabled = false;
    this.biometricSupported = true;
    this.secureStoreMap.clear();
    this.secureStoreFailGet = false;
    this.secureStoreFailSet = false;
    this.secureStoreFailDelete = false;
    this.fsFiles.clear();
    this.fsDirs = new Set([
      "file:///mock-sandbox/Documents",
      "file:///mock-sandbox/Library/Caches",
      "file:///mock-sandbox/Library/Caches/DocumentPicker",
      "file:///mock-sandbox/Library/Caches/ImagePicker",
    ]);
    this.fsFailWriteUris.clear();
    this.fsFailDeleteUris.clear();
    this.documentPickerResult = { canceled: true, assets: [] };
    this.imagePickerPermission = { granted: true, canAskAgain: true, status: "granted" };
    this.imagePickerResult = { canceled: true, assets: [] };
    this.webBrowserCalls.length = 0;
    this.webBrowserAuthResult = { type: "cancel" };
    this.expoFontLoaded = false;
    this.expoFontFail = false;
    this.expoFetchImpl = async () => new Response("{}", { status: 200 });
    this.constantsConfig = {
      version: "1.3.0",
      ios: { bundleIdentifier: "ai.caseops.mobile" },
      android: { package: "ai.caseops.mobile" },
      extra: {
        apiOrigin: "https://api.caseops.ai",
        webOrigin: "https://caseops.ai",
        automatedTest: false,
      },
    };
    appStateListeners.clear();
    backHandlerListeners.clear();
    linkingListeners.clear();
    keyboardListeners.clear();
    a11yListeners.clear();
  },
  setPlatformOS(os) {
    this.platformOS = os;
  },
  emitAppState(nextState) {
    this.appState = nextState;
    for (const fn of [...appStateListeners]) fn(nextState);
  },
  emitBackPress() {
    let handled = false;
    for (const fn of [...backHandlerListeners]) {
      if (fn() === true) handled = true;
    }
    return handled;
  },
  emitLinkingUrl(url) {
    for (const fn of [...linkingListeners]) fn({ url });
  },
  seedFile(uri, content) {
    const bytes =
      content instanceof Uint8Array
        ? new Uint8Array(content)
        : new TextEncoder().encode(String(content));
    this.fsFiles.set(uri, { bytes });
  },
};

class MockDirectory {
  constructor(base, ...segments) {
    let uri = typeof base === "string" ? base : base?.uri ?? "file:///mock-sandbox/Caches";
    for (const seg of segments) uri = joinUri(uri, seg);
    this.uri = uri.replace(/\/+$/, "");
  }
  get exists() {
    return rnMockControls.fsDirs.has(this.uri);
  }
  create() {
    rnMockControls.fsDirs.add(this.uri);
  }
  delete() {
    if (rnMockControls.fsFailDeleteUris.has(this.uri)) {
      throw new Error(`Delete failed: ${this.uri}`);
    }
    rnMockControls.fsDirs.delete(this.uri);
    const prefix = `${this.uri}/`;
    for (const key of [...rnMockControls.fsFiles.keys()]) {
      if (key.startsWith(prefix)) rnMockControls.fsFiles.delete(key);
    }
    for (const key of [...rnMockControls.fsDirs]) {
      if (key.startsWith(prefix)) rnMockControls.fsDirs.delete(key);
    }
  }
  list() {
    const prefix = `${this.uri}/`;
    const entries = [];
    for (const uri of rnMockControls.fsFiles.keys()) {
      if (uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/")) {
        entries.push(new MockFile(uri));
      }
    }
    for (const uri of rnMockControls.fsDirs) {
      if (uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/")) {
        entries.push(new MockDirectory(uri));
      }
    }
    return entries;
  }
}

class MockFile {
  constructor(base, ...segments) {
    let uri = typeof base === "string" ? base : base?.uri ?? "file:///mock-sandbox/Caches";
    for (const seg of segments) uri = joinUri(uri, seg);
    this.uri = uri;
  }
  get exists() {
    return rnMockControls.fsFiles.has(this.uri);
  }
  get size() {
    const entry = rnMockControls.fsFiles.get(this.uri);
    return entry ? entry.bytes.length : 0;
  }
  create(opts) {
    if (this.exists && opts && opts.overwrite === false) {
      throw new Error(`File already exists: ${this.uri}`);
    }
    rnMockControls.fsFiles.set(this.uri, { bytes: new Uint8Array(0) });
  }
  write(content) {
    if (rnMockControls.fsFailWriteUris.has(this.uri)) {
      throw new Error(`Write failed: ${this.uri}`);
    }
    const bytes =
      content instanceof Uint8Array
        ? new Uint8Array(content)
        : new TextEncoder().encode(String(content));
    rnMockControls.fsFiles.set(this.uri, { bytes });
  }
  open() {
    const entry = rnMockControls.fsFiles.get(this.uri);
    if (!entry) throw new Error(`File does not exist: ${this.uri}`);
    return new MockFileHandle(entry);
  }
  async bytes() {
    const entry = rnMockControls.fsFiles.get(this.uri);
    if (!entry) throw new Error(`File does not exist: ${this.uri}`);
    return new Uint8Array(entry.bytes);
  }
  async digest(alg = "SHA-256") {
    const entry = rnMockControls.fsFiles.get(this.uri);
    if (!entry) throw new Error(`File does not exist: ${this.uri}`);
    const algo = String(alg).toLowerCase().replace("-", "");
    return createHash(algo).update(entry.bytes).digest("hex");
  }
  async canPreview() {
    return this.exists && !rnMockControls.filePreviewFail;
  }
  async preview(options) {
    if (!this.exists) throw new Error(`File does not exist: ${this.uri}`);
    if (rnMockControls.filePreviewFail) {
      throw new Error("No viewer application is available for this file type.");
    }
    rnMockControls.filePreviewCalls.push({ uri: this.uri, options: options ?? null });
  }
  delete() {
    if (rnMockControls.fsFailDeleteUris.has(this.uri)) {
      throw new Error(`Delete failed: ${this.uri}`);
    }
    rnMockControls.fsFiles.delete(this.uri);
  }
}

const Platform = {
  get OS() {
    return rnMockControls.platformOS;
  },
  get Version() {
    return rnMockControls.platformVersion;
  },
  select(spec) {
    if (Object.prototype.hasOwnProperty.call(spec, rnMockControls.platformOS)) {
      return spec[rnMockControls.platformOS];
    }
    return spec.default;
  },
};

class AnimatedValue {
  constructor(v) {
    this._value = v;
  }
  setValue(v) {
    this._value = v;
  }
  interpolate(cfg) {
    return cfg?.outputRange?.[0] ?? this._value;
  }
}
const animStub = () => ({ start: (cb) => cb?.({ finished: true }), stop: () => {}, reset: () => {} });

const Animated = {
  Value: AnimatedValue,
  View: host("Animated.View"),
  Text: host("Animated.Text"),
  ScrollView: host("Animated.ScrollView"),
  timing: animStub,
  spring: animStub,
  parallel: animStub,
  sequence: animStub,
  loop: animStub,
};

const FlatList = ({ data = [], renderItem, keyExtractor, ListEmptyComponent, ListHeaderComponent, ListFooterComponent, ...rest }) => {
  const items = Array.isArray(data) ? data : [];
  const children = [];
  if (ListHeaderComponent) {
    children.push(typeof ListHeaderComponent === "function" ? React.createElement(ListHeaderComponent, { key: "__hdr" }) : ListHeaderComponent);
  }
  if (items.length === 0 && ListEmptyComponent) {
    children.push(typeof ListEmptyComponent === "function" ? React.createElement(ListEmptyComponent, { key: "__empty" }) : ListEmptyComponent);
  } else {
    items.forEach((item, index) => {
      const key = keyExtractor ? keyExtractor(item, index) : String(index);
      children.push(React.createElement(React.Fragment, { key }, renderItem ? renderItem({ item, index }) : null));
    });
  }
  if (ListFooterComponent) {
    children.push(typeof ListFooterComponent === "function" ? React.createElement(ListFooterComponent, { key: "__ftr" }) : ListFooterComponent);
  }
  return React.createElement("FlatList", rest, ...children);
};

const SectionList = ({
  sections = [],
  renderItem,
  renderSectionHeader,
  renderSectionFooter,
  keyExtractor,
  ListEmptyComponent,
  ListHeaderComponent,
  ListFooterComponent,
  ...rest
}) => {
  const list = Array.isArray(sections) ? sections : [];
  const children = [];
  if (ListHeaderComponent) {
    children.push(
      typeof ListHeaderComponent === "function"
        ? React.createElement(ListHeaderComponent, { key: "__hdr" })
        : ListHeaderComponent,
    );
  }
  if (list.length === 0 && ListEmptyComponent) {
    children.push(
      typeof ListEmptyComponent === "function"
        ? React.createElement(ListEmptyComponent, { key: "__empty" })
        : ListEmptyComponent,
    );
  } else {
    list.forEach((section, sIdx) => {
      const secKey = section?.key ?? section?.title ?? String(sIdx);
      const secChildren = [];
      if (renderSectionHeader) {
        const hdr = renderSectionHeader({ section });
        if (hdr !== null && hdr !== undefined) {
          secChildren.push(
            React.createElement(React.Fragment, { key: `__shdr_${secKey}` }, hdr),
          );
        }
      }
      const items = Array.isArray(section?.data) ? section.data : [];
      items.forEach((item, index) => {
        const itemKey = keyExtractor ? keyExtractor(item, index) : `${secKey}_${index}`;
        const el = renderItem ? renderItem({ item, index, section }) : null;
        if (el !== null && el !== undefined) {
          secChildren.push(React.createElement(React.Fragment, { key: itemKey }, el));
        }
      });
      if (renderSectionFooter) {
        const ftr = renderSectionFooter({ section });
        if (ftr !== null && ftr !== undefined) {
          secChildren.push(
            React.createElement(React.Fragment, { key: `__sftr_${secKey}` }, ftr),
          );
        }
      }
      children.push(
        React.createElement(React.Fragment, { key: `sec_${secKey}` }, ...secChildren),
      );
    });
  }
  if (ListFooterComponent) {
    children.push(
      typeof ListFooterComponent === "function"
        ? React.createElement(ListFooterComponent, { key: "__ftr" })
        : ListFooterComponent,
    );
  }
  return React.createElement("SectionList", rest, ...children);
};

const ReactNativeMock = {
  View: host("View"),
  Text: host("Text"),
  TextInput: host("TextInput"),
  Pressable: host("Pressable"),
  TouchableOpacity: host("TouchableOpacity"),
  ScrollView: host("ScrollView"),
  Modal: ({ visible = true, children, ...rest }) =>
    visible ? React.createElement("Modal", { visible, ...rest }, children) : null,
  KeyboardAvoidingView: host("KeyboardAvoidingView"),
  ActivityIndicator: host("ActivityIndicator"),
  RefreshControl: host("RefreshControl"),
  Switch: host("Switch"),
  Image: host("Image"),
  SafeAreaView: host("SafeAreaView"),
  FlatList,
  SectionList,
  Animated,
  Platform,
  StyleSheet: {
    create: (styles) => styles,
    flatten: (style) => (Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style ?? {}),
    hairlineWidth: 1,
    absoluteFillObject: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  },
  Alert: {
    alert: (title, message, buttons) => {
      rnMockControls.alertCalls.push({ title, message, buttons });
    },
  },
  Share: {
    sharedAction: "sharedAction",
    dismissedAction: "dismissedAction",
    share: async (content, options) => {
      rnMockControls.shareCalls.push({ content, options });
      return { action: "sharedAction" };
    },
  },
  Linking: {
    openURL: async (url) => {
      rnMockControls.linkingCalls.push(url);
      return true;
    },
    canOpenURL: async () => rnMockControls.linkingCanOpen,
    getInitialURL: async () => rnMockControls.linkingInitialUrl,
    addEventListener: (_event, cb) => {
      linkingListeners.add(cb);
      return { remove: () => linkingListeners.delete(cb) };
    },
  },
  AppState: {
    get currentState() {
      return rnMockControls.appState;
    },
    addEventListener: (_event, cb) => {
      appStateListeners.add(cb);
      return { remove: () => appStateListeners.delete(cb) };
    },
  },
  BackHandler: {
    addEventListener: (_event, cb) => {
      backHandlerListeners.add(cb);
      return { remove: () => backHandlerListeners.delete(cb) };
    },
  },
  Keyboard: {
    dismiss: () => {
      rnMockControls.keyboardDismissCount += 1;
    },
    addListener: (_event, cb) => {
      keyboardListeners.add(cb);
      return { remove: () => keyboardListeners.delete(cb) };
    },
  },
  AccessibilityInfo: {
    announceForAccessibility: (msg) => {
      rnMockControls.announcements.push(msg);
    },
    isReduceMotionEnabled: async () => rnMockControls.reduceMotionEnabled,
    addEventListener: (_event, cb) => {
      a11yListeners.add(cb);
      return { remove: () => a11yListeners.delete(cb) };
    },
  },
  PanResponder: {
    create: (config = {}) => ({ panHandlers: { ...config } }),
  },
  useWindowDimensions: () => rnMockControls.windowDimensions,
};

function secureKey(key, options) {
  return `${options?.keychainService ?? "default"}::${key}`;
}

const SecureStoreMock = {
  WHEN_UNLOCKED: 1,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  AFTER_FIRST_UNLOCK: 3,
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 4,
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 5,
  canUseBiometricAuthentication: () => rnMockControls.biometricSupported,
  isAvailableAsync: async () => true,
  async getItemAsync(key, options) {
    if (rnMockControls.secureStoreFailGet) throw new Error("SecureStore get failed");
    const val = rnMockControls.secureStoreMap.get(secureKey(key, options));
    return val === undefined ? null : val;
  },
  async setItemAsync(key, value, options) {
    if (rnMockControls.secureStoreFailSet) throw new Error("SecureStore set failed");
    rnMockControls.secureStoreMap.set(secureKey(key, options), String(value));
  },
  async deleteItemAsync(key, options) {
    if (rnMockControls.secureStoreFailDelete) throw new Error("SecureStore delete failed");
    rnMockControls.secureStoreMap.delete(secureKey(key, options));
  },
};

const Ionicons = host("Ionicons");
const modifierStub = (name) => (...args) => ({ __modifier: name, args });

const MOCKS = {
  "react-native": ReactNativeMock,
  "react-native-safe-area-context": {
    SafeAreaProvider: host("SafeAreaProvider"),
    SafeAreaView: host("SafeAreaView"),
    useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
  },
  "react-native-webview": {
    WebView: host("WebView"),
  },
  "@expo/vector-icons/Ionicons": { default: Ionicons },
  "@expo/ui/jetpack-compose": {
    Button: host("ComposeButton"),
    DatePickerDialog: host("ComposeDatePickerDialog"),
    OutlinedButton: host("ComposeOutlinedButton"),
    Host: host("ComposeHost"),
    LoadingIndicator: host("ComposeLoadingIndicator"),
    SegmentedButton: host("ComposeSegmentedButton"),
    SingleChoiceSegmentedButtonRow: host("ComposeSingleChoiceSegmentedButtonRow"),
    Text: host("ComposeText"),
  },
  "@expo/ui/jetpack-compose/modifiers": {
    defaultMinSize: modifierStub("defaultMinSize"),
    fillMaxWidth: modifierStub("fillMaxWidth"),
    testID: modifierStub("testID"),
  },
  "@expo/ui/swift-ui": {
    Button: host("SwiftUIButton"),
    DatePicker: host("SwiftUIDatePicker"),
    Host: host("SwiftUIHost"),
    Picker: host("SwiftUIPicker"),
    ProgressView: host("SwiftUIProgressView"),
    Text: host("SwiftUIText"),
  },
  "@expo/ui/swift-ui/modifiers": {
    accessibilityLabel: modifierStub("accessibilityLabel"),
    buttonStyle: modifierStub("buttonStyle"),
    controlSize: modifierStub("controlSize"),
    datePickerStyle: modifierStub("datePickerStyle"),
    disabled: modifierStub("disabled"),
    environment: modifierStub("environment"),
    frame: modifierStub("frame"),
    pickerStyle: modifierStub("pickerStyle"),
    tag: modifierStub("tag"),
    tint: modifierStub("tint"),
  },
  "expo-constants": {
    default: {
      get expoConfig() {
        return rnMockControls.constantsConfig;
      },
    },
  },
  "expo-crypto": {
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    CryptoEncoding: { BASE64: "base64", HEX: "hex" },
    randomUUID: () => nodeRandomUUID(),
    getRandomBytes: (count) => new Uint8Array(randomBytes(count)),
    getRandomBytesAsync: async (count) => new Uint8Array(randomBytes(count)),
    digest: async (_alg, data) => {
      const buf = createHash("sha256").update(Buffer.from(data)).digest();
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    digestStringAsync: async (_alg, data, opts) =>
      createHash("sha256")
        .update(data)
        .digest(opts?.encoding === "base64" ? "base64" : "hex"),
  },
  "expo-document-picker": {
    getDocumentAsync: async () =>
      typeof rnMockControls.documentPickerResult === "function"
        ? rnMockControls.documentPickerResult()
        : rnMockControls.documentPickerResult,
  },
  "expo-file-system": {
    Directory: MockDirectory,
    File: MockFile,
    FileMode: { ReadOnly: "r", WriteOnly: "w", ReadWrite: "rw" },
    Paths: {
      document: new MockDirectory("file:///mock-sandbox/Documents"),
      cache: new MockDirectory("file:///mock-sandbox/Library/Caches"),
    },
  },
  "expo-font": {
    loadAsync: async () => {
      if (rnMockControls.expoFontFail) throw new Error("Font load failed");
      rnMockControls.expoFontLoaded = true;
    },
    isLoaded: () => rnMockControls.expoFontLoaded,
    useFonts: () => [rnMockControls.expoFontLoaded, null],
  },
  "expo-image-picker": {
    CameraType: { back: "back", front: "front" },
    requestCameraPermissionsAsync: async () => rnMockControls.imagePickerPermission,
    launchCameraAsync: async () =>
      typeof rnMockControls.imagePickerResult === "function"
        ? rnMockControls.imagePickerResult()
        : rnMockControls.imagePickerResult,
    launchImageLibraryAsync: async () =>
      typeof rnMockControls.imagePickerResult === "function"
        ? rnMockControls.imagePickerResult()
        : rnMockControls.imagePickerResult,
  },
  "expo-linking": {
    createURL: (path = "") => `caseops://${path}`,
    openURL: (url) => ReactNativeMock.Linking.openURL(url),
    getInitialURL: () => ReactNativeMock.Linking.getInitialURL(),
    addEventListener: (e, cb) => ReactNativeMock.Linking.addEventListener(e, cb),
  },
  "expo-screen-capture": {
    usePreventScreenCapture: () => {},
    preventScreenCaptureAsync: async () => {},
    allowScreenCaptureAsync: async () => {},
    enableAppSwitcherProtectionAsync: async () => {},
    disableAppSwitcherProtectionAsync: async () => {},
  },
  "expo-secure-store": SecureStoreMock,
  "expo-status-bar": {
    StatusBar: host("StatusBar"),
  },
  "expo-web-browser": {
    maybeCompleteAuthSession: () => {},
    openBrowserAsync: async (url) => {
      rnMockControls.webBrowserCalls.push({ kind: "browser", url });
      return { type: "opened" };
    },
    openAuthSessionAsync: async (url, redirect, options) => {
      rnMockControls.webBrowserCalls.push({ kind: "auth", url, redirect });
      return typeof rnMockControls.webBrowserAuthResult === "function"
        ? rnMockControls.webBrowserAuthResult(url, redirect, options)
        : rnMockControls.webBrowserAuthResult;
    },
    dismissBrowser: () => {},
  },
  "expo/fetch": {
    fetch: (input, init) => rnMockControls.expoFetchImpl(input, init),
  },
};

export function getPackageMock(name, optional = false) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, name)) {
    return MOCKS[name];
  }
  if (optional) return null;
  throw new Error(`Unmocked native package requested: ${name}`);
}
