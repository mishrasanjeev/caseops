"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { apiErrorMessage } from "@/lib/api/config";
import { verifyPortalMagicLink } from "@/lib/api/portal";
import {
  clearStoredPortalNextPath,
  readStoredPortalNextPath,
  safePortalNextPath,
} from "@/lib/safe-next-path";

// Next.js requires useSearchParams() to be inside a Suspense boundary
// so the page can statically render the shell while the client reads
// the URL token. Without this the prod build (Turbopack) errors with
// "useSearchParams() should be wrapped in a suspense boundary".
export default function PortalVerifyPage() {
  return (
    <Suspense fallback={<VerifyShell loading />}>
      <PortalVerifyInner />
    </Suspense>
  );
}

function resolvePortalLandingPath(
  role: string,
  candidate: string | null | undefined,
): string {
  const safe = safePortalNextPath(candidate);
  if (role === "outside_counsel") {
    if (safe && (safe === "/portal/oc" || safe.startsWith("/portal/oc/"))) {
      return safe;
    }
    return "/portal/oc";
  }
  if (safe && !safe.startsWith("/portal/oc/") && safe !== "/portal/oc") {
    return safe;
  }
  return "/portal";
}

function PortalVerifyInner() {
  const params = useSearchParams();
  const [token] = useState(() => (params?.get("token") ?? "").trim());
  const [requestedNext] = useState(
    () => safePortalNextPath(params?.get("next")) ?? readStoredPortalNextPath(),
  );
  const router = useRouter();
  const queryClient = useQueryClient();
  const triggered = useRef(false);

  const mutation = useMutation({
    mutationFn: () => verifyPortalMagicLink(token),
    onSuccess: (session) => {
      queryClient.clear();
      clearStoredPortalNextPath();
      router.replace(
        resolvePortalLandingPath(session.portal_user.role, requestedNext),
      );
    },
  });

  useEffect(() => {
    if (typeof window !== "undefined" && token) {
      const current = new URLSearchParams(window.location.search);
      if (current.has("token")) {
        current.delete("token");
        const cleanQuery = current.toString();
        const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
        window.history.replaceState(window.history.state, "", cleanUrl);
      }
    }
    if (!token || triggered.current) return;
    triggered.current = true;
    mutation.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--color-bg)] px-6">
      <Card boxed className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1" className="text-lg">
            Verifying your sign-in link
          </CardTitle>
          <CardDescription>
            One-time, single-use, expires in 30 minutes from when it was
            generated.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!token ? (
            <p className="text-sm text-[var(--color-warn-700)]">
              No token in URL. Open the magic link from your email.
            </p>
          ) : mutation.isError ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-[var(--color-warn-700)]">
                {apiErrorMessage(
                  mutation.error,
                  "This link is invalid or expired.",
                )}
              </p>
              <Button
                variant="outline"
                onClick={() => router.push("/portal/sign-in")}
                data-testid="portal-verify-retry"
              >
                Request a new link
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              {mutation.isPending ? "Verifying" : "Loading workspace"}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

function VerifyShell({ loading }: { loading: boolean }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--color-bg)] px-6">
      <Card boxed className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1" className="text-lg">
            Verifying your sign-in link
          </CardTitle>
          <CardDescription>
            One-time, single-use, expires in 30 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading
            </p>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
