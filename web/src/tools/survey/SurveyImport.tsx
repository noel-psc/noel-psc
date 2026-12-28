import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Copy, Download, Upload } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDefinition } from "./api";
import { workshopExample } from "./example";
import { SurveyFileError } from "./fileSource";
import { conditionText, typeNames } from "./questionLabels";
import { downloadSurvey, parseSurveyFile, readSurveyText, serializeSurvey } from "./surveyFiles";

function conversionGuide() {
  return `请将我的原稿整理成一份 UTF-8 的 survey:1 Markdown 问卷。只输出文件正文，不要解释或代码围栏。
保留原题意、题序和选项顺序，不猜测必答、跳题或计分规则。若有歧义、材料缺失或以下格式无法表达的内容，先列出原文和待确认事项，暂不生成文件。不要包含答卷、个人信息或凭证。

首行 # 卷名，下一行 > survey:1，之后用 ## 页名。仅一页，卷名、页名各最多 100 字。1–40 题。所有标题和题文都用单行纯文本。
每题写成 ### [题型 标识 required] 题干，选答省略 required。题干最多 300 字。题型为 single 单选、multiple 多选、rating 评分（1–5）、short 短答、long 长答。
仅选择题带 2–30 个选项，每行 - 标识: 文字，文字最多 120 字，去掉首尾空白后不能重复。标识由小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。题目标识全卷唯一，选项标识同题内唯一。
条件最多一条，放在题干后、选项前。> when 评分题标识 <= 2 表示前面指定的评分题已答且不超过 2 分，阈值可用 1–5。> when 单选题标识 = 选项标识 表示前面的单选题选中指定项。不要引用题号或选项文字。

以下只示范格式，不要将示例内容混入问卷：
${serializeSurvey(workshopExample, "md")}`;
}

function Templates() {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  async function copy() {
    const guide = conversionGuide();
    try {
      await navigator.clipboard.writeText(guide);
      setManual("");
      setCopied(true);
    } catch {
      setCopied(false);
      setManual(guide);
    }
  }
  return <details className="survey-templates">
    <summary>模板与格式说明</summary>
    <p>两份模板是同一份街拍问卷。需要外部 AI 整理文稿时，复制转换说明，再自行附上原稿。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(workshopExample, "md")}><Download size={15}/>Markdown 模板</button>
      <button type="button" onClick={() => downloadSurvey(workshopExample, "json")}><Download size={15}/>JSON 模板</button>
      <button type="button" onClick={copy}><Copy size={15}/>{copied ? "已复制转换说明" : "复制转换说明"}</button>
    </div>
    {manual && <label>浏览器未允许复制，请选中下方说明手动复制。
      <textarea readOnly rows={5} value={manual} onFocus={event => event.target.select()}/>
    </label>}
  </details>;
}

function Review({ definition }: { definition: SurveyDefinition }) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { region.current?.focus(); }, []);
  const [{ title, questions }] = definition.pages;
  const count = questions.filter(q => q.when).length;
  return <>
    <p className="survey-file-note">共 {questions.length} 题{count > 0 && `，其中 ${count} 题有显示条件`}。导入后创建私人草稿，不覆盖已有问卷。</p>
    <div className="survey-file-review" ref={region} role="region" aria-label="整卷预览" tabIndex={0}>
      <h3><bdi>{definition.title}</bdi></h3>
      <p><bdi>{title}</bdi></p>
      <ol>
        {questions.map((q, i) => <li key={q.id}>
          <p>{i + 1}. <bdi>{q.title}</bdi></p>
          <small>{typeNames[q.type]}{q.type === "rating" && "（1–5 分）"} · {q.required ? "必答" : "选答"}</small>
          {q.when && <p className="survey-file-rule"><bdi>{conditionText(q.when, questions)}</bdi></p>}
          {q.options && <ul>{q.options.map(o => <li key={o.id}><bdi>{o.title}</bdi></li>)}</ul>}
        </li>)}
      </ol>
    </div>
  </>;
}

export function SurveyImport({ close }: { close: () => void }) {
  const { concealed, error, refresh } = useWorkspace();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [problem, setProblem] = useState<SurveyFileError>();
  const [preview, setPreview] = useState<SurveyDefinition>();
  const [busy, setBusy] = useState<"reading" | "saving">();
  const [failure, setFailure] = useState("");
  const [code] = useState(() => crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function edit(value: string, name = "") {
    setText(value);
    setFilename(name);
    setProblem(undefined);
  }

  async function read(file: File) {
    if (busy) return;
    setBusy("reading");
    try {
      edit(await readSurveyText(file), file.name);
    } catch (cause) {
      setProblem(cause instanceof SurveyFileError ? cause : new SurveyFileError("文件读取失败，请重新选择文件或粘贴文稿。"));
    } finally {
      setBusy(undefined);
    }
  }

  function review() {
    try {
      const format = !filename ? undefined : /\.md$/i.test(filename) ? "md" : "json";
      setPreview(parseSurveyFile(text, format));
      setProblem(undefined);
    } catch (cause) {
      if (!(cause instanceof SurveyFileError)) throw cause;
      setProblem(cause);
    }
  }

  function locate(line: number) {
    const area = editor.current!;
    const value = area.value;
    let start = 0;
    for (let n = 1; n < line; n++) {
      const next = value.indexOf("\n", start);
      start = next === -1 ? value.length : next + 1;
    }
    const end = value.indexOf("\n", start);
    area.focus();
    area.setSelectionRange(start, end === -1 ? value.length : end, "backward");
    if (area.scrollHeight <= area.clientHeight) return;
    // Soft wrapping makes source-line numbers different from displayed rows.
    const measure = area.cloneNode() as HTMLTextAreaElement;
    measure.style.cssText = `position:fixed;visibility:hidden;overflow:hidden;border:0;width:${area.clientWidth}px;height:0;min-height:0`;
    measure.value = value.slice(0, start) + "|";
    area.after(measure);
    const top = measure.scrollHeight;
    measure.remove();
    area.scrollTop = top - area.clientHeight / 2;
  }

  async function create() {
    if (!preview || busy) return;
    setBusy("saving");
    setFailure("");
    try {
      // A retry after a lost response targets this same new UUID at revision zero.
      const draft = await surveyApi.save(code, { revision: 0, definition: preview });
      if (mounted.current) void navigate(`/tools/survey/${draft.code}`);
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        void refresh();
        setFailure("请确认工作台已解锁，再重试导入。");
      } else if (cause instanceof ApiError && cause.status === 409) {
        setFailure("上次导入的问卷已有修改，请关闭后到问卷目录核对。已有问卷不会被覆盖。");
      } else if (cause instanceof ApiError && (cause.status === 400 || cause.status === 413 || cause.status === 429)) {
        setFailure(cause.message);
      } else {
        setFailure("尚未确认创建结果。请在这里重试，不会重复创建问卷。");
      }
      setBusy(undefined);
    }
  }

  return <>
    <input type="file" ref={fileInput} hidden accept=".md,.json" aria-label="选择问卷文件" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void read(file);
    }}/>
    {!concealed && !error && <Modal title={preview ? "核对问卷" : "导入问卷"} wide busy={!!busy} onClose={close}>
      {preview ? <div className="survey-file">
        <Review definition={preview}/>
        {failure && <p role="alert" className="workspace-error">{failure}</p>}
        <footer>
          <button className="site-control px-3" disabled={!!busy} onClick={() => { setPreview(undefined); setFailure(""); }}>返回修改</button>
          <button className="workspace-primary" disabled={!!busy} onClick={create}>
            {busy ? "正在创建…" : failure ? "重试导入" : "导入为新问卷"}
          </button>
        </footer>
      </div> : <fieldset className="survey-file" disabled={!!busy}>
        <div className="survey-file-pick">
          <button className="site-btn-secondary" type="button" onClick={() => fileInput.current?.click()}>
            <Upload size={16} aria-hidden/>{busy ? "读取中…" : "选择文件"}
          </button>
          <span>{filename || <>.md 或 .json，<span className="whitespace-nowrap">UTF-8</span>，最多 <span className="whitespace-nowrap">1 MiB</span></>}</span>
        </div>
        <label>文稿内容
          <textarea ref={editor} spellCheck={false} autoComplete="off" value={text} aria-invalid={!!problem}
            onChange={e => edit(e.target.value)} placeholder="选择文件，或在此粘贴 Markdown 或 JSON 问卷文稿。"/>
        </label>
        {problem && <div className="survey-file-error workspace-error" role="alert">
          {problem.line && <button type="button" onClick={() => locate(problem.line!)}>第 {problem.line} 行</button>}
          {problem.path && <code>{problem.path}</code>}
          <span>{problem.message}</span>
        </div>}
        <Templates/>
        <footer>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" disabled={!text.trim()} onClick={review}>预览导入</button>
        </footer>
      </fieldset>}
    </Modal>}
  </>;
}
