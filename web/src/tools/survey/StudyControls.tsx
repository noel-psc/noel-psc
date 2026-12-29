import { useState } from "react";
import { Check, FileText, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { TextField } from "./QuestionFields";
import { mergeWithPrevious } from "./questionOrder";
import { blockLabel, questionCount, questionLabelLimit } from "./surveyModel";
import type { SurveyEditing } from "./useSurveyEditing";

interface HeadingProps {
  edit: SurveyEditing;
  visible: boolean;
  report: (message: string) => void;
}

export function EditionTitle({ edit, visible, report }: HeadingProps) {
  const [removing, setRemoving] = useState(false);
  const { language, edition } = edit;
  return <div className="sq-titles">
    {edit.hasEnglish && <div className="sq-editions" role="group" aria-label="编辑语言">
      <button className="sq-action" aria-label="编辑中文版" aria-pressed={language === "zh"}
        onClick={() => edit.switchLanguage("zh")}>中文版</button>
      <button className="sq-action" aria-label="编辑英文版" aria-pressed={language === "en"}
        onClick={() => edit.switchLanguage("en")}>英文版</button>
      {language === "en" && <button className="sq-action" onClick={() => setRemoving(true)}>移除英文版</button>}
    </div>}
    {language === "en" && <p className="sq-edition-note">请自行翻译英文版。直接改写题文会保留原标识，含义不同的题请另行添加。两版可独立修改。</p>}
    <TextField field="title" label="问卷标题" hint="填写问卷标题" value={edition.title} limit={100}
      change={title => edit.changeEdition({ title, pages: edition.pages }, { typing: "title" })} report={report}/>
    {visible && removing && <ConfirmDialog title="移除英文版？" danger confirmLabel="移除英文版"
      onClose={() => setRemoving(false)} onConfirm={() => { setRemoving(false); edit.removeEnglish(); }}>
      英文版的题目、材料和封面会从草稿中删除。中文版和已发放的批次保持不变。
    </ConfirmDialog>}
  </div>;
}

export function PageHeading({ edit, at, report, visible, shuffle }: HeadingProps & { at: number; shuffle: () => void }) {
  const { pages, title } = edit.edition;
  const page = pages[at];
  const shuffled = page.questions.some(q => q.shuffleGroup);
  const field = `page:${at}`;
  const [merging, setMerging] = useState(false);
  function merge() {
    setMerging(false);
    const next = mergeWithPrevious(pages, at);
    if (typeof next === "string") return report(next);
    edit.changeEdition({ title, pages: next }, { target: { field: "", page: at - 1 } });
  }
  return <div className="sq-page-heading">
    {pages.length > 1 && <span>第 {at + 1} 页</span>}
    <TextField field={field} label={at ? `第 ${at + 1} 页标题` : "页标题"} hint="页标题" value={page.title} limit={100}
      change={value => edit.changeEdition({ title, pages: pages.with(at, { ...page, title: value }) }, { typing: field })}
      report={report}/>
    <div className="sq-page-actions">
      {questionCount(page.questions) >= 2 && <button type="button" className="sq-action sq-shuffle-open"
        aria-label={`第 ${at + 1} 页随机题序`} aria-haspopup="dialog" title={shuffled ? "已设置随机题序" : undefined}
        onClick={shuffle}>{shuffled && <Check size={15} aria-hidden/>}随机题序</button>}
      {!at && !edit.hasEnglish && <button className="sq-action" title="复制中文版作为起稿，需自行翻译"
        onClick={() => edit.switchLanguage("en")}><Plus size={15}/>建立英文版</button>}
      {at > 0 && <button className="sq-action" aria-label={`第 ${at + 1} 页与上页合并`} disabled={pages[at - 1].lockAfter}
        onClick={() => setMerging(true)}>与上页合并</button>}
    </div>
    {visible && merging && <ConfirmDialog title={`第 ${at + 1} 页与上页合并？`} confirmLabel="合并两页" danger
      onClose={() => setMerging(false)} onConfirm={merge}>
      <p>第 {at + 1} 页的内容会接在第 {at} 页末尾，移除这条分页线和页标题「{page.title.trim() || "未命名"}」。</p>
      {at === 1 && page.questions.some(q => q.alternative !== undefined) &&
        <p>合并后两份正文会移到首页，发放前需再把它们放到后面的页面。</p>}
    </ConfirmDialog>}
  </div>;
}

export function PageLock({ edit, at, visible }: Pick<HeadingProps, "edit" | "visible"> & { at: number }) {
  const { pages, title } = edit.edition;
  const page = pages[at];
  const [unlocking, setUnlocking] = useState(false);
  function unlock() {
    const next = { ...page };
    delete next.lockAfter;
    setUnlocking(false);
    edit.changeEdition({ title, pages: pages.with(at, next) });
  }
  return <div className="sq-page-lock">
    <label><input type="checkbox" checked={!!page.lockAfter} aria-label={`第 ${at + 1} 页翻页后锁答`}
      onChange={() => page.lockAfter ? setUnlocking(true) :
        edit.changeEdition({ title, pages: pages.with(at, { ...page, lockAfter: true }) })}/>翻页后锁答</label>
    {page.lockAfter && <span>不能返回本页{at > 0 && "或更早的页面"}。合并前先取消锁答。</span>}
    {visible && unlocking && <ConfirmDialog title={`移除第 ${at + 1} 页的锁答？`} confirmLabel="移除锁答" danger
      onClose={() => setUnlocking(false)} onConfirm={unlock}>
      填写者进入第 {at + 2} 页后，仍可返回修改第 {at + 1} 页的回答。其他锁答位置不变。
    </ConfirmDialog>}
  </div>;
}

export function QuestionLabel({ edit, index }: { edit: SurveyEditing; index: number }) {
  const question = edit.questions[index];
  const [text, setText] = useState(question.label ?? "");
  const [issue, report] = useState("");
  const lineBreak = /[\r\n\u0085\u2028\u2029]/;
  return <>
    <label className="sq-setting">原卷题号
      <input type="text" autoComplete="off" placeholder="留空自动编号" value={text}
        onPaste={event => {
          if (!lineBreak.test(event.clipboardData.getData("text/plain"))) return;
          event.preventDefault();
          report("题号不能换行。");
        }}
        onBlur={() => setText(question.label ?? "")}
        onChange={event => {
          // Keep an in-progress space for a multi-word label, but never save it at either edge.
          const value = event.currentTarget.value;
          if (lineBreak.test(value)) return report("题号不能换行。");
          const label = value.trim();
          if (label.length > questionLabelLimit && (label.length > 2 * questionLabelLimit || Array.from(label).length > questionLabelLimit)) {
            return report(`题号最多 ${questionLabelLimit} 字，本次输入未写入。`);
          }
          report("");
          setText(value);
          if (label === (question.label ?? "")) return;
          const next = { ...question };
          if (label) next.label = label;
          else delete next.label;
          edit.changeQuestions(edit.questions.with(index, next), { typing: `label:${question.id}` });
        }}/>
    </label>
    {issue && <p className="sq-setting-note workspace-error" role="alert">{issue}</p>}
  </>;
}

export function StudySettings({ edit, index, close, removeAlternative }: {
  edit: SurveyEditing;
  index: number;
  close: () => void;
  removeAlternative: () => void;
}) {
  const { questions } = edit;
  const q = questions[index];
  if (q.type === "material") {
    if (q.alternative !== undefined) return <button className="sq-item sq-danger" onClick={removeAlternative}>
      <Trash2 size={17}/>移除第二份正文
    </button>;
    const other = questions.findIndex(item => item.alternative !== undefined);
    return <>
      <button className="sq-item" disabled={!!q.when || other >= 0} onClick={() => {
        close();
        edit.changeQuestions(questions.with(index, { ...q, alternative: "" }), { target: { field: `${q.id}:alternative` } });
      }}><FileText size={17}/>添加第二份正文</button>
      <p className="sq-setting-note">{other >= 0 ? `本版的${blockLabel(questions, other)}已有两份正文。` : q.when ?
        "添加前请先取消本材料的显示条件。" : "两份正文共用标题，每位填写者随机看到一份。请将材料放在第二页或之后。"}</p>
    </>;
  }
  const conditionalOptions = q.type === "single" && q.options!.some(option => option.when);
  if (q.type === "single") return <>
    <label className="sq-setting">正确选项
      <select aria-label="正确选项" disabled={!q.required || !!q.when || conditionalOptions} value={q.correct ?? ""} onChange={event => {
        const next = { ...q };
        const id = event.currentTarget.value;
        if (id) next.correct = id;
        else delete next.correct;
        edit.changeQuestions(questions.with(index, next));
      }}>
        <option value="">不计分</option>
        {q.options!.map((option, i) => <option key={option.id} value={option.id} disabled={!!option.code}>
          {option.title.trim() || `选项 ${i + 1}`}{option.code && `（分析码 ${option.code}）`}
        </option>)}
      </select>
    </label>
    <p className="sq-setting-note">{conditionalOptions ? "计分前请先取消各选项的显示条件。" :
      !q.required || q.when ? "只有无显示条件的必答单选题可以计分。" :
      q.correct ? "答对得 1 分。要改为选答或设置显示条件，请先选「不计分」。" : "答对得 1 分，答错得 0 分。填写者看不到得分。"}</p>
  </>;
  if (q.type === "short" || q.type === "long") return <>
    <label className="sq-item"><input type="checkbox" checked={!!q.quote} onChange={() => {
      const next = { ...q };
      if (next.quote) delete next.quote;
      else next.quote = true;
      edit.changeQuestions(questions.with(index, next));
    }}/>列入摘引范围</label>
    <p className="sq-setting-note">仅在填写者明确允许后，才能导出本题原话作匿名摘引。</p>
  </>;
  return null;
}
