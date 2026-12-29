import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyAnalysis, type SurveyBatch, type SurveyDefinition, type SurveyEdition, type SurveyLanguage, type SurveyStudyStats } from "./api";
import { ScoreBreakdown } from "./ScoreBreakdown";
import { scoredKeys } from "./scoring";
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

interface ReviewPage extends SurveyAnalysis {
  cursors: number[];
  index: number;
}

interface ReviewRequest {
  cursors: number[];
  last: boolean;
  error?: string;
}

function ReviewScores({ code, batch, language, edition, onUnauthorized }: Omit<ExportProps, "definition"> & {
  language: SurveyLanguage; edition: SurveyEdition;
}) {
  const [page, setPage] = useState<ReviewPage>();
  const [request, setRequest] = useState<ReviewRequest>();
  const revision = useRef(0);
  useLayoutEffect(() => () => { revision.current++; }, []);

  function close() {
    revision.current++;
    setPage(undefined);
    setRequest(undefined);
  }

  // Keep only the current page and the cursors needed to return to newer pages.
  async function load(cursors: number[], last = false) {
    const current = ++revision.current;
    setRequest({ cursors, last });
    try {
      const data = await surveyApi.analysis(code, batch.id, false, cursors.at(-1), language);
      if (current !== revision.current) return;
      if (data.items.some(record => record.language !== language)) {
        setRequest({ cursors, last, error: "答卷语言与当前入口不符，请重新读取。" });
        return;
      }
      setPage({ ...data, cursors, index: last ? data.items.length - 1 : 0 });
      setRequest(undefined);
    } catch (cause) {
      if (current !== revision.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        close();
        onUnauthorized();
        return;
      }
      const error = cause instanceof ApiError && cause.status === 404
        ? "这批问卷已过期或被删除。" : "读取答卷失败，请检查网络后重试。";
      setRequest({ cursors, last, error });
    }
  }

  function controls({ items, index, cursors, nextBefore }: ReviewPage) {
    const loading = request !== undefined && !request.error;
    const previous = cursors.length > 0;
    const next = nextBefore !== undefined;
    const { id, variant } = items[index];
    function nextPage() {
      if (nextBefore !== undefined) void load([...cursors, nextBefore]);
    }
    function select(at: number) {
      if (at < 0) return void load(cursors.slice(0, -1), true);
      if (at === items.length) return nextPage();
      setRequest(undefined);
      setPage({ items, cursors, nextBefore, index: at });
    }
    return <div className="survey-score-pager">
      <div className="survey-batch-row">
        <div className="survey-record-field">研究编号
          {items.length === 1 ? <code>{id}</code> : <div className="site-input survey-record-picker">
            <code aria-hidden>{id}</code><ChevronDown size={16} aria-hidden/>
            <select aria-label="研究编号" value={id} disabled={loading} onChange={event => select(event.currentTarget.selectedIndex)}>
              {items.map(record => <option key={record.id} value={record.id}>{record.id}</option>)}
            </select>
          </div>}
        </div>
        {(previous || next || items.length > 1) && <div className="survey-link-actions">
          <button type="button" className="site-btn-secondary" disabled={loading || !index && !previous}
            onClick={() => select(index - 1)}>上一份</button>
          <button type="button" className="site-btn-secondary" disabled={loading || index === items.length - 1 && !next}
            onClick={() => select(index + 1)}>下一份</button>
        </div>}
      </div>
      <div className="survey-batch-row">
        <p className="survey-batch-note" role="status">{language === "en" ? "英文" : "中文"}入口{variant && ` · 材料 ${variant}`}
          {(previous || next || items.length > 1) && `，第 ${cursors.length + 1} 页，本页第 ${index + 1} / ${items.length} 份，最新在前`}</p>
        {(previous || next) && <div className="survey-link-actions">
          <button type="button" className="site-btn-secondary" disabled={loading || !previous}
            onClick={() => void load(cursors.slice(0, -1))}>上一页</button>
          <button type="button" className="site-btn-secondary" disabled={loading || !next}
            onClick={nextPage}>下一页</button>
        </div>}
      </div>
    </div>;
  }

  const record = page?.items[page.index];
  return <>
    <button type="button" className="site-btn-secondary" aria-haspopup="dialog" onClick={() => void load([])}>逐份核分</button>
    {(page || request) && <Modal wide title="逐份核分" onClose={close}>
      {page && record && controls(page)}
      {request && (request.error ? <div className="survey-batch-row">
        <p role="alert" className="workspace-error">{request.error}</p>
        <button type="button" className="site-btn-secondary" onClick={() => void load(request.cursors, request.last)}>重试</button>
      </div> : <p role="status">正在读取答卷…</p>)}
      {page && !record && <p role="status">这个入口还没有收到答卷。</p>}
      {record && <ScoreBreakdown key={record.id} edition={edition} record={record}/>}
    </Modal>}
  </>;
}

export function StudyResults({ stats, total, askQuote, language, ...props }: ExportProps & {
  stats: SurveyStudyStats; total: number; askQuote: boolean; language: SurveyLanguage;
}) {
  const [downloading, setDownloading] = useState(false);
  const { status, concealed, error } = useWorkspace();
  const edition = language === "en" ? props.definition.english : props.definition;
  const review = total > 0 && status?.unlocked && !concealed && !error && edition && scoredKeys(edition).size > 0 &&
    <ReviewScores key={`${props.code}:${props.batch.id}:${language}`} {...props} language={language} edition={edition}/>;
  const download = <button className="site-btn-secondary" type="button" onClick={() => setDownloading(true)}>导出研究数据</button>;
  const max = Object.keys(stats.correctCounts).length;
  const { allow, deny, unset } = stats.quoteCounts;
  const { web, wechat, unknown } = stats.clientCounts;
  return <section aria-label="研究进度" className="survey-study">
    <div className="survey-batch-row">
      <div>开始 {stats.started} 份，未交回 {stats.started - total} 份</div>
      {review ? <div className="survey-link-actions">{review}{download}</div> : download}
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
