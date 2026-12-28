import { requestJSON as request } from "../../lib/api";
import type { components } from "../../lib/api-schema.d.ts";

type Schemas = components["schemas"];
export type SurveyDefinition = Schemas["SurveyDefinition"];
export type SurveyQuestion = Schemas["SurveyQuestion"];
export type SurveyOption = Schemas["SurveyOption"];
export type SurveyRow = Schemas["SurveyRow"];
export type SurveyPredicate = Schemas["SurveyPredicate"];
export type SurveyCondition = Schemas["SurveyCondition"];
export type SurveySummary = Schemas["SurveySummary"];
export type SurveyBatch = Schemas["SurveyBatch"];
export type SurveyDraft = Schemas["SurveyDraft"];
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
  get: (code: string) => requestJSON<SurveyDraft>(survey(code)),
  save: (code: string, body: Schemas["SaveSurvey"]) =>
    requestJSON<SurveyDraft>(survey(code), { method: "PUT", body }),
  delete: (code: string, revision: number) =>
    requestJSON<void>(survey(code), { method: "DELETE", body: { revision } }),
  publish: (code: string, body: PublishSurvey) =>
    requestJSON<SurveyBatch>(`${survey(code)}/batches`, { method: "POST", body }),
  close: (code: string, id: string) => requestJSON<void>(`${batch(code, id)}/close`, { method: "POST" }),
  results: (code: string, id: string) => requestJSON<SurveyResults>(`${batch(code, id)}/results`),
  comments: (code: string, id: string, question: string, before?: number) => {
    const params = new URLSearchParams({ question });
    if (before !== undefined) params.set("before", String(before));
    return requestJSON<SurveyComments>(`${batch(code, id)}/comments?${params}`);
  },
  form: (id: string) => requestJSON<PublicSurvey>(form(id)),
  submit: (id: string, body: SurveySubmission) =>
    requestJSON<SurveyReceipt>(`${form(id)}/responses`, { method: "POST", body }),
};
