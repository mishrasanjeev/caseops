import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AppProviders } from "@/lib/providers";

export const metadata: Metadata = {
  title: { absolute: "CaseOps for Microsoft Office" },
  description:
    "CaseOps Legal AI taskpane for Microsoft Word and Microsoft Outlook.",
  robots: { index: false, follow: false },
};

export default function OfficeAddinLayout({ children }: { children: ReactNode }) {
  return <AppProviders>{children}</AppProviders>;
}
