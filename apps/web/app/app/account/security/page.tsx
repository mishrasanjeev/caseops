import { Suspense } from "react";

import { AccountSecurityWorkspace } from "@/components/account/AccountSecurityWorkspace";

export default function AppAccountSecurityPage() {
  return (
    <Suspense fallback={null}>
      <AccountSecurityWorkspace inAppShell />
    </Suspense>
  );
}
