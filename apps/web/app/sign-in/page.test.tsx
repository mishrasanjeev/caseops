import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./SignInForm", () => ({
  SignInForm: () => <div data-testid="sign-in-form-stub">Sign in form</div>,
}));

import SignInPage, { dynamic } from "@/app/sign-in/page";

describe("SignInPage", () => {
  it("forces dynamic rendering and renders SignInForm inside Suspense", () => {
    expect(dynamic).toBe("force-dynamic");
    render(<SignInPage />);
    expect(screen.getByTestId("sign-in-form-stub")).toBeInTheDocument();
  });
});
