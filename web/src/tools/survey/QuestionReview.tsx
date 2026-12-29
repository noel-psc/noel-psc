import { useState } from "react";
import type { SurveyEdition, SurveyQuestion } from "./api";
import { conditionText, typeNames } from "./questionLabels";
import { scoringItems } from "./scoring";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { blockPosition } from "./surveyModel";

function MaterialReview({ question: q }: { question: SurveyQuestion }) {
  const [second, setSecond] = useState(false);
  const image = second ? q.alternativeImage : q.image;
  return <div className="survey-file-body">
    {q.alternative !== undefined && <div className="site-segmented" role="group" aria-label="核对材料正文">
      <button type="button" aria-pressed={!second} onClick={() => setSecond(false)}>正文 A</button>
      <button type="button" aria-pressed={second} onClick={() => setSecond(true)}>正文 B</button>
    </div>}
    <p><bdi><FormattedText text={second ? q.alternative! : q.body!} marks={second ? q.alternativeMarks : q.bodyMarks}/></bdi></p>
    {image && <SurveyFigure image={image}/>}
  </div>;
}

function shufflePeers(question: SurveyQuestion, questions: SurveyQuestion[]) {
  const peers: string[] = [];
  for (const [index, other] of questions.entries()) {
    if (other.id === question.id || other.shuffleGroup !== question.shuffleGroup) continue;
    const { label, number } = blockPosition(questions, index);
    peers.push(other.label ? `${label}（第 ${number} 题）` : label);
  }
  return peers.join("、");
}

export function DimensionReview({ edition, language }: { edition: SurveyEdition; language?: string }) {
  if (!edition.dimensions) return null;
  const fields = new Map(scoringItems(edition).map(item => [item.field, item]));
  return <section>
    <h4 data-review-page={`${language ?? ""}dimensions`} tabIndex={-1}>{language ?? "来源"}研究计分</h4>
    <ol>{edition.dimensions.map(d => <li key={d.id}>
      <p><bdi>{d.title}</bdi></p>
      <small>{d.method === "mean" ? "加权均分" : "加权总分"}，共 {d.items.length} 项，
        {d.minimum && d.minimum < d.items.length ? `至少 ${d.minimum} 项有效时出分` : "全部有效时出分"}</small>
      <ul>{d.items.map(({ field, weight = 1 }) => {
        const item = fields.get(field)!;
        return <li key={field}>
          <bdi>{item.label}</bdi>　<bdi>{item.title.trim() ? item.title : "未填标题"}</bdi>
          <small>{item.levels} 档，{item.reverse ? "反向" : "正向"}计分，权重 {weight}</small>
        </li>;
      })}</ul>
    </li>)}</ol>
  </section>;
}

export function QuestionReview({ question: q, questions }: { question: SurveyQuestion; questions: SurveyQuestion[] }) {
  return <>
    {q.type === "material" ? <small>{q.alternative !== undefined ? "阅读材料，每人随机看到一份正文" : "阅读材料，不计入题数"}</small> : <small>
      {typeNames[q.type]}{q.type === "rating" && "（1–5 分）"} · {q.rows && "默认"}{q.required ? "必答" : "选答"}
      {q.maxSelections && `，${q.rows ? "每行" : ""}最多选 ${q.maxSelections} 项`}
      {q.reverse && "，反向计分（原分 1–5 对应题项分 5–1）"}
      {q.quote && "，提交时征求匿名摘引许可"}
    </small>}
    {q.when && <p className="survey-file-rule"><bdi>{conditionText(q.when, questions)}</bdi></p>}
    {q.shuffleGroup && <p className="survey-file-rule">与<bdi>{shufflePeers(q, questions)}</bdi>随机交换位置</p>}
    {q.type === "material" ? <MaterialReview question={q}/> : q.image && <SurveyFigure image={q.image}/>}
    {q.options && <ul>{q.options.map((o, column) => <li key={o.id}>
      {q.type === "scale" && o.title.trim() !== String(column + 1) && `${column + 1} 分　`}
      <bdi><FormattedText text={o.title} marks={o.marks}/></bdi>{o.exclusive && "（互斥，只能单独选）"}
      {o.code && `（分析码 ${o.code}）`}{q.correct === o.id && "（正确答案，1 分）"}
      {q.shuffleOptions?.includes(o.id) && "（随机换位）"}
      {o.image && <SurveyFigure image={o.image}/>}
      {o.when && <p className="survey-file-rule"><bdi>{conditionText(o.when, questions)}</bdi></p>}
    </li>)}</ul>}
    {q.rows && <dl>{q.rows.map((row, index) => <div key={row.id}>
      <dt>第 {index + 1} 行</dt>
      <dd><bdi><FormattedText text={row.title} marks={row.marks}/></bdi>{row.required !== undefined && (row.required ? "（必答）" : "（选答）")}
        {row.reverse && `（反向计分，原分 1–${q.options!.length} 对应题项分 ${q.options!.length}–1）`}
        {row.image && <SurveyFigure image={row.image}/>}
      </dd>
      {row.when && <dd className="survey-file-rule"><bdi>{conditionText(row.when, questions)}</bdi></dd>}
      {row.special && <dd>特殊选项「<bdi><FormattedText text={row.special.title} marks={row.special.marks}/></bdi>」
        {row.special.code && `，分析码 ${row.special.code}`}{q.type === "scale" && "，算已答，不计分"}
        {row.special.image && <SurveyFigure image={row.special.image}/>}
      </dd>}
    </div>)}</dl>}
  </>;
}
