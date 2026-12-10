import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { mfaEnrollmentStartResponse, type MFAEnrollmentStartResponse, mfaEnrollmentVerifyResponse, type MFAEnrollmentVerifyResponse, mfaSecurityStatusResponse, type MFASecurityStatusResponse, mfaStepUpResponse, type MFAStepUpResponse } from "./schemas-admin";
import { authContext, type AuthContext, authSession, type AuthSession } from "./schemas-core";

export async function signIn(input: {
  email: string;
  password: string;
  companySlug: string;
}): Promise<AuthSession> {
  const data = await apiRequest<unknown>("/api/auth/login", {
    method: "POST",
    body: {
      email: input.email,
      password: input.password,
      company_slug: input.companySlug,
    },
    token: null,
  });
  return authSession.parse(data);
}

export async function bootstrapCompany(input: {
  companyName: string;
  companySlug: string;
  companyType: "law_firm" | "corporate_legal" | "solo";
  ownerFullName: string;
  ownerEmail: string;
  ownerPassword: string;
}): Promise<AuthSession> {
  const data = await apiRequest<unknown>("/api/bootstrap/company", {
    method: "POST",
    body: {
      company_name: input.companyName,
      company_slug: input.companySlug,
      company_type: input.companyType,
      owner_full_name: input.ownerFullName,
      owner_email: input.ownerEmail,
      owner_password: input.ownerPassword,
    },
    token: null,
  });
  return authSession.parse(data);
}

export async function fetchAuthContext(token?: string | null, options?: EndpointRequestOptions): Promise<AuthContext> {
  const data = await apiRequest<unknown>("/api/auth/me", options?.signal ? { token, signal: options.signal } : { token });
  return authContext.parse(data);
}

export async function fetchAccountSecurity(options?: EndpointRequestOptions): Promise<MFASecurityStatusResponse> {
  const data = await apiGetRequest<unknown>("/api/auth/security", options);
  return mfaSecurityStatusResponse.parse(data);
}

export async function startMfaEnrollment(): Promise<MFAEnrollmentStartResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/enroll", {
    method: "POST",
    body: {},
  });
  return mfaEnrollmentStartResponse.parse(data);
}

export async function verifyMfaEnrollment(
  code: string,
): Promise<MFAEnrollmentVerifyResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/enroll/verify", {
    method: "POST",
    body: { code },
  });
  return mfaEnrollmentVerifyResponse.parse(data);
}

export async function completeMfaStepUp(input: {
  code: string;
  purpose?: string;
  method?: "totp" | "recovery_code";
}): Promise<MFAStepUpResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/step-up", {
    method: "POST",
    body: {
      code: input.code,
      purpose: input.purpose ?? "step_up",
      method: input.method ?? "totp",
    },
  });
  return mfaStepUpResponse.parse(data);
}

export async function regenerateMfaRecoveryCodes(): Promise<{ recovery_codes: string[] }> {
  return apiRequest("/api/auth/mfa/recovery-codes/regenerate", {
    method: "POST",
    body: {},
  });
}

export async function disableMfa(input: { code?: string | null; reason: string }): Promise<void> {
  await apiRequest("/api/auth/mfa/disable", {
    method: "POST",
    body: { code: input.code ?? null, reason: input.reason },
  });
}
