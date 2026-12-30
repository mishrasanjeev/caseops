import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import {
  clearRetainedBiometricInstallation,
  createBiometricStore,
} from "./biometric-store.ts";
import {
  credentialStore,
  initializeDeviceStore,
  resetDeviceStoreBinding,
} from "./secure-store.ts";
import {
  capturePhoto,
  cleanupPickedFile,
  isBoundedDocumentPickerActive,
  nativeFileMultipart,
  nativeFileStager,
  pickBoundedDocumentBytes,
  pickFile,
  purgeMatterFileTemps,
} from "../files/native.ts";
import {
  LEGACY_EXPORT_DIRS,
  PRIVATE_EXPORT_DIR,
  openPrivateExportFile,
  purgePrivateExportTemps,
  sanitizeExportFilename,
} from "../files/private-export.ts";
import {
  BRAND_FONT_FAMILIES,
  resetBrandFontsForTest,
  useBrandFonts,
} from "../components/brand-fonts.ts";
import { colors, fonts, radii, styles, target } from "../components/theme.ts";

const INSTALL_UUID = "11111111-2222-4333-8444-555555555555";

test("secure-store initializes, migrates legacy/cache markers, validates credentials, and resets binding", async () => {
  rnMockControls.reset();
  await resetDeviceStoreBinding();

  // Fresh installation creates 2:<uuid> marker in Documents and clears retained keys
  const freshId = await initializeDeviceStore();
  assert.match(freshId, /^[a-f0-9-]{36}$/i);
  // Cached promise returns same id
  assert.equal(await initializeDeviceStore(), freshId);

  // Credential write / read / malformed JSON / clear
  assert.equal(await credentialStore.read(), null);
  await credentialStore.write({ refreshToken: "rt-1", sessionId: "sess-1" });
  assert.deepEqual(await credentialStore.read(), {
    refreshToken: "rt-1",
    sessionId: "sess-1",
  });
  // Corrupt JSON triggers auto-delete and null return
  for (const [k] of rnMockControls.secureStoreMap) {
    if (k.includes("caseops.native.refresh.v1")) {
      rnMockControls.secureStoreMap.set(k, "{bad-json");
    }
  }
  assert.equal(await credentialStore.read(), null);
  await credentialStore.write({ refreshToken: "rt-2", sessionId: "sess-2" });
  // Valid JSON but missing required fields triggers auto-delete
  for (const [k] of rnMockControls.secureStoreMap) {
    if (k.includes("caseops.native.refresh.v1")) {
      rnMockControls.secureStoreMap.set(k, JSON.stringify({ refreshToken: "" }));
    }
  }
  assert.equal(await credentialStore.read(), null);
  await credentialStore.clear();

  // Migrate legacy "1" marker from cache to document directory
  await resetDeviceStoreBinding();
  rnMockControls.seedFile("file:///mock-sandbox/Library/Caches/caseops-native-install-v1", "1");
  const migratedFromCache = await initializeDeviceStore();
  assert.match(migratedFromCache, /^[a-f0-9-]{36}$/i);

  // Migrate v2 marker from cache to document directory
  await resetDeviceStoreBinding();
  rnMockControls.seedFile(
    "file:///mock-sandbox/Library/Caches/caseops-native-install-v1",
    `2:${INSTALL_UUID}`,
  );
  assert.equal(await initializeDeviceStore(), INSTALL_UUID);

  // Legacy "1" marker directly in document directory upgrades in place
  await resetDeviceStoreBinding();
  rnMockControls.seedFile("file:///mock-sandbox/Documents/caseops-native-install-v1", "1");
  const upgraded = await initializeDeviceStore();
  assert.match(upgraded, /^[a-f0-9-]{36}$/i);

  // Existing valid v2 marker in document directory is reused
  await resetDeviceStoreBinding();
  rnMockControls.seedFile(
    "file:///mock-sandbox/Documents/caseops-native-install-v1",
    `2:${INSTALL_UUID}`,
  );
  assert.equal(await initializeDeviceStore(), INSTALL_UUID);

  // Malformed marker fails closed
  await resetDeviceStoreBinding();
  rnMockControls.seedFile(
    "file:///mock-sandbox/Documents/caseops-native-install-v1",
    "bad-marker",
  );
  await assert.rejects(() => initializeDeviceStore(), /Local device binding is unavailable/);

  // Oversized marker (>64 bytes) fails closed
  await resetDeviceStoreBinding();
  rnMockControls.seedFile(
    "file:///mock-sandbox/Documents/caseops-native-install-v1",
    "x".repeat(80),
  );
  await assert.rejects(() => initializeDeviceStore(), /Local device binding is unavailable/);

  // Write failure during fresh install rolls back marker
  await resetDeviceStoreBinding();
  rnMockControls.fsFailWriteUris.add(
    "file:///mock-sandbox/Documents/caseops-native-install-v1",
  );
  await assert.rejects(() => initializeDeviceStore(), /Local device binding is unavailable/);
  rnMockControls.fsFailWriteUris.clear();
  await resetDeviceStoreBinding();
});

test("biometric-store validates installation id, supports Android/iOS prompts, and clears retained policies", async () => {
  rnMockControls.reset();
  assert.throws(
    () => createBiometricStore("not-a-uuid"),
    /Local device binding is unavailable/,
  );

  rnMockControls.setPlatformOS("android");
  const androidStore = createBiometricStore(INSTALL_UUID);
  const validPolicy = {
    version: 1 as const,
    state: "enabled" as const,
    installationId: INSTALL_UUID,
    nonce: "nonce-1",
    binding: {
      userId: "u-1",
      companyId: "c-1",
      membershipId: "m-1",
      sessionId: "s-1",
    },
  };
  assert.equal(androidStore.supported(), true);
  assert.match(androidStore.nonce(), /^[a-f0-9-]{36}$/i);
  assert.equal(await androidStore.readPolicy(), null);
  await androidStore.writePolicy(validPolicy);
  assert.deepEqual(await androidStore.readPolicy(), validPolicy);
  await androidStore.writeMarker("nonce-value");
  assert.equal(await androidStore.readMarker(), "nonce-value");
  await androidStore.clearMarker();
  assert.equal(await androidStore.readMarker(), null);

  // Clear retained installation removes marker + policy
  await androidStore.writePolicy(validPolicy);
  await androidStore.writeMarker("retained");
  await clearRetainedBiometricInstallation();
  assert.equal(await androidStore.readPolicy(), null);

  // Corrupt or oversized policy gets wiped by clearRetainedBiometricInstallation
  rnMockControls.secureStoreMap.set(
    "ai.caseops.local-biometric-policy.v1::caseops.local-biometric.policy.v1",
    "{not-json",
  );
  await assert.rejects(() => androidStore.readPolicy(), /Local lock policy is unavailable/);
  await clearRetainedBiometricInstallation();
  assert.equal(await androidStore.readPolicy(), null);

  rnMockControls.secureStoreMap.set(
    "ai.caseops.local-biometric-policy.v1::caseops.local-biometric.policy.v1",
    "a".repeat(2050),
  );
  await assert.rejects(() => androidStore.readPolicy(), /Local lock policy is unavailable/);
  await clearRetainedBiometricInstallation();

  // Policy without installationId falls back to deleting policy directly
  rnMockControls.secureStoreMap.set(
    "ai.caseops.local-biometric-policy.v1::caseops.local-biometric.policy.v1",
    JSON.stringify({ other: true }),
  );
  await clearRetainedBiometricInstallation();

  // Clear failure throws explicit message
  rnMockControls.setPlatformOS("ios");
  const iosStore = createBiometricStore(INSTALL_UUID);
  rnMockControls.secureStoreFailDelete = true;
  await assert.rejects(() => iosStore.clear(), /Local lock removal could not be confirmed/);
  rnMockControls.secureStoreFailDelete = false;
});

test("files/native handles Android & iOS picking, staging, multipart encoding, camera capture, and temp purge", async () => {
  rnMockControls.reset();
  rnMockControls.constantsConfig.extra.automatedTest = true;

  // Canceled document pick returns null
  rnMockControls.setPlatformOS("android");
  rnMockControls.documentPickerResult = { canceled: true, assets: [] as any[] };
  assert.equal(await pickFile(), null);

  // Multiple assets rejected
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: "content://a", name: "a.pdf" }, { uri: "content://b", name: "b.pdf" }] as any[],
  };
  await assert.rejects(() => pickFile(), /Choose one file/);

  // Android valid pick with extension inferred from MIME type
  const srcUri = "file:///mock-sandbox/Library/Caches/brief_upload";
  rnMockControls.seedFile(srcUri, "%PDF-1.4\nhello legal brief\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: srcUri,
        name: "brief_upload",
        mimeType: "application/pdf; charset=utf-8",
        size: 27,
      },
    ] as any[],
  };
  const picked = await pickFile();
  assert.ok(picked);
  assert.equal(picked.name, "brief_upload.pdf");

  // Stage file via nativeFileStager and encode multipart
  const prepared = await nativeFileStager.prepare(
    picked,
    {
      company_id: INSTALL_UUID,
      state: "ok",
      remaining_bytes: 10 * 1024 * 1024,
      max_upload_size_bytes: 10 * 1024 * 1024,
    },
    new AbortController().signal,
  );
  assert.equal(prepared.part.name, "brief_upload.pdf");
  assert.equal(prepared.size, 27);
  assert.match(prepared.sha256, /^[a-f0-9]{64}$/);
  const form = await nativeFileMultipart(prepared.part, 3, prepared.size);
  assert.ok(form instanceof FormData);
  prepared.dispose();

  // iOS pick inside picker cache root + cleanup + purge (including stale files in Inbox & DocumentPicker)
  rnMockControls.setPlatformOS("ios");
  rnMockControls.fsDirs.add("file:///mock-sandbox/tmp/ai.caseops.mobile-Inbox");
  rnMockControls.seedFile("file:///mock-sandbox/tmp/ai.caseops.mobile-Inbox/old.pdf", "old");
  const iosCopy = "file:///mock-sandbox/Library/Caches/DocumentPicker/order.txt";
  rnMockControls.documentPickerResult = (() => {
    rnMockControls.seedFile(iosCopy, "Order dated 19 Dec 2026");
    return {
      canceled: false,
      assets: [{ uri: iosCopy, name: "order.txt", mimeType: "text/plain", size: 23 }],
    };
  }) as any;
  const iosPicked = await pickFile();
  assert.ok(iosPicked);
  assert.equal(iosPicked.uri, iosCopy);
  cleanupPickedFile(iosPicked);
  purgeMatterFileTemps();

  // Camera capture flow (canceled & valid UUID copy)
  rnMockControls.imagePickerPermission = { granted: true, canAskAgain: true, status: "granted" };
  rnMockControls.imagePickerResult = { canceled: true, assets: [] as any[] };
  assert.equal(await capturePhoto(), null);

  const camFile = `file:///mock-sandbox/Library/Caches/ImagePicker/${INSTALL_UUID}.jpg`;
  rnMockControls.imagePickerResult = (() => {
    rnMockControls.seedFile(camFile, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    return {
      canceled: false,
      assets: [{ uri: camFile, type: "image", fileName: `${INSTALL_UUID}.jpg`, mimeType: "image/jpeg", fileSize: 6 }],
    };
  }) as any;
  const photo = await capturePhoto();
  assert.ok(photo);
  assert.equal(photo.uri, camFile);
  cleanupPickedFile(photo);
  purgeMatterFileTemps();

  // Direct pickBoundedDocumentBytes coverage across text/csv/md/vtt/srt/pdf MIME types & guards
  rnMockControls.setPlatformOS("android");
  assert.equal(isBoundedDocumentPickerActive(), false);
  await assert.rejects(
    () => pickBoundedDocumentBytes({ maxBytes: 0 }),
    /Invalid bounded/,
  );

  const boundedCases: Array<[string, string | undefined, string, string]> = [
    ["captions.vtt", "application/octet-stream", "WEBVTT\n00:00.000 --> 00:01.000\nHi\n", "text/vtt"],
    ["rows.csv", "application/octet-stream", "a,b\n1,2\n", "text/csv"],
    ["notes.md", "application/octet-stream", "# Heading\nBody\n", "text/markdown"],
    ["subs.srt", "application/octet-stream", "1\n00:00:00,000 --> 00:00:01,000\nHi\n", "text/plain"],
    ["scan.pdf", undefined, "%PDF-1.4\nbody\n", "application/pdf"],
    ["brief.pdf", "application/pdf; charset=utf-8", "%PDF-1.4\nbrief\n", "application/pdf"],
  ];
  for (const [name, mimeType, body, expectedMime] of boundedCases) {
    const uri = `file:///mock-sandbox/Library/Caches/${name}`;
    rnMockControls.seedFile(uri, body);
    rnMockControls.documentPickerResult = {
      canceled: false,
      assets: [{ uri, name, mimeType, size: body.length }],
    } as any;
    const res = await pickBoundedDocumentBytes({
      maxBytes: 1024 * 1024,
      types: [
        "application/pdf",
        "text/plain",
        "text/vtt",
        "text/csv",
        "text/markdown",
        "application/x-subrip",
      ],
    });
    assert.ok(res);
    assert.equal(res.name, name);
    assert.equal(res.mimeType, expectedMime);
    assert.equal(res.size, body.length);
    assert.equal(isBoundedDocumentPickerActive(), false);
  }

  // Bad filename with path separator rejected cleanly and picker flag reset
  const badUri = "file:///mock-sandbox/Library/Caches/bad.pdf";
  rnMockControls.seedFile(badUri, "%PDF-1.4\nbad\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: badUri, name: "../bad.pdf", mimeType: "application/pdf", size: 13 }],
  } as any;
  await assert.rejects(
    () => pickBoundedDocumentBytes({ maxBytes: 1024 * 1024 }),
    /filename/,
  );
  assert.equal(isBoundedDocumentPickerActive(), false);

  // Aborted signal rejected cleanly
  const ac = new AbortController();
  ac.abort();
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: badUri, name: "good.pdf", mimeType: "application/pdf", size: 13 }],
  } as any;
  await assert.rejects(
    () => pickBoundedDocumentBytes({ maxBytes: 1024 * 1024, signal: ac.signal }),
    /File preparation ended|cancelled|canceled|aborted/i,
  );
  assert.equal(isBoundedDocumentPickerActive(), false);
});

test("files/private-export sanitizes names, hands off via iOS Share/Android preview, and purges current plus legacy export dirs", async () => {
  rnMockControls.reset();
  assert.equal(sanitizeExportFilename("../secret/file.pdf"), "file.pdf");
  assert.equal(sanitizeExportFilename("..", "pdf"), "document.pdf");

  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  await assert.rejects(
    () =>
      openPrivateExportFile({
        bytes: new Uint8Array(0),
        filename: "empty.pdf",
        mimeType: "application/pdf",
      }),
    /empty/i,
  );

  // iOS uses Quick Look preview when MockFile.preview succeeds, and falls back to Share.share when preview fails
  rnMockControls.setPlatformOS("ios");
  const iosPreviewRes = await openPrivateExportFile({
    bytes: pdfBytes,
    filename: "Notice Copy",
    mimeType: "application/pdf",
    title: "Notice Copy",
  });
  assert.deepEqual(iosPreviewRes, { filename: "Notice_Copy.pdf", method: "preview" });
  assert.equal(rnMockControls.filePreviewCalls.length, 1);

  rnMockControls.filePreviewFail = true;
  const iosShareRes = await openPrivateExportFile({
    bytes: pdfBytes,
    filename: "Notice Copy",
    mimeType: "application/pdf",
    title: "Notice Copy",
  });
  rnMockControls.filePreviewFail = false;
  assert.deepEqual(iosShareRes, { filename: "Notice_Copy.pdf", method: "share" });
  assert.equal(rnMockControls.shareCalls.length, 1);

  // Android preview via injected createFile succeeds; throwing preview surfaces actionable error
  let previewed = 0;
  const androidRes = await openPrivateExportFile(
    { bytes: pdfBytes, filename: "order.pdf", mimeType: "application/pdf" },
    {
      platformOS: "android",
      createFile: (_dir, name) => ({
        uri: `file:///mock-sandbox/Library/Caches/${PRIVATE_EXPORT_DIR}/${name}`,
        exists: true,
        write: async () => {},
        delete: () => {},
        preview: async () => {
          previewed += 1;
        },
      }),
    },
  );
  assert.deepEqual(androidRes, { filename: "order.pdf", method: "preview" });
  assert.equal(previewed, 1);

  // Seed legacy dirs and purge everything cleanly
  for (const dirName of [PRIVATE_EXPORT_DIR, ...LEGACY_EXPORT_DIRS]) {
    const dirUri = `file:///mock-sandbox/Library/Caches/${dirName}`;
    rnMockControls.fsDirs.add(dirUri);
    rnMockControls.seedFile(`${dirUri}/stale.pdf`, pdfBytes);
  }
  purgePrivateExportTemps();
  for (const dirName of [PRIVATE_EXPORT_DIR, ...LEGACY_EXPORT_DIRS]) {
    assert.equal(
      rnMockControls.fsDirs.has(`file:///mock-sandbox/Library/Caches/${dirName}`),
      false,
    );
  }
});

test("brand-fonts hook loads vendored faces, settles cleanly on expo-font failure, and theme helpers resolve tones", async () => {
  rnMockControls.reset();
  assert.equal(BRAND_FONT_FAMILIES.sans, "Geist-Regular");
  assert.deepEqual(Object.values(BRAND_FONT_FAMILIES).every((face) => face.startsWith("Geist-")), true);

  function FontProbe() {
    const ready = useBrandFonts();
    return React.createElement("Text", { testID: "font-ready" }, ready ? "loaded" : "loading");
  }

  // Headless / expo-font rejection path still settles cleanly to ready (never hangs)
  resetBrandFontsForTest();
  rnMockControls.expoFontFail = true;
  const failTree = renderTree(React.createElement(FontProbe));
  await failTree.flush(5);
  assert.equal(failTree.textContent(failTree.findByTestId("font-ready")), "loaded");
  failTree.unmount();

  // Standard success path + concurrent mount deduplication + already-settled fast path
  resetBrandFontsForTest();
  rnMockControls.expoFontFail = false;
  const tree = renderTree(React.createElement(FontProbe));
  const concurrent = renderTree(React.createElement(FontProbe));
  await tree.flush(5);
  await concurrent.flush(5);
  assert.equal(tree.textContent(tree.findByTestId("font-ready")), "loaded");
  assert.equal(concurrent.textContent(concurrent.findByTestId("font-ready")), "loaded");
  const tree2 = renderTree(React.createElement(FontProbe));
  assert.equal(tree2.textContent(tree2.findByTestId("font-ready")), "loaded");
  tree.unmount();
  concurrent.unmount();
  tree2.unmount();

  assert.ok(colors.ink.startsWith("#"));
  assert.ok(colors.brand.startsWith("#"));
  assert.equal(fonts.sansSemiBold, BRAND_FONT_FAMILIES.sansSemiBold);
  assert.equal(radii.pill, 999);
  assert.ok(target >= 44);
  assert.ok(styles.body);
});
