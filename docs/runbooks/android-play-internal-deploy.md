# Android Google Play Internal-Track Release Pipeline (`deploy-mobile-android-play.yml`)

CaseOps Android releases to Google Play's **internal testing** track (as well as `alpha` / `beta`) run [scripts/deploy-mobile-android-play.py](../../scripts/deploy-mobile-android-play.py) either from GitHub Actions ([.github/workflows/deploy-mobile-android-play.yml](../../.github/workflows/deploy-mobile-android-play.yml)) or locally on an authorized Linux/macOS host with the Android SDK and Play upload credentials.

> Note: This pipeline sits alongside — and leaves completely unchanged — the offline/macOS guarded local packaging contract in [scripts/mobile/run-store-packaging.mjs](../../scripts/mobile/run-store-packaging.mjs).

## Security & Verification Model

1. **Manual exact-SHA dispatch only:** `deploy-mobile-android-play.yml` only triggers on `workflow_dispatch` and requires an exact 40-character lowercase `expected_sha` matching `HEAD` and `origin/main` on `refs/heads/main`.
2. **Serialized, cache-free builds:** `concurrency: { group: deploy-mobile-android-play, cancel-in-progress: false }` prevents concurrent `versionCode` / Play edit races, and `cache-mode: none` disables GitHub Actions caches.
3. **Immutable public descriptors:** The build consumes the exact committed bytes of:
   - [apps/web/native-links/production.json](../../apps/web/native-links/production.json) (`packageName: ai.caseops.mobile`, HTTPS callback `https://caseops.ai/native/oauth/callback`, allowed signing cert SHA-256 list)
   - [apps/mobile/release/privacy-policy.production.json](../../apps/mobile/release/privacy-policy.production.json) (bound to `production.json` SHA-256 and live `https://caseops.ai/privacy`, version `2026-11-23`)
4. **Private ephemeral secret handling:** Keystore bytes and the service-account PEM private key are materialized only inside a `0o700` temporary directory outside the repository (`0o600` files), passed to Gradle/jarsigner strictly via environment variables (never CLI args or committed files), and overwritten + deleted in `finally`.
5. **Live monotonicity & strict pre-upload AAB postflight:**
   - Queries Google Play Android Publisher API v3 before building to read the actual highest existing `versionCode` across all bundles and tracks; refuses any non-monotonic `versionCode`.
   - Verifies bounded ZIP structure, **64-bit ELF 16 KB page alignment** for every `.so` library, `jarsigner -verify -strict`, single-signer certificate match via [scripts/mobile/StoreJarVerifier.java](../../scripts/mobile/StoreJarVerifier.java), and merged release `AndroidManifest.xml` security flags (`debuggable=false`, `allowBackup=false`, `usesCleartextTraffic=false`, privacy-policy metadata, HTTPS App Link filter, and absence of blocked permissions such as `AD_ID` and `READ_MEDIA_*`).
6. **Post-commit readback verification:** After uploading and committing to the target track (default `internal`), the script checks Play's returned bundle SHA-256 against the local AAB SHA-256 and opens a fresh read-only edit to verify the new `versionCode` is served on the target track.

## One-Time GitHub Actions Secrets Setup

Add these 4 repository secrets in **Settings → Secrets and variables → Actions** (or via `gh secret set`):

- `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` — Google Play Console service-account JSON key with *Release to testing tracks* permission on `ai.caseops.mobile`
- `PLAY_UPLOAD_KEYSTORE_BASE64` — Base64-encoded JKS upload keystore (`alias: caseops-upload`, cert SHA-256 listed in `apps/web/native-links/production.json`)
- `PLAY_UPLOAD_STORE_PASSWORD` — Upload keystore password
- `PLAY_UPLOAD_KEY_PASSWORD` — Upload key password

## Triggering an Internal-Track Release

### Via GitHub Actions

```bash
MAIN_SHA="$(git rev-parse origin/main)"
gh workflow run deploy-mobile-android-play.yml \
  --repo mishrasanjeev/caseops \
  --ref main \
  -f "expected_sha=${MAIN_SHA}" \
  -f "version_name=1.7.0" \
  -f "version_code=auto" \
  -f "track=internal"
```

Pass `-f dry_run=true` to build and run the full signed-AAB postflight without uploading to Google Play.

### Locally (with the 4 environment variables exported)

```bash
MAIN_SHA="$(git rev-parse HEAD)"
python3 scripts/deploy-mobile-android-play.py \
  --expected-sha "${MAIN_SHA}" \
  --version-name "1.7.0" \
  --version-code auto \
  --track internal \
  --receipt-out /tmp/caseops-android-play-receipt.json
```
