import CaLayout from "@/components/CaLayout";
import PdfPreview from "@/components/PdfPreview";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageSquarePlus,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { Link, useRoute } from "wouter";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  Panel,
  StatusBadge,
  decisionTone,
  formatDate,
  formatDateTime,
  inr,
  inputClass,
} from "@/components/ca/CaUI";

function DocumentPreview({ doc, onClose }) {
  if (!doc) return null;
  const isPdf = String(doc.mimeType || "").includes("pdf");
  const isImage = String(doc.mimeType || "").startsWith("image/");
  return (
    <Dialog open={Boolean(doc)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-5xl border-slate-800 bg-[#0A0F16] text-slate-200">
        <DialogHeader>
          <DialogTitle className="text-sm text-white">{doc.originalName}</DialogTitle>
          <DialogDescription className="text-[11px] text-slate-400">
            Source document · {doc.documentType} · {doc.status?.replaceAll("_", " ")}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-800 bg-black/40 p-2">
          {!doc.storageUrl ? (
            <p className="p-6 text-center text-xs text-slate-400">
              The stored file is not exposed by this endpoint. Inspect the extraction alongside the source in the client's
              document vault.
            </p>
          ) : isPdf ? (
            <PdfPreview url={doc.storageUrl} fileName={doc.originalName} />
          ) : isImage ? (
            <img src={doc.storageUrl} alt={`Preview of ${doc.originalName}`} className="mx-auto max-h-[65vh] rounded-lg" />
          ) : (
            <p className="p-6 text-center text-xs text-slate-400">This file type cannot be previewed in the browser.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="border-slate-700 text-xs" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RequestDialog({ open, onOpenChange, business, tasks }) {
  const queryClient = useQueryClient();
  const [type, setType] = useState("missing_information");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("medium");
  const [taskId, setTaskId] = useState("");

  const createRequest = useMutation({
    mutationFn: (body) => api.ca.createRequest(body),
    onSuccess: () => {
      toast.success("Request sent to the business workspace.");
      queryClient.invalidateQueries({ queryKey: ["ca", "client", String(business.id)] });
      queryClient.invalidateQueries({ queryKey: ["ca", "requests"] });
      onOpenChange(false);
      setTitle("");
      setDescription("");
      setTaskId("");
      setPriority("medium");
      setType("missing_information");
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg border-slate-800 bg-[#0A0F16] text-slate-200">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm text-white">
            <MessageSquarePlus className="size-4 text-cyan-400" aria-hidden="true" />
            Request information from {business.name}
          </DialogTitle>
          <DialogDescription className="text-[11px] text-slate-400">
            This creates a tracked action item in the client's workspace. The business sees it in its Action Center and its
            resolution status is recorded here.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            createRequest.mutate({
              businessId: business.id,
              taskId: taskId ? Number(taskId) : undefined,
              type,
              title: title.trim(),
              description: description.trim(),
              priority,
            });
          }}
        >
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Request type</span>
            <select value={type} onChange={(event) => setType(event.target.value)} className={inputClass}>
              <option value="missing_information">Missing document / information</option>
              <option value="review_document">Document correction</option>
              <option value="review_reconciliation">Reconciliation clarification</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Related task (optional)</span>
            <select value={taskId} onChange={(event) => setTaskId(event.target.value)} className={inputClass}>
              <option value="">Not linked to a task</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-300">Subject</span>
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              minLength={5}
              maxLength={200}
              required
              placeholder="e.g. Purchase invoices for October are missing"
              className="h-9 border-slate-800 bg-[#06090F] text-xs text-white"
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
              placeholder="State exactly what is required and why it affects the review."
              className="border-slate-800 bg-[#06090F] text-xs text-white"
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
              disabled={createRequest.isPending || title.trim().length < 5 || description.trim().length < 10}
              className="bg-cyan-600 text-xs text-white hover:bg-cyan-500"
            >
              {createRequest.isPending ? "Sending…" : "Send request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CaClientDetail() {
  const [, params] = useRoute("/ca/clients/:businessId");
  const businessId = Number(params?.businessId);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [requestOpen, setRequestOpen] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["ca", "client", String(businessId)],
    queryFn: () => api.ca.client(businessId),
    enabled: Number.isInteger(businessId) && businessId > 0,
    retry: false,
  });

  if (!Number.isInteger(businessId) || businessId <= 0) {
    return (
      <CaLayout title="Client profile">
        <ErrorBlock message="This business id is not valid." />
      </CaLayout>
    );
  }

  if (isLoading) {
    return (
      <CaLayout title="Client profile">
        <LoadingBlock label="Loading client records…" rows={3} />
      </CaLayout>
    );
  }

  if (isError) {
    return (
      <CaLayout title="Client profile">
        <ErrorBlock message={error?.message} onRetry={refetch} />
      </CaLayout>
    );
  }

  const business = data.business;
  const summary = data.summary;
  const documents = data.documents ?? [];
  const tasks = data.tasks ?? [];

  // Duplicate invoice numbers within the client's document set are surfaced as a
  // review signal. This is measured from extracted values, not invented.
  const invoiceCounts = new Map();
  for (const doc of documents) {
    const number = doc.extraction?.invoiceNumber;
    if (!number) continue;
    invoiceCounts.set(number, (invoiceCounts.get(number) ?? 0) + 1);
  }

  return (
    <CaLayout>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Link href="/ca/clients" className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
            <ArrowLeft className="size-3.5" />
            Back to client portfolio
          </Link>
          <h1 className="mt-2 font-serif text-2xl font-normal tracking-tight text-white">{business.name}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {business.legalName && business.legalName !== business.name ? `${business.legalName} · ` : ""}
            {business.industry} · {business.businessType}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge tone={business.status === "active" ? "emerald" : "amber"}>{business.status}</StatusBadge>
            {business.gstStatus ? <StatusBadge tone="neutral">GST {business.gstStatus.replaceAll("_", " ")}</StatusBadge> : null}
            <span className="font-mono text-[10px] text-slate-500">
              GSTIN {business.gstin || "—"} · PAN {business.pan || "—"}
            </span>
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => setRequestOpen(true)}
          className="bg-cyan-600 text-xs font-semibold text-white hover:bg-cyan-500"
        >
          <MessageSquarePlus className="mr-1.5 size-3.5" />
          Request information
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: "Open tasks", value: summary.openTasks },
          { label: "Pending requirements", value: summary.pendingRequirements },
          { label: "Documents", value: summary.documents, hint: `${summary.documentsPendingReview} need review` },
          { label: "GST preparations", value: summary.gstPreparations },
          { label: "Reviews recorded", value: summary.reviews, hint: `${summary.invalidatedApprovals} invalidated` },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border border-slate-800/80 bg-[#0A0F16] p-4">
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{item.label}</p>
            <p className="mt-1.5 font-mono text-xl font-bold text-white">{item.value ?? 0}</p>
            {item.hint ? <p className="mt-1 text-[10px] text-slate-500">{item.hint}</p> : null}
          </div>
        ))}
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="flex w-full flex-wrap justify-start gap-1 rounded-xl border border-slate-800 bg-[#0A0F16] p-1">
          {[
            ["overview", "Overview"],
            ["documents", `Documents (${documents.length})`],
            ["gst", "GST"],
            ["direct-tax", "Income tax & TDS"],
            ["tasks", `Tasks (${tasks.length})`],
            ["reviews", `Review history (${data.reviewHistory.length})`],
            ["activity", "Activity"],
          ].map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              className="rounded-lg px-3 py-1.5 text-[11px] font-semibold text-slate-400 data-[state=active]:bg-cyan-500/15 data-[state=active]:text-cyan-200"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Business overview" className="lg:col-span-2">
              <dl className="grid gap-3 sm:grid-cols-2">
                {[
                  ["Trade / display name", business.name],
                  ["Legal name", business.legalName || "Not recorded"],
                  ["Business type", business.businessType],
                  ["Industry", business.industry],
                  ["Business email", business.email || "Not recorded"],
                  ["Contact number", business.phone || "Not recorded"],
                  ["Registered address", [business.addressLine1, business.city, business.state, business.postalCode].filter(Boolean).join(", ") || "Not recorded"],
                  ["Country / currency", `${business.country} · ${business.currency}`],
                  ["GSTIN", business.gstin || "Not recorded"],
                  ["PAN", business.pan || "Not recorded"],
                  ["Financial year", business.financialYear],
                  ["Tax system", business.taxSystem],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-500">{label}</dt>
                    <dd className="mt-0.5 break-words text-xs text-slate-200">{value}</dd>
                  </div>
                ))}
              </dl>
            </Panel>

            <div className="space-y-4">
              <Panel title="Assigned financial periods">
                {(data.financialPeriods ?? []).length === 0 ? (
                  <p className="text-[11px] text-slate-500">No task periods have been recorded for this client.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {data.financialPeriods.map((period) => (
                      <li key={period} className="rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-1.5 font-mono text-[10px] text-slate-300">
                        {period}
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Pending document requirements">
                {(data.pendingRequirements ?? []).length === 0 ? (
                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                    <CheckCircle2 className="size-3.5" />
                    No pending requirements recorded.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {data.pendingRequirements.slice(0, 6).map((req) => (
                      <li key={req.id} className="rounded-lg border border-amber-500/20 bg-amber-500/[0.06] p-2.5">
                        <p className="text-[11px] font-semibold text-amber-100">{req.label}</p>
                        <p className="mt-0.5 text-[10px] text-amber-200/70">
                          {req.taskTitle || "Task"} · {req.status.replaceAll("_", " ")}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="documents">
          <Panel title="Financial documents" description="Source documents uploaded by the business, with extracted values available for comparison.">
            {documents.length === 0 ? (
              <EmptyState icon={FileText} title="No documents uploaded" description="The client has not uploaded invoices or statements for this workspace." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="px-2 py-2 font-semibold">Document</th>
                      <th className="px-2 py-2 font-semibold">Type</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 font-semibold">Extracted invoice</th>
                      <th className="px-2 py-2 font-semibold">Confidence</th>
                      <th className="px-2 py-2 font-semibold">Flags</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {documents.map((doc) => {
                      const extraction = doc.extraction;
                      const confidence = extraction?.confidenceBps ? extraction.confidenceBps / 100 : null;
                      const duplicate = extraction?.invoiceNumber && (invoiceCounts.get(extraction.invoiceNumber) ?? 0) > 1;
                      const flags = [
                        !extraction ? "No extraction" : null,
                        extraction?.status === "needs_review" ? "Needs review" : null,
                        confidence !== null && confidence < 80 ? "Low confidence" : null,
                        duplicate ? "Duplicate invoice no." : null,
                        extraction && !extraction.gstin ? "GSTIN missing" : null,
                      ].filter(Boolean);
                      return (
                        <tr key={doc.id} className="hover:bg-white/[0.02]">
                          <td className="px-2 py-3">
                            <p className="max-w-[220px] truncate font-medium text-slate-100">{doc.originalName}</p>
                            <p className="text-[10px] text-slate-500">{formatDate(doc.createdAt)}</p>
                          </td>
                          <td className="px-2 py-3 text-slate-400">{doc.documentType?.replaceAll("_", " ")}</td>
                          <td className="px-2 py-3">
                            <StatusBadge tone={doc.status === "extracted" ? "emerald" : doc.status === "needs_review" ? "amber" : "neutral"}>
                              {doc.status?.replaceAll("_", " ")}
                            </StatusBadge>
                          </td>
                          <td className="px-2 py-3">
                            {extraction ? (
                              <div>
                                <p className="font-mono text-[11px] text-slate-200">{extraction.invoiceNumber || "—"}</p>
                                <p className="text-[10px] text-slate-500">
                                  {extraction.vendorName || "Vendor not read"} · {inr(extraction.totalMinor)}
                                </p>
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-500">Not extracted</span>
                            )}
                          </td>
                          <td className="px-2 py-3 font-mono text-[11px] text-slate-300">
                            {confidence !== null ? `${confidence.toFixed(0)}%` : "—"}
                          </td>
                          <td className="px-2 py-3">
                            {flags.length === 0 ? (
                              <span className="text-[10px] text-emerald-300">Clean</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {flags.map((flag) => (
                                  <StatusBadge key={flag} tone="amber">
                                    {flag}
                                  </StatusBadge>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-3 text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setPreviewDoc(doc)}
                              className="h-7 text-[11px] text-cyan-300 hover:bg-cyan-500/10"
                            >
                              <Eye className="mr-1 size-3.5" />
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="gst" className="space-y-4">
          <Panel title="GST preparations" description="Prepared and reviewed workings. Figures are stored values, not recalculated in the browser.">
            {(data.gst?.preparations ?? []).length === 0 ? (
              <EmptyState icon={FileSpreadsheet} title="No GST preparation recorded" description="A preparation appears after the business prepares a GST task." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="px-2 py-2 font-semibold">Period</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 text-right font-semibold">Taxable value</th>
                      <th className="px-2 py-2 text-right font-semibold">CGST</th>
                      <th className="px-2 py-2 text-right font-semibold">SGST</th>
                      <th className="px-2 py-2 text-right font-semibold">IGST</th>
                      <th className="px-2 py-2 text-right font-semibold">ITC</th>
                      <th className="px-2 py-2 text-right font-semibold">Net position</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {data.gst.preparations.map((prep) => (
                      <tr key={prep.id}>
                        <td className="px-2 py-3 font-mono text-[10px] text-slate-300">
                          {formatDate(prep.periodStart)} → {formatDate(prep.periodEnd)}
                        </td>
                        <td className="px-2 py-3">
                          <StatusBadge tone={prep.status === "prepared" ? "emerald" : "amber"}>{prep.status?.replaceAll("_", " ")}</StatusBadge>
                        </td>
                        <td className="px-2 py-3 text-right font-mono text-slate-200">{inr(prep.taxableValueMinor)}</td>
                        <td className="px-2 py-3 text-right font-mono text-slate-200">{inr(prep.cgstMinor)}</td>
                        <td className="px-2 py-3 text-right font-mono text-slate-200">{inr(prep.sgstMinor)}</td>
                        <td className="px-2 py-3 text-right font-mono text-slate-200">{inr(prep.igstMinor)}</td>
                        <td className="px-2 py-3 text-right font-mono text-slate-200">{inr(prep.inputTaxCreditMinor)}</td>
                        <td className="px-2 py-3 text-right font-mono font-semibold text-white">{inr(prep.netTaxPositionMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="GST tasks">
            {(data.gst?.tasks ?? []).length === 0 ? (
              <p className="text-[11px] text-slate-500">No GST tasks recorded for this client.</p>
            ) : (
              <ul className="space-y-2">
                {data.gst.tasks.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-3 py-2">
                    <div>
                      <Link href={`/ca/tasks/${task.id}`} className="text-xs font-semibold text-slate-100 hover:text-cyan-300">
                        {task.title}
                      </Link>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                        {formatDate(task.periodStart)} → {formatDate(task.periodEnd)}
                      </p>
                    </div>
                    <StatusBadge tone={task.status === "completed" ? "emerald" : "neutral"}>{task.status?.replaceAll("_", " ")}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="direct-tax" className="space-y-4">
          <Panel title="Income tax & TDS tasks">
            {(data.directTax?.tasks ?? []).length === 0 ? (
              <EmptyState icon={FileText} title="No direct-tax task recorded" />
            ) : (
              <ul className="space-y-2">
                {data.directTax.tasks.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-3 py-2">
                    <div>
                      <Link href={`/ca/tasks/${task.id}`} className="text-xs font-semibold text-slate-100 hover:text-cyan-300">
                        {task.title}
                      </Link>
                      <p className="mt-0.5 text-[10px] text-slate-500">{task.type.replaceAll("_", " ")}</p>
                    </div>
                    <StatusBadge tone="neutral">{task.status?.replaceAll("_", " ")}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 rounded-lg border border-slate-800/70 bg-slate-900/30 p-2.5 text-[10px] leading-4 text-slate-400">
              {data.directTax?.note}
            </p>
          </Panel>
        </TabsContent>

        <TabsContent value="tasks">
          <Panel title="Compliance tasks" description="Every task in this workspace, with the documents still outstanding.">
            {tasks.length === 0 ? (
              <EmptyState icon={FileText} title="No tasks recorded" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="px-2 py-2 font-semibold">Task</th>
                      <th className="px-2 py-2 font-semibold">Period</th>
                      <th className="px-2 py-2 font-semibold">Status</th>
                      <th className="px-2 py-2 font-semibold">Missing requirements</th>
                      <th className="px-2 py-2 font-semibold">Updated</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {tasks.map((task) => (
                      <tr key={task.id} className="hover:bg-white/[0.02]">
                        <td className="px-2 py-3">
                          <p className="font-medium text-slate-100">{task.title}</p>
                          <p className="text-[10px] text-slate-500">{task.type.replaceAll("_", " ")}</p>
                        </td>
                        <td className="px-2 py-3 font-mono text-[10px] text-slate-400">
                          {formatDate(task.periodStart)} → {formatDate(task.periodEnd)}
                        </td>
                        <td className="px-2 py-3">
                          <StatusBadge tone={task.status === "completed" ? "emerald" : task.status === "blocked" ? "red" : "neutral"}>
                            {task.status?.replaceAll("_", " ")}
                          </StatusBadge>
                        </td>
                        <td className="px-2 py-3 font-mono text-slate-300">{task.requirementsMissing}</td>
                        <td className="px-2 py-3 font-mono text-[10px] text-slate-500">{formatDate(task.updatedAt)}</td>
                        <td className="px-2 py-3 text-right">
                          <Link href={`/ca/tasks/${task.id}`} className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">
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
        </TabsContent>

        <TabsContent value="reviews">
          <Panel title="CA review history" description="Append-only professional observations recorded for this client. Invalidated approvals are preserved.">
            {data.reviewHistory.length === 0 ? (
              <EmptyState icon={ShieldAlert} title="No professional review recorded" description="Decisions appear here once a CA records an observation for a task." />
            ) : (
              <ul className="space-y-3">
                {data.reviewHistory.map((review) => (
                  <li key={review.id} className="rounded-xl border border-slate-800/80 bg-slate-900/25 p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-100">{review.observationTitle}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {review.taskTitle || `Task #${review.taskId}`} · {review.reviewerName || "Chartered Accountant"}
                          {review.membershipNumber ? ` (${review.membershipNumber})` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge tone={decisionTone(review.decision)}>{review.decision?.replaceAll("_", " ")}</StatusBadge>
                        {review.invalidatedAt ? <StatusBadge tone="red">invalidated</StatusBadge> : null}
                      </div>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-[11px] leading-5 text-slate-300">{review.detailedNotes}</p>
                    {review.invalidatedAt ? (
                      <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 p-2 text-[10px] text-red-200">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                        Invalidated {formatDateTime(review.invalidatedAt)}: {review.invalidationReason || "evidence changed"}
                      </p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-slate-800/70 pt-2 text-[10px] text-slate-500">
                      <span>{formatDateTime(review.createdAt)}</span>
                      {review.certificateReference ? <span className="font-mono">Cert {review.certificateReference}</span> : null}
                      <Link href={`/ca/tasks/${review.taskId}`} className="font-semibold text-cyan-300 hover:text-cyan-200">
                        Open task
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="activity">
          <Panel title="Activity timeline" description="Persisted workspace audit events and review requests.">
            {(data.activity ?? []).length === 0 ? (
              <EmptyState icon={Building2} title="No recorded activity" />
            ) : (
              <ol className="relative space-y-4 border-l border-slate-800 pl-4">
                {data.activity.map((entry, index) => (
                  <li key={`${entry.entityType}-${entry.entityId}-${index}`} className="relative">
                    <span className="absolute -left-[21px] top-1 size-2 rounded-full bg-cyan-400" />
                    <p className="text-[11px] font-medium text-slate-200">{String(entry.action || "").replaceAll("_", " ")}</p>
                    <p className="text-[10px] text-slate-500">
                      {entry.entityType}
                      {entry.entityId ? ` #${entry.entityId}` : ""}
                      {entry.actorName ? ` · ${entry.actorName}` : ""} · {formatDateTime(entry.createdAt)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </TabsContent>
      </Tabs>

      <DocumentPreview doc={previewDoc} onClose={() => setPreviewDoc(null)} />
      <RequestDialog open={requestOpen} onOpenChange={setRequestOpen} business={business} tasks={tasks} />
    </CaLayout>
  );
}
