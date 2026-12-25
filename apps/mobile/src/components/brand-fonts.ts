import { useEffect, useState } from "react";

export const BRAND_FONT_FAMILIES = {
  sans: "Geist-Regular",
  sansMedium: "Geist-Medium",
  sansSemiBold: "Geist-SemiBold",
  sansBold: "Geist-Bold",
} as const;

let settled = false;
let inFlight: Promise<boolean> | null = null;

export function resetBrandFontsForTest(): void {
  settled = false;
  inFlight = null;
}

async function loadBrandFontsOnce(): Promise<boolean> {
  if (settled) return true;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const expoFont = require("expo-font") as typeof import("expo-font");
      await expoFont.loadAsync({
        "Geist-Regular": require("../../assets/fonts/Geist-Regular.ttf"),
        "Geist-Medium": require("../../assets/fonts/Geist-Medium.ttf"),
        "Geist-SemiBold": require("../../assets/fonts/Geist-SemiBold.ttf"),
        "Geist-Bold": require("../../assets/fonts/Geist-Bold.ttf"),
      });
    } catch {
      // Gracefully settle with system fallback typefaces when expo-font fails or is unavailable.
    } finally {
      settled = true;
      inFlight = null;
    }
    return true;
  })();
  return inFlight;
}

/**
 * Loads vendored SIL OFL 1.1 brand typefaces (Geist only; Option A, 24 December 2026)
 * asynchronously without blocking first paint or Node unit tests. Always settles
 * to `true` even if `expo-font` rejects in headless environments.
 */
export function useBrandFonts(): boolean {
  const [ready, setReady] = useState(settled);
  useEffect(() => {
    if (settled) return;
    let active = true;
    void loadBrandFontsOnce().finally(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);
  return ready;
}
