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
  BadgeCheck,
  KeyRound,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";

const inputClass =
  "h-9 w-full rounded-lg border border-slate-800 bg-[#06090F] px-3 text-xs text-white placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none";

function Field({ label, children, hint }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-semibold text-slate-300">{label}</span>
      {children}
      {hint ? <span className="block text-[10px] text-slate-500">{hint}</span> : null}
    </label>
  );
}

function StatusBadge({ status }) {
  const tone =
    status === "active"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
      : status === "suspended"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
        : "border-red-500/30 bg-red-500/10 text-red-300";
  return <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${tone}`}>{status}</span>;
}

const emptyCreate = {
  fullName: "",
  email: "",
  phone: "",
  membershipNumber: "",
  firmName: "",
  specialization: "GST, Direct Tax & Corporate Audit",
  initialPassword: "",
  bio: "",
  businessId: "",
};

export default function AdminCaManagement() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [verificationFilter, setVerificationFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreate);
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [verifyTarget, setVerifyTarget] = useState(null);
  const [verifyNote, setVerifyNote] = useState("");
  const [assignTarget, setAssignTarget] = useState(null);
  const [assignBusiness, setAssignBusiness] = useState("");
  const [assignNotes, setAssignNotes] = useState("");
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [reason, setReason] = useState("");

  const casQuery = useQuery({
    queryKey: ["admin", "listCas"],
    queryFn: () => api.admin.listCas(),
    retry: false,
  });

  const businessesQuery = useQuery({
    queryKey: ["admin", "businesses", "ca-picker"],
    queryFn: () => api.admin.businesses({ limit: 100, status: "active" }),
    retry: false,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", "listCas"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "businesses"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
  };

  const grant = useMutation({
    mutationFn: (body) => api.admin.grantCaAccess(body),
    onSuccess: (result) => {
      toast.success(`CA access granted to ${result.fullName}. Record manual verification before the CA can sign in.`);
      setCreateOpen(false);
      setCreateForm(emptyCreate);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const updateDetails = useMutation({
    mutationFn: (body) => api.admin.updateCaDetails(body),
    onSuccess: () => {
      toast.success("Professional details updated.");
      setEditTarget(null);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const verify = useMutation({
    mutationFn: (body) => api.admin.verifyCa(body),
    onSuccess: (_data, variables) => {
      toast.success(variables.verified ? "Manual professional verification recorded." : "Verification withdrawn.");
      setVerifyTarget(null);
      setVerifyNote("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const setStatus = useMutation({
    mutationFn: (body) => api.admin.updateCaStatus(body),
    onSuccess: (_data, variables) => {
      toast.success(`Professional access ${variables.status}.`);
      setConfirm(null);
      setReason("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const assign = useMutation({
    mutationFn: (body) => api.admin.assignCaToBusiness(body),
    onSuccess: () => {
      toast.success("Business assigned.");
      setAssignTarget(null);
      setAssignBusiness("");
      setAssignNotes("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const unassign = useMutation({
    mutationFn: (body) => api.admin.unassignCaFromBusiness(body),
    onSuccess: () => {
      toast.success("Assignment removed. Access to that business is revoked immediately.");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const resetPassword = useMutation({
    mutationFn: (body) => api.admin.resetCaPassword(body),
    onSuccess: () => {
      toast.success("CA password reset. The action is recorded in the audit log.");
      setResetTarget(null);
      setNewPassword("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const cas = casQuery.data ?? [];
  const businesses = businessesQuery.data?.items ?? [];

  const filtered = cas.filter((ca) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q
      || ca.fullName?.toLowerCase().includes(q)
      || ca.email?.toLowerCase().includes(q)
      || ca.membershipNumber?.toLowerCase().includes(q)
      || (ca.firmName ?? "").toLowerCase().includes(q);
    const matchesStatus = statusFilter === "all" || ca.status === statusFilter;
    const matchesVerification =
      verificationFilter === "all"
      || (verificationFilter === "verified" && ca.verified)
      || (verificationFilter === "pending" && !ca.verified);
    return matchesSearch && matchesStatus && matchesVerification;
  });

  const activeCount = cas.filter((ca) => ca.status === "active").length;
  const pendingVerification = cas.filter((ca) => !ca.verified).length;
  const assignmentCount = cas.reduce((sum, ca) => sum + (ca.assignedBusinesses?.length ?? 0), 0);

  return (
    <AdminLayout title="CA Management" subtitle="Professional onboarding, manual verification, workspace assignment and access revocation.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Registered CAs", cas.length, "text-white"],
          ["Active", activeCount, "text-emerald-300"],
          ["Verification pending", pendingVerification, "text-amber-300"],
          ["Active assignments", assignmentCount, "text-cyan-300"],
        ].map(([label, value, tone]) => (
          <div key={label} className="rounded-2xl border border-slate-800/80 bg-[#0B0F19] p-4">
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{label}</p>
            <p className={`mt-1.5 font-mono text-2xl font-bold ${tone}`}>{value}</p>
          </div>
        ))}
      </div>

      {pendingVerification > 0 ? (
        <section className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-4">
          <p className="flex items-center gap-2 text-xs font-semibold text-amber-100">
            <ShieldCheck className="size-4" />
            {pendingVerification} professional profile{pendingVerification === 1 ? "" : "s"} awaiting manual verification
          </p>
          <p className="mt-1 text-[10px] leading-4 text-amber-100/70">
            These accounts cannot sign in to the CA portal until an administrator records the certificate-of-practice
            check. Prava has no ICAI integration and never claims automatic verification.
          </p>
        </section>
      ) : null}

      <section className="rounded-2xl border border-slate-800/80 bg-[#0B0F19]">
        <div className="flex flex-col gap-3 border-b border-slate-800/70 p-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, email, ICAI number…"
                aria-label="Search Chartered Accountants"
                className="h-9 border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600"
              />
            </div>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`${inputClass} sm:w-40`} aria-label="Filter by professional status">
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="revoked">Revoked</option>
            </select>
            <select value={verificationFilter} onChange={(event) => setVerificationFilter(event.target.value)} className={`${inputClass} sm:w-44`} aria-label="Filter by verification">
              <option value="all">All verification</option>
              <option value="verified">Verified</option>
              <option value="pending">Pending</option>
            </select>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
            <Plus className="mr-1.5 size-3.5" />
            Add Chartered Accountant
          </Button>
        </div>

        {casQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-20 animate-pulse rounded-xl bg-slate-800/40" />
            ))}
          </div>
        ) : casQuery.isError ? (
          <div className="p-6 text-sm text-red-300">
            <p className="font-semibold">CA directory could not be loaded</p>
            <p className="mt-1 text-xs text-red-200/80">{casQuery.error?.message}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <UserCheck className="size-8 text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-white">No professional profiles match this view</p>
            <p className="mt-1 text-xs text-slate-500">Add a Chartered Accountant to begin professional onboarding.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-800/50">
            {filtered.map((ca) => (
              <li key={ca.userId} className="p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 gap-3">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-cyan-500/20 bg-cyan-500/10 text-xs font-bold text-cyan-300">
                      {(ca.fullName || "CA").slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-white">{ca.fullName}</p>
                        <StatusBadge status={ca.status} />
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          ca.verified
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                        }`}>
                          <BadgeCheck className="size-3" />
                          {ca.verified ? "verified" : "verification pending"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {ca.email}{ca.phone ? ` · ${ca.phone}` : ""}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-slate-500">
                        {ca.membershipNumber} · {ca.firmName || "Independent practice"} · {ca.specialization}
                      </p>
                      {ca.verifiedAt ? (
                        <p className="mt-0.5 text-[10px] text-emerald-300/80">
                          Verified {new Date(ca.verifiedAt).toLocaleDateString("en-IN")}
                          {ca.verificationNote ? ` — ${ca.verificationNote}` : ""}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(ca.assignedBusinesses ?? []).length === 0 ? (
                          <span className="text-[10px] italic text-slate-500">No assigned businesses</span>
                        ) : (
                          ca.assignedBusinesses.map((assignment) => (
                            <span key={assignment.businessId} className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-[10px] text-slate-300">
                              {assignment.businessName}
                              <button
                                type="button"
                                onClick={() => unassign.mutate({ caUserId: ca.userId, businessId: assignment.businessId })}
                                className="ml-0.5 text-red-300 hover:text-red-200"
                                aria-label={`Remove assignment to ${assignment.businessName}`}
                                title="Remove assignment"
                              >
                                ×
                              </button>
                            </span>
                          ))
                        )}
                      </div>
                      <p className="mt-2 font-mono text-[10px] text-slate-500">
                        {ca.workload?.reviews ?? 0} reviews recorded · {ca.workload?.approvals ?? 0} approvals
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-start gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 border-slate-800 text-[11px] text-slate-200"
                      onClick={() => {
                        setVerifyTarget(ca);
                        setVerifyNote(ca.verificationNote || "");
                      }}
                    >
                      <ShieldCheck className="mr-1 size-3" />
                      Verify
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 border-slate-800 text-[11px] text-slate-200"
                      onClick={() => {
                        setEditTarget(ca);
                        setEditForm({
                          fullName: ca.fullName || "",
                          email: ca.email || "",
                          phone: ca.phone || "",
                          membershipNumber: ca.membershipNumber || "",
                          firmName: ca.firmName || "",
                          specialization: ca.specialization || "",
                          bio: ca.bio || "",
                        });
                      }}
                    >
                      <Pencil className="mr-1 size-3" />
                      Edit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 border-slate-800 text-[11px] text-slate-200"
                      onClick={() => setAssignTarget(ca)}
                    >
                      <UserCheck className="mr-1 size-3" />
                      Assign
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 border-slate-800 text-[11px] text-slate-200"
                      onClick={() => setResetTarget(ca)}
                    >
                      <KeyRound className="mr-1 size-3" />
                      Password
                    </Button>
                    {ca.status === "active" ? (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 border-amber-500/30 text-[11px] text-amber-300"
                          onClick={() => {
                            setConfirm({ ca, next: "suspended" });
                            setReason("");
                          }}
                        >
                          Suspend
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 border-red-500/30 text-[11px] text-red-300"
                          onClick={() => {
                            setConfirm({ ca, next: "revoked" });
                            setReason("");
                          }}
                        >
                          Revoke
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-emerald-500/30 text-[11px] text-emerald-300"
                        onClick={() => {
                          setConfirm({ ca, next: "active" });
                          setReason("");
                        }}
                      >
                        Reactivate
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Create CA */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Add a Chartered Accountant</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              Creates the professional account and login credential. Verification is recorded separately after the manual
              certificate-of-practice check.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              grant.mutate({
                fullName: createForm.fullName.trim(),
                email: createForm.email.trim(),
                phone: createForm.phone.trim() || undefined,
                membershipNumber: createForm.membershipNumber.trim(),
                firmName: createForm.firmName.trim() || undefined,
                specialization: createForm.specialization.trim() || undefined,
                bio: createForm.bio.trim() || undefined,
                initialPassword: createForm.initialPassword,
                assignedBusinessIds: createForm.businessId ? [Number(createForm.businessId)] : [],
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full legal name">
                <Input value={createForm.fullName} onChange={(event) => setCreateForm((prev) => ({ ...prev, fullName: event.target.value }))} required minLength={2} maxLength={160} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" placeholder="CA Rajesh Verma, FCA" />
              </Field>
              <Field label="Email address">
                <Input type="email" value={createForm.email} onChange={(event) => setCreateForm((prev) => ({ ...prev, email: event.target.value }))} required className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Phone">
                <Input value={createForm.phone} onChange={(event) => setCreateForm((prev) => ({ ...prev, phone: event.target.value }))} maxLength={32} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="ICAI membership number">
                <Input value={createForm.membershipNumber} onChange={(event) => setCreateForm((prev) => ({ ...prev, membershipNumber: event.target.value }))} required minLength={3} maxLength={64} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs text-white" placeholder="ICAI #409212" />
              </Field>
              <Field label="Firm / practice">
                <Input value={createForm.firmName} onChange={(event) => setCreateForm((prev) => ({ ...prev, firmName: event.target.value }))} maxLength={160} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Initial password" hint="Minimum 8 characters; hashed before storage.">
                <Input type="password" value={createForm.initialPassword} onChange={(event) => setCreateForm((prev) => ({ ...prev, initialPassword: event.target.value }))} required minLength={8} autoComplete="new-password" className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Specialisation">
                <Input value={createForm.specialization} onChange={(event) => setCreateForm((prev) => ({ ...prev, specialization: event.target.value }))} maxLength={200} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Initial client assignment (optional)">
                <select value={createForm.businessId} onChange={(event) => setCreateForm((prev) => ({ ...prev, businessId: event.target.value }))} className={inputClass}>
                  <option value="">No initial assignment</option>
                  {businesses.map((biz) => (
                    <option key={biz.id} value={biz.id}>{biz.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Professional biography">
              <Textarea value={createForm.bio} onChange={(event) => setCreateForm((prev) => ({ ...prev, bio: event.target.value }))} maxLength={1000} rows={3} className="border-slate-800 bg-[#06090F] text-xs text-white" placeholder="Practice experience and areas of expertise." />
            </Field>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={grant.isPending || createForm.fullName.trim().length < 2 || !createForm.email.includes("@") || createForm.membershipNumber.trim().length < 3 || createForm.initialPassword.length < 8} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {grant.isPending ? "Creating…" : "Create CA account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit CA */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => (!open ? setEditTarget(null) : undefined)}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Edit professional information</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">{editTarget?.fullName}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              updateDetails.mutate({ caUserId: editTarget.userId, ...editForm });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name">
                <Input value={editForm.fullName} onChange={(event) => setEditForm((prev) => ({ ...prev, fullName: event.target.value }))} required minLength={2} maxLength={160} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Email">
                <Input type="email" value={editForm.email} onChange={(event) => setEditForm((prev) => ({ ...prev, email: event.target.value }))} required className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Phone">
                <Input value={editForm.phone} onChange={(event) => setEditForm((prev) => ({ ...prev, phone: event.target.value }))} maxLength={32} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Membership number">
                <Input value={editForm.membershipNumber} onChange={(event) => setEditForm((prev) => ({ ...prev, membershipNumber: event.target.value }))} required minLength={3} maxLength={64} className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs text-white" />
              </Field>
              <Field label="Firm / practice">
                <Input value={editForm.firmName} onChange={(event) => setEditForm((prev) => ({ ...prev, firmName: event.target.value }))} maxLength={160} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <Field label="Specialisation">
                <Input value={editForm.specialization} onChange={(event) => setEditForm((prev) => ({ ...prev, specialization: event.target.value }))} maxLength={200} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
            </div>
            <Field label="Professional biography">
              <Textarea value={editForm.bio} onChange={(event) => setEditForm((prev) => ({ ...prev, bio: event.target.value }))} maxLength={1000} rows={3} className="border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setEditTarget(null)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={updateDetails.isPending} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {updateDetails.isPending ? "Saving…" : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Verify */}
      <Dialog open={Boolean(verifyTarget)} onOpenChange={(open) => (!open ? setVerifyTarget(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Record manual professional verification</DialogTitle>
            <DialogDescription className="text-[11px] leading-5 text-slate-400">
              Confirm that you have inspected {verifyTarget?.fullName}'s certificate of practice and ICAI membership
              ({verifyTarget?.membershipNumber}). This records an attributable administrative decision; it is not an
              automated verification.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="Verification note (optional)">
              <Textarea value={verifyNote} onChange={(event) => setVerifyNote(event.target.value)} maxLength={500} rows={3} className="border-slate-800 bg-[#06090F] text-xs text-white" placeholder="e.g. Certificate of practice checked on 12 Nov 2026." />
            </Field>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setVerifyTarget(null)}>Cancel</Button>
              {verifyTarget?.verified ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={verify.isPending}
                  onClick={() => verify.mutate({ caUserId: verifyTarget.userId, verified: false, note: verifyNote.trim() })}
                  className="bg-red-600 text-xs text-white hover:bg-red-500"
                >
                  Withdraw verification
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={verify.isPending}
                  onClick={() => verify.mutate({ caUserId: verifyTarget.userId, verified: true, note: verifyNote.trim() })}
                  className="bg-emerald-600 text-xs text-white hover:bg-emerald-500"
                >
                  Record verification
                </Button>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Assign */}
      <Dialog open={Boolean(assignTarget)} onOpenChange={(open) => (!open ? setAssignTarget(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Assign a business to {assignTarget?.fullName}</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              The professional gains read access to this workspace's documents, workings and tasks. Removal revokes it.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              assign.mutate({ caUserId: assignTarget.userId, businessId: Number(assignBusiness), notes: assignNotes.trim() || undefined });
            }}
          >
            <Field label="Business">
              <select value={assignBusiness} onChange={(event) => setAssignBusiness(event.target.value)} required className={inputClass}>
                <option value="">Select an active business</option>
                {businesses.map((biz) => (
                  <option key={biz.id} value={biz.id}>{biz.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Assignment note (optional)">
              <Input value={assignNotes} onChange={(event) => setAssignNotes(event.target.value)} maxLength={500} className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" placeholder="e.g. Quarterly GST review" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setAssignTarget(null)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={assign.isPending || !assignBusiness} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {assign.isPending ? "Assigning…" : "Assign business"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset password */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(open) => (!open ? setResetTarget(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Reset CA password</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              Sets a new password for {resetTarget?.fullName}. The plaintext is never stored or returned.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              resetPassword.mutate({ caUserId: resetTarget.userId, newPassword });
            }}
          >
            <Field label="New password" hint="Minimum 8 characters.">
              <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} required autoComplete="new-password" className="h-9 border-slate-800 bg-[#06090F] text-xs text-white" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setResetTarget(null)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={resetPassword.isPending || newPassword.length < 8} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {resetPassword.isPending ? "Updating…" : "Update password"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Status confirmation */}
      <Dialog open={Boolean(confirm)} onOpenChange={(open) => (!open ? setConfirm(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-white">
              <AlertTriangle className={confirm?.next === "suspended" ? "size-4 text-amber-400" : confirm?.next === "revoked" ? "size-4 text-red-400" : "size-4 text-emerald-400"} />
              {confirm?.next === "suspended" ? "Suspend professional access?" : confirm?.next === "revoked" ? "Revoke professional access?" : "Reactivate professional access?"}
            </DialogTitle>
            <DialogDescription className="text-[11px] leading-5 text-slate-400">
              {confirm?.next === "suspended"
                ? "The CA is signed out of the portal and cannot record decisions. Existing observations and assignments are preserved."
                : confirm?.next === "revoked"
                  ? "Revocation blocks portal access. Historical review observations remain immutable and attributable."
                  : "The professional can use the CA portal again. Assignments remain unchanged."}
            </DialogDescription>
          </DialogHeader>
          {confirm ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2 text-[11px]">
                <p className="font-semibold text-white">{confirm.ca.fullName}</p>
                <p className="text-slate-500">{confirm.ca.membershipNumber}</p>
              </div>
              <Field label="Reason (recorded in the audit log)">
                <Textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} className="border-slate-800 bg-[#06090F] text-xs text-white" />
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ caUserId: confirm.ca.userId, status: confirm.next, reason: reason.trim() })}
                  className={confirm.next === "active" ? "bg-emerald-600 text-xs text-white hover:bg-emerald-500" : confirm.next === "revoked" ? "bg-red-600 text-xs text-white hover:bg-red-500" : "bg-amber-600 text-xs text-white hover:bg-amber-500"}
                >
                  {setStatus.isPending ? "Applying…" : "Confirm"}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
