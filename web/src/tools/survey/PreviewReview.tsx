import type { SurveyCondition, SurveyEdition, SurveyLanguage, SurveyProgressRequest, SurveyQuestion, SurveyRecord, SurveyRow } from "./api";
import type { AnswerPath } from "./core/answers";
import { answerKey, fieldOptions } from "./core/fields";
import { previewRecord, type TrialRecord } from "./previewAnswers";
import { conditionText, triggerLabel } from "./questionLabels";
import { answerFieldCount, blockLabel, predicates } from "./surveyModel";

interface ReviewProps {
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
  function label(id: string) {
    const at = options.findIndex(o => o.id === id);
    const title = triggerLabel(options[at], at, row);
    if (q.type !== "scale") return title;
    if (row?.special?.id === id) return `${title}（不计分）`;
    return title === String(at + 1) ? `${at + 1} 分` : `${at + 1} 分 · ${title}`;
  }
  return Array.isArray(value) ? value.map(label).join("、") : label(value);
}

export function PreviewReview({ edition, questions, path, language, variant, quote, study, onCheck }: ReviewProps) {
  const record = previewRecord(questions, path, language, variant, quote);
  const visible = new Map(path.visible.map(({ question }) => [question.id, question]));
  const labels = new Map<string, string>();
  for (const q of questions) {
    if (q.type === "material") continue;
    if (q.rows) for (const row of q.rows) {
      const key = answerKey(q, row);
      labels.set(key, answerText(q, record.fields[key], row));
    } else labels.set(q.id, answerText(q, record.fields[q.id]));
  }
  const skipped = answerFieldCount(questions) - path.eligible;
  const max = Object.keys(record.scores).length;
  const english = language === "en";

  function rule(when: SurveyCondition) {
    const actual = predicates(when).map(p => labels.get(p.question)).join("、");
    return <p className="trial-note"><bdi>{conditionText(when, questions)}</bdi>。本次：<bdi>{actual}</bdi></p>;
  }

  function answer(key: string) {
    const field = record.fields[key];
    return <p data-status={field.status}><bdi>{labels.get(key)}</bdi>
      {study && field.code && <small>　分析码 {field.code}</small>}
      {record.scores[key] !== undefined && <small>　得 {record.scores[key]} 分</small>}
    </p>;
  }

  return <>
    <header role="status">
      <h2 lang={language}>{english ? "Preview complete" : "试填完成"}</h2>
      <p>已答 {path.answered} 项，留空 {path.eligible - path.answered} 项，未触发 {skipped} 项。</p>
      {max > 0 && <p>客观题 {record.score} / {max} 分</p>}
      <p className="trial-note">本次试填未提交答卷。</p>
    </header>
    {onCheck && <button type="button" className="site-btn-secondary" aria-haspopup="dialog" onClick={() => onCheck(record)}>保存为检查</button>}
    {study && <details>
      <summary>预演分析记录</summary>
      <p className="trial-note">分析包不含开放题原话。编号、载体和时长以实际回收为准。</p>
      <pre tabIndex={0} role="region" aria-label="分析字段">{JSON.stringify(record, null, 2)}</pre>
    </details>}
    <section aria-label="作答路径">
      {edition.pages.map((page, index) => <div key={index}>
        {edition.pages.length > 1 && <h3>第 {index + 1} 页　<bdi>{page.title}</bdi>{page.lockAfter && <small>　本页之后锁答</small>}</h3>}
        <ol>{page.questions.map(q => {
          const shown = visible.get(q.id);
          return <li key={q.id}>
            <h4><small>{blockLabel(questions, questions.indexOf(q))}</small><bdi>{q.title || "未填标题"}</bdi></h4>
            {q.when && rule(q.when)}
            {q.type === "material" ? <p>{shown ? q.alternative !== undefined ? `已显示材料 ${variant}` : "已显示材料" : "未触发"}</p>
              : q.rows ? q.rows.map((row, i) => <div className="trial-row" key={row.id}>
                <p>{i + 1}. <bdi>{row.title || "未填行标题"}</bdi></p>
                {row.when && rule(row.when)}
                {answer(answerKey(q, row))}
              </div>) : answer(q.id)}
            {!shown && !q.when && q.type === "single" && <p className="trial-note">没有可选项，本题跳过。</p>}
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
