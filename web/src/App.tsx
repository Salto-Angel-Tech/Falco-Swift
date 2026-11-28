import { Navigate, Route, useLocation } from "react-router-dom";
import { ConfirmProvider } from "@/components/common/ConfirmProvider";
import { AppBackdrop } from "@/components/layout/AppBackdrop";
import { AppHeader } from "@/components/layout/AppHeader";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { LEGACY_ROUTES, graphsPath, legacyPath } from "@/components/layout/nav";
import { AnimatedRoutes } from "@/components/motion/AnimatedRoutes";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentDetailPage } from "@/pages/AgentDetailPage";
import { AgentsPage } from "@/pages/AgentsPage";
import { GraphPage } from "@/pages/GraphPage";
import { GraphsPage } from "@/pages/GraphsPage";
import { JobsPage } from "@/pages/JobsPage";
import { ApiKeysPage } from "@/pages/gateway/ApiKeysPage";
import { EndpointDetailPage } from "@/pages/gateway/EndpointDetailPage";
import { EndpointNewPage } from "@/pages/gateway/EndpointNewPage";
import { EndpointsPage } from "@/pages/gateway/EndpointsPage";
import { RequestsPage } from "@/pages/gateway/RequestsPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { DatasetDetailPage } from "@/pages/swift/DatasetDetailPage";
import { DatasetNewPage } from "@/pages/swift/DatasetNewPage";
import { DatasetsTab } from "@/pages/swift/DatasetsTab";
import { ModelChatPage } from "@/pages/swift/model/ModelChatPage";
import { ModelLayout } from "@/pages/swift/model/ModelLayout";
import { ModelSettingsPage } from "@/pages/swift/model/ModelSettingsPage";
import { ModelSummaryPage } from "@/pages/swift/model/ModelSummaryPage";
import { ModelTestsPage } from "@/pages/swift/model/ModelTestsPage";
import { ModelsTab } from "@/pages/swift/ModelsTab";
import { QuestionsTab } from "@/pages/swift/QuestionsTab";
import { SwiftLayout } from "@/pages/swift/SwiftLayout";
import { TrainingNewPage } from "@/pages/swift/TrainingNewPage";
import { TrainingRunPage } from "@/pages/swift/TrainingRunPage";
import { TrainingTab } from "@/pages/swift/TrainingTab";

/** Old /graph links (bookmarks, history) land on the matching /graphs page. */
function LegacyGraphRedirect() {
  const { pathname, search } = useLocation();
  return <Navigate to={`${graphsPath(pathname)}${search}`} replace />;
}

/** The old pipeline pages (/label, /train, /models, ...) land in Falco-Swift. */
function LegacySwiftRedirect() {
  const { pathname, search } = useLocation();
  return <Navigate to={`${legacyPath(pathname) ?? "/swift"}${search}`} replace />;
}

export function App() {
  return (
    <TooltipProvider delayDuration={300}>
      {/* One app-wide confirm dialog (useConfirm) instead of window.confirm. */}
      <ConfirmProvider>
        <AppBackdrop />
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset className="min-w-0 bg-transparent">
            <AppHeader />
            <main className="w-full max-w-[1600px] min-w-0 bg-transparent px-4 py-6 md:px-6">
              <AnimatedRoutes>
                <Route path="/" element={<OverviewPage />} />
                <Route path="/swift" element={<SwiftLayout />}>
                  <Route index element={<Navigate to="models" replace />} />
                  <Route path="questions" element={<QuestionsTab />} />
                  <Route path="datasets" element={<DatasetsTab />} />
                  <Route path="datasets/new" element={<DatasetNewPage />} />
                  <Route path="datasets/:name" element={<DatasetDetailPage />} />
                  <Route path="training" element={<TrainingTab />} />
                  <Route path="training/new" element={<TrainingNewPage />} />
                  <Route path="training/:jobId" element={<TrainingRunPage />} />
                  <Route path="models" element={<ModelsTab />} />
                  <Route path="models/:name" element={<ModelLayout />}>
                    {/* Old ?tab=evaluate / ?tab=playground links redirect from the index. */}
                    <Route index element={<ModelSummaryPage />} />
                    <Route path="chat" element={<ModelChatPage />} />
                    <Route path="tests" element={<ModelTestsPage />} />
                    <Route path="settings" element={<ModelSettingsPage />} />
                  </Route>
                </Route>
                {LEGACY_ROUTES.map((path) => (
                  <Route key={path} path={path} element={<LegacySwiftRedirect />} />
                ))}
                <Route path="/agents" element={<AgentsPage />} />
                <Route path="/agents/:id" element={<AgentDetailPage />} />
                <Route path="/graphs" element={<GraphsPage />} />
                <Route path="/graphs/:id" element={<GraphPage />} />
                <Route path="/graph/*" element={<LegacyGraphRedirect />} />
                <Route path="/jobs" element={<JobsPage />} />
                <Route path="/jobs/:jobId" element={<JobsPage />} />
                <Route path="/gateway" element={<Navigate to="/gateway/endpoints" replace />} />
                <Route path="/gateway/endpoints" element={<EndpointsPage />} />
                <Route path="/gateway/endpoints/new" element={<EndpointNewPage />} />
                <Route path="/gateway/endpoints/:id" element={<EndpointDetailPage />} />
                <Route path="/gateway/keys" element={<ApiKeysPage />} />
                <Route path="/gateway/requests" element={<RequestsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </AnimatedRoutes>
            </main>
          </SidebarInset>
        </SidebarProvider>
        <Toaster position="bottom-right" richColors={false} />
      </ConfirmProvider>
    </TooltipProvider>
  );
}
