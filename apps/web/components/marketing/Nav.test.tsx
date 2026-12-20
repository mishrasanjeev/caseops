import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Nav } from "./Nav";

describe("Marketing Nav", () => {
  it("toggles mobile menu, updates body overflow lock, and closes when a mobile link is clicked", () => {
    const { unmount } = render(<Nav />);

    const menuButton = screen.getByRole("button", { expanded: false });
    expect(document.getElementById("mobile-nav")).toBeNull();
    expect(document.body.style.overflow).toBe("");

    fireEvent.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");
    expect(document.body.style.overflow).toBe("hidden");

    const mobileNav = document.getElementById("mobile-nav")!;
    expect(mobileNav).toBeInTheDocument();

    const firstMobileLink = mobileNav.querySelector("a")!;
    fireEvent.click(firstMobileLink);
    expect(document.getElementById("mobile-nav")).toBeNull();
    expect(document.body.style.overflow).toBe("");

    fireEvent.click(menuButton);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("surfaces Start 14-day trial alongside Request a demo and Sign in in desktop and mobile menus", () => {
    render(<Nav />);

    expect(screen.getByRole("link", { name: "Start 14-day trial" })).toHaveAttribute(
      "href",
      "/sign-in?tab=new",
    );
    expect(screen.getByRole("link", { name: "Request a demo" })).toHaveAttribute("href", "/#cta");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");

    const menuButton = screen.getByRole("button", { expanded: false });
    fireEvent.click(menuButton);
    const mobileNav = document.getElementById("mobile-nav")!;
    const mobileLinks = Array.from(mobileNav.querySelectorAll("a"));
    expect(
      mobileLinks.find((link) => link.textContent === "Start 14-day trial"),
    ).toHaveAttribute("href", "/sign-in?tab=new");
    expect(
      mobileLinks.find((link) => link.textContent === "Request a demo"),
    ).toHaveAttribute("href", "/#cta");
    expect(
      mobileLinks.find((link) => link.textContent === "Sign in"),
    ).toHaveAttribute("href", "/sign-in");
  });
});
