import assert from "node:assert/strict";
import { test } from "node:test";
import { ContractError } from "./contracts.ts";
import {
  completeMfaStepUp,
  extractMfaStepUpPurpose,
  type MfaStepUpMethod,
} from "./mfa-step-up.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { MobileApiError, type MobileRequestInit } from "../network/http.ts";

test("extractMfaStepUpPurpose parses 403 MobileApiError and Error messages for Purpose slugs", () => {
  const cases: Array<[string, string]> = [
    ["Complete MFA step-up to continue. Purpose: legal_hold_change.", "legal_hold_change"],
    ["This action always requires a recent MFA step-up. Purpose: record_access_change.", "record_access_change"],
    ["Complete MFA step-up to continue. Purpose: billing_export.", "billing_export"],
    ["Complete MFA step-up to continue. Purpose: step_up.", "step_up"],
    ["Complete MFA step-up to continue. Purpose: role_capability_change.", "role_capability_change"],
    ["Complete MFA step-up to continue. Purpose: abc", "abc"],
  ];

  for (const [message, expected] of cases) {
    const apiErr = new MobileApiError(message, 403, "request_rejected");
    assert.equal(extractMfaStepUpPurpose(apiErr), expected);
    assert.equal(extractMfaStepUpPurpose(new Error(message)), expected);
  }

  // Matches explicit code/problemType fallback when no Purpose clause is embedded
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("MFA step-up required.", 403, "mfa_step_up_required"),
    ),
    "step_up",
  );
  assert.equal(
    extractMfaStepUpPurpose({
      status: 403,
      problemType: "mfa_step_up_required",
      message: "Step-up required",
    }),
    "step_up",
  );
  assert.equal(
    extractMfaStepUpPurpose({
      statusCode: 403,
      problem_type: "mfa_step_up_required",
      message: "Step-up required",
    }),
    "step_up",
  );

  // Explicit Purpose in message wins over generic mfa_step_up_required code
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError(
        "Complete MFA step-up to continue. Purpose: billing_export.",
        403,
        "mfa_step_up_required",
      ),
    ),
    "billing_export",
  );
});

test("extractMfaStepUpPurpose rejects non-403 statuses, malformed slugs, and non-error inputs", () => {
  // Non-403 MobileApiError must never trigger MFA step-up
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError(
        "Complete MFA step-up to continue. Purpose: legal_hold_change.",
        400,
        "mfa_step_up_required",
      ),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Forbidden", 401, "mfa_step_up_required"),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Regular 403 permission error.", 403, "request_rejected"),
    ),
    null,
  );

  // Invalid purpose slug shapes (too short, too long, uppercase, punctuation)
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Complete MFA step-up. Purpose: ab.", 403, "request_rejected"),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError(
        `Complete MFA step-up. Purpose: ${"a".repeat(81)}.`,
        403,
        "request_rejected",
      ),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Complete MFA step-up. Purpose: BAD_UPPER.", 403, "request_rejected"),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Complete MFA step-up. Purpose: legal-hold.", 403, "request_rejected"),
    ),
    null,
  );
  assert.equal(
    extractMfaStepUpPurpose(
      new MobileApiError("Complete MFA step-up. Purpose: ../escape.", 403, "request_rejected"),
    ),
    null,
  );

  // Non-object / null / primitive inputs
  assert.equal(extractMfaStepUpPurpose(null), null);
  assert.equal(extractMfaStepUpPurpose(undefined), null);
  assert.equal(extractMfaStepUpPurpose("Purpose: step_up."), null);
  assert.equal(extractMfaStepUpPurpose({}), null);
});

test("completeMfaStepUp sends validated POST /api/auth/mfa/step-up payload and decodes verified response", async () => {
  const seen: Array<{ path: string; init?: MobileRequestInit; body?: unknown }> = [];
  const request: AuthorizedRequest = async <T,>(
    path: string,
    init?: MobileRequestInit,
  ) => {
    seen.push({
      path,
      init,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return {
      status: "verified",
      expires_at: "2026-12-30T06:15:00+00:00",
    } as T;
  };

  const controller = new AbortController();
  const totpRes = await completeMfaStepUp(
    request,
    { code: "  123456  ", purpose: "legal_hold_change" },
    controller.signal,
  );
  assert.deepEqual(totpRes, {
    status: "verified",
    expires_at: "2026-12-30T06:15:00+00:00",
  });
  assert.equal(seen[0].path, "/api/auth/mfa/step-up");
  assert.equal(seen[0].init?.method, "POST");
  assert.equal(seen[0].init?.signal, controller.signal);
  assert.deepEqual(seen[0].body, {
    code: "123456",
    purpose: "legal_hold_change",
    method: "totp",
  });

  const recRes = await completeMfaStepUp(request, {
    code: "ABCD-EFGH-1234-5678",
    purpose: "role_capability_change",
    method: "recovery_code",
  });
  assert.equal(recRes.status, "verified");
  assert.deepEqual(seen[1].body, {
    code: "ABCD-EFGH-1234-5678",
    purpose: "role_capability_change",
    method: "recovery_code",
  });
});

test("completeMfaStepUp rejects invalid inputs before network and rejects malformed server payloads", async () => {
  let calls = 0;
  const neverCalled: AuthorizedRequest = async <T,>() => {
    calls += 1;
    return {} as T;
  };

  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "12345", purpose: "step_up" }),
    /6 and 32 characters/i,
  );
  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "1".repeat(33), purpose: "step_up" }),
    /6 and 32 characters/i,
  );
  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "   ", purpose: "step_up" }),
    /6 and 32 characters/i,
  );
  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "123456", purpose: "ab" }),
    /valid MFA step-up purpose/i,
  );
  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "123456", purpose: "a".repeat(81) }),
    /valid MFA step-up purpose/i,
  );
  await assert.rejects(
    () => completeMfaStepUp(neverCalled, { code: "123456", purpose: "INVALID" }),
    /valid MFA step-up purpose/i,
  );
  await assert.rejects(
    () =>
      completeMfaStepUp(neverCalled, {
        code: null as unknown as string,
        purpose: "step_up",
      }),
    /6 and 32 characters/i,
  );
  await assert.rejects(
    () =>
      completeMfaStepUp(neverCalled, {
        code: "123456",
        purpose: undefined as unknown as string,
      }),
    /valid MFA step-up purpose/i,
  );
  await assert.rejects(
    () =>
      completeMfaStepUp(neverCalled, {
        code: "123456",
        purpose: "step_up",
        method: "sms" as unknown as MfaStepUpMethod,
      }),
    /Unsupported MFA verification method/i,
  );
  assert.equal(calls, 0);

  // Malformed server responses throw ContractError
  for (const badResponse of [
    null,
    [],
    { status: "pending", expires_at: "2026-12-30T06:15:00Z" },
    { status: "verified", expires_at: "" },
    { status: "verified", expires_at: "   " },
    { status: "verified" },
  ]) {
    const badReq: AuthorizedRequest = async <T,>() => badResponse as T;
    await assert.rejects(
      () => completeMfaStepUp(badReq, { code: "123456", purpose: "step_up" }),
      ContractError,
    );
  }
});
