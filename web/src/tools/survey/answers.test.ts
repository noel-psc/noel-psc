import { describe, expect, it } from "vitest";
import type { SurveyOption, SurveyQuestion } from "./api";
import { answerPath, decodeResponse, submission, submittedAnswers, toggleChoice } from "./core/answers";
import { matrixColumns, scaleLayout } from "./core/fields";
import { restorePage } from "./core/progress";

const submissionId = "0f18a846-5f67-4f3f-a79a-a31361641f77";

const questions: SurveyQuestion[] = [
  { id: "constructor", title: "整体体验", type: "rating", required: true },
  { id: "venue", title: "场地", type: "rating", required: false, when: { question: "constructor", op: "lte", value: 3 } },
  { id: "detail", title: "场地问题", type: "long", required: true, when: { question: "venue", op: "lte", value: 2 } },
  { id: "note", title: "其他建议", type: "long", required: false },
];

describe("respondent answers", () => {
  it("discards an entire branch immediately and never revives the previous follow-up", () => {
    const low = answerPath(questions, { constructor: "3", venue: "2", detail: "太热", note: "保留这条" });
    expect(low.answered).toBe(4);
    const high = answerPath(questions, { ...low.answers, constructor: "4" });
    expect(high.answers).toEqual({ constructor: "4", note: "保留这条" });
    expect(high.visible.map(item => item.question.id)).toEqual(["constructor", "note"]);
    const again = answerPath(questions, { ...high.answers, constructor: "1" });
    expect(again.visible.map(item => item.question.id)).toEqual(["constructor", "venue", "note"]);
    expect(again.answers).toEqual({ constructor: "1", note: "保留这条" });
  });

  it("does not let an inherited or invalid rating expose stale text when resuming", () => {
    const inherited = Object.create({ constructor: "1" });
    for (const input of [inherited, { constructor: "0" }, { constructor: "" }]) {
      input.venue = "2";
      input.detail = "旧答案";
      const path = answerPath(questions, input);
      expect(path.answers).toEqual({});
      expect(path.visible[0].error).toBeTruthy();
      expect(path.visible.map(item => item.question.id)).toEqual(["constructor", "note"]);
    }
  });

  it("counts Unicode code points and rejects whitespace only for required answers", () => {
    const ratings = { constructor: "1", venue: "1" };
    const empty = answerPath(questions, { ...ratings, detail: " \n", note: "\t" });
    expect(empty.answered).toBe(2);
    expect(empty.visible.filter(item => item.error).map(item => item.question.id)).toEqual(["detail"]);
    const detail = "𠮷".repeat(2000);
    expect(answerPath(questions, { ...ratings, detail }).visible[2].error).toBe("");
    expect(answerPath(questions, { ...ratings, detail: `${detail}字` }).visible[2].error).toBeTruthy();
  });

  it("clears single-choice follow-ups when the source is cleared, changed or removed", () => {
    const options = [{ id: "here", title: "线下" }, { id: "away", title: "线上" }];
    const source: SurveyQuestion = { id: "mode", title: "参加方式", type: "single", required: false, options };
    const follow: SurveyQuestion = { id: "site", title: "场地", type: "rating", required: true,
      when: { question: "mode", op: "eq", value: "here" } };
    const detail: SurveyQuestion = { id: "reason", title: "场地问题", type: "short", required: true,
      when: { question: "site", op: "lte", value: 2 } };
    const form = [source, follow, detail];
    const previous = answerPath(form, { mode: "here", site: "1", reason: "太热" });
    expect(previous.answered).toBe(3);
    for (const mode of ["", "away", "线下", ["here"]]) {
      const changed = answerPath(form, { ...previous.answers, mode });
      expect(changed.visible.map(item => item.question.id)).toEqual(["mode"]);
      expect(changed.answers).toEqual(mode === "away" ? { mode } : {});
      const again = answerPath(form, { ...changed.answers, mode: "here" });
      expect(again.answers).toEqual({ mode: "here" });
      expect(again.visible[1].error).toBeTruthy();
    }
    const edited = { ...source, options: [options[1], { id: "both", title: "混合" }] };
    expect(answerPath([edited, follow, detail], previous.answers).answers).toEqual({});
    expect(answerPath([{ ...source, type: "short", options: undefined }, follow], previous.answers).answers)
      .toEqual({ mode: "here" });
  });

  it("keeps multiple choices in definition order and retries the same selection after a reload", () => {
    const options = [{ id: "z", title: "展览" }, { id: "constructor", title: "讲座" }, { id: "a", title: "讨论" }];
    const events: SurveyQuestion = { id: "activities", title: "参加的活动", type: "multiple", required: true, options };
    const path = answerPath([events], { activities: ["a", "removed", "constructor", "z", "a"] });
    expect(path.answered).toBe(1);
    expect(path.answers.activities).toEqual(["z", "constructor", "a"]);
    const edited = answerPath([{ ...events, options: [options[2], options[0]] }], path.answers);
    expect(edited.answers.activities).toEqual(["a", "z"]);
    const body = submission(edited.answers, submissionId);
    const raw = JSON.stringify({ expiresAt: "2027-01-01T00:00:00Z", response: body });
    expect(decodeResponse(raw, 0)?.response).toEqual({
      submissionId, consented: true, answers: { activities: ["a", "z"] },
    });
    for (const activities of [[], ["removed"], "a"]) {
      const cleared = answerPath([events], { activities });
      expect(cleared.answers).toEqual({});
      expect(cleared.answered).toBe(0);
      expect(cleared.visible[0].error).toBeTruthy();
    }
  });

  it("validates short answers as one line of at most 200 Unicode code points", () => {
    const form: SurveyQuestion[] = [{ id: "note", title: "一句话建议", type: "short", required: true }];
    const note = "𠮷".repeat(200);
    expect(answerPath(form, { note }).visible[0].error).toBe("");
    expect(answerPath(form, { note: `${note}字` }).visible[0].error).toContain("200 字");
    for (const invalid of ["前\r\n后", "前\u2028后", "前\u0085后", "   ", ["a"]]) {
      const path = answerPath(form, { note: invalid });
      expect(path.visible[0].error).toBeTruthy();
      expect(submittedAnswers(path.answers)).toEqual({});
    }
  });

  it("replays the disclosed single-page scope, without upgrading an earlier pending response", () => {
    const expiresAt = "2027-01-01T00:00:00Z";
    const response = submission({ notes: "一句话" }, submissionId, "web", true);
    expect(decodeResponse(JSON.stringify({ expiresAt, response }), 0)?.response).toEqual({
      consented: true, individual: true, client: "web", answers: { notes: "一句话" }, submissionId,
    });
    expect(submission({}, submissionId, "wechat")).not.toHaveProperty("individual");
    expect(decodeResponse(JSON.stringify({ expiresAt, response: { ...response, individual: "true" } }), 0)).toBeNull();
  });

  it("keeps the exact pending submission across reloads, omitting blanks and expired data", () => {
    const path = answerPath(questions, { constructor: "4", detail: "已隐藏", note: "\n " });
    const body = submission(path.answers, submissionId);
    const expiresAt = "2027-01-01T00:00:00Z";
    const raw = JSON.stringify({ expiresAt, response: body });
    expect(decodeResponse(raw, Date.parse(expiresAt) - 1)?.response).toEqual({
      submissionId, consented: true, answers: { constructor: "4" },
    });
    expect(decodeResponse(raw, Date.parse(expiresAt))).toBeNull();
  });
});

describe("row answers and reading material", () => {
  const options = [{ id: "never", title: "没去过" }, { id: "once", title: "一次" }, { id: "often", title: "经常" }];
  const visits: SurveyQuestion = { id: "visits", title: "拍摄次数", type: "matrix", required: true, options,
    rows: [{ id: "river", title: "河边" }, { id: "park", title: "公园", required: false }] };
  const river = { question: "visits.river", op: "in" as const, value: ["once", "often"] };
  const park = { ...river, question: "visits.park" };
  const material: SurveyQuestion = { id: "story", title: "城市观察", type: "material", required: false,
    body: "天刚亮。\n\n街灯还亮着。", when: { op: "any", rules: [river, park] } };
  const scale: SurveyQuestion = { id: "light", title: "光线充足吗", type: "scale", required: false,
    options: [{ id: "low", title: "不足" }, { id: "high", title: "充足" }],
    rows: [{ id: "river", title: "河边", when: river }, { id: "park", title: "公园", when: park, required: true,
      special: { id: "unsure", title: "无法判断" } }] };
  const reason: SurveyQuestion = { id: "reason", title: "为什么", type: "short", required: true,
    when: { op: "all", rules: [river, { question: "light.park", op: "eq", value: "unsure" }] } };
  const form = [visits, material, scale, reason];

  it("shares definitions only across visible rows, never rates a matrix or hides image choices", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `level${i}`, title: `${i + 1}` }));
    const scaleWith = (title: string): SurveyQuestion => ({ ...scale, options: [six[0], { id: "final", title }] });
    expect(scaleLayout(scaleWith("完全不同意"), 2)).toBe("inline");
    expect(scaleLayout({ ...scale, options: six, rows: [{ id: "bridge", title: "桥", special: { id: "na", title: "没有去过，无法判断" } }] }, 1)).toBe("inline");
    expect(scaleLayout(visits, 2)).toBe("list");
    expect(scaleLayout({ ...scale, options: [six[0]] }, 2)).toBe("list");
    expect(scaleLayout({ ...scale, options: [...six, { id: "seventh", title: "7" }] }, 2)).toBe("list");
    for (const title of ["能指出一条替代路线", "Can explain the route to someone who has never been there", "长\n描述", "多\r行", "分\u2028段"]) {
      expect(scaleLayout(scaleWith(title), 2)).toBe("shared");
      expect(scaleLayout(scaleWith(title), 1)).toBe("list");
    }
  });

  it("keeps short matrix labels in even groups without treating a special response as a score", () => {
    expect(matrixColumns(visits)).toBe(3);
    expect(matrixColumns({ ...visits, options: options.slice(0, 2) })).toBe(2);
    expect(matrixColumns({ ...visits, rows: [{ id: "row", title: "市集", special: { id: "na", title: "不清楚" } }] })).toBe(1);
    expect(matrixColumns({ ...visits, options: [...options, { id: "else", title: "我只听朋友描述过这里的样子" }] })).toBe(1);
    expect(matrixColumns({ ...visits, options: options.map(o => ({ ...o, image: { id: "a".repeat(24), alt: "街道" } })) })).toBe(1);
  });

  it("counts active rows, honors both required overrides and accepts a special choice only on its own row", () => {
    const initial = answerPath(form, {});
    expect(initial.eligible).toBe(2);
    expect(initial.visible[0].fields.map(field => field.error)).toEqual(["请回答这一行", ""]);
    const path = answerPath(form, { visits: "once", "visits.park": "once", "visits.river": "often", story: "文本",
      "light.river": "unsure", "light.park": "2", "light.roof": "high", reason: "不适用" });
    expect(path.visible.map(block => block.question.id)).toEqual(["visits", "story", "light"]);
    expect(path.eligible).toBe(4);
    expect(path.answered).toBe(2);
    expect(path.visible[2].fields.filter(field => field.error).map(field => field.key)).toEqual(["light.park"]);
    expect(path.answers).toEqual({ "visits.park": "once", "visits.river": "often" });
    const complete = answerPath(form, { ...path.answers, "light.park": "unsure", reason: "天还没亮" });
    expect(complete.eligible).toBe(5);
    expect(complete.answered).toBe(4);
    expect(submittedAnswers(complete.answers)).toEqual({ ...path.answers, "light.park": "unsure", reason: "天还没亮" });
  });

  it("clears only ineligible rows, then the whole empty matrix, its material and dependent answers", () => {
    const full = { "visits.park": "once", "visits.river": "often", "light.park": "unsure", "light.river": "low", reason: "下雨" };
    for (const removed of ["river", "park"]) {
      const partial = answerPath(form, { ...full, [`visits.${removed}`]: "never" });
      const other = removed === "river" ? "park" : "river";
      expect(partial.visible.map(block => block.question.id)).toEqual(["visits", "story", "light"]);
      expect(partial.answers).toEqual({ [`visits.${removed}`]: "never", [`visits.${other}`]: other === "river" ? "often" : "once",
        [`light.${other}`]: other === "river" ? "low" : "unsure" });
      const neither = answerPath(form, { ...partial.answers, [`visits.${other}`]: "never" });
      expect(neither.visible.map(block => block.question.id)).toEqual(["visits"]);
      expect(neither.eligible).toBe(2);
      const again = answerPath(form, { ...neither.answers, "visits.park": "once", "visits.river": "often" });
      expect(again.answers).toEqual({ "visits.park": "once", "visits.river": "often" });
    }
  });

  it("numbers only visible questions and recalls the last applicable passage after a change", () => {
    const intro = { ...material, id: "intro", when: undefined };
    const last = { ...reason, when: undefined };
    const sequence = [intro, visits, material, scale, last];
    const shown = answerPath(sequence, { "visits.river": "once" });
    expect(shown.visible.at(-1)).toMatchObject({ number: 3, material });
    const hidden = answerPath(sequence, { "visits.river": "never" });
    expect(hidden.visible.at(-1)).toMatchObject({ number: 2, material: intro });
  });

  it("recomputes both block and row predicates when restoring a draft or editing a scale option", () => {
    const conditional = { ...scale, when: river };
    const response = { consented: true, answers: { "visits.river": "never", "visits.park": "often", "light.park": "unsure", reason: "旧答" } };
    const saved = decodeResponse(JSON.stringify({ expiresAt: "2027-01-01T00:00:00Z", response }), 0)!;
    const hidden = answerPath([visits, conditional, reason], saved.response.answers);
    expect(hidden.answers).toEqual({ "visits.river": "never", "visits.park": "often" });
    const edited = { ...scale, rows: scale.rows!.map(row => ({ ...row, special: undefined })) };
    const restored = answerPath([visits, edited, reason], { ...saved.response.answers, "visits.river": "once", "light.river": "high" });
    expect(restored.answers).toEqual({ "visits.river": "once", "visits.park": "often", "light.river": "high" });
    expect(restored.visible[1].fields.find(field => field.error)?.key).toBe("light.park");
  });
});

describe("paged trial answers", () => {
  const intro: SurveyQuestion = { id: "intro", type: "material", title: "Route", body: "Walk by the river.", required: false };
  const source: SurveyQuestion = { id: "weather", title: "Weather", type: "rating", required: true };
  const when = { question: source.id, op: "lte" as const, value: 2 };
  const route: SurveyQuestion = { id: "route", type: "matrix", title: "Stops", required: true,
    options: [{ id: "yes", title: "Yes" }, { id: "no", title: "No" }],
    rows: [{ id: "bridge", title: "Bridge", when }, { id: "bank", title: "Bank" }] };
  const note: SurveyQuestion = { id: "note", title: "Describe your visit", type: "short", required: true,
    when: { op: "eq", question: "route.bridge", value: "yes" } };
  const first = { title: "Start", questions: [intro, source] };
  const second = { title: "Stops", questions: [route] };
  const third = { title: "Comments", questions: [note] };
  const sequence = [...first.questions, ...second.questions, ...third.questions];

  it("resolves earlier sources without carrying their question numbers, review links or errors onto the current page", () => {
    const current = answerPath(sequence, { weather: "1", "route.bridge": "yes" }, "en", second);
    expect(current.visible.map(block => [block.number, block.question.id, block.material])).toEqual([[1, "route", undefined]]);
    expect(current.eligible).toBe(2);
    expect(current.answered).toBe(1);
    expect(current.visible[0].fields[1].error).toBe("Please answer this row.");
    const next = answerPath(sequence, current.answers, "en", third);
    expect(next.visible[0].error).toBe("Please answer this question.");
    expect(answerPath(sequence, { ...next.answers, note: "x".repeat(201) }, "en", third).visible[0].error).toContain("200 characters");
  });

  it("removes later answers made ineligible by an earlier edit, even if the earlier answer is then reverted", () => {
    const original = { weather: "1", "route.bridge": "yes", "route.bank": "no", note: "A quiet path" };
    const back = answerPath(sequence, original, "en", first);
    expect(back.answers).toEqual(original);
    const changed = answerPath(sequence, { ...back.answers, weather: "4" }, "en", first);
    expect(changed.answers).toEqual({ weather: "4", "route.bank": "no" });
    expect(answerPath(sequence, changed.answers, "en", third).visible).toEqual([]);
    const reverted = answerPath(sequence, { ...changed.answers, weather: "1" }, "en", second);
    expect(reverted.answers).toEqual({ weather: "1", "route.bank": "no" });
    expect(reverted.visible[0].fields[0].error).toBe("Please answer this row.");
  });
});

describe("conditional single choices", () => {
  const visits: SurveyQuestion = { id: "visits", type: "matrix", title: "去过哪些展厅？", required: false,
    options: [{ id: "yes", title: "去过" }, { id: "no", title: "没去过" }],
    rows: [{ id: "east", title: "东厅" }, { id: "west", title: "西厅" }] };
  const east = { question: "visits.east", op: "eq" as const, value: "yes" };
  const west = { ...east, question: "visits.west" };
  const choice: SurveyQuestion = { id: "hall", type: "single", title: "想再去哪里？", label: "H(b).", required: true,
    options: [{ id: "east", title: "东厅", when: east }, { id: "west", title: "西厅", when: west },
      { id: "both", title: "两厅都想去", when: { op: "all", rules: [east, west] } }] };
  const reason: SurveyQuestion = { id: "why", type: "long", title: "东厅哪里吸引你？", required: true,
    when: { question: "hall", op: "in", value: ["east", "both"] } };
  const first = { title: "参观", questions: [visits] };
  const last = { title: "重游", questions: [choice, reason] };
  const form = [visits, choice, reason];
  const both = { "visits.east": "yes", "visits.west": "yes", hall: "east", why: "壁画" };

  it("skips a required question with no matching choices and never preselects the only remaining choice", () => {
    const empty = answerPath(form, { "visits.west": "no", hall: "east", why: "旧答" }, "zh", last);
    expect(empty).toEqual({ answers: { "visits.west": "no" }, visible: [], eligible: 0, answered: 0 });
    const one = answerPath(form, { "visits.west": "yes" }, "zh", last);
    expect(one).toMatchObject({ answers: { "visits.west": "yes" }, eligible: 1, answered: 0 });
    expect(one.visible[0].question.options?.map(option => option.id)).toEqual(["west"]);
    expect(one.visible[0].error).toBe("请回答这道题");
    const gated = { ...choice, when: east };
    expect(answerPath([visits, gated, reason], { "visits.west": "yes", hall: "west" }).visible.map(block => block.question.id))
      .toEqual(["visits"]);
  });

  it("keeps valid selections across pages and clears invalid ones before deciding downstream visibility", () => {
    const retained = { ...both, "visits.west": "no" };
    expect(answerPath(form, retained, "zh", first).answers).toEqual(retained);
    const changed = answerPath(form, { ...both, "visits.east": "no" }, "zh", first);
    expect(changed.answers).toEqual({ "visits.east": "no", "visits.west": "yes" });
    const reverted = answerPath(form, { ...changed.answers, "visits.east": "yes" }, "zh", last);
    expect(reverted.answers).toEqual({ "visits.east": "yes", "visits.west": "yes" });
    expect(reverted.visible.map(block => block.question.id)).toEqual(["hall"]);
    expect(reverted.visible[0].question.options?.map(option => option.id)).toEqual(["east", "west", "both"]);
  });

  it("rechecks local choices on recovery, including a hidden source row with a saved answer", () => {
    const study = { title: "展览", language: "zh" as const, pageCount: 1, expiresAt: "2027-04-01T00:00:00Z" };
    const entry: SurveyQuestion = { id: "entry", type: "rating", title: "入口体验", required: false };
    const partial = { ...visits, rows: [{ id: "east", title: "东厅", when: { question: "entry", op: "lte" as const, value: 2 } },
      { id: "west", title: "西厅" }] };
    const page = { title: "参观", questions: [entry, partial, choice, reason] };
    const step = { revision: 2, pageIndex: 0, page, answers: {}, canBack: false };
    const { path } = restorePage(study, step, { revision: 2, answers: { ...both, entry: "5", hall: "both" } });
    expect(path.answers).toEqual({ entry: "5", "visits.west": "yes" });
    expect(path.visible.map(block => block.question.id)).toEqual(["entry", "visits", "hall"]);
    expect(path.visible[2].question.options?.map(option => option.id)).toEqual(["west"]);
    expect(path.answered).toBe(2);
    expect(path.eligible).toBe(3);
  });
});

describe("multiple choice constraints", () => {
  const options: SurveyOption[] = [{ id: "road", title: "街道" }, { id: "lamp", title: "路灯" },
    { id: "tree", title: "树木" }, { id: "none", title: "都没有", exclusive: true }];
  const multiple: SurveyQuestion = { id: "subjects", title: "拍摄对象", type: "multiple", options, required: true, maxSelections: 2 };
  const grid: SurveyQuestion = { ...multiple, id: "places", type: "matrix_multiple",
    rows: [{ id: "east", title: "东区" }, { id: "west", title: "西区" }] };
  const follow: SurveyQuestion = { id: "note", title: "拍摄心得", type: "long", required: false,
    when: { op: "all", rules: [{ op: "in", question: "subjects", value: ["tree", "road"] },
      { op: "in", question: "places.west", value: ["lamp"] }] } };

  it("refuses one extra click without altering earlier choices and replaces exclusive choices in both directions", () => {
    const selected = ["road", "lamp"];
    expect(toggleChoice(grid, selected, options[2])).toBeUndefined();
    expect(selected).toEqual(["road", "lamp"]);
    expect(toggleChoice(grid, selected, options[0])).toEqual(["lamp"]);
    expect(toggleChoice(grid, selected, options[3])).toEqual(["none"]);
    expect(toggleChoice(multiple, ["none"], options[1])).toEqual(["lamp"]);
    expect(toggleChoice(multiple, ["none"], options[3])).toEqual([]);
  });

  it("keeps independent row limits and removes impossible selections before evaluating dependent conditions", () => {
    const form = [multiple, grid, follow];
    const initial = answerPath(form, { subjects: ["tree", "road"], "places.west": ["tree", "lamp", "tree"],
      "places.east": ["none"], note: "夜景" });
    expect(initial.answered).toBe(4);
    expect(initial.answers["places.west"]).toEqual(["lamp", "tree"]);
    for (const west of [["none", "lamp"], ["road", "lamp", "tree"], "lamp"]) {
      const invalid = answerPath(form, { ...initial.answers, "places.west": west });
      expect(invalid.answers).toEqual({ subjects: ["road", "tree"], "places.east": ["none"] });
      expect(invalid.visible[1].fields.find(field => field.error)?.key).toBe("places.west");
    }
    const reduced = answerPath([{ ...multiple, maxSelections: 1 }, grid, follow], initial.answers);
    expect(reduced.answers).toEqual({ "places.west": ["lamp", "tree"], "places.east": ["none"] });
  });
});
