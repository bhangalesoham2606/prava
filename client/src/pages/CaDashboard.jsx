import CaLayout from "@/components/CaLayout";
import { Button } from "@/components/ui/button";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileCheck2,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatCard,
  StatusBadge,
  approvalTone,
  decisionTone,
  formatDate,
  formatDateTime,
} from "@/components/ca/CaUI";

function WorkloadRow({ label, value, total, tone }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  const bar = {
    cyan: "bg-cyan-400",
    amber: "bg-amber-400",
    red: "bg-red-400",
    emerald: "bg-emerald-400",
  }[tone] ?? "bg-cyan-400";
  return (
    <div>
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-slate-300">{label}</span>
        <span className="font-mono tabular-nums text-slate-400">{value}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800" role="presentation">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function CaDashboard() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "dashboard"],
    queryFn: () => api.ca.dashboard(),
    retry: false,
  });

  if (isLoading) {
    return (
      <CaLayout title="Practice Dashboard">
        <LoadingBlock label="Loading your assigned practice…" rows={3} />
      </CaLayout>
    );
  }

  if (isError) {
    return (
      <CaLayout title="Practice Dashboard">
        <ErrorBlock message={error?.message} onRetry={refetch} />
      </CaLayout>
    );
  }

  const profile = data?.caProfile;
  const workload = data?.workload ?? {};
  const totalWorkload =
    (workload.pending || 0)
    + (workload.inProgress || 0)
    + (workload.awaitingClientInformation || 0)
    + (workload.completed || 0);

  return (
    <CaLayout>
      <section className="relative overflow-hidden rounded-2xl border border-cyan-500/20 bg-gradient-to-r from-cyan-500/[0.07] via-[#0A0F16] to-[#0A0F16] p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <StatusBadge tone="cyan">Practising Chartered Accountant</StatusBadge>
            <h1 className="mt-3 font-serif text-2xl font-normal tracking-tight text-white sm:text-3xl">
              {profile?.fullName || "Professional profile not recorded"}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="font-mono font-semibold text-white">{profile?.membershipNumber || "Membership not recorded"}</span>
              <span className="text-slate-600">·</span>
              <span>{profile?.firmName || "No firm recorded"}</span>
              <span className="text-slate-600">·</span>
              <span className="font-semibold text-cyan-300">{profile?.specialization || "—"}</span>
            </div>
            <p className="mt-3 max-w-2xl text-[11px] leading-5 text-slate-400">
              {profile?.bio || "No professional biography has been recorded for this account."}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-center">
              <p className="flex items-center justify-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                {data?.verification?.verified ? "Professionally verified" : "Verification pending"}
              </p>
              <p className="mt-1 text-[10px] text-emerald-200/70">
                {data?.verification?.verifiedAt
                  ? `Recorded ${formatDate(data.verification.verifiedAt)}`
                  : "An administrator must record the manual check"}
              </p>
            </div>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-slate-700 bg-slate-900/60 text-xs text-slate-200 hover:bg-slate-800"
            >
              <Link href="/ca/profile">
                Professional profile
                <ArrowRight className="ml-1.5 size-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label="Assigned businesses" value={data?.assignedBusinesses} icon={Building2} />
        <StatCard label="Active clients" value={data?.activeClients} icon={CheckCircle2} tone="emerald" />
        <StatCard label="Pending reviews" value={data?.pendingReviews} icon={FileCheck2} tone="amber" />
        <StatCard label="Completed reviews" value={data?.completedReviews} icon={ClipboardList} tone="blue" />
        <StatCard
          label="Needs attention"
          value={data?.tasksRequiringAttention}
          hint={`${data?.openRequirements ?? 0} open document requirements`}
          icon={AlertTriangle}
          tone="red"
        />
        <StatCard
          label="Invalidated approvals"
          value={data?.invalidatedApprovals}
          hint="Evidence changed after sign-off"
          icon={ShieldCheck}
          tone="amber"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Workload overview" description="Derived from current approval state across assigned tasks.">
          {totalWorkload === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No reviewable tasks yet"
              description="Tasks appear here once an assigned business requests professional review."
            />
          ) : (
            <div className="space-y-4">
              <WorkloadRow label="Pending review" value={workload.pending || 0} total={totalWorkload} tone="cyan" />
              <WorkloadRow label="In progress" value={workload.inProgress || 0} total={totalWorkload} tone="amber" />
              <WorkloadRow
                label="Awaiting client information"
                value={workload.awaitingClientInformation || 0}
                total={totalWorkload}
                tone="red"
              />
              <WorkloadRow label="Approved / completed" value={workload.completed || 0} total={totalWorkload} tone="emerald" />
              {workload.invalidated ? (
                <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-[10px] leading-4 text-amber-200">
                  {workload.invalidated} approval{workload.invalidated === 1 ? "" : "s"} were invalidated because the
                  underlying evidence changed. Those tasks need a fresh review.
                </p>
              ) : null}
            </div>
          )}
          <div className="mt-4 border-t border-slate-800/70 pt-3">
            <Link href="/ca/tasks" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
              Open review task list
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </Panel>

        <Panel title="Upcoming compliance deadlines" description="Statutory due dates from the rule-based calendar.">
          {(data?.upcomingDeadlines ?? []).length === 0 ? (
            <EmptyState icon={CalendarClock} title="No deadlines in the next 45 days" />
          ) : (
            <ul className="space-y-2.5">
              {data.upcomingDeadlines.map((deadline) => (
                <li key={deadline.id} className="rounded-xl border border-slate-800/70 bg-slate-900/30 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-100">{deadline.title}</p>
                    <StatusBadge tone={deadline.daysRemaining <= 5 ? "red" : deadline.daysRemaining <= 15 ? "amber" : "neutral"}>
                      {deadline.daysRemaining}d
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {deadline.category} · due {deadline.dueDate}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent activity" description="Administrative and review actions attributed to you.">
          {(data?.recentActivity ?? []).length === 0 ? (
            <EmptyState icon={Activity} title="No recorded activity yet" />
          ) : (
            <ul className="space-y-3">
              {data.recentActivity.map((entry, index) => (
                <li key={`${entry.event?.id ?? index}`} className="flex gap-2.5">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-cyan-400" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-slate-200">
                      {String(entry.event?.action || "ACTIVITY").replaceAll("_", " ")}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {entry.event?.entityType}
                      {entry.event?.entityId ? ` #${entry.event.entityId}` : ""} ·{" "}
                      {formatDateTime(entry.event?.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="Recently reviewed"
        description="The latest professional decisions you recorded, with their current validity."
        actions={
          <Button asChild variant="ghost" size="sm" className="text-[11px] text-cyan-300 hover:bg-cyan-500/10">
            <Link href="/ca/tasks">All tasks</Link>
          </Button>
        }
      >
        {(data?.recentlyReviewed ?? []).length === 0 ? (
          <EmptyState
            icon={Clock3}
            title="No reviews recorded yet"
            description="Open a task from the review list to inspect evidence and record a professional decision."
            action={
              <Button asChild size="sm" className="bg-cyan-600 text-xs text-white hover:bg-cyan-500">
                <Link href="/ca/tasks">Go to review tasks</Link>
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-2 py-2 font-semibold">Task</th>
                  <th className="px-2 py-2 font-semibold">Business</th>
                  <th className="px-2 py-2 font-semibold">Decision</th>
                  <th className="px-2 py-2 font-semibold">Status</th>
                  <th className="px-2 py-2 font-semibold">Reviewed</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {data.recentlyReviewed.map((review) => (
                  <tr key={review.taskId} className="hover:bg-white/[0.02]">
                    <td className="px-2 py-3 font-medium text-slate-100">{review.title}</td>
                    <td className="px-2 py-3 text-slate-400">{review.businessName || "—"}</td>
                    <td className="px-2 py-3">
                      <StatusBadge tone={decisionTone(review.decision)}>{review.decision?.replaceAll("_", " ") || "—"}</StatusBadge>
                    </td>
                    <td className="px-2 py-3">
                      <StatusBadge tone={approvalTone(review.approvalStatus)}>
                        {review.approvalStatusLabel || review.approvalStatus}
                      </StatusBadge>
                    </td>
                    <td className="px-2 py-3 font-mono text-[10px] text-slate-500">{formatDate(review.reviewedAt)}</td>
                    <td className="px-2 py-3 text-right">
                      <Link href={`/ca/tasks/${review.taskId}`} className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-3 sm:grid-cols-3">
        <Link
          href="/ca/clients"
          className="group flex items-center justify-between rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-4 transition hover:border-cyan-500/40"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl border border-cyan-500/20 bg-cyan-500/10 text-cyan-400">
              <Building2 className="size-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-white">Client portfolio</p>
              <p className="text-[10px] text-slate-500">Business profiles & documents</p>
            </div>
          </div>
          <ArrowRight className="size-4 text-slate-600 transition group-hover:text-cyan-300" />
        </Link>
        <Link
          href="/ca/requests"
          className="group flex items-center justify-between rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-4 transition hover:border-cyan-500/40"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-400">
              <MessageSquare className="size-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-white">Client requests</p>
              <p className="text-[10px] text-slate-500">Missing documents & clarifications</p>
            </div>
          </div>
          <ArrowRight className="size-4 text-slate-600 transition group-hover:text-amber-300" />
        </Link>
        <Link
          href="/ca/tasks?status=awaiting_documents"
          className="group flex items-center justify-between rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-4 transition hover:border-cyan-500/40"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl border border-red-500/20 bg-red-500/10 text-red-400">
              <AlertTriangle className="size-4" />
            </span>
            <div>
              <p className="text-xs font-semibold text-white">Corrections requested</p>
              <p className="text-[10px] text-slate-500">Tasks waiting on the client</p>
            </div>
          </div>
          <ArrowRight className="size-4 text-slate-600 transition group-hover:text-red-300" />
        </Link>
      </div>
    </CaLayout>
  );
}
