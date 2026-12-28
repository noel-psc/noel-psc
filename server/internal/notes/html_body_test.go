package notes

import (
	"strings"
	"testing"
)

func TestBodyHTMLLiteralParagraphs(t *testing.T) {
	p := Publication{
		Title: "标题由页面输出",
		Body:  "  **原文**\t\r\n[链接](javascript:alert(1))\r\n \t\r\n\n<script>\"&'</script>\n尾  ",
	}
	body, err := p.RenderBody()
	if err != nil {
		t.Fatal(err)
	}
	want := "<p>  **原文**\t\r\n[链接](javascript:alert(1))</p><p>&lt;script&gt;&#34;&amp;&#39;&lt;/script&gt;\n尾  </p>"
	if string(body.HTML) != want {
		t.Fatalf("lost literal text or whitespace: %q", string(body.HTML))
	}
}

func renderBodyBlocks(t *testing.T, blocks string) string {
	t.Helper()
	p := Publication{Body: "纯文本摘要", Document: []byte(`{"type":"doc","content":[` + blocks + `]}`)}
	body, err := p.RenderBody()
	if err != nil {
		t.Fatal(err)
	}
	return string(body.HTML)
}

func TestBodyHTMLSectionsAndMarks(t *testing.T) {
	got := renderBodyBlocks(t, `
		{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"序"}]},
		{"type":"blockquote","content":[{"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"引文"}]}]},
		{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":" \ufeff"},{"type":"hardBreak"}]},
		{"type":"heading","attrs":{"level":3},"content":[{"type":"inlineMath","attrs":{"latex":"x < y"}}]},
		{"type":"paragraph","content":[
			{"type":"text","text":"<script>","marks":[{"type":"bold"},{"type":"italic"},{"type":"underline"}]},
			{"type":"hardBreak","marks":[{"type":"strike"}]},
			{"type":"inlineMath","attrs":{"latex":"a & b"},"marks":[{"type":"highlight"}]},
			{"type":"text","text":"</code>","marks":[{"type":"code"}]},
			{"type":"text","text":"访问","marks":[{"type":"link","attrs":{"href":"https://example.test/?q=\"a\"&b=1","target":"_self","title":"\" onclick=\"bad"}}]}
		]},
		{"type":"horizontalRule"},{"type":"paragraph"}`)
	want := `<h2 id="sec-1" tabindex="-1">序</h2><blockquote><h3>引文</h3></blockquote>` +
		"<h2> \ufeff<br></h2>" + `<h3 id="sec-2" tabindex="-1"><span data-type="inline-math">x &lt; y</span></h3>` +
		`<p><strong><em><u>&lt;script&gt;</u></em></strong><s><br></s>` +
		`<mark><span data-type="inline-math">a &amp; b</span></mark><code>&lt;/code&gt;</code>` +
		`<a href="https://example.test/?q=&#34;a&#34;&amp;b=1" target="_blank" rel="noopener noreferrer">访问</a></p><hr><p><br></p>`
	if got != want {
		t.Fatalf("unexpected sections or marks: %s", got)
	}
}

func TestBodyHTMLImageAndSource(t *testing.T) {
	got := renderBodyBlocks(t, `
		{"type":"image","attrs":{"src":"/api/v1/note-images/abcdefghijklmnopqrstuvwx","width":37.5,"alt":"\" onerror=\"x","title":"</figure><script>"}},
		{"type":"codeBlock","attrs":{"language":"html"},"content":[{"type":"text","text":"  </code>\n"},{"type":"text","text":"<script>&"}]},
		{"type":"blockMath","attrs":{"latex":"\\frac{a}{b} < c </div>"}}`)
	for _, want := range []string{
		`<figure style="width:37.5%"><img src="/api/v1/note-images/abcdefghijklmnopqrstuvwx" alt="&#34; onerror=&#34;x" loading="lazy" decoding="async">`,
		`<figcaption>&lt;/figure&gt;&lt;script&gt;</figcaption></figure>`,
		`<span class="note-code-lang">html</span>`,
		"<code>  &lt;/code&gt;\n&lt;script&gt;&amp;</code></pre>",
		`<div data-type="block-math">\frac{a}{b} &lt; c &lt;/div&gt;</div>`,
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
}

func TestBodyHTMLListsAndMergedCells(t *testing.T) {
	got := renderBodyBlocks(t, `
		{"type":"orderedList","attrs":{"start":3},"content":[{"type":"listItem","content":[
			{"type":"paragraph","content":[{"type":"text","text":"清单"}]},
			{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph"}]}]}
		]}]},
		{"type":"taskList","content":[
			{"type":"taskItem","attrs":{"checked":true},"content":[{"type":"paragraph","content":[{"type":"text","text":"甲"}]}]},
			{"type":"taskItem","attrs":{"checked":false},"content":[{"type":"paragraph","content":[{"type":"text","text":"乙"}]}]}
		]},
		{"type":"table","content":[
			{"type":"tableRow","content":[{"type":"tableHeader","attrs":{"colspan":2},"content":[{"type":"paragraph"}]}]},
			{"type":"tableRow","content":[{"type":"tableCell","attrs":{"rowspan":2},"content":[{"type":"paragraph"}]},{"type":"tableCell","content":[{"type":"paragraph"}]}]},
			{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph"}]}]}
		]}`)
	for _, want := range []string{
		`<ol start="3"><li><p>清单</p><ul><li><p><br></p></li></ul></li></ol>`,
		`<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox" disabled checked aria-label="已完成"></label><div><p>甲</p>`,
		`<li data-checked="false"><label><input type="checkbox" disabled aria-label="未完成"></label><div><p>乙</p>`,
		`<thead><tr><th colspan="2"><p><br></p></th></tr></thead>`,
		`<tbody><tr><td rowspan="2"><p><br></p></td><td><p><br></p></td></tr><tr><td><p><br></p></td></tr></tbody>`,
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
}

func TestBodyHTMLRejectsInvalidDocument(t *testing.T) {
	for _, block := range []string{
		`{"type":"script"}`,
		`{"type":"paragraph","attrs":{"onclick":"bad()"}}`,
		`{"type":"paragraph","content":[{"type":"text","text":"甲","marks":[{"type":"link","attrs":{"href":"javascript:alert(1)"}}]}]}`,
		`{"type":"paragraph","content":[{"type":"text","text":"乙","marks":[{"type":"link","attrs":{"href":"https://example.test/","onmouseover":"bad()"}}]}]}`,
		`{"type":"paragraph","content":[{"type":"text","text":"前\u0000后"}]}`,
		`{"type":"image","attrs":{"src":"https://example.test/image.png"}}`,
		`{"type":"image","attrs":{"src":"/api/v1/note-images/abcdefghijklmnopqrstuvwx","width":"50%;display:none"}}`,
		`{"type":"codeBlock","attrs":{"language":"\"><script>"}}`,
		`{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{"rowspan":2},"content":[{"type":"paragraph"}]}]}]}`,
	} {
		p := Publication{Body: "摘要", Document: []byte(`{"type":"doc","content":[{"type":"paragraph"},` + block + `]}`)}
		if body, err := p.RenderBody(); err == nil || body.HTML != "" || len(body.Headings) != 0 {
			t.Fatalf("unsafe or partial output for %s: %q (%v)", block, body.HTML, err)
		}
	}
}
