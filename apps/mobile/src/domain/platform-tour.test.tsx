import assert from "node:assert/strict";
import { test } from "node:test";
import { File, Paths } from "expo-file-system";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import {
  buildMobilePlatformTourSteps,
  readMobilePlatformTourState,
  resetMobilePlatformTourMemoryForTests,
  writeMobilePlatformTourState,
} from "./platform-tour.ts";

test("mobile platform tour persists completion per company+user and survives cold memory reload", async () => {
  rnMockControls.reset();
  resetMobilePlatformTourMemoryForTests();

  assert.equal(await readMobilePlatformTourState("", "u1"), null);
  assert.equal(await writeMobilePlatformTourState("c1", "", "completed", "today"), null);
  assert.equal(await readMobilePlatformTourState("c1", "u1"), null);

  const saved = await writeMobilePlatformTourState("c1", "u1", "completed", "more-help");
  assert.equal(saved?.status, "completed");
  assert.equal(saved?.lastStepId, "more-help");

  // Clear in-memory cache and prove readback comes from the sandbox file.
  resetMobilePlatformTourMemoryForTests();
  const reloaded = await readMobilePlatformTourState("c1", "u1");
  assert.equal(reloaded?.status, "completed");
  assert.equal(reloaded?.lastStepId, "more-help");
  assert.equal(await readMobilePlatformTourState("c1", "u2"), null);
});

test("mobile platform tour tolerates corrupted storage files, write failures, and bounds stored entries to 64", async () => {
  rnMockControls.reset();
  resetMobilePlatformTourMemoryForTests();

  const file = new File(Paths.document, "caseops-platform-tour-v1.json");
  file.write("{not-valid-json");
  assert.equal(await readMobilePlatformTourState("c1", "u1"), null);

  // Write failure still preserves in-memory status for the active session.
  rnMockControls.fsFailWriteUris.add(file.uri);
  const entry = await writeMobilePlatformTourState("c2", "u2", "dismissed", "matters");
  assert.equal(entry?.status, "dismissed");
  assert.equal((await readMobilePlatformTourState("c2", "u2"))?.status, "dismissed");

  // Recover write capability and verify >64 eviction cap.
  rnMockControls.fsFailWriteUris.clear();
  file.delete();
  resetMobilePlatformTourMemoryForTests();
  for (let i = 0; i < 66; i++) {
    await writeMobilePlatformTourState("comp", `user-${String(i).padStart(3, "0")}`, "completed", "today");
  }
  const raw = JSON.parse(new TextDecoder("utf-8").decode(await file.bytes())) as {
    version: number;
    entries: Record<string, unknown>;
  };
  assert.equal(raw.version, 1);
  assert.equal(Object.keys(raw.entries).length, 64);
});

test("buildMobilePlatformTourSteps adapts research, AI, and IP copy to granted capabilities", () => {
  const full = buildMobilePlatformTourSteps(["ai:generate", "authorities:search", "ip:read"]);
  assert.equal(full.length, 6);
  assert.equal(full[3].shortLabel, "Research");
  assert.equal(full[4].shortLabel, "Contracts & IP");

  const restricted = buildMobilePlatformTourSteps(["matters:read"]);
  assert.equal(restricted[3].shortLabel, "Statutes");
  assert.equal(restricted[3].target.kind, "destination");
  if (restricted[3].target.kind === "destination") {
    assert.equal(restricted[3].target.destination, "statutes");
  }
  assert.equal(restricted[4].shortLabel, "Contracts");
});
