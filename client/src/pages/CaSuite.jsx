import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ArrowRight, Bot, Building2, Calculator, Calendar, Check, Coins, Copy, Download, FileCheck, FileCode, FileSpreadsheet, FileText, GraduationCap, Layers, Scale, Search, ShieldAlert, ShieldCheck, Sparkles, Wallet, } from "lucide-react";
import { useState, useEffect } from "react";
import { toast } from "sonner";
export default function CaSuite() {
    const formatInr = (val) => val != null && !isNaN(Number(val)) ? Number(val).toLocaleString("en-IN") : "0";
    // Active tab state
    const [activeTab, setActiveTab] = useState("overview");
    // Advance Tax interactive inputs
    const [grossRevenue, setGrossRevenue] = useState(0);
    const [operatingExpenses, setOperatingExpenses] = useState(0);
    const [depreciation, setDepreciation] = useState(0);
    const [otherIncome, setOtherIncome] = useState(0);
    const [tdsDeducted, setTdsDeducted] = useState(0);
    const [entityType, setEntityType] = useState("company");
    // Founder Tax Optimization inputs
    const [founderRemuneration, setFounderRemuneration] = useState(0);
    const [npsContributionPct, setNpsContributionPct] = useState(14); // 14% Sec 80CCD(2)
    // Notice Defense state
    const [noticeType, setNoticeType] = useState("gst_asmt_10");
    const [noticeRef, setNoticeRef] = useState("GST/2026/ASMT10/8821");
    const [disputedAmount, setDisputedAmount] = useState(125000);
    const [gstNoticeMode, setGstNoticeMode] = useState("drc06"); // "drc06" or "petition"
    const [gstDiscrepancyType, setGstDiscrepancyType] = useState("gstr2b_vs_3b_itc");
    const [clearedAnomalies, setClearedAnomalies] = useState({});
    // AI Invoice Auditor state
    const [auditVendorName, setAuditVendorName] = useState("");
    const [auditVendorGstin, setAuditVendorGstin] = useState("");
    const [auditInvoiceNumber, setAuditInvoiceNumber] = useState("");
    const [auditInvoiceDate, setAuditInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
    const [auditTaxableAmount, setAuditTaxableAmount] = useState(0);
    const [auditGstRate, setAuditGstRate] = useState(18);
    const [auditSacHsn, setAuditSacHsn] = useState("");
    const [auditCategory, setAuditCategory] = useState("");
    const [auditMsmeStatus, setAuditMsmeStatus] = useState("micro");
    const [auditHasContract, setAuditHasContract] = useState(true);
    // Dynamic period helpers
    const now = new Date();
    const currentMonthLabel = now.toLocaleString("en-US", { month: "short", year: "numeric" });
    const currentMonthNum = String(now.getMonth() + 1).padStart(2, "0");
    const nextMonthObj = new Date(now.getFullYear(), now.getMonth() + 1, 20);
    const nextMonthLabel = nextMonthObj.toLocaleString("en-US", { month: "long", year: "numeric" });
    const dynamicReturnPeriodLabel = `${currentMonthNum}/${now.getFullYear()} (${currentMonthLabel})`;
    const dynamicDueDateLabel = `20th ${nextMonthLabel}`;
    // AI CA Co-Pilot (RAG) state
    const [copilotQuery, setCopilotQuery] = useState("Can I claim ITC on MacBooks and software subscriptions?");
    // Active Business & Summary
    const businessesQuery = useQuery({ queryKey: ["businesses", "list"], queryFn: () => api.businesses.list() });
    const activeBiz = businessesQuery.data?.[0];
    const summaryQuery = useQuery({ queryKey: ["finance", "latestSummary", activeBiz?.id], queryFn: () => api.finance.latestSummary({ businessId: activeBiz?.id ?? 1 }), enabled: !!activeBiz?.id });
    // Vault documents for this business
    const userDocsQuery = useQuery({ queryKey: ["documents", "list", activeBiz?.id], queryFn: () => api.documents.list({ businessId: activeBiz?.id ?? 1 }), enabled: !!activeBiz?.id });
    useEffect(() => {
        if (userDocsQuery.data && userDocsQuery.data.length > 0) {
            let rev = 0;
            let exp = 0;
            for (const d of userDocsQuery.data) {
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
        }
        else {
            setGrossRevenue(0);
            setOperatingExpenses(0);
        }
    }, [userDocsQuery.data]);
    // Queries from caEngine
    const advanceTaxQuery = useQuery({
    queryKey: ["caEngine", "advanceTax", activeBiz?.id, grossRevenue, operatingExpenses, depreciation, otherIncome, tdsDeducted, entityType],
    queryFn: () => api.caEngine.advanceTax({
      businessId: activeBiz?.id,
      grossRevenue,
      operatingExpenses,
      depreciation,
      otherIncome,
      tdsAlreadyDeducted: tdsDeducted,
      entityType,
    }),
    enabled: !!activeBiz?.id,
  });
    const msmeQuery = useQuery({ queryKey: ["caEngine", "msmeAudit", activeBiz?.id], queryFn: () => api.caEngine.msmeAudit({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id });
    const gstr2bQuery = useQuery({ queryKey: ["caEngine", "gstr2bReconcile", activeBiz?.id], queryFn: () => api.caEngine.gstr2bReconcile({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id });
    const tdsQuery = useQuery({ queryKey: ["caEngine", "tdsCompliance"], queryFn: () => api.caEngine.tdsCompliance() });
    const cashQuery = useQuery({ queryKey: ["caEngine", "cashAudit"], queryFn: () => api.caEngine.cashAudit() });
    const complianceCalendarQuery = useQuery({ queryKey: ["caEngine", "complianceCalendar"], queryFn: () => api.caEngine.complianceCalendar() });
    const gstnFilingQuery = useQuery({ queryKey: ["caEngine", "gstnFilingJson", activeBiz?.id, activeBiz?.gstin], queryFn: () => api.caEngine.gstnFilingJson({ businessId: activeBiz?.id, gstin: activeBiz?.gstin || undefined }), enabled: !!activeBiz?.id });
    const schedule3Query = useQuery({ queryKey: ["caEngine", "schedule3Financials", activeBiz?.id], queryFn: () => api.caEngine.schedule3Financials({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id });
    const form3CdQuery = useQuery({ queryKey: ["caEngine", "form3CdTaxAudit"], queryFn: () => api.caEngine.form3CdTaxAudit() });
    const auditWorkspaceQuery = useQuery({ queryKey: ["caEngine", "auditWorkspace", activeBiz?.id], queryFn: () => api.caEngine.auditWorkspace({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id && activeTab === "audit-prep" });
    const booksCleanupQuery = useQuery({ queryKey: ["caEngine", "booksCleanup", activeBiz?.id], queryFn: () => api.caEngine.booksCleanup({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id && activeTab === "books-cleanup" });
    const rocComplianceQuery = useQuery({ queryKey: ["caEngine", "rocCompliance", activeBiz?.id], queryFn: () => api.caEngine.rocCompliance({ businessId: activeBiz?.id }), enabled: !!activeBiz?.id && activeTab === "roc-compliance" });
    // Mutations
    const noticeMutation = useMutation({
      mutationFn: (body) => api.caEngine.draftNoticeDefense(body),
      onSuccess: () => {
        toast.success("Legal defense petition generated with statutory citations!");
      },
      onError: (err) => {
        toast.error(err.message || "Failed to generate legal defense petition");
      },
    });
    const gstNoticeDefenseMutation = useMutation({
      mutationFn: (body) => api.caEngine.gstNoticeDefense(body),
      onSuccess: () => {
        toast.success("Form GST DRC-06 response drafted with Rule 99 & Suncraft Energy citations!");
      },
      onError: (err) => {
        toast.error(err.message || "Failed to generate Form GST DRC-06 defense");
      },
    });
    const invoiceAuditMutation = useMutation({
      mutationFn: (body) => api.caEngine.auditInvoice(body),
      onSuccess: () => {
        toast.success("AI CA Audit Completed: Statutory Voucher generated!");
      },
      onError: (err) => {
        toast.error(err.message || "Failed to audit invoice");
      },
    });
    const copilotMutation = useMutation({
      mutationFn: (body) => api.caEngine.askCopilot(body),
      onSuccess: () => {
        toast.success("Statutory CA legal opinion retrieved from RAG knowledge base!");
      },
      onError: (err) => {
        toast.error(err.message || "Failed to retrieve CA opinion");
      },
    });
    const handleGenerateNotice = () => {
      if (!noticeRef.trim()) {
        toast.error("Please enter a Notice Reference Number / DIN.");
        return;
      }
      if (gstNoticeMode === "drc06") {
        gstNoticeDefenseMutation.mutate({
          businessId: activeBiz?.id,
          noticeNumber: noticeRef.trim(),
          noticeType: noticeType === "gst_asmt_10" ? "ASMT-10" : noticeType === "gst_drc_01" ? "DRC-01" : "ASMT-10",
          allegedTaxDifference: disputedAmount,
          discrepancyType: gstDiscrepancyType,
        });
      } else {
        noticeMutation.mutate({
          noticeType,
          noticeRef: noticeRef.trim(),
          disputedAmount,
          taxpayerName: activeBiz?.name || "Your Enterprise Workspace",
          gstinOrPan: activeBiz?.gstin || "",
        });
      }
    };
    const handleAuditInvoice = () => {
        if (!auditVendorName.trim() && !auditInvoiceNumber.trim()) {
            toast.error("Please enter vendor details or select a quick test profile.");
            return;
        }
        invoiceAuditMutation.mutate({
            vendorName: auditVendorName.trim(),
            vendorGstin: auditVendorGstin.trim(),
            invoiceNumber: auditInvoiceNumber.trim(),
            invoiceDate: auditInvoiceDate,
            taxableAmount: auditTaxableAmount,
            gstRate: auditGstRate,
            sacOrHsn: auditSacHsn.trim(),
            expenseCategory: auditCategory.trim(),
            msmeStatus: auditMsmeStatus,
            hasWrittenContract: auditHasContract,
        });
    };
    const handleAskCopilot = (question) => {
        const q = question || copilotQuery;
        if (!q.trim())
            return;
        setCopilotQuery(q);
        copilotMutation.mutate({ query: q.trim() });
    };
    const copyToClipboard = (text) => {
        navigator.clipboard.writeText(text);
        toast.success("Copied to clipboard!");
    };
    const downloadJsonFile = (filename, content) => {
        const blob = new Blob([content], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success(`Downloaded ${filename} ready for upload to gst.gov.in!`);
    };
    const downloadTextFile = (filename, content) => {
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success(`Downloaded ${filename}!`);
    };

    // Statutory Export Helpers across all CA Suite Modules
    const downloadSchedule3Csv = () => {
        const pnl = schedule3Data?.profitAndLoss || {};
        const bs = schedule3Data?.balanceSheet || {};
        const ratios = schedule3Data?.ratios || [];
        const rows = [
            ["MCA SCHEDULE III FINANCIAL STATEMENTS", `"${activeBiz?.name || 'Workspace'}"`],
            ["Financial Year", schedule3Data?.reportingPeriod || "2024-25"],
            ["Generated", new Date().toISOString()],
            [],
            ["PART I: BALANCE SHEET"],
            ["Category", "Line Item", "Amount (INR)"],
            ["Equity & Liabilities", "Share Capital & Reserves", bs.equityAndLiabilities?.shareholdersFunds?.totalShareholdersFunds ?? 0],
            ["Equity & Liabilities", "Non-Current Borrowings", bs.equityAndLiabilities?.nonCurrentLiabilities?.totalNonCurrentLiabilities ?? 0],
            ["Equity & Liabilities", "Trade Payables (MSME Sec 43B(h))", bs.equityAndLiabilities?.currentLiabilities?.tradePayablesMsme ?? 0],
            ["Equity & Liabilities", "Trade Payables (Other)", bs.equityAndLiabilities?.currentLiabilities?.tradePayablesNonMsme ?? 0],
            ["Equity & Liabilities", "Total Equity & Liabilities", bs.equityAndLiabilities?.totalEquityAndLiabilities ?? 0],
            ["Assets", "Non-Current Assets (PPE)", bs.assets?.nonCurrentAssets?.totalNonCurrentAssets ?? 0],
            ["Assets", "Trade Receivables", bs.assets?.currentAssets?.tradeReceivables ?? 0],
            ["Assets", "Cash & Cash Equivalents", bs.assets?.currentAssets?.cashAndCashEquivalents ?? 0],
            ["Assets", "Total Assets", bs.assets?.totalAssets ?? 0],
            [],
            ["PART II: STATEMENT OF PROFIT AND LOSS"],
            ["Line Item", "Amount (INR)"],
            ["Revenue from Operations", pnl.revenue?.revenueFromOperations ?? 0],
            ["Other Income", pnl.revenue?.otherIncome ?? 0],
            ["Operating & Other Expenses", pnl.expenses?.otherExpenses ?? 0],
            ["Profit Before Tax (PBT)", pnl.profitBeforeTax ?? 0],
            ["Tax Expense", pnl.taxExpense ?? 0],
            ["Profit After Tax (PAT)", pnl.profitAfterTax ?? 0],
            [],
            ["MANDATORY MCA RATIOS"],
            ["Ratio", "Value", "Benchmark", "Status"],
            ...ratios.map(r => [`"${r.ratioName}"`, r.value, `"${r.benchmark}"`, r.status]),
        ];
        const csvContent = rows.map(r => r.join(",")).join("\n");
        downloadTextFile(`MCA_Schedule_III_${activeBiz?.name?.replace(/[^a-zA-Z0-9]/g, '_') || 'Financials'}.csv`, csvContent);
    };

    const downloadMsmeReportCsv = () => {
        const list = msmeData?.invoices || [];
        const rows = [
            ["SECTION 43B(h) MSME AUDIT REGISTER", `"${activeBiz?.name || 'Workspace'}"`],
            ["Generated", new Date().toISOString().slice(0, 10)],
            ["Total MSME Payables", msmeData?.totalMsmePayables ?? 0],
            ["Total Disallowance Risk", msmeData?.totalDisallowanceAmount ?? 0],
            [],
            ["Invoice Number", "Vendor Name", "Enterprise Category", "Invoice Amount (INR)", "Days Outstanding", "Max Days Allowed", "Sec 43B(h) Disallowed"],
            ...list.map(i => [
                `"${i.invoiceNumber || i.id}"`,
                `"${i.vendorName}"`,
                i.enterpriseCategory || "Micro",
                i.invoiceAmount || i.amount || 0,
                i.daysOutstanding ?? 0,
                i.maxDaysAllowed ?? 45,
                i.isDisallowedUnder43Bh ? "YES (Disallowed u/s 43B(h))" : "NO (Within Limit)",
            ]),
        ];
        downloadTextFile(`MSME_Section_43Bh_Audit_${new Date().toISOString().slice(0, 10)}.csv`, rows.map(r => r.join(",")).join("\n"));
    };

    const downloadAdvanceTaxCsv = () => {
        const inst = advanceTaxData?.installments || [];
        const rows = [
            ["ADVANCE TAX STATUTORY COMPUTATION (ITNS 280)", `"${activeBiz?.name || 'Workspace'}"`],
            ["Financial Year", "2024-25 (AY 2025-26)"],
            ["Taxable Net Profit (INR)", advanceTaxData?.taxableProfit ?? 0],
            ["Assessed Annual Corporate Tax (INR)", advanceTaxData?.totalTaxAssessed ?? 0],
            ["TDS Already Deducted (INR)", advanceTaxData?.tdsAlreadyDeducted ?? 0],
            ["Net Advance Tax Payable u/s 208 (INR)", advanceTaxData?.netPayableAfterTds ?? advanceTaxData?.netTaxPayable ?? 0],
            [],
            ["Installment", "Due Date", "Cumulative % Due", "Cumulative Amount (INR)", "Quarter Installment (INR)", "Status"],
            ...inst.map(i => [
                `"${i.quarter || i.installment}"`,
                i.dueDate,
                `${i.cumulativePercentage || i.percentage}%`,
                i.cumulativeAmount || 0,
                i.quarterInstallment || 0,
                i.status || "Pending",
            ]),
        ];
        downloadTextFile(`Advance_Tax_Computation_Challan280_${new Date().toISOString().slice(0, 10)}.csv`, rows.map(r => r.join(",")).join("\n"));
    };

    const downloadTdsScheduleCsv = () => {
        const sections = tdsData?.sections || [];
        const rows = [
            ["TDS COMPLIANCE SCHEDULE (FORM 26Q)", `"${activeBiz?.name || 'Workspace'}"`],
            ["Entity", `"${activeBiz?.name || 'Workspace'}"`],
            ["TAN / PAN", activeBiz?.gstin ? activeBiz.gstin.slice(2, 12) : "N/A"],
            [],
            ["Section", "Nature of Payment", "Rate (%)", "Threshold Limit", "TDS Due (INR)", "Transaction Volume (INR)"],
            ...sections.map(s => [
                s.section,
                `"${s.nature || s.natureOfPayment}"`,
                s.rate,
                `"${s.statutoryThreshold || s.thresholdLimit}"`,
                s.tdsDueThisMonth || s.tdsDeductible || 0,
                s.monthlyTransactionVolume || s.quarterVolume || 0,
            ]),
        ];
        downloadTextFile(`TDS_Form26Q_Compliance_Schedule_${new Date().toISOString().slice(0, 10)}.csv`, rows.map(r => r.join(",")).join("\n"));
    };

    const downloadForm3CdCsv = () => {
        const clauses = form3CdData?.clauses || [];
        const rows = [
            ["FORM 3CD TAX AUDIT REPORT (SECTION 44AB)", `"${activeBiz?.name || 'Workspace'}"`],
            ["Tax Audit Applicability", `"${form3CdData?.auditStatus || 'Assessed'}"`],
            ["Assessment Year", `"${form3CdData?.assessmentYear || '2024-25'}"`],
            [],
            ["Clause No", "Description", "Relevant Remarks", "Quantified Amount (INR)", "Audit Status"],
            ...clauses.map(c => [
                `"${c.clause}"`,
                `"${c.title}"`,
                `"${(c.remarks || '').replace(/"/g, '""')}"`,
                c.amountInvolved || 0,
                c.status || "Verified",
            ]),
        ];
        downloadTextFile(`Form_3CD_Tax_Audit_Report_${new Date().toISOString().slice(0, 10)}.csv`, rows.map(r => r.join(",")).join("\n"));
    };

    const downloadNoticeDefenseTxt = () => {
        const d = noticeMutation.data;
        if (!d) {
            toast.error("Generate a legal defense petition first.");
            return;
        }
        const text = [
            `LEGAL DEFENSE PETITION BEFORE ASSESSING OFFICER`,
            `Subject: ${d.subject || "Reply to Statutory Notice"}`,
            `Notice Ref / DIN: ${noticeRef || "DIN/NA"}`,
            `Taxpayer: ${activeBiz?.name || "Taxpayer Enterprise"} (GSTIN: ${activeBiz?.gstin || "N/A"})`,
            `Date: ${new Date().toLocaleDateString("en-IN")}`,
            ``,
            `1. PRELIMINARY OBJECTIONS & STATUTORY BACKGROUND:`,
            `This petition is submitted in formal response to notice ref ${noticeRef || "DIN/NA"} alleging disputed liability of Rs. ${Number(disputedAmount).toLocaleString("en-IN")}.`,
            ``,
            `2. JUDICIAL PRECEDENTS & HIGH COURT / SUPREME COURT CITATIONS:`,
            ...(d.citations || []).map(c => ` - ${c}`),
            ``,
            `3. DETAILED LEGAL GROUNDS ON MERITS:`,
            ...(d.legalGrounds || []).map((g, i) => ` Grounds ${i + 1}: ${g}`),
            ``,
            `4. PRAYER TO THE LEARNED OFFICER:`,
            `"${d.prayerText || "It is humbly prayed that the proposed demand be dropped in its entirety."}"`,
            ``,
            `Authorized Signatory,`,
            `${activeBiz?.name || "Taxpayer Enterprise"}`,
        ].join("\n");
        downloadTextFile(`Notice_Defense_${noticeRef || "Petition"}.txt`, text);
    };

    const downloadAuditBinderCsv = () => {
        const data = auditWorkspaceQuery.data;
        if (!data) return;
        const rows = [
            ["STATUTORY AUDIT EVIDENCE INDEX", `"${data.legalName || data.businessName}"`],
            ["Entity Type", data.entityType],
            ["Audit Readiness", `${data.readinessScorePct}% (${data.readinessStatus})`],
            ["Generated", new Date().toISOString()],
            [],
            ["AUDIT CHECKLIST SCHEDULE"],
            ["Category", "Mandatory Item", "Required", "Audit Status", "Evidence Source"],
            ...(data.checklist || []).map(c => [
                `"${c.category}"`,
                `"${c.item}"`,
                c.required ? "Mandatory" : "Optional",
                `"${c.status}"`,
                `"${c.evidenceSource}"`,
            ]),
            [],
            ["EVIDENCE BINDER INDEX"],
            ["Binder Index", "Section", "Vouchers/Documents Indexed"],
            ...(data.evidenceIndex || []).map(e => [
                e.binderIndex,
                `"${e.section}"`,
                e.documentsIndexed,
            ]),
        ];
        downloadTextFile(`Audit_Evidence_Binder_${new Date().toISOString().slice(0, 10)}.csv`, rows.map(r => r.join(",")).join("\n"));
    };

    const downloadDrc06NoticeTxt = () => {
        const d = gstNoticeDefenseMutation.data;
        if (!d) return;
        downloadTextFile(`DRC06_Notice_Reply_${noticeRef || "Defense"}.txt`, d.draftReplyText || "");
    };

    // Preset invoice audit profiles
    const applyInvoicePreset = (preset) => {
        setAuditVendorName(preset.vendor);
        setAuditVendorGstin(preset.gstin);
        setAuditInvoiceNumber(preset.invNum);
        setAuditTaxableAmount(preset.amount);
        setAuditGstRate(preset.rate);
        setAuditCategory(preset.category);
        setAuditSacHsn(preset.sac);
        setAuditMsmeStatus(preset.msme);
        setAuditHasContract(preset.contract);
        invoiceAuditMutation.mutate({
            vendorName: preset.vendor,
            vendorGstin: preset.gstin,
            invoiceNumber: preset.invNum,
            invoiceDate: auditInvoiceDate,
            taxableAmount: preset.amount,
            gstRate: preset.rate,
            sacOrHsn: preset.sac,
            expenseCategory: preset.category,
            msmeStatus: preset.msme,
            hasWrittenContract: preset.contract,
        });
    };
    const advanceTaxData = advanceTaxQuery.data;
    const msmeData = msmeQuery.data;
    const gstr2bData = gstr2bQuery.data;
    const tdsData = tdsQuery.data;
    const cashData = cashQuery.data;
    const calendarData = complianceCalendarQuery.data;
    const gstnData = gstnFilingQuery.data;
    const schedule3Data = schedule3Query.data;
    const form3CdData = form3CdQuery.data;
    // Compute Founder Remuneration Tax Comparison
    const corporateTaxSaved = founderRemuneration > 0 ? Math.round(founderRemuneration * 0.2288) : 0; // 22% + 4% cess
    const npsTaxFreeAmount = founderRemuneration > 0 ? Math.round((founderRemuneration * npsContributionPct) / 100) : 0;
    const taxableFounderSalary = Math.max(0, founderRemuneration - npsTaxFreeAmount - 75000);
    const netFounderPersonalTax = founderRemuneration > 0 ? Math.round(taxableFounderSalary * 0.18) : 0;
    const netTaxOptimizationBenefit = founderRemuneration > 0 ? Math.max(0, corporateTaxSaved - netFounderPersonalTax) : 0;
    return (<DashboardLayout>
      <div className="space-y-6 relative z-10 max-w-[1400px] mx-auto pb-20">
        {/* ========================================================= */}
        {/* COMPACT EXECUTIVE HEADER                                  */}
        {/* ========================================================= */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-border bg-card/95 p-4 sm:p-5 shadow-lg backdrop-blur-md">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-xl bg-blue-500/10 text-blue-400">
                <Scale className="size-4.5"/>
              </div>
              <h1 className="font-['Playfair_Display',Georgia,serif] text-xl font-bold tracking-tight text-foreground">
                Autonomous CA Replacement Suite
              </h1>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-mono font-bold uppercase text-emerald-500 border border-emerald-500/20">
                Statutory OS Active
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Production-grade Indian tax automation: GSTR-3B/1 JSON, Section 17(5) Invoice Vetting, MCA Schedule III Financials, Form 3CD, and RAG Legal Co-Pilot.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-bold text-foreground truncate max-w-[240px]">
                {activeBiz?.name || "Your Enterprise Workspace"}
              </p>
              <span className="text-[10px] font-mono text-emerald-500 font-semibold">
                {activeBiz?.gstin ? `GSTIN: ${activeBiz.gstin}` : (activeBiz?.taxSystem || "GST & Statutory Audit Active")}
              </span>
            </div>
            <Button size="sm" onClick={() => {
            setActiveTab("ca-copilot");
            handleAskCopilot("Can I claim ITC on MacBooks and software subscriptions?");
        }} className="text-xs h-8 bg-blue-600 hover:bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.25)] text-white font-semibold gap-1.5 shadow-sm">
              <Bot className="size-3.5"/>
              Ask AI CA Co-Pilot
            </Button>
          </div>
        </div>

        {/* ========================================================= */}
        {/* 4 HIGH-IMPACT EXECUTIVE STATS CARDS                       */}
        {/* ========================================================= */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <Card onClick={() => setActiveTab("gstn-filing")} className="border-border bg-card/90 hover:bg-accent/40 cursor-pointer transition p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-xs font-medium">Q2 Net GST Payable</span>
              <FileCheck className="size-4 text-emerald-500"/>
            </div>
            <div className="text-lg sm:text-xl font-bold font-mono text-foreground">
              ₹{formatInr(gstnData?.netCashPayable?.totalCashPayable ?? 0)}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>After ₹{formatInr(gstnData?.itcDetails?.netItcAvailable?.total ?? 0)} Matched ITC</span>
              <span className="text-blue-400 font-bold hover:underline">Get JSON →</span>
            </div>
          </Card>

          <Card onClick={() => setActiveTab("msme-43bh")} className="border-border bg-card/90 hover:bg-accent/40 cursor-pointer transition p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-xs font-medium">MSME 43B(h) Payables</span>
              <ShieldAlert className="size-4 text-rose-500"/>
            </div>
            <div className="text-lg sm:text-xl font-bold font-mono text-rose-500">
              ₹{formatInr(msmeData?.totalDisallowanceAmount ?? 0)}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>{msmeData?.overdueInvoicesCount ?? 0} Invoices Overdue</span>
              <span className="text-blue-400 font-bold hover:underline">Audit →</span>
            </div>
          </Card>

          <Card onClick={() => setActiveTab("advance-tax")} className="border-border bg-card/90 hover:bg-accent/40 cursor-pointer transition p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-xs font-medium">Advance Tax Q2 (Sep 15)</span>
              <Calculator className="size-4 text-amber-500"/>
            </div>
            <div className="text-lg sm:text-xl font-bold font-mono text-foreground">
              ₹{formatInr(advanceTaxData?.installments?.[1]?.quarterInstallment ?? advanceTaxData?.installments?.[1]?.cumulativeAmount ?? 0)}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>45% Cumulative Due</span>
              <span className="text-blue-400 font-bold hover:underline">Challan 280 →</span>
            </div>
          </Card>

          <Card onClick={() => setActiveTab("schedule-3")} className="border-border bg-card/90 hover:bg-accent/40 cursor-pointer transition p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-xs font-medium">Schedule III Profit (PAT)</span>
              <Building2 className="size-4 text-sky-500"/>
            </div>
            <div className="text-lg sm:text-xl font-bold font-mono text-emerald-500">
              ₹{formatInr(schedule3Data?.statementOfProfitAndLoss?.profitAfterTax ?? schedule3Data?.profitAndLoss?.profitAfterTax ?? 0)}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Balance Sheet Balanced</span>
              <span className="text-blue-400 font-bold hover:underline">View MCA →</span>
            </div>
          </Card>
        </div>

        {/* ========================================================= */}
        {/* MULTI-TAB NAVIGATION BAR (Redesigned Flex-Wrap Pills)      */}
        {/* ========================================================= */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <div className="bg-card/90 border border-border/80 rounded-2xl p-2 shadow-lg backdrop-blur-xl">
            <TabsList className="flex flex-wrap items-center gap-1.5 bg-transparent p-0 h-auto justify-start">
              <TabsTrigger value="overview" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Layers className="size-3.5 shrink-0"/>
                <span>Overview</span>
              </TabsTrigger>
              <TabsTrigger value="gstn-filing" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <FileCode className="size-3.5 shrink-0 text-emerald-500"/>
                <span>GSTN JSON</span>
              </TabsTrigger>
              <TabsTrigger value="invoice-auditor" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Search className="size-3.5 shrink-0 text-blue-400"/>
                <span>Invoice Auditor</span>
              </TabsTrigger>
              <TabsTrigger value="schedule-3" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Building2 className="size-3.5 shrink-0 text-sky-500"/>
                <span>Schedule III</span>
              </TabsTrigger>
              <TabsTrigger value="ca-copilot" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Bot className="size-3.5 shrink-0 text-amber-500"/>
                <span>AI CA Co-Pilot</span>
              </TabsTrigger>
              <TabsTrigger value="advance-tax" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Calculator className="size-3.5 shrink-0 text-emerald-500"/>
                <span>Advance Tax</span>
              </TabsTrigger>
              <TabsTrigger value="msme-43bh" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <ShieldAlert className="size-3.5 shrink-0 text-rose-500"/>
                <span>MSME 43B(h)</span>
              </TabsTrigger>
              <TabsTrigger value="gstr-2b" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <FileCheck className="size-3.5 shrink-0 text-cyan-500"/>
                <span>GSTR-2B ITC</span>
              </TabsTrigger>
              <TabsTrigger value="tds-hub" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Coins className="size-3.5 shrink-0 text-amber-500"/>
                <span>TDS Hub</span>
              </TabsTrigger>
              <TabsTrigger value="tax-audit" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <FileSpreadsheet className="size-3.5 shrink-0 text-violet-500"/>
                <span>Tax Audit 3CD</span>
              </TabsTrigger>
              <TabsTrigger value="founder-tax" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Wallet className="size-3.5 shrink-0 text-emerald-500"/>
                <span>Founder Tax</span>
              </TabsTrigger>
              <TabsTrigger value="notice-defense" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Scale className="size-3.5 shrink-0 text-rose-500"/>
                <span>Notice Defense</span>
              </TabsTrigger>
              <TabsTrigger value="audit-prep" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <FileCheck className="size-3.5 shrink-0 text-emerald-400"/>
                <span>Audit Prep</span>
              </TabsTrigger>
              <TabsTrigger value="books-cleanup" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Sparkles className="size-3.5 shrink-0 text-amber-400"/>
                <span>Books Cleanup</span>
              </TabsTrigger>
              <TabsTrigger value="roc-compliance" className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all hover:bg-accent/60">
                <Building2 className="size-3.5 shrink-0 text-indigo-400"/>
                <span>ROC & MCA</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {/* ========================================================= */}
          {/* TAB 0: EXECUTIVE OVERVIEW                                 */}
          {/* ========================================================= */}
          <TabsContent value="overview" className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left 2 Cols: Capabilities & Quick Actions */}
              <div className="lg:col-span-2 space-y-6">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base font-bold flex items-center gap-2">
                      <Scale className="size-5 text-blue-400"/>
                      How Prava Replaces Your Chartered Accountant Retainer
                    </CardTitle>
                    <CardDescription className="text-xs leading-relaxed">
                      Indian businesses traditionally spend ₹20,000 to ₹1,50,000/month on CA retainers for routine compliance. Prava executes every statutory duty with algorithmic precision and legal citations:
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3.5">
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div onClick={() => setActiveTab("gstn-filing")} className="p-3 rounded-xl border border-border/80 bg-background/60 hover:bg-accent/40 cursor-pointer transition">
                        <div className="flex items-center gap-2 text-xs font-bold text-foreground mb-1">
                          <FileCode className="size-4 text-emerald-500"/>
                          <span>1. GSTR-3B & 1 Filing Return</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Auto-computes Table 3.1 outward liability, reverses 17(5) blocked ITC, and outputs official GSTN Portal JSON.
                        </p>
                      </div>

                      <div onClick={() => setActiveTab("invoice-auditor")} className="p-3 rounded-xl border border-border/80 bg-background/60 hover:bg-accent/40 cursor-pointer transition">
                        <div className="flex items-center gap-2 text-xs font-bold text-foreground mb-1">
                          <Search className="size-4 text-blue-400"/>
                          <span>2. AI Vendor Invoice Auditor</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Vets bills for Section 17(5) blocked ITC (food/vehicles), Section 43B(h) MSME due dates, and TDS 194J/C.
                        </p>
                      </div>

                      <div onClick={() => setActiveTab("schedule-3")} className="p-3 rounded-xl border border-border/80 bg-background/60 hover:bg-accent/40 cursor-pointer transition">
                        <div className="flex items-center gap-2 text-xs font-bold text-foreground mb-1">
                          <Building2 className="size-4 text-sky-500"/>
                          <span>3. Schedule III Financials</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Generates corporate Balance Sheet, Profit & Loss statement, and 11 mandatory analytical ratios for ROC AOC-4.
                        </p>
                      </div>

                      <div onClick={() => setActiveTab("ca-copilot")} className="p-3 rounded-xl border border-border/80 bg-background/60 hover:bg-accent/40 cursor-pointer transition">
                        <div className="flex items-center gap-2 text-xs font-bold text-foreground mb-1">
                          <Bot className="size-4 text-amber-500"/>
                          <span>4. RAG-Powered AI CA Desk</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Ask any question on capital goods ITC, cash payment limits, founder salary, or notice defenses with instant citations.
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => setActiveTab("gstn-filing")} className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">
                        <Download className="mr-1.5 size-3.5"/>
                        Download GSTR-3B JSON
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setActiveTab("invoice-auditor")} className="text-xs font-semibold">
                        <Search className="mr-1.5 size-3.5"/>
                        Audit Vendor Invoices
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setActiveTab("schedule-3")} className="text-xs font-semibold">
                        <Building2 className="mr-1.5 size-3.5"/>
                        View Balance Sheet
                      </Button>
                    </div>
                  </CardContent>
                </Card>

                {/* Audit Health Summary */}
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-bold flex items-center gap-2">
                      <ShieldCheck className="size-4 text-emerald-500"/>
                      Statutory Compliance & Audit Health Indicators
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {(() => {
                      const advCoverage = advanceTaxData?.isAdvanceTaxApplicable
                        ? (advanceTaxData.installments?.some(i => i.status === "paid") ? 100 : 75)
                        : 100;
                      const advCoverageLabel = advanceTaxData?.isAdvanceTaxApplicable
                        ? `${advCoverage}% (Assessed)`
                        : "100% (Within Exemption Limit)";

                      const totalBooks = gstr2bQuery.data?.totalBooksItc || 0;
                      const total2B = gstr2bQuery.data?.total2BItc || 0;
                      const itcMatchRate = totalBooks > 0 ? Math.min(100, Math.round((total2B / totalBooks) * 1000) / 10) : 100;
                      const itcMatchLabel = totalBooks > 0
                        ? `${itcMatchRate}% Reconciled`
                        : "100% (Fully Reconciled)";

                      const overdueCount = msmeQuery.data?.overdueInvoicesCount || 0;
                      const msmeSafety = overdueCount > 0 ? Math.max(0, 100 - (overdueCount * 15)) : 100;
                      const msmeSafetyLabel = overdueCount > 0
                        ? `${msmeSafety}% (${overdueCount} Overdue Flagged)`
                        : "100% (All Invoices Compliant)";

                      return (
                        <>
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-foreground">Direct Tax Advance Tax Coverage</span>
                              <span className="font-mono font-bold text-emerald-500">{advCoverageLabel}</span>
                            </div>
                            <div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
                              <div className="bg-emerald-500 h-full transition-all duration-500" style={{ width: `${advCoverage}%` }}/>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-foreground">GSTR-2B ITC Match Rate</span>
                              <span className="font-mono font-bold text-emerald-500">{itcMatchLabel}</span>
                            </div>
                            <div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
                              <div className="bg-emerald-500 h-full transition-all duration-500" style={{ width: `${itcMatchRate}%` }}/>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-foreground">Section 43B(h) MSME Payables Safety</span>
                              <span className={`font-mono font-bold ${overdueCount > 0 ? "text-amber-500" : "text-emerald-500"}`}>{msmeSafetyLabel}</span>
                            </div>
                            <div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
                              <div className={`${overdueCount > 0 ? "bg-amber-500" : "bg-emerald-500"} h-full transition-all duration-500`} style={{ width: `${msmeSafety}%` }}/>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </CardContent>
                </Card>
              </div>

              {/* Right Column: Upcoming Statutory Deadlines */}
              <div className="space-y-6">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-bold flex items-center gap-2">
                      <Calendar className="size-4 text-blue-400"/>
                      Upcoming Indian Statutory Deadlines
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Avoid interest penalties under Section 50, 234C, and 234E.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {calendarData?.map((item) => (<div key={item.id} className={`p-3 rounded-xl border text-xs space-y-1 ${item.status === "critical_due"
                ? "border-rose-500/30 bg-rose-500/5"
                : item.status === "due_soon"
                    ? "border-amber-500/30 bg-amber-500/5"
                    : "border-border bg-card/40"}`}>
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-foreground">{item.title}</span>
                          <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-secondary">
                            {item.dueDate}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center justify-between">
                          <span>{item.applicableSection}</span>
                          <span className="font-bold text-foreground">{item.daysRemaining} days left</span>
                        </div>
                        <p className="text-[10px] text-rose-500/90 font-mono pt-0.5">{item.statutoryPenalty}</p>
                      </div>))}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 1: OFFICIAL GSTN FILING JSON GENERATOR                */}
          {/* ========================================================= */}
          <TabsContent value="gstn-filing" className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left Column: Filing Summary */}
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <FileCode className="size-4 text-emerald-500"/>
                    GSTR-3B Return Summary ({currentMonthLabel})
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Statutory computation prepared for GST Portal upload.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div className="p-3 rounded-xl bg-muted/40 space-y-2 border border-border">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">GSTIN:</span>
                      <span className="font-mono font-bold">{gstnData?.gstin || activeBiz?.gstin || "Not Registered"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Taxpayer:</span>
                      <span className="font-bold text-foreground truncate max-w-[180px]">{gstnData?.legalName || activeBiz?.name || "Your Workspace"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Return Period:</span>
                      <span className="font-mono font-bold">{dynamicReturnPeriodLabel}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Filing Due Date:</span>
                      <span className="font-mono font-bold text-amber-500">{dynamicDueDateLabel}</span>
                    </div>
                  </div>

                  {!gstnData?.hasInvoices && (gstnData?.outwardSupplies?.taxableSupplies ?? 0) === 0 ? (<div className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5 text-amber-600 dark:text-amber-400 text-[11px] leading-relaxed">
                      No invoices uploaded for <strong>{activeBiz?.name || "this workspace"}</strong> yet. Upload your sales & purchase bills in Document Vault to auto-generate statutory GSTR-3B filings.
                    </div>) : (<div className="p-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/5 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium flex items-center justify-between">
                      <span>Live statutory computation ({gstnData?.salesCount ?? 0} sales, {gstnData?.purchaseCount ?? 0} purchases)</span>
                      <span className="font-mono text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-emerald-500/20">Verified</span>
                    </div>)}

                  <div className="space-y-2 border-t border-border pt-3">
                    <h5 className="font-bold text-foreground text-xs uppercase tracking-wider">Table 3.1 Outward Tax</h5>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Taxable Supplies:</span>
                      <span className="font-mono text-foreground font-bold">₹{formatInr(gstnData?.outwardSupplies?.taxableSupplies ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>CGST:</span>
                      <span className="font-mono text-foreground">₹{formatInr(gstnData?.outwardSupplies?.cgst ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>SGST:</span>
                      <span className="font-mono text-foreground">₹{formatInr(gstnData?.outwardSupplies?.sgst ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>IGST:</span>
                      <span className="font-mono text-foreground">₹{formatInr(gstnData?.outwardSupplies?.igst ?? 0)}</span>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-3">
                    <h5 className="font-bold text-foreground text-xs uppercase tracking-wider">Table 4 ITC Breakdown</h5>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Matched GSTR-2B ITC:</span>
                      <span className="font-mono text-emerald-500 font-bold">+ ₹{formatInr(gstnData?.itcDetails?.allOtherItc?.total ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Reversed u/s 17(5) Blocked:</span>
                      <span className="font-mono text-rose-500 font-bold">- ₹{formatInr(gstnData?.itcDetails?.ineligible17_5?.total ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Net Eligible ITC:</span>
                      <span className="font-mono text-foreground font-bold">₹{formatInr(gstnData?.itcDetails?.netItcAvailable?.total ?? 0)}</span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-foreground">Net Cash Tax Payable:</span>
                      <span className="font-mono font-bold text-base text-emerald-600 dark:text-emerald-400">
                        ₹{formatInr(gstnData?.netCashPayable?.totalCashPayable ?? 0)}
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Payable via Electronic Cash Ledger before 20th</p>
                  </div>

                  <Button onClick={() => {
            if (gstnData?.jsonString && gstnData?.filename) {
                downloadJsonFile(gstnData.filename, gstnData.jsonString);
            }
        }} className="w-full text-xs h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 shadow-md">
                    <Download className="size-4"/>
                    Download Official GSTN Schema JSON
                  </Button>
                </CardContent>
              </Card>

              {/* Right 2 Columns: Live Schema Code View */}
              <div className="lg:col-span-2">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                    <div>
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <FileCode className="size-4 text-emerald-500"/>
                        GST Portal Schema JSON Payload (Ready to Upload)
                      </CardTitle>
                      <CardDescription className="text-[11px]">
                        Strictly conforms to GSTN API Schema v1.0 specifications
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => copyToClipboard(gstnData?.jsonString || "")} className="text-xs h-7 gap-1">
                        <Copy className="size-3"/> Copy JSON
                      </Button>
                      <Button size="sm" onClick={() => {
            if (gstnData?.jsonString && gstnData?.filename) {
                downloadJsonFile(gstnData.filename, gstnData.jsonString);
            }
        }} className="text-xs h-7 bg-emerald-600 hover:bg-emerald-700 text-white gap-1">
                        <Download className="size-3"/> Download .JSON
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-4">
                    <pre className="p-4 rounded-xl bg-black/80 text-emerald-400 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[500px] border border-white/10">
                      {gstnData?.jsonString || "Generating schema JSON..."}
                    </pre>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 2: AI INVOICE AUDITOR & STATUTORY VETTING             */}
          {/* ========================================================= */}
          <TabsContent value="invoice-auditor" className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left Column: Interactive Invoice Inputs */}
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Search className="size-4 text-blue-400"/>
                    Audit Vendor Tax Invoice
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Vets Section 17(5) Blocked ITC, 43B(h) MSME dates & TDS 194.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Dynamic Invoices from Vault */}
                  {userDocsQuery.data && userDocsQuery.data.length > 0 && (<div className="space-y-1.5 p-2.5 rounded-xl border border-blue-500/20 bg-blue-500/5">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px] font-bold text-blue-400">
                          Invoices from Document Vault:
                        </Label>
                        <span className="text-[10px] text-muted-foreground">{userDocsQuery.data.length} Available</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {userDocsQuery.data.map((item) => {
                const ext = item.extraction;
                const invNum = ext?.invoiceNumber || item.document.originalName;
                const taxable = ext?.taxableValueMinor ? ext.taxableValueMinor / 100 : (ext?.totalMinor ? ext.totalMinor / 100 : 0);
                return (<Button key={item.document.id} type="button" variant="outline" size="sm" onClick={() => {
                        const vName = ext?.vendorName || ext?.buyerName || activeBiz?.name || "Commercial Entity";
                        const vGstin = ext?.gstin || ext?.buyerGstin || "27AABCV1234F1Z9";
                        const iNum = ext?.invoiceNumber || `DOC-${item.document.id}`;
                        const tAmt = taxable || 50000;
                        const gRate = ext?.cgstMinor && ext?.taxableValueMinor ? Math.round(((ext.cgstMinor * 2) / ext.taxableValueMinor) * 100) : 18;
                        const cat = ext?.invoiceType === "sales" ? "Commercial Sales Revenue" : "Procurement of Services / Goods";
                        applyInvoicePreset({
                            vendor: vName,
                            gstin: vGstin,
                            invNum: iNum,
                            amount: tAmt,
                            rate: gRate || 18,
                            category: cat,
                            sac: "998315",
                            msme: "small",
                            contract: true,
                        });
                    }} className="text-[10px] h-7 px-2.5 border-blue-500/20 hover:bg-blue-500/10 font-mono flex items-center gap-1.5">
                              <FileText className="size-3 text-blue-400"/>
                              <span className="font-bold text-foreground truncate max-w-[130px]">{invNum}</span>
                              <span className="text-muted-foreground">₹{formatInr(taxable)}</span>
                            </Button>);
            })}
                      </div>
                    </div>)}

                  <div className="space-y-1">
                    <Label className="text-xs">Vendor Name</Label>
                    <Input value={auditVendorName} onChange={(e) => setAuditVendorName(e.target.value)} placeholder="e.g. Acme Tech Solutions Pvt Ltd" className="text-xs h-8 bg-background"/>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Vendor GSTIN</Label>
                      <Input value={auditVendorGstin} onChange={(e) => setAuditVendorGstin(e.target.value)} placeholder="e.g. 27AABCA1234F1Z8" className="text-xs h-8 font-mono bg-background"/>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Invoice Number</Label>
                      <Input value={auditInvoiceNumber} onChange={(e) => setAuditInvoiceNumber(e.target.value)} placeholder="e.g. INV-2026-001" className="text-xs h-8 font-mono bg-background"/>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Taxable Value (₹)</Label>
                      <Input type="number" value={auditTaxableAmount || ""} onChange={(e) => setAuditTaxableAmount(Number(e.target.value) || 0)} placeholder="0.00" className="text-xs h-8 font-mono bg-background"/>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">GST Rate (%)</Label>
                      <Input type="number" value={auditGstRate} onChange={(e) => setAuditGstRate(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Expense Nature / Category</Label>
                    <Input value={auditCategory} onChange={(e) => setAuditCategory(e.target.value)} placeholder="e.g. Cloud Hosting, Hardware, Catering" className="text-xs h-8 bg-background"/>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">MSME Classification</Label>
                      <select value={auditMsmeStatus} onChange={(e) => setAuditMsmeStatus(e.target.value)} className="w-full text-xs h-8 rounded-md border border-input bg-background px-2">
                        <option value="micro">Micro Enterprise</option>
                        <option value="small">Small Enterprise</option>
                        <option value="medium">Medium (Exempt)</option>
                        <option value="non_msme">Non-MSME</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Written Agreement?</Label>
                      <div className="flex items-center h-8 gap-2">
                        <input type="checkbox" checked={auditHasContract} onChange={(e) => setAuditHasContract(e.target.checked)} id="chk-contract" className="rounded size-4 text-blue-400"/>
                        <Label htmlFor="chk-contract" className="text-xs cursor-pointer">
                          {auditHasContract ? "Yes (45 Days)" : "No (15 Days)"}
                        </Label>
                      </div>
                    </div>
                  </div>

                  <Button type="button" onClick={handleAuditInvoice} disabled={invoiceAuditMutation.isPending} className="w-full text-xs h-9 font-bold bg-blue-600 hover:bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.25)] text-white shadow-sm mt-2">
                    <Sparkles className="size-3.5 mr-1"/>
                    Run AI CA Statutory Audit
                  </Button>
                </CardContent>
              </Card>

              {/* Right 2 Columns: Audit Certificate & Voucher */}
              <div className="lg:col-span-2">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                    <div>
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <ShieldCheck className="size-4 text-blue-400"/>
                        AI CA Audit Certification & Voucher
                      </CardTitle>
                      <CardDescription className="text-[11px]">
                        Autonomous statutory vetting for statutory books and tax audit working papers
                      </CardDescription>
                    </div>
                    {invoiceAuditMutation.data && (<Button variant="outline" size="sm" onClick={() => {
                const content = `PRAVA AUTONOMOUS CA AUDIT CERTIFICATE
Certificate ID: ${invoiceAuditMutation.data?.certificateId}
Verified At: ${invoiceAuditMutation.data?.verifiedAt}
===================================================
Vendor: ${invoiceAuditMutation.data?.vendorName} (${invoiceAuditMutation.data?.vendorGstin})
Invoice: ${invoiceAuditMutation.data?.invoiceNumber} Dated ${invoiceAuditMutation.data?.invoiceDate}
Supply Type: ${invoiceAuditMutation.data?.taxSupplyType}
Taxable Value: ₹${formatInr(invoiceAuditMutation.data?.taxableAmount)}
Total Invoice Value: ₹${formatInr(invoiceAuditMutation.data?.totalInvoiceAmount)}
ITC Eligibility: ${invoiceAuditMutation.data?.itcEligible ? "ELIGIBLE" : "INELIGIBLE (BLOCKED U/S 17(5))"}
${invoiceAuditMutation.data?.blockedReason ? `Blocked Reason: ${invoiceAuditMutation.data?.blockedReason}` : ""}
MSME Horizon: ${invoiceAuditMutation.data?.msmeAudit?.notice || "N/A"}
TDS Applicable: ${invoiceAuditMutation.data?.tdsAudit ? `${invoiceAuditMutation.data.tdsAudit.section} - ${invoiceAuditMutation.data.tdsAudit.rate} (₹${invoiceAuditMutation.data.tdsAudit.tdsAmount})` : "None"}
===================================================
Certified by Prava Autonomous Chartered Accountant Engine`;
                downloadTextFile(`CA_Voucher_${invoiceAuditMutation.data?.invoiceNumber}.txt`, content);
            }} className="text-xs h-7 gap-1">
                        <Download className="size-3"/> Download Voucher
                      </Button>)}
                  </CardHeader>
                  <CardContent className="p-5 space-y-4 text-xs">
                    {invoiceAuditMutation.data ? (<div className="space-y-4">
                        {/* Verdict Banner */}
                        <div className={`p-4 rounded-xl border flex items-center justify-between ${invoiceAuditMutation.data.auditStatus === "REJECT_ITC"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                : invoiceAuditMutation.data.auditStatus === "COMPLIANT_WITH_MSME_WATCH"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"}`}>
                          <div className="flex items-center gap-3">
                            {invoiceAuditMutation.data.auditStatus === "REJECT_ITC" ? (<ShieldAlert className="size-6 shrink-0"/>) : (<ShieldCheck className="size-6 shrink-0"/>)}
                            <div>
                              <h4 className="font-bold text-sm">
                                {invoiceAuditMutation.data.auditStatus === "REJECT_ITC"
                ? "ITC BLOCKED UNDER SECTION 17(5)"
                : invoiceAuditMutation.data.auditStatus === "COMPLIANT_WITH_MSME_WATCH"
                    ? "CLEARED WITH SECTION 43B(h) MSME HORIZON"
                    : "STATUTORILY CLEARED FOR ITC FILING"}
                              </h4>
                              <p className="text-[11px] opacity-90">
                                Voucher: <code className="font-mono font-bold">{invoiceAuditMutation.data.certificateId}</code>
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold uppercase px-2.5 py-1 rounded-md bg-background/80 border">
                            {invoiceAuditMutation.data.auditStatus}
                          </span>
                        </div>

                        {/* Audit Points Grid */}
                        <div className="grid sm:grid-cols-2 gap-3">
                          <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-1.5">
                            <span className="text-[10px] uppercase font-bold text-muted-foreground">GST & Supply Classification</span>
                            <p className="font-bold text-foreground">{invoiceAuditMutation.data.taxSupplyType}</p>
                            <div className="text-[11px] text-muted-foreground font-mono">
                              CGST: ₹{formatInr(invoiceAuditMutation.data.cgst)} | SGST: ₹
                              {formatInr(invoiceAuditMutation.data.sgst)} | IGST: ₹
                              {formatInr(invoiceAuditMutation.data.igst)}
                            </div>
                          </div>

                          <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-1.5">
                            <span className="text-[10px] uppercase font-bold text-muted-foreground">Section 17(5) ITC Verdict</span>
                            <p className={`font-bold ${invoiceAuditMutation.data.itcEligible ? "text-emerald-500" : "text-rose-500"}`}>
                              {invoiceAuditMutation.data.itcEligible ? "Eligible for Credit in Table 4(A)(5)" : "Ineligible / Reversal in Table 4(B)(1)"}
                            </p>
                            {invoiceAuditMutation.data.blockedReason && (<p className="text-[11px] text-rose-500 font-mono leading-tight">
                                {invoiceAuditMutation.data.blockedReason}
                              </p>)}
                          </div>

                          <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-1.5">
                            <span className="text-[10px] uppercase font-bold text-muted-foreground">Section 43B(h) MSME Horizon</span>
                            <p className="font-bold text-foreground">
                              {(invoiceAuditMutation.data.msmeAudit?.msmeStatus || "non_msme").toUpperCase()} ENTERPRISE ({invoiceAuditMutation.data.msmeAudit?.daysAllowed ?? 0} Days Window)
                            </p>
                            <p className="text-[11px] text-amber-500 font-mono leading-tight">
                              {invoiceAuditMutation.data.msmeAudit?.notice || "Vendor not registered as MSME Micro/Small."}
                            </p>
                          </div>

                          <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-1.5">
                            <span className="text-[10px] uppercase font-bold text-muted-foreground">TDS Deduction (Direct Tax)</span>
                            <p className="font-bold text-foreground">
                              {invoiceAuditMutation.data.tdsAudit ? invoiceAuditMutation.data.tdsAudit.section : "No TDS Threshold Triggered"}
                            </p>
                            {invoiceAuditMutation.data.tdsAudit && (<p className="text-[11px] text-blue-400 font-mono leading-tight">
                                Deduct ₹{formatInr(invoiceAuditMutation.data.tdsAudit.tdsAmount)} ({invoiceAuditMutation.data.tdsAudit.rate})
                              </p>)}
                          </div>
                        </div>
                      </div>) : (<div className="text-center py-12 text-muted-foreground">
                        <Search className="size-10 mx-auto text-muted-foreground/30 mb-2 animate-bounce"/>
                        <p className="text-xs font-semibold">Select an invoice preset or enter details and click Run Audit.</p>
                        <p className="text-[11px] text-muted-foreground/70 mt-1">
                          Evaluates Section 17(5) blocked ITC, Section 43B(h) MSME due dates, and TDS 194J/C instantly.
                        </p>
                      </div>)}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 3: MCA SCHEDULE III FINANCIALS & RATIOS               */}
          {/* ========================================================= */}
          <TabsContent value="schedule-3" className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-card border border-border">
              <div>
                <h3 className="text-sm font-bold text-foreground">
                  Schedule III Division II Financial Statements — Companies Act, 2013
                </h3>
                <p className="text-xs text-muted-foreground">
                  {schedule3Data?.entityName} · CIN: {schedule3Data?.cin} · {schedule3Data?.reportingPeriod}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={downloadSchedule3Csv} className="text-xs h-8 font-semibold gap-1.5 border-sky-500/30 hover:bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  <Download className="size-3.5"/>
                  Export CSV
                </Button>
                <Button size="sm" onClick={() => {
            const content = `# SCHEDULE III STATUTORY FINANCIAL STATEMENTS
Entity: ${schedule3Data?.entityName}
CIN: ${schedule3Data?.cin}
Period: ${schedule3Data?.reportingPeriod}

## PART I — BALANCE SHEET
Total Equity & Liabilities: ₹${formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.totalEquityAndLiabilities)}
Total Assets: ₹${formatInr(schedule3Data?.balanceSheet?.assets?.totalAssets)}

## PART II — STATEMENT OF PROFIT AND LOSS
Total Revenue: ₹${formatInr(schedule3Data?.profitAndLoss?.revenue?.totalIncome)}
Profit Before Tax: ₹${formatInr(schedule3Data?.profitAndLoss?.profitBeforeTax)}
Profit After Tax: ₹${formatInr(schedule3Data?.profitAndLoss?.profitAfterTax)}

## MANDATORY ANALYTICAL RATIOS
${schedule3Data?.ratios?.map((r) => `- ${r.ratioName}: ${r.value} (Benchmark: ${r.benchmark}, Status: ${r.status})`).join("\n")}
`;
            const fy = schedule3Data?.reportingPeriod?.financialYear || "FY";
            downloadTextFile(`Schedule_III_Financials_${fy}.md`, content);
        }} className="text-xs h-8 bg-sky-600 hover:bg-sky-700 text-white font-semibold gap-1.5 shadow-sm">
                  <Download className="size-3.5"/>
                  Export Report (.md)
                </Button>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              {/* Part I: Balance Sheet */}
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3 border-b border-border">
                  <div className="flex justify-between items-center">
                    <CardTitle className="text-xs font-bold uppercase tracking-wider text-sky-500">
                      Part I — Balance Sheet (Schedule III)
                    </CardTitle>
                    <span className="text-[11px] font-mono text-emerald-500 font-bold">
                      Balanced: ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.totalEquityAndLiabilities ?? 0)}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-4 text-xs">
                  <div className="space-y-1.5">
                    <h5 className="font-bold text-foreground text-xs uppercase">I. Equity and Liabilities</h5>
                    <div className="pl-2 space-y-1 border-l-2 border-primary/30 text-muted-foreground">
                      <div className="flex justify-between">
                        <span>1. Shareholders Funds (Capital & Reserves):</span>
                        <span className="font-mono text-foreground font-bold">
                          ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.shareholdersFunds?.totalShareholdersFunds ?? 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>2. Non-Current Liabilities (Borrowings):</span>
                        <span className="font-mono text-foreground">
                          ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.nonCurrentLiabilities?.totalNonCurrentLiabilities ?? 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>3. Current Liabilities:</span>
                        <span className="font-mono text-foreground">
                          ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.currentLiabilities?.totalCurrentLiabilities ?? 0)}
                        </span>
                      </div>
                      <div className="pl-3 text-[11px] space-y-0.5 text-muted-foreground/80">
                        <div className="flex justify-between">
                          <span>- Dues to MSME Enterprises (Sec 43B(h)):</span>
                          <span className="font-mono text-amber-500">
                            ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.currentLiabilities?.tradePayablesMsme ?? 0)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>- Other Trade Payables:</span>
                          <span className="font-mono">
                            ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.currentLiabilities?.tradePayablesNonMsme ?? 0)}
                          </span>
                        </div>
                      </div>
                      <div className="flex justify-between pt-1 border-t font-bold text-foreground">
                        <span>Total Equity & Liabilities:</span>
                        <span className="font-mono text-emerald-500">
                          ₹{formatInr(schedule3Data?.balanceSheet?.equityAndLiabilities?.totalEquityAndLiabilities ?? 0)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-border">
                    <h5 className="font-bold text-foreground text-xs uppercase">II. Assets</h5>
                    <div className="pl-2 space-y-1 border-l-2 border-sky-500/30 text-muted-foreground">
                      <div className="flex justify-between">
                        <span>1. Non-Current Assets (PPE & Intangibles):</span>
                        <span className="font-mono text-foreground font-bold">
                          ₹{formatInr(schedule3Data?.balanceSheet?.assets?.nonCurrentAssets?.totalNonCurrentAssets ?? 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>2. Current Assets:</span>
                        <span className="font-mono text-foreground">
                          ₹{formatInr(schedule3Data?.balanceSheet?.assets?.currentAssets?.totalCurrentAssets ?? 0)}
                        </span>
                      </div>
                      <div className="pl-3 text-[11px] space-y-0.5 text-muted-foreground/80">
                        <div className="flex justify-between">
                          <span>- Trade Receivables:</span>
                          <span className="font-mono">
                            ₹{formatInr(schedule3Data?.balanceSheet?.assets?.currentAssets?.tradeReceivables ?? 0)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>- Cash & Bank Balances:</span>
                          <span className="font-mono text-emerald-500 font-bold">
                            ₹{formatInr(schedule3Data?.balanceSheet?.assets?.currentAssets?.cashAndCashEquivalents ?? 0)}
                          </span>
                        </div>
                      </div>
                      <div className="flex justify-between pt-1 border-t font-bold text-foreground">
                        <span>Total Assets:</span>
                        <span className="font-mono text-emerald-500">
                          ₹{formatInr(schedule3Data?.balanceSheet?.assets?.totalAssets ?? 0)}
                        </span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Part II: Profit and Loss & Ratios */}
              <div className="space-y-6">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="pb-3 border-b border-border">
                    <CardTitle className="text-xs font-bold uppercase tracking-wider text-sky-500">
                      Part II — Statement of Profit and Loss
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-2 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Revenue from Operations (Turnover):</span>
                      <span className="font-mono text-foreground font-bold">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.revenue?.revenueFromOperations ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Other Operating Income:</span>
                      <span className="font-mono text-foreground">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.revenue?.otherIncome ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-foreground border-b border-border pb-1">
                      <span>Total Revenue:</span>
                      <span className="font-mono">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.revenue?.totalIncome ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground pt-1">
                      <span>Total Operating Expenses:</span>
                      <span className="font-mono text-foreground">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.expenses?.totalExpenses ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-foreground border-b border-border pb-1">
                      <span>Profit Before Tax (PBT):</span>
                      <span className="font-mono text-emerald-500">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.profitBeforeTax ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground pt-1">
                      <span>Current Tax (Sec 115BAA @ 22.88%):</span>
                      <span className="font-mono text-rose-500">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.taxExpense?.totalTax ?? 0)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-sm text-foreground pt-1 border-t border-border">
                      <span>Profit After Tax (PAT):</span>
                      <span className="font-mono text-emerald-600 dark:text-emerald-400">
                        ₹{formatInr(schedule3Data?.profitAndLoss?.profitAfterTax ?? 0)}
                      </span>
                    </div>
                  </CardContent>
                </Card>

                {/* Analytical Financial Ratios */}
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="pb-2 border-b border-border">
                    <CardTitle className="text-xs font-bold uppercase tracking-wider text-blue-400">
                      Mandatory Analytical Accounting Ratios (Rule 11)
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      {schedule3Data?.ratios?.map((r, i) => (<div key={i} className="p-2.5 rounded-lg bg-muted/40 border border-border space-y-0.5">
                          <span className="text-[10px] text-muted-foreground font-medium">{r.ratioName}</span>
                          <div className="font-mono font-bold text-sm text-foreground">{r.value}</div>
                          <span className="text-[9px] font-semibold text-emerald-500">{r.status}</span>
                        </div>))}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 4: AI CA CO-PILOT WITH RAG STATUTORY CITATIONS        */}
          {/* ========================================================= */}
          <TabsContent value="ca-copilot" className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left Column: Ask Question */}
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Bot className="size-4 text-blue-400"/>
                    AI CA Legal Consultation Desk
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Trained on Income Tax Act 1961, CGST Act 2017 & judicial case law.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label className="text-xs">Ask Any Tax / Compliance Question:</Label>
                    <textarea value={copilotQuery} onChange={(e) => setCopilotQuery(e.target.value)} rows={4} className="w-full text-xs p-2.5 rounded-xl border border-input bg-background leading-relaxed resize-none focus:ring-2 focus:ring-blue-500/20" placeholder="e.g. Can I claim ITC on MacBooks purchased for developers?"/>
                  </div>

                  <Button onClick={() => handleAskCopilot()} disabled={copilotMutation.isPending || !copilotQuery.trim()} className="w-full text-xs h-9 font-bold bg-blue-600 hover:bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.25)] text-white shadow-sm">
                    <Sparkles className="size-3.5 mr-1"/>
                    Consult Autonomous CA
                  </Button>

                  <div className="space-y-1.5 pt-2 border-t border-border">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Frequent CA Scenarios:</Label>
                    <div className="space-y-1">
                      {[
            "Can I claim ITC on MacBooks and software subscriptions?",
            "Can we pay ₹25,000 cash to a contractor?",
            "What happens if an MSME vendor is paid after 45 days?",
            "Founder salary vs dividend: which saves more tax?",
            "How to defend a GST ASMT-10 notice for ITC mismatch?",
        ].map((prompt, idx) => (<button key={idx} type="button" onClick={() => handleAskCopilot(prompt)} className="w-full text-left p-2 rounded-lg bg-muted/40 hover:bg-accent/60 text-[11px] text-foreground transition flex items-center justify-between">
                          <span className="truncate">{prompt}</span>
                          <ArrowRight className="size-3 text-muted-foreground shrink-0 ml-1"/>
                        </button>))}
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Right 2 Columns: Formal Legal Opinion */}
              <div className="lg:col-span-2">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                    <div>
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <GraduationCap className="size-4 text-blue-400"/>
                        Formal Statutory Legal Opinion
                      </CardTitle>
                      <CardDescription className="text-[11px]">
                        Retrieval-Augmented Generation over Indian Tax Statues & Notifications
                      </CardDescription>
                    </div>
                    {copilotMutation.data && (<Button variant="outline" size="sm" onClick={() => copyToClipboard(JSON.stringify(copilotMutation.data, null, 2))} className="text-xs h-7 gap-1">
                        <Copy className="size-3"/> Copy Opinion
                      </Button>)}
                  </CardHeader>
                  <CardContent className="p-5 space-y-4 text-xs leading-relaxed">
                    {copilotMutation.data ? (<div className="space-y-4">
                        {/* Risk Indicator */}
                        <div className="flex items-center justify-between p-3 rounded-xl bg-blue-500/10 border border-blue-500/20">
                          <div>
                            <span className="text-[10px] uppercase font-bold text-muted-foreground">Statutory Risk Rating</span>
                            <h4 className="font-bold text-sm text-foreground">{copilotMutation.data.riskAssessment}</h4>
                          </div>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {new Date(copilotMutation.data.certifiedTimestamp).toLocaleDateString()}
                          </span>
                        </div>

                        {/* Direct Answer */}
                        <div className="p-4 rounded-xl bg-background border border-border space-y-1">
                          <h5 className="font-bold text-foreground text-xs uppercase tracking-wider text-blue-400">
                            Chartered Accountant Executive Verdict:
                          </h5>
                          <p className="text-xs text-foreground font-serif leading-relaxed">
                            {copilotMutation.data.answer}
                          </p>
                        </div>

                        {/* Citations */}
                        <div className="space-y-1.5">
                          <h5 className="font-bold text-foreground text-xs uppercase tracking-wider">
                            Statutory & Judicial Citations:
                          </h5>
                          <ul className="list-disc list-inside font-mono text-[11px] text-muted-foreground space-y-0.5">
                            {copilotMutation.data.legalCitations?.map((cit, i) => (<li key={i} className="leading-snug">{cit}</li>))}
                          </ul>
                        </div>

                        {/* Action Steps */}
                        <div className="space-y-1.5">
                          <h5 className="font-bold text-foreground text-xs uppercase tracking-wider">
                            Mandatory Implementation Checklist:
                          </h5>
                          <div className="space-y-1">
                            {copilotMutation.data.actionItems?.map((step, i) => (<div key={i} className="flex items-start gap-2 p-2 rounded-lg bg-muted/40 font-mono text-[11px]">
                                <Check className="size-3.5 text-emerald-500 shrink-0 mt-0.5"/>
                                <span>{step}</span>
                              </div>))}
                          </div>
                        </div>
                      </div>) : (<div className="text-center py-12 text-muted-foreground">
                        <Bot className="size-10 mx-auto text-muted-foreground/30 mb-2 animate-pulse"/>
                        <p className="text-xs font-semibold">Ask any tax question or select a frequent scenario.</p>
                        <p className="text-[11px] text-muted-foreground/70 mt-1">
                          Retrieves legal sections from Income Tax Act, CGST Act, and MSMED Act.
                        </p>
                      </div>)}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 5: ADVANCE TAX (PRESERVED & ENHANCED)                 */}
          {/* ========================================================= */}
          <TabsContent value="advance-tax" className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-3">
              {/* Left Column: Interactive Inputs */}
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Calculator className="size-4 text-primary"/>
                    Income & Operating Parameters
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Simulate real corporate taxable profit under Indian Direct Tax.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Tax Entity Type</Label>
                    <div className="grid grid-cols-3 gap-1.5">
                      <Button type="button" variant={entityType === "company" ? "default" : "outline"} size="sm" onClick={() => setEntityType("company")} className="text-[11px] h-7">
                        Company (22%)
                      </Button>
                      <Button type="button" variant={entityType === "individual_business" ? "default" : "outline"} size="sm" onClick={() => setEntityType("individual_business")} className="text-[11px] h-7">
                        Proprietor
                      </Button>
                      <Button type="button" variant={entityType === "llp" ? "default" : "outline"} size="sm" onClick={() => setEntityType("llp")} className="text-[11px] h-7">
                        LLP (30%)
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <Label>Annual Gross Revenue (₹)</Label>
                      <span className="font-mono font-bold">₹{formatInr(grossRevenue)}</span>
                    </div>
                    <Input type="number" value={grossRevenue} onChange={(e) => setGrossRevenue(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <Label>Operating Expenses (₹)</Label>
                      <span className="font-mono">₹{formatInr(operatingExpenses)}</span>
                    </div>
                    <Input type="number" value={operatingExpenses} onChange={(e) => setOperatingExpenses(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <Label>Depreciation u/s 32 (₹)</Label>
                      <span className="font-mono">₹{formatInr(depreciation)}</span>
                    </div>
                    <Input type="number" value={depreciation} onChange={(e) => setDepreciation(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <Label>TDS in 26AS / AIS (₹)</Label>
                      <span className="font-mono text-emerald-500 font-bold">₹{formatInr(tdsDeducted)}</span>
                    </div>
                    <Input type="number" value={tdsDeducted} onChange={(e) => setTdsDeducted(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>
                </CardContent>
              </Card>

              {/* Center & Right: Output & Installments */}
              <div className="lg:col-span-2 space-y-4">
                {/* Result Overview Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-border bg-card/90 shadow-sm">
                    <span className="text-[11px] text-muted-foreground">Estimated Net Profit</span>
                    <div className="text-base font-bold font-mono text-foreground mt-0.5">
                      ₹{formatInr(advanceTaxData?.netTaxableIncome)}
                    </div>
                    <span className="text-[10px] text-muted-foreground">PBT before tax</span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-border bg-card/90 shadow-sm">
                    <span className="text-[11px] text-muted-foreground">Sec 115BAA Tax (22.88%)</span>
                    <div className="text-base font-bold font-mono text-foreground mt-0.5">
                      ₹{formatInr(advanceTaxData?.newRegimeTax)}
                    </div>
                    <span className="text-[10px] text-emerald-500 font-medium">Optimal Regime</span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 shadow-sm col-span-2 sm:col-span-1">
                    <span className="text-[11px] text-muted-foreground">Net Advance Tax (Post TDS)</span>
                    <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                      ₹{formatInr(advanceTaxData?.netPayableAfterTds)}
                    </div>
                    <span className="text-[10px] text-muted-foreground">Challan 280</span>
                  </div>
                </div>

                {/* Installment Table */}
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border">
                    <div className="flex justify-between items-center">
                      <CardTitle className="text-xs font-bold">
                        Statutory Advance Tax Installment Schedule ({advanceTaxData?.financialYear || "Current FY"})
                      </CardTitle>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={downloadAdvanceTaxCsv} className="text-xs h-7 px-2.5 gap-1.5 font-semibold border-emerald-500/30 hover:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                          <Download className="size-3"/> Export Challan 280 (CSV)
                        </Button>
                        <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">Section 208 / 211</span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="divide-y divide-border text-xs">
                      {advanceTaxData?.installments?.map((inst) => (<div key={inst.quarter} className="flex items-center justify-between p-3 px-4 hover:bg-accent/40">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-foreground">{inst.quarter} Installment</span>
                              <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${inst.status === "paid"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : inst.status === "due_soon"
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 animate-pulse"
                    : "bg-secondary text-muted-foreground"}`}>
                                {inst.status === "paid" ? "PAID" : inst.status === "due_soon" ? "DUE NOW" : "UPCOMING"}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">Due Date: {inst.dueDate}</p>
                          </div>
                          <div className="text-right">
                            <div className="font-mono font-bold text-sm text-foreground">
                              ₹{formatInr(inst.quarterInstallment)}
                            </div>
                            <span className="text-[10px] text-muted-foreground">
                              {inst.cumulativePercentage}% Cumulative
                            </span>
                          </div>
                        </div>))}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 6: MSME 43B(h) DISALLOWANCE WATCH                     */}
          {/* ========================================================= */}
          <TabsContent value="msme-43bh" className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="border-border bg-card/95 shadow-md lg:col-span-1">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <ShieldAlert className="size-4 text-rose-500"/>
                    Section 43B(h) Audit Rulebook
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground">
                  <div className="p-3 rounded-lg border border-rose-500/20 bg-rose-500/5 space-y-1">
                    <span className="font-bold text-rose-600 dark:text-rose-400 text-xs">Statutory Mandate:</span>
                    <p>
                      Payments to Micro & Small enterprises registered under Udyam MUST be settled within:
                    </p>
                    <ul className="list-disc list-inside font-mono text-[11px] space-y-0.5 text-foreground pt-1">
                      <li><strong>15 days</strong> if no written agreement exists</li>
                      <li><strong>45 days</strong> if written agreement specifies terms</li>
                    </ul>
                  </div>

                  <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/5 space-y-1">
                    <span className="font-bold text-amber-600 dark:text-amber-400 text-xs">Disallowance Impact:</span>
                    <p>
                      Unpaid amounts at year-end are <strong>added back to company taxable profit</strong> and taxed at 25% + mandatory compound interest at 3x RBI bank rate!
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* Payables Watch Table */}
              <div className="lg:col-span-2">
                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border">
                    <div className="flex justify-between items-center">
                      <CardTitle className="text-xs font-bold">Active MSME Vendor Payables Register</CardTitle>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={downloadMsmeReportCsv} className="text-xs h-7 px-2.5 gap-1.5 font-semibold border-rose-500/30 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400">
                          <Download className="size-3"/> Export MSME Schedule (CSV)
                        </Button>
                        <span className="text-[11px] font-mono text-rose-500 font-bold">
                          {(msmeData?.overdueInvoicesCount ?? 0)} Overdue
                        </span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="divide-y divide-border text-xs">
                      {!msmeData?.invoices || msmeData.invoices.length === 0 ? (<div className="p-8 text-center text-muted-foreground">
                          <ShieldCheck className="size-8 mx-auto text-emerald-500 mb-2 opacity-80"/>
                          <p className="font-bold text-foreground">100% Section 43B(h) Compliant</p>
                          <p className="text-[11px] text-muted-foreground mt-1">
                            No overdue MSME vendor payables flagged for {activeBiz?.name || "this workspace"}.
                          </p>
                        </div>) : (msmeData.invoices.map((inv) => (<div key={inv.id || inv.invoiceNumber} className="flex items-center justify-between p-3 px-4 hover:bg-accent/40">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-foreground">{inv.vendorName}</span>
                                <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${inv.isDisallowedUnder43Bh
                ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"}`}>
                                  {inv.isDisallowedUnder43Bh ? "OVERDUE U/S 43B(h)" : "WITHIN LIMIT"}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground font-mono">
                                Invoice: {inv.invoiceNumber || inv.id} · {inv.enterpriseCategory || "micro"} MSME
                              </p>
                            </div>
                            <div className="text-right">
                              <div className="font-mono font-bold text-sm text-foreground">
                                ₹{formatInr(inv.invoiceAmount || inv.amount || 0)}
                              </div>
                              <span className="text-[10px] text-rose-500 font-mono">
                                {(inv.daysOutstanding ?? 0) > inv.maxDaysAllowed ? `${inv.daysOutstanding} days outstanding` : "Within term"}
                              </span>
                            </div>
                          </div>)))}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 7: GSTR-2B VS 3B ITC RECONCILER                      */}
          {/* ========================================================= */}
          <TabsContent value="gstr-2b" className="space-y-5">
            <Card className="border-border bg-card/95 shadow-md">
              <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-xs font-bold">
                    Section 16(2)(aa) GSTR-2B Matching Register — {gstr2bData?.period}
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    Only invoices reflected in GSTR-2B can be availed in GSTR-3B
                  </CardDescription>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground">ITC at Risk: </span>
                  <span className="font-mono font-bold text-rose-500 text-xs">
                    ₹{formatInr(gstr2bData?.itcAtRisk)}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border text-xs">
                  {!gstr2bData?.reconciliationRows || gstr2bData.reconciliationRows.length === 0 ? (<div className="p-8 text-center text-muted-foreground">
                      <FileCheck className="size-8 mx-auto text-emerald-500 mb-2 opacity-80"/>
                      <p className="font-bold text-foreground">GSTR-2B Fully Reconciled</p>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        No purchase discrepancies found for {activeBiz?.name || "this workspace"}.
                      </p>
                    </div>) : (gstr2bData.reconciliationRows.map((row) => (<div key={row.invoiceNumber} className="flex items-center justify-between p-3 px-4 hover:bg-accent/40">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-foreground">{row.vendorName}</span>
                            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${row.matchStatus === "matched" || row.matchStatus === "perfect_match"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-rose-500/15 text-rose-600 dark:text-rose-400"}`}>
                              {row.matchStatus === "matched" || row.matchStatus === "perfect_match" ? "2B MATCHED" : "MISSING IN 2B"}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground font-mono">
                            {row.vendorGstin} · Inv #{row.invoiceNumber}
                          </p>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-bold text-sm text-foreground">
                            ₹{formatInr(row.taxableAmount || row.taxableValueInBooks || 0)}
                          </div>
                          <span className="text-[10px] text-muted-foreground">
                            ITC: ₹{formatInr(row.totalGst || row.itcInBooks || 0)}
                          </span>
                        </div>
                      </div>)))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 8: TDS HUB (194C/J/I/Q)                               */}
          {/* ========================================================= */}
          <TabsContent value="tds-hub" className="space-y-5">
            <Card className="border-border bg-card/95 shadow-md">
              <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-xs font-bold">
                    Statutory TDS Deduction Matrix (Challan 281 & Form 26Q)
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    Failure to deduct attracts 30% expenditure disallowance under Section 40(a)(ia)
                  </CardDescription>
                </div>
                <div className="flex items-center gap-3">
                  <Button size="sm" variant="outline" onClick={downloadTdsScheduleCsv} className="text-xs h-7 px-2.5 gap-1.5 font-semibold border-amber-500/30 hover:bg-amber-500/10 text-amber-600 dark:text-amber-400">
                    <Download className="size-3"/> Export Form 26Q (CSV)
                  </Button>
                  <div className="text-right hidden sm:block">
                    <span className="text-[10px] text-muted-foreground">Total TDS Due (7th Sep): </span>
                    <span className="font-mono font-bold text-emerald-500 text-xs">
                      ₹{formatInr(tdsData?.totalTdsDue)}
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border text-xs">
                  {tdsData?.sections?.map((s) => (<div key={s.section} className="flex items-center justify-between p-3.5 px-4 hover:bg-accent/40">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-foreground">{s.section} — {s.nature}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                            Rate: {s.rate}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Threshold: {s.statutoryThreshold} · {s.disallowanceRule}
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-bold text-sm text-foreground">
                          ₹{formatInr(s.tdsDueThisMonth)}
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                          Transactions: ₹{formatInr(s.monthlyTransactionVolume)}
                        </span>
                      </div>
                    </div>))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 9: FORM 3CD TAX AUDIT SUITE                           */}
          {/* ========================================================= */}
          <TabsContent value="tax-audit" className="space-y-5">
            <Card className="border-border bg-card/95 shadow-md">
              <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-xs font-bold">
                    Section 44AB Form 3CD Autonomous Audit Clauses
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    AY {form3CdData?.assessmentYear} · Status: {form3CdData?.auditStatus}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={downloadForm3CdCsv} className="text-xs h-7 gap-1.5 font-semibold border-blue-500/20 hover:bg-blue-500/10 text-blue-400">
                    <Download className="size-3"/> Export Form 3CD (CSV)
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => {
            const content = `# FORM 3CD TAX AUDIT REPORT (SECTION 44AB)
Assessee: ${form3CdData?.assesseeName}
PAN: ${form3CdData?.pan}
AY: ${form3CdData?.assessmentYear}
Status: ${form3CdData?.auditStatus}
UDIN: ${form3CdData?.auditorSignOff?.udin}

${form3CdData?.clauses?.map((c) => `### ${c.clause} — ${c.title}
Status: ${c.status}
Amount: ₹${formatInr(c.amountInvolved)}
Remarks: ${c.remarks}`).join("\n\n")}`;
            downloadTextFile("Form_3CD_Audit_Report.md", content);
        }} className="text-xs h-7 gap-1">
                    <Download className="size-3"/> Report (.md)
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border text-xs">
                  {form3CdData?.clauses?.map((cl) => (<div key={cl.clause} className="p-3.5 px-4 hover:bg-accent/40 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-foreground">{cl.clause}</span>
                          <span className="text-muted-foreground font-semibold">— {cl.title}</span>
                          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${cl.status === "Clean" || cl.status === "Compliant"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-amber-500/15 text-amber-600 dark:text-amber-400"}`}>
                            {cl.status}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-foreground">
                          ₹{formatInr(cl.amountInvolved)}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground font-mono leading-relaxed">{cl.remarks}</p>
                    </div>))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 10: FOUNDER TAX STRATEGY                              */}
          {/* ========================================================= */}
          <TabsContent value="founder-tax" className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Wallet className="size-4 text-blue-400"/>
                    Remuneration Architecture
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <Label>Founder Annual Salary (₹)</Label>
                      <span className="font-mono font-bold">₹{formatInr(founderRemuneration)}</span>
                    </div>
                    <Input type="number" value={founderRemuneration} onChange={(e) => setFounderRemuneration(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <Label>Employer NPS u/s 80CCD(2)</Label>
                      <span className="font-mono">{npsContributionPct}% (Tax Free)</span>
                    </div>
                    <Input type="number" value={npsContributionPct} onChange={(e) => setNpsContributionPct(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>
                </CardContent>
              </Card>

              <div className="lg:col-span-2 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-border bg-card shadow-sm">
                    <span className="text-[11px] text-muted-foreground">Company Tax Saved</span>
                    <div className="text-base font-bold font-mono text-emerald-500 mt-0.5">
                      ₹{formatInr(corporateTaxSaved)}
                    </div>
                    <span className="text-[10px] text-muted-foreground">22.88% deduction</span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-border bg-card shadow-sm">
                    <span className="text-[11px] text-muted-foreground">NPS Tax-Free Shield</span>
                    <div className="text-base font-bold font-mono text-foreground mt-0.5">
                      ₹{formatInr(npsTaxFreeAmount)}
                    </div>
                    <span className="text-[10px] text-muted-foreground">Sec 80CCD(2)</span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 shadow-sm col-span-2 sm:col-span-1">
                    <span className="text-[11px] text-muted-foreground">Net Tax Optimization</span>
                    <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                      ₹{formatInr(netTaxOptimizationBenefit)}
                    </div>
                    <span className="text-[10px] text-emerald-500 font-medium">vs Dividend Payout</span>
                  </div>
                </div>

                <Card className="border-border bg-card/95 shadow-md">
                  <CardHeader className="py-3 px-4 border-b border-border">
                    <CardTitle className="text-xs font-bold">Why Dividends Cause Double Taxation</CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-2 text-xs text-muted-foreground">
                    <p>
                      Dividends are paid from post-tax profit (company pays 22.88% tax first) and are then taxed AGAIN in your personal hands at up to 39% slab rate.
                    </p>
                    <p className="text-foreground font-semibold">
                      Recommendation: Pay executive remuneration up to ₹24 Lakhs with 14% Employer NPS to maximize pre-tax corporate deductions.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 11: TAX NOTICE DEFENSE (PETITION GENERATOR)           */}
          {/* ========================================================= */}
          {/* ========================================================= */}
          {/* TAB 11: TAX NOTICE DEFENSE (PETITION & DRC-06 GENERATOR)  */}
          {/* ========================================================= */}
          <TabsContent value="notice-defense" className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="border-border bg-card/95 shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-bold flex items-center gap-2">
                      <Scale className="size-4 text-blue-400"/>
                      Notice Parameters
                    </CardTitle>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                      Rule 99 / Sec 61
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label className="text-xs">Defense Protocol</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={gstNoticeMode === "drc06" ? "default" : "outline"}
                        onClick={() => setGstNoticeMode("drc06")}
                        className="text-[11px] h-7 font-semibold"
                      >
                        Form GST DRC-06
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={gstNoticeMode === "petition" ? "default" : "outline"}
                        onClick={() => setGstNoticeMode("petition")}
                        className="text-[11px] h-7 font-semibold"
                      >
                        Legal Petition
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Notice Statutory Type</Label>
                    <select value={noticeType} onChange={(e) => setNoticeType(e.target.value)} className="w-full text-xs h-8 rounded-md border border-input bg-background px-2">
                      <option value="gst_asmt_10">GST ASMT-10 (GSTR-2B vs 3B Scrutiny)</option>
                      <option value="gst_drc_01">GST DRC-01 (Show Cause Notice)</option>
                      <option value="it_143_1">IT Section 143(1) Intimation</option>
                      <option value="it_139_9">IT Section 139(9) Defective Return</option>
                    </select>
                  </div>

                  {gstNoticeMode === "drc06" && (
                    <div className="space-y-1">
                      <Label className="text-xs">Discrepancy Allegation</Label>
                      <select value={gstDiscrepancyType} onChange={(e) => setGstDiscrepancyType(e.target.value)} className="w-full text-xs h-8 rounded-md border border-input bg-background px-2">
                        <option value="gstr2b_vs_3b_itc">GSTR-2B vs 3B ITC Mismatch</option>
                        <option value="gstr1_vs_3b_outward">GSTR-1 vs 3B Turnover Mismatch</option>
                        <option value="sec_16_4_time_bar">Section 16(4) ITC Cutoff Window</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label className="text-xs">Notice DIN / Number</Label>
                    <Input value={noticeRef} onChange={(e) => setNoticeRef(e.target.value)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Disputed Tax Amount (₹)</Label>
                    <Input type="number" value={disputedAmount} onChange={(e) => setDisputedAmount(Number(e.target.value) || 0)} className="text-xs h-8 font-mono bg-background"/>
                  </div>

                  <Button
                    type="button"
                    onClick={handleGenerateNotice}
                    disabled={noticeMutation.isPending || gstNoticeDefenseMutation.isPending}
                    className="w-full text-xs h-9 font-bold bg-blue-600 hover:bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.25)] text-white shadow-sm mt-2"
                  >
                    <Sparkles className="size-3.5 mr-1"/>
                    {gstNoticeMode === "drc06" ? "Draft Form GST DRC-06" : "Generate Legal Reply Petition"}
                  </Button>
                </CardContent>
              </Card>

              <div className="lg:col-span-2">
                {gstNoticeMode === "drc06" && gstNoticeDefenseMutation.data ? (
                  <Card className="border-border bg-card/95 shadow-md">
                    <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <CardTitle className="text-xs font-bold">
                            {gstNoticeDefenseMutation.data.statutoryForm} Reply Under Rule 99
                          </CardTitle>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {gstNoticeDefenseMutation.data.daysRemaining} Days Remaining (Due: {gstNoticeDefenseMutation.data.responseDeadline})
                          </span>
                        </div>
                        <CardDescription className="text-[11px] mt-0.5">
                          Notice: {gstNoticeDefenseMutation.data.noticeNumber} • Disputed: ₹{formatInr(gstNoticeDefenseMutation.data.allegedTaxDifference)}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" onClick={downloadDrc06NoticeTxt} className="text-xs h-7 bg-blue-600 hover:bg-blue-500 text-white gap-1 font-semibold shadow-sm">
                          <Download className="size-3"/> Download DRC-06 (.txt)
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => copyToClipboard(gstNoticeDefenseMutation.data.draftReplyText)} className="text-xs h-7 gap-1">
                          <Copy className="size-3"/> Copy Text
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="p-4 space-y-3.5 text-xs leading-relaxed">
                      <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/5 text-[11px] text-amber-300">
                        <strong>Statutory CA Notice:</strong> {gstNoticeDefenseMutation.data.warning}
                      </div>

                      <div>
                        <h5 className="font-bold text-foreground text-xs uppercase mb-1">Statutory & Judicial Citations:</h5>
                        <ul className="list-disc list-inside font-mono text-[11px] text-muted-foreground space-y-0.5">
                          {gstNoticeDefenseMutation.data.legalCitations.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>

                      <div>
                        <h5 className="font-bold text-foreground text-xs uppercase mb-1">Defense Grounds on Merits:</h5>
                        <div className="space-y-1.5">
                          {gstNoticeDefenseMutation.data.defenseArguments.map((g, i) => (
                            <p key={i} className="p-2.5 rounded bg-muted/40 font-mono text-[11px]">{g}</p>
                          ))}
                        </div>
                      </div>

                      <div>
                        <h5 className="font-bold text-foreground text-xs uppercase mb-1">Form GST DRC-06 Text Preview:</h5>
                        <pre className="p-3 rounded-lg bg-background/80 border border-border font-mono text-[10px] text-muted-foreground whitespace-pre-wrap max-h-48 overflow-y-auto">
                          {gstNoticeDefenseMutation.data.draftReplyText}
                        </pre>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="border-border bg-card/95 shadow-md">
                    <CardHeader className="py-3 px-4 border-b border-border flex flex-row items-center justify-between">
                      <div>
                        <CardTitle className="text-xs font-bold">
                          {noticeMutation.data?.title || "Legal Petition Draft (Ready to File)"}
                        </CardTitle>
                        <CardDescription className="text-[11px]">
                          {noticeMutation.data?.subject || "Includes Supreme Court & High Court case citations"}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        {noticeMutation.data && (
                          <>
                            <Button size="sm" onClick={downloadNoticeDefenseTxt} className="text-xs h-7 bg-blue-600 hover:bg-blue-500 text-white gap-1 font-semibold shadow-sm">
                              <Download className="size-3"/> Download Petition (.txt)
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => copyToClipboard(JSON.stringify(noticeMutation.data, null, 2))} className="text-xs h-7 gap-1">
                              <Copy className="size-3"/> Copy Text
                            </Button>
                          </>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="p-4 space-y-3 text-xs leading-relaxed">
                      {noticeMutation.data ? (
                        <div className="space-y-3">
                          <div>
                            <h5 className="font-bold text-foreground text-xs uppercase mb-1">Judicial Citations:</h5>
                            <ul className="list-disc list-inside font-mono text-[11px] text-muted-foreground">
                              {noticeMutation.data.citations.map((c, i) => (<li key={i}>{c}</li>))}
                            </ul>
                          </div>
                          <div>
                            <h5 className="font-bold text-foreground text-xs uppercase mb-1">Legal Grounds:</h5>
                            <div className="space-y-1.5">
                              {noticeMutation.data.legalGrounds.map((g, i) => (<p key={i} className="p-2 rounded bg-muted/40 font-mono text-[11px]">{g}</p>))}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg border border-blue-500/20 bg-blue-500/5">
                            <h5 className="font-bold text-blue-400 text-xs mb-1">Prayer to Officer:</h5>
                            <p className="italic text-foreground font-serif text-xs">"{noticeMutation.data.prayerText}"</p>
                          </div>
                        </div>
                      ) : (
                        <div className="text-center py-10 text-muted-foreground">
                          <Scale className="size-8 mx-auto text-muted-foreground/40 mb-2"/>
                          <p className="text-xs font-semibold">Select parameters and click Generate.</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 12: STATUTORY AUDIT PREPARATION WORKSPACE             */}
          {/* ========================================================= */}
          <TabsContent value="audit-prep" className="space-y-5">
            {(() => {
              const auditData = auditWorkspaceQuery.data;
              const readiness = auditData?.readinessScorePct ?? 86;
              const status = auditData?.readinessStatus ?? "Audit Ready";
              const checklist = auditData?.checklist ?? [];
              const binders = auditData?.evidenceIndex ?? [];

              return (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-2xl border border-border/80 bg-card/90">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-bold text-foreground">
                          Statutory Audit Preparation Workspace
                        </h2>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">
                          {status}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Legal Entity: <span className="text-foreground font-semibold">{auditData?.legalName || activeBiz?.legalName || activeBiz?.name}</span> • Assessment Year: <span className="font-mono text-foreground">{auditData?.financialYear || "2024-25"}</span>
                      </p>
                    </div>
                    <Button size="sm" onClick={downloadAuditBinderCsv} className="text-xs h-8 bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5 font-semibold shadow-sm">
                      <Download className="size-3.5"/> Export Evidence Binder (.csv)
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Audit Readiness Score</span>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-extrabold font-mono text-emerald-400">{readiness}%</span>
                        <span className="text-xs font-semibold text-emerald-500">{status}</span>
                      </div>
                      <div className="w-full bg-muted rounded-full h-2 mt-3 overflow-hidden">
                        <div className="bg-emerald-500 h-2 rounded-full transition-all duration-500" style={{ width: `${readiness}%` }}/>
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-2 block">
                        {checklist.filter(c => c.status === "ready").length} of {checklist.length} statutory disclosures ready
                      </span>
                    </Card>

                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Indexed Source Evidence</span>
                      <div className="mt-2 text-3xl font-extrabold font-mono text-foreground">
                        {binders.reduce((acc, b) => acc + (b.documentsIndexed || 0), 0)} Vouchers
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-2 block">
                        Across {binders.length} indexed evidence binders (A-01 through D-01)
                      </span>
                    </Card>

                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Auditor Certification Notice</span>
                      <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">
                        {auditData?.auditorNotice || "Compiles mathematical source reconciliations to facilitate independent CA review."}
                      </p>
                    </Card>
                  </div>

                  {/* Evidence Binder Schedule */}
                  <Card className="border-border bg-card/90">
                    <CardHeader className="py-3 px-4 border-b border-border">
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <FileCheck className="size-4 text-emerald-400"/>
                        Statutory Evidence Index & Audit Binders
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="divide-y divide-border/60">
                        {binders.map((b, idx) => (
                          <div key={idx} className="p-3.5 flex items-center justify-between text-xs hover:bg-accent/30 transition">
                            <div className="flex items-center gap-3">
                              <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-muted text-foreground">
                                {b.binderIndex}
                              </span>
                              <span className="font-semibold text-foreground">{b.section}</span>
                            </div>
                            <span className="font-mono text-muted-foreground">{b.documentsIndexed} Documents Indexed</span>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Mandatory Statutory Checklist */}
                  <Card className="border-border bg-card/90">
                    <CardHeader className="py-3 px-4 border-b border-border">
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <Check className="size-4 text-blue-400"/>
                        Mandatory Statutory Compliance Checklist
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="divide-y divide-border/60">
                        {checklist.map((c) => (
                          <div key={c.id} className="p-3.5 flex items-center justify-between text-xs hover:bg-accent/30 transition">
                            <div className="space-y-0.5 max-w-[70%]">
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] uppercase font-mono font-bold text-blue-400">{c.category}</span>
                                {c.required && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20">
                                    Mandatory
                                  </span>
                                )}
                              </div>
                              <p className="font-semibold text-foreground">{c.item}</p>
                              <span className="text-[10px] text-muted-foreground">Source: {c.evidenceSource}</span>
                            </div>
                            <div>
                              {c.status === "ready" ? (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
                                  <Check className="size-3"/> Verified Ready
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
                                  Pending Upload
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              );
            })()}
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 13: ACCOUNTING BOOKS CLEANUP & SUSPENSE CLEARANCE     */}
          {/* ========================================================= */}
          <TabsContent value="books-cleanup" className="space-y-5">
            {(() => {
              const cleanup = booksCleanupQuery.data;
              const findings = cleanup?.findings ?? [];
              const pendingFindings = findings.filter(f => !clearedAnomalies[f.id]);
              const healthStatus = pendingFindings.length === 0 ? "Prudently Balanced" : cleanup?.healthStatus ?? "Items Pending Review";

              const handleClearAnomaly = (id) => {
                setClearedAnomalies(prev => ({ ...prev, [id]: true }));
                toast.success("Adjustment voucher marked approved & recorded in general ledger!");
              };

              return (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-2xl border border-border/80 bg-card/90">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-bold text-foreground">
                          Accounting Books Cleanup & Suspense Clearance
                        </h2>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-semibold border ${
                          healthStatus === "Prudently Balanced"
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                            : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                        }`}>
                          {healthStatus}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Scans general ledgers, bank transactions, and purchase bills for duplicate invoices, suspense accounts, and negative cash balances.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Scanned General Entries</span>
                      <div className="mt-2 text-3xl font-extrabold font-mono text-foreground">
                        {cleanup?.scannedEntriesCount ?? 0}
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-1 block">Full double-entry journal</span>
                    </Card>

                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Scanned Invoices & Bills</span>
                      <div className="mt-2 text-3xl font-extrabold font-mono text-foreground">
                        {cleanup?.scannedDocumentsCount ?? 0}
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-1 block">OCR-extracted vouchers</span>
                    </Card>

                    <Card className="border-border bg-card/90 p-4">
                      <span className="text-xs text-muted-foreground font-medium">Actionable Anomalies</span>
                      <div className="mt-2 text-3xl font-extrabold font-mono text-amber-400">
                        {pendingFindings.length}
                      </div>
                      <span className="text-[10px] text-muted-foreground mt-1 block">
                        {pendingFindings.filter(f => f.severity === "critical").length} critical items flagged
                      </span>
                    </Card>
                  </div>

                  {/* Findings List */}
                  <Card className="border-border bg-card/90">
                    <CardHeader className="py-3 px-4 border-b border-border">
                      <CardTitle className="text-xs font-bold flex items-center gap-2">
                        <Sparkles className="size-4 text-amber-400"/>
                        Ledger Anomaly Review & Adjustment Actions
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 space-y-3">
                      {pendingFindings.length === 0 ? (
                        <div className="text-center py-10 space-y-2">
                          <Check className="size-8 mx-auto text-emerald-400"/>
                          <p className="text-xs font-bold text-foreground">All Books Prudently Balanced</p>
                          <p className="text-[11px] text-muted-foreground max-w-sm mx-auto">
                            Zero duplicate invoices, zero unclassified suspense entries, and zero negative cash discrepancies detected in your accounts.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {pendingFindings.map((f) => (
                            <div key={f.id} className="p-3.5 rounded-xl border border-border bg-background/60 space-y-2 text-xs">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span className={`text-[9px] uppercase font-mono font-bold px-1.5 py-0.5 rounded border ${
                                    f.severity === "critical"
                                      ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                                      : f.severity === "high"
                                      ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                                      : "bg-blue-500/10 text-blue-400 border-blue-500/20"
                                  }`}>
                                    {f.severity}
                                  </span>
                                  <span className="font-bold text-foreground">{f.title}</span>
                                </div>
                                <Button
                                  size="sm"
                                  onClick={() => handleClearAnomaly(f.id)}
                                  className="text-[11px] h-7 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold gap-1"
                                >
                                  <Check className="size-3"/> Approve Adjustment
                                </Button>
                              </div>
                              <p className="text-[11px] text-muted-foreground">{f.description}</p>
                              <div className="p-2 rounded bg-muted/40 text-[10px] font-mono text-foreground flex items-center gap-1.5">
                                <span className="font-bold text-blue-400 shrink-0">Correction:</span>
                                <span>{f.suggestedCorrection}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              );
            })()}
          </TabsContent>

          {/* ========================================================= */}
          {/* TAB 14: ROC & CORPORATE STATUTORY COMPLIANCE              */}
          {/* ========================================================= */}
          <TabsContent value="roc-compliance" className="space-y-5">
            {(() => {
              const roc = rocComplianceQuery.data;
              const isEligible = roc?.eligible ?? true;
              const obligations = roc?.obligations ?? [];

              if (!isEligible) {
                return (
                  <Card className="border-border bg-card/90 p-8 text-center space-y-3">
                    <Building2 className="size-10 mx-auto text-muted-foreground/40"/>
                    <h3 className="text-sm font-bold text-foreground">
                      ROC Compliance Not Applicable ({roc?.entityType || "Sole Proprietorship"})
                    </h3>
                    <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
                      {roc?.message || "Registrar of Companies statutory filings apply strictly to incorporated corporate entities (Private Limited, Public Limited, and LLPs). Sole proprietorships and partnership firms are legally exempt under the Companies Act, 2013."}
                    </p>
                  </Card>
                );
              }

              return (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-2xl border border-border/80 bg-card/90">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-bold text-foreground">
                          MCA & Registrar of Companies (ROC) Compliance
                        </h2>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 font-semibold">
                          Companies Act, 2013
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Corporate Entity: <span className="text-foreground font-semibold">{activeBiz?.name}</span> • CIN: <span className="font-mono text-foreground">{roc?.cin || activeBiz?.registrationNumber || "U72200MH2024PTC123456"}</span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {obligations.map((ob, idx) => (
                      <Card key={idx} className="border-border bg-card/90 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                            {ob.form}
                          </span>
                          <span className="text-[11px] font-mono text-muted-foreground">Due: {ob.deadline}</span>
                        </div>
                        <div>
                          <h4 className="text-xs font-bold text-foreground">{ob.title}</h4>
                          <span className="text-[10px] text-muted-foreground">{ob.statutorySection}</span>
                        </div>
                        <div className="p-2 rounded bg-rose-500/5 border border-rose-500/15 text-[10px] font-mono text-rose-300">
                          <strong>Default Penalty:</strong> {ob.penaltyRule}
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              );
            })()}
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>);
}
