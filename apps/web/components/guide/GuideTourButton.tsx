"use client";

import { Compass } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { openPlatformTour } from "@/lib/platform-tour";

export function GuideTourButton() {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      data-testid="guide-start-tour"
      onClick={() => openPlatformTour()}
    >
      <Compass className="h-4 w-4" aria-hidden />
      <span>Start interactive tour</span>
    </Button>
  );
}
