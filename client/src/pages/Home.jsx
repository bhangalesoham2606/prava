import { PravaMark } from "@/components/PravaMark";

const nav = [["#features", "Features"], ["#how-it-works", "How it works"], ["#ca-review", "CA review"]];

const features = [
    ["Document capture", "Upload invoices as PDF or image. Prava reads GSTINs, line items and tax amounts, and flags what needs checking."],
    ["Bookkeeping", "Track money in and out, receivables and vendor bills from the documents you upload."],
    ["GST and tax estimates", "Prepare GSTR-3B figures, compare input credit with GSTR-2B, and estimate advance tax and TDS."],
    ["Invoice studio", "Create invoices and bills and download them as print-ready PDFs."],
    ["Deadlines and tasks", "See upcoming filing dates and the actions still open for each period."],
    ["Ask Prava", "Ask questions about your own records in plain English and see the sources behind the answer."],
];

const steps = [
    ["Upload", "Add your sales invoices, purchase bills and statements."],
    ["Review", "Check the extracted figures and correct anything that looks wrong."],
    ["Verify", "Send the prepared work to your assigned Chartered Accountant."],
    ["Authorise", "Approve the result. Nothing is filed without your authorisation."],
];

const sample = [["Output GST", "₹4,10,000"], ["Eligible input credit", "− ₹2,68,000"], ["Estimated net payable", "₹1,42,000"]];

const primary = "inline-flex h-11 items-center justify-center rounded-lg bg-white px-5 text-sm font-semibold text-slate-950 hover:bg-slate-200";
const secondary = "inline-flex h-11 items-center justify-center rounded-lg border border-white/15 px-5 text-sm font-semibold text-white hover:bg-white/5";
const wrap = "mx-auto w-full max-w-6xl px-6";

function Section({ id, title, intro, children }) {
    return (<section id={id} className="scroll-mt-16 border-t border-white/10 py-20">
      <div className={wrap}>
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
        {intro && <p className="mt-3 max-w-2xl leading-relaxed text-slate-400">{intro}</p>}
        <div className="mt-10">{children}</div>
      </div>
    </section>);
}

export default function Home() {
    return (<div className="min-h-screen bg-[#070a12] text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070a12]/90 backdrop-blur">
        <div className={`${wrap} flex h-16 items-center justify-between gap-4`}>
          <a href="/" aria-label="Prava home"><PravaMark inverse/></a>
          <nav aria-label="Page sections" className="hidden items-center gap-8 text-sm text-slate-300 md:flex">
            {nav.map(([href, label]) => <a key={href} href={href} className="hover:text-white">{label}</a>)}
          </nav>
          <div className="flex items-center gap-4 text-sm">
            <a href="/ca/login" className="hidden text-slate-300 hover:text-white sm:inline">CA portal</a>
            <a href="/login" className={`${primary} !h-9 !px-4`}>Sign in</a>
          </div>
        </div>
      </header>

      <main>
        <section className={`${wrap} grid items-center gap-12 py-20 sm:py-28 lg:grid-cols-[1.15fr_1fr]`}>
          <div>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Bookkeeping and tax compliance, reviewed by a CA</h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-400 sm:text-lg">
              Prava turns your invoices into organised books and GST estimates, then routes them to a Chartered Accountant before anything is filed.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="/login" className={primary}>Get started</a>
              <a href="#how-it-works" className={secondary}>See how it works</a>
            </div>
          </div>

          <figure className="rounded-xl border border-white/10 bg-white/[0.03] p-6">
            <figcaption className="flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold">GST summary</span>
              <span className="text-xs text-slate-400">Sample data</span>
            </figcaption>
            <dl className="mt-5 text-sm">
              {sample.map(([label, value], i) => (<div key={label} className={`flex justify-between gap-4 border-t border-white/10 py-4 ${i === sample.length - 1 ? "text-base font-semibold" : ""}`}>
                  <dt className={i === sample.length - 1 ? "" : "text-slate-400"}>{label}</dt>
                  <dd className="tabular-nums">{value}</dd>
                </div>))}
            </dl>
            <p className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-300">Awaiting CA review</p>
          </figure>
        </section>

        <Section id="features" title="What Prava does">
          <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(([title, text]) => (<li key={title}>
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{text}</p>
              </li>))}
          </ul>
        </Section>

        <Section id="how-it-works" title="How it works">
          <ol className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map(([title, text], i) => (<li key={title} className="border-t-2 border-white/15 pt-4">
                <span className="text-xs tabular-nums text-slate-500">Step {i + 1}</span>
                <h3 className="mt-1 font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{text}</p>
              </li>))}
          </ol>
        </Section>

        <Section id="ca-review" title="Software prepares. A professional verifies." intro="Calculations and extracted figures are estimates until a qualified professional has reviewed them. Review requests, observations and approvals are recorded in your workspace.">
          <a href="/ca/login" className={secondary}>Open the CA portal</a>
        </Section>

        <section className="border-t border-white/10 py-20 text-center">
          <div className={wrap}>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Start with one invoice</h2>
            <p className="mt-3 text-slate-400">Create a workspace and upload your first document.</p>
            <a href="/login" className={`${primary} mt-8`}>Get started</a>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 py-8">
        <div className={`${wrap} flex flex-col gap-3 text-xs leading-relaxed text-slate-500 sm:flex-row sm:justify-between`}>
          <p>© {new Date().getFullYear()} Prava</p>
          <p>Prava is software, not a law firm, accounting firm or tax authority.</p>
        </div>
      </footer>
    </div>);
}
