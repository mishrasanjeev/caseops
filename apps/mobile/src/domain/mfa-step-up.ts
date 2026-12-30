import { ContractError, object, string } from "./contracts.ts";
import { errorStatus, type AuthorizedRequest } from "./repository.ts";

export type MfaStepUpMethod = "totp" | "recovery_code";

export type MfaStepUpInput = {
  code: string;
  purpose: string;
  method?: MfaStepUpMethod;
};

export type MfaStepUpResult = {
  status: "verified";
  expires_at: string;
};

const PURPOSE_SLUG_RE = /^[a-z0-9_]{3,80}$/;
const PURPOSE_MESSAGE_RE = /\bPurpose:\s*([^\s.]+)(?:\.(?:\s|$)|$)/;
const VALID_METHODS = new Set<MfaStepUpMethod>(["totp", "recovery_code"]);

function isValidPurposeSlug(value: string): boolean {
  return PURPOSE_SLUG_RE.test(value);
}

/**
 * Inspects an API or Error failure for an MFA step-up requirement and returns
 * the validated purpose slug (`[a-z0-9_]{3,80}`) when present, or `null`.
 */
export function extractMfaStepUpPurpose(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;

  const status = errorStatus(error);
  if (status !== null && status !== 403) return null;

  const record = error as Record<string, unknown>;
  const code = typeof record.code === "string" ? record.code.trim() : "";
  const problemType =
    typeof record.problemType === "string"
      ? record.problemType.trim()
      : typeof record.problem_type === "string"
        ? record.problem_type.trim()
        : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof record.message === "string"
        ? record.message
        : "";

  const purposeMatch = PURPOSE_MESSAGE_RE.exec(message);
  if (purposeMatch) {
    const candidate = purposeMatch[1];
    if (isValidPurposeSlug(candidate)) {
      return candidate;
    }
    return null;
  }

  if (code === "mfa_step_up_required" || problemType === "mfa_step_up_required") {
    return "step_up";
  }

  return null;
}

/**
 * Completes an MFA step-up challenge via `POST /api/auth/mfa/step-up` using
 * either a TOTP verification code or a single-use recovery code.
 */
export async function completeMfaStepUp(
  request: AuthorizedRequest,
  input: MfaStepUpInput,
  signal?: AbortSignal,
): Promise<MfaStepUpResult> {
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (code.length < 6 || code.length > 32) {
    throw new Error("Enter a verification code between 6 and 32 characters.");
  }

  const purpose = typeof input.purpose === "string" ? input.purpose.trim() : "";
  if (!isValidPurposeSlug(purpose)) {
    throw new Error("A valid MFA step-up purpose is required.");
  }

  const method: MfaStepUpMethod = input.method ?? "totp";
  if (!VALID_METHODS.has(method)) {
    throw new Error("Unsupported MFA verification method.");
  }

  const raw = await request<unknown>("/api/auth/mfa/step-up", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, purpose, method }),
    signal,
  });

  const row = object(raw, "MFA step-up");
  if (row.status !== "verified") {
    throw new ContractError("MFA step-up status");
  }
  const expiresAt = string(row.expires_at, "MFA step-up expiry", 64).trim();
  if (!expiresAt) {
    throw new ContractError("MFA step-up expiry");
  }

  return {
    status: "verified",
    expires_at: expiresAt,
  };
}
