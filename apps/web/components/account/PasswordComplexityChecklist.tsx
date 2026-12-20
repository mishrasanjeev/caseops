"use client";

import { Check, Circle } from "lucide-react";
import { z } from "zod";

import { cn } from "@/lib/cn";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// Mirrors `string.punctuation` in apps/api/src/caseops_api/core/password_policy.py
// and `ASCII_PUNCTUATION_RE` in apps/web/app/sign-in/NewWorkspaceForm.tsx.
export const ASCII_PUNCTUATION_RE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

export const passwordPolicyField = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters.`)
  .refine((value) => !/\s/.test(value), "Password must not contain spaces.")
  .regex(/[A-Z]/, "Include at least one uppercase letter.")
  .regex(/[a-z]/, "Include at least one lowercase letter.")
  .regex(/[0-9]/, "Include at least one number.")
  .regex(ASCII_PUNCTUATION_RE, "Include at least one symbol.");

export type PasswordRuleId =
  | "minLength"
  | "uppercase"
  | "lowercase"
  | "digit"
  | "symbol"
  | "noSpaces";

export type PasswordRuleResult = {
  id: PasswordRuleId;
  label: string;
  met: boolean;
};

export function evaluatePasswordComplexity(password: string): PasswordRuleResult[] {
  return [
    {
      id: "minLength",
      label: `At least ${PASSWORD_MIN_LENGTH} characters`,
      met: password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH,
    },
    {
      id: "uppercase",
      label: "One uppercase letter (A–Z)",
      met: /[A-Z]/.test(password),
    },
    {
      id: "lowercase",
      label: "One lowercase letter (a–z)",
      met: /[a-z]/.test(password),
    },
    {
      id: "digit",
      label: "One number (0–9)",
      met: /[0-9]/.test(password),
    },
    {
      id: "symbol",
      label: "One symbol (!@#$%…)",
      met: ASCII_PUNCTUATION_RE.test(password),
    },
    {
      id: "noSpaces",
      label: "No spaces",
      met: password.length > 0 && !/\s/.test(password),
    },
  ];
}

export function PasswordComplexityChecklist({
  password,
  id,
  className,
}: {
  password: string;
  id?: string;
  className?: string;
}) {
  const rules = evaluatePasswordComplexity(password);
  const metCount = rules.filter((rule) => rule.met).length;

  return (
    <div
      id={id}
      data-testid="password-complexity-checklist"
      className={cn(
        "rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2.5",
        className,
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--color-ink-2)]">
        <span>Password requirements</span>
        <span className="font-mono tabular-nums text-[var(--color-mute)]">
          {metCount}/{rules.length}
        </span>
      </div>
      <ul
        aria-label="Password requirements"
        aria-live="polite"
        className="grid gap-1 text-xs sm:grid-cols-2"
      >
        {rules.map((rule) => (
          <li
            key={rule.id}
            data-testid={`password-rule-${rule.id}`}
            data-met={rule.met ? "true" : "false"}
            className={cn(
              "flex items-center gap-1.5",
              rule.met ? "text-[var(--color-ink)]" : "text-[var(--color-mute)]",
            )}
          >
            {rule.met ? (
              <Check
                className="h-3.5 w-3.5 shrink-0 text-[var(--color-success-600)]"
                aria-hidden
              />
            ) : (
              <Circle
                className="h-3.5 w-3.5 shrink-0 text-[var(--color-mute-2)]"
                aria-hidden
              />
            )}
            <span className="sr-only">{rule.met ? "Met: " : "Pending: "}</span>
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
