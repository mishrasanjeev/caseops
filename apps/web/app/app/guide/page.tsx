import type { Metadata } from "next";

import { GuideContent } from "@/components/guide/GuideContent";

export const metadata: Metadata = {
  title: "User guide",
  description:
    "The CaseOps user guide, read inside your workspace: every workflow end to end, with section links that keep you in the workspace.",
  // One guide, one canonical URL: the workspace copy points at the public guide.
  alternates: { canonical: "/guide" },
};

export default function WorkspaceGuidePage() {
  return <GuideContent variant="workspace" />;
}
