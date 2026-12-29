import type { SurveyDefinition, SurveyEdition, SurveyQuestion } from "./api";

const arrival = "The Blue Lantern ferry leaves from the east pier at six. Bicycles travel free.";
const weather = "On rainy days, passengers wait inside the clock tower.";
const crossing = "The crossing takes twelve minutes. The last stop is Pine Island.";

function ferryStudy(english: boolean): SurveyEdition {
  const text = (zh: string, en: string) => english ? en : zh;
  const options = (items: [string, string, string][]) => items.map(([id, zh, en]) => ({ id, title: text(zh, en) }));
  const background: SurveyQuestion = english ? {
    id: "map_use", type: "single", title: "How do you usually find a new place?", required: true,
    options: [{ id: "map", title: "Using a map" }, { id: "ask", title: "Asking someone" }],
  } : {
    id: "travel", type: "single", title: "你平时更常乘坐哪种交通工具？", required: true,
    options: [{ id: "bus", title: "公交车" }, { id: "rail", title: "地铁" }],
  };
  return {
    title: text("渡口导览阅读研究", "Reading a ferry guide"),
    pages: [
      {
        title: text("出发前", "Before the trip"), lockAfter: true,
        questions: [background, {
          id: "expectation", type: "short", required: false, quote: true,
          title: text("看到一份渡口导览，你最先会找什么？", "What would you look for first in a ferry guide?"),
        }],
      },
      {
        title: text("过往经历", "Past experience"),
        questions: [{
          id: "ferry", type: "single", required: true,
          title: text("过去一年你坐过渡船吗？", "Have you taken a ferry in the past year?"),
          options: [
            ...options([["yes", "坐过", "Yes"], ["no", "没坐过", "No"]]),
            { id: "uncertain", title: text("记不清", "I cannot remember"), code: 96 },
          ],
        }, {
          id: "sign", type: "short", required: false, when: { question: "ferry", op: "eq", value: "yes" },
          title: text("你记得码头上哪条提示？", "Which sign at the pier do you remember?"),
        }],
      },
      {
        title: text("阅读下面的英文导览", "Read the guide"),
        questions: [{
          id: "passage", type: "material", required: false, title: "Blue Lantern ferry",
          body: [arrival, weather, crossing].join("\n\n"),
          alternative: [weather, crossing, arrival].join("\n\n"),
        }, {
          id: "stop", type: "single", required: true, correct: "pine",
          title: text("渡船的终点是哪里？", "Where does the trip end?"),
          options: options([["pier", "东码头", "East pier"], ["pine", "松岛", "Pine Island"], ["unsure", "不确定", "Not sure"]]),
        }, {
          id: "fare", type: "single", required: true, correct: "free",
          title: text("携带自行车要额外付费吗？", "Is there a charge for a bicycle?"),
          options: options([["fee", "需要付费", "There is a fee"], ["free", "免费", "It is free"], ["unsure", "不确定", "Not sure"]]),
        }, {
          id: "shelter", type: "single", required: true, correct: "tower",
          title: text("雨天乘客在哪里等候？", "Where do passengers wait when it rains?"),
          options: options([["tower", "钟楼里", "Inside the clock tower"], ["boat", "船上", "On board"], ["unsure", "不确定", "Not sure"]]),
        }, {
          id: "clarity", type: "scale", required: false,
          title: text("你有多同意以下说法？", "How much do you agree with these statements?"),
          options: options([
            ["strong_no", "完全不同意", "Strongly disagree"], ["no", "不同意", "Disagree"],
            ["neutral", "一般", "Neutral"], ["yes", "同意", "Agree"], ["strong_yes", "完全同意", "Strongly agree"],
          ]),
          rows: [
            { id: "time", title: text("我能找到发船时间", "I can find the departure time") },
            { id: "weather", title: text("雨天的安排很清楚", "The rainy day instructions are clear") },
            { id: "familiar", title: text("导览和我见过的码头标识一致", "This matches the signs I have seen at ferry terminals"),
              special: { id: "unknown", title: text("没见过，无法判断", "I have not seen one and cannot judge"), code: 97 } },
          ],
        }],
      },
      {
        title: text("读完之后", "After reading"),
        questions: [{
          id: "compare", type: "rating", required: false, when: { question: "ferry", op: "eq", value: "yes" },
          title: text("与上次乘船时相比，这份导览好用吗？", "Compared with your last trip, how useful is this guide?"),
        }, {
          id: "suggestion", type: "long", required: false, quote: true,
          title: text("你会怎样修改这份导览？", "How would you improve the guide?"),
        }],
      },
    ],
  };
}

export const studyExample: SurveyDefinition = { format: "noel-survey/3", ...ferryStudy(false), english: ferryStudy(true) };
