import type { SurveyQuestion } from "./api";
import { conditionText, typeNames } from "./questionLabels";

export function QuestionReview({ question: q, questions }: { question: SurveyQuestion; questions: SurveyQuestion[] }) {
  return <>
    {q.type === "material" ? <small>{q.alternative !== undefined ? "阅读材料，每人随机看到一份正文" : "阅读材料，不计入题数"}</small> : <small>
      {typeNames[q.type]}{q.type === "rating" && "（1–5 分）"} · {q.rows && "默认"}{q.required ? "必答" : "选答"}
      {q.maxSelections && `，${q.rows ? "每行" : ""}最多选 ${q.maxSelections} 项`}
      {q.quote && "，提交时征求匿名摘引许可"}
    </small>}
    {q.when && <p className="survey-file-rule"><bdi>{conditionText(q.when, questions)}</bdi></p>}
    {q.body !== undefined && <p className="survey-file-body">{q.alternative !== undefined && <strong>正文 A</strong>}<bdi>{q.body}</bdi></p>}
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
  </>;
}
