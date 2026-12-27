import { lazy, type ComponentType } from "react";
import { createBrowserRouter, createRoutesFromElements, Link, Navigate, Route, RouterProvider } from "react-router";
import { AppShell } from "./components/AppShell";
import { WorkspaceProvider } from "./access/WorkspaceSession";
import { ProjectGate } from "./access/ProjectAccess";
import { ToolsPage } from "./pages/ToolsPage";
import { WorkspaceHome, WorkspacePage } from "./pages/WorkspacePage";
import { WorksPage } from "./pages/WorksPage";
import { HomePage } from "./pages/HomePage";

// Load editors and tools only when their route mounts, after any access gate.
const pages = import.meta.glob<{ default: ComponentType }>([
  "./notes/{NoteList,NoteEditor,SubmissionInbox}.tsx", "./tools/*/*Page.tsx", "./messages/MessageInbox.tsx", "./pages/{Guestbook,SubmitNotePage}.tsx",
]);
const drawCreation = import.meta.glob<ComponentType>("./tools/draw/DrawPage.tsx", { import: "DrawCreatePage" });
const NoteList = lazy(pages["./notes/NoteList.tsx"]);
const NoteEditor = lazy(pages["./notes/NoteEditor.tsx"]);
const SubmissionInbox = lazy(pages["./notes/SubmissionInbox.tsx"]);
const MessageInbox = lazy(pages["./messages/MessageInbox.tsx"]);
const Guestbook = lazy(pages["./pages/Guestbook.tsx"]);
const SubmitNotePage = lazy(pages["./pages/SubmitNotePage.tsx"]);
const DrawPage = lazy(pages["./tools/draw/DrawPage.tsx"]);
const DrawCreatePage = lazy(async () => ({ default: await drawCreation["./tools/draw/DrawPage.tsx"]() }));
const GanttPage = lazy(pages["./tools/gantt/GanttPage.tsx"]);
const ScheduleCreatePage = lazy(pages["./tools/schedule/ScheduleCreatePage.tsx"]);
const SchedulePollPage = lazy(pages["./tools/schedule/SchedulePollPage.tsx"]);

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

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<WorkspaceProvider><AppShell /></WorkspaceProvider>} errorElement={
    <main className="mx-auto max-w-md space-y-5 px-4 pt-16">
      <h1 className="site-title">页面加载失败</h1>
      <button className="workspace-primary" onClick={() => window.location.reload()}>重新加载</button>
    </main>
  }>
    <Route index element={<HomePage />} />
    <Route path="notes/:code" element={<HomePage />} />
    <Route path="submit" element={<SubmitNotePage />} />
    <Route path="works" element={<WorksPage />} />
    <Route path="guestbook" element={<Guestbook />} />
    <Route path="workspace" element={<WorkspacePage />}>
      <Route index element={<WorkspaceHome notes={<NoteList />} messages={<MessageInbox />} submissions={<SubmissionInbox />} />} />
      <Route path="notes" element={<Navigate to="/workspace" replace />} />
      <Route path="notes/:code" element={<NoteEditor />} />
      <Route path="draw/new" element={<DrawCreatePage />} />
      <Route path="schedule/new" element={<ScheduleCreatePage />} />
    </Route>
    <Route path="tools" element={<ToolsPage />} />
    <Route path="tools/draw" element={<DrawPage />} />
    <Route path="tools/draw/:code" element={<ProjectGate tool="draw"><DrawPage /></ProjectGate>} />
    <Route path="tools/schedule" element={<ScheduleCreatePage />} />
    <Route path="tools/schedule/:code" element={<ProjectGate tool="schedule"><SchedulePollPage /></ProjectGate>} />
    <Route path="tools/gantt" element={<GanttPage />} />
    <Route path="tools/gantt/local/:id" element={<GanttPage />} />
    <Route path="tools/gantt/:code" element={<ProjectGate tool="gantt"><GanttPage /></ProjectGate>} />
    <Route path="*" element={<NotFoundPage />} />
  </Route>,
));

export function App() {
  return <RouterProvider router={router} />;
}
