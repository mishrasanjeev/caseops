import { Suspense } from "react";

import { AccountSetupForm } from "./AccountSetupForm";

export const dynamic = "force-dynamic";

export default function AccountSetupPage() {
  return (
    <Suspense fallback={null}>
      <AccountSetupForm />
    </Suspense>
  );
}
