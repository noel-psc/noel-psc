package notes

import (
	"encoding/json/v2"
	"strings"
	"testing"
)

func TestParseSubmissionMarkdownQuoteWithLineBreaks(t *testing.T) {
	raw, plain, err := parseSubmissionMarkdown("风起于青萍之末，\n浪成于微澜之间。")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(plain, "风起于青萍之末，\n浪成于微澜之间。") {
		t.Fatalf("expected preserved newline in plain text, got %q", plain)
	}
	var doc mdDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Content) != 1 || doc.Content[0].Type != "paragraph" {
		t.Fatalf("expected single paragraph, got %#v", doc.Content)
	}
	if len(doc.Content[0].Content) != 3 || doc.Content[0].Content[1].Type != "hardBreak" {
		t.Fatalf("expected hardBreak between lines, got %#v", doc.Content[0].Content)
	}
}

func TestParseSubmissionMarkdownBlocksAndInline(t *testing.T) {
	src := strings.Join([]string{
		"# 大标题",
		"",
		"### 小标题",
		"",
		"> 一句引用",
		"",
		"包含 **粗体**、*斜体*、~~删除~~、`code`、foo_bar_baz、[官网](https://example.com) 与 ***强调***。",
		"",
		"- 甲",
		"- 乙",
		"",
		"3. 丙",
		"4. 丁",
		"",
		"---",
		"",
		"```go",
		"fmt.Println(1)",
		"```",
	}, "\n")

	raw, _, err := parseSubmissionMarkdown(src)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// Must pass strict readDocument validation.
	if _, images, err := readDocument(raw); err != nil || len(images) != 0 {
		t.Fatalf("readDocument failed: err=%v images=%v", err, images)
	}
	var doc mdDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	wantTypes := []string{"heading", "heading", "blockquote", "paragraph", "bulletList", "orderedList", "horizontalRule", "codeBlock"}
	if len(doc.Content) != len(wantTypes) {
		t.Fatalf("got %d blocks (%#v), want %d", len(doc.Content), doc.Content, len(wantTypes))
	}
	for i, wt := range wantTypes {
		if doc.Content[i].Type != wt {
			t.Fatalf("block %d: got %q, want %q", i, doc.Content[i].Type, wt)
		}
	}
	if doc.Content[0].Attrs["level"] != float64(2) || doc.Content[1].Attrs["level"] != float64(3) {
		t.Fatalf("unexpected heading levels: %#v / %#v", doc.Content[0].Attrs, doc.Content[1].Attrs)
	}
	if doc.Content[5].Attrs["start"] != float64(3) {
		t.Fatalf("expected ordered list start=3, got %#v", doc.Content[5].Attrs)
	}
	if doc.Content[7].Attrs["language"] != "go" {
		t.Fatalf("expected codeBlock language=go, got %#v", doc.Content[7].Attrs)
	}
}

func TestParseSubmissionMarkdownNeutralizesHTMLImagesAndUnsafeLinks(t *testing.T) {
	src := `<script>alert(1)</script> ![图](https://evil.test/x.png) [坏](javascript:alert(1))`
	raw, plain, err := parseSubmissionMarkdown(src)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, images, err := readDocument(raw); err != nil || len(images) != 0 {
		t.Fatalf("expected zero images and valid doc, got err=%v images=%v", err, images)
	}
	if !strings.Contains(plain, "<script>alert(1)</script>") {
		t.Fatalf("raw HTML should remain literal text, got %q", plain)
	}
	var doc mdDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	for _, n := range doc.Content[0].Content {
		if n.Type == "image" {
			t.Fatalf("must not emit image node: %#v", n)
		}
		for _, m := range n.Marks {
			if m.Type == "link" {
				t.Fatalf("must not emit unsafe link mark: %#v", m)
			}
		}
	}
}

func TestParseSubmissionMarkdownCapsBlockquoteDepth(t *testing.T) {
	src := strings.Repeat("> ", 20) + "深层引用"
	raw, plain, err := parseSubmissionMarkdown(src)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, _, err := readDocument(raw); err != nil {
		t.Fatalf("deep blockquote failed validation: %v", err)
	}
	if !strings.Contains(plain, "深层引用") {
		t.Fatalf("lost content in deep blockquote: %q", plain)
	}
}
