import CaLayout from "@/components/CaLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Building2, Lock, ShieldCheck, UserCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatusBadge,
  formatDate,
  formatDateTime,
  inputClass,
} from "@/components/ca/CaUI";

export default function CaProfile() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "profile"],
    queryFn: () => api.ca.profile(),
    retry: false,
  });

  const [form, setForm] = useState({ phone: "", firmName: "", specialization: "", bio: "" });

  useEffect(() => {
    if (!data) return;
    setForm({
      phone: data.phone || "",
      firmName: data.firmName || "",
      specialization: data.specialization || "",
      bio: data.bio || "",
    });
  }, [data]);

  const save = useMutation({
    mutationFn: () => api.ca.updateProfile({
      phone: form.phone.trim() || null,
      firmName: form.firmName.trim() || null,
      specialization: form.specialization.trim() || undefined,
      bio: form.bio.trim() || null,
    }),
    onSuccess: () => {
      toast.success("Professional profile updated.");
      queryClient.invalidateQueries({ queryKey: ["ca", "profile"] });
      queryClient.invalidateQueries({ queryKey: ["ca", "dashboard"] });
    },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <CaLayout title="Professional Profile">
        <LoadingBlock label="Loading professional profile…" rows={2} />
      </CaLayout>
    );
  }

  if (isError) {
    return (
      <CaLayout title="Professional Profile">
        <ErrorBlock message={error?.message} onRetry={refetch} />
      </CaLayout>
    );
  }

  const verified = Boolean(data?.verifiedAt);

  return (
    <CaLayout title="Professional Profile" subtitle="Your recorded practice details and verification state.">
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Professional identity" className="lg:col-span-2">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="grid size-14 shrink-0 place-items-center rounded-2xl border border-cyan-500/25 bg-cyan-500/10 text-lg font-bold text-cyan-300">
              {(data?.fullName || "CA").slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-white">{data?.fullName || "Professional profile"}</h2>
              <p className="mt-0.5 text-xs text-slate-400">{data?.email}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusBadge tone={verified ? "emerald" : "amber"}>
                  <BadgeCheck className="size-3" />
                  {verified ? "Professionally verified" : "Verification pending"}
                </StatusBadge>
                <StatusBadge tone={data?.status === "active" ? "cyan" : "red"}>{data?.status}</StatusBadge>
                <span className="font-mono text-[10px] text-slate-500">{data?.membershipNumber}</span>
              </div>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Firm / practice</dt>
                  <dd className="mt-0.5 text-xs text-slate-200">{data?.firmName || "Not recorded"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Specialisation</dt>
                  <dd className="mt-0.5 text-xs text-slate-200">{data?.specialization || "Not recorded"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">ICAI membership number</dt>
                  <dd className="mt-0.5 font-mono text-xs text-slate-200">{data?.membershipNumber || "Not recorded"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Assigned businesses</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-200">
                    <Building2 className="size-3.5 text-cyan-400" />
                    {data?.assignedWorkspacesCount ?? 0}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Profile created</dt>
                  <dd className="mt-0.5 text-xs text-slate-200">{formatDate(data?.createdAt)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Last updated</dt>
                  <dd className="mt-0.5 text-xs text-slate-200">{formatDate(data?.updatedAt)}</dd>
                </div>
              </dl>
            </div>
          </div>
        </Panel>

        <Panel title="Verification" description="Prava does not claim automated ICAI verification.">
          <div className={`rounded-xl border p-3 ${verified ? "border-emerald-500/25 bg-emerald-500/[0.07]" : "border-amber-500/25 bg-amber-500/[0.07]"}`}>
            <p className={`flex items-center gap-1.5 text-xs font-semibold ${verified ? "text-emerald-200" : "text-amber-200"}`}>
              <ShieldCheck className="size-4" />
              {verified ? "Manual verification recorded" : "Manual verification pending"}
            </p>
            <p className="mt-1 text-[10px] leading-4 text-slate-400">
              {verified
                ? `An administrator recorded the manual certificate-of-practice check on ${formatDateTime(data.verifiedAt)}.`
                : "A Prava administrator must review your certificate of practice and record the outcome before professional access is complete."}
            </p>
            {data?.verificationNote ? (
              <p className="mt-2 rounded-lg border border-slate-800/70 bg-[#06090F] p-2 text-[10px] text-slate-300">
                {data.verificationNote}
              </p>
            ) : null}
          </div>
          <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-4 text-slate-500">
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            Membership number, professional status and verification are administrator-controlled and cannot be edited here.
          </p>
        </Panel>
      </div>

      <Panel title="Editable profile details" description="Contact and practice information you maintain yourself.">
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Phone</span>
            <Input
              value={form.phone}
              onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))}
              maxLength={32}
              className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              placeholder="+91 98200 12345"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">CA firm / practice name</span>
            <Input
              value={form.firmName}
              onChange={(event) => setForm((prev) => ({ ...prev, firmName: event.target.value }))}
              maxLength={160}
              className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              placeholder="Verma & Associates"
            />
          </label>
          <label className="block space-y-1 md:col-span-2">
            <span className="text-[11px] font-semibold text-slate-300">Specialisation</span>
            <Input
              value={form.specialization}
              onChange={(event) => setForm((prev) => ({ ...prev, specialization: event.target.value }))}
              maxLength={200}
              className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
              placeholder="GST, Direct Tax & Corporate Audit"
            />
          </label>
          <label className="block space-y-1 md:col-span-2">
            <span className="text-[11px] font-semibold text-slate-300">Professional biography</span>
            <Textarea
              value={form.bio}
              onChange={(event) => setForm((prev) => ({ ...prev, bio: event.target.value }))}
              maxLength={1000}
              rows={4}
              className="border-slate-800 bg-[#06090F] text-xs text-white"
              placeholder="Summarise your practice experience and areas of expertise."
            />
          </label>
          <div className="md:col-span-2 flex items-center justify-between gap-3 border-t border-slate-800/70 pt-3">
            <p className="text-[10px] text-slate-500">
              Signed in as a verified professional. Editable fields are recorded in the audit trail.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-slate-700 text-xs"
                onClick={() =>
                  setForm({
                    phone: data?.phone || "",
                    firmName: data?.firmName || "",
                    specialization: data?.specialization || "",
                    bio: data?.bio || "",
                  })
                }
              >
                Reset
              </Button>
              <Button type="submit" size="sm" disabled={save.isPending} className="bg-cyan-600 text-xs text-white hover:bg-cyan-500">
                {save.isPending ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </form>
      </Panel>

      <p className="flex items-center gap-1.5 text-[10px] text-slate-500">
        <UserCircle2 className="size-3.5" />
        Need to change your legal name or membership number? Contact Prava operations; those fields are administrator-controlled.
      </p>
    </CaLayout>
  );
}
