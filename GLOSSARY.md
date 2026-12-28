# noel-psc

`noel-psc.cn` 是 Noel 发表小记、展示作品和使用协作工具的个人网站。

## 平台与权限

**Tool Module**:
挂接在主站工具台下的独立功能单元（如团队抽签、约时间助理），拥有独立路由与数据表，但共享统一导航、视觉系统与部署单元。
_Avoid_: Micro-app, plugin service, sub-site

**Capability Token**:
仅管理一项 **Draw Room**、**Schedule Poll** 或 **Gantt Board** 的独立凭证，不授予进入 **工作台** 的权限。
_Avoid_: Password, session, JWT, admin key

**工作台**:
站长跨设备撰写 **小记**、管理自己创建或主动收纳的线上项目的私人空间。
_Avoid_: 全站活动列表, 用户中心

**收纳**:
站长凭单项管理权限将已有项目纳入 **工作台**，接管其分享和管理授权。
_Avoid_: 收藏, 最近浏览

**项目口令**:
成员为访问单个项目而共享的口令，不等同于站长口令或 **Capability Token**。
_Avoid_: 站长密码, 管理口令

## 写作

**小记**:
站长记录个人感想、见闻或随笔的文字，可有标题，也可以只写几句。
_Avoid_: 协作项目, 动态

**草稿**:
只有站长能读取和续写的 **小记** 当前版本。保存草稿不会改变 **公开稿**。
_Avoid_: 公开预览

**公开稿**:
站长最近一次确认发布的 **小记**。读者在首页和单篇链接看到的都是这一版的文字、排版和插图。
_Avoid_: 最新修改稿

**首页选文**:
站长从**公开稿**中挑出、在首页直接展示正文的那一篇**小记**。可以不选。

**首页分界**:
作者为**小记**指定的首页展示终点，分界之后的内容留到单篇页阅读。

**小记插图**:
站长上传并插入 **小记** 的图片。只有出现在至少一篇 **公开稿** 中时，读者才能访问。

**读者投稿**:
访客向 **小记** 提交的一句话感想或短篇 Markdown 文稿。审核前仅站长可见；采纳后转为带有投稿署名的 **小记**（留空署名为「匿名」），回信邮箱仅留在投稿记录中供站长手动联系。

## 留言

**留言板**:
不依附某篇 **小记** 的公开交流页。站长和读者可以在这里聊作品、工具或日常见闻。

**文章留言**:
读者针对某篇 **小记** 的留言。仅在该文已发布、开启留言且这条留言经站长公开时，其他读者才看得到。

**私密留言**:
读者指定只给站长看的文字，不能改为公开。选填的回信邮箱无论留言是否公开都只对站长可见。

## 项目进度

**Gantt Board**:
一份独立的项目排期，包含任务、负责人、依赖与交付物。可只保存在当前浏览器，也可由发起人在线管理并分享给成员。
_Avoid_: Draw Room, 项目账号

**本机草稿**:
只保存在当前浏览器的 **Gantt Board**。创建线上看板后，两份排期独立修改。
_Avoid_: 工作台私有项目, 离线缓存

## 团队抽签

**Draw Room**:
一个可分享的持久化抽签空间，包含候选 **Candidate** 名单、开放报名开关与历次 **Draw Round** 记录。
_Avoid_: Lottery session, draw event, room instance

**Candidate**:
参与抽签的一个具名条目（人名或选项），在同一个 **Draw Room** 内按规范化名称去重。
_Avoid_: Member, contestant, participant, item

**Draw Round**:
在 **Draw Room** 或本地快速抽签中执行的一次具体抽取动作（点名抽 N 人、随机分组或随机排序），产生不可篡改的结果快照与校验指纹。
_Avoid_: Spin, turn, batch, draw log

## 约时间助理

**Schedule Poll**:
一次围绕特定日期集合或周常星期发起的团队时间征集活动，关联若干 **Time Slot**、成员提交的 **Availability** 以及可选的 **Finalized Slot**。
_Avoid_: Meeting event, calendar invite, booking, doodle

**Time Slot**:
**Schedule Poll** 中按固定粒度（15、30 或 60 分钟）切分的最小可选时间单元格，带明确时区语义。
_Avoid_: Block, cell, period, interval

**Availability**:
某位成员在 **Schedule Poll** 中对各 **Time Slot** 标明的空闲状态（空闲或可协调），按该成员在本次活动中的显示名称归属。
_Avoid_: Vote, RSVP, submission, response

**Finalized Slot**:
发起人从 **Schedule Poll** 中敲定的最终会议时间段，敲定后向获准访问的成员置顶展示并可导出日历文件。
_Avoid_: Booked time, confirmed meeting, winning slot
