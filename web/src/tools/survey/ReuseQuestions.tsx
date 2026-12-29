import { useCallback, useState } from "react";
import { Modal } from "../../components/Modal";
import { surveyApi, type SurveyDefinition, type SurveyLanguage, type SurveyQuestion } from "./api";
import { FormattedText } from "./SurveyContent";
import { DimensionReview, QuestionReview } from "./QuestionReview";
import { typeNames } from "./questionLabels";
import { planReuse } from "./questionReuse";
import { allQuestions, blockLabel, editionFor } from "./surveyModel";
import type { SurveyEditing } from "./useSurveyEditing";
import { useSurveyReport } from "./useSurveyReport";
import "./survey-import.css";
import "./survey-reuse.css";

interface Destination {
  definition: SurveyDefinition;
  edit: SurveyEditing;
  page: number;
  offset: number;
  close: () => void;
}

function Selection({ source, edit, page, offset, close }: Destination & { source: SurveyDefinition }) {
  const [language, setLanguage] = useState<SurveyLanguage>(source.english ? edit.language : "zh");
  const [selected, select] = useState<Set<string>>(() => new Set());
  const [failure, setFailure] = useState("");
  const edition = editionFor(source, language);
  const questions = allQuestions(edition);
  const { missing, issue, copy, included, partial } = planReuse(questions, selected, edit.questions, page,
    { source: edition.dimensions, destination: edit.edition.dimensions });

  function toggle(items: SurveyQuestion[], checked: boolean) {
    const next = new Set(selected);
    for (const q of items) {
      if (checked) next.add(q.id);
      else next.delete(q.id);
    }
    select(next);
    setFailure("");
  }

  function insert() {
    if (!copy) return;
    const { questions: added, dimensions } = copy();
    const into = edit.edition.pages[page];
    const pages = edit.edition.pages.with(page, { ...into, questions: into.questions.toSpliced(offset, 0, ...added) });
    if (edit.changeEdition({ pages, dimensions }, { target: { field: added[0].id }, report: setFailure })) close();
  }

  return <>
    {source.english && <div className="site-segmented" role="group" aria-label="来源语言">
      {(["zh", "en"] as const).map(lang => <button type="button" key={lang} aria-pressed={lang === language}
        onClick={() => {
          if (lang === language) return;
          setLanguage(lang);
          select(new Set());
          setFailure("");
        }}>{lang === "zh" ? "中文版" : "英文版"}</button>)}
    </div>}
    {questions.length ? <div className="survey-file-review reuse-rows" key={language} role="region" aria-label="可复用题目">
      {edition.pages.map((p, pageIndex) => {
        if (!p.questions.length) return null;
        const all = p.questions.every(q => selected.has(q.id));
        return <section key={pageIndex}>
          <div className="reuse-page">
            <h3>{edition.pages.length > 1 ? `第 ${pageIndex + 1} 页` : `${questions.length} 个题块`}</h3>
            <button className="sq-action" type="button" onClick={() => toggle(p.questions, !all)}>{all ? "取消全选" : "全选本页"}</button>
          </div>
          {edition.pages.length > 1 && p.title && <p className="survey-file-note"><bdi>{p.title}</bdi></p>}
          <ol>{p.questions.map(q => {
            const label = blockLabel(questions, questions.indexOf(q));
            return <li key={q.id}>
              <label>
                <input type="checkbox" checked={selected.has(q.id)} onChange={event => toggle([q], event.target.checked)}/>
                <span><small>{label}　{typeNames[q.type]}</small><bdi>{q.title.trim() ? <FormattedText text={q.title} marks={q.marks}/> : "未填标题"}</bdi></span>
              </label>
              <details><summary aria-label={`核对${label}的内容`}>核对内容</summary>
                <QuestionReview question={q} questions={questions}/>
              </details>
            </li>;
          })}</ol>
        </section>;
      })}
      {edition.dimensions && <DimensionReview edition={edition}/>}
    </div> : <p className="survey-file-note">这一版还没有题目。</p>}
    {missing.length > 0 && <div className="reuse-dependencies">
      <p role="status">还需前置题：{missing.map(q => blockLabel(questions, questions.indexOf(q))).join("、")}。</p>
      <button type="button" className="sq-action" onClick={() => toggle(missing, true)}>补选前置题</button>
    </div>}
    {(failure || issue) && <p className="workspace-error" role="alert">{failure || issue}</p>}
    {(!!included.length || !!partial.length) && <p role="status" className="survey-file-note reuse-dimensions">
      {!!included.length && `另建 ${included.length} 个完整维度，同名时自动编号。`}
      {!!partial.length && `未选齐成员，不带入：${partial.map(title => `「${title}」`).join("、")}。`}
    </p>}
    <p className="survey-file-note">按原顺序插入{edit.hasEnglish && (edit.language === "en" ? "英文版" : "中文版")}第 {page + 1} 页，不带来源的分页和锁答。
      {questions.some(q => q.shuffleGroup && selected.has(q.id)) && "同一随机组选入两题以上时另成一组，只选一题则位置固定。"}</p>
    <footer>
      <span role="status">已选 {selected.size} 项</span>
      <button type="button" className="site-btn-secondary" onClick={close}>取消</button>
      <button type="button" className="workspace-primary" onClick={insert} disabled={!copy || !!failure}>确认插入</button>
    </footer>
  </>;
}

type RemoteProps = Destination & { code: string; onUnauthorized: () => void };

function RemoteSelection({ code, onUnauthorized, ...destination }: RemoteProps) {
  const load = useCallback(() => surveyApi.source(code), [code]);
  const { value, error, reload } = useSurveyReport(load, onUnauthorized, "来源问卷已删除，请重新选择。");
  if (error) return <p role="alert" className="workspace-error">{error}<button className="sq-action" type="button" onClick={reload}>重试读取</button></p>;
  if (!value) return <p role="status">正在读取题目…</p>;
  return <>
    <p className="survey-file-note">来源修订 {value.revision}</p>
    <Selection source={value.definition} {...destination}/>
  </>;
}

export function ReuseQuestions({ code, onUnauthorized, ...destination }: Destination & { code?: string; onUnauthorized: () => void }) {
  const { close, definition } = destination;
  const local = definition.pages.some(p => p.questions.length) || definition.english?.pages.some(p => p.questions.length);
  const [source, setSource] = useState(local ? "current" : "");
  const { value, error, reload } = useSurveyReport(surveyApi.list, onUnauthorized, "找不到问卷目录。");
  const others = value?.filter(item => item.code !== code);
  return <Modal title="复用题目" onClose={close} wide>
    <div className="survey-file survey-reuse">
      <label>来源问卷
        <select className="site-input" value={source} onChange={event => setSource(event.target.value)}>
          {!local && <option disabled value="">请选择问卷</option>}
          {local && <option value="current">本卷当前稿</option>}
          {others?.map(item => <option value={item.code} key={item.code}>{item.title.trim() || "未命名问卷"}</option>)}
        </select>
      </label>
      {error ? <p role="alert" className="workspace-error">{error}<button className="sq-action" type="button" onClick={reload}>重试读取</button></p>
        : !others ? <p role="status">正在读取问卷目录…</p> : !local && !others.length && <p>还没有可复用的题目。请先新建题目或导入问卷。</p>}
      {source === "current" ? <Selection source={definition} {...destination}/> : source &&
        <RemoteSelection key={source} code={source} onUnauthorized={onUnauthorized} {...destination}/>}
    </div>
  </Modal>;
}
