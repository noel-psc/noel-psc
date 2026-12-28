package notes

import (
	"bytes"
	"encoding/json/jsontext"
	"strings"
	"testing"
)

func TestPlainExcerpt(t *testing.T) {
	full := strings.Repeat("𠮷", 360)
	opening := strings.Repeat("潮", 310) + "。"
	for _, tc := range []struct {
		input, want string
	}{
		{full, full},
		{full + "尾", full},
		{opening + "\r\n \t\r\n下一段。" + full, opening},
		{opening + "\n下一句。" + full, opening + "\n下一句。"},
		{opening + "\u2029下一段。" + full, opening},
		{opening + strings.Repeat("水", 49) + "\n\n尾", opening + strings.Repeat("水", 49)},
		{opening + "过了 1.5 小时，访问 example.org" + full, opening},
		{opening + "「『真的吗？』」" + full, opening + "「『真的吗？』」"},
		{opening + strings.Repeat("风", 48) + "？”" + full, opening},
	} {
		got, err := makeExcerpt(tc.input, nil, 0)
		if err != nil || got.Body != tc.want || got.Truncated != (tc.want != tc.input) || got.Document != nil {
			t.Fatalf("plain excerpt = %+v, %v, want %q", got, err, tc.want)
		}
	}
}

func excerptDoc(blocks ...string) jsontext.Value {
	return jsontext.Value(`{"type":"doc","content":[` + strings.Join(blocks, ",") + `]}`)
}

func excerptParagraph(text string) string {
	return `{"type":"paragraph","content":[{"type":"text","text":"` + text + `"}]}`
}

func expectExcerpt(t *testing.T, input jsontext.Value, after int64, want jsontext.Value, body string, truncated bool) {
	t.Helper()
	full, _, err := readDocument(input)
	if err != nil {
		t.Fatal(err)
	}
	got, err := makeExcerpt(full, input, after)
	if err != nil || got.Body != body || got.Truncated != truncated {
		t.Fatalf("excerpt = %+v, %v, want body %q and truncated %t", got, err, body, truncated)
	}
	if visible, _, err := readDocument(got.Document); err != nil || visible != body {
		t.Fatalf("visible document yields %q, %v, want %q", visible, err, body)
	}
	if got.Document.Canonicalize() != nil || want.Canonicalize() != nil || !bytes.Equal(got.Document, want) {
		t.Fatalf("excerpt document = %s, want %s", got.Document, want)
	}
}

func TestExcerptKeepsWholeParagraphs(t *testing.T) {
	first := strings.Repeat("𠮷", 356)
	p := excerptParagraph(first)
	last := excerptParagraph("尾声")
	expectExcerpt(t, excerptDoc(p, last), 0, excerptDoc(p, last), first+"\n\n尾声", false)
	expectExcerpt(t, excerptDoc(p, last, excerptParagraph("后文")), 0, excerptDoc(p, last), first+"\n\n尾声", true)
	expectExcerpt(t, excerptDoc(p, excerptParagraph("尾。声")), 0, excerptDoc(p), first, true)

	const heading = `{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"序"}]}`
	const rule = `{"type":"horizontalRule"}`
	const empty = `{"type":"paragraph"}`
	long := strings.Repeat("海", 361)
	expectExcerpt(t, excerptDoc(last, rule, heading, empty, excerptParagraph(long)), 0, excerptDoc(last), "尾声", true)
	cut := strings.Repeat("海", 357)
	expectExcerpt(t, excerptDoc(rule, heading, excerptParagraph(long)), 0, excerptDoc(rule, heading, excerptParagraph(cut)), "序\n\n"+cut, true)
}

func TestExcerptCutsTextAcrossMarks(t *testing.T) {
	const start = `{"type":"paragraph","content":[{"type":"text","text":"风","marks":[{"type":"bold"}]},{"type":"hardBreak"},{"type":"inlineMath","attrs":{"latex":"x^2"}},{"type":"text","text":"「问？","marks":[{"type":"italic"}]},`
	const link = `{"type":"text","marks":[{"type":"link","attrs":{"href":"https://example.org/","target":"_blank","title":null}},{"type":"underline"}],"text":"`
	tail := strings.Repeat("𠮷", 361)
	input := start + link + "」再过 1.5 天" + tail + `"}]}`
	want := start + link + `」"}]}`
	expectExcerpt(t, excerptDoc(input), 0, excerptDoc(want), "风\nx^2「问？」", true)

	const open = `{"type":"paragraph","content":[`
	cut := strings.Repeat("𠮷", 360)
	expectExcerpt(t, excerptDoc(open+link+tail+`"}]}`), 0, excerptDoc(open+link+cut+`"}]}`), cut, true)
}

func TestExcerptKeepsInlineMathWhole(t *testing.T) {
	const open = `{"type":"paragraph","content":[`
	const math = `{"type":"inlineMath","attrs":{"latex":"x^2"}}`
	prefix := strings.Repeat("字", 359)
	before := `{"type":"text","text":"` + prefix + `"}`
	expectExcerpt(t, excerptDoc(open+before+","+math+`]}`), 0, excerptDoc(excerptParagraph(prefix)), prefix, true)
	formula := strings.Repeat("x", 361)
	first := `{"type":"inlineMath","attrs":{"latex":"` + formula + `"}}`
	expectExcerpt(t, excerptDoc(open+first+","+before+`]}`), 0, excerptDoc(open+first+`]}`), formula, true)
	expectExcerpt(t, excerptDoc(open+first+`]}`), 0, excerptDoc(open+first+`]}`), formula, false)
}

func TestExcerptKeepsIndivisibleBlocks(t *testing.T) {
	long := strings.Repeat("树", 361)
	p := excerptParagraph(long)
	tail := excerptParagraph("尾")
	for _, block := range []string{
		`{"type":"codeBlock","attrs":{"language":"go"},"content":[{"type":"text","text":"` + long + `"}]}`,
		`{"type":"blockMath","attrs":{"latex":"` + long + `"}}`,
		`{"type":"image","attrs":{"src":"/api/v1/note-images/abcdefghijklmnopqrstuvwx","width":37.5,"title":"` + long + `"}}`,
		`{"type":"blockquote","content":[` + p + `]}`,
		`{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":true},"content":[` + p + `]}]}`,
		`{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableHeader","attrs":{"rowspan":2,"colspan":2},"content":[` + p + `]}]},{"type":"tableRow","content":[]}]}`,
	} {
		expectExcerpt(t, excerptDoc(block), 0, excerptDoc(block), long, false)
		expectExcerpt(t, excerptDoc(block, tail), 0, excerptDoc(block), long, true)
		expectExcerpt(t, excerptDoc(tail, block), 0, excerptDoc(tail), "尾", true)
	}
}

func TestManualExcerptUsesTopLevelBlocks(t *testing.T) {
	long := strings.Repeat("树", 361)
	first := excerptParagraph(long)
	quote := `{"type":"blockquote","content":[` + excerptParagraph("前") + "," + excerptParagraph("后") + `]}`
	const image = `{"type":"image","attrs":{"src":"/api/v1/note-images/abcdefghijklmnopqrstuvwx","alt":"插图"}}`
	full := long + "\n\n前\n\n后\n\n插图"
	raw := excerptDoc(first, quote, image)
	body, images, err := readDraftDocument(raw, 2)
	if _, ok := images["abcdefghijklmnopqrstuvwx"]; err != nil || !ok || body != full {
		t.Fatalf("draft lost hidden content or image index: %q, %v, %v", body, images, err)
	}
	expectExcerpt(t, raw, 2, excerptDoc(first, quote), long+"\n\n前\n\n后", true)
	expectExcerpt(t, raw, 3, excerptDoc(first, quote, image), full, false)
	expectExcerpt(t, excerptDoc(quote, image), 1, excerptDoc(quote), "前\n\n后", true)
	for _, after := range []int64{-1, 4, 1 << 62} {
		if _, _, err := readDraftDocument(raw, after); err != invalidExcerptAfter {
			t.Fatalf("draft after %d: %v", after, err)
		}
		if _, err := makeExcerpt(full, raw, after); err != invalidExcerptAfter {
			t.Fatalf("preview after %d: %v", after, err)
		}
	}
	if _, err := makeExcerpt(full, nil, 1); err != invalidExcerptAfter {
		t.Fatalf("accepted manual boundary on plain text: %v", err)
	}
}

func TestExcerptRejectsUnsafeHiddenBlocks(t *testing.T) {
	for _, bad := range []string{
		`{"type":"image","attrs":{"src":"https://example.org/unsafe"}}`,
		`{"type":"paragraph","content":[{"type":"text","text":"尾","marks":[{"type":"link","attrs":{"href":"javascript:alert(1)"}}]}]}`,
		`{"type":"paragraph","text":"尾"}`,
	} {
		raw := excerptDoc(excerptParagraph(strings.Repeat("风", 361)), bad)
		for _, after := range []int64{0, 1} {
			if got, err := makeExcerpt("", raw, after); err != invalidDocument || got.Body != "" || got.Document != nil {
				t.Fatalf("returned partial preview for %s: %+v, %v", bad, got, err)
			}
		}
	}
}
