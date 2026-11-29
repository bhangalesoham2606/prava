import CaLayout from "@/components/CaLayout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, FileWarning, Search, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { api } from "@/lib/api";
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatusBadge,
  inputClass,
} from "@/components/ca/CaUI";

const COMPLIANCE_TONES = {
  needs_attention: "red",
  on_track: "emerald",
  no_activity: "neutral",
};

const COMPLIANCE_LABELS = {
  needs_attention: "Needs attention",
  on_track: "On track",
  no_activity: "No activity yet",
};

export default function CaClients() {
  const [search, setSearch] = useState("");
  const [compliance, setCompliance] = useState("all");

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "clients", search, compliance],
    queryFn: () => api.ca.clients({ search, compliance }),
    retry: false,
  });

  const clients = data?.items ?? [];
  const counts = data?.counts ?? {};

  return (
    <CaLayout title="Client Portfolio" subtitle="Every business assigned to you by a Prava administrator.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { key: "all", label: "Assigned businesses" },
          { key: "needs_attention", label: "Need attention" },
          { key: "on_track", label: "On track" },
          { key: "no_activity", label: "No activity" },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setCompliance(item.key)}
            className={`rounded-2xl border p-4 text-left transition ${
              compliance === item.key
                ? "border-cyan-500/40 bg-cyan-500/[0.07]"
                : "border-slate-800/80 bg-[#0A0F16] hover:border-slate-700"
            }`}
            aria-pressed={compliance === item.key}
          >
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{item.label}</p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-white">{counts[item.key] ?? 0}</p>
          </button>
        ))}
      </div>

      <Panel
        title="Assigned businesses"
        description="Search by business name, GSTIN or PAN. A business must be assigned to you before it appears here."
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, GSTIN or PAN…"
                className="h-9 w-full border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600 sm:w-64"
                aria-label="Search assigned businesses"
              />
            </div>
            <select
              value={compliance}
              onChange={(event) => setCompliance(event.target.value)}
              className={`${inputClass} w-full sm:w-44`}
              aria-label="Filter by compliance status"
            >
              <option value="all">All compliance states</option>
              <option value="needs_attention">Needs attention</option>
              <option value="on_track">On track</option>
              <option value="no_activity">No activity</option>
            </select>
          </div>
        }
      >
        {isLoading ? (
          <LoadingBlock label="Loading assigned businesses…" />
        ) : isError ? (
          <ErrorBlock message={error?.message} onRetry={refetch} />
        ) : clients.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={search || compliance !== "all" ? "No businesses match these filters" : "No clients assigned yet"}
            description={
              search || compliance !== "all"
                ? "Clear the search and filters to see your full portfolio."
                : "A Prava administrator assigns businesses to your professional profile. Assigned clients appear here immediately."
            }
            action={
              search || compliance !== "all" ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="border-slate-700 text-xs text-slate-200"
                  onClick={() => {
                    setSearch("");
                    setCompliance("all");
                  }}
                >
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {clients.map((client) => (
              <article
                key={client.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800/80 bg-slate-900/25 p-4 transition hover:border-cyan-500/30"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-white">{client.name}</h3>
                      <p className="mt-0.5 truncate text-[10px] text-slate-500">
                        {client.legalName && client.legalName !== client.name ? client.legalName : client.industry}
                      </p>
                    </div>
                    <StatusBadge tone={COMPLIANCE_TONES[client.compliance] ?? "neutral"}>
                      {COMPLIANCE_LABELS[client.compliance] ?? client.compliance}
                    </StatusBadge>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                    <div className="rounded-lg border border-slate-800/70 bg-[#06090F] p-2">
                      <dt className="text-slate-500">GSTIN</dt>
                      <dd className="mt-0.5 truncate font-mono text-slate-300">{client.gstin || "Not recorded"}</dd>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 bg-[#06090F] p-2">
                      <dt className="text-slate-500">PAN</dt>
                      <dd className="mt-0.5 truncate font-mono text-slate-300">{client.pan || "Not recorded"}</dd>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 bg-[#06090F] p-2">
                      <dt className="text-slate-500">Open tasks</dt>
                      <dd className="mt-0.5 font-mono text-slate-200">{client.openTasks}</dd>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 bg-[#06090F] p-2">
                      <dt className="text-slate-500">Missing documents</dt>
                      <dd className="mt-0.5 font-mono text-slate-200">{client.openRequirements}</dd>
                    </div>
                  </dl>

                  {client.openRequirements > 0 ? (
                    <p className="mt-2.5 flex items-start gap-1.5 text-[10px] text-amber-300/90">
                      <FileWarning className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      {client.openRequirements} document requirement{client.openRequirements === 1 ? "" : "s"} still pending.
                    </p>
                  ) : null}
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-800/70 pt-3">
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    Assigned client
                  </span>
                  <Link
                    href={`/ca/clients/${client.id}`}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                  >
                    Open profile
                    <ArrowRight className="size-3.5" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </CaLayout>
  );
}
