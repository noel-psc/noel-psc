import { BrowserRouter, Link, Route, Routes } from "react-router";
import { AppShell } from "./components/AppShell";
import { WorkspaceProvider } from "./access/WorkspaceSession";
import { ProjectGate } from "./access/ProjectAccess";
import { ToolsPage } from "./pages/ToolsPage";
import { WorkspacePage } from "./pages/WorkspacePage";
import { HomePage } from "./pages/HomePage";
import { DrawPage } from "./tools/draw/DrawPage";
import { GanttPage } from "./tools/gantt/GanttPage";
import { ScheduleCreatePage } from "./tools/schedule/ScheduleCreatePage";
import { SchedulePollPage } from "./tools/schedule/SchedulePollPage";

function NotFoundPage() {
  return (
    <div
      className="mx-auto max-w-md space-y-4 rounded-[24px] border p-8 text-center"
      style={{
        backgroundColor: "var(--surface-low)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <p className="font-mono text-2xl font-bold" style={{ color: "var(--primary)" }}>
        404
      </p>
      <h1 className="text-xl font-bold" style={{ color: "var(--ink)" }}>
        页面不存在
      </h1>
      <p className="text-sm" style={{ color: "var(--ink-muted)" }}>
        路径不存在。
      </p>
      <Link
        to="/"
        className="inline-flex items-center rounded-full px-4 py-2 text-xs font-semibold"
        style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
      >
        返回首页
      </Link>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <WorkspaceProvider>
        <AppShell>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/tools" element={<ToolsPage />} />
            <Route path="/workspace" element={<WorkspacePage />} />
            <Route path="/tools/draw" element={<DrawPage />} />
            <Route path="/tools/draw/:code" element={<ProjectGate tool="draw"><DrawPage /></ProjectGate>} />
            <Route path="/tools/schedule" element={<ScheduleCreatePage />} />
            <Route path="/tools/schedule/:code" element={<ProjectGate tool="schedule"><SchedulePollPage /></ProjectGate>} />
            <Route path="/tools/gantt" element={<GanttPage />} />
            <Route path="/tools/gantt/:code" element={<ProjectGate tool="gantt"><GanttPage /></ProjectGate>} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </AppShell>
      </WorkspaceProvider>
    </BrowserRouter>
  );
}
