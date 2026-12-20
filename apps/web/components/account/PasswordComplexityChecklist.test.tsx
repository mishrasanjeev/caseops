import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  PasswordComplexityChecklist,
  evaluatePasswordComplexity,
  passwordPolicyField,
} from "./PasswordComplexityChecklist";

describe("PasswordComplexityChecklist", () => {
  it("shows all 6 rules pending for an empty password", () => {
    render(<PasswordComplexityChecklist password="" />);

    expect(screen.getByText("0/6")).toBeInTheDocument();
    for (const id of ["minLength", "uppercase", "lowercase", "digit", "symbol", "noSpaces"]) {
      expect(screen.getByTestId(`password-rule-${id}`)).toHaveAttribute("data-met", "false");
    }
  });

  it("updates each rule live as criteria are satisfied and rejects spaces", () => {
    const { rerender } = render(<PasswordComplexityChecklist password="ValidPass123" />);
    expect(screen.getByTestId("password-rule-minLength")).toHaveAttribute("data-met", "true");
    expect(screen.getByTestId("password-rule-uppercase")).toHaveAttribute("data-met", "true");
    expect(screen.getByTestId("password-rule-lowercase")).toHaveAttribute("data-met", "true");
    expect(screen.getByTestId("password-rule-digit")).toHaveAttribute("data-met", "true");
    expect(screen.getByTestId("password-rule-symbol")).toHaveAttribute("data-met", "false");
    expect(screen.getByTestId("password-rule-noSpaces")).toHaveAttribute("data-met", "true");
    expect(screen.getByText("5/6")).toBeInTheDocument();

    rerender(<PasswordComplexityChecklist password=" ValidPass123! " />);
    expect(screen.getByTestId("password-rule-symbol")).toHaveAttribute("data-met", "true");
    expect(screen.getByTestId("password-rule-noSpaces")).toHaveAttribute("data-met", "false");
    expect(screen.getByText("5/6")).toBeInTheDocument();

    rerender(<PasswordComplexityChecklist password="ValidPass123!" />);
    expect(screen.getByText("6/6")).toBeInTheDocument();
    for (const rule of evaluatePasswordComplexity("ValidPass123!")) {
      expect(rule.met).toBe(true);
    }
  });

  it("matches the Zod policy field for valid and invalid passwords", () => {
    expect(passwordPolicyField.safeParse("ValidPass123!").success).toBe(true);
    expect(passwordPolicyField.safeParse("short1!A").success).toBe(false);
    expect(passwordPolicyField.safeParse("alllowercase123!").success).toBe(false);
    expect(passwordPolicyField.safeParse("ALLUPPERCASE123!").success).toBe(false);
    expect(passwordPolicyField.safeParse("NoDigitsHere!!").success).toBe(false);
    expect(passwordPolicyField.safeParse("NoSymbolsHere12").success).toBe(false);
    expect(passwordPolicyField.safeParse("Valid Pass123!").success).toBe(false);
    expect(passwordPolicyField.safeParse(" ValidPass123!").success).toBe(false);
  });
});
