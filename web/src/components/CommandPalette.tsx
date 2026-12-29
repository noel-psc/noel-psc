import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarClock,
  ChartGantt,
  ClipboardList,
  Dices,
  FileText,
  FolderOpen,
  LayoutGrid,
  LockKeyhole,
  MessageSquare,
  Moon,
  NotebookPen,
  PenLine,
  RotateCcw,
  Search,
  Sun,
} from "lucide-react";
import { useWorkspace } from "../access/WorkspaceSession";
import { notesApi, type NoteFeed } from "../lib/api";
import { PALETTE_PRESETS, type PaletteState } from "../lib/palette";
import type { ThemeMode } from "../lib/storage";
import { useToast } from "./ToastContext";
import "./CommandPalette.css";

interface CommandItem {
  id: string;
  group: "前往页面" | "小记文章" | "工作台" | "外观设置";
  label: string;
  detail?: string;
  keywords: string;
  icon: ReactNode;
  to?: string;
  run?: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  palette: PaletteState | null;
  setPalette: (palette: PaletteState) => void;
  resetPalette: () => void;
  onRequestLock?: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  theme,
  setTheme,
  palette,
  setPalette,
  resetPalette,
  onRequestLock,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { status } = useWorkspace();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const navigatedRef = useRef(false);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [feed, setFeed] = useState<NoteFeed | null>(null);

  // Revalidate with the server on each opening. A withdrawn article must not
  // live in the command palette for the entire browser session.
  if (!open && feed) setFeed(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    notesApi.feed().then(
      (data) => { if (active) setFeed(data); },
      () => { if (active) setFeed(null); },
    );
    return () => { active = false; };
  }, [open]);

  // Global Cmd/Ctrl + K shortcut (safe during IME composition and inside Tiptap prose editor).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        const target = event.target as HTMLElement | null;
        if (!open && target?.closest?.(".ProseMirror, .note-editor")) return;
        event.preventDefault();
        if (open) {
          setQuery("");
          setActiveIndex(0);
          onOpenChange(false);
        } else {
          onOpenChange(true);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      navigatedRef.current = false;
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!dialog.open) dialog.showModal();
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
      const target = previousFocus.current;
      previousFocus.current = null;
      if (!navigatedRef.current && target?.isConnected) target.focus();
      navigatedRef.current = false;
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = [
      { id: "go-home", group: "前往页面", label: "小记", detail: "首页", keywords: "notes blog home 首页 随笔 博客", icon: <BookOpen size={17} aria-hidden />, to: "/" },
      { id: "go-submit", group: "前往页面", label: "向小记投稿", detail: "/submit", keywords: "submit contribute 投稿 名言 文章", icon: <PenLine size={17} aria-hidden />, to: "/submit" },
      { id: "go-works", group: "前往页面", label: "作品", detail: "/works", keywords: "works projects github 作品 项目", icon: <FolderOpen size={17} aria-hidden />, to: "/works" },
      { id: "go-tools", group: "前往页面", label: "工具箱", detail: "/tools", keywords: "tools 工具 协作", icon: <LayoutGrid size={17} aria-hidden />, to: "/tools" },
      { id: "go-draw", group: "前往页面", label: "团队抽签", detail: "工具", keywords: "draw random 点名 分组 抽签 排序", icon: <Dices size={17} aria-hidden />, to: "/tools/draw" },
      { id: "go-schedule", group: "前往页面", label: "约时间", detail: "工具", keywords: "schedule poll calendar 日历 约时间 会议", icon: <CalendarClock size={17} aria-hidden />, to: "/tools/schedule" },
      { id: "go-gantt", group: "前往页面", label: "项目进度", detail: "工具", keywords: "gantt 甘特图 排期 进度", icon: <ChartGantt size={17} aria-hidden />, to: "/tools/gantt" },
      { id: "go-guestbook", group: "前往页面", label: "留言板", detail: "/guestbook", keywords: "guestbook message 留言", icon: <MessageSquare size={17} aria-hidden />, to: "/guestbook" },
      { id: "go-workspace", group: "前往页面", label: "工作台", detail: "/workspace", keywords: "workspace owner admin 工作台 写作 审核", icon: <BriefcaseBusiness size={17} aria-hidden />, to: "/workspace" },
    ];

    const articles: CommandItem[] = [];
    const featured = feed?.featured;
    if (featured) {
      articles.push({
        id: `note-${featured.code}`,
        group: "小记文章",
        label: featured.title || featured.body.trim().split("\n", 1)[0].slice(0, 40) || "无题小记",
        detail: featured.author || featured.publishedAt.slice(0, 10),
        keywords: `note article 小记 文章 ${featured.title} ${featured.author ?? ""} ${featured.body.slice(0, 80)}`,
        icon: <FileText size={17} aria-hidden />,
        to: `/notes/${featured.code}`,
      });
    }
    if (feed) {
      for (const item of feed.archive) {
        articles.push({
          id: `note-${item.code}`,
          group: "小记文章",
          label: item.label || "无题小记",
          detail: item.author || item.publishedAt.slice(0, 10),
          keywords: `note article 小记 文章 ${item.label} ${item.author ?? ""}`,
          icon: <FileText size={17} aria-hidden />,
          to: `/notes/${item.code}`,
        });
      }
    }

    const workspaceActions: CommandItem[] = status?.unlocked
      ? [
          { id: "ws-new-note", group: "工作台", label: "写新小记", detail: "工作台", keywords: "new note draft 写 写作 新建 草稿", icon: <NotebookPen size={17} aria-hidden />, to: "/workspace/notes/new" },
          { id: "ws-surveys", group: "工作台", label: "问卷", detail: "工作台", keywords: "survey feedback 反馈 调查 问卷", icon: <ClipboardList size={17} aria-hidden />, to: "/tools/survey" },
          { id: "ws-messages", group: "工作台", label: "审核读者留言", detail: "工作台", keywords: "messages inbox 留言 审核", icon: <MessageSquare size={17} aria-hidden />, to: "/workspace?tab=messages" },
          { id: "ws-submissions", group: "工作台", label: "审核读者投稿", detail: "工作台", keywords: "submissions inbox 投稿 审核", icon: <PenLine size={17} aria-hidden />, to: "/workspace?tab=submissions" },
          ...(onRequestLock
            ? [{
                id: "ws-lock",
                group: "工作台" as const,
                label: "锁定工作台",
                detail: "退出",
                keywords: "lock logout 锁定 退出",
                icon: <LockKeyhole size={17} aria-hidden />,
                run: () => {
                  onOpenChange(false);
                  onRequestLock();
                },
              }]
            : []),
        ]
      : [];

    const appearances: CommandItem[] = [
      {
        id: "mode-light",
        group: "外观设置",
        label: "切换为白昼模式",
        detail: theme === "light" ? "当前" : undefined,
        keywords: "light day 白昼 亮色 浅色 主题",
        icon: <Sun size={17} aria-hidden />,
        run: () => {
          setTheme("light");
          onOpenChange(false);
          notify("已切换为白昼模式");
        },
      },
      {
        id: "mode-dark",
        group: "外观设置",
        label: "切换为夜幕模式",
        detail: theme === "dark" ? "当前" : undefined,
        keywords: "dark night 夜幕 暗色 深色 主题",
        icon: <Moon size={17} aria-hidden />,
        run: () => {
          setTheme("dark");
          onOpenChange(false);
          notify("已切换为夜幕模式");
        },
      },
    ];

    // Survey editing has its own light/dark preference, not a site accent.
    if (palette) {
      for (const preset of PALETTE_PRESETS) appearances.push({
        id: `palette-${preset.id}`,
        group: "外观设置",
        label: `配色：${preset.label}`,
        detail: palette.id === preset.id ? "当前" : undefined,
        keywords: `palette color theme 配色 主题 ${preset.label} ${preset.id}`,
        icon: <span className="cmd-swatch" style={{ backgroundColor: preset.swatches[theme][1] }} aria-hidden />,
        run: () => {
          setPalette({ id: preset.id });
          onOpenChange(false);
          notify(`已切换配色为「${preset.label}」`);
        },
      });
    }

    if (palette && palette.id !== "paper") {
      appearances.push({
        id: "palette-reset",
        group: "外观设置",
        label: "恢复默认配色",
        detail: "纸墨砖橙",
        keywords: "reset default 恢复 默认",
        icon: <RotateCcw size={17} aria-hidden />,
        run: () => {
          resetPalette();
          onOpenChange(false);
          notify("已恢复默认配色");
        },
      });
    }

    return [...pages, ...workspaceActions, ...articles, ...appearances];
  }, [feed, notify, onOpenChange, onRequestLock, palette, resetPalette, setPalette, setTheme, status?.unlocked, theme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Keep default palette concise: show top 5 articles alongside pages/appearance.
      let noteCount = 0;
      return commands.filter((item) => {
        if (item.group !== "小记文章") return true;
        return ++noteCount <= 5;
      });
    }
    return commands.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        (item.detail?.toLowerCase().includes(q) ?? false),
    );
  }, [commands, query]);

  const safeActive = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : -1;

  useEffect(() => {
    if (!open || safeActive < 0) return;
    const item = filtered[safeActive];
    document.getElementById(`${listId}-${item.id}`)?.scrollIntoView({ block: "nearest" });
  }, [filtered, listId, open, safeActive]);

  function close() {
    setQuery("");
    setActiveIndex(0);
    onOpenChange(false);
  }

  function runItem(item: CommandItem) {
    setQuery("");
    setActiveIndex(0);
    if (item.to) {
      navigatedRef.current = true;
      onOpenChange(false);
      void navigate(item.to);
    } else {
      item.run?.();
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((safeActive + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((safeActive - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(filtered.length - 1);
    } else if (event.key === "Enter" && safeActive >= 0) {
      event.preventDefault();
      runItem(filtered[safeActive]);
    }
  }

  const groups: CommandItem["group"][] = ["前往页面", "工作台", "小记文章", "外观设置"];
  const renderGroup = (title: CommandItem["group"]) => {
    const items = filtered.filter((item) => item.group === title);
    if (items.length === 0) return null;
    return (
      <div key={title} role="group" aria-label={title}>
        <div className="cmd-group-title">{title}</div>
        {items.map((item) => {
          const idx = filtered.indexOf(item);
          const active = idx === safeActive;
          return (
            <button
              key={item.id}
              id={`${listId}-${item.id}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={active}
              data-active={active || undefined}
              className="cmd-item"
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => runItem(item)}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.detail && <span className="cmd-item-detail">{item.detail}</span>}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="快捷命令"
      className="cmd-dialog"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
    >
      <div className="cmd-header">
        <Search size={18} aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={safeActive >= 0 ? `${listId}-${filtered[safeActive].id}` : undefined}
          aria-label="搜索页面、小记或命令"
          placeholder="搜索页面、小记或命令"
          className="cmd-input"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
        />
        <span className="cmd-esc" aria-hidden>Esc</span>
      </div>
      <div id={listId} role="listbox" aria-label="快捷命令列表" className="cmd-list">
        {filtered.length === 0 ? (
          <p className="cmd-empty">没有找到匹配的命令。</p>
        ) : (
          groups.map(renderGroup)
        )}
      </div>
      <div className="cmd-footer" aria-hidden>
        <span><kbd>↑</kbd> <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 执行</span>
        <span><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></span>
      </div>
    </dialog>
  );
}
