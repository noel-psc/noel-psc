import { useCallback, useEffect, useRef, useState } from "react";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { emptyPreview } from "./Respondent";
import { answerPath } from "./answers";
import { answerFieldCount, maxFields, needsVersionTwo } from "./surveyModel";
import { useToast } from "../../components/ToastContext";

export type FocusTarget = { field: string; grip?: boolean; append?: boolean };
type Snapshot = { definition: SurveyDefinition; field: string };
interface EditOptions {
  typing?: string;
  target?: FocusTarget;
}

// An edit and any conditions it invalidates form one undo step. The remote
// revision belongs to useSurveyDraft, never to the history we can roll back.
export function useSurveyEditing(definition: SurveyDefinition, edit: (value: SurveyDefinition) => void) {
  const { notify } = useToast();
  const [preview, setPreview] = useState(emptyPreview);
  const [selection, select] = useState("");
  const [target, focus] = useState<FocusTarget>();
  const group = useRef<string | undefined>(undefined);
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [redoStack, setRedoStack] = useState<Snapshot[]>([]);
  const questions = definition.pages[0].questions;

  function apply(next: SurveyDefinition, destination?: FocusTarget) {
    edit(next);
    setPreview(current => {
      if (current.done) return emptyPreview;
      if (!Object.keys(current.answers).length) return current;
      const answers = answerPath(next.pages[0].questions, current.answers).answers;
      return { ...current, answers };
    });
    if (destination) {
      focus(destination);
      select(destination.field);
    }
  }

  function change(next: SurveyDefinition, { typing, target }: EditOptions = {}) {
    if (!typing || group.current !== typing) {
      setUndoStack(stack => [...stack.slice(-79), { definition, field: selection }]);
    }
    group.current = typing;
    if (redoStack.length) setRedoStack([]);
    apply(next, target);
  }

  function changeQuestions(items: SurveyQuestion[], options?: EditOptions) {
    if (answerFieldCount(items) > maxFields) {
      notify(`每份问卷最多 ${maxFields} 个作答项，矩阵和量表每行各算一项。`, "error");
      return;
    }
    const format = definition.format === "noel-survey/1" && items.some(needsVersionTwo)
      ? "noel-survey/2" : definition.format;
    change({ ...definition, format, pages: [{ ...definition.pages[0], questions: items }] }, options);
  }

  function restore(redo: boolean) {
    const src = redo ? redoStack : undoStack;
    const previous = src.at(-1);
    if (!previous) return;
    group.current = undefined;
    (redo ? setRedoStack : setUndoStack)(src.slice(0, -1));
    (redo ? setUndoStack : setRedoStack)(stack => [...stack, { definition, field: selection }]);
    apply(previous.definition, { field: previous.field });
  }

  return {
    definition, questions, change, changeQuestions, selection, select, target, focus,
    preview, setPreview, canUndo: !!undoStack.length, canRedo: !!redoStack.length, restore,
    endTyping: useCallback(() => { group.current = undefined; }, []),
  };
}

export interface SurveyEditing {
  definition: SurveyDefinition;
  questions: SurveyQuestion[];
  selection: string;
  target?: FocusTarget;
  select: (id: string) => void;
  focus: (target: FocusTarget) => void;
  change: (value: SurveyDefinition, options?: EditOptions) => void;
  changeQuestions: (items: SurveyQuestion[], options?: EditOptions) => void;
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
