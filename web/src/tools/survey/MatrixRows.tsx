import { useState } from "react";
import { ArrowDown, ArrowUp, EllipsisVertical, GitBranch, Minus, Plus, Trash2 } from "lucide-react";
import type { SurveyRow } from "./api";
import { makeOption, makeRow, pasteRows, rowIssue } from "./choiceEditing";
import { retitle } from "./contentEditing";
import { AttachedImage } from "./SurveyContentEditor";
import { AnalysisCode, type ChoiceMenu, type ChoiceProps, TextField } from "./QuestionFields";
import { ConditionForm, DisplayRule, hasConditionSource, QuestionPanel } from "./QuestionPanel";
import { optionTitleLimit } from "./surveyModel";

export function MatrixRows({ index, block, edit, visible, showContent, remove, report, remaining }: ChoiceProps & { remaining: number }) {
  const question = edit.questions[index];
  const rows = question.rows!;
  const limit = rowIssue(rows.length, remaining);
  const [menu, setMenu] = useState<ChoiceMenu>();
  function name(at: number) { return `${block}第 ${at + 1} 行`; }
  function field(id: string) { return `${question.id}:row:${id}`; }
  function close() { setMenu(undefined); }
  function update(next: SurveyRow[], destination?: string, typing = false) {
    const questions = edit.questions.with(index, { ...question, rows: next });
    edit.changeQuestions(questions, typing ? { typing: destination } : destination ? { target: { field: destination } } : undefined);
  }
  function insert(after: number) {
    if (limit) return report(limit);
    const row = makeRow();
    update(rows.toSpliced(after + 1, 0, row), field(row.id));
  }
  function move(from: number, to: number) {
    const next = rows.slice();
    next[to] = rows[from];
    next[from] = rows[to];
    close();
    update(next, field(rows[from].id));
  }
  function settings({ at, anchor, condition }: ChoiceMenu) {
    const row = rows[at];
    if (condition) return <QuestionPanel title={`${name(at)}的显示条件`} anchor={anchor} onClose={close}>
      <ConditionForm questions={edit.questions} index={index} when={row.when} confirm={when => {
        update(rows.with(at, { ...row, when }));
        close();
      }}/>
    </QuestionPanel>;
    return <QuestionPanel title={`${name(at)}设置`} anchor={anchor} onClose={close}>
      <label className="sq-setting">本行作答
        <select aria-label="本行作答" value={row.required === undefined ? "inherit" : row.required ? "required" : "optional"}
          onChange={event => {
            const next = { ...row };
            const value = event.currentTarget.value;
            if (value === "inherit") delete next.required;
            else next.required = value === "required";
            update(rows.with(at, next));
          }}>
          <option value="inherit">沿用整题（{question.required ? "必答" : "选答"}）</option>
          <option value="required">必答</option>
          <option value="optional">选答</option>
        </select>
      </label>
      {hasConditionSource(edit.questions, index) && <button type="button" className="sq-item"
        onClick={() => setMenu({ at, anchor, condition: true })}><GitBranch size={17}/>显示条件</button>}
      {question.type !== "matrix_multiple" && <>
        {row.special && <AnalysisCode option={row.special} special
          change={special => update(rows.with(at, { ...row, special }))}/>}
        {row.special ? <button type="button" className="sq-item" onClick={() => {
          close();
          remove(row.special, row);
        }}><Minus size={17}/>删除特殊选项</button> : <button type="button" className="sq-item" onClick={() => {
          close();
          update(rows.with(at, { ...row, special: makeOption() }), `${field(row.id)}:special`);
        }}><Plus size={17}/>添加特殊选项</button>}
        {question.type === "scale" && <p className="sq-setting-note">选中本行的特殊选项算作已答，不计入均分。</p>}
      </>}
      <button type="button" className="sq-item" disabled={!at} onClick={() => move(at, at - 1)}><ArrowUp size={17}/>上移一行</button>
      <button type="button" className="sq-item" disabled={at === rows.length - 1} onClick={() => move(at, at + 1)}>
        <ArrowDown size={17}/>下移一行
      </button>
      <button type="button" className="sq-item sq-danger" disabled={rows.length === 1} onClick={() => {
        close();
        remove(undefined, row);
      }}><Trash2 size={17}/>{rows.length === 1 ? "至少保留一行" : "删除行"}</button>
    </QuestionPanel>;
  }

  return <div className="sq-rows" role="group" aria-label={`${block}行列表`}>
    <div className="sq-field-caption">行标题</div>
    {rows.map((row, at) => {
      const label = name(at);
      const key = field(row.id);
      const special = row.special;
      return <div key={row.id} className="sq-grid-row">
        <div className="sq-option">
          <span className="sq-value" aria-hidden>{at + 1}</span>
          <TextField field={key} label={`${label}标题`} hint={`第 ${at + 1} 行`} value={row.title} limit={300}
            change={(title, caret) => update(rows.with(at, retitle(row, title, caret)), key, true)} report={report}
            enter={() => insert(at)} pasteLines={(text, start, end) => {
              const result = pasteRows(rows, at, text, start, end, remaining);
              if (typeof result === "string") report(result);
              else if (result) update(result.rows, field(result.last));
            }}/>
          <div className="sq-option-tools">
            {row.reverse && <small title="在问卷操作的研究计分中调整">反向</small>}
            {row.required !== undefined && <small>{row.required ? "必答" : "选答"}</small>}
            <button type="button" className="sq-tool" aria-label={`${label}设置`} aria-haspopup="dialog" title="行设置"
              onClick={event => setMenu({ at, anchor: event.currentTarget })}><EllipsisVertical size={16}/></button>
          </div>
          {row.image && <AttachedImage image={row.image} open={() => showContent("row", at)}/>}
        </div>
        {row.when && <DisplayRule questions={edit.questions} when={row.when} label={label}
          open={anchor => setMenu({ at, anchor, condition: true })}/>}
        {special && <div className="sq-special">
          <span>特殊选项{special.code && ` ${special.code}`}</span>
          <TextField field={`${key}:special`} label={`${label}特殊选项`} hint="例如，无法判断" value={special.title} limit={optionTitleLimit}
            change={(title, caret) => update(rows.with(at, { ...row, special: retitle(special, title, caret) }), `${key}:special`, true)} report={report}/>
          {special.image && <AttachedImage image={special.image} open={() => showContent("special", at)}/>}
        </div>}
      </div>;
    })}
    {visible && menu && settings(menu)}
    <button type="button" className="sq-action sq-add-option" disabled={!!limit} onClick={() => insert(rows.length - 1)}>
      {limit || <><Plus size={15}/>添加行</>}
    </button>
  </div>;
}
