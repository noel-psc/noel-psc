import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { SurveyAnswers, SurveyDefinition, SurveyLanguage, SurveyProgressRequest } from "./api";
import { answerPath } from "./core/answers";
import { focusPosition } from "./core/focus";
import { previewEdition, type TrialRecord } from "./previewAnswers";
import { ResponseForm } from "./ResponseForm";
import { hasShuffle } from "./shuffle";
import { allQuestions, editionFor } from "./surveyModel";
import { shuffleTrial, type TrialShuffle } from "./trialOrder";
import { PreviewReview } from "./PreviewReview";
import "./surveyPreview.css";

export type PreviewState = {
  answers: SurveyAnswers;
  done: boolean;
  errors: boolean;
  language?: SurveyLanguage;
  variant?: "A" | "B";
  shuffle?: TrialShuffle;
  pageIndex?: number;
  position?: string;
  quote?: SurveyProgressRequest["quote"];
};
export const emptyPreview: PreviewState = { answers: {}, done: false, errors: false };

interface PreviewProps {
  definition: SurveyDefinition;
  state: PreviewState;
  onChange: (next: PreviewState) => void;
  settingsHost?: HTMLDivElement | null;
  onCheck?: (record: TrialRecord) => void;
  onEdit?: (field: string) => void;
}

export function SurveyPreview({ definition, state, onChange, settingsHost, onCheck, onEdit }: PreviewProps) {
  const study = definition.format === "noel-survey/3";
  const language = definition.english && state.language === "en" ? "en" : "zh";
  const english = language === "en";
  const variant = state.variant ?? "A";
  const source = editionFor(definition, language);
  const randomized = study && hasShuffle(source);
  const edition = previewEdition(definition, language, variant, state.shuffle ?? source);
  const questions = allQuestions(edition);
  const pageCount = edition.pages.length;
  const pageIndex = Math.min(state.pageIndex ?? 0, pageCount - 1);
  const page = edition.pages[pageIndex];
  const path = answerPath(questions, state.answers, language, study && !state.done ? page : undefined);
  const complete = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (state.done) complete.current?.focus({ preventScroll: true }); }, [state.done]);

  const orderHint = useId();
  function restart(shuffle?: TrialShuffle) {
    onChange({ ...emptyPreview, language, variant, shuffle });
    settingsHost?.closest(".sq-preview")?.querySelector(".sq-reader")?.scrollTo(0, 0);
  }

  const alternatives = questions.some(q => q.alternative !== undefined);
  const controls = study && (definition.english || alternatives || randomized) && <div className="respondent-settings">
    {definition.english && <div role="group" aria-label="试填语言">
      {(["zh", "en"] as const).map(value => <button key={value} type="button" aria-pressed={value === language}
        onClick={() => { if (value !== language) onChange({ ...emptyPreview, language: value, variant }); }}>
        {value === "zh" ? "中文" : "English"}
      </button>)}
    </div>}
    {alternatives && <div role="group" aria-label="试填材料">
      {(["A", "B"] as const).map(value => <button key={value} type="button" aria-pressed={value === variant}
        onClick={() => { if (value !== variant) onChange({ ...emptyPreview, language, variant: value, shuffle: state.shuffle }); }}>
        材料 {value}
      </button>)}
    </div>}
    {randomized && <div className="trial-order-tools" role="group" aria-label="试填顺序" aria-describedby={orderHint}>
      <button type="button" aria-pressed={!state.shuffle} onClick={() => { if (state.shuffle) restart(); }}>按原序</button>
      <button type="button" aria-pressed={!!state.shuffle} onClick={() => restart(shuffleTrial(state.shuffle ?? source))}>换序试填</button>
      <small id={orderHint} role="status">{state.shuffle && `已换序 ${state.shuffle.round} 次，`}重填会清空试答</small>
    </div>}
  </div>;
  const settings = settingsHost ? createPortal(controls, settingsHost) : settingsHost === undefined && controls;

  if (state.done) return <>{settings}<div className="preview-finish" ref={complete} tabIndex={-1}>
    <PreviewReview source={source} edition={edition} questions={questions} path={path} language={language}
      study={study} variant={variant} quote={state.quote} onCheck={onCheck}/>
  </div></>;

  const last = pageIndex === pageCount - 1;
  const back = pageIndex > 0 && !edition.pages[pageIndex - 1].lockAfter;
  const focused = definition.appearance?.layout === "focus";
  const position = focused ? focusPosition(path, state.position) : undefined;
  function goBack() {
    const previous = edition.pages[pageIndex - 1];
    const position = focused ? focusPosition(answerPath(questions, path.answers, language, previous), undefined, true) : undefined;
    onChange({ ...state, pageIndex: pageIndex - 1, answers: path.answers, position, errors: false, quote: undefined });
  }
  return <>{settings}<ResponseForm key={`${language}-${variant}-${state.shuffle?.round ?? 0}`} language={language} title={edition.title}
    preview={{ submit: english ? "Finish preview" : "提交试填", empty: "添加第一题后，可以在这里试填。", onEdit }}
    page={page} look={definition.appearance} questions={study ? questions : undefined} path={path} errors={state.errors}
    pages={study ? {
      pageIndex, pageCount, position,
      onTurn: (position, errors) => onChange({ ...state, answers: path.answers, position, errors }),
      onBack: back ? goBack : undefined,
      quoteTitles: last ? questions.filter(q => q.quote).map(q => q.label ? `${q.label} ${q.title}` : q.title) : undefined,
      quote: state.quote, onQuote: quote => onChange({ ...state, quote }),
    } : undefined}
    onAnswer={next => onChange({ ...state, answers: next.answers })}
    onInvalid={() => onChange({ ...state, errors: true })}
    onSubmit={() => onChange({ ...state, answers: path.answers, done: last, errors: false, position: undefined, pageIndex: last ? pageIndex : pageIndex + 1 })} />
  </>;
}
