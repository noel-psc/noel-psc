import { useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyBatch, type SurveyDefinition, type SurveyStudyStats } from "./api";
import { purposeNames, studyFile, type StudyFileFormat } from "./studyData";
import { saveSurveyFile } from "./saveSurveyFile";
import { hasShuffle } from "./shuffle";

interface ExportProps {
  code: string;
  batch: SurveyBatch;
  definition: SurveyDefinition;
  onUnauthorized: () => void;
}

const files = {
  json: ["分析包 JSON", "含问卷原文、两组材料、计分键和逐份答案，不含开放题原话。"],
  csv: ["答卷表 CSV", "每行一份答卷。用题目和行标识对齐两版，保留选项值、作答状态与得分，不含原话。"],
  quotes: ["获准摘引 JSON", "仅含明确同意且列入许可范围的原话。公开引用前还要检查文字中是否有身份线索。"],
} as const;

function StudyDownload({ code, batch, definition, onUnauthorized, close }: ExportProps & { close: () => void }) {
  const [format, setFormat] = useState<StudyFileFormat>("json");
  const [error, setError] = useState("");
  const [count, setCount] = useState<number>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const hasQuotes = [definition, definition.english].some(edition => edition?.pages.some(page => page.questions.some(q => q.quote)));

  async function download() {
    setError("");
    setCount(0);
    const out = studyFile(batch, definition, format);
    try {
      let before: number | undefined;
      let received = 0;
      do {
        const page = await surveyApi.analysis(code, batch.id, format === "quotes", before);
        if (!mounted.current) return;
        out.append(page.items);
        received += page.items.length;
        setCount(received);
        before = page.nextBefore;
      } while (before !== undefined);
      const name = `${purposeNames[batch.purpose!]}-${batch.id.slice(-5)}-${files[format][0].split(" ")[0]}-${batch.title}`;
      saveSurveyFile(name, format === "csv" ? "csv" : "json", out.finish());
      close();
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) return onUnauthorized();
      setCount(undefined);
      setError(cause instanceof ApiError && cause.status === 404 ? "这批问卷已过期或被删除。" : "未能读完本批次，未生成文件。请检查网络后重试。");
    }
  }
  return <Modal title="导出研究数据" onClose={close}>
    <p>{purposeNames[batch.purpose!]} · {batch.id.slice(-5)}　{batch.englishId ? "中英文两个入口" : "中文入口"}的已交答卷</p>
    <fieldset className="study-formats" disabled={count !== undefined}>
      <legend className="sr-only">文件内容</legend>
      {(["json", "csv", "quotes"] as const).map(key => (key !== "quotes" || hasQuotes) && <label key={key}>
        <input type="radio" name="study-file" aria-label={files[key][0]} checked={format === key}
          onChange={() => { setFormat(key); setError(""); }}/>
        <span>{files[key][0]}<small>{files[key][1]}</small></span>
      </label>)}
    </fieldset>
    {format !== "quotes" && (hasShuffle(definition) || definition.english && hasShuffle(definition.english)) &&
      <p className="survey-batch-note">启用随机顺序的版本会列出每份答卷的最终题序和选项顺序，不含改答前的分支。</p>}
    <p className="survey-batch-note">文件保存到本机后不再受工作台口令保护。摘引许可不代表可以转发答卷。</p>
    {error && <p role="alert" className="workspace-error">{error}</p>}
    <div className="survey-batch-row mt-4">
      <button type="button" className="site-control px-3" onClick={close}>取消</button>
      {count === undefined ? <button type="button" className="workspace-primary" onClick={() => void download()}>下载文件</button>
        : <p role="status">已读取 {count} 份…</p>}
    </div>
  </Modal>;
}

export function StudyResults({ stats, total, askQuote, ...props }: ExportProps & {
  stats: SurveyStudyStats; total: number; askQuote: boolean;
}) {
  const [downloading, setDownloading] = useState(false);
  const { concealed, error } = useWorkspace();
  const max = Object.keys(stats.correctCounts).length;
  const { allow, deny, unset } = stats.quoteCounts;
  const { web, wechat, unknown } = stats.clientCounts;
  return <section aria-label="研究进度" className="survey-study">
    <div className="survey-batch-row">
      <div>开始 {stats.started} 份，未交回 {stats.started - total} 份</div>
      <button className="site-btn-secondary" type="button" onClick={() => setDownloading(true)}>导出研究数据</button>
    </div>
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
    {downloading && !concealed && !error && <StudyDownload {...props} close={() => setDownloading(false)}/>}
  </section>;
}
