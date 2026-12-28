import type { SurveyQuestion } from "./api";

// Only the moved question changes order relative to the questions it crosses.
export function moveQuestion(questions: SurveyQuestion[], from: number, to: number) {
  const current = questions[from];
  for (let i = to; i < from; i++) {
    if (current.when?.question === questions[i].id) {
      return `本题引用了第 ${i + 1} 题的评分，需排在它之后。请先更改显示条件。`;
    }
  }
  for (let i = from + 1; i <= to; i++) {
    if (questions[i].when?.question === current.id) {
      return `第 ${i + 1} 题引用了本题的评分。请先更改第 ${i + 1} 题的显示条件。`;
    }
  }
  const next = questions.slice();
  next.splice(from, 1);
  next.splice(to, 0, current);
  return next;
}

export function removeQuestion(questions: SurveyQuestion[], index: number) {
  const next: SurveyQuestion[] = [];
  const affected: number[] = [];
  questions.forEach((item, i) => {
    if (i === index) return;
    if (item.when?.question === questions[index].id) {
      affected.push(i + 1);
      const unconditional = { ...item };
      delete unconditional.when;
      next.push(unconditional);
    } else {
      next.push(item);
    }
  });
  return { questions: next, affected };
}
