# noel-psc · 视觉与交互设计系统（DESIGN.md · v2.0）

状态：已确认并实施  
参考标准：Material 3 Expressive、Apple HIG、W3C WCAG 2.2 / APCA / ARIA APG、W3C CLREQ、Radix / Geist / Linear 语义 Token 实践，`frontend-design`、`kill-ai-slop`

## 1. 设计定位与五条底线

站点定位为 **「黑胶阅读室 × 零门槛工具台」**，全站（小记、投稿、作品、工具箱、团队抽签、约时间、项目进度、留言板与工作台）共用一套设计系统：

1. **一次只在一个地方高调**：全站仅保留两处视觉锚点——首页原创橙黑唱片封套（不随访客配色改变），以及抽签揭晓 / 约时间全员重合峰值时的琥珀金高光；其余界面保持低噪克制。
2. **结构即信息**：用字号阶梯、留白、色阶表面和 1px 细线分层；不套无意义装饰卡片，不放全大写英文 Kicker，非序列内容不使用 `01 / 02 / 03` 编号。
3. **三层 Token 架构**：原始值 / OKLCH 参数 → 语义角色（`--surface`、`--primary`、`--motion-fast` 等）→ 组件消费，组件内不写死散落颜色或魔法间距。
4. **包容性为默认下限**：WCAG 2.2 AA 为底线、APCA 复核暗色观感；不单靠颜色传递状态；完整响应 `prefers-reduced-motion`、`prefers-contrast: more`、`forced-colors: active`。
5. **界面语言直接具体**：按钮使用明确动词（「确认发布」「转入草稿」），流程内词汇前后一致；错误说明原因与补救方式；空态给出下一步动作。

## 2. 色彩系统与访客外观定制（OKLCH）

### 2.1 默认色板（纸墨砖橙）

- **纸色白昼（Light）**：画布 `--surface: #ECEBE6`、主卡 `--surface-low: #F9F9F5`、次级容器 `--surface-high: #E3E1DA`、悬停 `--surface-hover: #DAD7CE`、细线 `--border-subtle: #CBC9C1`、主字 `--ink: #222222`、正文 `--reader-body: #353430`、次字 `--ink-muted: #5C5953`、砖橙主色 `--primary: #B4370A`、柔底 `--primary-soft: #F3DBD0`。
- **炭黑夜幕（Dark）**：画布 `--surface: #212120`、主卡 `--surface-low: #2B2B2A`、次级容器 `--surface-high: #353533`、悬停 `--surface-hover: #3F3E3B`、细线 `--border-subtle: #484743`、主字 `--ink: #F5F1E9`、正文 `--reader-body: #DAD8D1`、次字 `--ink-muted: #BFBBB3`、暖橙主色 `--primary: #FF824F`、柔底 `--primary-soft: #4A2A1C`。
- **语义与状态色**：琥珀金 `--gold`（仅用于抽签揭晓与全员重合峰值）、危险 `--danger`、完成 `--success`。

### 2.2 四套精调预设 + 自由主色派生

访客可从顶栏右上角单一「外观」按钮打开浮层（存 `localStorage`，不增加顶栏图标数量）：
- **明暗模式**：`白昼` / `夜幕` 两段切换（`noel_psc:theme`）。
- **4 套精调预设**（`noel_psc:palette`）：
  1. `纸墨砖橙`（默认 `paper`）
  2. `清泉钴蓝`（`cobalt`，DMS 经典蓝调）
  3. `松烟苔绿`（`pine`）
  4. `砚池暮紫`（`plum`）
- **自定义主色**：`0°–359°` 色相滑条与原生取色器双向同步。前端将 sRGB 转为 OKLCH，钳制彩度到 `[0.04, 0.145]`（黄绿高亮度区 `70°–125°` 压低彩度 ≤ `0.115`、白昼明度 `42%`，其余 `45%`），再由 CSS 原生 `oklch()` 自动派生全套明暗色阶、柔底与热力图，并提供「恢复默认」（保持当前明暗模式不变）。
- **零闪屏**：`web/index.html` 首屏内联脚本同步读取 `noel_psc:theme` 与 `noel_psc:palette` 并写入 `<html>` 属性与 `--custom-h` / `--custom-c` / `--custom-l-light`。
- **唱片封套固定**：首页 `vinyl.css` 保持原创橙黑封套作为站点视觉签名，不随访客配色联动。

### 2.3 约时间热力图与无障碍对比度

- 5 档阶梯：0% 透明格 → `--heat-1..4` 随当前主色相递增 → 100% 峰值保持琥珀金 `--heat-peak` + `✦` 角标。
- **不单靠颜色传意**：约时间「可协调」叠加斜纹纹理，甘特图「阻塞」叠加斜纹与文字标签，表单错误同步文字与 `aria-invalid`。
- **高对比与强制配色**：支持 `@media (prefers-contrast: more)`（加粗边框、拉高主次字对比）和 `@media (forced-colors: active)`（使用系统色 `CanvasText` / `Highlight` 保证边界与选中态可见）。

## 3. 排版系统（CLREQ + Dynamic Type）

- **界面与工具**：系统无衬线栈（西文优先于中文），禁用 `< 400` 极细字重，行高 `1.6–1.65`。
- **长文阅读（小记、投稿、留言）**：衬线体 `--reader-serif`（`Noto Serif CJK SC / Source Han Serif SC / Songti SC / STSong`），行宽限制 `38em–42rem`（约 35–45 汉字），行高 `1.85–1.97`。
- **技术数据与代码**：`--font-mono` 仅限房间短码、时间刻度、人数比值、SHA-256 指纹与代码块。
- **现代中文排印渐进增强**：正文启用 `line-break: strict`、`text-autospace: normal`、`text-spacing-trim: trim-start`、`hanging-punctuation: first last`；日期、计数、进度与热力比值启用 `font-variant-numeric: tabular-nums`。
- **缩放包容**：浏览器放大至 200% 不截断、不重叠、不产生横向滚动；表单输入字号 ≥ `16px` 防止移动端自动放大。

## 4. 空间、栅格、圆角与层级体系

- **4px / 8px 基准间距**：`--space-1` (4px) 至 `--space-16` (64px) 统一节奏。
- **四档内容宽幅**：
  - 窄栏阅读与表单：`42rem`（单篇小记、投稿、留言板）
  - 常规内容栏：`51rem`（作品、工具箱、工作台、工具创建页）
  - 协作宽画布：`72.5rem`（抽签室、约时间热力矩阵、甘特图单板）
  - 首页黑胶对开：`min(89%, 1340px)` 双栏（`1.04fr : 1fr`），960px 以下自然降级。
- **同心圆角梯度**：`--radius-sm` (10px)、`--radius-md` (14px)、`--radius-lg` (20px)、`--radius-pill` (9999px)。
- **阴影纪律**：主体靠 Surface 色阶与 1px 细线分层，阴影仅用于浮动层（弹窗、下拉菜单、外观浮层）。

## 5. 动效物理规范

参考 Material 3 Expressive 解耦效果类与空间类动效，全程可打断：

| 类别 | Token | 时长与曲线 | 用途 |
| --- | --- | --- | --- |
| **Effects** | `--motion-effects` | `150ms cubic-bezier(0.2, 0, 0, 1)` | 主题/配色、悬停、焦点环、状态色 |
| **Spatial Fast** | `--motion-fast` | `200ms cubic-bezier(0.2, 0, 0, 1)` | 胶囊切换、菜单与「外观」浮层展开、弹窗显隐 |
| **Spatial Expressive** | `--motion-expressive` | `320ms cubic-bezier(0.2, 0, 0, 1)` | 仅限抽签揭晓（支持一键跳过）与约时间敲定锁定 |

- 禁用全站卡片淡入上滑、常驻呼吸发光圆点、悬停放大抖动与固定延时遮罩。
- `@media (prefers-reduced-motion: reduce)` 下自动将动画/过渡压至即时完成。

## 6. 顶栏、组件状态与键盘规范（W3C ARIA APG）

- **全站统一顶栏（`JournalHeader`）**：手写 Noel 字标回首页，文字导航为 `小记 / 作品 / 工具箱 / 留言板`，右侧为锁定（解锁后可见）、外观（`ThemePopover`）、工作台图标；所有交互目标 ≥ `44 × 44px`（高于 WCAG 2.2 的 `24 × 24px` 下限）。
- **组件八态**：默认、悬停、按下、键盘焦点（`:focus-visible` ≥ `2px`、对比度 ≥ `3:1`）、禁用、加载、空态、错误态。
- **焦点管理与防误操作**：
  - 弹窗（`Modal`）使用原生 `<dialog>` 焦点陷阱，关闭后将焦点归还触发控件；
  - 外观浮层打开聚焦首个控件，`Escape` 或点击外部关闭并归还焦点；
  - 页签与菜单采用 `Roving Tabindex` + 方向键 / `Home` / `End`；
  - 快捷键避开输入法 `isComposing` 阶段；
  - 发布、撤回、归档、永久删除均有二次确认并说明影响；乐观锁冲突（409）保留输入并提示重新读取或另存。

## 7. 关键模块交互要点

- **小记、投稿与留言**：首页按发表时间倒序，读者投稿标注「投稿 · 昵称/匿名」，个人小记不标作者；`/submit` 支持写作/预览切换与明暗/配色切换保留输入；留言板与文章留言先审后发，邮箱仅站长可见。
- **工作台（`/workspace`）**：页签依次为 `小记 / 协作项目 / 留言 / 投稿`，右上角唯一「新建」菜单；编辑页仅对投稿小记展示「投稿署名」栏；失锁立即隐藏私有数据。
- **团队抽签 / 约时间 / 项目进度**：沿用全站统一色板与顶栏，保留原有本地极速/离线草稿、SSE 实时同步、版本冲突提示与分享管理面板。
