# CaseOps web container — Next.js 15, multi-stage build for slim
# production image. Runs `next start` in production mode (NOT
# `next dev`); Cloud Run injects PORT.
#
# Build context is the repository root so the immutable workspace lockfile is
# available. Root .dockerignore/.gcloudignore files admit only package metadata
# and apps/web plus the explicit builder-only unit fixture dependency closure.

# Keep the pinned Node root set except the compromised emSign ECC G3 root.
# This store also applies to npm/build processes, before any package download.
FROM node:22.23.5-alpine AS trusted-base
COPY apps/web/scripts/node-trust.cjs apps/web/scripts/node-trust-start.cjs /opt/caseops/trust/
RUN node /opt/caseops/trust/node-trust.cjs --generate \
  && chmod 0444 /opt/caseops/trust/*.cjs \
  && chmod 0555 /opt/caseops/trust
ENV NODE_OPTIONS=--use-openssl-ca \
    SSL_CERT_FILE=/opt/caseops/trust/ca-bundle.pem \
    SSL_CERT_DIR=/opt/caseops/trust/empty

# The runtime needs Node, not the upstream image's unused global package managers.
# Keep the exact tool roots and launcher list finite; local application deps stay.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v1.22.22 \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && node -e 'const fs=require("node:fs"); for(const p of ["/usr/local/lib/node_modules/npm","/usr/local/lib/node_modules/corepack","/opt/yarn-v1.22.22","/usr/local/bin/npm","/usr/local/bin/npx","/usr/local/bin/corepack","/usr/local/bin/yarn","/usr/local/bin/yarnpkg"]) if(fs.lstatSync(p,{throwIfNoEntry:false})!==undefined) throw Error("UNUSED_GLOBAL_TOOL_REMAINS");'

# Build tools never enter the runner's ancestry. The helper checks the exact
# healthy CLI archive and sends registry requests through its marked transport.
FROM trusted-base AS builder-tooling
COPY scripts/mobile/npm-tooling.mjs scripts/mobile/npm-registry.mjs /opt/caseops/scripts/mobile/
COPY apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz /opt/caseops/apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz
ENV npm_config_update_notifier=false
RUN test "$(node /opt/caseops/scripts/mobile/npm-tooling.mjs --version)" = "11.12.1"

# ---- deps ---------------------------------------------------------
FROM builder-tooling AS deps
WORKDIR /app

# Installing *all* deps (including dev) is intentional here: tailwind,
# postcss, typescript, and next's build plugins are in devDependencies
# but are REQUIRED by the builder stage below. The final runtime
# stage copies a separately pruned dependency tree.
COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz /app/apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz
RUN node /opt/caseops/scripts/mobile/npm-tooling.mjs ci --no-audit --no-fund

FROM deps AS prod-deps
RUN node /opt/caseops/scripts/mobile/npm-tooling.mjs prune --omit=dev --no-audit --no-fund

# ---- builder ------------------------------------------------------
FROM deps AS builder
WORKDIR /app/apps/web

ENV NEXT_TELEMETRY_DISABLED=1

# Next.js inlines NEXT_PUBLIC_* env vars at BUILD time. The Cloud Run
# runtime env never gets to override them — so we set them here via
# build args. Defaults target the custom domain; Cloud Build passes
# the current .run.app URLs via --substitutions during a first-boot
# deploy before the domain mapping is live.
ARG NEXT_PUBLIC_API_BASE_URL=https://api.caseops.ai
ARG NEXT_PUBLIC_APP_URL=https://caseops.ai
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL

COPY apps/web ./
# One colocated page test imports this canonical fixture during Next's type
# check. Keep it in the builder context only; the runner copies no test files.
COPY tests/fixtures/statutes/structured-schedule-api.json /app/tests/fixtures/statutes/structured-schedule-api.json
COPY tests/fixtures/node-default-tls-probe.cjs /app/tests/fixtures/node-default-tls-probe.cjs
COPY tests/fixtures/undici-loopback-redirect-probe.cjs /app/tests/fixtures/undici-loopback-redirect-probe.cjs
COPY tests/fixtures/node-local-tls-certificates.cjs /app/tests/fixtures/node-local-tls-certificates.cjs
COPY tests/fixtures/contract-preview-probe.ts /app/tests/fixtures/contract-preview-probe.ts
# Colocated diagnostic units require their direct and transitive support imports.
# Admit this explicit closure in both root ignore files; keep it out of the runner.
COPY tests/e2e/support/prod-failure-diagnostics.ts /app/tests/e2e/support/prod-failure-diagnostics.ts
COPY tests/e2e/support/bounded-network-evidence.ts /app/tests/e2e/support/bounded-network-evidence.ts
COPY tests/e2e/support/prod-api-response-evidence.ts /app/tests/e2e/support/prod-api-response-evidence.ts
COPY tests/e2e/support/cost-controls.ts /app/tests/e2e/support/cost-controls.ts
COPY tests/e2e/support/public-release-identity.ts /app/tests/e2e/support/public-release-identity.ts
COPY tests/e2e/support/ip-import-acknowledgements.ts /app/tests/e2e/support/ip-import-acknowledgements.ts
COPY tests/e2e/support/ip-portfolio-export-completion.ts /app/tests/e2e/support/ip-portfolio-export-completion.ts
COPY tests/e2e/support/ip18-owned-view-cleanup.ts /app/tests/e2e/support/ip18-owned-view-cleanup.ts
# The communications contract unit parses its dated journey as an AST input.
# Retain that source and its exact transitive imports in the builder only.
COPY tests/e2e/ram-2026-11-11-bugs.spec.ts /app/tests/e2e/ram-2026-11-11-bugs.spec.ts
COPY tests/e2e/drafting-formats20261115.spec.ts /app/tests/e2e/drafting-formats20261115.spec.ts
COPY tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts /app/tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts
COPY tests/e2e/support/billing-pdf-proof.ts /app/tests/e2e/support/billing-pdf-proof.ts
COPY tests/e2e/support/external-journey-loaders.ts /app/tests/e2e/support/external-journey-loaders.ts
COPY tests/e2e/support/ram-2026-12-02.ts /app/tests/e2e/support/ram-2026-12-02.ts
COPY tests/e2e/support/env.ts /app/tests/e2e/support/env.ts
COPY tests/e2e/support/ram-bugs4.ts /app/tests/e2e/support/ram-bugs4.ts
COPY tests/e2e/support/canonical-api-validators.ts /app/tests/e2e/support/canonical-api-validators.ts
COPY tests/e2e/support/local-python-fixture.ts /app/tests/e2e/support/local-python-fixture.ts
COPY tests/e2e/support/local-python-file-fixture.ts /app/tests/e2e/support/local-python-file-fixture.ts
COPY tests/e2e/support/draft_pdf_fixture_20261111.py /app/tests/e2e/support/draft_pdf_fixture_20261111.py
COPY tests/e2e/support/ram_batch3_draft_fixture.py /app/tests/e2e/support/ram_batch3_draft_fixture.py
COPY tests/e2e/support/assistant_history_fixture.py /app/tests/e2e/support/assistant_history_fixture.py
COPY tests/e2e/support/seed_iplf037b.py /app/tests/e2e/support/seed_iplf037b.py
# Colocated licence units read this finite API attribution/declaration closure.
# These inputs are builder-only; no API code, fonts or vendor archives enter runner.
COPY apps/api/pyproject.toml apps/api/uv.lock /app/apps/api/
COPY apps/api/src/caseops_api/assets/pdf_fonts/OFL-Liberation.txt apps/api/src/caseops_api/assets/pdf_fonts/OFL-Noto.txt /app/apps/api/src/caseops_api/assets/pdf_fonts/
COPY apps/api/vendor/pdf-fonts-20261104/SOURCE-AND-LICENSE.json /app/apps/api/vendor/pdf-fonts-20261104/
COPY apps/api/vendor/uharfbuzz-0.57.0/LICENSE apps/api/vendor/uharfbuzz-0.57.0/harfbuzz-COPYING /app/apps/api/vendor/uharfbuzz-0.57.0/
COPY tests/e2e/support/run-id.ts /app/tests/e2e/support/run-id.ts
COPY tests/e2e/support/retained-assistant-evidence.ts /app/tests/e2e/support/retained-assistant-evidence.ts
COPY tests/e2e/support/draft_pdf_oracle_20261111.ts /app/tests/e2e/support/draft_pdf_oracle_20261111.ts
COPY tests/e2e/support/draft_pdf_production_policy_20261111.ts /app/tests/e2e/support/draft_pdf_production_policy_20261111.ts
COPY tests/e2e/support/bugs5_contract_reported_20261111.ts /app/tests/e2e/support/bugs5_contract_reported_20261111.ts
COPY tests/e2e/support/draft_pdf_production_20261111.ts /app/tests/e2e/support/draft_pdf_production_20261111.ts
COPY tests/e2e/support/draft_pdf_render_proof_20261111.ts /app/tests/e2e/support/draft_pdf_render_proof_20261111.ts
COPY tests/e2e/ram-2026-10-22-drafting.prod.spec.ts /app/tests/e2e/ram-2026-10-22-drafting.prod.spec.ts
COPY tests/e2e/support/prod-diagnostic-test.ts /app/tests/e2e/support/prod-diagnostic-test.ts
COPY tests/e2e/support/team-initial-read.ts /app/tests/e2e/support/team-initial-read.ts

RUN node /opt/caseops/scripts/mobile/npm-tooling.mjs run build
RUN rm -rf /app/apps/web/.next/cache

# ---- runner -------------------------------------------------------
FROM trusted-base AS runner
WORKDIR /app/apps/web

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000

# Drop root for the running container.
RUN addgroup -g 1001 -S nodejs \
  && adduser -S nextjs -u 1001

# Next.js standalone output (when configured) drops a self-contained
# server. We're not on standalone yet — copy the full build + node_
# modules. Switch to standalone in `next.config.js` later for a
# smaller image.
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next ./.next
# Keep distributed font and JavaScript copyright/licence notices reachable.
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./public
# The public native-link input stays root-owned; deploy-prod.sh points the
# runtime at native-links/production.json only when that file is committed.
COPY --from=builder /app/apps/web/native-links ./native-links
# Cloud Build preserves restrictive checkout modes. Give the runtime read
# access without letting it write or replace the committed configuration.
RUN chmod 0555 ./native-links \
  && if [ -e ./native-links/production.json ] || [ -L ./native-links/production.json ]; then \
       test -f ./native-links/production.json && test ! -L ./native-links/production.json \
         && chmod 0444 ./native-links/production.json; \
     fi
# Operator compliance materials are deliberately outside every public asset root.
COPY --chown=nextjs:nodejs license-policy/reviewed-packages.json /app/third-party-compliance/license-policy/reviewed-packages.json
COPY --chown=nextjs:nodejs license-policy/upstream/ /app/third-party-compliance/license-policy/upstream/
COPY --chown=nextjs:nodejs docs/security/js-license-compliance-review-2026-10-12.md /app/third-party-compliance/docs/security/js-license-compliance-review-2026-10-12.md
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public/third-party-notices /app/third-party-compliance/apps/web/public/third-party-notices
COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules /app/node_modules
COPY --from=prod-deps --chown=nextjs:nodejs /app/apps/web/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/package.json ./package.json

ARG CASEOPS_RELEASE_SHA=unavailable
LABEL org.opencontainers.image.revision=$CASEOPS_RELEASE_SHA

USER nextjs
RUN test -x ./native-links && test ! -w ./native-links \
  && if [ -e ./native-links/production.json ]; then \
       test -r ./native-links/production.json && test ! -w ./native-links/production.json; \
     fi

CMD ["sh", "-c", "exec node --use-openssl-ca --require /opt/caseops/trust/node-trust-start.cjs /app/node_modules/next/dist/bin/next start -p ${PORT}"]
