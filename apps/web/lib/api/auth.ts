// Narrow auth-only API module.
//
// Extracted from the monolithic ``lib/api/endpoints.ts`` so the
// ``/sign-in`` + ``/new-workspace`` pages do not pull the whole
// 1,250-line endpoints file into their bundle.
//
// This file is also **zod-free on purpose**: importing the zod
// schemas from ``./schemas`` would re-introduce the entire 60-schema
// graph + zod's runtime (~30 kB min+gz) for nothing — a successful
// response from our own ``/api/auth/login`` has a known shape, and
// any mismatch is a backend contract bug that a zod check can only
// mask. Types come from ``./schema-types`` which is declaration-only
// and compiles to zero JS.
import { apiRequest } from "./client";
import type { AuthContext, AuthSession } from "./schema-types";

export async function signIn(input: {
  email: string;
  password: string;
  companySlug: string;
}): Promise<AuthSession> {
  return apiRequest<AuthSession>("/api/auth/login", {
    method: "POST",
    body: {
      email: input.email,
      password: input.password,
      company_slug: input.companySlug,
    },
    token: null,
  });
}

export type WorkspaceOtpSendResponse = {
  challenge_id: string;
  email: string;
  expires_in_seconds: number;
  resend_after_seconds: number;
  delivered: boolean;
  debug_otp?: string | null;
};

export type WorkspaceOtpVerifyResponse = {
  challenge_id: string;
  verified: boolean;
  verified_at: string;
};

export async function sendWorkspaceOtp(input: {
  companyName: string;
  companySlug: string;
  companyType: "law_firm" | "corporate_legal" | "solo";
  ownerFullName: string;
  ownerEmail: string;
}): Promise<WorkspaceOtpSendResponse> {
  return apiRequest<WorkspaceOtpSendResponse>("/api/billing/trials/otp/send", {
    method: "POST",
    body: {
      company_name: input.companyName,
      company_slug: input.companySlug,
      company_type: input.companyType,
      owner_full_name: input.ownerFullName,
      owner_email: input.ownerEmail,
    },
    token: null,
  });
}

export async function verifyWorkspaceOtp(input: {
  challengeId: string;
  email: string;
  otpCode: string;
}): Promise<WorkspaceOtpVerifyResponse> {
  return apiRequest<WorkspaceOtpVerifyResponse>("/api/billing/trials/otp/verify", {
    method: "POST",
    body: {
      challenge_id: input.challengeId,
      email: input.email,
      otp_code: input.otpCode,
    },
    token: null,
  });
}

/**
 * Self-serve sign-up: creates the workspace and starts its 14-day trial.
 * The API issues session cookies exactly as /api/bootstrap/company does.
 */
export async function startTrialWorkspace(input: {
  companyName: string;
  companySlug: string;
  companyType: "law_firm" | "corporate_legal" | "solo";
  ownerFullName: string;
  ownerEmail: string;
  ownerPassword: string;
  otpChallengeId?: string;
  otpCode?: string;
}): Promise<{ session: AuthSession; trialEnd: string | null }> {
  const data = await apiRequest<{ auth: AuthSession; trial_end: string | null }>(
    "/api/billing/trials",
    {
      method: "POST",
      body: {
        company_name: input.companyName,
        company_slug: input.companySlug,
        company_type: input.companyType,
        owner_full_name: input.ownerFullName,
        owner_email: input.ownerEmail,
        owner_password: input.ownerPassword,
        source: "sign_in",
        ...(input.otpChallengeId ? { otp_challenge_id: input.otpChallengeId } : {}),
        ...(input.otpCode ? { otp_code: input.otpCode } : {}),
      },
      token: null,
    },
  );
  return { session: data.auth, trialEnd: data.trial_end };
}

export async function fetchAuthContext(
  token?: string | null,
): Promise<AuthContext> {
  return apiRequest<AuthContext>("/api/auth/me", { token });
}

export type PasswordResetOptionsResponse = {
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  whatsapp_mode?: "outbound_code" | "inbound_whatsapp" | null;
};

export type PasswordResetStartResponse = {
  delivered: boolean;
  channel?: "email" | "whatsapp";
  verification_mode?: "outbound_code" | "inbound_whatsapp";
  challenge_id?: string | null;
  poll_key?: string | null;
  expires_at?: string | null;
  whatsapp_code?: string | null;
  whatsapp_url?: string | null;
  whatsapp_display_number?: string | null;
  debug_token?: string | null;
  debug_code?: string | null;
};

export type PasswordResetStatusResponse = {
  status: "pending" | "verified" | "expired";
  expires_at?: string | null;
};

export async function fetchPasswordResetOptions(): Promise<PasswordResetOptionsResponse> {
  return apiRequest<PasswordResetOptionsResponse>("/api/auth/password-reset/options", {
    method: "GET",
    token: null,
  });
}

export async function startPasswordReset(input: {
  channel?: "email" | "whatsapp";
  companySlug?: string;
  email?: string;
  phoneNumber?: string;
}): Promise<PasswordResetStartResponse> {
  const channel = input.channel ?? "email";
  const body: Record<string, unknown> = { channel };
  if (input.companySlug && input.companySlug.trim()) {
    body.company_slug = input.companySlug.trim().toLowerCase();
  }
  if (channel === "whatsapp") {
    body.phone_number = input.phoneNumber?.trim() ?? "";
  } else {
    body.email = input.email?.trim().toLowerCase() ?? "";
  }
  return apiRequest<PasswordResetStartResponse>("/api/auth/password-reset/start", {
    method: "POST",
    body,
    token: null,
  });
}

export async function checkPasswordResetStatus(input: {
  challengeId: string;
  pollKey: string;
}): Promise<PasswordResetStatusResponse> {
  return apiRequest<PasswordResetStatusResponse>("/api/auth/password-reset/status", {
    method: "POST",
    body: {
      challenge_id: input.challengeId,
      poll_key: input.pollKey,
    },
    token: null,
  });
}

export async function completePasswordResetChallenge(input: {
  challengeId: string;
  pollKey: string;
  password: string;
  code?: string;
}): Promise<AuthSession> {
  const body: Record<string, unknown> = {
    challenge_id: input.challengeId,
    poll_key: input.pollKey,
    password: input.password,
  };
  if (input.code && input.code.trim()) {
    body.code = input.code.trim();
  }
  return apiRequest<AuthSession>("/api/auth/password-reset/complete-challenge", {
    method: "POST",
    body,
    token: null,
  });
}

export async function completeMfaLoginChallenge(input: {
  code: string;
  method?: "totp" | "recovery_code";
}): Promise<{ status: "verified"; expires_at: string }> {
  return apiRequest<{ status: "verified"; expires_at: string }>("/api/auth/mfa/step-up", {
    method: "POST",
    body: {
      code: input.code,
      purpose: "step_up",
      method: input.method ?? "totp",
    },
  });
}

// BUG-033 (Hari 2026-05-09): consume an `account-setup` token issued
// by the employee onboarding mailer. Wire identical to ``signIn`` —
// the backend issues the same session cookies on success, so the
// caller can hand the response straight to ``storeSession`` and
// redirect to ``/app``.
//
// Token is intentionally not logged anywhere on the client; only the
// password is sent in the body. Backend errors (weak password,
// invalid/expired/used token) come through as ``ApiError.detail``
// and are rendered verbatim by the page.
export async function completeAccountSetup(input: {
  token: string;
  password: string;
}): Promise<AuthSession> {
  return apiRequest<AuthSession>("/api/auth/account-setup/complete", {
    method: "POST",
    body: {
      token: input.token,
      password: input.password,
    },
    token: null,
  });
}

export async function completePasswordReset(input: {
  token: string;
  password: string;
}): Promise<AuthSession> {
  return apiRequest<AuthSession>("/api/auth/password-reset/complete", {
    method: "POST",
    body: {
      token: input.token,
      password: input.password,
    },
    token: null,
  });
}
