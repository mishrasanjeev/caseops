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
});
