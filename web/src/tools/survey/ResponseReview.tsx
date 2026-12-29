import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyQuestion, type SurveyAnalysis, type SurveyBatch, type SurveyEdition, type SurveyLanguage,
  type SurveyOriginals, type SurveyRecord } from "./api";
import { triggerLabel } from "./questionLabels";
import { answerText, recordFields, type RecordField } from "./recordFields";
import { ScoreBreakdown } from "./ScoreBreakdown";
import { scoredKeys } from "./scoring";
import { purposeNames } from "./studyData";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { allQuestions, blockLabel } from "./surveyModel";
import "./survey-records.css";

interface ReviewProps {
  code: string;
  batch: SurveyBatch;
  language: SurveyLanguage;
  edition: SurveyEdition;
  onUnauthorized: () => void;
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

interface OriginalRequest {
  texts?: SurveyOriginals[string];
  error?: string;
}

interface EditionInfo {
  fields: RecordField[];
  questions: SurveyQuestion[];
  material?: SurveyQuestion;
  prose: RecordField[];
  objectives: RecordField[];
  scored: boolean;
}

function describeEdition(edition: SurveyEdition): EditionInfo {
  const fields = recordFields(edition);
  const questions = allQuestions(edition);
  return {
    fields, questions,
    material: questions.find(q => q.alternative !== undefined),
    prose: fields.filter(({ question }) => question.type === "short" || question.type === "long"),
    objectives: fields.filter(({ question }) => question.correct),
    scored: scoredKeys(edition).size > 0,
  };
}

function DisplayOrder({ questions, order, language }: {
  questions: SurveyQuestion[]; order: NonNullable<SurveyRecord["order"]>; language: SurveyLanguage;
}) {
  return <details className="survey-record-detail">
    <summary>本份显示顺序</summary>
    {order.pages.map((ids, page) => <div key={page}>
      <p>第 {page + 1} 页{ids.length === 0 && "，没有显示题目或材料"}</p>
      <ol>{ids.map(id => {
        const index = questions.findIndex(q => q.id === id);
        const q = questions[index];
        return <li key={id}>
          <bdi>{blockLabel(questions, index)}</bdi>　<bdi lang={language}>{q.title}</bdi>
          {Object.hasOwn(order.options, id) && <div>选项顺序
            <ol lang={language}>{order.options[id].map(option => {
              const at = q.options!.findIndex(o => o.id === option);
              return <li key={option}><bdi>{triggerLabel(q.options![at], at)}</bdi></li>;
            })}</ol>
          </div>}
        </li>;
      })}</ol>
    </div>)}
  </details>;
}

function Answers({ fields, record, edition, texts, scoring = false }: {
  fields: RecordField[]; record: SurveyRecord; edition: SurveyEdition; texts?: SurveyOriginals[string]; scoring?: boolean;
}) {
  const { language } = record;
  return <ol className="survey-record-answers">{fields.map(({ key, label, question, row, page }, i) => {
    const field = record.fields[key];
    const first = fields[i - 1]?.question !== question;
    const original = texts && (question.type === "short" || question.type === "long") && field.status === "answered"
      && Object.hasOwn(texts, key) ? texts[key] : undefined;
    const correct = scoring && question.options!.find(o => o.id === question.correct);
    return <li key={key} data-first={first}>
      {!scoring && edition.pages.length > 1 && fields[i - 1]?.page !== page && <p className="survey-record-page">
        第 {page} 页　<bdi lang={language}>{edition.pages[page - 1].title}</bdi>
      </p>}
      {first && <h4>{!row && <small><bdi>{label}</bdi></small>}
        <bdi lang={language}><FormattedText text={question.title} marks={question.marks}/></bdi>
      </h4>}
      {row && <p className="survey-record-row"><small><bdi>{label}</bdi></small>
        <bdi lang={language}><FormattedText text={row.title} marks={row.marks}/></bdi>
      </p>}
      {original === undefined ? <p data-status={field.status}>
        {scoring && "原答　"}<bdi lang={field.status === "answered" ? language : undefined}>{answerText(question, field, row)}</bdi>
        {field.code !== undefined && <small>分析码 {field.code}</small>}
      </p> : <>
        <p className="survey-batch-note">{question.quote && record.quote === "allow" ? "已同意匿名摘引" : "仅供分析，不可摘引"}</p>
        <p className="survey-record-text" dir="auto">{original}</p>
      </>}
      {correct && <p>正确答案　<bdi lang={language}>{correct.title}</bdi><strong>得 {record.scores[key]} 分</strong></p>}
    </li>;
  })}</ol>;
}

function RawAnswers({ record, edition, info, texts }: {
  record: SurveyRecord; edition: SurveyEdition; info: EditionInfo; texts?: SurveyOriginals[string];
}) {
  const { material } = info;
  const { language, variant, order } = record;
  const second = variant === "B";
  const image = second ? material?.alternativeImage : material?.image;
  return <>
    {material && variant && <details className="survey-record-detail">
      <summary>材料 {variant}　<bdi lang={language}>{material.title}</bdi></summary>
      <div lang={language}>
        {image && <SurveyFigure image={image} review/>}
        <p className="survey-record-text" dir="auto"><FormattedText text={second ? material.alternative! : material.body!}
          marks={second ? material.alternativeMarks : material.bodyMarks}/></p>
      </div>
    </details>}
    {order && <DisplayOrder questions={info.questions} order={order} language={language}/>}
    <Answers fields={info.fields} edition={edition} record={record} texts={texts}/>
  </>;
}

export function ResponseReview({ code, batch, language, edition, onUnauthorized }: ReviewProps) {
  const [page, setPage] = useState<ReviewPage>();
  const [request, setRequest] = useState<ReviewRequest>();
  const [originals, setOriginals] = useState<OriginalRequest>();
  const [scoring, setScoring] = useState(false);
  const reads = useRef({ page: 0, prose: 0 });
  const record = page?.items[page.index];
  const viewing = !!record;
  const info = useMemo(() => viewing ? describeEdition(edition) : undefined, [viewing, edition]);
  const loading = request !== undefined && !request.error;
  const canRead = batch.individual && info && record && info.prose.some(({ key }) => record.fields[key].status === "answered");

  function hideOriginals() {
    reads.current.prose++;
    setOriginals(undefined);
  }

  useLayoutEffect(() => {
    const requests = reads.current;
    function conceal() { if (document.hidden) hideOriginals(); }
    document.addEventListener("visibilitychange", conceal);
    return () => {
      document.removeEventListener("visibilitychange", conceal);
      requests.page++;
      requests.prose++;
    };
  }, []);

  function close() {
    reads.current.page++;
    hideOriginals();
    setPage(undefined);
    setRequest(undefined);
    setScoring(false);
  }

  function unauthorized(cause: unknown) {
    if (!(cause instanceof ApiError) || cause.status !== 401 && cause.status !== 403) return false;
    close();
    onUnauthorized();
    return true;
  }

  async function readOriginals() {
    if (!canRead || loading) return;
    const current = ++reads.current.prose;
    setOriginals({});
    setRequest(undefined);
    try {
      const data = await surveyApi.originals(code, batch.id, [record.id]);
      if (current !== reads.current.prose) return;
      const texts = data[record.id];
      if (!texts || info.prose.some(({ key }) => record.fields[key].status === "answered" && !Object.hasOwn(texts, key))) {
        setOriginals({ error: "没有读到完整的原话，请重试。" });
        return;
      }
      setOriginals({ texts });
    } catch (cause) {
      if (current !== reads.current.prose || unauthorized(cause)) return;
      const error = cause instanceof ApiError && cause.status === 404
        ? "这份答卷已过期或被删除。" : "读取原话失败，请检查网络后重试。";
      setOriginals({ error });
    }
  }

  // Keep only the current page and the cursors needed to return to newer pages.
  async function load(cursors: number[], last = false) {
    const current = ++reads.current.page;
    hideOriginals();
    setRequest({ cursors, last });
    try {
      const data = await surveyApi.analysis(code, batch.id, false, cursors.at(-1), language);
      if (current !== reads.current.page) return;
      if (data.items.some(item => item.language !== language)) {
        setRequest({ cursors, last, error: "答卷语言与当前入口不符，请重新读取。" });
        return;
      }
      setPage({ ...data, cursors, index: last ? data.items.length - 1 : 0 });
      setRequest(undefined);
    } catch (cause) {
      if (current !== reads.current.page || unauthorized(cause)) return;
      const error = cause instanceof ApiError && cause.status === 404
        ? "这批问卷已过期或被删除。" : "读取答卷失败，请检查网络后重试。";
      setRequest({ cursors, last, error });
    }
  }

  function controls(current: ReviewPage) {
    const { items, index, cursors, nextBefore } = current;
    const previous = cursors.length > 0;
    const next = nextBefore !== undefined;
    const multiple = previous || next || items.length > 1;
    const { id, variant } = items[index];
    function nextPage() {
      if (nextBefore !== undefined) void load([...cursors, nextBefore]);
    }
    function select(at: number) {
      if (at < 0) return void load(cursors.slice(0, -1), true);
      if (at === items.length) return nextPage();
      hideOriginals();
      setRequest(undefined);
      setPage({ ...current, index: at });
    }
    return <div className="survey-record-pager">
      <div className="survey-batch-row">
        <div className="survey-record-field">答卷编号
          {items.length === 1 ? <code>{id}</code> : <div className="site-input survey-record-picker">
            <code aria-hidden>{id}</code><ChevronDown size={16} aria-hidden/>
            <select aria-label="答卷编号" value={id} disabled={loading} onChange={event => select(event.currentTarget.selectedIndex)}>
              {items.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
          </div>}
        </div>
        {multiple && <div className="survey-link-actions">
          <button type="button" className="site-btn-secondary" disabled={loading || !index && !previous}
            onClick={() => select(index - 1)}>上一份</button>
          <button type="button" className="site-btn-secondary" disabled={loading || index === items.length - 1 && !next}
            onClick={() => select(index + 1)}>下一份</button>
        </div>}
      </div>
      <div className="survey-batch-row">
        <p className="survey-batch-note" role="status">{language === "en" ? "英文" : "中文"}入口{variant && ` · 材料 ${variant}`}
          {multiple && `，第 ${cursors.length + 1} 页，本页第 ${index + 1} / ${items.length} 份，最新在前`}</p>
        {(previous || next) && <div className="survey-link-actions">
          <button type="button" className="site-btn-secondary" disabled={loading || !previous}
            onClick={() => void load(cursors.slice(0, -1))}>上一页</button>
          <button type="button" className="site-btn-secondary" disabled={loading || !next}
            onClick={nextPage}>下一页</button>
        </div>}
      </div>
    </div>;
  }

  return <>
    <button type="button" className="site-btn-secondary" aria-haspopup="dialog" onClick={() => void load([])}>查看答卷</button>
    {(page || request) && <Modal wide title="查看答卷" onClose={close}>
      <div className="survey-record-review">
        {page && record && controls(page)}
        {request && (request.error ? <div className="survey-batch-row">
          <p role="alert" className="workspace-error">{request.error}</p>
          <button type="button" className="site-btn-secondary" onClick={() => void load(request.cursors, request.last)}>重试</button>
        </div> : <p role="status">正在读取答卷…</p>)}
        {page && !record && <p role="status">这个入口还没有收到答卷。</p>}
        {record && info && <>
          <div className="survey-batch-row survey-record-heading">
            <h3><bdi lang={language}>{edition.title}</bdi></h3>
            {(info.scored || info.objectives.length > 0) && <div className="site-segmented" role="group" aria-label="答卷内容">
              <button type="button" aria-pressed={!scoring} onClick={() => setScoring(false)}>原始回答</button>
              <button type="button" aria-pressed={scoring} onClick={() => { hideOriginals(); setScoring(true); }}>计分明细</button>
            </div>}
          </div>
          <section className="survey-record-content" tabIndex={0} key={`${record.id}-${scoring}`}
            aria-label={scoring ? "答卷计分" : "原始回答"}>
            {scoring ? <>
              {info.objectives.length > 0 && <>
                <h4>客观题 {record.score} / {info.objectives.length} 分</h4>
                <Answers fields={info.objectives} edition={edition} record={record} scoring/>
              </>}
              {info.scored && <ScoreBreakdown edition={edition} record={record}/>}
            </> : <>
              {canRead && <div className="survey-batch-row survey-record-originals">
                <p className="survey-batch-note">原话仅供本次{batch.purpose ? purposeNames[batch.purpose] : "调查"}内部使用。
                  {record.quote === "allow" ? "只可匿名摘引已获同意的回答。" : "本份原话不可摘引。"}</p>
                <button type="button" className="site-btn-secondary" disabled={loading}
                  onClick={originals ? hideOriginals : readOriginals}>{originals ? "收起原话" : "查看本份原话"}</button>
                {originals && (originals.error ? <div className="survey-batch-row">
                  <p className="workspace-error" role="alert">{originals.error}</p>
                  <button type="button" className="site-btn-secondary" onClick={readOriginals}>重试</button>
                </div> : !originals.texts && <p role="status">正在读取原话…</p>)}
              </div>}
              <RawAnswers edition={edition} info={info} record={record} texts={originals?.texts}/>
            </>}
          </section>
        </>}
      </div>
    </Modal>}
  </>;
}
