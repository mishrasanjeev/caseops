import type { Metadata } from "next";

import { GuideContent } from "@/components/guide/GuideContent";
import { Footer } from "@/components/marketing/Footer";
import { Nav } from "@/components/marketing/Nav";
import { SkipLink } from "@/components/ui/SkipLink";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: "User guide",
  description:
    "The current CaseOps user guide: daily priorities, intake and optional conflict review, matters, teams, the IP workspace and governed IP documents, notices and reply deadlines, portals, court sync and case tracking, compliance review, drafting, hearings, contracts and redlines, the workspace assistant, outside counsel, billing, and safe source-backed intelligence.",
  alternates: { canonical: "/guide" },
  openGraph: {
    type: "article",
    url: `${siteConfig.url}/guide`,
    title: `User guide — ${siteConfig.name}`,
    description:
      "Every workflow in CaseOps, end-to-end — for partners, associates, general counsel and legal ops.",
  },
};

export default function GuidePage() {
  return (
    <>
      <SkipLink />
      <Nav />
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <GuideContent />
      </main>
      <Footer />
    </>
  );
}
