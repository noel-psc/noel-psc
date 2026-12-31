import { useLayoutEffect, useRef, useState } from "react";
import { Modal } from "../../components/Modal";
import type { SurveyBatch, SurveyDefinition, SurveyLanguage, SurveyStudyStats } from "./api";
import { purposeNames, type StudyFileFormat } from "./studyData";
import type { ExportUpdate, RecordExport } from "./recordDownload.worker";
import { saveSurveyFile } from "./saveSurveyFile";
import { ResponseReview } from "./ResponseReview";
import { hasShuffle } from "./shuffle";

interface ExportProps {
  code: string;
  batch: SurveyBatch;
  definition: SurveyDefinition;
  onUnauthorized: () => void;
}

const files = {
  xlsx: ["答卷 Excel", "概览、逐份回答、选项统计和变量说明。计分另表存放。"],
  csv: ["答卷表 CSV", "用于数据处理。保留选项编码、作答状态与已配置的分数，不含文字原文。"],
  json: ["分析包 JSON", "含发布时的完整文稿、规则和逐份记录，适合程序读取。"],
  quotes: ["获准摘引 JSON", "只含本人同意且在许可范围内的回答。引用前请去除身份线索。"],
} as const;

function RecordDownload({ code, batch, definition, onUnauthorized, close }: ExportProps & { close: () => void }) {
  const [format, setFormat] = useState<StudyFileFormat | "xlsx">("xlsx");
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

  function download(selected: RecordExport["format"]) {
    if (pending.current) return;
    const withText = selected !== "bundle" && internal;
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
        const name = `${withText ? "内部原话-" : ""}${purpose}-${batch.id.slice(-5)}-${kind}-${batch.title}`;
        if (data.file instanceof Blob) saveSurveyFile(name, selected === "bundle" ? "zip" : "xlsx", data.file);
        else saveSurveyFile(name, selected === "csv" ? "csv" : "json", data.file);
        close();
      };
      task.postMessage({ code, batch, definition, format: selected, internal: withText } satisfies RecordExport);
    } catch (cause) {
      if (!(cause instanceof DOMException)) throw cause;
      fail(0);
    }
  }

  return <Modal title="导出答卷" onClose={close}>
    <p><bdi>{batch.title}</bdi> · {purpose} {batch.id.slice(-5)}</p>
    <p className="survey-batch-note">{batch.englishId ? "包含中文和英文两个入口的已交答卷。" : "包含本批次已交答卷。"}以开始读取时为准。</p>
    {progress ? <div className="survey-batch-row mt-4">
      <p role="status">{progress}</p>
      <button type="button" className="site-btn-secondary" onClick={close}>取消</button>
    </div> : <>
    <div className="study-bundle">
      <div>
        <strong>Excel 和 AI 分析数据</strong>
        <p className="survey-batch-note">一份 ZIP，附逐选项明细、题本和分析说明。不含开放题原话。交给团队或 AI 前，请确认题文和数据可外发。</p>
      </div>
      <button type="button" className="workspace-primary" onClick={() => download("bundle")}>下载分析包</button>
    </div>
    {error && <p role="alert" className="workspace-error">{error}</p>}
    <fieldset className="study-formats">
      <legend>单独下载</legend>
      {(["xlsx", "csv", "json", "quotes"] as const).map(key => (key !== "quotes" || hasQuotes) && <label key={key}>
        <input type="radio" name="study-file" aria-label={files[key][0]} checked={format === key}
          onChange={() => { setFormat(key); setInclude(false); setError(""); }}/>
        <span>{files[key][0]}<small>{files[key][1]}</small></span>
      </label>)}
      {mayInclude && <label>
        <input type="checkbox" checked={include} onChange={event => setInclude(event.target.checked)} aria-label="包含开放题原文"/>
        <span>包含开放题原文<small>仅供本次内部使用。包括未授权公开摘引的回答，不能据此公开或转发。</small></span>
      </label>}
    </fieldset>
    {format !== "quotes" && !internal && hasText && <p className="survey-batch-note">本文件不含开放题原话。</p>}
    {format !== "quotes" && (hasShuffle(definition) || definition.english && hasShuffle(definition.english)) &&
      <p className="survey-batch-note">随机顺序只记录最终题序和选项顺序，不含改答前的分支。</p>}
    <p className="survey-batch-note">下载的文件不受工作台口令保护，到期不会自动删除。</p>
    <div className="survey-batch-row mt-4">
      <button type="button" className="site-control px-3" onClick={close}>取消</button>
      <button type="button" className="site-btn-secondary" onClick={() => download(format)}>
        {internal ? "下载内部存档" : "下载文件"}
      </button>
    </div>
    </>}
  </Modal>;
}

export function RecordActions({ total, language, ...props }: ExportProps & { total: number; language: SurveyLanguage }) {
  const [downloading, setDownloading] = useState(false);
  const edition = language === "en" ? props.definition.english : props.definition;
  return <div className="survey-link-actions record-actions">
    {total > 0 && edition && <ResponseReview code={props.code} batch={props.batch} edition={edition}
      language={language} onUnauthorized={props.onUnauthorized}/>}
    <button className="workspace-primary" type="button" aria-haspopup="dialog" onClick={() => setDownloading(true)}>导出答卷</button>
    {downloading && <RecordDownload {...props} close={() => setDownloading(false)}/>}
  </div>;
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
