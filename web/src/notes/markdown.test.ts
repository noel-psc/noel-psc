import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { literalDocument } from "./document";
import { makeExtensions } from "./extensions";
import { looksLikeMarkdown, parseMarkdown, toMarkdown } from "./markdown";

const editors: Editor[] = [];
const src = "/api/v1/note-images/a1b2c3d4e5f6g7h8i9j0k1l2";

function editorFor(content: JSONContent = literalDocument("待保存的原文")) {
  const editor = new Editor({ element: null, extensions: makeExtensions(), content });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors.length = 0;
});

function roundTrip(source: string) {
  const editor = editorFor();
  const parsed = parseMarkdown(editor, source);
  const doc = editor.schema.nodeFromJSON(parsed);
  doc.check();
  const exported = toMarkdown(editorFor(parsed));
  const restored = editor.schema.nodeFromJSON(parseMarkdown(editor, exported));
  restored.check();
  expect(restored.toJSON()).toEqual(doc.toJSON());
  return doc;
}

describe("Markdown paste detection", () => {
  it("leaves prose, HTML examples, prices and identifiers alone", () => {
    for (const text of ["傍晚六点\n去散步。", "写下 <strong>原样</strong>。", "#话题", "room_id_1", "2 * 3 * 4", "商品从 $2 到 $8", "https://example.test"]) {
      expect(looksLikeMarkdown(text), text).toBe(false);
    }
  });

  it("recognizes block and inline notation even inside a longer paste", () => {
    for (const text of ["# 标题", "> 引用", "- [x] 练习", "1. 第一步", "~~~ts\nx\n~~~", "甲 | 乙\n--- | ---", "**醒目**", "*斜体*", "~~旧字~~", "`代码`", "==高亮==", "<u>下划线</u>", "$x^2$", "[来源](https://example.test)"]) {
      expect(looksLikeMarkdown(`上文\n${text}`), text).toBe(true);
    }
  });
});

describe("note Markdown", () => {
  it("keeps both sides of a home break without exporting it as a rule or an empty paragraph", () => {
    const editor = editorFor({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "渡口", marks: [{ type: "bold" }] }] },
      { type: "homeBreak" },
      { type: "paragraph", content: [{ type: "text", text: "夜雾散了。" }] },
    ] });
    expect(toMarkdown(editor)).toBe("**渡口**\n\n夜雾散了。");
  });

  it("imports body headings without replacing the current document or selection", () => {
    const editor = editorFor();
    const before = editor.state;
    const doc = parseMarkdown(editor, "\uFEFF# 第一节\r\n\r\n#### 小节\r\n\r\n> # 引用标题\r\n\r\n附录\r\n====");
    expect(doc.content).toMatchObject([
      { type: "heading", attrs: { level: 2 }, content: [{ text: "第一节" }] },
      { type: "heading", attrs: { level: 3 }, content: [{ text: "小节" }] },
      { type: "blockquote", content: [{ type: "heading", attrs: { level: 2 } }] },
      { type: "heading", attrs: { level: 2 }, content: [{ text: "附录" }] },
    ]);
    expect(toMarkdown(editor)).toBe("待保存的原文");
    expect(editor.state).toBe(before);
  });

  it("round-trips common marks, equations and explicit line breaks", () => {
    const doc = roundTrip("**粗体** *斜体* <u>下划线</u> ~~删去~~ ==重点== `x < y` [链接](https://example.test)\n公式 $x^2$\n\n$$\n\\frac{1}{2}\n$$");
    const inline = doc.firstChild!.toJSON().content;
    expect(inline.filter((node: JSONContent) => node.marks).map((node: JSONContent) => node.marks![0].type))
      .toEqual(["bold", "italic", "underline", "strike", "highlight", "code", "link"]);
    expect(inline).toContainEqual({ type: "hardBreak" });
    expect(inline).toContainEqual({ type: "inlineMath", attrs: { latex: "x^2" } });
    expect(doc.lastChild!.attrs.latex).toBe("\\frac{1}{2}");
  });

  it("round-trips quotes, lists, task state, dividers and tables", () => {
    const doc = roundTrip("> 一句话\n\n- 雨\n- 雪\n\n3. 春\n4. 秋\n\n- [x] 读书\n- [ ] 写作\n\n---\n\n| 地点 | 时间 |\n| --- | --- |\n| 小亭 | **傍晚** |");
    expect(doc.toJSON().content.map((node: JSONContent) => node.type)).toEqual([
      "blockquote", "bulletList", "orderedList", "taskList", "horizontalRule", "table",
    ]);
    expect(doc.child(2).attrs.start).toBe(3);
    expect(doc.child(3).firstChild!.attrs.checked).toBe(true);
    expect(doc.child(3).lastChild!.attrs.checked).toBe(false);
    expect(doc.lastChild!.lastChild!.textContent).toBe("小亭傍晚");
  });

  it("preserves literal code including embedded fences, headings and image syntax", () => {
    const code = "# 保持原样\n```\n![外图](https://example.test/image)\n<u>$x$</u>";
    const doc = roundTrip(`  ~~~md linenos\n${code}\n  ~~~`);
    expect(doc.firstChild!.type.name).toBe("codeBlock");
    expect(doc.firstChild!.attrs.language).toBe("md");
    expect(doc.firstChild!.textContent).toBe(code);
  });

  it("keeps HTML literal, drops unsafe link marks and retains useful external image links", () => {
    const editor = editorFor();
    const tag = '<img src="https://example.test/tracker" onerror="alert(1)">';
    const script = "<script>alert(1)</script>";
    const result = parseMarkdown(editor, `${tag}\n\n${script}\n\n[字面](javascript:alert(1))\n\n![星空](https://example.test/star.png)\n\n![示意][id]\n\n[id]: https://example.test/other`);
    const doc = editor.schema.nodeFromJSON(result);
    doc.check();
    expect(doc.child(0).toJSON().content).toEqual([{ type: "text", text: tag }]);
    expect(doc.child(1).textContent).toBe(script);
    expect(doc.child(2).toJSON().content).toEqual([{ type: "text", text: "字面" }]);
    expect(doc.child(3).firstChild!.marks[0].attrs.href).toBe("https://example.test/star.png");
    expect(doc.child(3).textContent).toBe("星空");
    expect(doc.child(4).firstChild!.marks[0].attrs.href).toBe("https://example.test/other");
    expect(toMarkdown(editorFor(result))).not.toContain("![");
  });

  it("only emits exact local image sources and keeps text around a resized image", () => {
    const doc = roundTrip(`之前\n![小\\]桥](${src} "半夏\\"夜"){width=65%}\n之后\n\n![私图](${src}?query)\n\n![像素](data:image/gif;base64,R0lGODlh)`);
    expect(doc.toJSON().content).toMatchObject([
      { type: "paragraph", content: [{ text: "之前" }] },
      { type: "image", attrs: { src, alt: "小]桥", title: '半夏"夜', width: 65 } },
      { type: "paragraph", content: [{ text: "之后" }] },
      { type: "paragraph", content: [{ text: "私图" }] },
      { type: "paragraph", content: [{ text: "像素" }] },
    ]);
  });

  it("exports a literal heading as body text and avoids reinterpreting markup in code", () => {
    const editor = editorFor(literalDocument("# 字面标题\n**普通星号**\n<strong>标签</strong>\n$x$ ==高亮示例=="));
    const exported = toMarkdown(editor);
    expect(exported.startsWith("# ")).toBe(false);
    expect(editor.schema.nodeFromJSON(parseMarkdown(editor, exported)).eq(editor.state.doc)).toBe(true);
    expect(roundTrip("**`abc`**").firstChild!.firstChild!.marks.map((mark) => mark.type.name)).toEqual(["code"]);
  });
});
