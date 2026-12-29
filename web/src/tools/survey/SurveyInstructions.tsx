import { useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import type { SurveyDefinition } from "./api";
import { researchExample } from "./researchExample";
import { studyExample } from "./studyExample";
import { downloadSurvey, serializeSurvey } from "./surveyFiles";
import { materialLimit, optionTitleLimit, questionLabelLimit, questionTitleLimit } from "./surveyModel";
import "./survey-library.css";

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

function instructions(revision: boolean) {
  const task = revision
    ? "请按我的修改要求修订问卷。以我从原卷最新导出的完整文稿为准。如果还没有这份文稿或修改要求，请先向我索取，不能用旧稿或示例代替。"
    : "请将我的原稿或制卷要求整理成一份问卷。若我只发了这份说明，请先向我索取原稿或制卷要求。";
  return `${task}
请只处理已脱敏且允许外发的内容。不要包含答卷、个人信息、凭证或发放信息。
保留原稿的措辞、题序、分页、行列对应关系、各语言独有的题目和材料分段。只采用原稿或我的要求中明确指定的规则，不推测必答、跳题、锁答、计分、摘引范围或材料分组。
修改已有文稿时，必须保留各语言版本的标识和归属，沿用题目、材料、选项、行、维度及随机组的原标识。改文字、改题号或调整顺序都不要重命名标识。新增内容使用新标识，不占用已删内容的标识。保留所有未要求修改的内容，包括其他语言版本、图文、显示条件和计分规则。核对每处引用和文字样式区间，避免改动影响其他题。收到导入错误报告时，结合最新文稿修正对应问题。
遇到歧义、缺项、引用冲突或无法表达的规则，先列出原文和待确认事项，暂不生成文件。全部明确后只输出一份完整的 UTF-8 Markdown 问卷正文，最多 1 MiB，不省略未改部分，不加解释、差异标记或代码围栏。

新稿首行 # 卷名，下一行 > survey:3。每页以 ## 页名 开始。已有第 1、2 版单页文稿请保留原版本（> survey:1 或 > survey:2）和页名，若需要新功能请先确认升级。
第 3 版可分页。要锁定本页及之前的回答，在页名下一行单独写 > lock，末页不能锁答。有英文版时在中文版结束后单独写 > english，下一行 # 英文卷名，不再写版本。不要自行翻译、补题或合并两版。
第 3 版只在指定填写外观或封面时，在版本后、首个页名前顶格写一行 > appearance {"design":"album","palette":"cyanotype","font":"serif","progress":"bar"}。两版共用版式 design（album 选片、walk 漫步、letter 回信）、色板 palette（cyanotype 蓝晒、letter 信笺）、标题字体 font（serif 宋体）、进度 progress（bar 在数字旁加进度条、hidden 隐藏本页已答数）和布局 layout（focus 页内逐题，不为此拆页）。各字段独立，不能根据版式推断色板或逐题填写。默认值省略。没有设置就省略整行，不写空对象、CSS 或网址。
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

以下两份独立示例仅供按需查阅格式。只使用原稿或制卷要求需要的功能，不能把示例的内容、标识或设置套入问卷。
${serializeSurvey(studyExample, "md")}
另一个独立文件演示研究计分。
${serializeSurvey(scoringExample, "md")}`;
}

export function Templates() {
  return <details className="survey-templates">
    <summary>模板与格式说明</summary>
    <p>《城市观察体验回访》示范单页问卷、矩阵和量表。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(researchExample, "md")}><Download size={15} aria-hidden />Markdown 模板</button>
      <button type="button" onClick={() => downloadSurvey(researchExample, "json")}><Download size={15} aria-hidden />JSON 模板</button>
    </div>
    <p>《渡口导览阅读研究》示范双语分页、锁答和随机材料，文件含两份正文与计分键。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(studyExample, "md")}><Download size={15} aria-hidden />研究卷 Markdown</button>
      <button type="button" onClick={() => downloadSurvey(studyExample, "json")}><Download size={15} aria-hidden />研究卷 JSON</button>
    </div>
    <p>《纸月岛寻路体验》用虚构题目演示反向计分、加权均分和总分。实际问卷请按研究方案设置。</p>
    <div>
      <button type="button" onClick={() => downloadSurvey(scoringExample, "md")}><Download size={15} aria-hidden />计分示例 Markdown</button>
      <button type="button" onClick={() => downloadSurvey(scoringExample, "json")}><Download size={15} aria-hidden />计分示例 JSON</button>
    </div>
    <p>Markdown 文稿以 <code># 卷名</code> 开头，下一行写版本号（如 <code>&gt; survey:3</code>），每页以 <code>## 页名</code> 开始。JSON 请按模板填写，答卷分析包不能导入。</p>
    <p>交给外部 AI 前，请先脱敏并确认文稿可以外发。私有计分键可在导入后补填。</p>
  </details>;
}

function creationGuide() { return instructions(false); }
function revisionGuide() { return instructions(true); }

export function CopyInstructions({ revision = false }: { revision?: boolean }) {
  return <CopyText label={revision ? "复制 AI 修订说明" : "复制 AI 制卷说明"} text={revision ? revisionGuide : creationGuide} />;
}

type CopySource = string | (() => string);

export function CopyText({ label, text }: { label: string; text: CopySource }) {
  const [result, setResult] = useState<{ source: CopySource; manual?: string }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const attempt = useRef(0);
  const current = result?.source === text ? result : undefined;
  const copied = current && !current.manual;

  useLayoutEffect(() => {
    if (!current) return;
    if (field.current) {
      field.current.focus();
      return;
    }
    const timer = window.setTimeout(() => setResult(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [current]);

  async function copy() {
    const id = ++attempt.current;
    const value = typeof text === "function" ? text() : text;
    setResult(undefined);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (id === attempt.current) setResult({ source: text, manual: value });
      return;
    }
    if (id === attempt.current) setResult({ source: text });
  }

  return <>
    <button type="button" className="site-control survey-copy" aria-label={label} onClick={copy}>
      {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      <span className="survey-copy-label">
        <span className={copied ? "invisible" : undefined}>{label}</span>
        {copied && <span>已复制</span>}
      </span>
    </button>
    <span className="sr-only" role="status">{copied && "已复制到剪贴板。"}</span>
    {current?.manual && <label className="survey-copy-manual">浏览器未允许复制，请手动复制下方文字。
      <textarea ref={field} className="site-input" readOnly rows={5} spellCheck={false} value={current.manual} onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}
