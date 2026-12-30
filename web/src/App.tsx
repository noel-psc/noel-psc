import { lazy, type ComponentType } from "react";
import { createBrowserRouter, createRoutesFromElements, Link, Navigate, Route } from "react-router";
import { RouterProvider } from "react-router/dom";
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
const SurveyPage = lazy(pages["./tools/survey/SurveyPage.tsx"]);
const SurveyListPage = lazy(pages["./tools/survey/SurveyListPage.tsx"]);
const ScheduleCreatePage = lazy(pages["./tools/schedule/ScheduleCreatePage.tsx"]);
const SchedulePollPage = lazy(pages["./tools/schedule/SchedulePollPage.tsx"]);

function NotFoundPage() {
  return (
    <section className="journal-page py-8">
      <title>页面不存在 · Noel</title>
      <div className="space-y-4 border-y border-[var(--border-subtle)] py-12 text-center">
        <p className="font-mono text-sm font-semibold tracking-widest text-[var(--primary)]">404</p>
        <h1 className="site-title">页面不存在</h1>
        <p className="text-sm text-[var(--ink-muted)]">这个地址可能已经移动，或链接输入有误。</p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link to="/" className="workspace-primary">返回首页</Link>
          <Link to="/tools" className="site-btn-secondary">打开工具箱</Link>
        </div>
      </div>
    </section>
  );
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<WorkspaceProvider><AppShell /></WorkspaceProvider>} errorElement={
    <main className="mx-auto max-w-md space-y-5 px-6 pt-20 text-center">
      <title>页面加载失败 · Noel</title>
      <h1 className="site-title">页面加载失败</h1>
      <p className="text-sm text-[var(--ink-muted)]">发生了意外错误，请刷新重试或返回首页。</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button className="workspace-primary" onClick={() => window.location.reload()}>重新加载</button>
        <a href="/" className="site-btn-secondary">返回首页</a>
      </div>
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
    <Route path="tools/survey" element={<WorkspacePage />}>
      <Route index element={<SurveyListPage />} />
      <Route path=":code" element={<SurveyPage />} />
    </Route>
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
