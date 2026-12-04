"use client";
import { LogOut, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { ThemeSelector } from "@/components/theme-selector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { NAV } from "@/lib/nav";
import { cn } from "@/lib/utils";

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon, planned }) => {
        const active = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined}
            className={cn("flex h-10 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              active && "bg-muted font-medium text-foreground")}>
            <Icon className={cn("size-4", active && "text-primary")} />
            <span className="flex-1">{label}</span>
            {planned && <Badge className="px-1.5 text-[10px]">Planned</Badge>}
          </Link>
        );
      })}
    </nav>
  );
}

export function Shell({ name, children }: { name: string; children: ReactNode }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const close = () => drawer.current?.close();

  async function logout() {
    const result = await api("/api/auth/logout", "POST", {});
    // Full page load on purpose: it discards any cached dashboard data.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (result.ok || result.status === 401) window.location.assign("/login");
    else setError(`Sign out failed: ${result.error}`);
  }

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-card lg:flex">
        <div className="flex h-16 items-center border-b px-5"><Brand /></div>
        <div className="flex-1 overflow-y-auto p-3"><NavLinks /></div>
        <p className="border-t px-5 py-3 font-mono text-xs text-muted-foreground">Phase 2 · SSH accounts</p>
      </aside>

      <dialog ref={drawer} aria-label="Navigation" onClick={(e) => e.target === drawer.current && close()}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r bg-card p-0 text-foreground backdrop:bg-black/50 lg:hidden">
        <div className="flex h-16 items-center justify-between border-b px-5">
          <Brand />
          <Button variant="ghost" size="icon" onClick={close} aria-label="Close menu"><X /></Button>
        </div>
        <div className="p-3"><NavLinks onNavigate={close} /></div>
      </dialog>

      <header className="sticky top-0 z-10 flex h-16 items-center gap-2 border-b bg-card/95 px-4 backdrop-blur sm:gap-3 sm:px-6">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => drawer.current?.showModal()} aria-label="Open menu"><Menu /></Button>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground"><span className="hidden sm:inline">Signed in as {name}</span></span>
        <ThemeSelector />
        <Button variant="outline" size="sm" className="h-9" onClick={logout} aria-label="Sign out"><LogOut /><span className="hidden sm:inline">Sign out</span></Button>
      </header>
      {error && <p role="alert" className="px-4 pt-3 text-sm text-destructive sm:px-6">{error}</p>}
      <main className="mx-auto max-w-6xl animate-rise px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
