import type { SurveyOption, SurveyQuestion } from "./api";

export const optionLimit = 30;
export const questionLimit = 40;

export function makeOption(title = ""): SurveyOption {
  return { id: `o_${crypto.randomUUID().replaceAll("-", "")}`, title };
}

export function makeQuestion(type: SurveyQuestion["type"]): SurveyQuestion {
  const choice = type === "single" || type === "multiple";
  return {
    id: `q_${crypto.randomUUID().replaceAll("-", "")}`,
    type, title: "", required: type === "rating" || choice,
    ...(choice && { options: [makeOption(), makeOption()] }),
  };
}

// Paste begins at the selection, as in a text editor. Reuse subsequent blank
// slots, never overwrite a filled option or change its identity in a branch.
export function pasteOptions(options: SurveyOption[], index: number, text: string, start: number, end: number) {
  const current = options[index];
  const lines = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return;
  lines[0] = current.title.slice(0, start) + lines[0];
  lines[lines.length - 1] += current.title.slice(end);
  if (lines.some(line => line.length > 120 && Array.from(line).length > 120)) {
    return "有选项超过 120 字。请缩短后重新粘贴。";
  }
  let reuse = 1;
  while (reuse < lines.length && index + reuse < options.length && !options[index + reuse].title.trim()) reuse++;
  if (options.length + lines.length - reuse > optionLimit) return `每题最多 ${optionLimit} 个选项。本次粘贴未生效。`;
  const inserted = lines.map((title, i) => i < reuse ? { ...options[index + i], title } : makeOption(title));
  return { options: options.toSpliced(index, reuse, ...inserted), last: inserted[inserted.length - 1].id };
}
