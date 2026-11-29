import { useAuth } from "@/_core/hooks/useAuth";
import { PravaLogoIcon } from "@/components/PravaMark";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ArrowLeft,
  Building2,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Scale,
  ShieldAlert,
  ShieldCheck,
  UserCircle2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";

const caNavGroups = [
  {
    category: "PRACTICE DESK",
    items: [
      { icon: LayoutDashboard, label: "Dashboard", path: "/ca/dashboard" },
      { icon: Building2, label: "Clients", path: "/ca/clients" },
      { icon: ClipboardList, label: "Review Tasks", path: "/ca/tasks" },
      { icon: MessageSquare, label: "Client Requests", path: "/ca/requests" },
    ],
  },
  {
    category: "PROFESSIONAL",
    items: [
      { icon: UserCircle2, label: "Professional Profile", path: "/ca/profile" },
      { icon: Scale, label: "CA Computation Suite", path: "/ca-suite" },
    ],
  },
];

export default function CaLayout({ children, title, subtitle }) {
  const [location, setLocation] = useLocation();
  const { user, loading, logout } = useAuth({ redirectOnUnauthenticated: true, redirectPath: "/ca/login" });
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location]);

  const isProfessional = user?.role === "ca" || user?.role === "admin";

  if (!loading && user && !isProfessional) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#05080D] px-6 text-center text-slate-300">
        <div className="max-w-md rounded-2xl border border-amber-500/30 bg-[#0A0F16] p-8 shadow-2xl">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10 text-amber-400">
            <ShieldAlert className="size-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-white">Chartered Accountant Portal</h1>
          <p className="mt-2 text-xs leading-5 text-slate-400">
            This workspace is restricted to verified professional accounts provisioned by a Prava administrator.
          </p>
          <Button className="mt-6 w-full text-xs" onClick={() => setLocation("/dashboard")}>
            Return to business workspace
          </Button>
        </div>
      </div>
    );
  }

  const isCurrent = (path) => {
    if (path === "/ca/dashboard") return location === path || location === "/ca";
    return location === path || location.startsWith(`${path}/`);
  };

  const nav = (
    <div className="space-y-6">
      {caNavGroups.map((group) => (
        <div key={group.category} className="space-y-1">
          <p className="px-3 text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-500">
            {group.category}
          </p>
          {group.items.map((item) => {
            const active = isCurrent(item.path);
            const Icon = item.icon;
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "bg-cyan-500/15 text-cyan-100 ring-1 ring-inset ring-cyan-500/30"
                    : "text-slate-400 hover:bg-white/[0.04] hover:text-white"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <Icon className={`size-4 ${active ? "text-cyan-400" : "text-slate-500"}`} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#05080D] font-sans text-slate-200 antialiased">
      <aside className="hidden w-64 flex-col border-r border-slate-800/70 bg-[#080D14] lg:flex">
        <div className="flex h-16 items-center border-b border-slate-800/70 px-5">
          <Link href="/ca/dashboard" className="flex items-center gap-2.5">
            <PravaLogoIcon size="sm" />
            <div className="flex flex-col">
              <span className="font-serif text-sm font-bold tracking-tight text-white">Prava</span>
              <span className="mt-0.5 text-[9px] font-mono font-bold uppercase tracking-widest text-cyan-400">
                CA Practice Desk
              </span>
            </div>
          </Link>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-4">{nav}</nav>
        <div className="space-y-2 border-t border-slate-800/70 p-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
              <ShieldCheck className="size-3.5" />
              Assignment-scoped access
            </p>
            <p className="mt-1 text-[10px] leading-4 text-slate-400">
              You can only open businesses an administrator has assigned to you.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="flex items-center justify-between rounded-xl border border-slate-800 px-3 py-2 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            <span className="flex items-center gap-2">
              <Building2 className="size-3.5 text-cyan-400" />
              Business workspace
            </span>
            <ArrowLeft className="size-3 rotate-180 text-slate-500" />
          </Link>
        </div>
      </aside>

      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-800/70 bg-[#080D14]/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((open) => !open)}
              className="inline-flex size-9 items-center justify-center rounded-xl border border-slate-800 text-slate-400 hover:text-white lg:hidden"
              aria-label="Toggle CA navigation"
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase text-cyan-400">
                  CA PORTAL
                </span>
                {title ? <span className="hidden text-xs font-semibold text-slate-200 sm:inline">{title}</span> : null}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/ca/profile"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-[11px] text-slate-300 transition hover:border-cyan-500/40 hover:text-white md:inline-flex"
            >
              <ShieldCheck className="size-3.5 text-cyan-400" />
              Verification
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-1.5 pr-3 text-xs text-slate-300 transition hover:border-slate-700"
                >
                  <Avatar className="size-7 rounded-lg border border-slate-700">
                    <AvatarFallback className="bg-cyan-600 text-xs font-bold text-white">
                      {user?.name?.slice(0, 2).toUpperCase() || "CA"}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden text-left sm:block">
                    <span className="block text-xs font-semibold leading-none text-white">
                      {user?.name || "Chartered Accountant"}
                    </span>
                    <span className="mt-1 block font-mono text-[10px] leading-none text-slate-400">Professional</span>
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-slate-800 bg-[#0B0F19] text-slate-200">
                <div className="border-b border-slate-800 p-2">
                  <p className="text-xs font-semibold text-white">{user?.name || "Chartered Accountant"}</p>
                  <p className="truncate font-mono text-[10px] text-slate-400">{user?.email}</p>
                </div>
                <DropdownMenuItem onClick={() => setLocation("/ca/profile")} className="cursor-pointer text-xs">
                  <UserCircle2 className="mr-2 size-4 text-cyan-400" />
                  Professional profile
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => logout()} className="cursor-pointer text-xs text-red-400">
                  <LogOut className="mr-2 size-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {mobileOpen ? (
          <div className="border-b border-slate-800 bg-[#080D14] px-4 py-4 lg:hidden">{nav}</div>
        ) : null}

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8">
          <div className="mx-auto max-w-7xl space-y-6">
            {title || subtitle ? (
              <div className="border-b border-slate-800/70 pb-4">
                {title ? <h1 className="text-xl font-bold tracking-tight text-white">{title}</h1> : null}
                {subtitle ? <p className="mt-1 text-xs text-slate-400">{subtitle}</p> : null}
              </div>
            ) : null}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
