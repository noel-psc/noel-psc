import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { ChainedCommands, Editor } from "@tiptap/core";
import { AllSelection, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import {
  BetweenHorizontalStart, Bold, ChevronDown, Code, FileDown, FileUp, FileText, Heading2, Heading3, Highlighter, Image, Italic,
  KeyboardOff, Link2, List, ListChecks, ListOrdered, Minus, Pilcrow, Plus, Quote, Redo2, Sigma, SquareCode,
  SquareFunction, Strikethrough, Table2, TableColumnsSplit, TableRowsSplit, Trash2, Type, Underline, Undo2,
  type LucideIcon,
} from "lucide-react";
import { Modal } from "../components/Modal";
import { safeNoteLink } from "./document";
import { codeLanguages } from "./highlight";
import { changeHomeBreak, homeBreakPosition } from "./homeBreak";
import { ToolMenu, ToolPopover, useMobileBar, type Action } from "./EditorToolMenu";
import "./editor-tools.css";

interface EditorToolsProps {
  editor: Editor;
  onImage: () => void;
  onImport: () => void;
  onExport: () => void;
  onCommandMenuChange: (open: boolean) => void;
}

type MenuName = "插入" | "格式" | "表格操作" | "Markdown";
type Menu = { name: MenuName; trigger: HTMLElement } | { name: "/"; from: number; to: number; query: string };
type Dialog = "link" | "inlineMath" | "blockMath";

function selectedMath(editor: Editor): "inlineMath" | "blockMath" | null {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection)) return null;
  const name = selection.node.type.name;
  return name === "inlineMath" || name === "blockMath" ? name : null;
}

function toolState({ editor }: { editor: Editor }) {
  const { selection } = editor.state;
  const can = editor.can();
  return {
    editable: editor.isEditable, focused: editor.isFocused,
    text: !selection.empty && (selection instanceof TextSelection || selection instanceof AllSelection),
    math: selectedMath(editor), undo: can.undo(), redo: can.redo(),
    bold: editor.isActive("bold"), italic: editor.isActive("italic"), underline: editor.isActive("underline"),
    strike: editor.isActive("strike"), highlight: editor.isActive("highlight"), code: editor.isActive("code"),
    link: editor.isActive("link"), heading2: editor.isActive("heading", { level: 2 }),
    heading3: editor.isActive("heading", { level: 3 }), paragraph: editor.isActive("paragraph"),
    quote: editor.isActive("blockquote"), ordered: editor.isActive("orderedList"),
    bullet: editor.isActive("bulletList"), task: editor.isActive("taskList"), table: editor.isActive("table"),
    language: editor.isActive("codeBlock") ? String(editor.getAttributes("codeBlock").language ?? "") : null,
  };
}

function useToolMenu(editor: Editor) {
  const [menu, setMenu] = useState<Menu | null>(null);
  useLayoutEffect(() => {
    function update({ transaction }: { transaction: Transaction }) {
      if (!transaction.docChanged && !transaction.selectionSet) return;
      const { $from, empty } = editor.state.selection;
      const paragraph = $from.parent;
      const text = paragraph.firstChild?.text;
      if (!editor.isFocused || !empty || paragraph.type.name !== "paragraph" || paragraph.childCount !== 1 ||
          $from.parentOffset !== paragraph.content.size || !text?.startsWith("/")) {
        setMenu(null);
        return;
      }
      // A slash is literal document text until a command is chosen. Only typing in an empty
      // paragraph starts a search, so Esc, old drafts and moving the caret cannot reopen it.
      const from = $from.start();
      const started = transaction.docChanged && from <= transaction.before.content.size &&
        transaction.before.nodeAt(from - 1)?.content.size === 0;
      setMenu((prev) => started || (prev?.name === "/" && prev.from === from)
        ? { name: "/", from, to: $from.pos, query: text.slice(1).toLowerCase() } : null);
    }
    editor.on("transaction", update);
    return () => { editor.off("transaction", update); };
  }, [editor]);
  return [menu, setMenu] as const;
}

function ToolButton({ action: { label, icon: Icon, active, run }, text, disabled }: {
  action: Action;
  text?: boolean;
  disabled?: boolean;
}) {
  return <button type="button" title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={() => run()}>
    <Icon size={17} aria-hidden />{text && label}
  </button>;
}

export function EditorTools({ editor, onImage, onImport, onExport, onCommandMenuChange }: EditorToolsProps) {
  const state = useEditorState({ editor, selector: toolState });
  const [menu, setMenu] = useToolMenu(editor);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const id = useId();
  const focused = (state.focused || choosingLanguage) && state.editable && !dialog;
  useMobileBar(editor, bar);

  useLayoutEffect(() => {
    const dom = editor.view.dom;
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || editor.view.composing || !editor.isEditable) return;
      const math = selectedMath(editor);
      if (event.key === "Enter" && math && !event.shiftKey && !event.ctrlKey && !event.metaKey) setDialog(math);
      else if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !editor.isActive("codeBlock")) setDialog("link");
      else return;
      setMenu(null);
      event.preventDefault();
      event.stopPropagation();
    }
    dom.addEventListener("keydown", shortcut, true);
    return () => dom.removeEventListener("keydown", shortcut, true);
  }, [editor, setMenu]);

  function command(label: string, icon: LucideIcon, apply: (chain: ChainedCommands) => ChainedCommands,
    active?: boolean, keywords?: string): Action {
    return { label, icon, active, keywords, run(slash) {
      setMenu(null);
      const chain = editor.chain().focus();
      if (slash) chain.deleteRange(slash);
      apply(chain).run();
    } };
  }
  function open(label: string, icon: LucideIcon, callback: () => void, keywords?: string, active?: boolean): Action {
    return { label, icon, active, keywords, run(slash) {
      setMenu(null);
      if (slash) editor.commands.deleteRange(slash);
      callback();
    } };
  }

  const link = open(state.link ? "编辑链接" : "链接", Link2, () => setDialog("link"), "link url", state.link);
  const marks = [
    command("粗体", Bold, c => c.toggleBold(), state.bold, "加粗 bold"),
    command("斜体", Italic, c => c.toggleItalic(), state.italic, "italic"),
    command("下划线", Underline, c => c.toggleUnderline(), state.underline, "underline"),
    command("删除线", Strikethrough, c => c.toggleStrike(), state.strike, "strike"),
    command("高亮", Highlighter, c => c.toggleHighlight(), state.highlight, "highlight"),
    command("行内代码", Code, c => c.toggleCode(), state.code, "inline code"),
    link,
  ];
  const blocks = [
    command("正文", Pilcrow, c => c.clearNodes(), state.paragraph && !state.quote && !state.ordered && !state.bullet && !state.task, "paragraph p"),
    command("二级标题", Heading2, c => c.toggleHeading({ level: 2 }), state.heading2, "h2 heading 2"),
    command("三级标题", Heading3, c => c.toggleHeading({ level: 3 }), state.heading3, "h3 heading 3"),
    command("引用", Quote, c => c.toggleBlockquote(), state.quote, "blockquote quote"),
    command("编号列表", ListOrdered, c => c.toggleOrderedList(), state.ordered, "有序列表 ordered list"),
    command("无序列表", List, c => c.toggleBulletList(), state.bullet, "bullet list"),
    command("任务清单", ListChecks, c => c.toggleTaskList(), state.task, "待办 checklist todo task list"),
  ];
  const insert = [
    open("图片", Image, onImage, "image photo"),
    command("表格", Table2, c => c.insertTable(), state.table, "table"),
    command("代码块", SquareCode, c => c.toggleCodeBlock(), state.language !== null, "code block"),
    ...(state.language === null ? [open("行内公式", SquareFunction, () => setDialog("inlineMath"), "inline math latex")] : []),
    open("独立公式", Sigma, () => setDialog("blockMath"), "块级公式 block math latex"),
    command("分割线", Minus, c => c.setHorizontalRule(), undefined, "hr divider"),
    command("首页分界", BetweenHorizontalStart, c => c.command(changeHomeBreak(false)), undefined, "首页节选 继续阅读 home break excerpt"),
  ];
  if ((menu?.name === "插入" || menu?.name === "/") && homeBreakPosition(editor.state.doc) !== null) {
    insert.push(command("移除首页分界", Trash2, c => c.command(changeHomeBreak(true)), undefined, "自动节选 remove home break"));
  }
  const table = [
    command("在上方插入行", TableRowsSplit, c => c.addRowBefore()),
    command("在下方插入行", TableRowsSplit, c => c.addRowAfter()),
    command("删除行", Minus, c => c.deleteRow()),
    command("在左侧插入列", TableColumnsSplit, c => c.addColumnBefore()),
    command("在右侧插入列", TableColumnsSplit, c => c.addColumnAfter()),
    command("删除列", Minus, c => c.deleteColumn()),
    command("删除表格", Trash2, c => c.deleteTable()),
  ];
  function options(menu: Menu) {
    switch (menu.name) {
      case "插入": return state.language === null ? [...insert, link] : insert;
      case "格式": return state.language !== null ? blocks : [...blocks, ...marks];
      case "表格操作": return table;
      case "Markdown": return [open("导入 Markdown", FileUp, onImport), open("导出 Markdown", FileDown, onExport)];
      case "/": return [...blocks.slice(1), ...insert, ...marks, blocks[0]].filter(action =>
        action.label.includes(menu.query) || action.keywords?.includes(menu.query));
    }
  }
  function trigger(name: MenuName, Icon: LucideIcon) {
    const expanded = menu?.name === name;
    return <button type="button" title={name === "插入" ? "空段输入 / 搜索插入项" : name}
      aria-label={name} aria-haspopup="menu" aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} onClick={(event) => {
        if (!editor.isFocused) event.currentTarget.focus({ preventScroll: true });
        setMenu(expanded ? null : { name, trigger: event.currentTarget });
      }}>
      <Icon size={17} aria-hidden /><span>{name}</span>
      {name === "插入" ? <kbd aria-hidden>/</kbd> : <ChevronDown size={13} aria-hidden />}
    </button>;
  }

  const actions = menu && options(menu);
  const searching = menu?.name === "/" && !!actions?.length;
  useLayoutEffect(() => {
    if (!searching) return;
    onCommandMenuChange(true);
    return () => onCommandMenuChange(false);
  }, [searching, onCommandMenuChange]);
  const inCode = state.language !== null;
  const bubble = focused && !menu && !inCode && (state.text || state.link);
  const math = state.math;
  return <fieldset className="note-tools" disabled={!state.editable} onMouseDown={(event) => {
    if ((event.target as Element).closest("button") && !(event.target as Element).closest("dialog")) event.preventDefault();
  }}>
    <div ref={bar} className="note-tool-bar" role="group" aria-label="写作工具" data-focused={focused || undefined}>
      <div className="note-tool-scroll">
        {trigger("插入", Plus)}
        {state.table && trigger("表格操作", Table2)}
        {math && <ToolButton text action={open(math === "inlineMath" ? "编辑行内公式" : "编辑独立公式",
          Sigma, () => setDialog(math))} />}
        {state.language !== null && <select aria-label="代码语言" value={state.language}
          onFocus={() => setChoosingLanguage(true)} onBlur={() => setChoosingLanguage(false)}
          onChange={(event) => editor.chain().focus().updateAttributes("codeBlock", { language: event.target.value || null }).run()}>
          <option value="">自动识别</option>
          {state.language && !codeLanguages.includes(state.language) && <option>{state.language}</option>}
          {codeLanguages.map(language => <option key={language}>{language}</option>)}
        </select>}
        {trigger("格式", Type)}
        {focused && !inCode && <div className="note-tool-quick">
          {marks.map(action => <ToolButton key={action.label} action={action} />)}
        </div>}
        <span className="note-tool-spacer" />
        <ToolButton action={command("撤销", Undo2, c => c.undo())} disabled={!state.undo} />
        <ToolButton action={command("重做", Redo2, c => c.redo())} disabled={!state.redo} />
        {trigger("Markdown", FileText)}
      </div>
      {focused && <button type="button" aria-label="收起键盘" className="note-tool-dismiss" onClick={() => {
        setChoosingLanguage(false);
        editor.commands.blur();
      }}><KeyboardOff size={18} aria-hidden /></button>}
    </div>
    {bubble && <ToolPopover editor={editor} bar={bar} selection>
      <div role="group" aria-label="文字格式">
        {state.text ? marks.map(action => <ToolButton key={action.label} action={action} />) : <ToolButton text action={link} />}
      </div>
    </ToolPopover>}
    {menu && actions?.length ? <ToolMenu key={menu.name === "/" ? menu.query : menu.name} editor={editor} bar={bar}
      trigger={menu.name === "/" ? undefined : menu.trigger} id={id} label={menu.name === "/" ? "插入命令" : menu.name}
      slash={menu.name === "/" ? menu : undefined} actions={actions} close={() => setMenu(null)} /> : null}
    {dialog && <ToolDialog editor={editor} kind={dialog} close={() => {
      setDialog(null);
      editor.commands.focus();
    }} />}
  </fieldset>;
}

function ToolDialog({ editor, kind, close }: { editor: Editor; kind: Dialog; close: () => void }) {
  const { selection, doc } = editor.state;
  const link = kind === "link";
  const editing = link ? editor.isActive("link") : selectedMath(editor) === kind;
  const [value, setValue] = useState<string>(() => {
    if (link) return editing ? editor.getAttributes("link").href : "";
    if (editing && selection instanceof NodeSelection) return selection.node.attrs.latex;
    return doc.textBetween(selection.from, selection.to, "\n");
  });
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const field = useId();
  useLayoutEffect(() => { document.getElementById(field)?.focus(); }, [field]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const content = value.trim();
    if (link && !safeNoteLink(content)) {
      setError("请输入以 https://、http:// 或 mailto: 开头的有效地址。");
      return;
    }
    if (!content) { setError("请输入公式。"); return; }
    const chain = editor.chain();
    if (link && !editing && selection.empty) {
      chain.insertContent({ type: "text", text: text.trim() || content, marks: [{ type: "link", attrs: { href: content } }] });
    } else if (link) {
      if (editing) chain.extendMarkRange("link");
      chain.setLink({ href: content });
    } else if (editing) {
      if (kind === "inlineMath") chain.updateInlineMath({ latex: content });
      else chain.updateBlockMath({ latex: content });
    } else {
      chain.insertContent({ type: kind, attrs: { latex: content } });
    }
    if (chain.run()) close();
    else setError("此处无法应用，请换一处重试。");
  }
  const name = link ? "链接" : kind === "inlineMath" ? "行内公式" : "独立公式";
  return <Modal title={`${editing ? "编辑" : "插入"}${name}`} onClose={close}>
    <form className="note-tool-form" onSubmit={submit} onKeyDown={(event) => event.stopPropagation()}>
      <label htmlFor={field}>{link ? "链接地址" : "LaTeX 公式"}</label>
      {link ? <input id={field} type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://"
        value={value} onChange={event => { setValue(event.target.value); setError(""); }} />
        : <textarea id={field} rows={4} spellCheck={false} value={value}
          onChange={event => { setValue(event.target.value); setError(""); }} />}
      {link && !editing && selection.empty && <label>显示文字（选填）
        <input type="text" value={text} onChange={event => setText(event.target.value)} />
      </label>}
      {error && <p role="alert" className="workspace-error">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {editing && link && <button type="button" className="site-control mr-auto px-2" onClick={() => {
          editor.chain().extendMarkRange("link").unsetLink().run();
          close();
        }}>取消链接</button>}
        <button type="button" className="site-control px-3" onClick={close}>取消</button>
        <button type="submit" className="workspace-primary">确定</button>
      </div>
    </form>
  </Modal>;
}
