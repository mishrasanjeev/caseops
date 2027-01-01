"use client";

import { ArrowLeft, ArrowRight, CheckCircle2, Compass, ExternalLink, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import {
  buildPlatformTourSteps,
  isPathOnTourStep,
  readPlatformTourState,
  subscribePlatformTourOpen,
  writePlatformTourState,
} from "@/lib/platform-tour";
import { useSession } from "@/lib/use-session";

const AUTO_OPEN_PATHS = new Set(["/app", "/app/today"]);

export function InteractivePlatformTour() {
  const router = useRouter();
  const pathname = usePathname();
  const { context, status } = useSession();

  const companyId = context?.company?.id ?? null;
  const userId = context?.user?.id ?? null;
  const capabilities = useMemo(
    () => context?.capabilities ?? [],
    [context?.capabilities],
  );
  const steps = useMemo(() => buildPlatformTourSteps(capabilities), [capabilities]);

  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  // Tracks whether the user explicitly launched or interacted with the tour so
  // it stays open as they explore screens across routes. An untouched auto-popup
  // stays scoped to the Today landing page so navigating away (e.g. clicking
  // Create a matter) leaves the destination screen unobstructed.
  const [engaged, setEngaged] = useState(false);
  const checkedAutoOpenFor = useRef<string | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);

  const safeIndex = Math.min(Math.max(stepIndex, 0), steps.length - 1);
  const currentStep = steps[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === steps.length - 1;
  const onCurrentScreen = isPathOnTourStep(pathname, currentStep);

  // Auto-open once on first login for each (companyId, userId) on /app or /app/today.
  useEffect(() => {
    if (status !== "authenticated" || !companyId || !userId) return;
    const identity = `${companyId}:${userId}`;
    if (checkedAutoOpenFor.current === identity) return;
    if (!pathname || !AUTO_OPEN_PATHS.has(pathname)) return;
    checkedAutoOpenFor.current = identity;
    const saved = readPlatformTourState(companyId, userId);
    if (!saved) {
      setStepIndex(0);
      setEngaged(false);
      setOpen(true);
    }
  }, [companyId, pathname, status, userId]);

  // If the user leaves /app without engaging with the untouched auto-open card,
  // fold it away cleanly without marking it completed so they can still launch
  // it anytime from Topbar, User menu, or Guide.
  useEffect(() => {
    if (!open || engaged) return;
    if (pathname && !AUTO_OPEN_PATHS.has(pathname)) {
      setOpen(false);
    }
  }, [engaged, open, pathname]);

  // On narrow viewports where the tour floats over the bottom edge, fold away
  // an untouched auto-popup if the user scrolls down to work on the dashboard.
  useEffect(() => {
    if (!open || engaged || typeof window === "undefined") return;
    const onScroll = () => {
      if (window.innerWidth < 1280 && window.scrollY > 80) {
        setOpen(false);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [engaged, open]);

  // Listen for anytime relaunch requests from Topbar, User menu, or Guide.
  useEffect(() => {
    return subscribePlatformTourOpen((startStepId) => {
      const targetIndex = startStepId
        ? steps.findIndex((step) => step.id === startStepId)
        : 0;
      setStepIndex(targetIndex >= 0 ? targetIndex : 0);
      setEngaged(true);
      setOpen(true);
    });
  }, [steps]);

  const dismissTour = useCallback(() => {
    writePlatformTourState(companyId, userId, "dismissed", currentStep.id);
    setOpen(false);
    setEngaged(false);
  }, [companyId, currentStep.id, userId]);

  const finishTour = useCallback(() => {
    writePlatformTourState(companyId, userId, "completed", currentStep.id);
    setOpen(false);
    setEngaged(false);
  }, [companyId, currentStep.id, userId]);

  const goToStep = useCallback((nextIndex: number) => {
    setEngaged(true);
    setStepIndex(Math.min(Math.max(nextIndex, 0), steps.length - 1));
  }, [steps.length]);

  const exploreCurrentStep = useCallback(() => {
    setEngaged(true);
    router.push(currentStep.href);
  }, [currentStep.href, router]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      dismissTour();
    }
  }

  if (!open || status !== "authenticated" || !context) {
    return null;
  }

  return (
    <section
      ref={cardRef}
      role="region"
      aria-label="Interactive CaseOps platform tour"
      data-testid="platform-tour-card"
      data-tour-step={currentStep.id}
      onKeyDown={handleKeyDown}
      className="fixed bottom-3 left-3 right-3 z-40 max-h-[62vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--color-rule)] bg-[var(--color-surface)] p-4 text-[var(--color-ink)] shadow-[var(--shadow-lifted)] md:bottom-5 md:left-auto md:right-5 md:w-[24rem] md:p-5 xl:sticky xl:top-14 xl:bottom-auto xl:left-auto xl:right-auto xl:z-20 xl:max-h-[calc(100vh-3.5rem)] xl:min-h-[calc(100vh-3.5rem)] xl:w-[20rem] xl:shrink-0 xl:self-start xl:rounded-none xl:border-y-0 xl:border-r-0 xl:border-l xl:border-[var(--color-line)] xl:p-4 xl:shadow-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
          >
            <Compass className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--color-brand-700)]">
              Interactive tour · Step {safeIndex + 1} of {steps.length}
            </p>
            <p
              data-testid="platform-tour-title"
              className="text-sm font-semibold leading-snug text-[var(--color-ink)]"
            >
              {currentStep.title}
            </p>
          </div>
        </div>
        <Tooltip label="Dismiss tour">
          <button
            type="button"
            aria-label="Dismiss tour"
            data-testid="platform-tour-dismiss"
            onClick={dismissTour}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </Tooltip>
      </div>

      <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-ink-2)]">
        {currentStep.summary}
      </p>

      <ul className="mt-3 space-y-1.5 rounded-[var(--radius-md)] border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2.5 text-xs leading-relaxed text-[var(--color-ink-2)]">
        {currentStep.tips.map((tip) => (
          <li key={tip} className="flex items-start gap-2">
            <span
              aria-hidden
              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-brand-700)]"
            />
            <span>{tip}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {onCurrentScreen ? (
          <span
            data-testid="platform-tour-on-screen"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-success-700)]"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
            You are on this screen
          </span>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="platform-tour-open-screen"
            onClick={exploreCurrentStep}
          >
            <span>{currentStep.actionLabel}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </Button>
        )}

        <span className="text-xs tabular-nums text-[var(--color-mute)]">
          {safeIndex + 1}/{steps.length}
        </span>
      </div>

      <nav
        aria-label="Platform tour steps"
        className="scrollbar-none mt-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto border-t border-[var(--color-line-2)] pt-3 sm:flex-wrap"
      >
        {steps.map((step, index) => {
          const active = index === safeIndex;
          return (
            <button
              key={step.id}
              type="button"
              aria-label={`Tour step ${index + 1}: ${step.shortLabel}`}
              aria-current={active ? "step" : undefined}
              onClick={() => goToStep(index)}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]",
                active
                  ? "bg-[var(--color-brand-700)] text-[var(--button-primary-text)]"
                  : "bg-[var(--color-bg-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-line)] hover:text-[var(--color-ink)]",
              )}
            >
              {index + 1}. {step.shortLabel}
            </button>
          );
        })}
      </nav>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line-2)] pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isFirst}
          aria-label="Previous tour step"
          data-testid="platform-tour-prev"
          onClick={() => goToStep(safeIndex - 1)}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          <span>Previous</span>
        </Button>

        {isLast ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="platform-tour-finish"
            onClick={finishTour}
          >
            <span>Finish tour</span>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            aria-label="Next tour step"
            data-testid="platform-tour-next"
            onClick={() => goToStep(safeIndex + 1)}
          >
            <span>Next</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Button>
        )}
      </div>
    </section>
  );
}
