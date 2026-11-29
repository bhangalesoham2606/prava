import AdminLayout from "@/components/AdminLayout";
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
import {
  AlertTriangle,
  Building2,
  FileText,
  Mail,
  Pencil,
  Phone,
  Plus,
  Scale,
  Search,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";

const PAGE_SIZE = 25;
const inputClass =
  "h-9 w-full rounded-lg border border-slate-800 bg-[#06090F] px-3 text-xs text-white placeholder:text-slate-600 focus:border-blue-500/60 focus:outline-none";

const STATUS_TONES = {
  active: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  suspended: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  deactivated: "border-slate-600/40 bg-slate-700/20 text-slate-400",
};

function StatusBadge({ status }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${STATUS_TONES[status] ?? STATUS_TONES.active}`}>
      {status}
    </span>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-semibold text-slate-300">{label}</span>
      {children}
      {hint ? <span className="block text-[10px] text-slate-500">{hint}</span> : null}
    </label>
  );
}

const emptyBusiness = {
  name: "",
  legalName: "",
  businessType: "Private Limited Company",
  industry: "",
  email: "",
  phone: "",
  gstStatus: "registered",
  gstin: "",
  pan: "",
  addressLine1: "",
  city: "",
  state: "",
  postalCode: "",
  country: "IN",
  currency: "INR",
  financialYear: "2025-26",
  ownerUserId: "",
};

export default function AdminBusinesses() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [caFilter, setCaFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyBusiness);
  const [assignTo, setAssignTo] = useState(null);
  const [assignCa, setAssignCa] = useState("");
  const [assignNotes, setAssignNotes] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [reason, setReason] = useState("");

  const businessesQuery = useQuery({
    queryKey: ["admin", "businesses", search, status, caFilter, offset],
    queryFn: () => api.admin.businesses({
      search,
      status,
      caId: caFilter || undefined,
      limit: PAGE_SIZE,
      offset,
    }),
    retry: false,
  });

  const ownersQuery = useQuery({
    queryKey: ["admin", "users", "owner-picker"],
    queryFn: () => api.admin.users({ role: "user", status: "active", limit: 100 }),
    retry: false,
  });

  const casQuery = useQuery({
    queryKey: ["admin", "listCas"],
    queryFn: () => api.admin.listCas(),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: ["admin", "businessDetail", detailId],
    queryFn: () => api.admin.businessDetail(detailId),
    enabled: Boolean(detailId),
    retry: false,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", "businesses"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    if (detailId) queryClient.invalidateQueries({ queryKey: ["admin", "businessDetail", detailId] });
  };

  const createBusiness = useMutation({
    mutationFn: (body) => api.admin.createBusiness(body),
    onSuccess: (result) => {
      toast.success(`Business "${result.name}" created.`);
      setCreateOpen(false);
      setForm(emptyBusiness);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const updateBusiness = useMutation({
    mutationFn: ({ id, body }) => api.admin.updateBusiness(id, body),
    onSuccess: () => {
      toast.success("Business information updated.");
      setEditingId(null);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const setBusinessStatus = useMutation({
    mutationFn: ({ id, nextStatus, note }) => api.admin.setBusinessStatus(id, { status: nextStatus, reason: note }),
    onSuccess: (_data, variables) => {
      toast.success(`Business ${variables.nextStatus === "deactivated" ? "deactivated" : variables.nextStatus}.`);
      setConfirm(null);
      setReason("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const assign = useMutation({
    mutationFn: (body) => api.admin.assignCaToBusiness(body),
    onSuccess: () => {
      toast.success("Chartered Accountant assigned.");
      setAssignTo(null);
      setAssignCa("");
      setAssignNotes("");
      queryClient.invalidateQueries({ queryKey: ["admin", "listCas"] });
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const unassign = useMutation({
    mutationFn: (body) => api.admin.unassignCaFromBusiness(body),
    onSuccess: () => {
      toast.success("Assignment removed. The CA loses access immediately.");
      queryClient.invalidateQueries({ queryKey: ["admin", "listCas"] });
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const deleteBusiness = useMutation({
    mutationFn: ({ id, reason: deactivationReason }) => api.admin.deleteBusiness(id, { reason: deactivationReason }),
    onSuccess: () => {
      toast.success("Business deactivated. Financial records and audit history are preserved.");
      setConfirm(null);
      setDetailId(null);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const data = businessesQuery.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const total = data?.total ?? 0;
  const owners = ownersQuery.data?.items ?? [];
  const cas = casQuery.data ?? [];
  const detail = detailQuery.data;

  const openEdit = (biz) => {
    setForm({
      name: biz.name || "",
      legalName: biz.legalName || "",
      businessType: biz.businessType || "",
      industry: biz.industry || "",
      email: biz.email || "",
      phone: biz.phone || "",
      gstStatus: biz.gstStatus || "not_registered",
      gstin: biz.gstin || "",
      pan: biz.pan || "",
      addressLine1: biz.addressLine1 || "",
      city: biz.city || "",
      state: biz.state || "",
      postalCode: biz.postalCode || "",
      country: biz.country || "IN",
      currency: biz.currency || "INR",
      financialYear: biz.financialYear || "2025-26",
      ownerUserId: String(biz.ownerUserId || ""),
    });
    setEditingId(biz.id);
  };

  return (
    <AdminLayout title="Business Management" subtitle="Create, inspect and govern business workspaces, owners and CA assignments.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["all", "All businesses", counts.all, "text-white"],
          ["active", "Active", counts.active, "text-emerald-300"],
          ["suspended", "Suspended", counts.suspended, "text-amber-300"],
          ["deactivated", "Deactivated", counts.deactivated, "text-slate-400"],
        ].map(([key, label, value, tone]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setStatus(key);
              setOffset(0);
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              status === key ? "border-blue-500/40 bg-blue-500/[0.07]" : "border-slate-800/80 bg-[#0B0F19] hover:border-slate-700"
            }`}
            aria-pressed={status === key}
          >
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{label}</p>
            <p className={`mt-1.5 font-mono text-2xl font-bold ${tone}`}>{value ?? 0}</p>
          </button>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
        <div className="flex flex-col gap-3 border-b border-slate-800/70 p-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setOffset(0);
                }}
                placeholder="Search name, GSTIN or PAN…"
                aria-label="Search businesses"
                className="h-9 border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600"
              />
            </div>
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setOffset(0);
              }}
              className={`${inputClass} sm:w-40`}
              aria-label="Filter by business status"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="deactivated">Deactivated</option>
            </select>
            <select
              value={caFilter}
              onChange={(event) => {
                setCaFilter(event.target.value);
                setOffset(0);
              }}
              className={`${inputClass} sm:w-56`}
              aria-label="Filter by assigned CA"
            >
              <option value="">All assigned CAs</option>
              {cas.map((ca) => (
                <option key={ca.userId} value={ca.userId}>
                  {ca.fullName}
                </option>
              ))}
            </select>
          </div>
          <Button size="sm" onClick={() => { setForm(emptyBusiness); setCreateOpen(true); }} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
            <Plus className="mr-1.5 size-3.5" />
            Create business
          </Button>
        </div>

        {businessesQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-xl bg-slate-800/40" />
            ))}
          </div>
        ) : businessesQuery.isError ? (
          <div className="p-6 text-sm text-red-300">
            <p className="font-semibold">Businesses could not be loaded</p>
            <p className="mt-1 text-xs text-red-200/80">{businessesQuery.error?.message}</p>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <Building2 className="size-8 text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-white">No businesses match this view</p>
            <p className="mt-1 text-xs text-slate-500">Adjust the filters or create a new business workspace.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5 font-semibold">Business</th>
                  <th className="px-3 py-2.5 font-semibold">GSTIN / PAN</th>
                  <th className="px-3 py-2.5 font-semibold">Owner</th>
                  <th className="px-3 py-2.5 font-semibold">Assigned CAs</th>
                  <th className="px-3 py-2.5 font-semibold">Docs</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {items.map((biz) => (
                  <tr key={biz.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setDetailId(biz.id)} className="text-left">
                        <p className="font-medium text-slate-100 hover:text-blue-300">{biz.name}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">{biz.businessType} · {biz.industry}</p>
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-mono text-[10px] text-slate-300">{biz.gstin || "No GSTIN"}</p>
                      <p className="font-mono text-[10px] text-slate-500">{biz.pan || "No PAN"}</p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="text-slate-200">{biz.ownerName || "—"}</p>
                      <p className="text-[10px] text-slate-500">{biz.ownerEmail || "—"}</p>
                    </td>
                    <td className="px-3 py-3">
                      {biz.assignedCas?.length ? (
                        <div className="flex flex-wrap gap-1">
                          {biz.assignedCas.map((ca) => (
                            <span key={ca.userId} className="rounded border border-slate-700 bg-slate-800/60 px-1.5 py-0.5 text-[10px] text-slate-300">
                              {ca.fullName}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[10px] italic text-slate-500">Unassigned</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-300">{biz.documentCount ?? 0}</td>
                    <td className="px-3 py-3"><StatusBadge status={biz.status} /></td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button variant="ghost" size="sm" className="h-7 text-[11px] text-slate-300 hover:bg-slate-800" onClick={() => setDetailId(biz.id)}>
                          View
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-[11px] text-slate-300 hover:bg-slate-800" onClick={() => openEdit(biz)}>
                          <Pencil className="mr-1 size-3" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px] text-cyan-300 hover:bg-cyan-500/10"
                          onClick={() => {
                            setAssignTo(biz);
                            setAssignCa("");
                          }}
                        >
                          <UserCheck className="mr-1 size-3" />
                          Assign CA
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={`h-7 text-[11px] ${biz.status === "active" ? "text-amber-300 hover:bg-amber-500/10" : "text-emerald-300 hover:bg-emerald-500/10"}`}
                          onClick={() => {
                            setConfirm({ type: biz.status === "active" ? "suspend" : "reactivate", business: biz });
                            setReason("");
                          }}
                        >
                          {biz.status === "active" ? "Suspend" : "Reactivate"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px] text-red-300 hover:bg-red-500/10"
                          onClick={() => {
                            setConfirm({ type: "deactivate", business: biz });
                            setReason("");
                          }}
                        >
                          Deactivate
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-800/70 px-4 py-3 text-[11px] text-slate-500">
          <span>{total === 0 ? "No businesses" : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}`}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} className="h-7 border-slate-800 text-[11px]">Previous</Button>
            <Button variant="outline" size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset((value) => value + PAGE_SIZE)} className="h-7 border-slate-800 text-[11px]">Next</Button>
          </div>
        </div>
      </section>

      <BusinessFormDialog
        open={createOpen || Boolean(editingId)}
        onOpenChange={(open) => {
          if (!open) {
            setCreateOpen(false);
            setEditingId(null);
          }
        }}
        mode={editingId ? "edit" : "create"}
        form={form}
        setForm={setForm}
        owners={owners}
        pending={createBusiness.isPending || updateBusiness.isPending}
        onSubmit={() => {
          const body = {
            name: form.name.trim(),
            legalName: form.legalName.trim() || undefined,
            businessType: form.businessType.trim(),
            industry: form.industry.trim(),
            email: form.email.trim(),
            phone: form.phone.trim() || undefined,
            gstStatus: form.gstStatus,
            gstin: form.gstin.trim() || undefined,
            pan: form.pan.trim() || undefined,
            addressLine1: form.addressLine1.trim() || undefined,
            city: form.city.trim() || undefined,
            state: form.state.trim() || undefined,
            postalCode: form.postalCode.trim() || undefined,
            country: (form.country || "IN").toUpperCase(),
            currency: (form.currency || "INR").toUpperCase(),
            financialYear: form.financialYear.trim() || "2025-26",
          };
          if (editingId) updateBusiness.mutate({ id: editingId, body });
          else createBusiness.mutate({ ...body, ownerUserId: Number(form.ownerUserId) });
        }}
      />

      <Dialog open={Boolean(assignTo)} onOpenChange={(open) => (!open ? setAssignTo(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Assign a Chartered Accountant</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              {assignTo?.name} · the assignment grants access to this workspace only. Removing it revokes access immediately.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              assign.mutate({
                caUserId: Number(assignCa),
                businessId: assignTo.id,
                notes: assignNotes.trim() || undefined,
              });
            }}
          >
            <Field label="Chartered Accountant">
              <select value={assignCa} onChange={(event) => setAssignCa(event.target.value)} required className={inputClass}>
                <option value="">Select a verified professional</option>
                {cas.map((ca) => (
                  <option key={ca.userId} value={ca.userId} disabled={ca.status !== "active"}>
                    {ca.fullName} — {ca.membershipNumber}{ca.status !== "active" ? ` (${ca.status})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assignment note (optional)">
              <Textarea
                value={assignNotes}
                onChange={(event) => setAssignNotes(event.target.value)}
                maxLength={500}
                rows={3}
                className="border-slate-800 bg-[#06090F] text-xs text-white"
                placeholder="e.g. Lead CA for quarterly GST review"
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setAssignTo(null)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={assign.isPending || !assignCa} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {assign.isPending ? "Assigning…" : "Confirm assignment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detailId)} onOpenChange={(open) => (!open ? setDetailId(null) : undefined)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">{detail?.business?.name || "Business detail"}</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              {detail?.business ? `${detail.business.businessType} · ${detail.business.industry}` : "Loading workspace records…"}
            </DialogDescription>
          </DialogHeader>
          {detailQuery.isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-slate-800/40" />
          ) : detailQuery.isError ? (
            <p className="text-xs text-red-300">{detailQuery.error?.message}</p>
          ) : detail ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={detail.business.status} />
                <span className="font-mono text-[10px] text-slate-500">GSTIN {detail.business.gstin || "—"} · PAN {detail.business.pan || "—"}</span>
              </div>

              <dl className="grid gap-3 rounded-xl border border-slate-800 bg-[#06090F] p-3 sm:grid-cols-2">
                {[
                  ["Legal name", detail.business.legalName || "—"],
                  ["Business email", detail.business.email || "—"],
                  ["Contact number", detail.business.phone || "—"],
                  ["Registered address", [detail.business.addressLine1, detail.business.city, detail.business.state, detail.business.postalCode].filter(Boolean).join(", ") || "—"],
                  ["Financial year", detail.business.financialYear],
                  ["Currency", detail.business.currency],
                  ["Owner", detail.owner?.name || "—"],
                  ["Owner account", detail.owner?.accountStatus || "—"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[9px] font-mono uppercase tracking-wider text-slate-500">{label}</dt>
                    <dd className="mt-0.5 break-words text-[11px] text-slate-200">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  ["Documents", detail.documentStats?.total ?? 0, `${detail.documentStats?.needsReview ?? 0} need review`],
                  ["Tasks", detail.taskSummary?.total ?? 0, `${detail.taskSummary?.open ?? 0} open`],
                  ["Assigned CAs", detail.assignedCas?.length ?? 0, "professionals"],
                ].map(([label, value, hint]) => (
                  <div key={label} className="rounded-xl border border-slate-800 bg-[#06090F] p-3">
                    <p className="text-[9px] font-mono uppercase tracking-wider text-slate-500">{label}</p>
                    <p className="mt-1 font-mono text-lg font-bold text-white">{value}</p>
                    <p className="text-[10px] text-slate-500">{hint}</p>
                  </div>
                ))}
              </div>

              <div>
                <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <Scale className="size-3.5" />
                  Assigned Chartered Accountants
                </h3>
                {(detail.assignedCas ?? []).length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-800 px-3 py-2.5">
                    <p className="text-[11px] text-slate-500">No professional is assigned to this workspace.</p>
                    <Button
                      size="sm"
                      className="h-7 bg-blue-600 text-[11px] text-white hover:bg-blue-500"
                      onClick={() => {
                        setAssignTo(detail.business);
                        setAssignCa("");
                        setDetailId(null);
                      }}
                    >
                      Assign CA
                    </Button>
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.assignedCas.map((ca) => (
                      <li key={ca.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2">
                        <div>
                          <p className="text-[11px] font-medium text-slate-100">{ca.fullName}</p>
                          <p className="text-[10px] text-slate-500">
                            {ca.membershipNumber} · {ca.verified ? "verified" : "verification pending"} · {ca.status}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px] text-red-300 hover:bg-red-500/10"
                          disabled={unassign.isPending}
                          onClick={() => unassign.mutate({ caUserId: ca.userId, businessId: detail.business.id })}
                        >
                          Remove assignment
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Workspace members</h3>
                {(detail.members ?? []).length === 0 ? (
                  <p className="text-[11px] text-slate-500">No workspace membership recorded.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.members.map((member) => (
                      <li key={`${member.id}-${member.role}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2 text-[11px]">
                        <span className="text-slate-200">{member.name || member.email}</span>
                        <span className="font-mono text-[10px] text-slate-500">{member.role}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Recent administrative activity</h3>
                {(detail.recentAudit ?? []).length === 0 ? (
                  <p className="text-[11px] text-slate-500">No administrative action has been recorded for this business.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.recentAudit.map((entry) => (
                      <li key={entry.event?.id} className="rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2">
                        <p className="text-[11px] text-slate-200">{String(entry.event?.action || "").replaceAll("_", " ")}</p>
                        <p className="text-[10px] text-slate-500">
                          {entry.actorName || "Administrator"} · {new Date(entry.event?.createdAt).toLocaleString("en-IN")}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(confirm)} onOpenChange={(open) => (!open ? setConfirm(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-white">
              <AlertTriangle className={confirm?.type === "deactivate" ? "size-4 text-red-400" : "size-4 text-amber-400"} />
              {confirm?.type === "deactivate"
                ? "Deactivate this business?"
                : confirm?.type === "suspend"
                  ? "Suspend this business?"
                  : "Reactivate this business?"}
            </DialogTitle>
            <DialogDescription className="text-[11px] leading-5 text-slate-400">
              {confirm?.type === "deactivate" ? (
                <>
                  Deactivation is a reversible soft delete. The workspace stops serving its members and CAs, but every
                  invoice, document, task, approval and audit record is retained. Nothing is permanently erased.
                </>
              ) : confirm?.type === "suspend" ? (
                <>Members and assigned CAs lose workspace access while the suspension is in force. Financial records remain intact.</>
              ) : (
                <>The workspace becomes accessible to its members and assigned CAs again.</>
              )}
            </DialogDescription>
          </DialogHeader>
          {confirm ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2 text-[11px]">
                <p className="font-semibold text-white">{confirm.business.name}</p>
                <p className="text-slate-500">Owner: {confirm.business.ownerName || "—"}</p>
              </div>
              <Field label="Reason (recorded in the audit log)">
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={500}
                  rows={3}
                  className="border-slate-800 bg-[#06090F] text-xs text-white"
                  placeholder="State the reason for this administrative change."
                />
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={setBusinessStatus.isPending || deleteBusiness.isPending}
                  onClick={() => {
                    const nextStatus = confirm.type === "deactivate" ? "deactivated" : confirm.type === "suspend" ? "suspended" : "active";
                    const note = reason.trim() || `Administrative change to ${nextStatus}`;
                    if (confirm.type === "deactivate") deleteBusiness.mutate({ id: confirm.business.id, reason: note });
                    else setBusinessStatus.mutate({ id: confirm.business.id, nextStatus, note });
                  }}
                  className={confirm.type === "reactivate" ? "bg-emerald-600 text-xs text-white hover:bg-emerald-500" : "bg-amber-600 text-xs text-white hover:bg-amber-500"}
                >
                  {setBusinessStatus.isPending || deleteBusiness.isPending ? "Applying…" : "Confirm"}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

function BusinessFormDialog({ open, onOpenChange, mode, form, setForm, owners, pending, onSubmit }) {
  const update = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm text-white">
            <Building2 className="size-4 text-blue-400" />
            {mode === "edit" ? "Edit business information" : "Create a business workspace"}
          </DialogTitle>
          <DialogDescription className="text-[11px] text-slate-400">
            {mode === "edit"
              ? "Changes are recorded in the administrative audit log."
              : "The workspace is created against an existing business-user account as owner."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Trade / display name">
              <Input value={form.name} onChange={update("name")} required minLength={2} maxLength={160} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Legal business name">
              <Input value={form.legalName} onChange={update("legalName")} maxLength={200} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Business type">
              <Input value={form.businessType} onChange={update("businessType")} required maxLength={96} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Industry">
              <Input value={form.industry} onChange={update("industry")} required maxLength={120} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Business email">
              <Input type="email" value={form.email} onChange={update("email")} required className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Contact number">
              <Input value={form.phone} onChange={update("phone")} maxLength={32} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="GST registration status">
              <select value={form.gstStatus} onChange={update("gstStatus")} className={inputClass}>
                <option value="registered">Registered</option>
                <option value="pending">Pending</option>
                <option value="not_registered">Not registered</option>
              </select>
            </Field>
            <Field label="GSTIN" hint="15 characters, validated server-side.">
              <Input value={form.gstin} onChange={update("gstin")} maxLength={15} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs uppercase text-white" placeholder="27AABCP8821F1Z2" />
            </Field>
            <Field label="PAN" hint="Format ABCDE1234F.">
              <Input value={form.pan} onChange={update("pan")} maxLength={10} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs uppercase text-white" placeholder="AABCP8821F" />
            </Field>
            <Field label="Financial year">
              <Input value={form.financialYear} onChange={update("financialYear")} maxLength={32} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Registered address">
              <Input value={form.addressLine1} onChange={update("addressLine1")} maxLength={200} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="City">
              <Input value={form.city} onChange={update("city")} maxLength={96} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="State">
              <Input value={form.state} onChange={update("state")} maxLength={96} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Postal code">
              <Input value={form.postalCode} onChange={update("postalCode")} maxLength={24} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <Field label="Country (ISO-2)">
              <Input value={form.country} onChange={update("country")} maxLength={2} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs uppercase text-white" />
            </Field>
            <Field label="Currency (ISO-3)">
              <Input value={form.currency} onChange={update("currency")} maxLength={3} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs uppercase text-white" />
            </Field>
          </div>

          {mode === "create" ? (
            <Field label="Business owner" hint="Only active business-user accounts are listed.">
              <select value={form.ownerUserId} onChange={update("ownerUserId")} required className={inputClass}>
                <option value="">Select the owner account</option>
                {owners.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name || owner.email} — {owner.email}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={pending || form.name.trim().length < 2 || !form.email.includes("@") || (mode === "create" && !form.ownerUserId)} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
              {pending ? "Saving…" : mode === "edit" ? "Save changes" : "Create business"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
