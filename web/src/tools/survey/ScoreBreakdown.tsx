import type { ReactNode } from "react";
import type { SurveyEdition, SurveyRecord } from "./api";
import { triggerLabel } from "./questionLabels";
import { scoringItems, type ScoringItem } from "./scoring";
import "./survey-score-review.css";

type ScoreRecord = Pick<SurveyRecord, "language" | "dimensions" | "fields">;

function ItemTable({ name, weighted, children }: { name: string; weighted?: boolean; children: ReactNode }) {
  return <table aria-label={name} data-weighted={weighted}>
    <thead><tr>
      <th scope="col">题项</th><th scope="col">原答</th><th scope="col">原分</th>
      <th scope="col">方向</th><th scope="col">题项分</th>{weighted && <th scope="col">权重</th>}
    </tr></thead>
    <tbody>{children}</tbody>
  </table>;
}

export function ScoreBreakdown({ edition, record, preview = false }: {
  edition: SurveyEdition; record: ScoreRecord; preview?: boolean;
}) {
  const members = new Set<string>();
  for (const dimension of edition.dimensions ?? []) for (const { field } of dimension.items) members.add(field);
  const byField = new Map<string, ScoringItem>();
  const standalone: ScoringItem[] = [];
  for (const item of scoringItems(edition)) {
    if (members.has(item.field)) byField.set(item.field, item);
    else if (item.reverse) standalone.push(item);
  }

  // Resolve the actual choice by ID, independently of the recorded numeric score.
  function original({ question, row, field }: ScoringItem) {
    const { status, value, code } = record.fields[field];
    if (status === "skipped") return "未触发";
    if (status === "blank") return "留空";
    if (!row) return `${value} 分`;
    if (row.special && value === row.special.id) return <>
      <bdi lang={record.language}>{triggerLabel(row.special, -1, row)}</bdi>
      <small>特殊选项，不计分{code !== undefined && <span>（分析码 {code}）</span>}</small>
    </>;
    const index = question.options!.findIndex(option => option.id === value);
    return <bdi lang={record.language}>{triggerLabel(question.options![index], index, row)}</bdi>;
  }

  function itemRow(item: ScoringItem, weight?: number) {
    const { rawScore, itemScore } = record.fields[item.field];
    return <tr key={item.field}>
      <th scope="row"><small><bdi>{item.label}</bdi>　1–{item.levels} 分</small><bdi lang={record.language}>{item.title}</bdi></th>
      <td><span aria-hidden>原答 </span>{original(item)}</td>
      <td><span aria-hidden>原分 </span>{rawScore ?? "—"}</td>
      <td><span aria-hidden>方向 </span>{item.reverse ? "反向" : "正向"}</td>
      <td><span aria-hidden>题项分 </span>{itemScore ?? "—"}</td>
      {weight !== undefined && <td><span aria-hidden>权重 </span>{weight}{itemScore === undefined && <small>未计入</small>}</td>}
    </tr>;
  }

  return <section className="survey-score-review" aria-label="计分明细" tabIndex={preview ? undefined : 0}>
    {preview && <h3>计分明细</h3>}
    {edition.dimensions?.map(({ id, title, method, minimum, items }) => {
      const result = record.dimensions![id];
      const mean = method === "mean";
      return <details key={id} open={!preview}>
        <summary>
          <bdi lang={record.language}>{title}</bdi>
          <strong>{result.score === undefined ? `有效项不足，未出${mean ? "均分" : "总分"}` :
            `${mean ? "均分" : "总分"} ${result.score.toFixed(2)}`}</strong>
          <span className="survey-score-facts">
            <span>有效 {result.valid} / {items.length} 项</span>
            <span>门槛 {minimum ?? items.length} 项</span>
            <span>加权和 {result.weightedSum}</span>
            <span>有效权重和 {result.weight}{mean && "（分母）"}</span>
          </span>
        </summary>
        <ItemTable name={`${title}题项`} weighted>
          {items.map(({ field, weight }) => itemRow(byField.get(field)!, weight ?? 1))}
        </ItemTable>
      </details>;
    })}
    {standalone.length > 0 && <details open={!preview}>
      <summary>单独反向计分　{standalone.length} 项</summary>
      <ItemTable name="单独反向计分">{standalone.map(item => itemRow(item))}</ItemTable>
    </details>}
  </section>;
}
