import { Suspense } from "react";

import { AccountSecurityWorkspace } from "@/components/account/AccountSecurityWorkspace";
import { SettingsViews } from "@/components/app/HubViews";

export default function AppAccountSecurityPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SettingsViews current="security" />
      <Suspense fallback={null}>
        <AccountSecurityWorkspace inAppShell />
      </Suspense>
    </div>
  );
}
