import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { Download, ScrollText, Search, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";

const PAGE_SIZE = 50;

const ACTIONS = [
  ["", "All actions"],
  ["USER_CREATED", "User created"],
  ["USER_UPDATED", "User updated"],
  ["USER_SUSPENDED", "User suspended"],
  ["USER_REACTIVATED", "User reactivated"],
  ["USER_DELETED", "User deleted"],
  ["BUSINESS_CREATED", "Business created"],
  ["BUSINESS_UPDATED", "Business updated"],
  ["BUSINESS_SUSPENDED", "Business suspended"],
  ["BUSINESS_REACTIVATED", "Business reactivated"],
  ["BUSINESS_DEACTIVATED", "Business deactivated"],
  ["CA_ACCESS_GRANTED", "CA access granted"],
  ["CA_VERIFICATION_RECORDED", "CA verification recorded"],
  ["CA_VERIFICATION_WITHDRAWN", "CA verification withdrawn"],
  ["CA_STATUS_ACTIVE", "CA reactivated"],
  ["CA_STATUS_SUSPENDED", "CA suspended"],
  ["CA_STATUS_REVOKED", "CA revoked"],
  ["CA_PROFILE_UPDATED", "CA profile updated"],
  ["CA_ASSIGNED_WORKSPACE", "CA assigned to business"],
  ["CA_UNASSIGNED_WORKSPACE", "CA unassigned"],
  ["CA_PASSWORD_RESET", "CA password reset"],
];

function actionTone(action) {
  if (action.includes("DELETED") || action.includes("REVOKED") || action.includes("DEACTIVATED") || action.includes("SUSPENDED")) {
    return "text-red-300";
  }
  if (action.includes("CREATED") || action.includes("GRANTED") || action.includes("REACTIVATED") || action.includes("RECORDED")) {
    return "text-emerald-300";
  }
  return "text-slate-300";
}

function metadataSummary(event) {
  if (!event.metadata) return "—";
  try {
    const parsed = typeof event.metadata === "string" ? JSON.parse(event.metadata) : event.metadata;
    const parts = [];
    if (parsed.name) parts.push(String(parsed.name));
    if (parsed.email) parts.push(String(parsed.email));
    if (parsed.reason) parts.push(`reason: ${parsed.reason}`);
    if (parsed.note) parts.push(`note: ${parsed.note}`);
    if (parsed.businessId) parts.push(`business #${parsed.businessId}`);
    if (parsed.membershipNumber) parts.push(String(parsed.membershipNumber));
    if (parsed.changes) parts.push(`${Object.keys(parsed.changes).length} field change(s)`);
    return parts.length ? parts.join(" · ") : "—";
  } catch {
    return "—";
  }
}

export default function AdminAuditLog() {
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState(null);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin", "auditLog", search, action, offset],
    queryFn: () => api.admin.auditLog({
      search: search.trim() || undefined,
      action: action || undefined,
      limit: PAGE_SIZE,
      offset,
    }),
    retry: false,
  });

  const events = Array.isArray(data) ? data : [];

  const exportCsv = () => {
    const header = ["timestamp", "administrator", "email", "action", "entity_type", "entity_id", "metadata"];
    const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const rows = events.map((entry) => [
      entry.event?.createdAt,
      entry.actorName,
      entry.actorEmail,
      entry.event?.action,
      entry.event?.entityType,
      entry.event?.entityId,
      entry.event?.metadata,
    ].map(escape).join(","));
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `prava-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AdminLayout title="Audit Log" subtitle="Append-only record of sensitive administrative operations.">
      <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
        <div className="flex flex-col gap-3 border-b border-slate-800/70 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setOffset(0);
                }}
                placeholder="Search action, entity type or entity id…"
                aria-label="Search audit events"
                className="h-9 border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600"
              />
            </div>
            <select
              value={action}
              onChange={(event) => {
                setAction(event.target.value);
                setOffset(0);
              }}
              className="h-9 rounded-lg border border-slate-800 bg-[#06090F] px-3 text-xs text-white focus:border-blue-500/60 focus:outline-none sm:w-60"
              aria-label="Filter by action"
            >
              {ACTIONS.map(([value, label]) => (
                <option key={value || "all"} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={events.length === 0} className="border-slate-800 text-xs text-slate-300">
            <Download className="mr-1.5 size-3.5" />
            Export this page
          </Button>
        </div>

        <div className="flex items-start gap-2 border-b border-slate-800/70 bg-[#06090F] px-4 py-2.5">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-400" />
          <p className="text-[10px] leading-4 text-slate-500">
            Audit events are written by the server on each governed operation. No application API can update or delete
            them; the table is read-only for every role, including administrators.
          </p>
        </div>

        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded-xl bg-slate-800/40" />
            ))}
          </div>
        ) : isError ? (
          <div className="p-6 text-sm text-red-300">
            <p className="font-semibold">Audit log could not be loaded</p>
            <p className="mt-1 text-xs text-red-200/80">{error?.message}</p>
            <Button variant="outline" size="sm" onClick={refetch} className="mt-3 border-slate-700 text-xs">Retry</Button>
          </div>
        ) : events.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <ScrollText className="size-8 text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-white">No audit events in this view</p>
            <p className="mt-1 text-xs text-slate-500">
              Administrative changes appear here as they happen. Adjust the filters to widen the search.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                  <th className="px-3 py-2.5 font-semibold">Administrator</th>
                  <th className="px-3 py-2.5 font-semibold">Action</th>
                  <th className="px-3 py-2.5 font-semibold">Entity</th>
                  <th className="px-3 py-2.5 font-semibold">Details</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Raw</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {events.map((entry) => {
                  const event = entry.event ?? {};
                  const key = event.id ?? `${event.action}-${event.createdAt}`;
                  return (
                    <tr key={key} className="hover:bg-white/[0.02]">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[10px] text-slate-400">
                        {event.createdAt ? new Date(event.createdAt).toLocaleString("en-IN") : "—"}
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-slate-200">{entry.actorName || "Administrator"}</p>
                        <p className="text-[10px] text-slate-500">{entry.actorEmail || "—"}</p>
                      </td>
                      <td className={`px-3 py-3 font-mono text-[10px] font-semibold ${actionTone(event.action ?? "")}`}>
                        {String(event.action || "").replaceAll("_", " ")}
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-slate-300">{String(event.entityType || "").replaceAll("_", " ")}</p>
                        <p className="font-mono text-[10px] text-slate-500">#{event.entityId ?? "—"}</p>
                      </td>
                      <td className="max-w-[260px] px-3 py-3 text-[10px] text-slate-400">{metadataSummary(event)}</td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[10px] text-slate-400 hover:bg-slate-800"
                          onClick={() => setExpanded(expanded === key ? null : key)}
                        >
                          {expanded === key ? "Hide" : "View"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {expanded ? (
              <div className="border-t border-slate-800/70 bg-[#06090F] p-4">
                <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-500">Event metadata</p>
                <pre className="max-h-64 overflow-auto rounded-lg border border-slate-800 bg-black/40 p-3 font-mono text-[10px] leading-5 text-slate-300">
                  {(() => {
                    const entry = events.find((row) => (row.event?.id ?? `${row.event?.action}-${row.event?.createdAt}`) === expanded);
                    if (!entry?.event?.metadata) return "No metadata recorded.";
                    try {
                      return JSON.stringify(JSON.parse(entry.event.metadata), null, 2);
                    } catch {
                      return entry.event.metadata;
                    }
                  })()}
                </pre>
              </div>
            ) : null}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-800/70 px-4 py-3 text-[11px] text-slate-500">
          <span>
            {events.length === 0 ? "No events" : `Showing ${offset + 1}–${offset + events.length}`}
            {isFetching ? " · refreshing…" : ""}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              className="h-7 border-slate-800 text-[11px] text-slate-300"
            >
              Newer
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={events.length < PAGE_SIZE}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
              className="h-7 border-slate-800 text-[11px] text-slate-300"
            >
              Older
            </Button>
          </div>
        </div>
      </section>
    </AdminLayout>
  );
}
