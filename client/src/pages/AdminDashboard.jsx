import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  Building2,
  FileText,
  ShieldAlert,
  UserRound,
  Users,
} from "lucide-react";
import { Link } from "wouter";
import { api } from "@/lib/api";

function MetricCard({ icon: Icon, label, value, hint, tone = "text-white", href }) {
  const body = (
    <div className="group h-full rounded-2xl border border-slate-800/80 bg-[#0B0F19] p-4 transition hover:border-slate-700">
      <div className="flex items-start justify-between">
        <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{label}</p>
        <Icon className="size-4 text-slate-600 transition group-hover:text-slate-400" aria-hidden="true" />
      </div>
      <p className={`mt-2 font-mono text-3xl font-bold tracking-tight ${tone}`}>{value ?? 0}</p>
      {hint ? <p className="mt-1 text-[10px] text-slate-500">{hint}</p> : null}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function timeAgo(value) {
  if (!value) return "—";
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString("en-IN");
}

export default function AdminDashboard() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["admin", "dashboard"],
    queryFn: () => api.admin.dashboard(),
    retry: false,
  });

  if (isLoading) {
    return (
      <AdminLayout title="Administration" subtitle="Platform-wide operations, accounts and governance.">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="h-24 animate-pulse rounded-2xl bg-slate-800/40" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-2xl bg-slate-800/30" />
      </AdminLayout>
    );
  }

  if (isError) {
    return (
      <AdminLayout title="Administration">
        <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.06] p-6">
          <p className="text-sm font-semibold text-red-200">The administration dashboard could not be loaded</p>
          <p className="mt-1 text-xs text-red-200/70">{error?.message}</p>
          <Button variant="outline" size="sm" onClick={refetch} className="mt-3 border-red-500/30 text-xs text-red-200">
            Retry
          </Button>
        </div>
      </AdminLayout>
    );
  }

  const metrics = data?.metrics ?? {};
  const recentUsers = data?.recentUsers ?? [];
  const recentBusinesses = data?.recentBusinesses ?? [];
  const pendingCas = data?.pendingVerificationCas ?? [];
  const recentActions = data?.recentActions ?? [];
  const activity = data?.activity ?? [];

  return (
    <AdminLayout title="Administration" subtitle="Platform-wide operations, accounts and governance.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard icon={Users} label="Registered users" value={metrics.totalUsers} hint={`${metrics.suspendedAccounts ?? 0} suspended / non-active`} href="/admin/users" />
        <MetricCard icon={Building2} label="Businesses" value={metrics.totalBusinesses} hint={`${metrics.activeBusinesses ?? 0} active workspaces`} href="/admin/businesses" />
        <MetricCard icon={BadgeCheck} label="Active CAs" value={metrics.activeCas} hint={`${metrics.pendingCaVerification ?? 0} pending verification`} tone="text-emerald-300" href="/admin/cas" />
        <MetricCard icon={ShieldAlert} label="Suspended accounts" value={metrics.suspendedAccounts} hint="immediate API block" tone="text-amber-300" href="/admin/users" />
        <MetricCard icon={FileText} label="Documents" value={metrics.totalDocuments} hint={`${metrics.documentsNeedingReview ?? 0} need review`} />
        <MetricCard icon={Activity} label="Open tasks" value={metrics.openTasks} hint="across all workspaces" />
        <MetricCard icon={ShieldAlert} label="Pending CA verification" value={metrics.pendingCaVerification} hint="manual ICAI check required" tone="text-amber-300" href="/admin/cas" />
        <MetricCard icon={UserRound} label="Administrators" value={metrics.totalAdmins} hint="platform-wide admin accounts" href="/admin/users" />
      </div>

      {pendingCas.length > 0 ? (
        <section className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-2 text-xs font-semibold text-amber-100">
                <ShieldAlert className="size-4" />
                Professional verification required
              </p>
              <p className="mt-1 text-[10px] text-amber-100/70">
                These CA accounts cannot sign in until an administrator records the manual certificate-of-practice check.
              </p>
            </div>
            <Link href="/admin/cas">
              <Button size="sm" className="bg-amber-500 text-xs font-semibold text-slate-950 hover:bg-amber-400">
                Open CA Management
              </Button>
            </Link>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {pendingCas.map((ca) => (
              <li key={ca.userId} className="rounded-xl border border-amber-500/20 bg-[#0B0F19]/70 px-3 py-2">
                <p className="text-[11px] font-semibold text-slate-100">{ca.fullName}</p>
                <p className="font-mono text-[10px] text-slate-500">{ca.membershipNumber}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19] xl:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-800/70 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Recent accounts</h2>
            <Link href="/admin/users" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-300 hover:text-blue-200">
              All users
              <ArrowUpRight className="size-3" />
            </Link>
          </div>
          {recentUsers.length === 0 ? (
            <p className="px-4 py-8 text-center text-[11px] text-slate-500">No accounts have been created yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800/50">
              {recentUsers.map((user) => (
                <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-slate-100">{user.name || "Unnamed account"}</p>
                    <p className="truncate text-[10px] text-slate-500">{user.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                      user.role === "admin" ? "border-blue-500/30 bg-blue-500/10 text-blue-300"
                        : user.role === "ca" ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                          : "border-slate-700 bg-slate-800/60 text-slate-300"
                    }`}>
                      {user.role}
                    </span>
                    {user.accountStatus === "suspended" ? (
                      <span className="rounded-full border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-red-300">suspended</span>
                    ) : null}
                    <span className="font-mono text-[10px] text-slate-500">{timeAgo(user.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
          <div className="flex items-center justify-between border-b border-slate-800/70 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Recent businesses</h2>
            <Link href="/admin/businesses" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-300 hover:text-blue-200">
              All
              <ArrowUpRight className="size-3" />
            </Link>
          </div>
          {recentBusinesses.length === 0 ? (
            <p className="px-4 py-8 text-center text-[11px] text-slate-500">No business workspace exists yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800/50">
              {recentBusinesses.map((biz) => (
                <li key={biz.id} className="px-4 py-2.5">
                  <p className="text-[11px] font-medium text-slate-100">{biz.name}</p>
                  <p className="text-[10px] text-slate-500">
                    {biz.ownerName || "No owner"} · <span className="font-mono uppercase">{biz.status}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
          <div className="flex items-center justify-between border-b border-slate-800/70 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Recent administrative actions</h2>
            <Link href="/admin/audit" className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-300 hover:text-blue-200">
              Audit log
              <ArrowUpRight className="size-3" />
            </Link>
          </div>
          {recentActions.length === 0 ? (
            <p className="px-4 py-8 text-center text-[11px] text-slate-500">No administrative operation has been recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800/50">
              {recentActions.map((entry) => (
                <li key={entry.event?.id} className="px-4 py-2.5">
                  <p className="font-mono text-[10px] font-semibold text-blue-300">{String(entry.event?.action || "").replaceAll("_", " ")}</p>
                  <p className="text-[10px] text-slate-500">
                    {entry.actorName || "Administrator"} · {String(entry.event?.entityType || "").replaceAll("_", " ")} #{entry.event?.entityId} · {timeAgo(entry.event?.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
          <div className="border-b border-slate-800/70 px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Platform document activity</h2>
          </div>
          {activity.length === 0 ? (
            <p className="px-4 py-8 text-center text-[11px] text-slate-500">No document has been uploaded to any workspace yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800/50">
              {activity.map((item) => (
                <li key={item.documentId} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] text-slate-200">{item.name}</p>
                    <p className="truncate text-[10px] text-slate-500">{item.businessName || `Business #${item.businessId}`}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[9px] uppercase text-slate-400">{String(item.status || "").replaceAll("_", " ")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0B0F19] px-4 py-3">
        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Administration</span>
        <Link href="/admin/users"><Button variant="outline" size="sm" className="h-7 border-slate-800 text-[11px] text-slate-300">Create user</Button></Link>
        <Link href="/admin/businesses"><Button variant="outline" size="sm" className="h-7 border-slate-800 text-[11px] text-slate-300">Create business</Button></Link>
        <Link href="/admin/cas"><Button variant="outline" size="sm" className="h-7 border-slate-800 text-[11px] text-slate-300">Add CA</Button></Link>
        <Link href="/admin/audit"><Button variant="outline" size="sm" className="h-7 border-slate-800 text-[11px] text-slate-300">Review audit trail</Button></Link>
      </section>
    </AdminLayout>
  );
}
