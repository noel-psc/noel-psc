import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyQuestion } from "./api";
import { emptyPreview, type PreviewState } from "./Respondent";
import { answerPath } from "./core/answers";
import { replaceEdition } from "./choiceEditing";
import { groupQuestions, type PageTransfer } from "./questionOrder";
import { SurveyFileError } from "./fileSource";
import { checkSaveSize } from "./surveyFiles";
import { shuffleIssue } from "./shuffle";
import { scoringIssue } from "./scoring";
import { coverConflict, removeEnglishEdition } from "./appearance";
import { allQuestions, answerFieldCount, editionFor, materialLimit, maxFields } from "./surveyModel";
import { useToast } from "../../components/ToastContext";

export type FocusTarget = { field: string; page?: number; grip?: boolean; append?: boolean };
type Snapshot = { definition: SurveyDefinition; language: SurveyLanguage; field: string };
type History = { past: Snapshot[]; future: Snapshot[] };
interface EditOptions {
  typing?: string;
  target?: FocusTarget;
  report?: (message: string) => void;
}

// At most one field can grow within a typing group. Allow six bytes for an
// escaped character and room for shifted mark offsets, a label and revision.
const typingRoom = materialLimit * 6 + 1024;

export function restoreEdit({ past, future }: History, current: Snapshot, redo: boolean) {
  const next = (redo ? future : past).at(-1);
  if (!next) return;
  const history = redo ? { past: [...past, current], future: future.slice(0, -1) } :
    { past: past.slice(0, -1), future: [...future, current] };
  return { next, history };
}

export function revisedPreview(current: PreviewState, next: SurveyDefinition, switchTo?: SurveyLanguage, target?: FocusTarget): PreviewState {
  if (switchTo || (current.language === "en" && !next.english)) return { ...emptyPreview, language: switchTo ?? "zh" };
  // A shuffled trial holds a projection of the previous text and positions.
  // Any edit, including undo, must show the current draft rather than that copy.
  if (current.shuffle) {
    current = { ...current };
    delete current.shuffle;
  }
  const edition = editionFor(next, current.language ?? "zh");
  const pageIndex = Math.min(current.pageIndex ?? 0, edition.pages.length - 1);
  const requested = next.appearance?.layout === "focus" && target?.page === undefined ? target?.field.split(":", 1)[0] : undefined;
  const answered = Object.keys(current.answers).length > 0;
  if (!current.pageIndex && !answered && !current.done && !current.quote && current.variant !== "B" && !current.position && !requested) return current;
  const questions = allQuestions(edition);
  const variant = current.variant === "B" && questions.some(q => q.alternative !== undefined) ? "B" : "A";
  if (current.done) return { ...emptyPreview, language: current.language, variant };
  const path = answerPath(questions, current.answers);
  // An edit can remove a choice or introduce a requirement on a page the
  // trial already passed. Never certify a path the new draft cannot complete.
  const missing = pageIndex && path.visible.find(block => block.error);
  const restart = missing ? edition.pages.findIndex(page => page.questions.some(q => q.id === missing.question.id)) : pageIndex;
  const at = Math.min(pageIndex, restart);
  let position: string | undefined;
  if (next.appearance?.layout === "focus") {
    const here = (id?: string) => id && edition.pages[at].questions.some(q => q.id === id) && path.visible.some(b => b.question.id === id);
    if (here(requested)) position = requested;
    else if (here(current.position)) position = current.position;
  }
  return { ...current, variant, answers: path.answers, pageIndex: at, position, quote: undefined };
}

// An edit and any conditions it invalidates form one undo step. The remote
// revision belongs to useSurveyDraft, never to the history we can roll back.
export function useSurveyEditing(definition: SurveyDefinition, edit: (value: SurveyDefinition) => void, revision = 0) {
  const { notify } = useToast();
  const [preview, setPreview] = useState(emptyPreview);
  const [selection, select] = useState("");
  const [target, focus] = useState<FocusTarget>();
  const group = useRef<string | undefined>(undefined);
  const room = useRef(0);
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [language, setLanguage] = useState<SurveyLanguage>("zh");
  const edition = editionFor(definition, language);
  // Keep the flattened list stable while pointer dragging and previewing.
  const questions = useMemo(() => allQuestions(edition), [edition]);
  const starts = useMemo(() => {
    let first = 0;
    return edition.pages.map(page => {
      const start = first;
      first += page.questions.length;
      return start;
    });
  }, [edition.pages]);

  function apply(next: SurveyDefinition, destination?: FocusTarget, version = language) {
    if (next !== definition) edit(next);
    setLanguage(version);
    setPreview(current => revisedPreview(current, next, version === language ? undefined : version, destination));
    if (destination) {
      focus(destination);
      select(destination.field);
    }
  }

  function remember(previous: SurveyDefinition) {
    // A concurrent edit reloaded during review supersedes our local history.
    const current = previous === definition;
    const snapshot: Snapshot = { definition: previous, field: current ? selection : "",
      language: previous.english ? language : "zh" };
    setHistory({ past: current ? [...history.past.slice(-79), snapshot] : [snapshot], future: [] });
  }

  function editFromTrial(field = "") {
    // The preview may be reading a translation or a shuffled block. Go by ID, not by its displayed number.
    setLanguage(preview.language ?? "zh");
    select(field);
    if (field) focus({ field });
  }

  function acceptRevision(previous: SurveyDefinition, next: SurveyDefinition) {
    remember(previous);
    group.current = undefined;
    const version = next.english ? language : "zh";
    edit(next);
    setLanguage(version);
    setPreview({ ...emptyPreview, language: version });
    select("");
    focus({ field: "" });
  }

  function change(next: SurveyDefinition, { typing, target, report }: EditOptions = {}, version = language) {
    if (!typing) {
      const selected = editionFor(next, version);
      const issue = shuffleIssue(selected.pages) ?? coverConflict(next) ?? scoringIssue(selected);
      if (issue) {
        if (report) report(issue.message);
        else notify(issue.message, "error");
        return false;
      }
    }
    const startsGroup = !typing || group.current !== typing;
    if (startsGroup || room.current < typingRoom) {
      try {
        room.current = checkSaveSize(next, revision);
      } catch (cause) {
        if (!(cause instanceof SurveyFileError)) throw cause;
        const message = "问卷超过 1 MiB，本次修改未写入。请缩短题目、选项或材料正文。";
        if (report) report(message);
        else notify(message, "error");
        return false;
      }
    }
    if (startsGroup) remember(definition);
    group.current = typing;
    apply(next, target, version);
    return true;
  }

  function changeEdition(patch: Partial<SurveyEdition>, options?: EditOptions) {
    return change(replaceEdition(definition, language, { ...edition, ...patch }), options);
  }

  function changeQuestions(items: SurveyQuestion[], options?: EditOptions & PageTransfer) {
    if (answerFieldCount(items) > maxFields) {
      notify(`每个语言版本最多 ${maxFields} 个作答项，矩阵和量表每行各算一项。`, "error");
      return false;
    }
    return changeEdition({ pages: groupQuestions(edition.pages, items, options) }, options);
  }

  function switchLanguage(version: SurveyLanguage) {
    if (version === language) return;
    group.current = undefined;
    if (version === "en" && !definition.english) {
      change(replaceEdition(definition, "en", definition), { target: { field: "" } }, "en");
    } else apply(definition, { field: "" }, version);
  }

  function removeEnglish() {
    change(removeEnglishEdition(definition), { target: { field: "" } }, "zh");
  }

  function restore(redo: boolean) {
    const result = restoreEdit(history, { definition, language, field: selection }, redo);
    if (!result) return;
    group.current = undefined;
    setHistory(result.history);
    const { next } = result;
    apply(next.definition, { field: next.field }, next.language);
  }

  function restartPreview() {
    setPreview(current => ({ ...emptyPreview, language: current.language, variant: current.variant }));
  }

  return {
    hasEnglish: !!definition.english, language, switchLanguage, removeEnglish, edition, starts,
    questions, change, changeEdition, changeQuestions, acceptRevision, editFromTrial, selection, select, target, focus,
    preview, setPreview, restartPreview, canUndo: !!history.past.length, canRedo: !!history.future.length, restore,
    endTyping: useCallback(() => { group.current = undefined; }, []),
  };
}

export interface SurveyEditing {
  hasEnglish: boolean;
  language: SurveyLanguage;
  switchLanguage: (language: SurveyLanguage) => void;
  removeEnglish: () => void;
  edition: SurveyEdition;
  starts: number[];
  questions: SurveyQuestion[];
  selection: string;
  target?: FocusTarget;
  select: (id: string) => void;
  focus: (target: FocusTarget) => void;
  change: (value: SurveyDefinition, options?: EditOptions) => boolean;
  changeEdition: (patch: Partial<SurveyEdition>, options?: EditOptions) => boolean;
  changeQuestions: (items: SurveyQuestion[], options?: EditOptions & PageTransfer) => boolean;
}

export function useWidePreview() {
  const [media] = useState(() => matchMedia("(min-width: 1080px)"));
  const [wide, setWide] = useState(media.matches);
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    function update(event: MediaQueryListEvent) { setWide(event.matches); }
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  return { wide, split: wide && enabled, toggle: () => setEnabled(!enabled) };
}
