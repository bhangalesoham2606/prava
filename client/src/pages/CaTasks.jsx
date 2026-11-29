import CaLayout from "@/components/CaLayout";
import { Input } from "@/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { api } from "@/lib/api";
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatusBadge,
  approvalTone,
  decisionTone,
  formatDate,
} from "@/components/ca/CaUI";

const FILTERS = [
  ["all", "All tasks"],
  ["pending", "Pending"],
  ["in_progress", "In progress"],
  ["awaiting_documents", "Awaiting documents"],
  ["under_review", "Under review"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["completed", "Completed"],
];

export default function CaTasks() {
  const initialStatus = new URLSearchParams(window.location.search).get("status");
  const [status, setStatus] = useState(FILTERS.some(([key]) => key === initialStatus) ? initialStatus : "all");
  const [search, setSearch] = useState("");

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "tasks", status, search],
    queryFn: () => api.ca.tasks({ status, search }),
    retry: false,
  });

  const items = data?.items ?? [];
  const counts = data?.counts ?? {};

  return (
    <CaLayout title="Review Tasks" subtitle="Every task across your assigned clients, ordered by urgency.">
      <Panel
        title="Task queue"
        description="Approval state is derived from persisted review requests, decisions and evidence validity."
        actions={
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search task or client…"
              aria-label="Search review tasks"
              className="h-9 w-full border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600 sm:w-64"
            />
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap gap-1.5">
          {FILTERS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatus(key)}
              aria-pressed={status === key}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                status === key
                  ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-200"
                  : "border-slate-800 bg-slate-900/40 text-slate-400 hover:border-slate-700 hover:text-slate-200"
              }`}
            >
              {label}
              <span className="ml-1.5 font-mono text-[10px] text-slate-500">{counts[key] ?? 0}</span>
            </button>
          ))}
        </div>

        {isLoading ? (
          <LoadingBlock label="Loading review tasks…" rows={2} />
        ) : isError ? (
          <ErrorBlock message={error?.message} onRetry={refetch} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={status === "all" && !search ? "No tasks in your portfolio" : "No tasks match this view"}
            description={
              status === "all" && !search
                ? "Tasks appear once a business in your portfolio requests a professional review."
                : "Try a different status filter or clear the search."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-2 py-2 font-semibold">Task</th>
                  <th className="px-2 py-2 font-semibold">Business</th>
                  <th className="px-2 py-2 font-semibold">Period</th>
                  <th className="px-2 py-2 font-semibold">Approval state</th>
                  <th className="px-2 py-2 font-semibold">Last decision</th>
                  <th className="px-2 py-2 font-semibold">Waiting</th>
                  <th className="px-2 py-2 font-semibold">Version</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {items.map((task) => (
                  <tr key={task.taskId} className="hover:bg-white/[0.02]">
                    <td className="px-2 py-3">
                      <Link href={`/ca/tasks/${task.taskId}`} className="font-medium text-slate-100 hover:text-cyan-300">
                        {task.title}
                      </Link>
                      <p className="text-[10px] text-slate-500">{task.type?.replaceAll("_", " ")}</p>
                    </td>
                    <td className="px-2 py-3 text-slate-300">{task.businessName || "—"}</td>
                    <td className="px-2 py-3 font-mono text-[10px] text-slate-400">
                      {formatDate(task.periodStart)} → {formatDate(task.periodEnd)}
                    </td>
                    <td className="px-2 py-3">
                      <StatusBadge tone={approvalTone(task.approvalStatus)}>
                        {task.approvalStatusLabel || task.approvalStatus}
                      </StatusBadge>
                      {task.invalidationReason ? (
                        <p className="mt-1 max-w-[200px] text-[10px] text-amber-300/80">{task.invalidationReason}</p>
                      ) : null}
                    </td>
                    <td className="px-2 py-3">
                      {task.lastDecision ? (
                        <StatusBadge tone={decisionTone(task.lastDecision)}>{task.lastDecision.replaceAll("_", " ")}</StatusBadge>
                      ) : (
                        <span className="text-[10px] text-slate-500">Not reviewed</span>
                      )}
                    </td>
                    <td className="px-2 py-3 font-mono text-[11px] text-slate-300">{task.waitingDays}d</td>
                    <td className="px-2 py-3 font-mono text-[11px] text-slate-400">v{task.version}</td>
                    <td className="px-2 py-3 text-right">
                      <Link
                        href={`/ca/tasks/${task.taskId}`}
                        className="inline-flex items-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                      >
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </CaLayout>
  );
}
