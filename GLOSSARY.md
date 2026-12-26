# noel-psc

`noel-psc.cn` 的个人数字名片、软硬件项目实验室与免登录团队协作效率工具台。

## 平台与权限

**Tool Module**:
挂接在主站工具台下的独立功能单元（如团队抽签、约时间助理），拥有独立路由与数据表，但共享统一导航、视觉系统与部署单元。
_Avoid_: Micro-app, plugin service, sub-site

**Capability Token**:
创建 **Draw Room**、**Schedule Poll** 或 **Gantt Board** 时签发的高熵管理凭证，持有者可执行该工具的管理操作。
_Avoid_: Password, session, JWT, admin key

## 项目进度

**Gantt Board**:
一份包含任务、负责人、依赖与交付物的项目排期。线上看板由发起人维护，成员解锁后可查看。
_Avoid_: Draw Room, 项目账号

**查看口令**:
团队共享的单个 **Gantt Board** 的只读访问凭证。管理权限由 **Capability Token** 单独授予。
_Avoid_: 管理密码, 登录密码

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
发起人凭 **Capability Token** 从 **Schedule Poll** 中敲定的最终会议时间段，敲定后对外置顶展示并可导出日历文件。
_Avoid_: Booked time, confirmed meeting, winning slot
