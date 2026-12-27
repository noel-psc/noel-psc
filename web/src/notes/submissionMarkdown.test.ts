import { describe, expect, it } from "vitest";
import { parseSubmissionMarkdown } from "./submissionMarkdown";

describe("parseSubmissionMarkdown", () => {
  it("preserves single newlines as hard breaks for short quotes", () => {
    const doc = parseSubmissionMarkdown("风起于青萍之末，\n浪成于微澜之间。");
    expect(doc.content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "风起于青萍之末，" },
          { type: "hardBreak" },
          { type: "text", text: "浪成于微澜之间。" },
        ],
      },
    ]);
  });

  it("parses supported block and inline syntax", () => {
    const doc = parseSubmissionMarkdown([
      "# 标题",
      "",
      "> 引用",
      "",
      "**粗体** *斜体* ~~删除~~ `code` foo_bar_baz [官网](https://example.com)",
      "",
      "- 甲",
      "- 乙",
      "",
      "3. 丙",
      "",
      "---",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n"));

    expect(doc.content.map((n) => n.type)).toEqual([
      "heading",
      "blockquote",
      "paragraph",
      "bulletList",
      "orderedList",
      "horizontalRule",
      "codeBlock",
    ]);
    expect(doc.content[0].attrs).toEqual({ level: 2 });
    expect(doc.content[4].attrs).toEqual({ start: 3 });
    expect(doc.content[6].attrs).toEqual({ language: "ts" });
  });

  it("keeps raw HTML, image syntax, and unsafe links as literal text", () => {
    const doc = parseSubmissionMarkdown(
      `<script>alert(1)</script> ![图](https://evil.test/x.png) [坏](javascript:alert(1))`,
    );
    const items = doc.content[0].content ?? [];
    expect(items.some((n) => n.type === "image")).toBe(false);
    expect(items.some((n) => n.marks?.some((m) => m.type === "link"))).toBe(false);
    expect(items.map((n) => n.text ?? "").join("")).toContain("<script>alert(1)</script>");
  });
});
