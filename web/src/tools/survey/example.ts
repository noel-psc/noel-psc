import type { SurveyDefinition } from "./api";

export const workshopExample: SurveyDefinition = {
  format: "noel-survey/1",
  title: "周末街拍工作坊",
  pages: [{
    title: "从外白渡桥到乍浦路桥，想听听你一路上的感受。",
    questions: [
      {
        id: "session", type: "single", title: "你参加了哪一场？", required: true,
        options: [
          { id: "walk", title: "沿河街拍" },
          { id: "review", title: "线上讲评" },
          { id: "both", title: "两场都参加了" },
        ],
      },
      {
        id: "route", type: "short", title: "哪一段路线最值得再走一次？", required: false,
        when: { question: "session", op: "eq", value: "walk" },
      },
      {
        id: "topics", type: "multiple", title: "下次想试试哪些主题？", required: true,
        options: [
          { id: "portrait", title: "雨天人像" },
          { id: "street", title: "建筑和街道" },
          { id: "night", title: "夜间慢门" },
        ],
      },
      { id: "rating", type: "rating", title: "你对工作坊的整体体验满意吗？", required: true },
      {
        id: "suggestion", type: "long", title: "哪些地方还可以改进？", required: false,
        when: { question: "rating", op: "lte", value: 2 },
      },
    ],
  }],
};
