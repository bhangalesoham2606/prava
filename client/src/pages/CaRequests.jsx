import CaLayout from "@/components/CaLayout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, MessageSquare, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatusBadge,
  formatDateTime,
  inputClass,
} from "@/components/ca/CaUI";

const PRIORITY_TONES = { high: "red", medium: "amber", low: "neutral" };
const STATE_TONES = { open: "amber", resolved: "emerald", dismissed: "neutral" };

export default function CaRequests() {
  const queryClient = useQueryClient();
  const [state, setState] = useState("all");
  const [businessId, setBusinessId] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    businessId: "",
    type: "missing_information",
    title: "",
    description: "",
    priority: "medium",
  });

  const clientsQuery = useQuery({
    queryKey: ["ca", "clients", "", "all"],
    queryFn: () => api.ca.clients({ search: "", compliance: "all" }),
    retry: false,
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "requests", state, businessId],
    queryFn: () => api.ca.requests({ state, businessId: businessId || undefined }),
    retry: false,
  });

  const clients = clientsQuery.data?.items ?? [];

  const createRequest = useMutation({
    mutationFn: (body) => api.ca.createRequest(body),
    onSuccess: () => {
      toast.success("Request recorded and visible to the business.");
      setOpen(false);
      setForm({ businessId: "", type: "missing_information", title: "", description: "", priority: "medium" });
      queryClient.invalidateQueries({ queryKey: ["ca", "requests"] });
      queryClient.invalidateQueries({ queryKey: ["ca", "client"] });
    },
    onError: (err) => toast.error(err.message),
  });

  const counts = data?.counts ?? { open: 0, resolved: 0, dismissed: 0 };

  return (
    <CaLayout title="Client Requests" subtitle="Structured requests for missing documents and clarifications, tracked to resolution.">
      <div className="grid grid-cols-3 gap-3">
        {[
          ["open", "Open requests"],
          ["resolved", "Provided / resolved"],
          ["dismissed", "Dismissed"],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={state === key}
            onClick={() => setState(state === key ? "all" : key)}
            className={`rounded-2xl border p-4 text-left transition ${
              state === key ? "border-cyan-500/40 bg-cyan-500/[0.07]" : "border-slate-800/80 bg-[#0A0F16] hover:border-slate-700"
            }`}
          >
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{label}</p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-white">{counts[key] ?? 0}</p>
          </button>
        ))}
      </div>

      <Panel
        title="Requests to clients"
        description="Each request is stored as an action item in the client's workspace. Resolution is recorded by the business."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={businessId}
              onChange={(event) => setBusinessId(event.target.value)}
              className={`${inputClass} w-48`}
              aria-label="Filter requests by business"
            >
              <option value="">All clients</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
            <select value={state} onChange={(event) => setState(event.target.value)} className={`${inputClass} w-36`} aria-label="Filter by state">
              <option value="all">All states</option>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <Button size="sm" onClick={() => setOpen(true)} className="bg-cyan-600 text-xs text-white hover:bg-cyan-500">
              <MessageSquarePlus className="mr-1.5 size-3.5" />
              New request
            </Button>
          </div>
        }
      >
        {isLoading ? (
          <LoadingBlock label="Loading requests…" />
        ) : isError ? (
          <ErrorBlock message={error?.message} onRetry={refetch} />
        ) : (data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No requests in this view"
            description="Ask a client for a missing document or a clarification. The request stays open until the business resolves it."
            action={
              <Button size="sm" onClick={() => setOpen(true)} className="bg-cyan-600 text-xs text-white hover:bg-cyan-500">
                Create the first request
              </Button>
            }
          />
        ) : (
          <ul className="space-y-2.5">
            {data.items.map((item) => (
              <li key={item.id} className="rounded-xl border border-slate-800/80 bg-slate-900/25 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100">{item.title}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      {item.businessName || `Business #${item.businessId}`}
                      {item.taskId ? ` · task #${item.taskId}` : ""} · {String(item.type).replaceAll("_", " ")}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge tone={PRIORITY_TONES[item.priority] ?? "neutral"}>{item.priority}</StatusBadge>
                    <StatusBadge tone={STATE_TONES[item.status] ?? "neutral"}>
                      {item.status === "resolved" ? "provided" : item.status}
                    </StatusBadge>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[11px] leading-5 text-slate-300">{item.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-slate-800/70 pt-2 text-[10px] text-slate-500">
                  <span>Raised {formatDateTime(item.createdAt)}</span>
                  {item.resolvedAt ? <span className="text-emerald-300">Resolved {formatDateTime(item.resolvedAt)}</span> : null}
                  <Link
                    href={`/ca/clients/${item.businessId}`}
                    className="inline-flex items-center gap-0.5 font-semibold text-cyan-300 hover:text-cyan-200"
                  >
                    Open client
                    <ArrowUpRight className="size-3" />
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg border-slate-800 bg-[#0A0F16] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">New client request</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              Only clients assigned to you can be selected. The business receives the request in its Action Center.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              createRequest.mutate({
                businessId: Number(form.businessId),
                type: form.type,
                title: form.title.trim(),
                description: form.description.trim(),
                priority: form.priority,
              });
            }}
          >
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Client</span>
              <select
                value={form.businessId}
                onChange={(event) => setForm((prev) => ({ ...prev, businessId: event.target.value }))}
                required
                className={inputClass}
              >
                <option value="">Select an assigned client</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Type</span>
              <select
                value={form.type}
                onChange={(event) => setForm((prev) => ({ ...prev, type: event.target.value }))}
                className={inputClass}
              >
                <option value="missing_information">Missing document / information</option>
                <option value="review_document">Document correction</option>
                <option value="review_reconciliation">Reconciliation clarification</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Subject</span>
              <Input
                value={form.title}
                onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                minLength={5}
                maxLength={200}
                required
                className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                placeholder="e.g. Bank statement for September is missing"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Details</span>
              <Textarea
                value={form.description}
                onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
                minLength={10}
                maxLength={2000}
                rows={4}
                required
                className="border-slate-800 bg-[#06090F] text-xs text-white"
                placeholder="State what is required and why it matters for the review."
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-300">Priority</span>
              <select
                value={form.priority}
                onChange={(event) => setForm((prev) => ({ ...prev, priority: event.target.value }))}
                className={inputClass}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  createRequest.isPending
                  || !form.businessId
                  || form.title.trim().length < 5
                  || form.description.trim().length < 10
                }
                className="bg-cyan-600 text-xs text-white hover:bg-cyan-500"
              >
                {createRequest.isPending ? "Sending…" : "Send request"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </CaLayout>
  );
}
