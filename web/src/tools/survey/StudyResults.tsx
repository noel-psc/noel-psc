import { useLayoutEffect, useRef, useState } from "react";
import { Modal } from "../../components/Modal";
import type { SurveyBatch, SurveyDefinition, SurveyStudyStats } from "./api";
import { purposeNames } from "./studyData";
import { summaryCsv, type EditionSummary } from "./resultSummary";
import type { ExportUpdate, RecordExport } from "./recordDownload.worker";
import { saveSurveyFile } from "./saveSurveyFile";
import { ResponseReview } from "./ResponseReview";
import { hasShuffle } from "./shuffle";

interface ExportProps {
  code: string;
  batch: SurveyBatch;
  definition: SurveyDefinition;
  records: boolean;
  summary: EditionSummary;
  onUnauthorized: () => void;
}

type Format = RecordExport["format"] | "summary";
const files = {
  bundle: ["分析包 ZIP", "给 AI 和团队分析，含 Excel、逐选项明细、题本和分析说明。"],
  xlsx: ["答卷 Excel", "逐份核对回答、选项统计和计分。"],
  summary: ["统计汇总 CSV", "只看当前语言的统计，不含逐份答卷、原话或正确答案。"],
  csv: ["答卷表 CSV", "每份一行，保留选项编码、作答状态和分数。"],
  json: ["分析包 JSON", "发布时的完整文稿、规则和逐份记录。"],
  quotes: ["获准摘引 JSON", "只含本人同意摘引的指定回答。引用前请去除身份线索。"],
} as const;

function RecordDownload({ code, batch, definition, records, summary, onUnauthorized, close }: ExportProps & { close: () => void }) {
  const [format, setFormat] = useState<Format>(records ? "bundle" : "summary");
  const [include, setInclude] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<string>();
  const pending = useRef<Worker | null>(null);
  useLayoutEffect(() => () => {
    pending.current?.terminate();
    pending.current = null;
  }, []);
  const editions = [definition, definition.english];
  const hasQuotes = editions.some(edition => edition?.pages.some(p => p.questions.some(q => q.quote)));
  const hasText = editions.some(edition => edition?.pages.some(p => p.questions.some(q => q.type === "short" || q.type === "long")));
  const mayInclude = batch.individual && hasText && (format === "xlsx" || format === "json");
  const internal = !!mayInclude && include;
  const purpose = batch.purpose ? purposeNames[batch.purpose] : "问卷";

  const language = summary.language === "en" ? "英文" : "中文";
  const aggregate = format === "summary";

  function download() {
    if (pending.current) return;
    if (format === "summary") {
      saveSurveyFile(`${language}汇总-${batch.id.slice(-5)}-${summary.title}`, "csv", summaryCsv(batch, summary));
      close();
      return;
    }
    const selected = format;
    setError("");
    setProgress("正在读取答卷…");
    function fail(status: number) {
      pending.current?.terminate();
      pending.current = null;
      if (status === 401 || status === 403) return onUnauthorized();
      setProgress(undefined);
      setError(status === 404 ? "这批问卷或答卷已过期或被删除。" : "导出未完成，未保存文件。请检查网络后重试。");
    }
    try {
      const task = new Worker(new URL("./recordDownload.worker.ts", import.meta.url), { type: "module" });
      pending.current = task;
      task.onerror = task.onmessageerror = () => { if (pending.current === task) fail(0); };
      task.onmessage = ({ data }: MessageEvent<ExportUpdate>) => {
        if (pending.current !== task) return;
        if ("count" in data) return setProgress(data.packing
          ? `已读取 ${data.count} 份，正在生成${selected === "bundle" ? "分析包" : "文件"}…`
          : `已读取 ${data.count} 份…`);
        if ("error" in data) return fail(data.error);
        if (document.hidden) return close();
        const kind = selected === "bundle" ? "分析包" : selected === "xlsx" ? "原始答卷" : files[selected][0].split(" ")[0];
        const name = `${internal ? "内部原话-" : ""}${purpose}-${batch.id.slice(-5)}-${kind}-${batch.title}`;
        if (data.file instanceof Blob) saveSurveyFile(name, selected === "bundle" ? "zip" : "xlsx", data.file);
        else saveSurveyFile(name, selected === "csv" ? "csv" : "json", data.file);
        close();
      };
      task.postMessage({ code, batch, definition, format: selected, internal } satisfies RecordExport);
    } catch (cause) {
      if (!(cause instanceof DOMException)) throw cause;
      fail(0);
    }
  }

  function option(key: Format) {
    const [name, description] = files[key];
    return <label key={key}>
      <input type="radio" name="study-file" aria-label={name} checked={format === key}
        onChange={() => { setFormat(key); setInclude(false); setError(""); }} />
      <span>{name}<small>{description}</small></span>
    </label>;
  }

  return <Modal title="导出数据" onClose={close}>
    <p><bdi>{aggregate ? summary.title : batch.title}</bdi> · {purpose} {batch.id.slice(-5)}</p>
    {progress ? <p role="status" className="mt-4">{progress}</p> : <>
      {records && <fieldset className="study-formats">
        <legend className="sr-only">导出格式</legend>
        {option("bundle")}
        {option("xlsx")}
        {summary.total > 0 && option("summary")}
        <details>
          <summary>其他格式{(format === "csv" || format === "json" || format === "quotes") && <span> · {files[format][0]}</span>}</summary>
          {option("csv")}
          {option("json")}
          {hasQuotes && option("quotes")}
        </details>
      </fieldset>}
      <div className="study-scope" aria-live="polite">
        {aggregate ? <>
          {!records && <p><strong>统计汇总 CSV</strong> · 不含逐份答卷或原话</p>}
          <p>{language}入口 · 已回收 {summary.total} 份 · 统计于 {new Date(summary.asOf).toLocaleString("zh-CN")}</p>
          <p>要纳入新答卷，请先刷新结果。分享前请检查题文和小样本是否可能暴露个人信息。</p>
        </> : <>
          <p>{batch.englishId ? "中英文两个入口" : "本批次"} · 以开始读取时已交回的答卷为准。</p>
          {mayInclude && <label><input type="checkbox" checked={include} onChange={event => setInclude(event.target.checked)} />包含开放题原文</label>}
          {internal ? <p className="workspace-error">含未授权公开摘引的回答，仅供内部存档，不得转发。</p> :
            format !== "quotes" && hasText && <p>不含开放题原话。</p>}
          {format === "bundle" && <p>交给团队或 AI 前，请确认题文和数据可外发。</p>}
          {format !== "quotes" && (hasShuffle(definition) || definition.english && hasShuffle(definition.english)) &&
            <p>只记录最终题序和选项顺序，不含改答前的分支。</p>}
        </>}
        <p>下载后无法撤回，文件不会自动删除。</p>
      </div>
      {error && <p role="alert" className="workspace-error">{error}</p>}
    </>}
    <div className="survey-batch-row mt-4">
      <button type="button" className="site-control px-3" onClick={close}>取消</button>
      {!progress && <button type="button" className="workspace-primary" onClick={download}>
        {aggregate ? "下载汇总 CSV" : internal ? "下载内部存档" : format === "bundle" ? "下载分析包" : "下载文件"}
      </button>}
    </div>
  </Modal>;
}

export function RecordActions(props: ExportProps) {
  const [downloading, setDownloading] = useState(false);
  const { language, total } = props.summary;
  const edition = language === "en" ? props.definition.english : props.definition;
  return <>
    {props.records && total > 0 && edition && <ResponseReview code={props.code} batch={props.batch} edition={edition}
      language={language} onUnauthorized={props.onUnauthorized}/>}
    <button className="workspace-primary" type="button" aria-haspopup="dialog" onClick={() => setDownloading(true)}>导出数据</button>
    {downloading && <RecordDownload {...props} close={() => setDownloading(false)}/>}
  </>;
}

export function StudyResults({ stats, total, askQuote }: { stats: SurveyStudyStats; total: number; askQuote: boolean }) {
  const max = Object.keys(stats.correctCounts).length;
  const { allow, deny, unset } = stats.quoteCounts;
  const { web, wechat, unknown } = stats.clientCounts;
  return <section aria-label="回收情况" className="survey-study">
    <p>开始 {stats.started} 份，未交回 {stats.started - total} 份</p>
    {total > 0 && <p className="survey-batch-note">已交回：网页 {web} 份，微信小程序 {wechat} 份{unknown > 0 && `，未记录载体 ${unknown} 份`}。</p>}
    {stats.variants.length > 0 && <div>
      <table className="study-variants" aria-label="材料分配与呈现">
        <thead><tr><th scope="col">材料</th><th scope="col">已分配</th><th scope="col">已呈现</th><th scope="col">已交回</th></tr></thead>
        <tbody>{stats.variants.map(row => <tr key={row.variant}>
          <th scope="row">{row.variant}</th><td>{row.assigned}</td><td>{row.shown}</td><td>{row.submitted}</td>
        </tr>)}</tbody>
      </table>
      <p className="survey-batch-note">呈现指填写页已显示材料，不能证明读完。分配按语言分别计数，交回人数可能不相等。</p>
    </div>}
    {max > 0 && <p>客观题均分　<strong>{total ? (stats.scoreTotal / total).toFixed(2) : "—"}</strong> ／ {max} 分</p>}
    {askQuote && <p>匿名摘引　允许 {allow} 份，拒绝 {deny} 份，未选 {unset} 份</p>}
  </section>;
}
