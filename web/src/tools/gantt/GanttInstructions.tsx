import { CopyText } from "../../components/CopyText";
import {
  MAX_DELIVERABLE_LEN, MAX_GANTT_TASKS, MAX_NOTE_LEN, MAX_OWNER_LEN, MAX_SPAN_DAYS,
  MAX_TASK_ID_LEN, MAX_TITLE_LEN, STATUS_LABEL, STATUS_ORDER, type GanttBoardData,
} from "./engine";

const example: GanttBoardData = {
  title: "校园影展筹备",
  note: "放映前确认片单",
  tasks: [
    {
      id: "film-list", task: "整理候选影片", owner: "小林、阿岚", start: "2027-04-01", end: "2027-04-03",
      status: "in_progress", milestone: false, dependsOn: [], deliverable: "候选片单",
    },
    {
      id: "film-review", task: "确认放映片单", owner: "全员", start: "2027-04-04", end: "2027-04-04",
      status: "pending", milestone: true, dependsOn: ["film-list"], deliverable: "最终片单",
    },
  ],
};

const guides = {
  create: () => instructions("请根据我的项目要求生成一份完整的甘特图排期。若还没有项目材料，请先问我项目目标、时间范围和分工。"),
  merge: () => instructions(`请为甘特图的「按 ID 合并」生成排期 JSON。缺少最新排期 JSON 或修改要求时，先向我索取。
沿用原 title 和 note，tasks 只列新增或修改的任务。同 ID 的任务会整项替换，修改时保留原 id 并写全所有字段，包括未修改的值。新任务用未占用的 id。未列出的任务会保留。合并不能删除任务或修改项目名称、备注。`),
  replace: () => instructions(`请为甘特图的「覆盖看板」生成完整排期 JSON。缺少最新排期 JSON 或修改要求时，先向我索取。
未列出的任务会被删除。请保留所有未要求改动的内容和原任务 id，新增任务用新 id。只删除我明确要求删除的任务，并同步修正依赖。`),
};

export type ImportMode = keyof typeof guides;

function instructions(request: string) {
  return `${request}
只使用我允许外发的脱敏材料，不要索取口令或管理链接。日期不明确、要求冲突或超出以下限制时，先问我，不要自行删减任务或改动截止日期。
确认后只输出一个合法的 JSON 对象，不要解释、注释或 Markdown 代码围栏。按下方示例写全字段，字段名和类型保持一致。

title 是项目名称，task 是任务名称，均为 1–${MAX_TITLE_LEN} 字。note 是项目备注，最多 ${MAX_NOTE_LEN} 字。
最终排期最多 ${MAX_GANTT_TASKS} 项任务。id 是非空字符串，最多 ${MAX_TASK_ID_LEN} 个字符，每项唯一。
start 和 end 用真实日期 YYYY-MM-DD，开始不晚于结束。最早开始到最晚结束含首尾最多 ${MAX_SPAN_DAYS} 天。
owner 最多 ${MAX_OWNER_LEN} 字，多人用顿号分隔，全员参与填“全员”。deliverable 是交付物或备注，最多 ${MAX_DELIVERABLE_LEN} 字。owner、deliverable、note 未指定时填空字符串。
status 只用 ${STATUS_ORDER.map(status => `${status}（${STATUS_LABEL[status]}）`).join("、")}，新任务未指定时用 pending。milestone 是布尔值，里程碑填 true，其余填 false。
dependsOn 是前置任务 id 的字符串数组，没有依赖填 []。只引用最终排期中存在的任务，不重复、不自引、不形成循环。

以下仅示范 JSON 结构，不要照搬示例内容：
${JSON.stringify(example, null, 2)}`;
}

export function GanttInstructions({ mode = "create" }: { mode?: ImportMode }) {
  return <CopyText key={mode} label="复制 AI 提示词" text={guides[mode]} />;
}
