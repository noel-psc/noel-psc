import type { SurveyCondition, SurveyPredicate, SurveyQuestion } from "./api";
import { makeQuestion, questionLimit } from "./choiceEditing";
import { makeShuffleGroup } from "./shuffle";
import { answerFieldCount, imageCount, maxFields, maxImages, predicates } from "./surveyModel";

function dependencies(source: SurveyQuestion[], selected: ReadonlySet<string>) {
  const needed = new Set(selected);
  function include(when?: SurveyCondition) {
    for (const rule of predicates(when)) needed.add(rule.question.split(".", 1)[0]);
  }
  // References always point backwards. One reverse walk includes parents of
  // parents even when the author only checked the last follow-up.
  for (let i = source.length - 1; i >= 0; i--) {
    const q = source[i];
    if (!needed.has(q.id)) continue;
    include(q.when);
    for (const row of q.rows ?? []) include(row.when);
    for (const option of q.options ?? []) include(option.when);
  }
  return source.filter(q => needed.has(q.id) && !selected.has(q.id));
}

function copyGroup(items: SurveyQuestion[]) {
  const ids = new Map<string, string>();
  const firstInGroup = new Map<string, SurveyQuestion>();
  function rewrite(rule: SurveyPredicate): SurveyPredicate {
    const [id, row] = rule.question.split(".");
    const copy = ids.get(id)!;
    return { ...rule, question: row ? `${copy}.${row}` : copy };
  }
  function rebind<T extends { when?: SurveyCondition }>(item: T): T {
    const { when } = item;
    if (!when) return item;
    return { ...item, when: "rules" in when ? { ...when, rules: when.rules.map(rewrite) } : rewrite(when) };
  }
  return items.map(item => {
    const copy = rebind(makeQuestion(item));
    ids.set(item.id, copy.id);
    if (item.shuffleGroup) {
      const first = firstInGroup.get(item.shuffleGroup);
      if (first) {
        // Only create an independent pool once there are two selected members.
        first.shuffleGroup ??= makeShuffleGroup();
        copy.shuffleGroup = first.shuffleGroup;
      } else firstInGroup.set(item.shuffleGroup, copy);
    }
    if (item.rows?.some(row => row.when)) copy.rows = item.rows.map(rebind);
    if (item.options?.some(option => option.when)) copy.options = item.options.map(rebind);
    return copy;
  });
}

export function planReuse(source: SurveyQuestion[], selected: ReadonlySet<string>, destination: SurveyQuestion[], page: number) {
  const missing = dependencies(source, selected);
  const items = source.filter(q => selected.has(q.id));
  let issue = "";
  if (destination.length + items.length > questionLimit) {
    issue = `本版还可插入 ${questionLimit - destination.length} 个题块。`;
  } else if (answerFieldCount(destination) + answerFieldCount(items) > maxFields) {
    issue = `本版还可插入 ${maxFields - answerFieldCount(destination)} 个作答项，矩阵和量表每行各算一项。`;
  } else if (imageCount(destination) + imageCount(items) > maxImages) {
    issue = `插入后图片超过 ${maxImages} 处，请减少所选内容。`;
  } else if (items.some(q => q.alternative !== undefined)) {
    if (destination.some(q => q.alternative !== undefined)) issue = "本版已有双正文材料，不能再插入一份。";
    else if (!page) issue = "双正文材料只能插在第二页或之后。请从目标页添加。";
  }
  return { missing, issue, copy: items.length && !missing.length && !issue ? () => copyGroup(items) : undefined };
}
