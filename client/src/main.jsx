import { createRoot } from "react-dom/client";
import App from "./App";
import CursorTube from "./components/CursorTube";
import "./index.css";
function WorkspaceBoot() {
    return (<div className="grid min-h-screen place-items-center bg-[#030712] px-6 text-center text-white">
      <CursorTube />
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#0B0F19] p-8 shadow-2xl">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] text-white shadow-sm">
          <span className="size-3.5 animate-pulse rounded-full bg-sky-400"/>
        </div>
        <p className="mt-4 font-serif text-lg font-normal text-white">Opening Prava Workspace</p>
        <p className="mt-1 text-xs leading-5 text-slate-400">
          Connecting financial telemetry, verified ledgers, and CA compliance tools.
        </p>
        <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-sky-400"/>
        </div>
      </div>
    </div>);
}
function WorkspaceLoadError() {
    return (<div className="grid min-h-screen place-items-center bg-[#030712] px-6 text-center text-white">
      <CursorTube />
      <div className="max-w-md rounded-2xl border border-white/[0.08] bg-[#0B0F19] p-8 shadow-2xl">
        <p className="text-xs font-mono uppercase tracking-[0.14em] text-slate-400">Workspace Telemetry</p>
        <h1 className="mt-3 font-serif text-2xl font-normal text-white">We could not open this workspace view.</h1>
        <p className="mt-3 text-xs leading-6 text-slate-400">
          A fresh reload usually restores the latest workspace connection without losing your session.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="mt-6 inline-flex h-10 items-center justify-center rounded-xl bg-white px-5 text-xs font-semibold text-[#030712] shadow-md transition hover:bg-slate-200 active:scale-[0.97]">
          Reload Workspace
        </button>
      </div>
    </div>);
}
const root = createRoot(document.getElementById("root"));
const rawPath = window.location.pathname;
const canonicalPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;
if (canonicalPath !== rawPath) {
    window.history.replaceState(window.history.state, "", `${canonicalPath}${window.location.search}${window.location.hash}`);
}
const workspacePath = /^\/(login|profile(?:\/|$)|forgot-password(?:\/|$)|ca-suite(?:\/|$)|onboarding|dashboard|assistant(?:\/|$)|money(?:\/|$)|tax(?:\/|$)|taxes(?:\/|$)|things-to-fix(?:\/|$)|invoice-studio(?:\/|$)|ca-review(?:\/|$)|ca(?:\/|$)|tasks(?:\/|$)|documents(?:\/|$)|integrations(?:\/|$)|billing|admin(?:\/|$)|invite(?:\/|$))/.test(canonicalPath);
if (workspacePath) {
    root.render(<WorkspaceBoot />);
    void import("./workspace")
        .then(({ mountWorkspace }) => mountWorkspace(root))
        .catch(() => root.render(<WorkspaceLoadError />));
}
else {
    root.render(<App />);
}
