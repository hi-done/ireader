# Personal Memory Agent 整体架构与长期演进设计方案

> 状态：设计稿，供架构评审，未实施  
> 目标版本：以 iReader v2.3.0（30215f9）为基线，V1–V6 表示能力阶段，不改变应用版本号  
> 范围：个人日记、跨会话回忆、用户认知的历史版本、长期回顾及可选的阅读关联  
> 实现约束：沿用 ireader-dev-tasks（A/B/D/F）、ireader-code-conventions 和[首版日记方案](./20261231-个人日记与跨会话记忆设计方案.md)，不新增外部服务或依赖

**十年后，用户应该能问「我过上了当年想要的生活吗？」** iReader 先找出当年的原话，再展示今天能核实的经历。哪些愿望实现了、哪些已经改变、哪些资料不足，分别说清。最后的判断留给用户。

首版只需保存可靠原文、记录日期、稳定标识、版本与证据关系。未来换模型、重做检索、调整总结规则时，用户仍能读回原话、保留自己做过的更正，并知道一条结论从何而来。

## 一、需求拆解与验收标准

| 用户的问题 | 系统具体做什么 | 怎样算答对 |
|---|---|---|
| 我以前最想成为什么样的人？ | 找到亲口表达的愿望、当时动机和日期，区分设想与决定 | 引用可打开。若同时存在几个愿望且未排序，就不自定「最想」 |
| 我现在过的生活是十年前期待的吗？ | 冻结对比的两段时期，按同一个愿望并排放置旧愿望与近期证据 | 给出支持、矛盾、缺失三类材料；不拿今天的愿望改写过去 |
| 我是什么时候开始不跑步的？ | 找最后一次明确跑步、首次自述中断、后续恢复记录 | 无法确定某一天时给出范围；无记录不等于无运动 |
| 我们上次为什么没继续做产品？ | 从新会话找到旧发言和未决项，区分顾虑、决定与助手建议 | 重启后能定位同一条原话，未决定的事项保留为未决 |
| 我已经改主意了，能记住吗？ | 区分事实更正、现在改变和彻底遗忘 | 前两者得到不同历史视图，删除后无依赖结论可见 |

**验收目标**　用 30 组有人工标注的跨年问题，每类核心回顾问题各 10 组，至少 27 组在用户预览前 8 个候选中找到全部必要证据。所有展示的事实都能跳转到仍有权限的来源。删除穿透、错误归因、未确认外发各为 0 次。指标待实施后测量。

## 二、非目标与边界

首版不做自动心理画像、价值判断、后台调用远程模型、自动抓取阅读内容或训练模型。个人日记始终独立于书库空间。用户可以只写日记，关闭 AI 后仍可搜索、浏览时间线和阅读自己确认的材料。没有单独账号隔离，沿用本地 SQLite 的明文存储风险。

## 三、总体设计与关键决策

```text
Vue 日记 / 对话 / 记忆 → 时间线、对比回顾、证据抽屉
      ↓ src/shared/ipc/ipc.ts → preload → journal:* → 主进程
      ├─ 本地读取：检索原文 → 按时间和证据组织 → 可直接查看
      ├─ 可选推理：冻结预览 → 用户逐次确认 → 一次模型请求 → 验证
      └─ 本地写入：原话 / 更正 → 版本和来源关系 → 按需重建视图
      ↓
library.db    原始记录 → 事件、人物、目标、观点 → 时期摘要与历史快照
```

| 决策 | 选择 | 理由 |
|---|---|---|
| 用户已选 | 全局个人日记，允许现有远程模型，每次确认范围 | 书库组织变化不应影响个人数据；翻译许可不延伸到日记 |
| 原文与推断 | 原文可独立读取；推断可丢弃重建；更正作为用户材料单独保存 | 旧模型失效后仍能恢复用户认可的内容 |
| 记忆更新 | 先记变化，再由历史版本投影出 User Model | 只维护一份当前画像无法回答「当时怎么想」 |
| 检索 | 先把人名、目标、时期与真实出处连起来 | 首版的 SQLite 可以完成，无须先引入图数据库 |
| 交互 | 在现有「记忆」页增加时间线和对比 | 不要求用户日常维护人物档案或给人生打分 |

```mermaid
flowchart LR
  A[日记与用户发言] --> B[有出处的事件]
  A --> C[用户表达的目标与观点]
  B --> D[按时期整理]
  C --> D
  D --> E[两个时期并排比较]
  E --> F[用户核对原文]
  F --> G[更正或记录新变化]
  G --> A
```

## 四、如何重建一段人生经历

### 4.1 一篇日记里的四种时间

假设 2026 年 1 月 2 日补写 2025 年 12 月 31 日的日记，原文是「2023 年春天开始跑步，去年四月停了一阵，现在又想恢复」。

| 口径 | 存放位置 | 用途 |
|---|---|---|
| 什么时候记录 | created_at、recorded_day | 用户当时实际写下这段话的时刻和当地日期 |
| 记在哪一天 | day | 翻日历时归入 2025-12-31 |
| 事情何时发生 | 每个事件的 start_day、end_day、precision 及 time_text | 保留「2023 年春天」，不能捏造某个具体日期 |
| 某个想法何时适用 | 目标或观点版本的 valid_from、valid_until | 「想恢复」不等于「已经恢复」，未知起点保持空值 |

时间范围按左闭右开解释。补记跨年时，「去年」的参照日有歧义，先保留原话并请用户选年份。用户选择「按当时知道的内容」时按 recorded_day 截断；选择「回顾那时发生的事」时可加入后来补写的内容，并标注补记日期。删除与撤回始终优先于历史查询。

### 4.2 变化与纠错分开处理

| 用户表达 | 数据操作 | 十年回顾的表现 |
|---|---|---|
| 「那时我想创业，现在更喜欢稳定工作」 | 追加新版本并标记 change，关闭旧适用期 | 两段愿望均可查 |
| 「你理解错了，我只是帮朋友做产品」 | correction 取代错误推断，废弃受影响快照 | 旧错误不再作为任何时期的事实 |
| 「这件事别再提了」 | 展示相关出处并确认排除范围，撤销派生项 | 原文可私下阅读，不参与 AI |
| 「把这段记录删掉」 | 按首版影响预览执行删除，清理所有后代 | 时间线、摘要、旧预览和快照都不再返回它 |

身份按用户确认的实体标识关联。两个「小王」默认分开，允许合并与拆分。观点矛盾时同时列出出处，不能只取最后一条。助手的说法只作为对话背景，不成为用户经历。

### 4.3 从原话到长期回顾

1. **记录时**本地保存原文，更新可检索日期与版本。已确认的对话请求可同时生成要点。普通保存、空闲、跨日和重启均不请求模型。
2. **查看时**按日、周、月、年分组，计算有记录的天数、相关事件和缺失月份。各层摘要只帮助导航，最终结论回到原始段落。没有材料的月份显示空白。
3. **比较时**先分别召回两段时期的原话。每侧默认 4 个片段，手选优先，保留反例。缺一侧时明确告诉用户，不能用另一侧材料代填。超过预算可分批，每批重新预览确认；不自动串联多次模型调用。
4. **生成时**给模型的每个结论限定来源编号。主进程校验原文、版本、时间与引用归属。不能验证的关联标为「待确认」。模型无法输出结构化内容时保留可读回复，不自动写入长期事实。
5. **复用时**校验参与生成的全部源与权限，含未显示为引用的上下文。改变时间范围、撤回授权、新增同一时期的补记都需要更新覆盖说明。旧快照注明截止日期，不冒充最新结果。

```ts
// 示意：仅对有明确表述的事件作时间判断
function runningHistory(events: EventFact[]) {
  const ordered = verifiedByEventTime(events)
  const pause = ordered.find(e => e.type === 'reported_pause')
  if (!pause) return { status: '缺少明确中断记录' }
  const lastRun = lastBefore(ordered, pause, 'reported_run')
  const resume = firstAfter(ordered, pause, 'reported_resume')
  return { lastRun, pause, resume, exactDay: pause.explicitStopDay ?? null }
}
```

**示例输出**　「2024 年 8 月你写过跑步已经成了习惯。2025 年 4 月 18 日你写『已经两周没有跑步』。据此估计，那次中断大约从 4 月初开始。2 月换工作也出现在日记里，你没有说两者有直接关系。我没找到足以确认最后一次跑步日期的记录。」如果 6 月又记了跑步，必须补充恢复证据，不能说从此停止。

## 五、数据模型与迁移

首版拟追加 v9，见[首版第五节](./20261231-个人日记与跨会话记忆设计方案.md#五数据模型)。首版只增加原文稳定编号和实际记录日，继续使用现有设计中的 rev 与 journal_sources。以下为 **V3 实施时**的候选追加 SQL，按届时 MIGRATIONS 末尾顺延。V1–V6 与数据库版本号相互独立。

| 逻辑对象 | 物理表示 | 重要约束 |
|---|---|---|
| 人物、关系、事件 | entity、relation、event，payload 中按类型存别名、两端实体 ID、动作 | 同名不自动合并，关系有时间范围 |
| 目标、观点 | goal、belief 的多个版本 | 计划、尝试、暂停、完成、放弃分别记录；从沉默推不出放弃 |
| 阶段摘要、认知快照 | period、snapshot，保存范围、截止日、来源集合和规则版本 | 可重建，快照只收录有证据的陈述 |
| 变化与反思 | observation，含支持与反例引用 | 默认待确认，不能把频次当作重要性或因果 |

```sql
-- v10: 长期记忆版本和原文证据（按实际迁移顺序调整）
CREATE TABLE journal_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_key TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
  kind TEXT NOT NULL CHECK(kind IN
    ('entity','relation','event','goal','belief','period','snapshot','observation')),
  reason TEXT NOT NULL CHECK(reason IN ('initial','change','correction','rebuild')),
  status TEXT NOT NULL CHECK(status IN ('draft','confirmed','historical','invalid')),
  start_day TEXT, end_day TEXT, precision TEXT NOT NULL DEFAULT 'unknown',
  time_text TEXT, valid_from TEXT, valid_until TEXT,
  payload TEXT NOT NULL, rule_version TEXT NOT NULL, created_at INTEGER NOT NULL,
  CHECK(end_day IS NULL OR start_day IS NULL OR start_day<end_day),
  CHECK(valid_until IS NULL OR valid_from IS NULL OR valid_from<valid_until),
  UNIQUE(subject_key,version)
);
CREATE INDEX journal_period_lookup ON journal_versions(kind,status,start_day);
CREATE TABLE journal_version_sources (
  version_id INTEGER NOT NULL REFERENCES journal_versions(id) ON DELETE CASCADE,
  record_id INTEGER NOT NULL REFERENCES journal_records(id) ON DELETE RESTRICT,
  source_rev INTEGER NOT NULL, role TEXT NOT NULL
    CHECK(role IN ('support','counter','context')),
  PRIMARY KEY(version_id,record_id)
);
CREATE INDEX journal_version_origin ON journal_version_sources(record_id,source_rev);
```

每个 subject_key 是独立生成的稳定标识。版本按同一主题递增，服务层校验 kind 对应的 JSON 结构以及日期有效性。禁止把整篇日记复制进 payload。已确认的更正在同一事务中保留用户原话和新版本；更正界面明确显示其依赖的旧资料。历史快照按时间和版本选择，任何视图都排除 invalid。

**证据规则**　生成新版本时将所有上游依赖展开到原文，不以摘要为唯一来源。每条可用版本至少有一条 support。更正、排除或删除前，按旧原文集合找出所有相关版本，先清除其内容与链接，再执行首版失效事务。外键 RESTRICT 防止跳过清理误删。若仅更改推断，失效所有共享相应输入的派生摘要与快照，保留独立用户原话。重新授权不自动恢复旧结论。

```sql
-- 只允许证据齐全的当前确认项进入 AI 候选；历史比较另按时段筛选 historical。
SELECT v.id FROM journal_versions v
WHERE v.status='confirmed'
AND EXISTS (SELECT 1 FROM journal_version_sources s
            WHERE s.version_id=v.id AND s.role='support')
AND NOT EXISTS (
  SELECT 1 FROM journal_version_sources s
  LEFT JOIN journal_records r ON s.record_id=r.id
  WHERE s.version_id=v.id AND
    (r.id IS NULL OR r.rev<>s.source_rev OR r.allowed=0 OR r.kind='assistant')
);
```

拟新增仓库接口 `listVersions(subjectKey: string)`、`appendVersion(input: JournalVersionInput)`、`invalidateByRecordIds(ids: number[])`。版本号冲突时回滚并重新读取。导出恢复时按 stable_id 映射本地行号，不复用外部主键。

## 六、IPC 契约与模型边界

扩展首版 journal 域。任务 A 的顺序为 shared/types.ts 与 shared/ipcContract.ts → electron/preload.ts → electron/ipc/journalHandlers.ts 注册 handle → src/shared/ipc/ipc.ts 解包 → Pinia → 本域刷新。返回均包装为 Result，不广播书库变更。

```ts
/** 两种回顾口径，日期右端不包含在内。 */
export interface JournalPeriod {
  from: string; until: string; axis: 'occurred' | 'recorded'
}
/** 比较只生成本地证据清单，模型请求另行确认。 */
export interface JournalComparison {
  left: JournalPeriod; right: JournalPeriod; topic: string
}
```

| 通道 | 入参 | 返回内容 | 权限边界 |
|---|---|---|---|
| journal:timeline | 时段、主题、游标 | 事件、精度、来源、下一页 | 本地只读 |
| journal:compare | JournalComparison | 两栏材料、缺口、反例 | 本地只读 |
| journal:revise | subjectKey、预期版本、原因、用户原话 | 新版本、失效数量 | 先展示影响再提交 |
| journal:prepare | 扩展 review 模式及选定来源 | 首版 JournalPreview | 只生成一次性预览 |
| journal:confirm | previewId | 回答、引用与候选观察 | 仍是唯一模型发送入口 |

时段、来源归属、记录许可、用户更正和版本均由主进程验证。撤销后在途响应作废。任何再次生成、请求另一时期或重试都必须重新确认。日志只记错误码与耗时。

## 七、主进程与长期可迁移性

- journalTimeline 负责时间投影，journalReview 负责变化、反例与覆盖范围，journalVersionsRepo 负责来源和事务。复用首版 journalService 的授权和失效流程。
- **可迁移性先于自动归纳**。V3 前设计可导出的 UTF-8 JSONL，含格式版本、稳定 ID、日记原文、会话顺序、日期、排除状态、用户确认与证据映射。默认不带密钥、请求缓存、临时令牌或推断快照。导出文件未加密时显式提示，文件读写限主进程及用户所选路径。
- 恢复先在临时库核验记录数、内容、时区日期、唯一性和引用完整性。重复导入相同 ID 与内容跳过，不同内容列冲突，禁止静默覆盖。删除过的记录不能因合并备份自动复活。失败保留原库，恢复不触发模型请求。文件接口、删除标记及合并规则在实施前另案评审。

## 八、渲染层与可选阅读关联

复用首版 /journal 的「记忆」页。时间轴按事情发生日或记录日切换；不确定的日期以原词显示。「当时怎么想」只用当时已有的证据，「后来补记」单独显示。用户可打开原文、更正或排除，无须添加阅读器全局监听。

阅读关联为 **可选后续提案**。当前 reading_stats 按 book_id、day 记录 duration_ms，删书会级联清除。它能说明某天有阅读计时，无法证明读完、认同或受其影响。首版不读取。未来仅在用户选择书籍和日期后，本地显示对照；想长期保留时由用户确认写成独立日记，注明出处和后续删书影响。参与远程分析仍须逐次预览。禁止依赖聚合统计反推逐段阅读行为。

## 九、页面与一次完整交互

```text
记忆  /  回顾                            按发生时间 ▾
主题  工作自主权                   2016 年 ↔ 2026 年
────────────────────────────────────────────────────
当年想要                         近期经历
「想自己决定做什么」  4/12        「每周五做自己的产品」  9/19
「希望有稳定收入」    8/06        未找到可核实的近期记录
[打开两篇原文]                   [补选日记] [查看反例]
────────────────────────────────────────────────────
有记录 5 个月 / 12 个月          [只看对照] [预览并提问]
```

打开时先显示本地对照，加载可取消。某侧为空，提示调整范围。模型不可用，保留两栏。确认后示例回答「当年你希望自己安排工作，最近已经固定留出周五做产品。关于收入是否稳定，近期记录不足。你现在还把这两件事看得同样重要吗？」点击句子查看证据。沿用 --surface、--text、--border、--brand，窄窗上下排列。

## 十、拟变更文件

| 分组 | 后续路径 | 改动 |
|---|---|---|
| electron | db/database.ts、db/repos/journalVersionsRepo.ts | 追加迁移与事务，高影响 |
| electron | services/journalTimeline.ts、journalReview.ts、journalService.ts | 本地时间投影、对比、授权与失效 |
| electron | preload.ts、ipc/journalHandlers.ts | 扩展首版通道，高影响 |
| shared | types.ts、ipcContract.ts | 共享类型与 IPC 契约 |
| src | shared/ipc/ipc.ts、shared/i18n/locales/、features/journal/ | 记忆页新增 TimelinePanel、PeriodCompare、EvidenceDrawer 和 store 接线 |
| 测试 | 各纯逻辑模块旁的 .test.ts | 固定历史样本、引用与隐私回归 |

本设计不改现有翻译、阅读引擎、统计采集、书库空间、依赖或版本。迁移工具与阅读关联尚未纳入变更清单。

## 十一、测试与发布门槛

| 场景 | 预期 |
|---|---|
| 跨年补记含两个事件 | 两个事件独立，含糊日期不伪造；当时视角不泄漏后来的记录 |
| 两个小王，一个目标多次改变 | 人物不串联，目标历史可比较，错误推断不可恢复 |
| 全年只有一月和十二月有记录 | 显示 2/12，不能推断中间十个月没有运动 |
| 旧回答含助手建议 | 不能作为用户决定的证据 |
| A、B 两源生成月报，再形成年报 | 禁用 B 后月报、年报、旧预览及在途结果全部失效 |
| 未确认、取消、超时、重启 | 传输层请求数分别为 0、0、至多已确认的 1、0 |
| 模型更换、同一备份导入两次 | 原文日期与用户更正保留，无重复记录，无远程重建 |

实施时用隔离数据库回放升级、删除、导出恢复及 foreign_key_check。执行 npm run typecheck、npm test、npm run dev。手动验证导入图书、阅读进度、跨会话恢复、关闭 AI 浏览时间线、逐项排除和中英日三套文案。

## 十二、实施顺序与停靠点

| 阶段 | 对应交付 | 进入下一阶段前的条件 |
|---|---|---|
| V1 记录 | 首版 M1 | 断网保存，重启后原文、稳定 ID 和两种日期一致 |
| V2 记忆 | 首版 M2–M4 | 有出处的跨会话问答及删除回归通过，已可独立发布 |
| V3 认知 | 先验证导出恢复，再做事件、人物、目标和更正版本 | 能解释某项认知如何形成及怎样修正 |
| V4 时间 | 分期摘要、历史快照与两栏回顾 | 三个核心问题达到第一节门槛 |
| V5 反思 | 用户发起的变化分析，呈现反例和替代解释 | 不把相关性写成因果，所有推断可拒绝 |
| V6 陪伴 | 用用户认可的长期目标接续交流 | 多年数据回放可追溯、可迁移、可撤回；阅读关联另行选择 |

## 十三、风险与取舍

| 风险 | 处理及代价 |
|---|---|
| 日记抽样稀疏 | 给出覆盖月份和空白，不用模型填补人生空白 |
| 长期推断固化 | 让用户选择「以前如此」「理解错了」「不再使用」，代价是多一次确认 |
| 层层摘要失真 | 每项展开原文依赖，增加存储与失效成本；优先保证删除有效 |
| 跨年材料超出上下文 | 分段查看并保留本地对比，宁可展示未覆盖范围也不隐式多次发送 |
| 多年后软件或模型不可用 | 原话与用户决定独立于模型，恢复演练列入 V3 前置条件 |
