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
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  UserRound,
  UserX,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";

const PAGE_SIZE = 25;

const inputClass =
  "h-9 w-full rounded-lg border border-slate-800 bg-[#06090F] px-3 text-xs text-white placeholder:text-slate-600 focus:border-blue-500/60 focus:outline-none";

const ROLE_LABEL = { user: "Business user", ca: "Chartered Accountant", admin: "Platform administrator" };

function RoleBadge({ role }) {
  const tone = role === "admin" ? "border-blue-500/30 bg-blue-500/10 text-blue-300"
    : role === "ca" ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
      : "border-slate-700 bg-slate-800/60 text-slate-300";
  return <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${tone}`}>{ROLE_LABEL[role] ?? role}</span>;
}

function AccountBadge({ status }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
      status === "suspended"
        ? "border-red-500/30 bg-red-500/10 text-red-300"
        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
    }`}>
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

export default function AdminUsers() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [offset, setOffset] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [reason, setReason] = useState("");
  const [createForm, setCreateForm] = useState({
    name: "",
    email: "",
    phone: "",
    role: "user",
    password: "",
    businessId: "",
    membershipRole: "member",
    membershipNumber: "",
    firmName: "",
    specialization: "",
    bio: "",
  });
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "", role: "user" });

  const usersQuery = useQuery({
    queryKey: ["admin", "users", search, role, status, offset],
    queryFn: () => api.admin.users({ search, role, status, limit: PAGE_SIZE, offset }),
    retry: false,
  });

  const businessesQuery = useQuery({
    queryKey: ["admin", "businesses", "picker"],
    queryFn: () => api.admin.businesses({ limit: 100, status: "active" }),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: ["admin", "userDetail", detailId],
    queryFn: () => api.admin.userDetail(detailId),
    enabled: Boolean(detailId),
    retry: false,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    if (detailId) queryClient.invalidateQueries({ queryKey: ["admin", "userDetail", detailId] });
  };

  const createUser = useMutation({
    mutationFn: (body) => api.admin.createUser(body),
    onSuccess: (result) => {
      toast.success(
        result.verificationStatus === "pending"
          ? "CA account created. Record manual professional verification before sign-in."
          : `Account created for ${result.email}.`,
      );
      setCreateOpen(false);
      setCreateForm({
        name: "",
        email: "",
        phone: "",
        role: "user",
        password: "",
        businessId: "",
        membershipRole: "member",
        membershipNumber: "",
        firmName: "",
        specialization: "",
        bio: "",
      });
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const updateUser = useMutation({
    mutationFn: ({ id, body }) => api.admin.updateUser(id, body),
    onSuccess: () => {
      toast.success("User details updated.");
      setEditOpen(false);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const setUserStatus = useMutation({
    mutationFn: ({ id, nextStatus, note }) => api.admin.setUserStatus(id, { status: nextStatus, reason: note }),
    onSuccess: (_data, variables) => {
      toast.success(variables.nextStatus === "suspended" ? "Account suspended." : "Account reactivated.");
      setConfirm(null);
      setReason("");
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const deleteUser = useMutation({
    mutationFn: (id) => api.admin.deleteUser(id),
    onSuccess: () => {
      toast.success("Account deleted. The related audit entries were preserved or the deletion was refused.");
      setConfirm(null);
      setDetailId(null);
      invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  const data = usersQuery.data;
  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const total = data?.total ?? 0;
  const businesses = businessesQuery.data?.items ?? [];
  const detail = detailQuery.data;

  const openEdit = (user) => {
    setEditForm({
      name: user.name || "",
      email: user.email || "",
      phone: user.phone || "",
      role: user.role === "admin" ? "admin" : "user",
    });
    setEditOpen(true);
  };

  return (
    <AdminLayout title="User Management" subtitle="Provision, inspect, suspend and delete platform accounts. Passwords are never displayed.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["all", "All users", counts.all],
          ["user", "Business users", counts.user],
          ["ca", "Chartered accountants", counts.ca],
          ["admin", "Administrators", counts.admin],
          ["suspended", "Suspended", counts.suspended],
        ].map(([key, label, value]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setOffset(0);
              if (key === "suspended") {
                setStatus(status === "suspended" ? "all" : "suspended");
              } else if (key === "all") {
                setRole("all");
                setStatus("all");
              } else {
                setRole(key);
                setStatus("all");
              }
            }}
            className="rounded-2xl border border-slate-800/80 bg-[#0B0F19] p-4 text-left transition hover:border-slate-700"
          >
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{label}</p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-white">{value ?? 0}</p>
          </button>
        ))}
      </div>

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
                placeholder="Search by name, email or phone…"
                aria-label="Search users"
                className="h-9 border-slate-800 bg-[#06090F] pl-8 text-xs text-white placeholder:text-slate-600"
              />
            </div>
            <select
              value={role}
              onChange={(event) => {
                setRole(event.target.value);
                setOffset(0);
              }}
              className={`${inputClass} sm:w-48`}
              aria-label="Filter users by role"
            >
              <option value="all">All roles</option>
              <option value="user">Business users</option>
              <option value="ca">Chartered accountants</option>
              <option value="admin">Administrators</option>
            </select>
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setOffset(0);
              }}
              className={`${inputClass} sm:w-40`}
              aria-label="Filter users by account status"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
            <Plus className="mr-1.5 size-3.5" />
            Create user
          </Button>
        </div>

        {usersQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-xl bg-slate-800/40" />
            ))}
          </div>
        ) : usersQuery.isError ? (
          <div className="p-6 text-sm text-red-300">
            <p className="font-semibold">Users could not be loaded</p>
            <p className="mt-1 text-xs text-red-200/80">{usersQuery.error?.message}</p>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <UserRound className="size-8 text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-white">No accounts match this view</p>
            <p className="mt-1 text-xs text-slate-500">Adjust the search or filters, or create a new user account.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-3 py-2.5 font-semibold">Role</th>
                  <th className="px-3 py-2.5 font-semibold">Account</th>
                  <th className="px-3 py-2.5 font-semibold">Businesses</th>
                  <th className="px-3 py-2.5 font-semibold">Created</th>
                  <th className="px-3 py-2.5 font-semibold">Last sign-in</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {items.map((user) => (
                  <tr key={user.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setDetailId(user.id)}
                        className="text-left"
                      >
                        <p className="font-medium text-slate-100 hover:text-blue-300">{user.name || "Unnamed account"}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                          <Mail className="size-3" aria-hidden="true" />
                          {user.email || "No email"}
                          {user.phone ? (
                            <>
                              <span className="mx-1 text-slate-700">·</span>
                              <Phone className="size-3" aria-hidden="true" />
                              {user.phone}
                            </>
                          ) : null}
                        </p>
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <RoleBadge role={user.role} />
                      {user.role === "ca" ? (
                        <p className={`mt-1 text-[10px] ${user.caVerified ? "text-emerald-300" : "text-amber-300"}`}>
                          {user.caVerified ? "verified" : "verification pending"}
                          {user.caStatus && user.caStatus !== "active" ? ` · ${user.caStatus}` : ""}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3">
                      <AccountBadge status={user.accountStatus} />
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-300">{user.businessCount ?? 0}</td>
                    <td className="px-3 py-3 font-mono text-[10px] text-slate-500">
                      {user.createdAt ? new Date(user.createdAt).toLocaleDateString("en-IN") : "—"}
                    </td>
                    <td className="px-3 py-3 font-mono text-[10px] text-slate-500">
                      {user.lastSignedIn ? new Date(user.lastSignedIn).toLocaleDateString("en-IN") : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px] text-slate-300 hover:bg-slate-800"
                          onClick={() => {
                            setDetailId(user.id);
                            openEdit(user);
                          }}
                        >
                          <Pencil className="mr-1 size-3" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={`h-7 text-[11px] ${user.accountStatus === "suspended" ? "text-emerald-300 hover:bg-emerald-500/10" : "text-amber-300 hover:bg-amber-500/10"}`}
                          onClick={() => {
                            setConfirm({ type: user.accountStatus === "suspended" ? "reactivate" : "suspend", user });
                            setReason("");
                          }}
                        >
                          <UserX className="mr-1 size-3" />
                          {user.accountStatus === "suspended" ? "Reactivate" : "Suspend"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px] text-red-300 hover:bg-red-500/10"
                          onClick={() => {
                            setConfirm({ type: "delete", user });
                            setReason("");
                          }}
                        >
                          <Trash2 className="mr-1 size-3" />
                          Delete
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
          <span>
            {total === 0 ? "No accounts" : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}`}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              className="h-7 border-slate-800 text-[11px] text-slate-300"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
              className="h-7 border-slate-800 text-[11px] text-slate-300"
            >
              Next
            </Button>
          </div>
        </div>
      </section>

      {/* Create user */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-white">
              <UserCog className="size-4 text-blue-400" />
              Create a platform account
            </DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              The initial password is hashed before storage and is never returned by the API. Share it with the user
              through a secure channel.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              createUser.mutate({
                name: createForm.name.trim(),
                email: createForm.email.trim(),
                phone: createForm.phone.trim() || undefined,
                role: createForm.role,
                password: createForm.password,
                businessId: createForm.businessId ? Number(createForm.businessId) : undefined,
                membershipRole: createForm.membershipRole,
                membershipNumber: createForm.role === "ca" ? createForm.membershipNumber.trim() : undefined,
                firmName: createForm.role === "ca" ? createForm.firmName.trim() || undefined : undefined,
                specialization: createForm.role === "ca" ? createForm.specialization.trim() || undefined : undefined,
                bio: createForm.role === "ca" ? createForm.bio.trim() || undefined : undefined,
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name">
                <Input
                  value={createForm.name}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, name: event.target.value }))}
                  required
                  minLength={2}
                  maxLength={160}
                  className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                />
              </Field>
              <Field label="Email address">
                <Input
                  type="email"
                  value={createForm.email}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, email: event.target.value }))}
                  required
                  className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                />
              </Field>
              <Field label="Phone (optional)">
                <Input
                  value={createForm.phone}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, phone: event.target.value }))}
                  maxLength={32}
                  className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                />
              </Field>
              <Field label="Role" hint="CA accounts require a recorded manual verification before sign-in.">
                <select
                  value={createForm.role}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, role: event.target.value }))}
                  className={inputClass}
                >
                  <option value="user">Business user</option>
                  <option value="ca">Chartered Accountant</option>
                  <option value="admin">Platform administrator</option>
                </select>
              </Field>
              <Field label="Initial password" hint="Minimum 10 characters.">
                <Input
                  type="password"
                  value={createForm.password}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, password: event.target.value }))}
                  required
                  minLength={10}
                  maxLength={256}
                  autoComplete="new-password"
                  className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                />
              </Field>
              {createForm.role === "user" ? (
                <>
                  <Field label="Attach to business (optional)">
                    <select
                      value={createForm.businessId}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, businessId: event.target.value }))}
                      className={inputClass}
                    >
                      <option value="">No workspace membership</option>
                      {businesses.map((biz) => (
                        <option key={biz.id} value={biz.id}>
                          {biz.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Workspace role">
                    <select
                      value={createForm.membershipRole}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, membershipRole: event.target.value }))}
                      className={inputClass}
                    >
                      <option value="member">Member</option>
                      <option value="admin">Workspace admin</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </Field>
                </>
              ) : null}
            </div>

            {createForm.role === "ca" ? (
              <div className="space-y-3 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.05] p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
                  <ShieldCheck className="size-3.5" />
                  Professional details
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="ICAI membership number">
                    <Input
                      value={createForm.membershipNumber}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, membershipNumber: event.target.value }))}
                      required
                      minLength={3}
                      maxLength={64}
                      className="h-9 border-slate-800 bg-[#06090F] font-mono text-xs text-white"
                      placeholder="ICAI #409212"
                    />
                  </Field>
                  <Field label="Firm / practice">
                    <Input
                      value={createForm.firmName}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, firmName: event.target.value }))}
                      maxLength={160}
                      className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                    />
                  </Field>
                  <Field label="Specialisation">
                    <Input
                      value={createForm.specialization}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, specialization: event.target.value }))}
                      maxLength={200}
                      className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                      placeholder="GST, Direct Tax & Audit"
                    />
                  </Field>
                  <Field label="Professional biography">
                    <Input
                      value={createForm.bio}
                      onChange={(event) => setCreateForm((prev) => ({ ...prev, bio: event.target.value }))}
                      maxLength={1000}
                      className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
                    />
                  </Field>
                </div>
                <p className="text-[10px] leading-4 text-cyan-100/70">
                  The CA account is created with verification pending. Assign businesses and record verification from CA
                  Management. Prava never claims automated ICAI verification.
                </p>
              </div>
            ) : null}

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  createUser.isPending
                  || createForm.name.trim().length < 2
                  || !createForm.email.includes("@")
                  || createForm.password.length < 10
                  || (createForm.role === "ca" && createForm.membershipNumber.trim().length < 3)
                }
                className="bg-blue-600 text-xs text-white hover:bg-blue-500"
              >
                {createUser.isPending ? "Creating…" : "Create account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Detail drawer */}
      <Dialog open={Boolean(detailId)} onOpenChange={(open) => (!open ? setDetailId(null) : undefined)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Account detail</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">Persisted profile, memberships and recent audit entries.</DialogDescription>
          </DialogHeader>
          {detailQuery.isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-slate-800/40" />
          ) : detailQuery.isError ? (
            <p className="text-xs text-red-300">{detailQuery.error?.message}</p>
          ) : detail ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-800 bg-[#06090F] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-white">{detail.user.name || "Unnamed account"}</p>
                    <p className="text-[11px] text-slate-400">{detail.user.email || "No email"}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">{detail.user.phone || "No phone"}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <RoleBadge role={detail.user.role} />
                    <AccountBadge status={detail.user.accountStatus} />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" className="h-7 border-slate-800 text-[11px]" onClick={() => openEdit(detail.user)}>
                    <Pencil className="mr-1 size-3" />
                    Edit details
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className={`h-7 text-[11px] ${detail.user.accountStatus === "suspended" ? "border-emerald-500/30 text-emerald-300" : "border-amber-500/30 text-amber-300"}`}
                    onClick={() => {
                      setConfirm({ type: detail.user.accountStatus === "suspended" ? "reactivate" : "suspend", user: detail.user });
                      setReason("");
                    }}
                  >
                    {detail.user.accountStatus === "suspended" ? "Reactivate account" : "Suspend account"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 border-red-500/30 text-[11px] text-red-300"
                    onClick={() => {
                      setConfirm({ type: "delete", user: detail.user });
                      setReason("");
                    }}
                  >
                    <Trash2 className="mr-1 size-3" />
                    Delete account
                  </Button>
                </div>
              </div>

              <div>
                <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <Building2 className="size-3.5" />
                  Workspace memberships
                </h3>
                {detail.memberships.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No workspace membership is recorded.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.memberships.map((membership) => (
                      <li key={`${membership.businessId}-${membership.role}`} className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2 text-[11px]">
                        <span className="text-slate-200">{membership.businessName}</span>
                        <span className="font-mono text-[10px] text-slate-500">{membership.role}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {detail.caProfile ? (
                <div>
                  <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <ShieldCheck className="size-3.5" />
                    Professional profile
                  </h3>
                  <dl className="grid gap-2 rounded-xl border border-slate-800 bg-[#06090F] p-3 sm:grid-cols-2">
                    {[
                      ["Membership number", detail.caProfile.membershipNumber],
                      ["Professional status", detail.caProfile.status],
                      ["Verification", detail.caProfile.verifiedAt ? `Verified ${new Date(detail.caProfile.verifiedAt).toLocaleDateString("en-IN")}` : "Pending"],
                      ["Assigned businesses", detail.caProfile.assignedBusinessIds?.length ?? 0],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-[9px] font-mono uppercase tracking-wider text-slate-500">{label}</dt>
                        <dd className="mt-0.5 text-[11px] text-slate-200">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-1.5 text-[10px] text-slate-500">
                    Professional verification and CA status are managed from CA Management.
                  </p>
                </div>
              ) : null}

              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Recent audit entries</h3>
                {(detail.audit ?? []).length === 0 ? (
                  <p className="text-[11px] text-slate-500">No administrative audit entry references this account.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.audit.map((entry) => (
                      <li key={`${typeof entry.event?.id === "number" ? entry.event.id : entry.event?._id ?? Math.random()}`} className="rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2">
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

      {/* Edit user */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-lg border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="text-sm text-white">Edit account details</DialogTitle>
            <DialogDescription className="text-[11px] text-slate-400">
              Role changes between business user and administrator are recorded. CA roles are managed from CA Management.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!detailId) return;
              updateUser.mutate({
                id: detailId,
                body: {
                  name: editForm.name.trim(),
                  email: editForm.email.trim(),
                  phone: editForm.phone.trim() || null,
                  ...(detail?.user?.role === "ca" ? {} : { role: editForm.role }),
                },
              });
            }}
          >
            <Field label="Full name">
              <Input
                value={editForm.name}
                onChange={(event) => setEditForm((prev) => ({ ...prev, name: event.target.value }))}
                required
                minLength={2}
                maxLength={160}
                className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              />
            </Field>
            <Field label="Email address">
              <Input
                type="email"
                value={editForm.email}
                onChange={(event) => setEditForm((prev) => ({ ...prev, email: event.target.value }))}
                required
                className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              />
            </Field>
            <Field label="Phone">
              <Input
                value={editForm.phone}
                onChange={(event) => setEditForm((prev) => ({ ...prev, phone: event.target.value }))}
                maxLength={32}
                className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              />
            </Field>
            {detail?.user?.role === "ca" ? (
              <p className="rounded-lg border border-slate-800 bg-[#06090F] p-2 text-[10px] text-slate-400">
                This account holds professional access. Edit firm, membership and specialisation in CA Management.
              </p>
            ) : (
              <Field label="Platform role" hint="You cannot change your own role.">
                <select
                  value={editForm.role}
                  onChange={(event) => setEditForm((prev) => ({ ...prev, role: event.target.value }))}
                  className={inputClass}
                >
                  <option value="user">Business user</option>
                  <option value="admin">Platform administrator</option>
                </select>
              </Field>
            )}
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={updateUser.isPending} className="bg-blue-600 text-xs text-white hover:bg-blue-500">
                {updateUser.isPending ? "Saving…" : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirmation */}
      <Dialog open={Boolean(confirm)} onOpenChange={(open) => (!open ? setConfirm(null) : undefined)}>
        <DialogContent className="max-w-md border-slate-800 bg-[#0B0F19] text-slate-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-white">
              <AlertTriangle className={`size-4 ${confirm?.type === "delete" ? "text-red-400" : "text-amber-400"}`} />
              {confirm?.type === "delete"
                ? "Delete this account?"
                : confirm?.type === "suspend"
                  ? "Suspend this account?"
                  : "Reactivate this account?"}
            </DialogTitle>
            <DialogDescription className="text-[11px] leading-5 text-slate-400">
              {confirm?.type === "delete" ? (
                <>
                  Deleting removes the account and its memberships. The server refuses deletion when the account owns a
                  business, uploaded financial documents, created tasks, recorded review history or administrative audit
                  entries. In those cases suspend the account instead so history is preserved.
                </>
              ) : confirm?.type === "suspend" ? (
                <>
                  Suspension blocks all authenticated API access immediately. The account, its data and audit history are
                  retained. {confirm?.user?.role === "ca" ? "Professional status is managed separately in CA Management." : ""}
                </>
              ) : (
                <>The account regains access to the platform. Its memberships and historical records are unchanged.</>
              )}
            </DialogDescription>
          </DialogHeader>
          {confirm ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-slate-800 bg-[#06090F] px-3 py-2 text-[11px]">
                <p className="font-semibold text-white">{confirm.user.name || confirm.user.email}</p>
                <p className="text-slate-500">{confirm.user.email} · {ROLE_LABEL[confirm.user.role] ?? confirm.user.role}</p>
              </div>
              {confirm.type !== "delete" ? (
                <Field label={confirm.type === "suspend" ? "Reason (recorded in the audit log)" : "Note (optional)"}>
                  <Textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={500}
                    rows={3}
                    className="border-slate-800 bg-[#06090F] text-xs text-white"
                    placeholder={confirm.type === "suspend" ? "e.g. Compliance review pending" : "e.g. Review completed"}
                  />
                </Field>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={setUserStatus.isPending || deleteUser.isPending}
                  onClick={() => {
                    if (confirm.type === "delete") deleteUser.mutate(confirm.user.id);
                    else setUserStatus.mutate({
                      id: confirm.user.id,
                      nextStatus: confirm.type === "suspend" ? "suspended" : "active",
                      note: reason.trim(),
                    });
                  }}
                  className={
                    confirm.type === "delete"
                      ? "bg-red-600 text-xs text-white hover:bg-red-500"
                      : confirm.type === "suspend"
                        ? "bg-amber-600 text-xs text-white hover:bg-amber-500"
                        : "bg-emerald-600 text-xs text-white hover:bg-emerald-500"
                  }
                >
                  {setUserStatus.isPending || deleteUser.isPending
                    ? "Applying…"
                    : confirm.type === "delete"
                      ? "Delete account"
                      : confirm.type === "suspend"
                        ? "Suspend account"
                        : "Reactivate account"}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
