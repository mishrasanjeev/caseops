import catalogProjection from "@/lib/product-guide.generated.json";

import type { Capability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";

// "primary", "ip" and "settings" are the flat top-level links in the sidebar;
// "more" and "admin" stay indexed for search, hubs and deep links (R5).
export type ProductGuideNavigationGroup = "primary" | "ip" | "settings" | "more" | "admin";

export type ProductGuideSection = {
  id: string;
  title: string;
  summary: string;
  keywords: readonly string[];
  aliases: readonly string[];
};

export type ProductGuideCommand = {
  id: string;
  label: string;
  href: string;
  icon: string;
  group: ProductGuideNavigationGroup;
  summary: string;
  keywords: readonly string[];
  required_capabilities: readonly Capability[];
};

export type ProductGuideWorkflowRoute = {
  label: string;
  href: string;
};

export type ProductGuideWorkflow = {
  id: string;
  title: string;
  summary: string;
  section_id: string;
  keywords: readonly string[];
  aliases: readonly string[];
  steps: readonly string[];
  routes: readonly ProductGuideWorkflowRoute[];
  required_capabilities: readonly Capability[];
};

export type ProductGuideCatalog = {
  schema_version: 1;
  corpus_id: string;
  content_version: string;
  display_version: string;
  language: "en-IN";
  canonical_path: "/guide";
  updated_on: string;
  navigation_groups: Record<ProductGuideNavigationGroup, string>;
  sections: readonly ProductGuideSection[];
  commands: readonly ProductGuideCommand[];
  workflows?: readonly ProductGuideWorkflow[];
};

// The projection gate validates every field, route, capability, and section
// anchor before this data reaches either independently built application.
export const PRODUCT_GUIDE_CATALOG = catalogProjection as ProductGuideCatalog;

export function formatGuideDate(value: string): string {
  return formatLegalDate(value);
}
