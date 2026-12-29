import type {
  StudyInvitation, SurveyAnswers, SurveyProgress, SurveyProgressRequest, SurveyReceipt, SurveyStep, SurveyStyle,
} from "../api";
import { answerPath, submittedAnswers, type AnswerPath } from "./answers";
import { focusPosition } from "./focus";

export type StudyHeader = Omit<StudyInvitation, "notice" | "cover" | "individual">;
export type Quote = SurveyProgressRequest["quote"];
export type PageDraft = { revision: number; answers: SurveyAnswers; quote?: Quote; position?: string };
// A resume request carries no answers. Restore local edits only after the
// server has established that this is still the exact same revision.
export type SavedStudy = { study: StudyHeader; request: SurveyProgressRequest; draft?: PageDraft };
export type Transfer = {
  request: SurveyProgressRequest;
  draft?: PageDraft;
  failure?: "unknown" | "limit" | "stale";
  rejected?: boolean;
};
export type Stage =
  | { kind: "invitation"; invitation: StudyInvitation }
  | { kind: "waiting"; transfer: Transfer }
  | { kind: "page"; step: SurveyStep; sessionId: string; path: AnswerPath; quote?: Quote; position?: string; errors: boolean; rejected?: boolean; display?: Transfer };
export type ActivePage = Extract<Stage, { kind: "page" }>;
export type Outcome = Stage | { kind: "finish"; result: SurveyReceipt | 400 | 403 | 404 | 410 };

// Only immutable, known presentation tokens belong in local progress. Never
// retain the invitation notice, cover ticket, caption or unrecognized fields.
function header({ title, language, expiresAt, pageCount, style }: StudyHeader): StudyHeader {
  const value: StudyHeader = { title, language, expiresAt, pageCount };
  if (style) {
    const safe: SurveyStyle = {};
    if (style.design === "album" || style.design === "walk" || style.design === "letter") safe.design = style.design;
    if (style.palette === "cyanotype" || style.palette === "letter") safe.palette = style.palette;
    if (style.font === "serif") safe.font = style.font;
    if (style.progress === "bar" || style.progress === "hidden") safe.progress = style.progress;
    if (style.layout === "focus") safe.layout = style.layout;
    if (safe.design || safe.palette || safe.font || safe.progress || safe.layout) value.style = safe;
  }
  return value;
}

export function studyHeader(source: StudyInvitation | SavedStudy): StudyHeader {
  return "study" in source ? source.study : header(source);
}

export function initialStage(source: StudyInvitation | SavedStudy): Stage {
  if (!("study" in source)) return { kind: "invitation", invitation: source };
  const { request, draft } = source;
  return { kind: "waiting", transfer: { request, draft, failure: request.action === "resume" ? undefined : "unknown" } };
}

export function startRequest(sessionId: string, client: "web" | "wechat", individual?: true): SurveyProgressRequest {
  const request: SurveyProgressRequest = { sessionId, action: "start", consented: true, client };
  if (individual) request.individual = true;
  return request;
}

export function pageRequest(sessionId: string, step: SurveyStep, action: "back" | "next" | "submit", answers: SurveyAnswers,
  requestId: string, quote?: Quote): SurveyProgressRequest {
  const request: SurveyProgressRequest = { sessionId, action, requestId, revision: step.revision, answers: submittedAnswers(answers) };
  if (action === "submit" && step.quoteTitles?.length && quote) request.quote = quote;
  return request;
}

export function restorePage(study: StudyHeader, step: SurveyStep, draft?: PageDraft, fromEnd = false) {
  const current = draft?.revision === step.revision ? draft : undefined;
  const path = answerPath(step.page.questions, current?.answers ?? step.answers, study.language);
  const position = study.style?.layout === "focus" ? focusPosition(path, current?.position, fromEnd, step.displayAt) : undefined;
  return { path, position, quote: step.quoteTitles?.length ? current?.quote : undefined };
}

export function savePage(study: StudyHeader, sessionId: string, revision: number, answers: SurveyAnswers, quote?: Quote, position?: string): SavedStudy {
  return { study, request: { sessionId, action: "resume" }, draft: { revision, answers, quote, position } };
}

export function savedStage(study: StudyHeader, stage: Stage): SavedStudy | null {
  if (stage.kind === "invitation") return null;
  if (stage.kind === "page") return savePage(study, stage.sessionId, stage.step.revision, stage.path.answers, stage.quote, stage.position);
  const { request, draft } = stage.transfer;
  return { study, request, draft };
}

// The transfer object identifies one attempt. Editing a page preserves that
// object, while a retry uses a new one with the very same request.
export function pending(stage: Stage): Transfer | undefined {
  if (stage.kind === "waiting") return stage.transfer;
  if (stage.kind !== "page" || !stage.display) return;
  if (stage.position && stage.step.displayAt && stage.position !== stage.step.displayAt) return;
  return stage.display;
}

export function received(study: StudyHeader, current: Stage, transfer: Transfer, result: SurveyProgress): Outcome {
  if (pending(current) !== transfer || transfer.failure) return current;
  if ("receipt" in result) return { kind: "finish", result };
  if (current.kind === "page" && result.revision === current.step.revision) {
    // A display acknowledgement says nothing about edits made since rendering.
    return { ...current, display: undefined };
  }
  const { request: { sessionId }, draft, rejected } = transfer;
  const back = transfer.request.action === "back" && result.revision === transfer.request.revision! + 1;
  const { path, quote, position } = restorePage(study, result, draft, back);
  const display: Transfer | undefined = result.confirmDisplay && path.visible.some(block =>
    block.question.type === "material" && (!result.displayAt || block.question.id === result.displayAt))
    ? { request: { sessionId, action: "shown", revision: result.revision } } : undefined;
  const correct = rejected && draft?.revision === result.revision;
  return { kind: "page", step: result, sessionId, path, quote, position, errors: !!correct, rejected: correct, display };
}

function replaceTransfer(current: Stage, transfer: Transfer): Stage {
  return current.kind === "page" ? { ...current, display: transfer } : { kind: "waiting", transfer };
}

export function failed(current: Stage, transfer: Transfer, status: number): Outcome {
  if (pending(current) !== transfer || transfer.failure) return current;
  if (status === 403 || status === 404 || status === 410) return { kind: "finish", result: status };
  const { sessionId, action, answers, revision, quote } = transfer.request;
  if (status === 409) {
    // A stale page must never overlay the server's latest answers.
    return { kind: "waiting", transfer: { request: { sessionId, action: "resume" }, failure: "stale" } };
  }
  if (status === 400 && action !== "shown") {
    if (!answers || !revision) return { kind: "finish", result: 400 };
    return { kind: "waiting", transfer: {
      request: { sessionId, action: "resume" }, draft: { revision, answers, quote }, rejected: true,
    } };
  }
  return replaceTransfer(current, { ...transfer, failure: status === 429 ? "limit" : "unknown" });
}

export function retry(stage: Stage): Stage {
  const transfer = pending(stage);
  if (!transfer?.failure) return stage;
  return replaceTransfer(stage, { ...transfer, failure: undefined });
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validDraft({ revision, answers, quote }: Pick<SurveyProgressRequest, "revision" | "answers" | "quote">) {
  return revision !== undefined && Number.isSafeInteger(revision) && revision > 0 &&
    (quote === undefined || quote === "allow" || quote === "deny") &&
    !!answers && typeof answers === "object" && !Array.isArray(answers) && Object.values(answers).every(value =>
      typeof value === "string" || (Array.isArray(value) && value.every(id => typeof id === "string")));
}

export function decodeStudy(saved: SavedStudy, now: number): SavedStudy | null {
  if (!saved) return null;
  const { study: stored, request, draft } = saved;
  if (!stored || !(Date.parse(stored.expiresAt) > now) || (stored.language !== "en" && stored.language !== "zh") ||
    !Number.isSafeInteger(stored.pageCount) || stored.pageCount < 1 || typeof stored.title !== "string" ||
    !request || typeof request.sessionId !== "string" || !uuid.test(request.sessionId)) return null;
  const study = header(stored);
  const { sessionId, action, client } = request;
  if (action === "start" && request.consented === true) {
    // Old pending starts predate client reporting. Preserve the original body.
    if (request.individual !== undefined && request.individual !== true) return null;
    if (client === undefined && !request.individual) return { study, request: { sessionId, action, consented: true } };
    if (client === "web" || client === "wechat") return { study, request: startRequest(sessionId, client, request.individual) };
    return null;
  }
  if (client !== undefined || request.individual !== undefined) return null;
  if (action === "resume") {
    if (draft !== undefined && (!draft || !validDraft(draft))) return null;
    return { study, request: { sessionId, action }, draft };
  }
  if (action !== "next" && action !== "back" && action !== "submit") return null;
  if (typeof request.requestId !== "string" || !uuid.test(request.requestId) || !validDraft(request)) return null;
  if (action !== "submit" && request.quote !== undefined) return null;
  return { study, request };
}
