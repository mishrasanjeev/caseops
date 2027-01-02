"use client";

import { ExternalLink, Smartphone, X } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { IconButton } from "@/components/ui/IconButton";
import { safePostLoginPath } from "@/lib/safe-next-path";

const DISMISS_STORAGE_KEY = "caseops_mobile_app_handoff_dismissed";
const ANDROID_PACKAGE = "ai.caseops.mobile";
const PRODUCTION_HOST = "caseops.ai";

/**
 * Build a verified Android Intent URI that tries to open the installed CaseOps
 * Android app at the exact `/app/...` deep link first and automatically falls
 * back to the exact CaseOps Web URL when the app is not installed.
 */
export function buildAndroidAppIntentUrl(
  targetPath: string,
  origin = `https://${PRODUCTION_HOST}`,
): string | null {
  const safePath = safePostLoginPath(targetPath);
  if (safePath !== "/app" && !safePath.startsWith("/app/")) {
    return null;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return null;
  }
  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    return null;
  }
  const host = parsedOrigin.host;
  const scheme = parsedOrigin.protocol.replace(":", "");
  const fallbackWebUrl = `${parsedOrigin.origin}${safePath}`;
  return (
    `intent://${host}${safePath}` +
    `#Intent;scheme=${scheme};package=${ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallbackWebUrl)};end`
  );
}

function isAndroidMobileBrowser(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return false;
  }
  const ua = navigator.userAgent || "";
  if (!/Android/i.test(ua)) {
    return false;
  }
  // Hide when already running inside a standalone installed shell.
  if (window.matchMedia?.("(display-mode: standalone)").matches) {
    return false;
  }
  return true;
}

export function MobileAppHandoffBanner({
  explicitTargetPath,
}: {
  explicitTargetPath?: string | null;
}) {
  if (explicitTargetPath !== undefined) {
    return <MobileAppHandoffBannerView candidatePath={explicitTargetPath ?? "/app"} />;
  }
  return (
    <Suspense fallback={null}>
      <MobileAppHandoffBannerFromRoute />
    </Suspense>
  );
}

function MobileAppHandoffBannerFromRoute() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams?.toString() ?? "";
  const candidate = `${pathname || "/app"}${query ? `?${query}` : ""}`;
  return <MobileAppHandoffBannerView candidatePath={candidate} />;
}

function MobileAppHandoffBannerView({
  candidatePath,
}: {
  candidatePath: string;
}) {
  const [visible, setVisible] = useState(false);
  const [intentUrl, setIntentUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isAndroidMobileBrowser()) {
      setVisible(false);
      return;
    }
    try {
      if (window.sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1") {
        setVisible(false);
        return;
      }
    } catch {
      /* ignore */
    }
    const built = buildAndroidAppIntentUrl(candidatePath, window.location.origin);
    if (!built) {
      setVisible(false);
      return;
    }
    setIntentUrl(built);
    setVisible(true);
  }, [candidatePath]);

  if (!visible || !intentUrl) {
    return null;
  }

  const dismiss = () => {
    setVisible(false);
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="region"
      aria-label="Open in CaseOps mobile app"
      data-testid="mobile-app-handoff-banner"
      className="flex items-center justify-between gap-2 border-b border-[var(--color-brand-200)] bg-[var(--color-brand-50)] px-3 py-2 text-xs text-[var(--color-ink)] md:hidden"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Smartphone className="h-4 w-4 shrink-0 text-[var(--color-brand-700)]" aria-hidden />
        <span className="truncate font-medium">
          Have the CaseOps app? Open this page directly in the app.
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <a
          href={intentUrl}
          data-testid="mobile-app-handoff-open"
          className="inline-flex items-center gap-1 rounded-md bg-[var(--color-brand-700)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--color-brand-800)]"
        >
          Open App
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          label="Dismiss app banner"
          onClick={dismiss}
          data-testid="mobile-app-handoff-dismiss"
          className="h-7 w-7 px-0 text-[var(--color-mute)] hover:bg-[var(--color-surface)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </IconButton>
      </div>
    </div>
  );
}
