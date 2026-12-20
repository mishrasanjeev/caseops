import { Suspense } from "react";

import { AccountSecurityWorkspace } from "@/components/account/AccountSecurityWorkspace";

export default function AccountSecurityPage() {
  return (
    <Suspense fallback={null}>
      <AccountSecurityWorkspace />
    </Suspense>
  );
}
