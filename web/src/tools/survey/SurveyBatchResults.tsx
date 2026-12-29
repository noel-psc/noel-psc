import { useCallback, useEffect, useState } from "react";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { useWorkspace } from "../../access/WorkspaceSession";
import { surveyApi, type SurveyBatch, type SurveyLanguage, type SurveyQuestion, type SurveyResults, type SurveyRow } from "./api";
import { StudyResults } from "./StudyResults";
import { conditionText, typeNames } from "./questionLabels";
import { answerKey, isMultipleType } from "./core/fields";
import { allQuestions, blockLabel, editionFor } from "./surveyModel";

interface BatchProps {
  code: string;
  batch: SurveyBatch;
  onUnauthorized: () => void;
}

const PERCENT = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

function useBatchRead<T>(load: () => Promise<T>, onUnauthorized: () => void) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    load().then((data) => {
      if (active) setValue(data);
    }, (cause) => {
      if (!active) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) onUnauthorized();
      else if (cause instanceof ApiError && cause.status === 404) setError("这批问卷已过期或被删除，请重新打开问卷。");
      else setError("读取失败，请检查网络后重试。");
    });
    return () => { active = false; };
  }, [attempt, load, onUnauthorized]);

  function reload() {
    setValue(undefined);
    setError("");
    setAttempt((previous) => previous + 1);
  }
  return { value, error, reload };
}

interface FeedbackProps extends BatchProps {
  language: SurveyLanguage;
  questionId: string;
  cursors: number[];
  onPage: (cursors: number[]) => void;
}

function FeedbackPage({ code, batch, language, questionId, cursors, onPage, onUnauthorized }: FeedbackProps) {
  const before = cursors.at(-1);
  const load = useCallback(() => surveyApi.comments(code, batch.id, questionId, before, language), [code, batch.id, questionId, before, language]);
  const { value, error, reload } = useBatchRead(load, onUnauthorized);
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

type Statistic = SurveyResults["questions"][number];

function Counts({ item: { eligible, answered }, total }: { item: Statistic; total: number }) {
  return <div className="survey-batch-row">
    <p className="survey-answer-rate">作答率 {eligible ? `${answered}/${eligible}（${PERCENT.format(answered / eligible)}）` : "—（无适用答卷）"}</p>
    <p className="survey-answer-counts survey-batch-note">
      <span>适用 {eligible} 份</span><span>已答 {answered} 份</span>
      <span>留空 {eligible - answered} 份</span><span>未触发 {total - eligible} 份</span>
    </p>
  </div>;
}

function Distribution({ question, item, special }: { question: SurveyQuestion; item: Statistic; special?: SurveyRow["special"] }) {
  const { distribution, optionCounts } = item;
  const rating = question.type === "rating";
  const scale = question.type === "scale";
  const answered = item.answered - (special ? optionCounts![special.id] : 0);
  function row(key: string | number, title: string, count: number) {
    const share = answered ? count / answered : undefined;
    return <li key={key}>
      <bdi>{title}</bdi>
      <span aria-hidden className="survey-distribution-track">
        {share !== undefined && <span style={{ width: `${100 * share}%` }} />}
      </span>
      <span>{rating || !answered ? `${count} 份` : `${count} / ${answered}`}</span>
      <span className="survey-batch-note">{share === undefined ? "—" : PERCENT.format(share)}</span>
    </li>;
  }
  return <figure>
    <figcaption className="survey-batch-note mb-2">
      {rating ? `评分分布（${answered ? `按 ${answered} 份评分计算` : "尚无评分"}）`
        : !answered ? (scale ? "暂无有效评分" : "暂无有效选择")
        : special ? `选择人数 / 有效${scale ? "评分" : "选择"}人数（不含「${special.title}」）` : "选择人数 / 作答人数"}
      {answered > 0 && isMultipleType(question.type) && "，多选比例之和可能超过 100%。"}
      {question.options?.some(option => option.when) && "。选项因前答而异，比例按本题全部作答人数计算。"}
    </figcaption>
    <ol className="survey-distribution" data-rating={rating}>
      {rating ? distribution!.map((count, index) => row(index, `${index + 1} 分`, count))
        : question.options!.map(({ id, title }, index) => row(id,
          scale && title.trim() !== String(index + 1) ? `${index + 1} 分 · ${title}` : title, optionCounts![id]))}
    </ol>
  </figure>;
}

function GridRowResult({ question, row, index, item, questions, total }: {
  question: SurveyQuestion; row: SurveyRow; index: number; item: Statistic; questions: SurveyQuestion[]; total: number;
}) {
  const counts = item.optionCounts!;
  const special = row.special;
  const scored = item.answered - (special ? counts[special.id] : 0);
  const scale = question.type === "scale";
  const sum = scale && scored ? question.options!.reduce((value, option, i) => value + counts[option.id] * (i + 1), 0) : 0;
  const heading = `survey-result-${item.id}`;
  return <section className="survey-result-row" aria-labelledby={heading}>
    <div>
      <h4 id={heading}>{index + 1}. <bdi>{row.title}</bdi></h4>
      <p className="survey-batch-note">{(row.required ?? question.required) ? "必答" : "选答"}
        {row.when && <>，{conditionText(row.when, questions)}</>}
      </p>
    </div>
    <Counts item={item} total={total}/>
    {(scale || special) && <div className="survey-answer-counts">
      {scale && <><span>均分 <strong>{scored ? (sum / scored).toFixed(2) : "—"}</strong></span><span>有效评分 {scored} 份</span></>}
      {special && <span><bdi>{special.title}</bdi> {counts[special.id]} 份{scale && "（不计分）"}</span>}
    </div>}
    <details className="survey-breakdown">
      <summary>选项分布</summary>
      <Distribution question={question} item={item} special={special}/>
    </details>
  </section>;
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
  const { value, error, reload } = useBatchRead(load, onUnauthorized);
  const [feedback, setFeedback] = useState<{ question: SurveyQuestion; label: string }>();
  if (error) return <div className="survey-batch-row">
    <p className="workspace-error" role="alert">{error}</p>
    <button type="button" className="site-btn-secondary" onClick={reload}>刷新结果</button>
  </div>;
  if (!value) return <p role="status">正在读取结果…</p>;

  const edition = editionFor(value.definition, language);
  const questions = allQuestions(edition);
  const counts = new Map(value.questions.map((entry) => [entry.id, entry]));
  return <>
    <div className="survey-batch-row">
      <p role="status" className="survey-result-total">已回收 {value.total} 份</p>
      <button className="site-btn-secondary" type="button" onClick={reload}>刷新结果</button>
    </div>
    {value.study && <StudyResults {...props} definition={value.definition} stats={value.study} total={value.total}
      askQuote={questions.some(q => q.quote)}/>}
    {!value.total && <p className="survey-batch-note">{batch.englishId ? "这个入口" : "这批问卷"}还没有收到答卷。</p>}
    <ol>
      {questions.map((question, index) => {
        const { when, type, rows } = question;
        if (type === "material") return null;
        const label = blockLabel(questions, index);
        const item = counts.get(question.id);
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
              答对 {value.study.correctCounts[question.id]} 份{value.total > 0 && `（${PERCENT.format(value.study.correctCounts[question.id] / value.total)}）`}
            </p>}
          </div>
          {rows ? rows.map((row, i) => <GridRowResult key={row.id} question={question} row={row} index={i}
            item={counts.get(answerKey(question, row))!} questions={questions} total={value.total}/>) : <>
            <Counts item={item!} total={value.total}/>
            {type === "short" || type === "long" ? item!.answered > 0 &&
              <button type="button" className="site-btn-secondary justify-self-start" aria-describedby={`survey-result-${question.id}`}
                onClick={() => setFeedback({ question, label })}>查看文字反馈</button>
              : <Distribution question={question} item={item!} />}
          </>}
        </li>;
      })}
    </ol>
    {feedback && !concealed && !sessionError && <Feedback {...props} language={language} {...feedback} onClose={() => setFeedback(undefined)} />}
  </>;
}
