import { Loader2 } from "lucide-react";

export const inr = (minor) => {
  const value = Number(minor ?? 0);
  return `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

export const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const TONES = {
  neutral: "border-slate-700 bg-slate-800/60 text-slate-300",
  cyan: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  blue: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  emerald: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  red: "border-red-500/30 bg-red-500/10 text-red-300",
  violet: "border-violet-500/30 bg-violet-500/10 text-violet-300",
};

export function StatusBadge({ tone = "neutral", children, className = "" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${TONES[tone] ?? TONES.neutral} ${className}`}
    >
      {children}
    </span>
  );
}

export function decisionTone(decision) {
  if (decision === "approved") return "emerald";
  if (decision === "needs_revision") return "amber";
  if (decision === "rejected") return "red";
  return "neutral";
}

export function approvalTone(status) {
  switch (status) {
    case "approved":
    case "completed":
      return "emerald";
    case "approval_invalidated":
    case "rejected":
      return "red";
    case "changes_requested":
    case "awaiting_client_authorization":
      return "amber";
    case "awaiting_ca_review":
    case "under_ca_review":
      return "cyan";
    case "authorized_for_execution":
      return "violet";
    default:
      return "neutral";
  }
}

export function Panel({ title, description, actions, children, className = "", as: Tag = "section" }) {
  return (
    <Tag className={`rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-5 shadow-sm ${className}`}>
      {title || actions ? (
        <div className="mb-4 flex flex-col gap-3 border-b border-slate-800/70 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {title ? <h2 className="text-sm font-semibold text-white">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-[11px] text-slate-400">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = "cyan" }) {
  const accents = {
    cyan: "text-cyan-400 bg-cyan-500/10 border-cyan-500/20",
    emerald: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    amber: "text-amber-400 bg-amber-500/10 border-amber-500/20",
    red: "text-red-400 bg-red-500/10 border-red-500/20",
    blue: "text-blue-400 bg-blue-500/10 border-blue-500/20",
    violet: "text-violet-400 bg-violet-500/10 border-violet-500/20",
  };
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-400">{label}</p>
        {Icon ? (
          <span className={`grid size-7 place-items-center rounded-lg border ${accents[tone] ?? accents.cyan}`}>
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
        ) : null}
      </div>
      <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-white">{value ?? 0}</p>
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 px-5 py-10 text-center">
      {Icon ? <Icon className="size-7 text-slate-600" aria-hidden="true" /> : null}
      <p className="mt-3 text-sm font-semibold text-slate-200">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-[11px] leading-5 text-slate-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function LoadingBlock({ label = "Loading records…", rows = 1 }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center justify-center rounded-xl border border-slate-800/60 bg-slate-900/30 py-8 text-xs text-slate-400">
          {index === 0 ? (
            <>
              <Loader2 className="mr-2 size-4 animate-spin text-cyan-400" aria-hidden="true" />
              {label}
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }) {
  return (
    <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-red-200">
      <p className="text-sm font-semibold">This view could not be loaded</p>
      <p className="mt-1 text-xs text-red-200/80">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500/30"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[11px] font-semibold text-slate-300">{label}</span>
      {children}
      {hint ? <span className="block text-[10px] text-slate-500">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  "h-9 w-full rounded-lg border border-slate-800 bg-[#06090F] px-3 text-xs text-white placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none";
