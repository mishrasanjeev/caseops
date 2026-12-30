import type { ExpoConfig } from "expo/config";

const { acceptanceSettings } = require("./plugins/with-local-acceptance.cjs");
const acceptance = acceptanceSettings(process.env);
const { readNativeLinkConfig } = require("../web/lib/native-link-config.cjs");
const {
  DISABLED_NATIVE_LINK_POLICY,
  LOCAL_NATIVE_LINK_POLICY,
} = require("../web/lib/native-link-policy.cjs");
const hasLinkConfig = !!(
  process.env.CASEOPS_NATIVE_LINK_CONFIG_FILE ||
  process.env.CASEOPS_NATIVE_LINK_CONFIG_SHA256
);
if (acceptance && hasLinkConfig)
  throw new Error("ACCEPTANCE_AND_PRODUCTION_LINK_CONFIG_CANNOT_MIX");
const links = hasLinkConfig ? readNativeLinkConfig(process.env) : null;
if (!acceptance && process.env.NODE_ENV === "production" && !links)
  throw new Error("IMMUTABLE_NATIVE_LINK_CONFIG_REQUIRED");
const { readStoreBuildSettings } = require("./plugins/store-build.cjs");
if (
  acceptance &&
  (process.env.CASEOPS_STORE_BUILD_FILE ||
    process.env.CASEOPS_STORE_BUILD_SHA256)
)
  throw new Error("ACCEPTANCE_AND_STORE_BUILD_CONFIG_CANNOT_MIX");
if (
  !links &&
  (process.env.CASEOPS_STORE_BUILD_FILE ||
    process.env.CASEOPS_STORE_BUILD_SHA256)
)
  throw new Error("STORE_BUILD_REQUIRES_NATIVE_LINK_CONFIG");
const storeBuild = links ? readStoreBuildSettings(process.env, links) : null;
if (
  process.env.CASEOPS_MOBILE_AUTOMATED_TEST === "1" &&
  (storeBuild || (links && !links.config.syntheticDataOnly))
)
  throw new Error("AUTOMATED_TEST_FORBIDDEN_IN_STORE_BUILD");
const productionApiOrigin = "https://api.caseops.ai";
const apiOrigin = process.env.EXPO_PUBLIC_API_ORIGIN || productionApiOrigin;
const webOrigin =
  process.env.EXPO_PUBLIC_WEB_ORIGIN ||
  (apiOrigin === productionApiOrigin ? "https://caseops.ai" : apiOrigin);
const { readPrivacyPolicySettings } = require("./plugins/privacy-policy.cjs");
const privacyPolicy = readPrivacyPolicySettings(process.env, {
  links,
  webOrigin,
  required:
    !acceptance && (process.env.NODE_ENV === "production" || !!storeBuild),
});

const config: ExpoConfig = {
  name: "CaseOps",
  slug: "caseops-mobile",
  version: storeBuild?.version || "0.1.0",
  icon: "./assets/app-icon.png",
  primaryColor: "#2E3B8E",
  orientation: "default",
  scheme: acceptance ? "caseops" : undefined,
  userInterfaceStyle: "light",
  ios: {
    supportsTablet: true,
    ...(storeBuild ? { buildNumber: storeBuild.iosBuildNumber } : {}),
    bundleIdentifier:
      acceptance?.iosBundleIdentifier ||
      links?.projections.mobile.ios?.bundleIdentifier ||
      "ai.caseops.mobile.dev",
    ...(links?.projections.mobile.ios
      ? {
          associatedDomains: links.projections.mobile.ios.associatedDomains,
          deploymentTarget: "17.4",
        }
      : {}),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package:
      links?.projections.mobile.android.package || "ai.caseops.mobile.dev",
    ...(storeBuild ? { versionCode: storeBuild.androidVersionCode } : {}),
    ...(links
      ? { intentFilters: links.projections.mobile.android.intentFilters }
      : {}),
    allowBackup: false,
    softwareKeyboardLayoutMode: "resize",
    permissions: ["android.permission.CAMERA"],
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
      "android.permission.READ_MEDIA_AUDIO",
      "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
      "android.permission.ACCESS_MEDIA_LOCATION",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.RECORD_AUDIO",
      "com.google.android.gms.permission.AD_ID",
    ],
    adaptiveIcon: {
      foregroundImage: "./assets/app-icon-foreground.png",
      monochromeImage: "./assets/app-icon-foreground.png",
      backgroundColor: "#1B2344",
    },
  },
  plugins: [
    [
      "expo-secure-store",
      {
        faceIDPermission:
          "Use Face ID to unlock CaseOps when you enable biometric screen lock.",
      },
    ],
    "expo-web-browser",
    [
      "expo-image-picker",
      {
        cameraPermission:
          "Allow CaseOps to take a photo you choose to attach to a matter.",
        photosPermission: false,
        microphonePermission: false,
      },
    ],
    "./plugins/with-android-security.cjs",
    "./plugins/with-local-acceptance.cjs",
    // An Android-only production link input refuses an iOS native project.
    ...(links && !links.projections.mobile.ios
      ? ["./plugins/with-ios-link-required.cjs"]
      : []),
    [
      "./plugins/with-privacy-policy.cjs",
      privacyPolicy
        ? { configured: true, policy: privacyPolicy }
        : { configured: false },
    ],
  ],
  updates: { enabled: false },
  extra: {
    nativeLinkPolicy: acceptance
      ? LOCAL_NATIVE_LINK_POLICY
      : links?.projections.policy || DISABLED_NATIVE_LINK_POLICY,
    apiOrigin,
    webOrigin,
    ...(privacyPolicy ? { privacyPolicy } : {}),
    automatedTest: acceptance
      ? true
      : process.env.CASEOPS_MOBILE_AUTOMATED_TEST === "1",
    releaseSha:
      process.env.CASEOPS_MOBILE_RELEASE_SHA || "unreleased-development",
  },
};

export default config;
