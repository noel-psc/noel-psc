import type { SurveyDefinition } from "./api";

export const researchExample: SurveyDefinition = {
  format: "noel-survey/2",
  title: "城市观察体验回访",
  pages: [{
    title: "回想最近三个月的散步经历，再读一段沿河路线介绍。",
    questions: [
      {
        id: "visits", type: "matrix", title: "你去过这些地方几次？", required: true,
        options: [
          { id: "never", title: "没去过" },
          { id: "once", title: "1 次" },
          { id: "often", title: "2 次及以上" },
        ],
        rows: [
          { id: "market", title: "露天市集", special: { id: "unsure", title: "记不清" } },
          { id: "river", title: "滨河步道", special: { id: "unsure", title: "记不清" } },
          { id: "pier", title: "老码头", special: { id: "unsure", title: "记不清" } },
        ],
      },
      {
        id: "record", type: "matrix_multiple", title: "去过的地方，你留下了哪些记录？", required: false,
        maxSelections: 2,
        options: [
          { id: "photo", title: "照片" },
          { id: "sound", title: "录音" },
          { id: "sketch", title: "速写" },
          { id: "none", title: "没有留下记录", exclusive: true },
          { id: "unclear", title: "想不起来了", exclusive: true },
        ],
        rows: [
          { id: "market", title: "露天市集", when: { question: "visits.market", op: "in", value: ["once", "often"] } },
          { id: "river", title: "滨河步道", when: { question: "visits.river", op: "in", value: ["once", "often"] } },
          { id: "pier", title: "老码头", when: { question: "visits.pier", op: "in", value: ["once", "often"] } },
        ],
      },
      {
        id: "return", type: "single", title: "去过河边以后，你有没有专程再去？", required: true,
        when: { op: "any", rules: [
          { question: "visits.river", op: "in", value: ["once", "often"] },
          { question: "visits.pier", op: "in", value: ["once", "often"] },
        ] },
        options: [{ id: "yes", title: "有" }, { id: "no", title: "没有" }],
      },
      {
        id: "pair", type: "short", title: "如果把两处的照片放在一起，你会给它们起什么名字？", required: false,
        when: { op: "all", rules: [
          { question: "record.river", op: "in", value: ["photo"] },
          { question: "record.pier", op: "in", value: ["photo"] },
        ] },
      },
      {
        id: "walk", type: "material", title: "河岸慢行线", required: false,
        body: "从钟楼下的石阶出发，沿河向东走。经过两座小桥，右手边有一间蓝色的旧候船室。\n\nThe walk ends at the old ferry pier. The last ferry leaves at sunset.",
      },
      {
        id: "end", type: "single", title: "按这段介绍，终点在哪里？", required: true,
        options: [{ id: "clock", title: "钟楼" }, { id: "bridge", title: "第二座小桥" }, { id: "pier", title: "老码头" }],
      },
      {
        id: "review", type: "scale", title: "读完路线介绍，你有多同意以下说法？", required: true,
        options: [
          { id: "strongly_disagree", title: "完全不同意" },
          { id: "disagree", title: "不太同意" },
          { id: "neutral", title: "一般" },
          { id: "agree", title: "比较同意" },
          { id: "strongly_agree", title: "完全同意" },
        ],
        rows: [
          { id: "clear", title: "我能看懂路线" },
          { id: "try", title: "我想去走走", required: false },
          { id: "accurate", title: "这段描述和实地情况一致", special: { id: "unknown", title: "没去过，无法判断" } },
        ],
      },
      {
        id: "changes", type: "multiple", title: "介绍里还需要补充什么？", required: false, maxSelections: 2,
        options: [
          { id: "distance", title: "全程距离" }, { id: "time", title: "预计用时" }, { id: "access", title: "无障碍路线" },
          { id: "none", title: "目前够用了", exclusive: true }, { id: "unsure", title: "还没想好", exclusive: true },
        ],
      },
      {
        id: "notes", type: "long", title: "你还想知道哪些通行细节？", required: false,
        when: { question: "changes", op: "in", value: ["access"] },
      },
    ],
  }],
};
