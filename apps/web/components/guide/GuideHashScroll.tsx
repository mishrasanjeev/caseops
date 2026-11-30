"use client";

import { useEffect } from "react";

/**
 * The workspace renders its pages only after the session check, so the
 * browser has already given up on the URL fragment by the time a guide
 * section exists. Scroll to the requested section once it is mounted; the
 * section's scroll margin keeps its heading clear of the top edge.
 */
export function GuideHashScroll() {
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    let id: string;
    try {
      id = decodeURIComponent(hash);
    } catch {
      return;
    }
    document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
