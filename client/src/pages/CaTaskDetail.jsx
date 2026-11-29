import CaLayout from "@/components/CaLayout";
import PdfPreview from "@/components/PdfPreview";
import ReviewActionDialog from "@/components/approval/ReviewActionDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  FileText,
  MessageSquarePlus,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useRoute } from "wouter";
import { toast } from "sonner";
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
  formatDateTime,
  inr,
  inputClass,
} from "@/components/ca/CaUI";

function requirementTone(status) {
  if (status === "complete") return "emerald";
  if (status === "needs_review") return "amber";
  if (status === "skipped") return "neutral";
  return "red";
}

function ExtractionFields({ extraction }) {
  if (!extraction) {
    return (
      <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-[11px] text-slate-500">
        No extracted values were recorded for this document, so there is nothing to compare against the source.
      </p>
    );
  }
  const rows = [
    ["Vendor", extraction.vendorName || "—"],
    ["GSTIN", extraction.gstin || "—"],
    ["Invoice number", extraction.invoiceNumber || "—"],
    ["Invoice date", extraction.invoiceDate ? formatDate(extraction.invoiceDate) : "—"],
    ["Taxable value", inr(extraction.taxableValueMinor)],
    ["CGST", inr(extraction.cgstMinor)],
    ["SGST", inr(extraction.sgstMinor)],
    ["IGST", inr(extraction.igstMinor)],
    ["Total", inr(extraction.totalMinor)],
  ];
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-slate-800/70 bg-[#06090F] px-2.5 py-2">
          <dt className="text-[9px] font-mono uppercase tracking-wider text-slate-500">{label}</dt>
          <dd className={`mt-0.5 break-words text-[11px] ${value === "—" ? "text-amber-300" : "text-slate-200"}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RequestInformationDialog({ open, onOpenChange, task }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("medium");
  const [type, setType] = useState("missing_information");

  const mutation = useMutation({
    mutationFn: (body) => api.ca.createRequest(body),
    onSuccess: () => {
      toast.success("Correction request recorded in the client's workspace.");
      queryClient.invalidateQueries({ queryKey: ["ca"] });
      onOpenChange(false);
      setTitle("");
      setDescription("");
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg border-slate-800 bg-[#0A0F16] text-slate-200">
        <DialogHeader>
          <DialogTitle className="text-sm text-white">Request a correction or missing information</DialogTitle>
          <DialogDescription className="text-[11px] text-slate-400">
            The business receives a tracked action item for {task.businessName || "this workspace"}. The request stays open
            until the business resolves it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({
              businessId: task.businessId,
              taskId: task.id,
              type,
              title: title.trim(),
              description: description.trim(),
              priority,
            });
          }}
        >
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Type</span>
            <select value={type} onChange={(event) => setType(event.target.value)} className={inputClass}>
              <option value="missing_information">Missing document / information</option>
              <option value="review_document">Document correction</option>
              <option value="review_reconciliation">Reconciliation clarification</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Subject</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              minLength={5}
              maxLength={200}
              required
              className={inputClass}
              placeholder="What must the client provide or correct?"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Details</span>
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              minLength={10}
              maxLength={2000}
              rows={4}
              required
              className="border-slate-800 bg-[#06090F] text-xs text-white"
              placeholder="Explain the discrepancy and the expected evidence."
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Priority</span>
            <select value={priority} onChange={(event) => setPriority(event.target.value)} className={inputClass}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" className="border-slate-700 text-xs" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={mutation.isPending || title.trim().length < 5 || description.trim().length < 10}
              className="bg-cyan-600 text-xs text-white hover:bg-cyan-500"
            >
              {mutation.isPending ? "Sending…" : "Send request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CaTaskDetail() {
  const [, params] = useRoute("/ca/tasks/:taskId");
  const taskId = Number(params?.taskId);
  const [selectedDocId, setSelectedDocId] = useState(null);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "task", String(taskId)],
    queryFn: () => api.ca.task({ taskId }),
    enabled: Number.isInteger(taskId) && taskId > 0,
    retry: false,
  });

  const documents = data?.documents ?? [];

  useEffect(() => {
    if (documents.length > 0 && !documents.some((doc) => doc.id === selectedDocId)) {
      setSelectedDocId(documents[0].id);
    }
  }, [documents, selectedDocId]);

  if (!Number.isInteger(taskId) || taskId <= 0) {
    return (
      <CaLayout title="Review workspace">
        <ErrorBlock message="This task id is not valid." />
      </CaLayout>
    );
  }

  if (isLoading) {
    return (
      <CaLayout title="Review workspace">
        <LoadingBlock label="Loading evidence and prepared workings…" rows={3} />
      </CaLayout>
    );
  }

  if (isError) {
    return (
      <CaLayout title="Review workspace">
        <ErrorBlock message={error?.message} onRetry={refetch} />
      </CaLayout>
    );
  }

  const task = data.task;
  const selectedDoc = documents.find((doc) => doc.id === selectedDocId) ?? documents[0] ?? null;
  const isPdf = String(selectedDoc?.mimeType || "").includes("pdf");
  const isImage = String(selectedDoc?.mimeType || "").startsWith("image/");

  const invoiceCounts = new Map();
  for (const doc of documents) {
    const number = doc.extraction?.invoiceNumber;
    if (!number) continue;
    invoiceCounts.set(number, (invoiceCounts.get(number) ?? 0) + 1);
  }

  const flags = [];
  if (!data.approvalValid && data.validityReason) flags.push(`Approval invalidated: ${data.validityReason}`);
  for (const doc of documents) {
    const extraction = doc.extraction;
    if (!extraction) flags.push(`${doc.originalName}: no extracted values`);
    else {
      if (extraction.status === "needs_review") flags.push(`${doc.originalName}: extraction marked needs review`);
      if ((extraction.confidenceBps ?? 10000) < 8000) flags.push(`${doc.originalName}: low extraction confidence`);
      if (!extraction.invoiceNumber) flags.push(`${doc.originalName}: invoice number missing`);
      if (!extraction.gstin) flags.push(`${doc.originalName}: supplier GSTIN missing`);
      if (extraction.invoiceNumber && (invoiceCounts.get(extraction.invoiceNumber) ?? 0) > 1) {
        flags.push(`Duplicate invoice number ${extraction.invoiceNumber} across documents`);
      }
    }
  }
  for (const requirement of data.requirements ?? []) {
    if (["missing", "needs_review"].includes(requirement.status)) {
      flags.push(`Requirement "${requirement.label}" is ${requirement.status.replaceAll("_", " ")}`);
    }
  }

  const uniqueFlags = Array.from(new Set(flags));
  const preparation = data.preparation;

  return (
    <CaLayout>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <Link href="/ca/tasks" className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
            <ArrowLeft className="size-3.5" />
            Back to review tasks
          </Link>
          <h1 className="mt-2 font-serif text-2xl font-normal tracking-tight text-white">{task.title}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {task.businessName || `Business #${task.businessId}`} · {task.type?.replaceAll("_", " ")} ·{" "}
            {formatDate(task.periodStart)} → {formatDate(task.periodEnd)}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge tone={approvalTone(data.approvalStatus)}>{data.approvalStatusLabel}</StatusBadge>
            <StatusBadge tone={task.requiresProfessionalReview ? "amber" : "neutral"}>
              {task.requiresProfessionalReview ? "professional review required" : "review optional"}
            </StatusBadge>
            <span className="font-mono text-[10px] text-slate-500">task v{task.version} · evidence {data.evidenceReference}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRequestOpen(true)}
            className="border-slate-700 bg-slate-900/60 text-xs text-slate-200 hover:bg-slate-800"
          >
            <MessageSquarePlus className="mr-1.5 size-3.5" />
            Request correction
          </Button>
          <Button
            size="sm"
            disabled={!data.canDecide}
            onClick={() => setDecisionOpen(true)}
            className="bg-cyan-600 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            <ShieldCheck className="mr-1.5 size-3.5" />
            Record decision
          </Button>
        </div>
      </div>

      {!data.canDecide ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-[11px] text-slate-400">
          A professional decision cannot be recorded while the task is <strong className="text-slate-200">{task.status.replaceAll("_", " ")}</strong>.
          This state is enforced by the server.
        </p>
      ) : null}

      {uniqueFlags.length > 0 ? (
        <section className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-4">
          <h2 className="flex items-center gap-2 text-xs font-semibold text-amber-100">
            <AlertTriangle className="size-4" aria-hidden="true" />
            Review signals ({uniqueFlags.length})
          </h2>
          <ul className="mt-2 space-y-1">
            {uniqueFlags.map((flag) => (
              <li key={flag} className="text-[11px] leading-5 text-amber-100/85">
                · {flag}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-3 text-[11px] text-emerald-200">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          No structural review signals were found in the current evidence.
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-5">
        <div className="space-y-4 xl:col-span-3">
          <Panel title="Source documents" description="Select a document to compare the source against its extracted values.">
            {documents.length === 0 ? (
              <EmptyState icon={FileText} title="No documents attached" description="This task has no source documents, so the preparation cannot be evidenced." />
            ) : (
              <div className="grid gap-3 md:grid-cols-[220px,1fr]">
                <ul className="space-y-1.5">
                  {documents.map((doc) => (
                    <li key={doc.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedDocId(doc.id)}
                        aria-pressed={selectedDoc?.id === doc.id}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                          selectedDoc?.id === doc.id
                            ? "border-cyan-500/40 bg-cyan-500/10"
                            : "border-slate-800 bg-slate-900/30 hover:border-slate-700"
                        }`}
                      >
                        <p className="truncate text-[11px] font-medium text-slate-100">{doc.originalName}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {doc.documentType?.replaceAll("_", " ")} · {doc.status?.replaceAll("_", " ")}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>

                <div className="min-w-0 space-y-3">
                  <div className="max-h-[360px] overflow-auto rounded-xl border border-slate-800 bg-black/40 p-2">
                    {!selectedDoc ? (
                      <p className="p-6 text-center text-[11px] text-slate-500">Select a document.</p>
                    ) : !selectedDoc.storageUrl ? (
                      <p className="p-6 text-center text-[11px] text-slate-500">
                        This document has no preview URL recorded. Inspect the extraction below.
                      </p>
                    ) : isPdf ? (
                      <PdfPreview url={selectedDoc.storageUrl} fileName={selectedDoc.originalName} />
                    ) : isImage ? (
                      <img
                        src={selectedDoc.storageUrl}
                        alt={`Source document ${selectedDoc.originalName}`}
                        className="mx-auto max-h-[340px] rounded-lg"
                      />
                    ) : (
                      <p className="p-6 text-center text-[11px] text-slate-500">This file type cannot be previewed in the browser.</p>
                    )}
                  </div>
                  <div>
                    <p className="mb-2 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      Extracted information
                      {selectedDoc?.extraction?.confidenceBps
                        ? ` · ${(selectedDoc.extraction.confidenceBps / 100).toFixed(0)}% confidence`
                        : ""}
                    </p>
                    <ExtractionFields extraction={selectedDoc?.extraction} />
                  </div>
                </div>
              </div>
            )}
          </Panel>

          <Panel title="Prepared GST working" description="Stored preparation figures for this task. Values are displayed exactly as prepared.">
            {!preparation ? (
              <EmptyState icon={FileCheck2} title="No GST preparation for this task" description="Income-tax and non-GST tasks do not produce a GST preparation." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  ["Taxable value", preparation.taxableValueMinor],
                  ["CGST", preparation.cgstMinor],
                  ["SGST", preparation.sgstMinor],
                  ["IGST", preparation.igstMinor],
                  ["Input tax credit", preparation.inputTaxCreditMinor],
                  ["Net tax position", preparation.netTaxPositionMinor],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-slate-800/70 bg-[#06090F] p-3">
                    <p className="text-[9px] font-mono uppercase tracking-wider text-slate-500">{label}</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-white">{inr(value)}</p>
                  </div>
                ))}
                <p className="sm:col-span-3 text-[10px] text-slate-500">
                  Preparation status: <span className="text-slate-300">{preparation.status?.replaceAll("_", " ")}</span> ·
                  {" "}{preparation.documentsRequiringReview} document(s) flagged for review.
                </p>
              </div>
            )}
          </Panel>
        </div>

        <div className="space-y-4 xl:col-span-2">
          <Panel title="Evidence requirements">
            {(data.requirements ?? []).length === 0 ? (
              <p className="text-[11px] text-slate-500">No requirement checklist is recorded for this task.</p>
            ) : (
              <ul className="space-y-2">
                {data.requirements.map((requirement) => (
                  <li key={requirement.id} className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-slate-200">{requirement.label}</p>
                      {requirement.note ? <p className="mt-0.5 text-[10px] text-slate-500">{requirement.note}</p> : null}
                    </div>
                    <StatusBadge tone={requirementTone(requirement.status)}>{requirement.status?.replaceAll("_", " ")}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Approval integrity">
            <dl className="space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Evidence reference</dt>
                <dd className="font-mono text-[10px] text-slate-200">{data.evidenceReference}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Current approval valid</dt>
                <dd className={data.approvalValid ? "text-emerald-300" : "text-amber-300"}>
                  {data.approvalValid ? "Yes" : "No current valid approval"}
                </dd>
              </div>
              {data.validityReason ? (
                <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-2 text-[10px] text-amber-200">{data.validityReason}</p>
              ) : null}
              <p className="text-[10px] leading-4 text-slate-500">
                A decision binds exactly the evidence shown above. If a document or preparation changes afterwards, the
                approval is invalidated and must be recorded again.
              </p>
            </dl>
          </Panel>

          <Panel title="Decision history">
            {(data.history ?? []).length === 0 ? (
              <p className="text-[11px] text-slate-500">No professional decision has been recorded for this task.</p>
            ) : (
              <ul className="space-y-2.5">
                {data.history.map((entry) => (
                  <li key={entry.id} className="rounded-lg border border-slate-800/70 bg-slate-900/30 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <StatusBadge tone={decisionTone(entry.decision)}>{entry.decision.replaceAll("_", " ")}</StatusBadge>
                      <span className="font-mono text-[9px] text-slate-500">{formatDateTime(entry.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-[11px] font-semibold text-slate-100">{entry.observationTitle}</p>
                    <p className="mt-0.5 whitespace-pre-wrap text-[10px] leading-4 text-slate-400">{entry.detailedNotes}</p>
                    <p className="mt-1 text-[9px] text-slate-500">
                      {entry.caName || "Chartered Accountant"}
                      {entry.membershipNumber ? ` · ${entry.membershipNumber}` : ""}
                      {entry.certificateReference ? ` · ${entry.certificateReference}` : ""}
                      {entry.invalidatedAt ? " · invalidated" : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <ReviewActionDialog
        open={decisionOpen}
        onOpenChange={setDecisionOpen}
        task={{
          taskId: task.id,
          businessId: task.businessId,
          title: task.title,
          evidenceReference: data.evidenceReference,
          version: task.version,
        }}
        onSubmitted={() => refetch()}
      />
      <RequestInformationDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        task={{ ...task, businessName: task.businessName || data.task.businessName }}
      />
    </CaLayout>
  );
}
