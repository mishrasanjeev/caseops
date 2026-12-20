"use client";

import { Bell, BookOpenText, LogOut, Menu, ShieldCheck, Wrench } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { NotificationBell } from "@/components/app/NotificationBell";
import { SidebarBody } from "@/components/app/Sidebar";
import { WorkspaceSearch } from "@/components/app/WorkspaceSearch";
import { Avatar, AvatarFallback, initialsFrom } from "@/components/ui/Avatar";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { Tooltip } from "@/components/ui/Tooltip";
import { apiErrorMessage } from "@/lib/api/config";
import { useCapability } from "@/lib/capabilities";
import { useSession } from "@/lib/use-session";

export function Topbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { context, signOut } = useSession();
  const user = context?.user;
  const company = context?.company;
  const canAdminister = useCapability("workspace:admin");
  // Ram-BUG-005 (2026-04-22): mobile users had no way to open the
  // sidebar nav (it's hidden md:flex). The hamburger renders only
  // below md and pops the same nav body inside a left-anchored
  // dialog. Closes itself on navigate so the user lands on the
  // chosen page without a stale overlay.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  async function handleSignOut() {
    try {
      await signOut();
      toast.success("Signed out");
    } catch (error) {
      toast.error(
        apiErrorMessage(
          error,
          "Signed out locally, but the server session could not be cleared.",
        ),
      );
    } finally {
      router.replace("/sign-in");
    }
  }

  return (
    <header className="relative flex h-13 items-center gap-3 border-b border-[var(--color-line)] bg-[var(--color-surface)]/95 px-4 backdrop-blur-sm md:px-7">
      <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DialogTrigger asChild>
          <Tooltip label="Open navigation menu">
            <button
              type="button"
              data-testid="mobile-nav-trigger"
              className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
            >
              <Menu className="h-5 w-5" aria-hidden />
            </button>
          </Tooltip>
        </DialogTrigger>
        <DialogPortal>
          <DialogOverlay />
          {/* Anchor the panel to the left edge instead of centred —
              this is a navigation drawer, not a centered modal. */}
          <DialogContent className="left-0 top-0 h-full max-h-screen w-72 max-w-full translate-x-0 translate-y-0 rounded-none border-0 bg-[var(--color-side)] p-0 text-[var(--color-side-text)]">
            <DialogTitle className="sr-only">Workspace navigation</DialogTitle>
            <DialogClose className="sr-only">Close</DialogClose>
            <div className="flex h-full min-h-0 flex-col">
              <SidebarBody
                pathname={pathname}
                onNavigate={() => setMobileNavOpen(false)}
              />
            </div>
          </DialogContent>
        </DialogPortal>
      </Dialog>
      <WorkspaceSearch />
      {/* Nov 24 workbook row 1: the search form stops growing at max-w-md, so
          without ml-auto this group sat after the search box instead of at the
          header's right edge. Workspace label and firm name stay stacked with
          the avatar beside them. */}
      <div className="ml-auto flex min-w-0 items-center gap-3" data-testid="topbar-workspace">
        <NotificationBell />
        <div className="hidden min-w-0 md:flex md:flex-col md:items-end md:leading-tight">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute)]">
            Workspace
          </span>
          <span className="max-w-[16rem] truncate text-sm font-semibold text-[var(--color-ink)]" title={company?.name ?? undefined} data-testid="topbar-workspace-name">
            {company?.name ?? "—"}
          </span>
        </div>

        {/* Not modal: a modal menu marks the rest of the page as hidden from
            assistive technology while its links can still take focus. This
            is a short list of links, so the page stays as it is behind it. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            aria-label="Open user menu"
            className="rounded-full ring-1 ring-[var(--color-line)] transition-shadow hover:ring-[var(--color-rule)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
          >
            <Avatar>
              <AvatarFallback>{initialsFrom(user?.full_name ?? "?")}</AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="truncate">{user?.full_name ?? "Signed in"}</DropdownMenuLabel>
            <DropdownMenuLabel className="-mt-1 truncate text-[10px] normal-case tracking-normal text-[var(--color-mute-2)]">
              {user?.email}
            </DropdownMenuLabel>
            {/*
              BUG-022 (Ram 2026-04-26): Profile and Workspace-settings
              menu items were rendering as disabled placeholders. A
              disabled menu row that does nothing on click is a worse
              signal than no row at all — Ram (correctly) flagged them
              as broken. Until the underlying /app/profile and
              /app/admin/workspace routes ship, hide them entirely.
              Per `feedback_fix_vs_mitigation`: no impossible actions
              in the UI.
            */}
            <DropdownMenuSeparator />
            {/* Pages a person looks for under their own name. Each is a real
                page that is also in the sidebar (More and Admin) under the
                same name, so these are shortcuts, not the only way in. */}
            <DropdownMenuItem asChild>
              <Link href="/app/notification-preferences" data-testid="user-menu-notifications">
                <Bell className="h-4 w-4" aria-hidden />
                Notifications
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/app/account/security" data-testid="user-menu-security">
                <ShieldCheck className="h-4 w-4" aria-hidden />
                Account security
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/app/guide" data-testid="user-menu-guide">
                <BookOpenText className="h-4 w-4" aria-hidden />
                User guide
              </Link>
            </DropdownMenuItem>
            {canAdminister ? (
              <DropdownMenuItem asChild>
                <Link href="/app/admin" data-testid="user-menu-admin">
                  <Wrench className="h-4 w-4" aria-hidden />
                  Admin
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleSignOut} data-testid="sign-out">
              <LogOut className="h-4 w-4" aria-hidden />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
