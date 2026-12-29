import type { SurveyCondition, SurveyDimension, SurveyPredicate, SurveyQuestion } from "./api";
import { maxDimensions, maxDimensionTitle, maxReferences } from "./scoring";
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

function copyGroup(items: SurveyQuestion[], included: SurveyDimension[], existing?: SurveyDimension[]) {
  const ids = new Map<string, string>();
  const firstInGroup = new Map<string, SurveyQuestion>();
  function mappedField(field: string) {
    const [id, row] = field.split(".");
    const copy = ids.get(id)!;
    return row ? `${copy}.${row}` : copy;
  }
  function rewrite(rule: SurveyPredicate): SurveyPredicate {
    return { ...rule, question: mappedField(rule.question) };
  }
  function rebind<T extends { when?: SurveyCondition }>(item: T): T {
    const { when } = item;
    if (!when) return item;
    return { ...item, when: "rules" in when ? { ...when, rules: when.rules.map(rewrite) } : rewrite(when) };
  }
  const questions = items.map(item => {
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
  if (!included.length) return { questions, dimensions: existing };
  const titles = new Set(existing?.map(d => d.title));
  const dimensions = existing?.slice() ?? [];
  for (const d of included) {
    let title = d.title;
    for (let n = 2; titles.has(title); n++) {
      const suffix = `（${n}）`;
      title = Array.from(d.title).slice(0, maxDimensionTitle - suffix.length).join("") + suffix;
    }
    titles.add(title);
    dimensions.push({ ...d, title, id: `d_${crypto.randomUUID().replaceAll("-", "")}`,
      items: d.items.map(item => ({ ...item, field: mappedField(item.field) })) });
  }
  return { questions, dimensions };
}

export function planReuse(source: SurveyQuestion[], selected: ReadonlySet<string>, destination: SurveyQuestion[], page: number,
  dimensions?: { source?: SurveyDimension[]; destination?: SurveyDimension[] }) {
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
  const included: SurveyDimension[] = [];
  const partial: string[] = [];
  if (dimensions?.source && items.length) {
    for (const d of dimensions.source) {
      let count = 0;
      for (const member of d.items) if (selected.has(member.field.split(".", 1)[0])) count++;
      if (count === d.items.length) included.push(d);
      else if (count) partial.push(d.title);
    }
    if (!issue && included.length) {
      const total = (dimensions.destination?.length ?? 0) + included.length;
      const references = (dimensions.destination ?? []).concat(included).reduce((n, d) => n + d.items.length, 0);
      if (total > maxDimensions) issue = `插入后超过 ${maxDimensions} 个维度，请减少所选题目。`;
      else if (references > maxReferences) issue = `插入后维度引用超过 ${maxReferences} 项，请减少所选题目。`;
    }
  }
  const copy = items.length && !missing.length && !issue ? () => copyGroup(items, included, dimensions?.destination) : undefined;
  return { missing, issue, included, partial, copy };
}
