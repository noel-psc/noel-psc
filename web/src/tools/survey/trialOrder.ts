import type { SurveyEdition, SurveyQuestion } from "./api";

// A preview should visibly change on each click. Sattolo's algorithm moves
// every member of a pool, unlike the unrestricted draws used for real responses.
function cycle<T>(items: T[], slots: number[], random: () => number) {
  for (let i = slots.length - 1; i > 0; i--) {
    const a = slots[i];
    const b = slots[Math.floor(random() * i)];
    const item = items[a];
    items[a] = items[b];
    items[b] = item;
  }
}

export type TrialShuffle = SurveyEdition & { round: number };

// Keep the full, unfiltered edition. An earlier answer may reveal a question
// or option later, and changing passage must still be able to restore A.
export function shuffleTrial(current: SurveyEdition & { round?: number }, random = Math.random): TrialShuffle {
  const pages = current.pages.map(page => {
    const groups = new Map<string, number[]>();
    let questions: SurveyQuestion[] | undefined;
    for (const [index, q] of page.questions.entries()) {
      if (q.shuffleGroup) {
        const slots = groups.get(q.shuffleGroup);
        if (slots) slots.push(index);
        else groups.set(q.shuffleGroup, [index]);
      }
      if (q.shuffleOptions) {
        const options = q.options!.slice();
        const slots: number[] = [];
        for (const [i, option] of options.entries()) if (q.shuffleOptions.includes(option.id)) slots.push(i);
        cycle(options, slots, random);
        questions ??= page.questions.slice();
        questions[index] = { ...q, options };
      }
    }
    for (const slots of groups.values()) cycle(questions ??= page.questions.slice(), slots, random);
    return questions ? { ...page, questions } : page;
  });
  return { title: current.title, pages, dimensions: current.dimensions, round: (current.round ?? 0) + 1 };
}
