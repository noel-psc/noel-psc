import type { SurveyCondition, SurveyEdition, SurveyOption, SurveyPage, SurveyQuestion } from "./api";
import { blockLabel, predicates } from "./surveyModel";

export function makeShuffleGroup() {
  return `g_${crypto.randomUUID().replaceAll("-", "")}`;
}

export function canShuffleOption(option: SurveyOption) {
  return !option.exclusive && !option.code;
}

function configured(q: SurveyQuestion) {
  return q.shuffleGroup !== undefined || q.shuffleOptions !== undefined;
}

export function hasShuffle(edition: SurveyEdition) {
  return edition.pages.some(p => p.questions.some(configured));
}

interface Span { page: number; section: number; first: number; last: number }
interface Issue { path: string; message: string }

// Every position in a pool is possible. Comparing the outer slots of each
// dependency is sufficient even when two groups are interleaved.
export function shuffleIssue(pages: SurveyPage[]): Issue | undefined {
  if (!pages.some(p => p.questions.some(configured))) return;
  const groups = new Map<string, Span>();
  function path(page: number, index: number) {
    return `pages[${page}].questions[${index}]`;
  }
  function label(page: number, index: number) {
    const all = pages.flatMap(p => p.questions);
    return blockLabel(all, all.indexOf(pages[page].questions[index]));
  }
  for (const [page, { questions }] of pages.entries()) {
    let section = 0;
    for (const [i, q] of questions.entries()) {
      const { shuffleGroup, shuffleOptions } = q;
      if (q.type === "material") section++;
      if (shuffleOptions !== undefined) {
        const issue = (reason: string): Issue => ({ path: `${path(page, i)}.shuffleOptions`, message: `${label(page, i)}：${reason}` });
        if (q.type !== "single" && q.type !== "multiple") return issue("只有单选和多选题可以设置随机选项。");
        if (shuffleOptions.length < 2 || new Set(shuffleOptions).size !== shuffleOptions.length) {
          return issue("随机选项至少需要两个不同的选项，不能重复。");
        }
        for (const id of shuffleOptions) {
          const option = q.options?.find(o => o.id === id);
          if (!option) return issue("随机选项必须是本题已有的选项。");
          if (!canShuffleOption(option)) return issue("互斥项和带分析码的选项必须固定，请先从随机选项中移除。");
        }
      }
      if (shuffleGroup === undefined) continue;
      if (q.type === "material") return { path: `${path(page, i)}.shuffleGroup`, message: "阅读材料不能加入随机组。" };
      const group = groups.get(shuffleGroup);
      if (group && (group.page !== page || group.section !== section)) {
        return { path: `${path(page, i)}.shuffleGroup`,
          message: `${label(group.page, group.first)}和${label(page, i)}在同一随机组，不能跨${group.page !== page ? "页" : "阅读材料"}。请先调整随机题序。` };
      }
      if (group) group.last = i;
      else groups.set(shuffleGroup, { page, section, first: i, last: i });
    }
  }
  for (const { page, first, last } of groups.values()) {
    if (first === last) return { path: `${path(page, first)}.shuffleGroup`,
      message: `${label(page, first)}所在的随机组至少需要两道题。请再选一道，或取消分组。` };
  }
  if (!groups.size) return;
  for (const [page, { questions }] of pages.entries()) {
    const previous = new Map<string, number>();
    for (const [i, q] of questions.entries()) {
      const first = q.shuffleGroup ? groups.get(q.shuffleGroup)!.first : i;
      function dependency(when: SurveyCondition | undefined, part: string): Issue | undefined {
        if (!when) return;
        for (const rule of predicates(when)) {
          const source = previous.get(rule.question.split(".", 1)[0]);
          if (source === undefined) continue; // A source on an earlier page can never move here.
          const group = questions[source].shuffleGroup;
          if ((group ? groups.get(group)!.last : source) >= first) {
            return { path: `${path(page, q.shuffleGroup ? i : source)}.shuffleGroup`,
              message: `${label(page, i)}${part}引用了${label(page, source)}。随机后可能先出现追问，请让来源题始终排在前面。` };
          }
        }
      }
      const conflict = dependency(q.when, "");
      if (conflict) return conflict;
      for (const [j, row] of (q.rows ?? []).entries()) {
        const issue = row.when && dependency(row.when, `第 ${j + 1} 行`);
        if (issue) return issue;
      }
      for (const [j, option] of (q.options ?? []).entries()) {
        const issue = option.when && dependency(option.when, `选项 ${j + 1}`);
        if (issue) return issue;
      }
      previous.set(q.id, i);
    }
  }
}
