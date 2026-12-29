import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useDraftNavigation } from "../../access/useDraftNavigation";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyBatch, type SurveyDefinition, type SurveyDraft } from "./api";

const empty: SurveyDefinition = {
  format: "noel-survey/1", title: "", pages: [{ title: "问卷内容", questions: [] }],
};

export function useSurveyDraft(initial: SurveyDraft | null, checkAccess: (cause: unknown) => boolean, template?: SurveyDefinition) {
  const [draft, setDraft] = useState(initial);
  const baseline = draft?.definition ?? template ?? empty;
  const [definition, edit] = useState(baseline);
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState<"changed" | "removed">();
  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  const { concealed, status, error } = useWorkspace();
  const dirty = definition !== baseline;
  const { blocker, lockPending, replace } = useDraftNavigation(busy || dirty || !!conflict);
  const writable = status?.unlocked && !concealed && !error && !lockPending;
  // An untouched template can be saved explicitly, but visiting it must not create a draft.
  const canSave = !!writable && !busy && !conflict && (dirty || (!draft && !!template));
  const newCode = useRef<string | null>(null);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function write(code: string, revision: number, snapshot: SurveyDefinition) {
    setBusy(true);
    setFailure("");
    try {
      const updated = await surveyApi.save(code, { revision, definition: snapshot });
      if (!active.current) return false;
      // Only the exact snapshot sent is now clean, even if the author typed ahead.
      setDraft({ ...updated, definition: snapshot });
      setConflict(undefined);
      newCode.current = null;
      return true;
    } catch (cause) {
      if (!active.current || checkAccess(cause)) return false;
      throw cause;
    } finally {
      if (active.current) setBusy(false);
    }
  }

  // An import is not a local edit until the reviewed revision is acknowledged.
  // Failure stays in its review dialog, never in the ordinary autosave queue.
  async function saveRevision(revision: number, candidate: SurveyDefinition) {
    if (!draft || !writable || dirty || busy || conflict) return false;
    return write(draft.code, revision, candidate);
  }

  async function save(asCopy = false) {
    if (asCopy ? !writable || busy : !canSave) return;
    const base = asCopy ? null : draft;
    const code = base?.code ?? (newCode.current ??= crypto.randomUUID());
    try {
      const saved = await write(code, base?.revision ?? 0, definition);
      if (saved && !base) replace(`/tools/survey/${code}`, true);
    } catch (cause) {
      if (cause instanceof ApiError && (cause.status === 409 || cause.status === 404)) {
        newCode.current = null;
        setConflict(cause.status === 409 ? "changed" : "removed");
      } else {
        setFailure(cause instanceof ApiError ? cause.message : "尚未确认保存。请检查网络后重试。");
      }
    }
  }

  const persist = useEffectEvent(() => {
    if (!document.hidden && !composing) void save();
  });
  const automatic = dirty && canSave && !failure && !composing && blocker.state === "unblocked";
  useEffect(() => {
    if (!automatic) return;
    const timer = window.setTimeout(persist, 1200);
    return () => window.clearTimeout(timer);
  }, [automatic, definition]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (!event.repeat) persist();
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  function updateBatches(batches: SurveyBatch[]) {
    setDraft(current => current && { ...current, batches });
  }
  return { definition, edit, setComposing, draft, updateBatches, dirty, busy, failure, conflict, canSave, save, saveRevision, blocker, replace };
}
