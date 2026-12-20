import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("../node_modules/typescript/lib/typescript.js");

const MOCK_PACKAGES = new Set([
  "react-native",
  "react-native-safe-area-context",
  "react-native-webview",
  "@expo/vector-icons/Ionicons",
  "@expo/ui/jetpack-compose",
  "@expo/ui/jetpack-compose/modifiers",
  "@expo/ui/swift-ui",
  "@expo/ui/swift-ui/modifiers",
  "expo-constants",
  "expo-crypto",
  "expo-document-picker",
  "expo-file-system",
  "expo-font",
  "expo-image-picker",
  "expo-linking",
  "expo-screen-capture",
  "expo-secure-store",
  "expo-status-bar",
  "expo-web-browser",
  "expo/fetch",
]);

const ASSET_RE = /\.(ttf|otf|png|jpe?g|gif|webp|svg|woff2?)(\?.*)?$/i;
const MOCKS_URL = new URL("./rn-mocks.mjs", import.meta.url).href;

function isFile(candidate) {
  try {
    return existsSync(candidate) && statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveRelativeFile(baseDir, specifier) {
  const raw = path.resolve(baseDir, specifier);
  const candidates = [
    raw,
    `${raw}.tsx`,
    `${raw}.ts`,
    `${raw}.mjs`,
    `${raw}.cjs`,
    `${raw}.js`,
    path.join(raw, "index.tsx"),
    path.join(raw, "index.ts"),
    path.join(raw, "index.js"),
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (MOCK_PACKAGES.has(specifier)) {
    return {
      url: `caseops-rn-mock:///${encodeURIComponent(specifier)}`,
      shortCircuit: true,
    };
  }
  if (ASSET_RE.test(specifier)) {
    return {
      url: `caseops-asset-stub:///${encodeURIComponent(specifier)}`,
      shortCircuit: true,
    };
  }
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL &&
    context.parentURL.startsWith("file://")
  ) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const resolved = resolveRelativeFile(parentDir, specifier);
    if (resolved) {
      return { url: resolved, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}

const PACKAGE_EXPORTS = {
  "react-native": [
    "AccessibilityInfo",
    "ActivityIndicator",
    "Alert",
    "Animated",
    "AppState",
    "BackHandler",
    "FlatList",
    "Image",
    "Keyboard",
    "KeyboardAvoidingView",
    "Linking",
    "Modal",
    "PanResponder",
    "Platform",
    "Pressable",
    "RefreshControl",
    "SafeAreaView",
    "ScrollView",
    "SectionList",
    "Share",
    "StyleSheet",
    "Switch",
    "Text",
    "TextInput",
    "TouchableOpacity",
    "View",
    "useWindowDimensions",
  ],
  "react-native-safe-area-context": ["SafeAreaProvider", "SafeAreaView", "useSafeAreaInsets"],
  "react-native-webview": ["WebView"],
  "@expo/vector-icons/Ionicons": [],
  "@expo/ui/jetpack-compose": [
    "Button",
    "DatePickerDialog",
    "Host",
    "LoadingIndicator",
    "OutlinedButton",
    "SegmentedButton",
    "SingleChoiceSegmentedButtonRow",
    "Text",
  ],
  "@expo/ui/jetpack-compose/modifiers": ["defaultMinSize", "fillMaxWidth", "testID"],
  "@expo/ui/swift-ui": ["Button", "DatePicker", "Host", "Picker", "ProgressView", "Text"],
  "@expo/ui/swift-ui/modifiers": [
    "accessibilityLabel",
    "buttonStyle",
    "controlSize",
    "datePickerStyle",
    "disabled",
    "environment",
    "frame",
    "pickerStyle",
    "tag",
    "tint",
  ],
  "expo-constants": [],
  "expo-crypto": [
    "CryptoDigestAlgorithm",
    "CryptoEncoding",
    "digest",
    "digestStringAsync",
    "getRandomBytes",
    "getRandomBytesAsync",
    "randomUUID",
  ],
  "expo-document-picker": ["getDocumentAsync"],
  "expo-file-system": ["Directory", "File", "FileMode", "Paths"],
  "expo-font": ["isLoaded", "loadAsync", "useFonts"],
  "expo-image-picker": ["CameraType", "launchCameraAsync", "launchImageLibraryAsync", "requestCameraPermissionsAsync"],
  "expo-linking": ["addEventListener", "createURL", "getInitialURL", "openURL"],
  "expo-screen-capture": ["allowScreenCaptureAsync", "preventScreenCaptureAsync", "usePreventScreenCapture"],
  "expo-secure-store": [
    "AFTER_FIRST_UNLOCK",
    "AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY",
    "WHEN_PASSCODE_SET_THIS_DEVICE_ONLY",
    "WHEN_UNLOCKED",
    "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
    "canUseBiometricAuthentication",
    "deleteItemAsync",
    "getItemAsync",
    "isAvailableAsync",
    "setItemAsync",
  ],
  "expo-status-bar": ["StatusBar"],
  "expo-web-browser": ["dismissBrowser", "maybeCompleteAuthSession", "openAuthSessionAsync", "openBrowserAsync"],
  "expo/fetch": ["fetch"],
};

export async function load(url, context, nextLoad) {
  if (url.startsWith("caseops-asset-stub:///")) {
    return {
      format: "module",
      source: "export default 1;\n",
      shortCircuit: true,
    };
  }
  if (url.startsWith("caseops-rn-mock:///")) {
    const pkg = decodeURIComponent(url.slice("caseops-rn-mock:///".length));
    const names = PACKAGE_EXPORTS[pkg] ?? [];
    const lines = [
      `import { getPackageMock } from ${JSON.stringify(MOCKS_URL)};`,
      `const __m = getPackageMock(${JSON.stringify(pkg)});`,
      `export default __m.default ?? __m;`,
      ...names.map((name) => `export const ${name} = __m[${JSON.stringify(name)}];`),
    ];
    return {
      format: "module",
      source: lines.join("\n"),
      shortCircuit: true,
    };
  }
  if (url.startsWith("file://") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
    const filePath = fileURLToPath(url);
    const source = readFileSync(filePath, "utf8");
    const transpiled = ts.transpileModule(source, {
      fileName: filePath,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        inlineSourceMap: true,
        inlineSources: true,
        esModuleInterop: true,
      },
    });
    return {
      format: "module",
      source: transpiled.outputText,
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
