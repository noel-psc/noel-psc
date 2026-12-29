import { useCallback, useState } from "react";
import { Modal } from "../../components/Modal";
import { useSurveyReport } from "./useSurveyReport";
import { useWorkspace } from "../../access/WorkspaceSession";
import { surveyApi, type SurveyBatch, type SurveyLanguage, type SurveyQuestion } from "./api";
import { RecordActions, StudyResults } from "./StudyResults";
import { conditionText, typeNames } from "./questionLabels";
import { isMultipleType } from "./core/fields";
import { percent, summarizeEdition, summaryCsv, type EditionSummary, type FieldSummary } from "./resultSummary";
import { saveSurveyFile } from "./saveSurveyFile";

interface BatchProps {
  code: string;
  batch: SurveyBatch;
  onUnauthorized: () => void;
}

const time = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });

interface FeedbackProps extends BatchProps {
  language: SurveyLanguage;
  questionId: string;
  cursors: number[];
  onPage: (cursors: number[]) => void;
}

function FeedbackPage({ code, batch, language, questionId, cursors, onPage, onUnauthorized }: FeedbackProps) {
  const before = cursors.at(-1);
  const load = useCallback(() => surveyApi.comments(code, batch.id, questionId, before, language), [code, batch.id, questionId, before, language]);
  const { value, error, reload } = useSurveyReport(load, onUnauthorized);
  if (error) return <div className="survey-batch-row">
    <p role="alert" className="workspace-error">{error}</p>
    <button type="button" className="site-btn-secondary" onClick={reload}>重试</button>
  </div>;
  if (!value) return <p role="status">正在读取文字反馈…</p>;
  const { items, nextBefore } = value;
  return <>
    <div className="survey-batch-row my-3">
      <p role="status" className="survey-batch-note">第 {cursors.length + 1} 页，最新在前</p>
      {(before !== undefined || nextBefore !== undefined) && <div className="flex gap-2">
        <button type="button" className="site-btn-secondary" disabled={!cursors.length}
          onClick={() => onPage(cursors.slice(0, -1))}>上一页</button>
        <button type="button" className="site-btn-secondary" disabled={nextBefore === undefined}
          onClick={() => nextBefore !== undefined && onPage([...cursors, nextBefore])}>下一页</button>
      </div>}
    </div>
    {items.length ? <ol className="survey-feedback-list" tabIndex={0} aria-label="文字反馈">
      {items.map((text, index) => <li key={index}>
        {value.permitted && <p className="survey-batch-note">{value.permitted[index] ? "已同意匿名摘引" : "仅供分析，不可摘引"}</p>}
        <bdi>{text}</bdi>
      </li>)}
    </ol> : <p>这一页没有文字反馈。</p>}
  </>;
}

function Feedback({ question, label, onClose, ...batch }: BatchProps & {
  language: SurveyLanguage;
  question: SurveyQuestion;
  label: string;
  onClose: () => void;
}) {
  const [cursors, setCursors] = useState<number[]>([]);
  return <Modal wide title={`${label}文字反馈`} onClose={onClose}>
    <p dir="auto" className="font-medium">{question.title}</p>
    <FeedbackPage key={cursors.at(-1) ?? "first"} {...batch} questionId={question.id} cursors={cursors} onPage={setCursors} />
  </Modal>;
}

function DimensionSummary({ dimensions }: { dimensions: EditionSummary["dimensions"] }) {
  return <section className="survey-result survey-dimensions" aria-labelledby="survey-dimension-heading">
    <h3 id="survey-dimension-heading">维度汇总</h3>
    <ol>{dimensions.map(({ id, title, method, minimum, members, stats }) => <li key={id}>
      <div className="survey-batch-row">
        <h4><bdi>{title}</bdi></h4>
        <p className="survey-answer-counts">
          <span>已出分 {stats?.scored ?? "—"} 份</span><span>未出分 {stats?.missing ?? "—"} 份</span>
        </p>
      </div>
      <div className="survey-score-stats">
        <span>均分 <strong>{stats?.mean?.toFixed(2) ?? "—"}</strong></span>
        <span>中位数 <strong>{stats?.median?.toFixed(2) ?? "—"}</strong></span>
        <span>样本标准差 <strong>{stats?.deviation?.toFixed(2) ?? "—"}</strong></span>
      </div>
      <details className="survey-breakdown">
        <summary>{method}，{minimum === members.length ? `${minimum} 项须全部有效` : `${members.length} 项中至少 ${minimum} 项有效`}</summary>
        <ul className="survey-dimension-members">{members.map(member => <li key={member.field}>
          <span><bdi>{member.label}</bdi>　<bdi>{member.title}</bdi></span>
          <span className="survey-batch-note">{member.direction}，权重 {member.weight}</span>
        </li>)}</ul>
      </details>
    </li>)}</ol>
    <p className="survey-batch-note">按已出分的答卷统计。少于 2 份时不计算样本标准差。</p>
  </section>;
}

function Counts({ item }: { item: FieldSummary }) {
  const { eligible, answered, blank, skipped, stats, base, special } = item;
  return <>
    <div className="survey-batch-row">
      <p className="survey-answer-rate">作答率 {eligible ? `${answered}/${eligible}（${percent.format(answered / eligible)}）` : "—（无适用答卷）"}</p>
      <p className="survey-answer-counts survey-batch-note">
        <span>适用 {eligible} 份</span><span>已答 {answered} 份</span>
        <span>留空 {blank} 份</span><span>未触发 {skipped} 份</span>
      </p>
    </div>
    {stats && <div className="survey-score-stats">
      <span>{stats.direction ? "原分均值" : "均分"} <strong>{stats.mean?.toFixed(2) ?? "—"}</strong></span>
      <span>{stats.direction && "原分"}中位数 <strong>{stats.median?.toFixed(2) ?? "—"}</strong></span>
      <span>{stats.direction && "原分"}样本标准差 <strong>{stats.deviation?.toFixed(2) ?? "—"}</strong></span>
      <span>有效评分 {base} 份</span>
      {stats.direction && <span className="survey-item-score">{stats.direction}计分，题项分均值 <strong>{stats.itemMean?.toFixed(2) ?? "—"}</strong></span>}
    </div>}
    {special && <p><bdi>{special.title}</bdi> {special.count} 份{stats && "（不计分）"}</p>}
  </>;
}

function Distribution({ question, item }: { question: SurveyQuestion; item: FieldSummary }) {
  const { base, special } = item;
  const rating = question.type === "rating";
  const scale = question.type === "scale";
  return <figure>
    <figcaption className="survey-batch-note mb-2">
      {rating ? (item.stats?.direction ? "原分分布" : "评分分布")
        : !base ? (scale ? "暂无有效评分" : "暂无有效选择")
        : special ? `选择人数 / 有效${scale ? "评分" : "选择"}人数（不含「${special.title}」）` : "选择人数 / 作答人数"}
      {base > 0 && isMultipleType(question.type) && "，多选比例之和可能超过 100%。"}
      {question.options?.some(option => option.when) && "。选项因前答而异，比例按本题全部作答人数计算。"}
    </figcaption>
    <ol className="survey-distribution" data-rating={rating}>
      {item.options.map(({ id, title, count, score }) => {
        const share = base ? count / base : undefined;
        return <li key={id}>
          <bdi>{scale && title.trim() !== String(score) ? `${score} 分 · ${title}` : title}</bdi>
          <span aria-hidden className="survey-distribution-track">
            {share !== undefined && <span style={{ width: `${100 * share}%` }} />}
          </span>
          <span>{rating || !base ? `${count} 份` : `${count} / ${base}`}</span>
          <span className="survey-batch-note">{share === undefined ? "—" : percent.format(share)}</span>
        </li>;
      })}
    </ol>
  </figure>;
}

function GridRowResult({ question, index, item, questions }: {
  question: SurveyQuestion; index: number; item: FieldSummary; questions: SurveyQuestion[];
}) {
  const row = item.row!;
  const heading = `survey-result-${item.id}`;
  return <section className="survey-result-row" aria-labelledby={heading}>
    <div>
      <h4 id={heading}>{index + 1}. <bdi>{row.title}</bdi></h4>
      <p className="survey-batch-note">{(row.required ?? question.required) ? "必答" : "选答"}
        {row.when && <>，{conditionText(row.when, questions)}</>}
      </p>
    </div>
    <Counts item={item}/>
    <details className="survey-breakdown">
      <summary>{item.stats?.direction ? "原分分布" : "选项分布"}</summary>
      <Distribution question={question} item={item}/>
    </details>
  </section>;
}

function SummaryDownload({ batch, summary, close }: {
  batch: SurveyBatch; summary: EditionSummary; close: () => void;
}) {
  const language = summary.language === "en" ? "英文" : "中文";
  const suffix = batch.id.slice(-5);
  function download() {
    saveSurveyFile(`${language}汇总-${suffix}-${summary.title}`, "csv", summaryCsv(batch, summary));
    close();
  }
  return <Modal title="导出汇总" onClose={close}>
    <div className="space-y-3">
      <p><strong><bdi>{summary.title}</bdi></strong><br/>{language}入口 · 批次 {suffix} · 已回收 {summary.total} 份</p>
      <p className="survey-batch-note">统计于 {time.format(new Date(summary.asOf))}。如需纳入新答卷，请先刷新结果。</p>
      <p>按题和矩阵行列出作答人数与选项分布{summary.hasScoring && "、原分和题项分均值"}{summary.dimensions.length > 0 && "，另附维度规则和汇总"}。不含逐份答卷、开放题原话或正确答案。</p>
      <p className="survey-batch-note">文件含题文和选项，下载后无法撤回。分享前请检查小样本是否可能暴露个人信息。</p>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="site-btn-secondary" onClick={close}>取消</button>
        <button type="button" className="workspace-primary" onClick={download}>下载汇总 CSV</button>
      </div>
    </div>
  </Modal>;
}

export function SurveyBatchResults(props: BatchProps) {
  const [language, setLanguage] = useState<SurveyLanguage>("zh");
  return <>
    {props.batch.englishId && <div className="site-segmented study-language" role="group" aria-label="结果语言">
      <button type="button" aria-pressed={language === "zh"} onClick={() => setLanguage("zh")}>中文入口</button>
      <button type="button" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>英文入口</button>
    </div>}
    <EditionResults key={language} {...props} language={language}/>
  </>;
}

function EditionResults({ language, ...props }: BatchProps & { language: SurveyLanguage }) {
  const { code, batch, onUnauthorized } = props;
  const { concealed, error: sessionError } = useWorkspace();
  const load = useCallback(() => surveyApi.results(code, batch.id, language), [code, batch.id, language]);
  const { value, error, reload } = useSurveyReport(load, onUnauthorized);
  const [feedback, setFeedback] = useState<{ question: SurveyQuestion; label: string }>();
  const [exporting, setExporting] = useState(false);
  if (error) return <div className="survey-batch-row">
    <p className="workspace-error" role="alert">{error}</p>
    <button type="button" className="site-btn-secondary" onClick={reload}>刷新结果</button>
  </div>;
  if (!value) return <p role="status">正在读取结果…</p>;

  const summary = summarizeEdition(value, language);
  const { questions } = summary;
  return <>
    <div className="survey-batch-row">
      <div>
        <p role="status" className="survey-result-total">已回收 {value.total} 份</p>
        <p className="survey-batch-note">统计于 <time dateTime={value.asOf}>{time.format(new Date(value.asOf))}</time></p>
      </div>
      <div className="survey-link-actions">
        <button className="site-btn-secondary" type="button" onClick={reload}>刷新结果</button>
        {value.total > 0 && <button className="site-btn-secondary" type="button" aria-haspopup="dialog" onClick={() => setExporting(true)}>导出汇总</button>}
      </div>
    </div>
    {exporting && !concealed && !sessionError && <SummaryDownload batch={batch} summary={summary} close={() => setExporting(false)}/>}
    {batch.individual || value.study ? !concealed && !sessionError &&
      <RecordActions {...props} language={language} definition={value.definition} total={value.total}/> :
      <p className="survey-batch-note">本批次按原告知只提供选项和评分汇总，文字反馈可逐题查看。新发批次可逐份查看。</p>}
    {value.study && <StudyResults stats={value.study} total={value.total} askQuote={questions.some(q => q.quote)}/>}
    {!value.total && <p className="survey-batch-note">{batch.englishId ? "这个入口" : "这批问卷"}还没有收到答卷。</p>}
    {summary.dimensions.length > 0 && <DimensionSummary dimensions={summary.dimensions}/>}
    <ol>
      {summary.groups.map(({ question, label, fields }) => {
        const { when, type, rows } = question;
        const item = fields[0];
        return <li className="survey-result" key={question.id}>
          <div>
            <h3 id={`survey-result-${question.id}`}>{label}　<bdi>{question.title}</bdi></h3>
            <p className="survey-batch-note">
              {typeNames[type]}，{rows ? `共 ${rows.length} 行` : question.required ? "必答" : "选答"}
              {question.maxSelections && `，${rows ? "每行" : ""}最多选 ${question.maxSelections} 项`}
              {when && <>，{conditionText(when, questions)}</>}
            </p>
            {question.correct && value.study && <p className="study-key">
              正确选项「<bdi>{question.options!.find(o => o.id === question.correct)!.title}</bdi>」　
              答对 {value.study.correctCounts[question.id]} 份{value.total > 0 && `（${percent.format(value.study.correctCounts[question.id] / value.total)}）`}
            </p>}
          </div>
          {rows ? fields.map((field, i) => <GridRowResult key={field.id} question={question} index={i}
            item={field} questions={questions}/>) : <>
            <Counts item={item}/>
            {type === "short" || type === "long" ? item.answered > 0 &&
              <button type="button" className="site-btn-secondary justify-self-start" aria-describedby={`survey-result-${question.id}`}
                onClick={() => setFeedback({ question, label })}>查看文字反馈</button>
              : <Distribution question={question} item={item} />}
          </>}
        </li>;
      })}
    </ol>
    {feedback && !concealed && !sessionError && <Feedback {...props} language={language} {...feedback} onClose={() => setFeedback(undefined)} />}
  </>;
}
