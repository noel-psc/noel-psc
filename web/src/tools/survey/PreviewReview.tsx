import type { SurveyCondition, SurveyEdition, SurveyLanguage, SurveyProgressRequest, SurveyQuestion, SurveyRecord, SurveyRow } from "./api";
import type { AnswerPath } from "./core/answers";
import { answerKey, fieldOptions } from "./core/fields";
import { previewRecord, type TrialRecord } from "./previewAnswers";
import { conditionText, triggerLabel } from "./questionLabels";
import { ScoreBreakdown } from "./ScoreBreakdown";
import { scoredKeys } from "./scoring";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { answerFieldCount, blockLabel, predicates } from "./surveyModel";

interface ReviewProps {
  source: SurveyEdition;
  edition: SurveyEdition;
  questions: SurveyQuestion[];
  path: AnswerPath;
  language: SurveyLanguage;
  variant: "A" | "B";
  quote: SurveyProgressRequest["quote"];
  study: boolean;
  onCheck?: (record: TrialRecord) => void;
}

function answerText(q: SurveyQuestion, field: SurveyRecord["fields"][string], row?: SurveyRow) {
  if (field.status === "skipped") return "未触发";
  if (field.status === "blank") return "留空";
  const { value } = field;
  if (value === undefined) return "已填写文字";
  if (q.type === "rating") return `${value} 分`;
  const options = fieldOptions(q, row);
  if (Array.isArray(value)) {
    const selected: string[] = [];
    for (const [i, option] of options.entries()) if (value.includes(option.id)) selected.push(triggerLabel(option, i, row));
    return selected.join("、");
  }
  const at = options.findIndex(o => o.id === value);
  const title = triggerLabel(options[at], at, row);
  if (q.type !== "scale") return title;
  if (row?.special?.id === value) return `${title}（不计分）`;
  return title === String(at + 1) ? `${at + 1} 分` : `${at + 1} 分 · ${title}`;
}

export function PreviewReview({ source, edition, questions, path, language, variant, quote, study, onCheck }: ReviewProps) {
  const record = previewRecord(source, path, language, variant, quote);
  const visible = new Map(path.visible.map(({ question }) => [question.id, question]));
  // Conditions need all options, including hidden triggers. Only the labels
  // change to match the actual page and number a respondent saw.
  const references = record.order ? edition.pages.flatMap((page, index) => {
    let number = 0;
    return page.questions.map(q => {
      if (q.type === "material") return q;
      const shown = visible.has(q.id);
      if (shown) number++;
      if (q.label) return q;
      const prefix = edition.pages.length > 1 ? `第 ${index + 1} 页` : "";
      return { ...q, label: shown ? `${prefix}第 ${number} 题` : `未触发的「${q.title || q.id}」` };
    });
  }) : questions;
  const labels = new Map<string, string>();
  for (const q of questions) {
    if (q.type === "material") continue;
    if (q.rows) for (const row of q.rows) {
      const key = answerKey(q, row);
      labels.set(key, answerText(q, record.fields[key], row));
    } else labels.set(q.id, answerText(visible.get(q.id) ?? q, record.fields[q.id]));
  }
  const skipped = answerFieldCount(questions) - path.eligible;
  const max = Object.keys(record.scores).length;
  const english = language === "en";

  function rule(when: SurveyCondition) {
    const actual = predicates(when).map(p => labels.get(p.question)).join("、");
    return <p className="trial-note"><bdi>{conditionText(when, references)}</bdi>。本次：<bdi>{actual}</bdi></p>;
  }

  function answer(question: SurveyQuestion, row?: SurveyRow) {
    const key = answerKey(question, row);
    const field = record.fields[key];
    const reverse = row?.reverse ?? question.reverse;
    const level = row && field.rawScore !== undefined ? question.options!.find(o => o.id === field.value)!.title.trim() : undefined;
    return <p data-status={field.status}>
      {field.rawScore === undefined ? <>
        <bdi>{labels.get(key)}</bdi>{reverse && <small>　反向题项</small>}
      </> : <>
        {level && level !== String(field.rawScore) && <bdi>{level}　</bdi>}
        原分 {field.rawScore}，{reverse ? "反向" : "正向"}计分 {field.itemScore}
      </>}
      {study && field.code && <small>　分析码 {field.code}</small>}
      {Object.hasOwn(record.scores, key) && <small>　得 {record.scores[key]} 分</small>}
    </p>;
  }

  return <>
    <header role="status">
      <h2 lang={language}>{english ? "Preview complete" : "试填完成"}</h2>
      <p>已答 {path.answered} 项，留空 {path.eligible - path.answered} 项，未触发 {skipped} 项。</p>
      {max > 0 && <p>客观题 {record.score} / {max} 分</p>}
      <p className="trial-note">本次试填未提交答卷。</p>
    </header>
    {onCheck && <button type="button" className="site-btn-secondary" aria-haspopup="dialog" onClick={() => {
      const { order: _order, ...check } = record;
      onCheck(check);
    }}>保存为检查</button>}
    {study && <details>
      <summary>预演分析记录</summary>
      <p className="trial-note">分析包不含开放题原话。编号、载体和时长以实际回收为准。</p>
      <pre tabIndex={0} role="region" aria-label="分析字段">{JSON.stringify(record, null, 2)}</pre>
    </details>}
    {study && scoredKeys(source).size > 0 && <ScoreBreakdown edition={source} record={record} preview/>}
    <section aria-label="作答路径">
      {edition.pages.map((page, index) => <div key={index}>
        {edition.pages.length > 1 && <h3>第 {index + 1} 页　<bdi>{page.title}</bdi>{page.lockAfter && <small>　本页之后锁答</small>}</h3>}
        <ol>{page.questions.map(q => {
          const shown = visible.get(q.id);
          return <li key={q.id}>
            <h4><small>{record.order && !shown && !q.label ? "未触发" : blockLabel(references, questions.indexOf(q))}</small><bdi>{q.title || "未填标题"}</bdi></h4>
            {q.when && rule(q.when)}
            {q.type === "material" ? <p>{shown ? q.alternative !== undefined ? `已显示材料 ${variant}` : "已显示材料" : "未触发"}</p>
              : q.rows ? q.rows.map((row, i) => <div className="trial-row" key={row.id}>
                <p>{i + 1}. <bdi>{row.title || "未填行标题"}</bdi></p>
                {row.when && rule(row.when)}
                {answer(q, row)}
              </div>) : answer(q)}
            {!shown && !q.when && q.type === "single" && <p className="trial-note">没有可选项，本题跳过。</p>}
            {shown?.shuffleOptions && <div className="trial-note trial-options">
              本次选项顺序
              <ol lang={language}>{shown.options!.map((option, i) => {
                const value = record.fields[q.id].value;
                const chosen = Array.isArray(value) ? value.includes(option.id) : value === option.id;
                const title = (option.marks ? option.title : option.title.trim()) || (english ? `Option ${i + 1}` : `选项 ${i + 1}`);
                return <li key={option.id}>
                  <bdi><FormattedText text={title} marks={option.marks}/></bdi>{chosen && <small>（已选）</small>}
                  {option.image && <SurveyFigure image={option.image} review/>}
                </li>;
              })}</ol>
            </div>}
            {q.options?.map((o, i) => o.when && <div key={o.id} className="trial-note">
              选项「<bdi>{triggerLabel(o, i)}</bdi>」{shown?.options?.some(item => item.id === o.id) ? "已显示" : "未显示"}
              {rule(o.when)}
            </div>)}
          </li>;
        })}</ol>
      </div>)}
    </section>
  </>;
}
