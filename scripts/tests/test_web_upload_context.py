"""Native gcloud upload discovery; no credentials, uploads or provider calls."""
from __future__ import annotations

import ast
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = "license-policy/reviewed-packages.json"
REVIEW = "docs/security/js-license-compliance-review-2026-10-12.md"
QR_MATERIALS = {
    "apps/web/public/third-party-notices/qrcode.react-4.2.0-ISC-LICENSE.txt",
    "apps/web/public/third-party-notices/qrcode.react-4.2.0-Nayuki-MIT-LICENSE.txt",
    "license-policy/upstream/qrcode.react_4.2.0/qrcodegen-LICENSE.txt",
}
NODE_MATERIALS = {
    "apps/web/public/third-party-notices/node-22.23.5-LICENSE.txt",
    "license-policy/upstream/node_22.23.5/LICENSE",
}
NEXT_MATERIALS = {
    "apps/web/public/third-party-notices/next-16.4.6-LICENSE.txt",
    "license-policy/upstream/next_16.4.6/LICENSE.md",
}
PICOMATCH_MATERIALS = {
    "apps/web/public/third-party-notices/picomatch-4.0.7-caseops.1-MIT-LICENSE.txt",
    "apps/web/public/third-party-notices/picomatch-4.0.7-caseops.1-BACKPORT-NOTICE.txt",
    "license-policy/upstream/picomatch_4.0.7-caseops.1/LICENSE",
    "license-policy/upstream/picomatch_4.0.7-caseops.1/CASEOPS-BACKPORT-NOTICE.txt",
    "license-policy/upstream/picomatch_4.0.7-caseops.1/upstream-package.json",
}
ARBORIST_MATERIALS = {
    "apps/web/public/third-party-notices/npm-arborist-9.9.3-ISC-LICENSE.txt",
    "license-policy/upstream/_npmcli_arborist_9.9.3/LICENSE.md",
    "license-policy/upstream/_npmcli_arborist_9.9.3/upstream-package.json",
}
MOBILE_MATCHER_MATERIALS = {
    "license-policy/upstream/glob_14.0.6/LICENSE.md",
    "license-policy/upstream/glob_14.0.6/upstream-package.json",
    "license-policy/upstream/minimatch_11.0.10/LICENSE.md",
    "license-policy/upstream/minimatch_11.0.10/upstream-package.json",
    "license-policy/upstream/nonrecursive-glob-match_1.1.0/LICENSE.md",
    "license-policy/upstream/nonrecursive-glob-match_1.1.0/upstream-package.json",
    "license-policy/upstream/brace-expansion_5.0.13/LICENSE",
    "license-policy/upstream/brace-expansion_5.0.13/upstream-package.json",
    "license-policy/upstream/brace-expansion_5.0.13/brace-expansion-5.0.13.tgz",
}
ROOT_SECURITY_MATERIALS = {
    "license-policy/upstream/vite_8.2.6/upstream-package.json",
    "license-policy/upstream/vite_8.2.6/LICENSE.md",
    "license-policy/upstream/rolldown_1.2.19/LICENSE",
    "license-policy/upstream/rolldown_1.2.19/THIRD-PARTY-LICENSE",
    "license-policy/upstream/rolldown_1.2.19/upstream-package.json",
    "license-policy/upstream/undici_7.30.2/lib/web/fetch/LICENSE",
    "license-policy/upstream/undici_7.30.2/LICENSE",
    "license-policy/upstream/undici_7.30.2/upstream-package.json",
    "apps/web/public/third-party-notices/vite-8.2.6-LICENSE.txt",
    "apps/web/public/third-party-notices/rolldown-1.2.19-LICENSE.txt",
    "apps/web/public/third-party-notices/rolldown-1.2.19-THIRD-PARTY-LICENSE.txt",
    "apps/web/public/third-party-notices/undici-7.30.2-FETCH-LICENSE.txt",
    "apps/web/public/third-party-notices/undici-7.30.2-LICENSE.txt",
}
NPM_TOOLING_INPUTS = {
    "scripts/mobile/npm-tooling.mjs", "scripts/mobile/npm-registry.mjs",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz",
}
PDF_ATTRIBUTION_INPUTS = {
    "apps/api/pyproject.toml", "apps/api/uv.lock",
    "apps/api/src/caseops_api/assets/pdf_fonts/OFL-Liberation.txt",
    "apps/api/src/caseops_api/assets/pdf_fonts/OFL-Noto.txt",
    "apps/api/vendor/pdf-fonts-20261104/SOURCE-AND-LICENSE.json",
    "apps/api/vendor/uharfbuzz-0.57.0/LICENSE",
    "apps/api/vendor/uharfbuzz-0.57.0/harfbuzz-COPYING",
}
PDF_PUBLIC_NOTICES = {
    "apps/web/public/third-party-notices/liberation-fonts-2.1.5-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-devanagari-2.002-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-2.008-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-gujarati-2.101-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-tamil-2.002-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-telugu-2.001-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-kannada-2.002-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-bengali-2.002-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-malayalam-2.101-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/noto-sans-gurmukhi-2.002-OFL-LICENSE.txt",
    "apps/web/public/third-party-notices/uharfbuzz-0.57.0-APACHE-LICENSE.txt",
    "apps/web/public/third-party-notices/harfbuzz-15.0.0-OldMIT-COPYING.txt",
}
BUILDER_INPUTS = {
    "package.json", "package-lock.json", "apps/web/Dockerfile", "apps/web/package.json",
    "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz",
    "apps/web/scripts/node-trust.cjs", "apps/web/scripts/node-trust-start.cjs",
    "tests/fixtures/statutes/structured-schedule-api.json",
    "tests/fixtures/node-default-tls-probe.cjs",
    "tests/fixtures/undici-loopback-redirect-probe.cjs",
    "tests/fixtures/node-local-tls-certificates.cjs",
    "tests/fixtures/contract-preview-probe.ts",
    "tests/e2e/ram-2026-11-11-bugs.spec.ts",
    "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts",
    "tests/e2e/drafting-formats20261115.spec.ts",
    "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts",
    *(f"tests/e2e/support/{name}.ts" for name in (
        "prod-failure-diagnostics", "bounded-network-evidence",
        "prod-api-response-evidence", "cost-controls",
        "public-release-identity", "ip-import-acknowledgements",
        "ip-portfolio-export-completion", "ip18-owned-view-cleanup", "run-id", "retained-assistant-evidence",
        "draft_pdf_oracle_20261111",
        "draft_pdf_production_policy_20261111",
        "bugs5_contract_reported_20261111",
        "draft_pdf_production_20261111", "draft_pdf_render_proof_20261111",
        "prod-diagnostic-test", "team-initial-read",
        "env", "ram-bugs4", "canonical-api-validators", "billing-pdf-proof",
        "external-journey-loaders", "ram-2026-12-02",
        "local-python-fixture", "local-python-file-fixture",
    )),
    *(f"tests/e2e/support/{name}.py" for name in (
        "draft_pdf_fixture_20261111", "ram_batch3_draft_fixture",
        "assistant_history_fixture", "seed_iplf037b",
    )),
    *NPM_TOOLING_INPUTS,
    *PDF_ATTRIBUTION_INPUTS,
}
SAFE_WEB_INPUTS = {"apps/web/app/page.tsx", "apps/web/public/fake-safe.txt"}
SIBLING_CANARIES = {
    "apps/mobile/vendor/picomatch-4.0.7-caseops.1/unlisted.txt",
    "apps/mobile/vendor/picomatch-4.0.7-caseops.1/private/canary.tgz",
    "apps/mobile/vendor/picomatch-4.0.7-caseops.1/upstream/picomatch-4.0.7.tgz",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/arborist-9.9.3.tgz",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/npm-11.12.1-caseops-security-20261028.tgz",
    "apps/api/.env", "apps/api/private-sibling.txt", "apps/api/src/private-sibling.txt",
    "apps/api/tests/private-sibling.txt", "apps/other-private/canary.txt",
    "apps/api/src/caseops_api/private-sibling.txt",
    "apps/api/src/caseops_api/assets/private-sibling.txt",
    "apps/api/src/caseops_api/assets/pdf_fonts/private-sibling.txt",
    "apps/api/src/caseops_api/assets/pdf_fonts/LiberationSans-Regular.ttf",
    "apps/api/vendor/private-sibling.txt",
    "apps/api/vendor/pdf-fonts-20261104/private-sibling.txt",
    "apps/api/vendor/pdf-fonts-20261104/liberation-fonts-ttf-2.1.5.tar.gz",
    "apps/api/vendor/uharfbuzz-0.57.0/private-sibling.txt",
    "apps/other-private/deep/canary.txt", "tests/auth/canary.json",
    "tests/auth/deep/state.json", "tests/e2e/.auth/fake-state.json",
    "tests/e2e/support/deep/unlisted-helper.ts", "tests/e2e/support/unlisted-helper.ts",
    "tests/e2e/unlisted.spec.ts", "tests/fixtures/statutes/deep/unlisted.json",
    "tests/fixtures/statutes/unlisted.json", "tests/fixtures/unlisted.json",
    "tests/other-private/canary.txt", "tests/unlisted.txt",
    "scripts/unlisted.txt", "scripts/other-private/canary.txt",
    "scripts/mobile/unlisted.mjs", "scripts/mobile/private/canary.txt",
    "apps/mobile/unlisted.txt", "apps/mobile/private/canary.txt",
    "apps/mobile/vendor/unlisted.txt", "apps/mobile/vendor/other/canary.tgz",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/unlisted.txt",
    "apps/mobile/vendor/npm-11.12.1-caseops-security/private/canary.tgz",
}


class NativeUploadTests(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory(prefix="caseops-native-upload-")
        self.addCleanup(storage.cleanup)
        self.directory = Path(storage.name)
        self.upload = self.directory / "upload"
        self.upload.mkdir()
        self.gcloud = shutil.which("gcloud")
        self.assertIsNotNone(self.gcloud, "Native SDK required; this gate must not silently skip")
        self.environment = {
            **os.environ,
            "CLOUDSDK_CONFIG": str(self.directory / "sdk-config"),
            "CLOUDSDK_CORE_DISABLE_USAGE_REPORTING": "true",
            "CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK": "true",
            "CLOUDSDK_GCLOUDIGNORE_ENABLED": "true",
        }
        self.case = self.id().rsplit(".", 1)[1]
        retained = os.environ.get("CASEOPS_WEB_UPLOAD_EVIDENCE")
        self.evidence = Path(retained) / self.case if retained else None
        if self.evidence:
            self.evidence.mkdir(parents=True, exist_ok=False)
        record = json.loads((ROOT / REGISTRY).read_text(encoding="utf-8"))
        self.required = {
            REGISTRY, REVIEW, *QR_MATERIALS, *NODE_MATERIALS, *NEXT_MATERIALS,
            *PICOMATCH_MATERIALS, *ARBORIST_MATERIALS, *MOBILE_MATCHER_MATERIALS, *ROOT_SECURITY_MATERIALS,
            *PDF_PUBLIC_NOTICES,
            *(value["path"] for entry in record["packages"] for value in entry["materials"]),
        }
        self.assertEqual(len(self.required), 113)

    def files(self, paths):
        for relative in paths:
            target = self.upload / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("FAKE upload fixture; not a secret or licensed program.\n")

    def discover(self, directory):
        before = hashlib.sha256((directory / ".gcloudignore").read_bytes()).hexdigest()
        command = [self.gcloud, "meta", "list-files-for-upload", str(directory)]
        result = subprocess.run(
            command, env=self.environment, capture_output=True, text=True,
            encoding="utf-8", timeout=60, check=False,
        )
        if self.evidence:
            (self.evidence / "stdout.txt").write_text(result.stdout, encoding="utf-8")
            (self.evidence / "stderr.txt").write_text(result.stderr, encoding="utf-8")
            (self.evidence / "receipt.json").write_text(json.dumps({
                "argv": command, "exit_code": result.returncode,
                "gcloudignore_sha256": before,
                "required_paths": sorted(self.required),
                "scope": "Local native upload inventory only; isolated unauthenticated SDK config",
            }, indent=2), encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        after = hashlib.sha256((directory / ".gcloudignore").read_bytes()).hexdigest()
        self.assertEqual(before, after)
        self.assertLessEqual(len(result.stdout.encode("utf-8")), 1024 * 1024)
        return {line.replace("\\", "/") for line in result.stdout.splitlines()}

    def test_actual_checkout_contains_every_operator_record(self):
        present = self.discover(ROOT)
        self.assertTrue(
            self.required <= present,
            f"Missing operator upload paths: {sorted(self.required - present)}",
        )
        operator = {name for name in present if name.startswith("license-policy/")}
        required_operator = {name for name in self.required if name.startswith("license-policy/")}
        self.assertEqual(operator, required_operator)
        self.assertEqual(len(operator), 81)
        self.assertTrue(
            BUILDER_INPUTS <= present,
            f"Missing builder inputs: {sorted(BUILDER_INPUTS - present)}",
        )

    def test_every_dockerfile_copy_file_is_a_declared_input(self):
        # A COPY source missing from these sets is never checked against the
        # gcloud upload, so a release build can lose it while CI stays green.
        sources = set()
        for line in (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8").splitlines():
            words = line.split()
            if not words or words[0] != "COPY" or any(w.startswith("--from=") for w in words):
                continue
            sources.update(
                w for w in words[1:-1] if not w.startswith("--") and (ROOT / w).is_file()
            )
        self.assertTrue(sources)
        missing = sources - BUILDER_INPUTS - self.required
        self.assertFalse(missing, f"Dockerfile COPY inputs not declared: {sorted(missing)}")

    def test_bounded_python_fixture_inputs_remain_finite_and_builder_only(self):
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(
            encoding="utf-8",
        ).split("FROM trusted-base AS runner", 1)
        for name in (
            "local-python-fixture.ts", "local-python-file-fixture.ts",
            "draft_pdf_fixture_20261111.py", "ram_batch3_draft_fixture.py",
            "assistant_history_fixture.py", "seed_iplf037b.py",
        ):
            with self.subTest(name=name):
                source = f"tests/e2e/support/{name}"
                self.assertIn(source, BUILDER_INPUTS)
                self.assertIn(f"COPY {source} /app/{source}", builder.splitlines())
                self.assertNotIn(source, runner)
                for ignore in (".dockerignore", ".gcloudignore"):
                    self.assertIn(f"!{source}", (ROOT / ignore).read_text(
                        encoding="utf-8",
                    ).splitlines())

    def test_colocated_retained_evidence_helper_has_explicit_builder_admission(self):
        helper = "tests/e2e/support/retained-assistant-evidence.ts"
        test_source = (ROOT / "apps/web/lib/retained-assistant-evidence.test.ts").read_text(
            encoding="utf-8",
        )
        self.assertIn('from "../../../tests/e2e/support/retained-assistant-evidence"', test_source)
        self.assertIn(helper, BUILDER_INPUTS)
        dockerfile = (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8")
        self.assertIn(f"COPY {helper} /app/{helper}", dockerfile.splitlines())
        for name in (".dockerignore", ".gcloudignore"):
            lines = (ROOT / name).read_text(encoding="utf-8").splitlines()
            self.assertIn(f"!{helper}", lines)

    def test_colocated_draft_pdf_oracle_has_explicit_builder_admission(self):
        dockerfile = (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8")
        runner = dockerfile.split("FROM trusted-base AS runner", 1)[1]
        for stem, unit in (
            ("draft_pdf_oracle_20261111", "DraftPdfOracle.test.ts"),
            ("draft_pdf_production_policy_20261111", "DraftPdfProductionPolicy.test.ts"),
        ):
            with self.subTest(helper=stem):
                helper = f"tests/e2e/support/{stem}.ts"
                source = (ROOT / "apps/web/components/drafting" / unit).read_text(
                    encoding="utf-8"
                )
                self.assertIn(f'from "../../../../tests/e2e/support/{stem}"', source)
                self.assertIn(helper, BUILDER_INPUTS)
                self.assertIn(f"COPY {helper} /app/{helper}", dockerfile.splitlines())
                self.assertNotIn(helper, runner)
                for name in (".dockerignore", ".gcloudignore"):
                    self.assertIn(
                        f"!{helper}", (ROOT / name).read_text(encoding="utf-8").splitlines()
                    )

    def test_contract_preview_receipt_unit_has_explicit_builder_admission(self):
        unit = (ROOT / "apps/web/components/document/ContractPreviewReceipt.test.ts").read_text(
            encoding="utf-8"
        )
        dockerfile = (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8")
        for stem in ("tests/e2e/support/bugs5_contract_reported_20261111", "tests/fixtures/contract-preview-probe"):
            with self.subTest(helper=stem):
                helper = stem + ".ts"
                self.assertIn(f'from "../../../../{stem}"', unit)
                self.assertIn(helper, BUILDER_INPUTS)
                self.assertIn(f"COPY {helper} /app/{helper}", dockerfile.splitlines())
                self.assertNotIn(helper, dockerfile.split("FROM trusted-base AS runner", 1)[1])
                self.assertIn(helper, (ROOT / "scripts/deploy-prod.sh").read_text(encoding="utf-8"))
                for name in (".dockerignore", ".gcloudignore"):
                    self.assertIn(f"!{helper}", (ROOT / name).read_text(encoding="utf-8").splitlines())

    def test_team_initial_read_fixture_has_finite_builder_and_dirty_admission(self):
        helper = "tests/e2e/support/team-initial-read.ts"
        unit = (ROOT / "apps/web/lib/team-initial-read-fixture.test.ts").read_text(encoding="utf-8")
        self.assertIn('from "../../../tests/e2e/support/team-initial-read"', unit)
        self.assertIn(helper, BUILDER_INPUTS)
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8").split(
            "FROM trusted-base AS runner", 1
        )
        self.assertIn(f"COPY {helper} /app/{helper}", builder.splitlines())
        self.assertNotIn(helper, runner)
        for name in (".dockerignore", ".gcloudignore"):
            self.assertIn(f"!{helper}", (ROOT / name).read_text(encoding="utf-8").splitlines())
        self.assertIn(f'  "{helper}" \\', (ROOT / "scripts/deploy-prod.sh").read_text(encoding="utf-8"))

    def test_original_draft_proof_unit_inputs_have_explicit_builder_admission(self):
        unit = (ROOT / "apps/web/lib/e2e-canonical-validator-loading.test.ts").read_text(
            encoding="utf-8"
        )
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(
            encoding="utf-8"
        ).split("FROM trusted-base AS runner", 1)
        self.assertIn("draft_pdf_production_20261111.ts", unit)
        journey = (ROOT / "tests/e2e/support/draft_pdf_production_20261111.ts").read_text(
            encoding="utf-8"
        )
        self.assertIn('from "./draft_pdf_render_proof_20261111"', journey)
        older = "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts"
        self.assertIn("ram-2026-10-22-drafting.prod.spec.ts", unit)
        self.assertIn(
            'from "./support/prod-diagnostic-test"', (ROOT / older).read_text(encoding="utf-8")
        )
        for source in (
            "tests/e2e/support/draft_pdf_production_20261111.ts",
            "tests/e2e/support/draft_pdf_render_proof_20261111.ts",
            older, "tests/e2e/support/prod-diagnostic-test.ts",
        ):
            with self.subTest(helper=source):
                self.assertIn(source, BUILDER_INPUTS)
                self.assertIn(f"COPY {source} /app/{source}", builder.splitlines())
                self.assertNotIn(source, runner)
                for ignore in (".dockerignore", ".gcloudignore"):
                    self.assertIn(
                        f"!{source}", (ROOT / ignore).read_text(encoding="utf-8").splitlines()
                    )

    def test_draft_proof_inputs_remain_in_the_finite_native_web_fingerprint(self):
        tree = ast.parse((ROOT / "scripts/mobile/local-bootstrap.py").read_text(encoding="utf-8"))
        declarations = [node for node in tree.body if isinstance(node, ast.Assign)
                        and any(isinstance(target, ast.Name) and target.id == "WEB_PATHS"
                                for target in node.targets)]
        self.assertEqual(len(declarations), 1)
        scopes = ast.literal_eval(declarations[0].value)
        for source in (
            "tests/e2e/support/draft_pdf_production_20261111.ts",
            "tests/e2e/support/draft_pdf_render_proof_20261111.ts",
            "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts",
            "tests/e2e/support/prod-diagnostic-test.ts",
        ):
            self.assertTrue(
                any(source == scope or source.startswith(scope + "/") for scope in scopes),
            )
        canary = "tests/e2e/unlisted.spec.ts"
        self.assertFalse(any(canary == scope or canary.startswith(scope + "/") for scope in scopes))

    def test_colocated_communications_ast_read_has_explicit_builder_admission(self):
        source = (ROOT / "apps/web/lib/communications-journey.test.ts").read_text(
            encoding="utf-8"
        )
        self.assertIn(
            'new URL("../../../tests/e2e/ram-2026-11-11-bugs.spec.ts", import.meta.url)',
            source,
        )
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(
            encoding="utf-8"
        ).split("FROM trusted-base AS runner", 1)
        for dependency in (
            "tests/e2e/ram-2026-11-11-bugs.spec.ts",
            "tests/e2e/support/env.ts",
            "tests/e2e/support/ram-bugs4.ts",
        ):
            with self.subTest(dependency=dependency):
                self.assertIn(dependency, BUILDER_INPUTS)
                self.assertIn(f"COPY {dependency} /app/{dependency}", builder.splitlines())
                self.assertNotIn(dependency, runner)
                for name in (".dockerignore", ".gcloudignore"):
                    self.assertIn(
                        f"!{dependency}", (ROOT / name).read_text(encoding="utf-8").splitlines()
                    )

    def test_conversation_pagination_ast_read_has_finite_builder_admission(self):
        unit = (ROOT / "apps/web/lib/assistant-pagination-fixture.test.ts").read_text(encoding="utf-8")
        self.assertTrue(unit.startswith("// @vitest-environment node\n"))
        self.assertIn(
            'new URL("../../../tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts", import.meta.url)',
            unit,
        )
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(encoding="utf-8").split(
            "FROM trusted-base AS runner", 1
        )
        for source in (
            "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts",
            "tests/e2e/support/billing-pdf-proof.ts",
            "tests/e2e/support/external-journey-loaders.ts",
            "tests/e2e/support/ram-2026-12-02.ts",
        ):
            with self.subTest(source=source):
                self.assertIn(source, BUILDER_INPUTS)
                self.assertIn(f"COPY {source} /app/{source}", builder.splitlines())
                self.assertNotIn(source, runner)
                self.assertIn(f'  "{source}" \\', (ROOT / "scripts/deploy-prod.sh").read_text(encoding="utf-8"))
                for name in (".dockerignore", ".gcloudignore"):
                    self.assertIn(f"!{source}", (ROOT / name).read_text(encoding="utf-8").splitlines())

    def test_canonical_validator_loader_remains_builder_only_with_finite_admission(self):
        helper = "tests/e2e/support/canonical-api-validators.ts"
        consumer = (ROOT / "tests/e2e/ram-2026-11-11-bugs.spec.ts").read_text(encoding="utf-8")
        self.assertIn('from "./support/canonical-api-validators"', consumer)
        self.assertIn(helper, BUILDER_INPUTS)
        builder, runner = (ROOT / "apps/web/Dockerfile").read_text(
            encoding="utf-8"
        ).split("FROM trusted-base AS runner", 1)
        self.assertIn(f"COPY {helper} /app/{helper}", builder.splitlines())
        self.assertNotIn(helper, runner)
        for name in (".dockerignore", ".gcloudignore"):
            self.assertIn(f"!{helper}", (ROOT / name).read_text(encoding="utf-8").splitlines())

        journey = "tests/e2e/drafting-formats20261115.spec.ts"
        unit = (ROOT / "apps/web/lib/e2e-canonical-validator-loading.test.ts").read_text(
            encoding="utf-8"
        )
        self.assertIn(f'new URL("../../../{journey}", import.meta.url)', unit)
        self.assertIn(journey, BUILDER_INPUTS)
        self.assertIn(f"COPY {journey} /app/{journey}", builder.splitlines())
        self.assertNotIn(journey, runner)
        for name in (".dockerignore", ".gcloudignore"):
            self.assertIn(f"!{journey}", (ROOT / name).read_text(encoding="utf-8").splitlines())

    def test_real_traversal_includes_records_and_excludes_secret_canaries(self):
        forbidden = {
            "license-policy/.env", "license-policy/unreviewed.txt",
            "license-policy/unreviewed/secret.txt", "license-policy/upstream/fake/.env",
            "license-policy/history/nodemailer_10.0.13/upstream-package.json",
            "license-policy/history/nodemailer_10.2.1/upstream-package.json",
            "license-policy/upstream/fake/.git/config", "apps/web/.env.local",
            "apps/web/.env.production", "apps/web/.env.test", "apps/web/.env.staging",
            "apps/web/node_modules/fake/package.json", "apps/web/.next/server.js",
            ".git/config", "docs/private-source.txt", "outputs/private.txt",
            "docs/security/private-source.txt", "docs/security/private/source.txt",
            "docs/marketing/private.txt",
        }
        self.files(self.required | BUILDER_INPUTS | SAFE_WEB_INPUTS | forbidden | SIBLING_CANARIES)
        example = "apps/web/.env.local.example"
        self.files({example})
        (self.upload / ".gcloudignore").write_bytes((ROOT / ".gcloudignore").read_bytes())
        present = self.discover(self.upload)
        self.assertEqual(present, self.required | BUILDER_INPUTS | SAFE_WEB_INPUTS | {example})

    def test_double_star_parent_pruning_is_a_positive_negative_control(self):
        self.files(self.required)
        original = (ROOT / ".gcloudignore").read_text()
        changed = original.replace("license-policy/*\n", "license-policy/**\n")
        self.assertNotEqual(
            original, changed, "Current rule must not retain the broken parent glob",
        )
        (self.upload / ".gcloudignore").write_text(changed)
        present = self.discover(self.upload)
        self.assertIn(REVIEW, present)
        public = {name for name in self.required if name.startswith("apps/web/public/")}
        self.assertLessEqual(public, present)
        self.assertNotIn(REGISTRY, present)
        self.assertFalse(any(name.startswith("license-policy/") for name in present))

    def test_docker_context_retains_records_but_excludes_environment_variants(self):
        forbidden = {
            "apps/web/.env", "apps/web/.env.local", "apps/web/.env.production",
            "apps/web/.env.staging", "apps/web/.env.test", "apps/web/.env.production.local",
            "apps/web/node_modules/fake/package.json", "apps/web/.next/server.js",
            "license-policy/.env", "license-policy/unreviewed.txt",
            "license-policy/upstream/fake/.env", "license-policy/upstream/fake/.git/config",
            ".git/config", "docs/private-source.txt", "outputs/private.txt",
            "docs/security/private-source.txt", "docs/security/private/source.txt",
            "docs/marketing/private.txt",
        }
        example = "apps/web/.env.local.example"
        safe = self.required | BUILDER_INPUTS | SAFE_WEB_INPUTS | {example}
        self.files(safe | forbidden | SIBLING_CANARIES)
        present = self.docker_context((ROOT / ".dockerignore").read_bytes())
        self.assertEqual(present, {f"context/{name}" for name in safe})

    def test_docker_parent_resets_exclude_each_reincluded_sibling(self):
        safe = self.required | BUILDER_INPUTS | SAFE_WEB_INPUTS | {"apps/web/.env.local.example"}
        self.files(safe | SIBLING_CANARIES)
        original = (ROOT / ".dockerignore").read_text(encoding="utf-8")
        controls = {
            "apps/**": {
                name for name in SIBLING_CANARIES if name.startswith("apps/other-private/")
            },
            "apps/api/**": {
                "apps/api/.env", "apps/api/private-sibling.txt",
                "apps/api/tests/private-sibling.txt",
            },
            "apps/api/src/**": {"apps/api/src/private-sibling.txt"},
            "apps/api/src/caseops_api/**": {"apps/api/src/caseops_api/private-sibling.txt"},
            "apps/api/src/caseops_api/assets/**": {
                "apps/api/src/caseops_api/assets/private-sibling.txt",
            },
            "apps/api/src/caseops_api/assets/pdf_fonts/**": {
                "apps/api/src/caseops_api/assets/pdf_fonts/private-sibling.txt",
                "apps/api/src/caseops_api/assets/pdf_fonts/LiberationSans-Regular.ttf",
            },
            "apps/api/vendor/**": {"apps/api/vendor/private-sibling.txt"},
            "apps/api/vendor/pdf-fonts-20261104/**": {
                "apps/api/vendor/pdf-fonts-20261104/private-sibling.txt",
                "apps/api/vendor/pdf-fonts-20261104/liberation-fonts-ttf-2.1.5.tar.gz",
            },
            "apps/api/vendor/uharfbuzz-0.57.0/**": {
                "apps/api/vendor/uharfbuzz-0.57.0/private-sibling.txt",
            },
            "apps/mobile/**": {"apps/mobile/unlisted.txt", "apps/mobile/private/canary.txt"},
            "apps/mobile/vendor/**": {
                "apps/mobile/vendor/unlisted.txt", "apps/mobile/vendor/other/canary.tgz",
            },
            "apps/mobile/vendor/npm-11.12.1-caseops-security/**": {
                "apps/mobile/vendor/npm-11.12.1-caseops-security/unlisted.txt",
                "apps/mobile/vendor/npm-11.12.1-caseops-security/private/canary.tgz",
                "apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/npm-11.12.1-caseops-security-20261028.tgz",
                "apps/mobile/vendor/npm-11.12.1-caseops-security/upstream/arborist-9.9.3.tgz",
            },
            "apps/mobile/vendor/picomatch-4.0.7-caseops.1/**": {
                "apps/mobile/vendor/picomatch-4.0.7-caseops.1/unlisted.txt",
                "apps/mobile/vendor/picomatch-4.0.7-caseops.1/private/canary.tgz",
                "apps/mobile/vendor/picomatch-4.0.7-caseops.1/upstream/picomatch-4.0.7.tgz",
            },
            "scripts/**": {"scripts/unlisted.txt", "scripts/other-private/canary.txt"},
            "scripts/mobile/**": {
                "scripts/mobile/unlisted.mjs", "scripts/mobile/private/canary.txt",
            },
            "tests/**": {
                "tests/auth/canary.json", "tests/auth/deep/state.json",
                "tests/other-private/canary.txt", "tests/unlisted.txt",
            },
            "tests/fixtures/**": {"tests/fixtures/unlisted.json"},
            "tests/fixtures/statutes/**": {
                "tests/fixtures/statutes/unlisted.json",
                "tests/fixtures/statutes/deep/unlisted.json",
            },
            "tests/e2e/**": {"tests/e2e/.auth/fake-state.json", "tests/e2e/unlisted.spec.ts"},
            "tests/e2e/support/**": {
                "tests/e2e/support/unlisted-helper.ts", "tests/e2e/support/deep/unlisted-helper.ts",
            },
        }
        self.assertEqual(set().union(*controls.values()), SIBLING_CANARIES)
        for index, (rule, leaked) in enumerate(controls.items()):
            with self.subTest(rule=rule):
                self.assertEqual(original.splitlines().count(rule), 1)
                changed = original.replace(f"{rule}\n", "")
                present = self.docker_context(changed.encode("utf-8"), suffix=str(index))
                self.assertEqual(present, {f"context/{name}" for name in safe | leaked})

    def docker_context(self, contents, *, suffix="positive"):
        docker = shutil.which("docker")
        self.assertIsNotNone(docker, "Native Docker required; context gate must not skip")
        ignore = self.upload / ".dockerignore"
        ignore.write_bytes(contents)
        before = hashlib.sha256(ignore.read_bytes()).hexdigest()
        dockerfile = self.directory / "fixture.Dockerfile"
        dockerfile.write_text("FROM scratch\nCOPY . /context/\n", encoding="utf-8")
        archive = self.directory / f"context-{suffix}.tar"
        command = [
            docker, "build", "--network", "none", "--file", str(dockerfile),
            "--output", f"type=tar,dest={archive}", str(self.upload),
        ]
        result = subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8", timeout=60, check=False,
        )
        if self.evidence:
            retained = self.evidence / suffix
            retained.mkdir(exist_ok=False)
            (retained / "dockerignore.txt").write_bytes(contents)
            (retained / "stdout.txt").write_text(result.stdout, encoding="utf-8")
            (retained / "stderr.txt").write_text(result.stderr, encoding="utf-8")
            (retained / "receipt.json").write_text(json.dumps({
                "argv": command, "exit_code": result.returncode,
                "dockerignore_sha256": before,
                "scope": (
                    "Native scratch context export only; "
                    "no RUN, registry pull, image or container"
                ),
            }, indent=2), encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(before, hashlib.sha256(ignore.read_bytes()).hexdigest())
        self.assertLessEqual(archive.stat().st_size, 16 * 1024 * 1024)
        if self.evidence:
            shutil.copyfile(archive, retained / "context.tar")
        with tarfile.open(archive) as exported:
            members = exported.getmembers()
            self.assertLessEqual(len(members), 256)
            self.assertTrue(all(member.isdir() or member.isfile() for member in members))
            present = {member.name for member in members if member.isfile()}
        return present


if __name__ == "__main__":
    unittest.main()
