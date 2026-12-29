import { useLayoutEffect, useRef, useState } from "react";
import { Copy, Download, Upload } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import type { SurveyDefinition, SurveyEdition, SurveyImage } from "./api";
import { useSurveyCreation } from "./useSurveyCreation";
import { SurveyFileError } from "./fileSource";
import { DimensionReview, QuestionReview } from "./QuestionReview";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { researchExample } from "./researchExample";
import { studyExample } from "./studyExample";
import { downloadSurvey, parseSurveyFile, readSurveyText, serializeSurvey } from "./surveyFiles";
import { allQuestions, blockLabel, materialLimit, optionTitleLimit, questionLabelLimit, questionTitleLimit, surveySize } from "./surveyModel";

const scoringExample: SurveyDefinition = {
  format: "noel-survey/3", title: "纸月岛寻路体验",
  dimensions: [
    { id: "wayfinding", title: "寻路体验", method: "mean", minimum: 2,
      items: [{ field: "effort", weight: 2 }, { field: "route.signs" }, { field: "route.turns" }] },
    { id: "signs", title: "路标指引", method: "sum", items: [{ field: "route.signs" }, { field: "route.turns" }] },
  ],
  pages: [{ title: "去灯塔的路", questions: [
    { type: "rating", id: "effort", title: "从码头找到灯塔有多费力？", required: false, reverse: true },
    { type: "scale", id: "route", title: "你有多同意以下说法？", required: false,
      options: [
        { id: "low", title: "完全不同意" }, { id: "no", title: "不同意" }, { id: "mid", title: "一般" },
        { id: "yes", title: "同意" }, { id: "high", title: "完全同意" },
      ],
      rows: [
        { id: "signs", title: "我能看清路标上的箭头" },
        { id: "turns", title: "岔路口的路标让我走错方向", reverse: true, special: { id: "na", title: "没经过岔路口" } },
      ] },
  ] }],
};

function conversionGuide() {
  return `请将我的原稿整理成一份 UTF-8 Markdown 问卷。保留措辞、题序、分页、行列对应关系、各语言独有的题目和材料分段。只转换原文明示的规则，不推测必答、跳题、锁答、计分、摘引范围或材料分组。遇到歧义、缺项或无法表达的规则，先列出原文和待确认事项，暂不生成文件。全部明确后只输出文件正文，不加解释或代码围栏。不要包含答卷、个人信息、凭证或发放信息。

首行 # 卷名，下一行 > survey:3。每页以 ## 页名 开始。要锁定本页及之前的回答，在页名下一行单独写 > lock，末页不能锁答。有英文版时在中文版结束后单独写 > english，下一行 # 英文卷名，不再写版本。不要自行翻译、补题或合并两版。已有第 1、2 版单页文稿请保留原版本，若需要新功能请先确认升级。
第 3 版只在原稿指定填写外观时，在版本后、首个页名前顶格写一行 > appearance {"palette":"cyanotype","font":"serif","progress":"bar"}。两版共用色板 palette（cyanotype 蓝晒、letter 信笺）、标题字体 font（serif 宋体）、进度 progress（bar 在数字旁加进度条、hidden 隐藏本页已答数）和布局 layout（focus 页内逐题，不为此拆页）。默认值省略。没有设置就省略整行，不写空对象、CSS 或网址。
中文版封面 cover 和英文版封面 englishCover 写在同一行的 JSON 对象里，各用一张本站私图，写法同 image，不占每版 40 处正文插图的名额。无英文版时省略 englishCover。两版可明确指定同一张图，缺图时不要沿用另一版封面。持有邀请链接的人在同意前就能看到封面，不能用任一版的题目或材料插图作封面。
每种语言各 1–12 页，每页至少一道题或一份材料。卷名、页名各最多 100 字。每版题目和材料合计最多 40 个。每版共 1–200 个作答项，普通题各算一个，矩阵和量表每行各算一个，材料不计。除材料正文外均为非空单行纯文本。
标识用小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。每版题目和材料的标识跨页唯一，选项和行的标识分别在同题内唯一。两版含义相同的题和取值沿用同一标识，含义不同的题分开命名。语法标记和文字之间用一个半角空格。

每题写成 ### [题型 标识 required] 题干，选答省略 required。题干最多 ${questionTitleLimit} 字，行标题最多 300 字。普通题有 single 单选、multiple 多选、rating 评分（1–5）、short 短答、long 长答。矩阵和量表用 matrix 单选矩阵、matrix_multiple 多选矩阵、scale 量表。
第 3 版在题干下一行单独写原卷题号，如 > label P2(b).，保留原有标点，题干里不要再写一遍。题号限 1–${questionLabelLimit} 字，首尾无空白，可以重复。没有原卷题号时省略，系统自动编号。阅读材料不写题号。
选择题、矩阵和量表先写全部选项，每行 - 标识: 文字，每题 2–30 项，量表 2–10 项且按列序从 1 起赋分。每个选项（含行内特殊选项）最多 ${optionTitleLimit} 字。多选题及多选矩阵可在题干和条件后、选项前写 > max 2，限选数为 1 至选项总数之间的整数，每行独立限选。互斥项写成 - none exclusive: 都没有，只能单独选择。
矩阵和量表在选项后写 1–20 行，+ 标识: 行标题 表示沿用整题必答设置，+ 标识 required: 行标题 和 + 标识 optional: 行标题 分别指定必答和选答。行标题和选项文字分别去掉首尾空白后不能重复。单选矩阵和量表可在某行及其条件后加一行「  - unknown: 无法判断」，开头两个空格。仅本行可选，不计分，标识和文字不能与共用选项重复。
阅读材料写成 ### [material 标识] 标题，不加 required。标题最多 ${questionTitleLimit} 字。每份正文最多 ${materialLimit} 字，每行以竖线和一个半角空格开头，空行也保留此前缀，包括开头和末尾的空行。第 3 版每种语言最多一处随机材料，须在第二页或之后且无显示条件。共用标题，在两份内容不同的正文之间单独写 > alternative，按语言各自 1:1 分配。
第 3 版仅必答单选题能指定正确项，整题和所有选项都不能有显示条件。若原文明示正确项，在选项前写 > correct 选项标识，选中得 1 分，否则 0 分。短答或长答题若需单独征求匿名摘引许可，在题干和条件后写 > quote。单选题、单选矩阵的选项和行内特殊选项可写 - unsure 96: 不确定 或「  - na 97: 无法判断」，保留原选项标识。96 和 97 不能标为正确项，98 和 99 只在导出分析数据时使用。

第 3 版只转换原稿明确指定的研究计分，不能按措辞猜测反向，也不要套用模板的维度或权重。评分题顶格写 > reverse，量表行写「  > reverse」（两个半角空格），放在可选的 when 后、随机设置、图文和特殊选项前。正向省略。反向可单独使用，题项分为档数加 1 减原分，条件仍看原答。不要调换列序。
每个维度顶格写一行 > dimension 后接一个标准 JSON 对象，按原稿顺序写在中文版的版本及可选外观之后或英文卷名之后、本版首个页名前。两版各自设置，每版最多 32 个。id 遵循标识规则，title 为首尾无空白的单行名称，限 1–80 个 Unicode 码点，两者在本版各自唯一。items 列出 2–200 个不重复、档数相同的作答项，每项的 field 用评分题标识或「量表标识.行标识」，可选 weight 为 1–100 的整数，默认 1。各维度合计每版最多引用 400 次。
method 为 mean（加权均分）时，可用 minimum 指定最低有效项数，取 1 至成员数的整数，省略要求全部有效。sum（加权总分）要求全部有效，不能写 minimum。未触发、留空和所有特殊选项均不计项数、权重和分数。有效项不足不出分。维度分与客观题分数分开。

整题条件写在题干和原卷题号后，固定材料的条件紧接标题。行条件紧接行标题并缩进两个空格。每处最多写一条 > when，只能引用本语言版本中前面其他题的标识或「题标识.行标识」，可以跨页。整题和行条件需同时满足。隐藏或未答的来源不能触发判断。
第 3 版只有不计分的普通单选题可按前答显示选项。在对应选项的下一行缩进两个半角空格写条件。例如在「- east: 东展厅」下一行写「  > when visits.east = yes」。整题条件满足且至少有一个选项可见时才显示该题。不要把选项条件写成整题条件，也不要为共用列或行内特殊选项写条件。
> when rating_id <= 2 表示评分题不超过 2 分，阈值为 1–5 的整数。> when visits.river = once 表示单选题、单选矩阵行或量表行选中指定选项。> when visits.river in once,often 表示选中列出的任一项，也可用于多选。用 1–31 个不重复的选项标识，半角逗号分隔，不用题号、列序或文字。
组合条件用 > when any: visits.river in once,often | visits.pier in once,often 表示满足任一，换成 all: 表示全部满足。写 2–8 条判断，用两侧各带一个空格的竖线分隔，不能嵌套。

第 3 版只在原文明示随机顺序时添加设置，保留题目和选项原序。题号、条件、限选、计分或摘引之后，图文设置、选项或正文之前，每种设置顶格写一行。同组每题都写 > shuffleGroup sights，每组至少两道题，在同一语言版本内各组用不同标识。只交换组内位置，不跨页或跨阅读材料，材料不入组。无论怎样换序，每条判断的来源题都须排在引用它的题、行或选项之前。
普通单选题和多选题可写 > shuffleOptions east,west，用半角逗号分隔至少两个不重复的本题选项标识，逗号两侧不留空格。只交换列出的选项，互斥项和带分析码的选项固定。计分题也可换序。先换序，再按前答筛选。

第 3 版的样式与图片用独立的单行 JSON 标记，放在已有的题号、条件和设置之后。> marks [{"start":0,"end":2,"style":"bold"}] 表示标题或选项开头两个 Unicode 码点加粗；其他样式是 italic、underline。区间左闭右开、按顺序、不重叠。材料正文分别使用 > bodyMarks 和 > alternativeMarks。> image 后跟含本站私图 id、替代文字 alt 和可选图注 caption 的 JSON 对象；第二份正文用 > alternativeImage。选项和行的标记缩进两格，行内特殊选项缩进四格。没有本站图片标识时请列出待插图位置，不伪造标识，不写图床地址。原文中的 HTML、网址和 Markdown 标点按字面保留。

以下示例仅供对照格式，请勿将示例内容混入问卷。
${serializeSurvey(studyExample, "md")}
另一个独立文件演示研究计分。
${serializeSurvey(scoringExample, "md")}`;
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
    <p>《纸月岛寻路体验》用虚构题目演示反向计分、加权均分和总分。实际问卷请按研究方案设置。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(scoringExample, "md")}><Download size={15}/>计分示例 Markdown</button>
      <button type="button" onClick={() => downloadSurvey(scoringExample, "json")}><Download size={15}/>计分示例 JSON</button>
    </div>
    <p>第 3 版在各语言首个页名前、版本和外观或英文卷名后，每个维度顶格写一行 <code>&gt; dimension</code> 加 JSON 对象。反向时在条件之后、随机设置和图文之前写 <code>&gt; reverse</code>，评分题顶格，量表行缩进两个空格。</p>
    <p>在 <code>&gt; survey:3</code> 后、首个页名前写一行 <code>{'> appearance {"palette":"cyanotype","font":"serif","progress":"bar"}'}</code>，可选蓝晒、宋体标题和进度条。两版共用外观。中文封面 <code>cover</code> 和英文封面 <code>englishCover</code> 分别写在同一对象内。封面在同意前就能看到，请与正文插图分开选用。</p>
    <p>第 3 版可在题干下一行写 <code>&gt; label P2(b).</code> 保留原卷题号。不计分的普通单选题可在选项下一行缩进两个空格写 <code>&gt; when visits.east = yes</code>，按前答显示该项。</p>
    <p>第 3 版可在同页至少两题各写一行 <code>&gt; shuffleGroup sights</code> 随机交换题序，不能跨阅读材料。单选、多选题用 <code>&gt; shuffleOptions east,west</code> 指定换位选项。两种设置都顶格写在其他规则之后、图文和选项之前。</p>
    <p>请外部工具整理时，只附上脱敏且允许外发的文稿。私有计分键可在导入后补填。答卷分析包不能导入。</p>
    <button type="button" onClick={copy}><Copy size={15}/>{copied ? "已复制转换说明" : "复制转换说明"}</button>
    {manual && <label>浏览器未允许复制，请选中下方说明手动复制。
      <textarea readOnly rows={5} value={manual} onFocus={event => event.target.select()}/>
    </label>}
  </details>;
}

type ReviewEdition = { edition: SurveyEdition; language: string; cover?: SurveyImage };

function EditionReview({ edition, language, cover }: ReviewEdition) {
  const questions = allQuestions(edition);
  let count = 0;
  for (const q of questions) {
    if (q.when) count++;
    if (q.options) for (const option of q.options) if (option.when) count++;
    if (q.rows) for (const row of q.rows) if (row.when) count++;
  }
  return <section>
    <h3>{language && `${language}　`}<bdi>{edition.title}</bdi></h3>
    <small>共 {language && `${edition.pages.length} 页，`}{surveySize(questions)}{count > 0 && `，${count} 处有显示条件`}
      {edition.dimensions && `，${edition.dimensions.length} 个计分维度`}</small>
    {cover && <>
      <p className="survey-file-rule">{language}封面</p>
      <SurveyFigure image={cover} review/>
    </>}
    {edition.pages.map((page, index) => <section key={index}>
      <h4 data-review-page={`${language}${index}`} tabIndex={-1}>{language && `第 ${index + 1} 页　`}<bdi>{page.title}</bdi></h4>
      {page.lockAfter && <p className="survey-file-rule">进入下一页后，不能返回修改本页和之前的回答。</p>}
      <ol>
        {page.questions.map(q => <li key={q.id}>
          <p><bdi>{blockLabel(questions, questions.indexOf(q))}</bdi>　<bdi><FormattedText text={q.title} marks={q.marks}/></bdi></p>
          <QuestionReview question={q} questions={questions}/>
        </li>)}
      </ol>
    </section>)}
    <DimensionReview edition={edition} language={language}/>
  </section>;
}

function Review({ definition }: { definition: SurveyDefinition }) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { region.current?.focus(); }, []);
  const { appearance, english } = definition;
  const editions: ReviewEdition[] = [
    { language: definition.format === "noel-survey/3" ? "中文版" : "", edition: definition, cover: appearance?.cover },
  ];
  if (english) editions.push({ language: "英文版", edition: english, cover: appearance?.englishCover });
  return <>
    <p className="survey-file-note">导入后创建私人草稿，不覆盖已有问卷。
      {(appearance?.cover || appearance?.englishCover) && "发放后，持有邀请链接的人在同意前就能看到对应语言的封面。"}
    </p>
    {(english || definition.pages.length > 1 || definition.dimensions) && <select aria-label="跳到页面" className="site-input survey-file-jump" defaultValue=""
      onChange={event => {
        const select = event.currentTarget;
        region.current?.querySelector<HTMLElement>(`[data-review-page="${select.value}"]`)?.focus();
        select.value = "";
      }}>
      <option disabled value="">跳到页面</option>
      {editions.map(({ language, edition }) => <optgroup key={language} label={language}>
        {edition.pages.map((page, index) => <option key={index} value={`${language}${index}`}>{language}第 {index + 1} 页　{page.title}</option>)}
        {edition.dimensions && <option value={`${language}dimensions`}>{language}研究计分</option>}
      </optgroup>)}
    </select>}
    <div className="survey-file-review" ref={region} role="region" aria-label="整卷预览" tabIndex={0}>
      {appearance && <p className="survey-file-note">
        填写外观{english && "（两版共用）"}　{appearance.palette === "cyanotype" ? "蓝晒" : appearance.palette === "letter" ? "信笺" : "素纸"}，
        {appearance.font === "serif" ? "宋体标题" : "默认标题字体"}，
        {appearance.progress === "bar" ? "本页已答数和进度条" : appearance.progress === "hidden" ? "隐藏本页已答数" : "数字进度"}
        {appearance.layout === "focus" && "，逐题填写"}
      </p>}
      {editions.map(item => <EditionReview key={item.language} {...item}/>)}
    </div>
  </>;
}

export function SurveyImport({ close }: { close: () => void }) {
  const { concealed, error } = useWorkspace();
  const { create, saving, failure, clearFailure } = useSurveyCreation();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [problem, setProblem] = useState<SurveyFileError>();
  const [preview, setPreview] = useState<SurveyDefinition>();
  const [reading, setReading] = useState(false);
  const busy = reading || saving;
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  function edit(value: string, name = "") {
    setText(value);
    setFilename(name);
    setProblem(undefined);
  }

  async function read(file: File) {
    if (busy) return;
    setReading(true);
    try {
      edit(await readSurveyText(file), file.name);
    } catch (cause) {
      setProblem(cause instanceof SurveyFileError ? cause : new SurveyFileError("文件读取失败，请重新选择文件或粘贴文稿。"));
    } finally {
      setReading(false);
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

  return <>
    <input type="file" ref={fileInput} hidden accept=".md,.json" aria-label="选择问卷文件" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void read(file);
    }}/>
    {!concealed && !error && <Modal title={preview ? "核对问卷" : "导入问卷"} wide busy={busy} onClose={close}>
      {preview ? <div className="survey-file">
        <Review definition={preview}/>
        {failure && <p role="alert" className="workspace-error">{failure}</p>}
        <footer>
          <button className="site-control px-3" disabled={busy} onClick={() => { setPreview(undefined); clearFailure(); }}>返回修改</button>
          <button className="workspace-primary" disabled={busy} onClick={() => void create(preview)}>
            {busy ? "正在创建…" : failure ? "重试导入" : "导入为新问卷"}
          </button>
        </footer>
      </div> : <fieldset className="survey-file" disabled={busy}>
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
