import { requestJSON as request } from "../../lib/api";
import type { components } from "../../lib/api-schema.d.ts";

type Schemas = components["schemas"];
export type SurveyDefinition = Schemas["SurveyDefinition"];
export type SurveyPage = Schemas["SurveyPage"];
export type SurveyEdition = Schemas["SurveyEdition"];
export type SurveyLanguage = Schemas["SurveyLanguage"];
export type SurveyPurpose = Schemas["SurveyPurpose"];
export type StudyInvitation = Schemas["StudyInvitation"];
export type SurveyStep = Schemas["SurveyStep"];
export type SurveyProgressRequest = Schemas["SurveyProgressRequest"];
export type SurveyProgress = Schemas["SurveyProgress"];
export type SurveyAnswers = Schemas["SurveyAnswers"];
export type SurveyAnalysis = Schemas["SurveyAnalysis"];
export type SurveyOriginals = Schemas["SurveyOriginals"];
export type SurveyRecord = Schemas["SurveyRecord"];
export type SurveyDimension = Schemas["SurveyDimension"];
export type SurveyDimensionItem = Schemas["SurveyDimensionItem"];
export type SurveyDimensionScore = Schemas["SurveyDimensionScore"];
export type SurveyDimensionStats = Schemas["SurveyDimensionStats"];
export type SurveyStudyStats = Schemas["SurveyStudyStats"];
export type SurveyQuestion = Schemas["SurveyQuestion"];
export type SurveyImage = Schemas["SurveyImage"];
export type SurveyAppearance = Schemas["SurveyAppearance"];
export type SurveyStyle = Schemas["SurveyStyle"];
export type SurveyMark = Schemas["SurveyMark"];
export type SurveyOption = Schemas["SurveyOption"];
export type SurveyRow = Schemas["SurveyRow"];
export type SurveyPredicate = Schemas["SurveyPredicate"];
export type SurveyCondition = Schemas["SurveyCondition"];
export type SurveySummary = Schemas["SurveySummary"];
export type SurveyBatch = Schemas["SurveyBatch"];
export type SurveyDraft = Schemas["SurveyDraft"];
export type SurveySource = Schemas["SurveySource"];
export type SaveSurveyCheck = Schemas["SaveSurveyCheck"];
export type SurveyCheckReport = Schemas["SurveyCheckReport"];
export type PublishSurvey = Schemas["PublishSurvey"];
export type PublicSurvey = Schemas["PublicSurvey"];
export type SurveySubmission = Schemas["SurveySubmission"];
export type SurveyReceipt = Schemas["SurveyReceipt"];
export type SurveyResults = Schemas["SurveyResults"];
export type SurveyComments = Schemas["SurveyComments"];

// A timeout is not proof of failure. The same operation ID recovers an acknowledgement.
function requestJSON<T>(url: string, options?: { method: string; body?: unknown }) {
  return request<T>(url, { ...options, signal: AbortSignal.timeout(20_000) });
}

const catalogue = "/api/v1/workspace/surveys";
const survey = (code: string) => `${catalogue}/${encodeURIComponent(code)}`;
const batch = (code: string, id: string) => `${survey(code)}/batches/${encodeURIComponent(id)}`;
const form = (id: string) => `/api/v1/forms/${encodeURIComponent(id)}`;

export function surveyUrl(id: string) {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  const origin = local ? `http://q.localhost:${window.location.port}` : "https://q.noel-psc.cn";
  return new URL(`/${encodeURIComponent(id)}`, origin).href;
}

export const surveyApi = {
  list: () => requestJSON<SurveySummary[]>(catalogue),
  uploadImage: (file: File) => requestJSON<{ id: string }>("/api/v1/workspace/survey-images", { method: "POST", body: file }),
  get: (code: string) => requestJSON<SurveyDraft>(survey(code)),
  source: (code: string) => requestJSON<SurveySource>(`${survey(code)}/source`),
  save: (code: string, body: Schemas["SaveSurvey"]) =>
    requestJSON<SurveyDraft>(survey(code), { method: "PUT", body }),
  delete: (code: string, revision: number) =>
    requestJSON<void>(survey(code), { method: "DELETE", body: { revision } }),
  checks: (code: string) => requestJSON<SurveyCheckReport>(`${survey(code)}/checks`),
  previewChecks: (code: string, body: SurveySource) =>
    requestJSON<SurveyCheckReport>(`${survey(code)}/checks/preview`, { method: "POST", body }),
  saveCheck: (code: string, body: SaveSurveyCheck) =>
    requestJSON<void>(`${survey(code)}/checks`, { method: "POST", body }),
  deleteCheck: (code: string, id: string) =>
    requestJSON<void>(`${survey(code)}/checks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  publish: (code: string, body: PublishSurvey) =>
    requestJSON<SurveyBatch>(`${survey(code)}/batches`, { method: "POST", body }),
  close: (code: string, id: string) => requestJSON<void>(`${batch(code, id)}/close`, { method: "POST" }),
  results: (code: string, id: string, language: SurveyLanguage = "zh") =>
    requestJSON<SurveyResults>(`${batch(code, id)}/results${language === "en" ? "?language=en" : ""}`),
  comments: (code: string, id: string, question: string, before?: number, language: SurveyLanguage = "zh") => {
    const params = new URLSearchParams({ question });
    if (language === "en") params.set("language", language);
    if (before !== undefined) params.set("before", String(before));
    return requestJSON<SurveyComments>(`${batch(code, id)}/comments?${params}`);
  },
  originals: (code: string, id: string, records: string[]) =>
    requestJSON<SurveyOriginals>(`${batch(code, id)}/originals`, { method: "POST", body: { records } }),
  analysis: (code: string, id: string, quotes: boolean, before?: number, language?: SurveyLanguage) => {
    const params = new URLSearchParams({ quotes: String(quotes) });
    if (language) params.set("language", language);
    if (before !== undefined) params.set("before", String(before));
    return requestJSON<SurveyAnalysis>(`${batch(code, id)}/analysis?${params}`);
  },
  form: (id: string) => requestJSON<PublicSurvey | StudyInvitation>(form(id)),
  progress: (id: string, body: SurveyProgressRequest) =>
    requestJSON<SurveyProgress>(`${form(id)}/progress`, { method: "POST", body }),
  submit: (id: string, body: SurveySubmission) =>
    requestJSON<SurveyReceipt>(`${form(id)}/responses`, { method: "POST", body }),
};
