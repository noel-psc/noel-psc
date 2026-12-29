import type { RevisionChange, RevisionDiff, RevisionItem } from "./revisionDiff";
import "./survey-revision-diff.css";

function Comparison({ before, after, whole }: RevisionChange & { whole?: boolean }) {
  const long = (before?.length ?? 0) + (after?.length ?? 0) > 160 || before?.includes("\n") || after?.includes("\n");
  if (long) return <details>
    <summary>{before === undefined ? "查看新增内容" : after === undefined ? "查看删除内容" : "展开原稿和修订稿"}</summary>
    {before !== undefined && <p><span>原稿</span><bdi>{before || "未填写"}</bdi></p>}
    {after !== undefined && <p><span>修订稿</span><bdi>{after || "未填写"}</bdi></p>}
  </details>;
  return <>
    {before !== undefined && <bdi className="revision-before">{before || "未填写"}</bdi>}
    {before !== undefined && after !== undefined && <><span className="sr-only">改为</span><span aria-hidden="true"> → </span></>}
    {after !== undefined && <bdi>{after || "未填写"}</bdi>}
    {!whole && after === undefined && <span className="revision-removed">（删除）</span>}
    {!whole && before === undefined && <span className="revision-added">（新增）</span>}
  </>;
}

function Changes({ changes, whole }: { changes: RevisionChange[]; whole?: boolean }) {
  if (!changes.length) return null;
  return <dl className="revision-fields">{changes.map((change, i) => <div key={i}>
    <dt>
      {change.subject && change.subject !== changes[i - 1]?.subject && <bdi>{change.subject}</bdi>}
      <span>{change.label}</span>
    </dt>
    <dd><Comparison {...change} whole={whole}/></dd>
  </div>)}</dl>;
}

function Items({ items }: { items: RevisionItem[] }) {
  return items.map(({ action, label, id, title, changes }) => {
    const fold = changes.length > 10;
    const whole = action === "新增" || action === "删除";
    return <section className="revision-item" key={id}>
      <h5><span className={action === "删除" ? "revision-removed" : "revision-added"}>{action}</span> {label}
        <small>（{id}）</small>{title && <bdi>{title}</bdi>}
      </h5>
      <Changes changes={fold ? changes.slice(0, 4) : changes} whole={whole}/>
      {fold && <details>
        <summary>其余 {changes.length - 4} 处改动</summary>
        <Changes changes={changes.slice(4)} whole={whole}/>
      </details>}
    </section>;
  });
}

export function SurveyRevisionDiff({ diff }: { diff: RevisionDiff }) {
  if (!diff.changed) return <p>与当前草稿相同，没有改动。</p>;
  return <div className="survey-revision-diff">
    <p>{diff.summary}</p>
    {diff.warnings.map(warning => <p className="revision-removed" key={warning}>{warning}</p>)}
    {diff.sections.map(section => <section key={section.label}>
      <h3>{section.label}</h3>
      <Changes changes={section.changes}/>
      {section.groups.map(({ label, changes, items }) => <section className="revision-group" key={label}>
        <h4><bdi>{label}</bdi></h4>
        <Changes changes={changes}/>
        {items.length <= 6 ? <Items items={items}/> : <>
          <Items items={items.slice(0, 4)}/>
          <details>
            <summary>其余 {items.length - 4} 项</summary>
            <Items items={items.slice(4)}/>
          </details>
        </>}
      </section>)}
    </section>)}
  </div>;
}
