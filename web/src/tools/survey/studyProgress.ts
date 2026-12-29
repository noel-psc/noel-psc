import type { StudyInvitation, SurveyAnswers, SurveyProgressRequest, SurveyStep } from "./api";
import { answerPath, submittedAnswers } from "./answers";

export type StudyHeader = Omit<StudyInvitation, "notice">;
export type Quote = SurveyProgressRequest["quote"];
export type PageDraft = { revision: number; answers: SurveyAnswers; quote?: Quote };
// A resume request carries no answers. Restore local edits only after the
// server has established that this is still the exact same revision.
export type SavedStudy = { study: StudyHeader; request: SurveyProgressRequest; draft?: PageDraft };

export function pageRequest(sessionId: string, step: SurveyStep, action: "back" | "next" | "submit", answers: SurveyAnswers, quote?: Quote) {
  const request: SurveyProgressRequest = {
    sessionId, action, requestId: crypto.randomUUID(), revision: step.revision, answers: submittedAnswers(answers),
  };
  if (action === "submit" && step.quoteTitles?.length && quote) request.quote = quote;
  return request;
}

export function restorePage(study: StudyHeader, step: SurveyStep, draft?: PageDraft) {
  const current = draft?.revision === step.revision ? draft : undefined;
  const path = answerPath(step.page.questions, current?.answers ?? step.answers, study.language);
  return { path, quote: step.quoteTitles?.length ? current?.quote : undefined };
}

export function savePage(study: StudyHeader, sessionId: string, revision: number, answers: SurveyAnswers, quote?: Quote): SavedStudy {
  return { study, request: { sessionId, action: "resume" }, draft: { revision, answers, quote } };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validDraft({ revision, answers, quote }: Pick<SurveyProgressRequest, "revision" | "answers" | "quote">) {
  return revision !== undefined && Number.isSafeInteger(revision) && revision > 0 &&
    (quote === undefined || quote === "allow" || quote === "deny") &&
    !!answers && typeof answers === "object" && !Array.isArray(answers) && Object.values(answers).every(value =>
      typeof value === "string" || (Array.isArray(value) && value.every(id => typeof id === "string")));
}

export function decodeStudy(saved: SavedStudy, now: number): SavedStudy | null {
  const { study, request, draft } = saved;
  if (!study || !(Date.parse(study.expiresAt) > now) || (study.language !== "en" && study.language !== "zh") ||
    !Number.isSafeInteger(study.pageCount) || study.pageCount < 1 || typeof study.title !== "string" ||
    !request || !uuid.test(request.sessionId)) return null;
  const { sessionId, action } = request;
  if (action === "resume") {
    if (draft !== undefined && (!draft || !validDraft(draft))) return null;
    return { study, request: { sessionId, action }, draft };
  }
  if (action === "start" && request.consented === true) return { study, request: { sessionId, action, consented: true } };
  if (action !== "next" && action !== "back" && action !== "submit") return null;
  if (!request.requestId || !uuid.test(request.requestId) || !validDraft(request)) return null;
  if (action !== "submit" && request.quote !== undefined) return null;
  return { study, request };
}
