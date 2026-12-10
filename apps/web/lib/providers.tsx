"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { Toaster } from "sonner";

import { TooltipProvider } from "@/components/ui/Tooltip";
import { SessionProvider } from "@/lib/use-session";

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
          mutations: {
            retry: 0,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={client}>
      {/* Every product layout (the app, sign-in, account pages, the portals)
          renders through here. The mark gives those pages the product look in
          app/globals.css; a public page has no mark and keeps its own. */}
      <div data-product-surface hidden />
      <SessionProvider>
        <TooltipProvider>
          {children}
          {/* Light theme named outright: app/globals.css sets the notice colours for it. */}
          <Toaster theme="light" position="top-right" richColors closeButton />
        </TooltipProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
