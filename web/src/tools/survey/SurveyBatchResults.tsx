import { useCallback, useEffect, useState } from "react";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyQuestion, type SurveyResults } from "./api";
import { conditionText, typeNames } from "./questionLabels";

interface BatchProps {
  code: string;
  batchId: string;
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
  questionId: string;
  cursors: number[];
  onPage: (cursors: number[]) => void;
}

function FeedbackPage({ code, batchId, questionId, cursors, onPage, onUnauthorized }: FeedbackProps) {
  const before = cursors.at(-1);
  const load = useCallback(() => surveyApi.comments(code, batchId, questionId, before), [code, batchId, questionId, before]);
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
      {items.map((text, index) => <li key={index} dir="auto">{text}</li>)}
    </ol> : <p>这一页没有文字反馈。</p>}
  </>;
}

function Feedback({ question, number, onClose, ...batch }: BatchProps & {
  question: SurveyQuestion;
  number: number;
  onClose: () => void;
}) {
  const [cursors, setCursors] = useState<number[]>([]);
  return <Modal wide title={`第 ${number} 题文字反馈`} onClose={onClose}>
    <p dir="auto" className="font-medium">{question.title}</p>
    <FeedbackPage key={cursors.at(-1) ?? "first"} {...batch} questionId={question.id} cursors={cursors} onPage={setCursors} />
  </Modal>;
}

function Distribution({ question, item }: { question: SurveyQuestion; item: SurveyResults["questions"][number] }) {
  const { answered, distribution, optionCounts } = item;
  const rating = question.type === "rating";
  function row(key: string | number, title: string, count: number) {
    const share = answered ? count / answered : undefined;
    return <li key={key}>
      <bdi>{title}</bdi>
      <span aria-hidden className="survey-distribution-track">
        {share !== undefined && <span style={{ width: `${100 * share}%` }} />}
      </span>
      <span>{rating ? `${count} 份` : `${count} / ${answered}`}</span>
      <span className="survey-batch-note">{share === undefined ? "—" : PERCENT.format(share)}</span>
    </li>;
  }
  return <figure>
    <figcaption className="survey-batch-note mb-2">
      {rating ? `评分分布（${answered ? `按 ${answered} 份评分计算` : "尚无评分"}）` : "选择人数 / 作答人数"}
      {question.type === "multiple" && "，多选比例之和可能超过 100%。"}
    </figcaption>
    <ol className="survey-distribution" data-rating={rating}>
      {rating ? distribution!.map((count, index) => row(index, `${index + 1} 分`, count))
        : question.options!.map(({ id, title }) => row(id, title, optionCounts![id]))}
    </ol>
  </figure>;
}

export function SurveyBatchResults(props: BatchProps) {
  const { code, batchId, onUnauthorized } = props;
  const load = useCallback(() => surveyApi.results(code, batchId), [code, batchId]);
  const { value, error, reload } = useBatchRead(load, onUnauthorized);
  const [feedback, setFeedback] = useState<SurveyQuestion>();
  if (error) return <div className="survey-batch-row">
    <p className="workspace-error" role="alert">{error}</p>
    <button type="button" className="site-btn-secondary" onClick={reload}>刷新结果</button>
  </div>;
  if (!value) return <p role="status">正在读取结果…</p>;

  const questions = value.definition.pages[0].questions;
  const counts = new Map(value.questions.map((entry) => [entry.id, entry]));
  const numbers = new Map(questions.map(({ id }, index) => [id, index + 1]));
  return <>
    <div className="survey-batch-row">
      <p role="status" className="survey-result-total">已回收 {value.total} 份</p>
      <button className="site-btn-secondary" type="button" onClick={reload}>刷新结果</button>
    </div>
    {!value.total && <p className="survey-batch-note">这批问卷还没有收到答卷。</p>}
    <ol>
      {questions.map((question, index) => {
        const item = counts.get(question.id)!;
        const { eligible, answered } = item;
        const { when, type } = question;
        return <li className="survey-result" key={question.id}>
          <div>
            <h3 id={`survey-result-${question.id}`}>第 {index + 1} 题　<bdi>{question.title}</bdi></h3>
            <p className="survey-batch-note">
              {typeNames[type]}，{question.required ? "必答" : "选答"}
              {when && <>，{conditionText(when, questions)}</>}
            </p>
          </div>
          <div className="survey-batch-row">
            <p className="survey-answer-rate">作答率 {eligible ? `${answered}/${eligible}（${PERCENT.format(answered / eligible)}）` : "—（无适用答卷）"}</p>
            <p className="survey-answer-counts survey-batch-note">
              <span>适用 {eligible} 份</span><span>已答 {answered} 份</span>
              <span>留空 {eligible - answered} 份</span><span>未触发 {value.total - eligible} 份</span>
            </p>
          </div>
          {type === "short" || type === "long" ? answered > 0 &&
            <button type="button" className="site-btn-secondary justify-self-start" aria-describedby={`survey-result-${question.id}`}
              onClick={() => setFeedback(question)}>查看文字反馈</button>
            : <Distribution question={question} item={item} />}
        </li>;
      })}
    </ol>
    {feedback && <Feedback {...props} question={feedback} number={numbers.get(feedback.id)!} onClose={() => setFeedback(undefined)} />}
  </>;
}
