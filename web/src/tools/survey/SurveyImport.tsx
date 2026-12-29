import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Copy, Download, Upload } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDefinition, type SurveyEdition } from "./api";
import { SurveyFileError } from "./fileSource";
import { conditionText, typeNames } from "./questionLabels";
import { researchExample } from "./researchExample";
import { studyExample } from "./studyExample";
import { downloadSurvey, parseSurveyFile, readSurveyText, serializeSurvey } from "./surveyFiles";
import { allQuestions, blockLabel, materialLimit, optionTitleLimit, questionLabelLimit, questionTitleLimit, surveySize } from "./surveyModel";

function conversionGuide() {
  return `请将我的原稿整理成一份 UTF-8 Markdown 问卷。保留措辞、题序、分页、行列对应关系、各语言独有的题目和材料分段。只转换原文明示的规则，不推测必答、跳题、锁答、计分、摘引范围或材料分组。遇到歧义、缺项或无法表达的规则，先列出原文和待确认事项，暂不生成文件。全部明确后只输出文件正文，不加解释或代码围栏。不要包含答卷、个人信息、凭证或发放信息。

首行 # 卷名，下一行 > survey:3。每页以 ## 页名 开始。要锁定本页及之前的回答，在页名下一行单独写 > lock，末页不能锁答。有英文版时在中文版结束后单独写 > english，下一行 # 英文卷名，然后直接写 ## 页名，不再写版本。不要自行翻译、补题或合并两版。已有第 1、2 版单页文稿请保留原版本，若需要新功能请先确认升级。
每种语言各 1–12 页，每页至少一道题或一份材料。卷名、页名各最多 100 字。每版题目和材料合计最多 40 个。每版共 1–200 个作答项，普通题各算一个，矩阵和量表每行各算一个，材料不计。除材料正文外均为非空单行纯文本。
标识用小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。每版题目和材料的标识跨页唯一，选项和行的标识分别在同题内唯一。两版含义相同的题和取值沿用同一标识，含义不同的题分开命名。语法标记和文字之间用一个半角空格。

每题写成 ### [题型 标识 required] 题干，选答省略 required。题干最多 ${questionTitleLimit} 字，行标题最多 300 字。普通题有 single 单选、multiple 多选、rating 评分（1–5）、short 短答、long 长答。矩阵和量表用 matrix 单选矩阵、matrix_multiple 多选矩阵、scale 量表。
第 3 版在题干下一行单独写原卷题号，如 > label P2(b).，保留原有标点，题干里不要再写一遍。题号限 1–${questionLabelLimit} 字，首尾无空白，可以重复。没有原卷题号时省略，系统自动编号。阅读材料不写题号。
选择题、矩阵和量表先写全部选项，每行 - 标识: 文字，每题 2–30 项，量表 2–10 项且按列序从 1 起赋分。每个选项（含行内特殊选项）最多 ${optionTitleLimit} 字。多选题及多选矩阵可在题干和条件后、选项前写 > max 2，限选数为 1 至选项总数之间的整数，每行独立限选。互斥项写成 - none exclusive: 都没有，只能单独选择。
矩阵和量表在选项后写 1–20 行，+ 标识: 行标题 表示沿用整题必答设置，+ 标识 required: 行标题 和 + 标识 optional: 行标题 分别指定必答和选答。行标题和选项文字分别去掉首尾空白后不能重复。单选矩阵和量表可在某行及其条件后加一行「  - unknown: 无法判断」，开头两个空格。仅本行可选，不计分，标识和文字不能与共用选项重复。
阅读材料写成 ### [material 标识] 标题，不加 required。标题最多 ${questionTitleLimit} 字。每份正文最多 ${materialLimit} 字，每行以竖线和一个半角空格开头，空行也保留此前缀，包括开头和末尾的空行。第 3 版每种语言最多一处随机材料，须在第二页或之后且无显示条件。共用标题，在两份内容不同的正文之间单独写 > alternative，按语言各自 1:1 分配。
第 3 版仅必答单选题能计分，整题和所有选项都不能有显示条件。若原文明示正确项，在选项前写 > correct 选项标识，选中得 1 分，否则 0 分。短答或长答题若需单独征求匿名摘引许可，在题干和条件后写 > quote。单选题、单选矩阵的选项和行内特殊选项可写 - unsure 96: 不确定 或「  - na 97: 无法判断」，保留原选项标识。96 和 97 不能标为正确项，98 和 99 只在导出分析数据时使用。

整题条件写在题干和原卷题号后，固定材料的条件紧接标题。行条件紧接行标题并缩进两个空格。每处最多写一条 > when，只能引用本语言版本中前面其他题的标识或「题标识.行标识」，可以跨页。整题和行条件需同时满足。隐藏或未答的来源不能触发判断。
第 3 版只有不计分的普通单选题可按前答显示选项。在对应选项的下一行缩进两个半角空格写条件。例如在「- east: 东展厅」下一行写「  > when visits.east = yes」。整题条件满足且至少有一个选项可见时才显示该题。不要把选项条件写成整题条件，也不要为共用列或行内特殊选项写条件。
> when rating_id <= 2 表示评分题不超过 2 分，阈值为 1–5 的整数。> when visits.river = once 表示单选题、单选矩阵行或量表行选中指定选项。> when visits.river in once,often 表示选中列出的任一项，也可用于多选。用 1–31 个不重复的选项标识，半角逗号分隔，不用题号、列序或文字。
组合条件用 > when any: visits.river in once,often | visits.pier in once,often 表示满足任一，换成 all: 表示全部满足。写 2–8 条判断，用两侧各带一个空格的竖线分隔，不能嵌套。

以下示例仅供对照格式，请勿将示例内容混入问卷。
${serializeSurvey(studyExample, "md")}`;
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
    <p>《城市观察体验回访》示范单页问卷、矩阵和量表。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(researchExample, "md")}><Download size={15}/>Markdown 模板</button>
      <button type="button" onClick={() => downloadSurvey(researchExample, "json")}><Download size={15}/>JSON 模板</button>
    </div>
    <p>《渡口导览阅读研究》示范双语分页、锁答和随机材料，文件含两份正文与计分键。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(studyExample, "md")}><Download size={15}/>研究卷 Markdown</button>
      <button type="button" onClick={() => downloadSurvey(studyExample, "json")}><Download size={15}/>研究卷 JSON</button>
    </div>
    <p>第 3 版可在题干下一行写 <code>&gt; label P2(b).</code> 保留原卷题号。不计分的普通单选题可在选项下一行缩进两个空格写 <code>&gt; when visits.east = yes</code>，按前答显示该项。</p>
    <p>请外部工具整理时，只附上脱敏且允许外发的文稿。私有计分键可在导入后补填。答卷分析包不能导入。</p>
    <button type="button" onClick={copy}><Copy size={15}/>{copied ? "已复制转换说明" : "复制转换说明"}</button>
    {manual && <label>浏览器未允许复制，请选中下方说明手动复制。
      <textarea readOnly rows={5} value={manual} onFocus={event => event.target.select()}/>
    </label>}
  </details>;
}

function EditionReview({ edition, language }: { edition: SurveyEdition; language: string }) {
  const questions = allQuestions(edition);
  let count = 0;
  for (const q of questions) {
    if (q.when) count++;
    if (q.options) for (const option of q.options) if (option.when) count++;
    if (q.rows) for (const row of q.rows) if (row.when) count++;
  }
  return <section>
    <h3>{language && `${language}　`}<bdi>{edition.title}</bdi></h3>
    <small>共 {language && `${edition.pages.length} 页，`}{surveySize(questions)}{count > 0 && `，${count} 处有显示条件`}</small>
    {edition.pages.map((page, index) => <section key={index}>
      <h4 data-review-page={`${language}${index}`} tabIndex={-1}>{language && `第 ${index + 1} 页　`}<bdi>{page.title}</bdi></h4>
      {page.lockAfter && <p className="survey-file-rule">进入下一页后，不能返回修改本页和之前的回答。</p>}
      <ol>
        {page.questions.map(q => <li key={q.id}>
          <p><bdi>{blockLabel(questions, questions.indexOf(q))}</bdi>　<bdi>{q.title}</bdi></p>
          {q.type === "material" ? <small>{q.alternative ? "阅读材料，每人随机看到一份正文" : "阅读材料，不计入题数"}</small> : <small>
            {typeNames[q.type]}{q.type === "rating" && "（1–5 分）"} · {q.rows && "默认"}{q.required ? "必答" : "选答"}
            {q.maxSelections && `，${q.rows ? "每行" : ""}最多选 ${q.maxSelections} 项`}
            {q.quote && "，提交时征求匿名摘引许可"}
          </small>}
          {q.when && <p className="survey-file-rule"><bdi>{conditionText(q.when, questions)}</bdi></p>}
          {q.body !== undefined && <p className="survey-file-body">{q.alternative && <strong>正文 A</strong>}<bdi>{q.body}</bdi></p>}
          {q.alternative !== undefined && <p className="survey-file-body"><strong>正文 B</strong><bdi>{q.alternative}</bdi></p>}
          {q.options && <ul>{q.options.map((o, column) => <li key={o.id}>
            {q.type === "scale" && o.title.trim() !== String(column + 1) && `${column + 1} 分　`}<bdi>{o.title}</bdi>{o.exclusive && "（互斥，只能单独选）"}
            {o.code && `（分析码 ${o.code}）`}{q.correct === o.id && "（正确答案，1 分）"}
            {o.when && <p className="survey-file-rule"><bdi>{conditionText(o.when, questions)}</bdi></p>}
          </li>)}</ul>}
          {q.rows && <dl>{q.rows.map((row, index) => <div key={row.id}>
            <dt>第 {index + 1} 行</dt>
            <dd><bdi>{row.title}</bdi>{row.required !== undefined && (row.required ? "（必答）" : "（选答）")}</dd>
            {row.when && <dd className="survey-file-rule"><bdi>{conditionText(row.when, questions)}</bdi></dd>}
            {row.special && <dd>特殊选项「<bdi>{row.special.title}</bdi>」{row.special.code && `，分析码 ${row.special.code}`}{q.type === "scale" && "，不计入均分"}</dd>}
          </div>)}</dl>}
        </li>)}
      </ol>
    </section>)}
  </section>;
}

function Review({ definition }: { definition: SurveyDefinition }) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { region.current?.focus(); }, []);
  const editions: { language: string; edition: SurveyEdition }[] = [
    { language: definition.format === "noel-survey/3" ? "中文版" : "", edition: definition },
  ];
  if (definition.english) editions.push({ language: "英文版", edition: definition.english });
  return <>
    <p className="survey-file-note">导入后创建私人草稿，不覆盖已有问卷。</p>
    {(definition.english || definition.pages.length > 1) && <select aria-label="跳到页面" className="site-input survey-file-jump" defaultValue=""
      onChange={event => {
        const select = event.currentTarget;
        region.current?.querySelector<HTMLElement>(`[data-review-page="${select.value}"]`)?.focus();
        select.value = "";
      }}>
      <option disabled value="">跳到页面</option>
      {editions.map(({ language, edition }) => <optgroup key={language} label={language}>
        {edition.pages.map((page, index) => <option key={index} value={`${language}${index}`}>{language}第 {index + 1} 页　{page.title}</option>)}
      </optgroup>)}
    </select>}
    <div className="survey-file-review" ref={region} role="region" aria-label="整卷预览" tabIndex={0}>
      {editions.map(({ language, edition }) => <EditionReview key={language} edition={edition} language={language}/>)}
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
