import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { lazy, Suspense } from "react";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const AskPrava = lazy(() => import("@/pages/AskPrava"));
const Money = lazy(() => import("@/pages/Money"));
const Documents = lazy(() => import("@/pages/Documents"));
const InvoiceStudio = lazy(() => import("@/pages/InvoiceStudio"));
const Tax = lazy(() => import("@/pages/Tax"));
const CaReview = lazy(() => import("@/pages/CaReview"));
const Onboarding = lazy(() => import("@/pages/Onboarding"));
const Tasks = lazy(() => import("@/pages/Tasks"));
const TaskDetail = lazy(() => import("@/pages/TaskDetail"));
const Billing = lazy(() => import("@/pages/Billing"));
const AdminBilling = lazy(() => import("@/pages/AdminBilling"));
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard"));
const AdminBusinesses = lazy(() => import("@/pages/AdminBusinesses"));
const AdminOcrQueue = lazy(() => import("@/pages/AdminOcrQueue"));
const DocumentReview = lazy(() => import("@/pages/DocumentReview"));
const AdminLogin = lazy(() => import("@/pages/AdminLogin"));
const AdminSecurity = lazy(() => import("@/pages/AdminSecurity"));
const AdminGstSubmissions = lazy(() => import("@/pages/AdminGstSubmissions"));
const AdminIntegrations = lazy(() => import("@/pages/AdminIntegrations"));
const AdminCaManagement = lazy(() => import("@/pages/AdminCaManagement"));
const AdminUsers = lazy(() => import("@/pages/AdminUsers"));
const AdminAuditLog = lazy(() => import("@/pages/AdminAuditLog"));
const CaLogin = lazy(() => import("@/pages/CaLogin"));
const CaDashboard = lazy(() => import("@/pages/CaDashboard"));
const CaClients = lazy(() => import("@/pages/CaClients"));
const CaClientDetail = lazy(() => import("@/pages/CaClientDetail"));
const CaTasks = lazy(() => import("@/pages/CaTasks"));
const CaTaskDetail = lazy(() => import("@/pages/CaTaskDetail"));
const CaRequests = lazy(() => import("@/pages/CaRequests"));
const CaProfile = lazy(() => import("@/pages/CaProfile"));
const InvitationAcceptance = lazy(() => import("@/pages/InvitationAcceptance"));
const Login = lazy(() => import("@/pages/Login"));
const CaSuite = lazy(() => import("@/pages/CaSuite"));
const Profile = lazy(() => import("@/pages/Profile"));
const Integrations = lazy(() => import("@/pages/Integrations"));
function DeferredPage({ component: Component }) {
    return (<Suspense fallback={<div className="grid min-h-screen place-items-center bg-background px-6 text-center text-muted-foreground">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 shadow-sm">
            <div className="mx-auto grid size-10 place-items-center rounded-xl border border-border bg-muted text-foreground">
              <span className="size-3 animate-pulse rounded-full bg-primary"/>
            </div>
            <p className="mt-4 text-base font-semibold text-foreground">Opening Workspace</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Loading ledgers, documents, and compliance tools.
            </p>
          </div>
        </div>}>
      <Component />
    </Suspense>);
}
export default function WorkspaceApp() {
    return (<ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable={true}>
        <div className="min-h-screen bg-background text-foreground antialiased selection:bg-primary/10 selection:text-foreground">
          <TooltipProvider>
            <Toaster />
            <Switch>
              <Route path="/login">{() => <DeferredPage component={Login}/>}</Route>
              <Route path="/ca-suite">{() => <DeferredPage component={CaSuite}/>}</Route>
              <Route path="/ca/login">{() => <DeferredPage component={CaLogin}/>}</Route>
              <Route path="/ca">{() => <DeferredPage component={CaDashboard}/>}</Route>
              <Route path="/ca/dashboard">{() => <DeferredPage component={CaDashboard}/>}</Route>
              <Route path="/ca/clients/:businessId">{() => <DeferredPage component={CaClientDetail}/>}</Route>
              <Route path="/ca/clients">{() => <DeferredPage component={CaClients}/>}</Route>
              <Route path="/ca/tasks/:taskId">{() => <DeferredPage component={CaTaskDetail}/>}</Route>
              <Route path="/ca/tasks">{() => <DeferredPage component={CaTasks}/>}</Route>
              <Route path="/ca/requests">{() => <DeferredPage component={CaRequests}/>}</Route>
              <Route path="/ca/profile">{() => <DeferredPage component={CaProfile}/>}</Route>
              <Route path="/admin/login">{() => <DeferredPage component={AdminLogin}/>}</Route>
              <Route path="/admin">{() => <DeferredPage component={AdminDashboard}/>}</Route>
              <Route path="/admin/dashboard">{() => <DeferredPage component={AdminDashboard}/>}</Route>
              <Route path="/admin/analytics">{() => <DeferredPage component={AdminDashboard}/>}</Route>
              <Route path="/admin/businesses">{() => <DeferredPage component={AdminBusinesses}/>}</Route>
              <Route path="/admin/users">{() => <DeferredPage component={AdminUsers}/>}</Route>
              <Route path="/admin/audit">{() => <DeferredPage component={AdminAuditLog}/>}</Route>
              <Route path="/admin/ocr">{() => <DeferredPage component={AdminOcrQueue}/>}</Route>
              <Route path="/admin/security">{() => <DeferredPage component={AdminSecurity}/>}</Route>
              <Route path="/admin/cas">{() => <DeferredPage component={AdminCaManagement}/>}</Route>
              <Route path="/admin/gst">{() => <DeferredPage component={AdminGstSubmissions}/>}</Route>
              <Route path="/admin/integrations">{() => <DeferredPage component={AdminIntegrations}/>}</Route>
              <Route path="/integrations">{() => <DeferredPage component={Integrations}/>}</Route>
              <Route path="/invite/:token">{() => <DeferredPage component={InvitationAcceptance}/>}</Route>
              <Route path="/onboarding">{() => <DeferredPage component={Onboarding}/>}</Route>
              <Route path="/dashboard">{() => <DeferredPage component={Dashboard}/>}</Route>
              <Route path="/assistant">{() => <DeferredPage component={AskPrava}/>}</Route>
              <Route path="/money">{() => <DeferredPage component={Money}/>}</Route>
              <Route path="/documents/:documentId">{() => <DeferredPage component={DocumentReview}/>}</Route>
              <Route path="/documents">{() => <DeferredPage component={Documents}/>}</Route>
              <Route path="/invoice-studio">{() => <DeferredPage component={InvoiceStudio}/>}</Route>
              <Route path="/tax">{() => <DeferredPage component={Tax}/>}</Route>
              <Route path="/taxes">{() => <DeferredPage component={Tax}/>}</Route>
              <Route path="/ca-review">{() => <DeferredPage component={CaReview}/>}</Route>
              <Route path="/tasks/:taskId">{() => <DeferredPage component={TaskDetail}/>}</Route>
              <Route path="/tasks">{() => <DeferredPage component={Tasks}/>}</Route>
              <Route path="/things-to-fix">{() => <DeferredPage component={Tasks}/>}</Route>
              <Route path="/billing">{() => <DeferredPage component={Billing}/>}</Route>
              <Route path="/admin/billing">{() => <DeferredPage component={AdminBilling}/>}</Route>
              <Route path="/profile">{() => <DeferredPage component={Profile}/>}</Route>
              <Route path="/forgot-password">{() => <DeferredPage component={Login}/>}</Route>
              <Route component={NotFound}/>
            </Switch>
          </TooltipProvider>
        </div>
      </ThemeProvider>
    </ErrorBoundary>);
}
