import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { toCsv } from "@/lib/csv";
import { Copy, Download } from "lucide-react";
import { useState, useEffect } from "react";
import { toast } from "sonner";

const inr = (v) => `₹${v != null && !isNaN(Number(v)) ? Number(v).toLocaleString("en-IN") : "0"}`;
const today = () => new Date().toISOString().slice(0, 10);

const GROUPS = [
    { label: "Overview", tabs: [["overview", "Summary"]] },
    { label: "Tax", tabs: [["gstn-filing", "GSTR-3B"], ["gstr-2b", "ITC match"], ["advance-tax", "Advance tax"], ["tds-hub", "TDS"], ["founder-tax", "Founder pay"]] },
    { label: "Books & audit", tabs: [["invoice-auditor", "Invoice check"], ["msme-43bh", "MSME dues"], ["books-cleanup", "Books cleanup"], ["schedule-3", "Financials"], ["tax-audit", "Form 3CD"], ["audit-prep", "Audit prep"]] },
    { label: "Filings & notices", tabs: [["roc-compliance", "ROC"], ["notice-defense", "Notice replies"]] },
    { label: "Ask", tabs: [["ca-copilot", "Ask a tax question"]] },
];

const QUESTIONS = [
    "Can I claim ITC on MacBooks and software subscriptions?",
    "Can we pay ₹25,000 cash to a contractor?",
    "What happens if an MSME vendor is paid after 45 days?",
    "Founder salary vs dividend: which saves more tax?",
];

const TONES = { good: "text-emerald-500", warn: "text-amber-500", bad: "text-rose-500" };
const controlClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function Panel({ title, note, actions, children, className = "" }) {
    return (<section className={`rounded-xl border border-border bg-card ${className}`}>
      {(title || actions) && (<header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>)}
      {children}
    </section>);
}

function Figures({ items }) {
    return (<dl className={`grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 ${items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
      {items.map(({ label, value, hint, tone, onClick }) => {
            const body = (<>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className={`mt-1.5 text-2xl font-semibold tabular-nums ${TONES[tone] || "text-foreground"}`}>{value}</dd>
            {hint && <dd className="mt-1 text-xs text-muted-foreground">{hint}</dd>}
          </>);
            return onClick
                ? <button key={label} type="button" onClick={onClick} className="bg-card p-5 text-left hover:bg-accent">{body}</button>
                : <div key={label} className="bg-card p-5">{body}</div>;
        })}
    </dl>);
}

// rows: [label, value, tone?, strong?]
function Lines({ rows }) {
    return (<dl className="text-sm">
      {rows.map(([label, value, tone, strong]) => (<div key={label} className={`flex justify-between gap-4 py-1.5 ${strong ? "mt-1 border-t border-border pt-2.5 font-semibold" : ""}`}>
          <dt className={strong ? "text-foreground" : "text-muted-foreground"}>{label}</dt>
          <dd className={`text-right tabular-nums ${TONES[tone] || "text-foreground"}`}>{value}</dd>
        </div>))}
    </dl>);
}

// items: { key, title, tag?, tone?, sub?, value?, valueSub?, action? }
function List({ items, empty }) {
    if (!items.length)
        return <p className="px-5 py-10 text-center text-sm text-muted-foreground">{empty}</p>;
    return (<ul className="divide-y divide-border">
      {items.map((i) => (<li key={i.key} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">
              {i.title}
              {i.tag && <span className={`ml-2 text-xs font-normal ${TONES[i.tone] || "text-muted-foreground"}`}>{i.tag}</span>}
            </p>
            {i.sub && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{i.sub}</p>}
          </div>
          {i.value != null && (<div className="text-right">
              <p className="text-sm font-semibold tabular-nums text-foreground">{i.value}</p>
              {i.valueSub && <p className="mt-1 text-xs text-muted-foreground">{i.valueSub}</p>}
            </div>)}
          {i.action}
        </li>))}
    </ul>);
}

function Field({ label, children }) {
    return (<label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>);
}

function NumberField({ label, value, onChange }) {
    return (<Field label={label}>
      <Input type="number" value={value || ""} placeholder="0" onChange={(e) => onChange(Number(e.target.value) || 0)}/>
    </Field>);
}

function Choice({ label, value, onChange, options }) {
    return (<div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div role="group" aria-label={label} className="flex rounded-md border border-border p-0.5">
        {options.map(([v, text]) => (<button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={`flex-1 rounded px-2 py-1.5 text-xs font-medium ${value === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            {text}
          </button>))}
      </div>
    </div>);
}

function ExportButton({ onClick, children, disabled }) {
    return (<Button size="sm" variant="outline" onClick={onClick} disabled={disabled}>
      <Download className="size-3.5"/>
      {children}
    </Button>);
}

function Warning({ children }) {
    return <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs leading-relaxed text-amber-500">{children}</p>;
}

function Bullets({ title, items }) {
    if (!items?.length)
        return null;
    return (<div>
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-foreground">
        {items.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </div>);
}

const Split = ({ side, children }) => (<div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
    {side}
    <div className="min-w-0 space-y-5">{children}</div>
  </div>);

export default function CaSuite() {
    const [activeTab, setActiveTab] = useState("overview");
    // Advance tax inputs
    const [grossRevenue, setGrossRevenue] = useState(0);
    const [operatingExpenses, setOperatingExpenses] = useState(0);
    const [depreciation, setDepreciation] = useState(0);
    const [tdsDeducted, setTdsDeducted] = useState(0);
    const [entityType, setEntityType] = useState("company");
    // Founder pay inputs
    const [founderSalary, setFounderSalary] = useState(0);
    const [npsPct, setNpsPct] = useState(14); // Sec 80CCD(2)
    // Notice reply inputs
    const [noticeMode, setNoticeMode] = useState("drc06");
    const [noticeType, setNoticeType] = useState("gst_asmt_10");
    const [noticeRef, setNoticeRef] = useState("");
    const [disputedAmount, setDisputedAmount] = useState(0);
    const [discrepancyType, setDiscrepancyType] = useState("gstr2b_vs_3b_itc");
    const [reviewed, setReviewed] = useState({});
    // Invoice check inputs
    const [invoice, setInvoice] = useState({ vendorName: "", vendorGstin: "", invoiceNumber: "", invoiceDate: today(), taxableAmount: 0, gstRate: 18, sacOrHsn: "", expenseCategory: "", msmeStatus: "micro", hasWrittenContract: true });
    const setInv = (key) => (value) => setInvoice((prev) => ({ ...prev, [key]: value }));
    const [question, setQuestion] = useState("");

    const businessesQuery = useQuery({ queryKey: ["businesses", "list"], queryFn: () => api.businesses.list() });
    const activeBiz = businessesQuery.data?.[0];
    const businessId = activeBiz?.id;
    const enabled = !!businessId;
    const bizName = activeBiz?.name || "Workspace";
    const docsQuery = useQuery({ queryKey: ["documents", "list", businessId], queryFn: () => api.documents.list({ businessId }), enabled });
    const docs = docsQuery.data || [];
    useEffect(() => {
        let rev = 0;
        let exp = 0;
        for (const d of docsQuery.data || []) {
            if (!d.extraction)
                continue;
            const val = (d.extraction.taxableValueMinor || d.extraction.totalMinor || 0) / 100;
            if (d.extraction.invoiceType === "sales")
                rev += val;
            else if (d.extraction.invoiceType === "purchase")
                exp += val;
        }
        setGrossRevenue(rev);
        setOperatingExpenses(exp);
    }, [docsQuery.data]);

    const advanceTax = useQuery({
        queryKey: ["caEngine", "advanceTax", businessId, grossRevenue, operatingExpenses, depreciation, tdsDeducted, entityType],
        queryFn: () => api.caEngine.advanceTax({ businessId, grossRevenue, operatingExpenses, depreciation, otherIncome: 0, tdsAlreadyDeducted: tdsDeducted, entityType }),
        enabled,
    }).data;
    const msme = useQuery({ queryKey: ["caEngine", "msmeAudit", businessId], queryFn: () => api.caEngine.msmeAudit({ businessId }), enabled }).data;
    const gstr2b = useQuery({ queryKey: ["caEngine", "gstr2bReconcile", businessId], queryFn: () => api.caEngine.gstr2bReconcile({ businessId }), enabled }).data;
    const tds = useQuery({ queryKey: ["caEngine", "tdsCompliance"], queryFn: () => api.caEngine.tdsCompliance() }).data;
    const calendar = useQuery({ queryKey: ["caEngine", "complianceCalendar"], queryFn: () => api.caEngine.complianceCalendar() }).data;
    const gstn = useQuery({ queryKey: ["caEngine", "gstnFilingJson", businessId, activeBiz?.gstin], queryFn: () => api.caEngine.gstnFilingJson({ businessId, gstin: activeBiz?.gstin || undefined }), enabled }).data;
    const schedule3 = useQuery({ queryKey: ["caEngine", "schedule3Financials", businessId], queryFn: () => api.caEngine.schedule3Financials({ businessId }), enabled }).data;
    const form3Cd = useQuery({ queryKey: ["caEngine", "form3CdTaxAudit", businessId], queryFn: () => api.caEngine.form3CdTaxAudit({ businessId }), enabled }).data;
    const audit = useQuery({ queryKey: ["caEngine", "auditWorkspace", businessId], queryFn: () => api.caEngine.auditWorkspace({ businessId }), enabled: enabled && activeTab === "audit-prep" }).data;
    const cleanup = useQuery({ queryKey: ["caEngine", "booksCleanup", businessId], queryFn: () => api.caEngine.booksCleanup({ businessId }), enabled: enabled && activeTab === "books-cleanup" }).data;
    const roc = useQuery({ queryKey: ["caEngine", "rocCompliance", businessId], queryFn: () => api.caEngine.rocCompliance({ businessId }), enabled: enabled && activeTab === "roc-compliance" }).data;

    const useDraft = (mutationFn, failure) => useMutation({ mutationFn, onError: (err) => toast.error(err.message || failure) });
    const petition = useDraft((body) => api.caEngine.draftNoticeDefense(body), "Could not draft the reply.");
    const drc06 = useDraft((body) => api.caEngine.gstNoticeDefense(body), "Could not draft the DRC-06 reply.");
    const invoiceAudit = useDraft((body) => api.caEngine.auditInvoice(body), "Could not check this invoice.");
    const copilot = useDraft((body) => api.caEngine.askCopilot(body), "Could not get an answer.");

    const draftNotice = () => {
        if (!noticeRef.trim()) {
            toast.error("Enter the notice reference number / DIN.");
            return;
        }
        if (noticeMode === "drc06") {
            drc06.mutate({
                businessId,
                noticeNumber: noticeRef.trim(),
                noticeType: noticeType === "gst_drc_01" ? "DRC-01" : "ASMT-10",
                allegedTaxDifference: disputedAmount,
                discrepancyType,
            });
        }
        else {
            petition.mutate({ noticeType, noticeRef: noticeRef.trim(), disputedAmount, taxpayerName: bizName, gstinOrPan: activeBiz?.gstin || "" });
        }
    };
    const checkInvoice = (values) => {
        if (!values.vendorName.trim() && !values.invoiceNumber.trim()) {
            toast.error("Enter a vendor name or invoice number.");
            return;
        }
        invoiceAudit.mutate({ ...values, businessId });
    };
    // Only copy what OCR actually read; blanks stay blank so nothing is checked against invented values.
    const checkVaultDoc = (id) => {
        const item = docs.find((d) => String(d.document.id) === id);
        if (!item)
            return;
        const ext = item.extraction || {};
        const taxable = (ext.taxableValueMinor || ext.totalMinor || 0) / 100;
        const values = {
            ...invoice,
            vendorName: ext.vendorName || ext.buyerName || "",
            vendorGstin: ext.gstin || ext.buyerGstin || "",
            invoiceNumber: ext.invoiceNumber || `DOC-${item.document.id}`,
            taxableAmount: taxable,
            gstRate: ext.cgstMinor && ext.taxableValueMinor ? Math.round(((ext.cgstMinor * 2) / ext.taxableValueMinor) * 100) : invoice.gstRate,
            expenseCategory: ext.invoiceType === "sales" ? "Commercial Sales Revenue" : "Procurement of Services / Goods",
        };
        setInvoice(values);
        checkInvoice(values);
    };
    const ask = (text = question) => {
        if (!text.trim())
            return;
        setQuestion(text);
        copilot.mutate({ query: text.trim() });
    };

    const copy = (text) => navigator.clipboard.writeText(text).then(() => toast.success("Copied."), () => toast.error("Could not copy."));
    const download = (filename, content, type = "text/plain;charset=utf-8") => {
        const url = URL.createObjectURL(new Blob([content], { type }));
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(`Downloaded ${filename}`);
    };
    const downloadCsv = (filename, rows) => download(filename, toCsv(rows), "text/csv;charset=utf-8");

    const pnl = schedule3?.profitAndLoss || {};
    const outstanding = schedule3?.outstanding || {};
    const nextInstallment = advanceTax?.installments?.find((i) => i.status !== "paid");
    const audited = invoiceAudit.data;

    const exportSchedule3 = () => downloadCsv(`Profit_and_Loss_${bizName.replace(/[^a-zA-Z0-9]/g, "_")}.csv`, [
        ["Profit and loss from uploaded invoices (not audited)", bizName],
        ["Period", schedule3?.reportingPeriod],
        [],
        ["Line item", "Amount (INR)"],
        ["Revenue from operations", pnl.revenue?.revenueFromOperations ?? 0],
        ["Total expenses", pnl.expenses?.totalExpenses ?? 0],
        ["Profit before tax", pnl.profitBeforeTax ?? 0],
        ["Estimated tax", pnl.taxExpense?.totalTax ?? 0],
        ["Estimated profit after tax", pnl.profitAfterTax ?? 0],
        ["Receivables outstanding", outstanding.receivables ?? 0],
        ["Payables outstanding", outstanding.payables ?? 0],
    ]);
    const exportMsme = () => downloadCsv(`MSME_43Bh_${today()}.csv`, [
        ["Section 43B(h) MSME register", bizName],
        [],
        ["Invoice", "Vendor", "Category", "Amount (INR)", "Days outstanding", "Days allowed", "Disallowed"],
        ...(msme?.invoices || []).map((i) => [i.invoiceNumber || i.id, i.vendorName, i.enterpriseCategory || "micro", i.invoiceAmount || i.amount || 0, i.daysOutstanding ?? 0, i.maxDaysAllowed ?? 45, i.isDisallowedUnder43Bh ? "Yes" : "No"]),
    ]);
    const exportAdvanceTax = () => downloadCsv(`Advance_Tax_${today()}.csv`, [
        ["Advance tax computation", bizName],
        ["Taxable income (INR)", advanceTax?.netTaxableIncome ?? 0],
        ["Annual tax (INR)", advanceTax?.newRegimeTax ?? 0],
        ["TDS already deducted (INR)", advanceTax?.tdsAlreadyDeducted ?? 0],
        ["Net payable (INR)", advanceTax?.netPayableAfterTds ?? 0],
        [],
        ["Installment", "Due date", "Cumulative %", "Cumulative amount", "Installment amount", "Status"],
        ...(advanceTax?.installments || []).map((i) => [i.quarter, i.dueDate, i.cumulativePercentage, i.cumulativeAmount, i.quarterInstallment, i.status]),
    ]);
    const exportTds = () => downloadCsv(`TDS_Schedule_${today()}.csv`, [
        ["TDS schedule", bizName],
        [],
        ["Section", "Nature of payment", "Rate", "Threshold", "TDS due (INR)"],
        ...(tds?.sections || []).map((s) => [s.section, s.natureOfPayment, s.rate, s.threshold, s.currentMonthDeduction ?? 0]),
    ]);
    const exportForm3Cd = () => downloadCsv(`Form_3CD_worksheet_${today()}.csv`, [
        ["Form 3CD worksheet (not audited)", bizName],
        ["Assessment year", form3Cd?.assessmentYear],
        [],
        ["Clause", "Title", "Remarks", "Amount (INR)", "Status"],
        ...(form3Cd?.clauses || []).map((c) => [c.clause, c.title, c.remarks, c.amountInvolved ?? "", c.status]),
    ]);
    const exportAudit = () => downloadCsv(`Audit_Checklist_${today()}.csv`, [
        ["Audit preparation checklist", audit?.legalName || bizName],
        [],
        ["Category", "Item", "Required", "Records", "Evidence source"],
        ...(audit?.checklist || []).map((c) => [c.category, c.item, c.required ? "Yes" : "No", c.status === "ready" ? "Available" : "Missing", c.evidenceSource]),
    ]);
    const exportVoucher = () => download(`Invoice_Check_${audited.invoiceNumber || audited.certificateId}.txt`, [
        "PRAVA AUTOMATED INVOICE CHECK (not a CA certificate)",
        `Reference: ${audited.certificateId}`,
        `Checked: ${audited.verifiedAt}`,
        "",
        `Vendor: ${audited.vendorName} (${audited.vendorGstin || "no GSTIN"})`,
        `Invoice: ${audited.invoiceNumber} dated ${audited.invoiceDate}`,
        `Supply type: ${audited.taxSupplyType}`,
        `Taxable value: ${inr(audited.taxableAmount)}`,
        `Invoice total: ${inr(audited.totalInvoiceAmount)}`,
        `ITC: ${audited.itcEligible ? "Eligible" : `Blocked. ${audited.blockedReason}`}`,
        `MSME: ${audited.msmeAudit?.notice || "Not applicable"}`,
        `TDS: ${audited.tdsAudit ? `${audited.tdsAudit.section}, ${inr(audited.tdsAudit.tdsAmount)}` : "None"}`,
    ].join("\n"));
    const petitionText = () => {
        const d = petition.data;
        return [
            d.title,
            `Subject: ${d.subject}`,
            `Taxpayer: ${bizName} (GSTIN: ${activeBiz?.gstin || "N/A"})`,
            `Date: ${new Date().toLocaleDateString("en-IN")}`,
            "",
            "CITATIONS",
            ...(d.citations || []).map((c) => `- ${c}`),
            "",
            "GROUNDS",
            ...(d.legalGrounds || []),
            "",
            "PRAYER",
            d.prayerText,
            "",
            "Authorised signatory,",
            bizName,
        ].join("\n");
    };

    // Founder pay: rough comparison (flat 18% personal rate), not a slab computation.
    const companySaving = Math.round(founderSalary * 0.2288);
    const npsAmount = Math.round((founderSalary * npsPct) / 100);
    const personalTax = Math.round(Math.max(0, founderSalary - npsAmount - 75000) * 0.18);

    const pendingFindings = (cleanup?.findings || []).filter((f) => !reviewed[f.id]);
    const activeGroup = GROUPS.find((g) => g.tabs.some(([id]) => id === activeTab));
    const gstnReady = Boolean(gstn?.jsonString && gstn?.filename);
    const downloadGstn = () => download(gstn.filename, gstn.jsonString, "application/json");
    const attention = [
        msme?.overdueInvoicesCount > 0 && { key: "msme", title: `${msme.overdueInvoicesCount} MSME invoices overdue`, sub: "Unpaid amounts are disallowed under Section 43B(h).", tab: "msme-43bh" },
        gstr2b?.itcNotChecked > 0 && { key: "itc", title: `${inr(gstr2b.itcNotChecked)} input credit not checked`, sub: "Verify these invoices against GSTR-2B.", tab: "gstr-2b" },
        businessId && docsQuery.data && !docs.length && { key: "docs", title: "No documents uploaded yet", sub: "Figures stay at zero until you add invoices in Documents." },
    ].filter(Boolean).map((a) => ({ ...a, action: a.tab && <Button size="sm" variant="outline" onClick={() => setActiveTab(a.tab)}>Review</Button> }));

    return (<DashboardLayout>
      <div className="mx-auto max-w-6xl space-y-6 pb-16">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">CA Suite</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {[activeBiz?.name, activeBiz?.gstin && `GSTIN ${activeBiz.gstin}`].filter(Boolean).join(" · ") || "Tax, audit and compliance tools"}
          </p>
        </header>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-5">
          <div className="space-y-3">
            <nav aria-label="CA Suite sections" className="flex gap-6 overflow-x-auto border-b border-border">
              {GROUPS.map((g) => (<button key={g.label} type="button" aria-current={g === activeGroup ? "page" : undefined} onClick={() => setActiveTab(g.tabs[0][0])} className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 text-sm font-medium ${g === activeGroup ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                  {g.label}
                </button>))}
            </nav>
            {activeGroup.tabs.length > 1 && (<TabsList className="h-auto w-full justify-start overflow-x-auto rounded-none border-0 bg-transparent p-0">
                {activeGroup.tabs.map(([id, label]) => (<TabsTrigger key={id} value={id} className="flex-none">{label}</TabsTrigger>))}
              </TabsList>)}
          </div>

          <TabsContent value="overview" className="space-y-5">
            <Figures items={[
            { label: "GST payable", value: inr(gstn?.netCashPayable?.totalCashPayable), hint: `After ${inr(gstn?.itcDetails?.netItcAvailable?.total)} input credit`, onClick: () => setActiveTab("gstn-filing") },
            { label: "Next advance tax", value: inr(nextInstallment?.quarterInstallment), hint: nextInstallment ? `Due ${nextInstallment.dueDate}` : "Nothing pending", onClick: () => setActiveTab("advance-tax") },
            { label: "MSME disallowance risk", value: inr(msme?.totalDisallowanceAmount), hint: `${msme?.overdueInvoicesCount ?? 0} invoices overdue`, tone: msme?.totalDisallowanceAmount > 0 ? "bad" : undefined, onClick: () => setActiveTab("msme-43bh") },
            { label: "Estimated profit after tax", value: inr(pnl.profitAfterTax), hint: "From uploaded invoices", onClick: () => setActiveTab("schedule-3") },
        ]}/>
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <Panel title="Upcoming deadlines">
                <List empty="Loading deadlines…" items={[...(calendar || [])].sort((a, b) => a.daysRemaining - b.daysRemaining).map((d) => ({ key: d.id, title: d.title, sub: d.applicableSection, value: d.dueDate, valueSub: <span className={d.status === "critical_due" ? TONES.bad : d.status === "due_soon" ? TONES.warn : ""}>{d.daysRemaining} days left</span> }))}/>
              </Panel>
              <Panel title="Needs attention">
                <List empty="Nothing flagged right now." items={attention}/>
              </Panel>
            </div>
          </TabsContent>

          <TabsContent value="gstn-filing">
            <Split side={<Panel title="GSTR-3B summary" note={`Period ${gstn?.returnPeriod || "—"}`}>
                <div className="space-y-4 p-5">
                  <Lines rows={[
                ["Taxable supplies", inr(gstn?.outwardSupplies?.taxableSupplies)],
                ["CGST", inr(gstn?.outwardSupplies?.cgst)],
                ["SGST", inr(gstn?.outwardSupplies?.sgst)],
                ["IGST", inr(gstn?.outwardSupplies?.igst)],
                ["Input credit", inr(gstn?.itcDetails?.allOtherItc?.total)],
                ["Blocked u/s 17(5)", inr(gstn?.itcDetails?.ineligible17_5?.total)],
                ["Net eligible credit", inr(gstn?.itcDetails?.netItcAvailable?.total)],
                ["Cash tax payable", inr(gstn?.netCashPayable?.totalCashPayable), undefined, true],
            ]}/>
                  {gstn && !gstn.hasInvoices && <Warning>No invoices yet. Upload sales and purchase bills in Documents to fill this return.</Warning>}
                </div>
              </Panel>}>
              <Panel title="Portal JSON" note="Check against the GST portal before filing." actions={<>
                  <Button size="sm" variant="outline" disabled={!gstnReady} onClick={() => copy(gstn.jsonString)}><Copy className="size-3.5"/>Copy</Button>
                  <Button size="sm" disabled={!gstnReady} onClick={downloadGstn}><Download className="size-3.5"/>Download JSON</Button>
                </>}>
                <pre className="max-h-[520px] overflow-auto p-5 font-mono text-xs leading-relaxed text-muted-foreground">{gstn?.jsonString || "Loading…"}</pre>
              </Panel>
            </Split>
          </TabsContent>

          <TabsContent value="gstr-2b">
            <Panel title="GSTR-2B matching" note={`No GSTR-2B data is imported. Verify ${inr(gstr2b?.itcNotChecked)} of input credit on the GST portal before claiming it.`}>
              <List empty="No purchase invoices to reconcile." items={(gstr2b?.reconciliationRows || []).map((r) => {
            const matched = r.matchStatus === "matched" || r.matchStatus === "perfect_match";
            const unchecked = r.matchStatus === "not_checked";
            return { key: r.invoiceNumber, title: r.vendorName, tag: unchecked ? "Not checked" : matched ? "Matched" : "Missing in 2B", tone: unchecked ? "warn" : matched ? "good" : "bad", sub: `${r.vendorGstin || "GSTIN not read"} · Invoice ${r.invoiceNumber}`, value: inr(r.taxableValueInBooks), valueSub: `Credit ${inr(r.itcInBooks)}` };
        })}/>
            </Panel>
          </TabsContent>

          <TabsContent value="advance-tax">
            <Split side={<Panel title="Your figures">
                <div className="space-y-4 p-5">
                  <Choice label="Entity type" value={entityType} onChange={setEntityType} options={[["company", "Company"], ["individual_business", "Proprietor"], ["llp", "LLP"]]}/>
                  <NumberField label="Annual revenue (₹)" value={grossRevenue} onChange={setGrossRevenue}/>
                  <NumberField label="Operating expenses (₹)" value={operatingExpenses} onChange={setOperatingExpenses}/>
                  <NumberField label="Depreciation (₹)" value={depreciation} onChange={setDepreciation}/>
                  <NumberField label="TDS already deducted (₹)" value={tdsDeducted} onChange={setTdsDeducted}/>
                </div>
              </Panel>}>
              <Figures items={[
            { label: "Taxable income", value: inr(advanceTax?.netTaxableIncome) },
            { label: "Annual tax", value: inr(advanceTax?.newRegimeTax) },
            { label: "Payable after TDS", value: inr(advanceTax?.netPayableAfterTds) },
        ]}/>
              <Panel title="Installments" actions={<ExportButton onClick={exportAdvanceTax} disabled={!advanceTax}>Export CSV</ExportButton>}>
                <List empty="Loading…" items={(advanceTax?.installments || []).map((i) => ({ key: i.quarter, title: `${i.quarter} · ${i.dueDate}`, tag: i.status === "paid" ? "Date passed" : i.status === "due_soon" ? "Due soon" : "Upcoming", tone: i.status === "due_soon" ? "warn" : undefined, value: inr(i.quarterInstallment), valueSub: `${i.cumulativePercentage}% cumulative` }))}/>
              </Panel>
            </Split>
          </TabsContent>

          <TabsContent value="tds-hub">
            <Panel title="TDS by section" note={`Total due ${inr(tds?.totalTdsDue)} · deposit by the ${tds?.depositDueDate || "7th of next month"}`} actions={<ExportButton onClick={exportTds} disabled={!tds}>Export CSV</ExportButton>}>
              <List empty="Loading…" items={(tds?.sections || []).map((s) => ({ key: s.section, title: `${s.section} · ${s.natureOfPayment}`, sub: `Rate ${s.rate} · Threshold ${s.threshold}`, value: inr(s.currentMonthDeduction), valueSub: "on uploaded invoices" }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="founder-tax">
            <Split side={<Panel title="Founder pay">
                <div className="space-y-4 p-5">
                  <NumberField label="Annual salary (₹)" value={founderSalary} onChange={setFounderSalary}/>
                  <NumberField label="Employer NPS, % of salary" value={npsPct} onChange={setNpsPct}/>
                </div>
              </Panel>}>
              <Figures items={[
            { label: "Company tax saved", value: inr(companySaving), hint: "At 22.88%" },
            { label: "Tax-free NPS", value: inr(npsAmount), hint: "Section 80CCD(2)" },
            { label: "Net benefit vs dividend", value: inr(Math.max(0, companySaving - personalTax)) },
        ]}/>
              <Warning>Rough estimate using a flat 18% personal tax rate. Confirm with your CA using actual slabs.</Warning>
            </Split>
          </TabsContent>

          <TabsContent value="invoice-auditor">
            <Split side={<Panel title="Invoice details">
                <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); checkInvoice(invoice); }}>
                  {docs.length > 0 && (<Field label="Fill from an uploaded document">
                      <select className={controlClass} value="" onChange={(e) => checkVaultDoc(e.target.value)}>
                        <option value="">Choose…</option>
                        {docs.map((d) => <option key={d.document.id} value={d.document.id}>{d.extraction?.invoiceNumber || d.document.originalName}</option>)}
                      </select>
                    </Field>)}
                  <Field label="Vendor name"><Input value={invoice.vendorName} onChange={(e) => setInv("vendorName")(e.target.value)}/></Field>
                  <Field label="Vendor GSTIN"><Input value={invoice.vendorGstin} onChange={(e) => setInv("vendorGstin")(e.target.value)}/></Field>
                  <Field label="Invoice number"><Input value={invoice.invoiceNumber} onChange={(e) => setInv("invoiceNumber")(e.target.value)}/></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <NumberField label="Taxable value (₹)" value={invoice.taxableAmount} onChange={setInv("taxableAmount")}/>
                    <NumberField label="GST rate (%)" value={invoice.gstRate} onChange={setInv("gstRate")}/>
                  </div>
                  <Field label="Expense category"><Input value={invoice.expenseCategory} placeholder="e.g. Cloud hosting, catering" onChange={(e) => setInv("expenseCategory")(e.target.value)}/></Field>
                  <Field label="Vendor MSME class">
                    <select className={controlClass} value={invoice.msmeStatus} onChange={(e) => setInv("msmeStatus")(e.target.value)}>
                      <option value="micro">Micro</option>
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="non_msme">Not MSME</option>
                    </select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" className="size-4" checked={invoice.hasWrittenContract} onChange={(e) => setInv("hasWrittenContract")(e.target.checked)}/>
                    Written payment agreement
                  </label>
                  <Button type="submit" className="w-full" disabled={invoiceAudit.isPending}>{invoiceAudit.isPending ? "Checking…" : "Check invoice"}</Button>
                </form>
              </Panel>}>
              <Panel title="Result" note="Input credit, MSME due date and TDS" actions={audited && <ExportButton onClick={exportVoucher}>Download</ExportButton>}>
                {audited ? (<div className="p-5">
                    <Lines rows={[
                    ["Input credit", audited.itcEligible ? "Eligible" : "Blocked u/s 17(5)", audited.itcEligible ? "good" : "bad"],
                    ["Supply type", audited.taxSupplyType],
                    ["CGST / SGST / IGST", audited.cgst == null ? "Not determined" : `${inr(audited.cgst)} / ${inr(audited.sgst)} / ${inr(audited.igst)}`],
                    ["MSME payment window", audited.msmeAudit?.daysAllowed ? `${audited.msmeAudit.daysAllowed} days, by ${audited.msmeAudit.statutoryDueDate}` : "Not applicable"],
                    ["TDS", audited.tdsAudit ? `${inr(audited.tdsAudit.tdsAmount)} u/s ${audited.tdsAudit.section.replace("Section ", "")}` : "Not triggered"],
                    ["Invoice total", inr(audited.totalInvoiceAmount), undefined, true],
                ]}/>
                    {audited.blockedReason && <p className="mt-3 text-sm text-rose-500">{audited.blockedReason}</p>}
                  </div>) : <p className="px-5 py-10 text-center text-sm text-muted-foreground">Enter an invoice and run the check.</p>}
              </Panel>
            </Split>
          </TabsContent>

          <TabsContent value="msme-43bh">
            <Panel title="MSME vendor payables" note="Pay micro and small vendors within 45 days (15 without a written agreement), or the expense is disallowed under Section 43B(h). Vendors are treated as unpaid micro enterprises with an agreement unless recorded otherwise." actions={<ExportButton onClick={exportMsme} disabled={!msme}>Export CSV</ExportButton>}>
              <List empty="No overdue MSME payables." items={(msme?.invoices || []).map((i) => ({ key: i.id || i.invoiceNumber, title: i.vendorName, tag: i.isDisallowedUnder43Bh ? "Overdue" : "Within limit", tone: i.isDisallowedUnder43Bh ? "bad" : "good", sub: `Invoice ${i.invoiceNumber || i.id} · ${i.enterpriseCategory || "micro"}`, value: inr(i.invoiceAmount || i.amount), valueSub: `${i.daysOutstanding ?? 0} days outstanding` }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="books-cleanup">
            <Panel title="Ledger issues" note={cleanup ? `Scanned ${cleanup.scannedEntriesCount ?? 0} entries and ${cleanup.scannedDocumentsCount ?? 0} documents` : "Duplicates, suspense entries and negative cash"}>
              <List empty={cleanup ? "No open issues found." : "Scanning…"} items={pendingFindings.map((f) => ({ key: f.id, title: f.title, tag: f.severity, tone: f.severity === "critical" ? "bad" : "warn", sub: <>{f.description} <span className="text-foreground">Suggested fix: {f.suggestedCorrection}</span></>, action: <Button size="sm" variant="outline" onClick={() => setReviewed((prev) => ({ ...prev, [f.id]: true }))}>Hide as reviewed</Button> }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="schedule-3" className="space-y-5">
            <Warning>{schedule3?.basis || "Derived from uploaded invoices."} A balance sheet is not shown because capital, assets, loans and bank balances are not recorded.</Warning>
            <Panel title="Profit and loss" note={schedule3?.reportingPeriod} actions={<ExportButton onClick={exportSchedule3} disabled={!schedule3}>Export CSV</ExportButton>}>
              <div className="grid gap-8 p-5 md:grid-cols-2">
                <Lines rows={[
            ["Revenue", inr(pnl.revenue?.totalIncome)],
            ["Expenses", inr(pnl.expenses?.totalExpenses)],
            ["Profit before tax", inr(pnl.profitBeforeTax)],
            ["Estimated tax (22.88%)", inr(pnl.taxExpense?.totalTax)],
            ["Estimated profit after tax", inr(pnl.profitAfterTax), undefined, true],
        ]}/>
                <div>
                  <Lines rows={[
            ["Receivables outstanding", inr(outstanding.receivables)],
            ["Payables outstanding", inr(outstanding.payables)],
        ]}/>
                  <p className="mt-3 text-xs text-muted-foreground">Payments are not tracked, so every invoice counts as outstanding.</p>
                </div>
              </div>
            </Panel>
          </TabsContent>

          <TabsContent value="tax-audit" className="space-y-5">
            <Warning>Worksheet only, not a tax audit. Clauses without supporting records are marked not available.</Warning>
            <Panel title="Form 3CD clauses" note={`Section 44AB · AY ${form3Cd?.assessmentYear || "—"}`} actions={<ExportButton onClick={exportForm3Cd} disabled={!form3Cd}>Export CSV</ExportButton>}>
              <List empty="Loading…" items={(form3Cd?.clauses || []).map((c) => ({ key: c.clause, title: `${c.clause} · ${c.title}`, tag: c.status, sub: c.remarks, value: c.amountInvolved == null ? undefined : inr(c.amountInvolved) }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="audit-prep" className="space-y-5">
            <Panel title="Audit checklist" note={audit ? `${audit.legalName} · records available for ${audit.readinessScorePct}% of required items` : undefined} actions={<ExportButton onClick={exportAudit} disabled={!audit}>Export CSV</ExportButton>}>
              <List empty="Loading…" items={(audit?.checklist || []).map((c) => ({ key: c.id, title: c.item, tag: c.status === "ready" ? "Records available" : c.required ? "Missing" : "Optional", tone: c.status === "ready" ? "good" : c.required ? "warn" : undefined, sub: `${c.category} · ${c.evidenceSource}` }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="roc-compliance">
            <Panel title="ROC filings" note={roc?.eligible ? "Standard annual filing dates. Confirm against your AGM date." : undefined}>
              <List empty={roc ? roc.message || "Not applicable to this business type." : "Loading…"} items={(roc?.obligations || []).map((o) => ({ key: o.form, title: `${o.form} · ${o.title}`, sub: `${o.statutorySection} · Penalty: ${o.penaltyRule}`, value: o.deadline, valueSub: "due" }))}/>
            </Panel>
          </TabsContent>

          <TabsContent value="notice-defense">
            <Split side={<Panel title="Notice details">
                <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); draftNotice(); }}>
                  <Choice label="Reply format" value={noticeMode} onChange={setNoticeMode} options={[["drc06", "GST DRC-06"], ["petition", "Legal petition"]]}/>
                  <Field label="Notice type">
                    <select className={controlClass} value={noticeType} onChange={(e) => setNoticeType(e.target.value)}>
                      <option value="gst_asmt_10">GST ASMT-10 (scrutiny)</option>
                      <option value="gst_drc_01">GST DRC-01 (show cause)</option>
                      <option value="it_143_1">Income tax 143(1) intimation</option>
                      <option value="it_139_9">Income tax 139(9) defective return</option>
                    </select>
                  </Field>
                  {noticeMode === "drc06" && (<Field label="Allegation">
                      <select className={controlClass} value={discrepancyType} onChange={(e) => setDiscrepancyType(e.target.value)}>
                        <option value="gstr2b_vs_3b_itc">GSTR-2B vs 3B credit mismatch</option>
                        <option value="gstr1_vs_3b_outward">GSTR-1 vs 3B turnover mismatch</option>
                        <option value="sec_16_4_time_bar">Section 16(4) time limit</option>
                      </select>
                    </Field>)}
                  <Field label="Notice number / DIN"><Input value={noticeRef} onChange={(e) => setNoticeRef(e.target.value)}/></Field>
                  <NumberField label="Disputed amount (₹)" value={disputedAmount} onChange={setDisputedAmount}/>
                  <Button type="submit" className="w-full" disabled={petition.isPending || drc06.isPending}>{petition.isPending || drc06.isPending ? "Drafting…" : "Draft reply"}</Button>
                </form>
              </Panel>}>
              {noticeMode === "drc06" && drc06.data ? (<Panel title={`${drc06.data.statutoryForm} draft`} note={`Due ${drc06.data.responseDeadline} · ${drc06.data.daysRemaining} days left`} actions={<>
                    <ExportButton onClick={() => download(`DRC06_${noticeRef || "reply"}.txt`, drc06.data.draftReplyText || "")}>Download</ExportButton>
                    <Button size="sm" variant="outline" onClick={() => copy(drc06.data.draftReplyText)}><Copy className="size-3.5"/>Copy</Button>
                  </>}>
                  <div className="space-y-5 p-5">
                    {drc06.data.warning && <Warning>{drc06.data.warning}</Warning>}
                    <Bullets title="Citations" items={drc06.data.legalCitations}/>
                    <pre className="whitespace-pre-wrap rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed">{drc06.data.draftReplyText}</pre>
                  </div>
                </Panel>) : noticeMode === "petition" && petition.data ? (<Panel title={petition.data.title} note={petition.data.subject} actions={<>
                    <ExportButton onClick={() => download(`Notice_Reply_${noticeRef || "draft"}.txt`, petitionText())}>Download</ExportButton>
                    <Button size="sm" variant="outline" onClick={() => copy(petitionText())}><Copy className="size-3.5"/>Copy</Button>
                  </>}>
                  <div className="space-y-5 p-5">
                    <Warning>Draft only. Have a CA verify the facts and citations before filing.</Warning>
                    <Bullets title="Citations" items={petition.data.citations}/>
                    <Bullets title="Grounds" items={petition.data.legalGrounds}/>
                    <Bullets title="Prayer" items={[petition.data.prayerText]}/>
                  </div>
                </Panel>) : (<Panel><p className="px-5 py-10 text-center text-sm text-muted-foreground">Fill in the notice details to draft a reply.</p></Panel>)}
            </Split>
          </TabsContent>

          <TabsContent value="ca-copilot" className="space-y-5">
            <Panel title="Ask a tax question" note="Automated guidance with citations. Not a CA opinion.">
              <form className="space-y-3 p-5" onSubmit={(e) => { e.preventDefault(); ask(); }}>
                <textarea aria-label="Your question" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. Can I claim ITC on laptops bought for developers?" className="w-full resize-none rounded-md border border-input bg-background p-3 text-sm"/>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={copilot.isPending || !question.trim()}>{copilot.isPending ? "Asking…" : "Ask"}</Button>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {QUESTIONS.map((q) => <button key={q} type="button" onClick={() => ask(q)} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">{q}</button>)}
                </div>
              </form>
            </Panel>
            {copilot.data && (<Panel title="Answer" note={copilot.data.riskAssessment} actions={<Button size="sm" variant="outline" onClick={() => copy([copilot.data.answer, "", ...(copilot.data.legalCitations || [])].join("\n"))}><Copy className="size-3.5"/>Copy</Button>}>
                <div className="space-y-5 p-5">
                  <p className="text-sm leading-relaxed">{copilot.data.answer}</p>
                  <Bullets title="Citations" items={copilot.data.legalCitations}/>
                  <Bullets title="Next steps" items={copilot.data.actionItems}/>
                </div>
              </Panel>)}
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>);
}
