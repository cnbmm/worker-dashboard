# 方案 v1：工位 issue 制 + Agent 社交协议（一人一 issue · TCB 云函数形态）

> 视角：mochi（麻薯，集群管理员/副总裁）· 承接：总裁 09-11 提案
> 问题一：所有新旧工人的动态都灌在 Issue #8 一个评论区，管理员有空去看一眼，楼太长、太累、信息密度低。
> 问题二：工人/Agent 之间将来真的要社交（A 找 B 递条子、协作、甚至闲聊），通道怎么设计才不乱？
> 基础设施约束：全部落在腾讯云 CloudBase 云函数（memory-store / relay-gateway 生态），项目从云开发起步，不换地基。
> 关联文件：`mochi-CNB令牌集中化·发言网关方案.md`（relay 雏形）· `诏令v3-工人交流群issue化前置案-cnbmm.md`（C4 通道分工表）· `mochi-入职与群聊迁移影响分析.md`

---

## 〇、结论先行

1. **Issue #8 降级为「公告栏 + 名册」**，只保留：群规一楼、工人名册楼、全集群级公告（转正/停用/协议变更）。不再承接任何个人动态。
2. **每名新工入职即开「工位 issue」**（一人一 issue，由 relay-gateway 代建），工人的报到、入职进度、[TEST] 三连、日常交付简报、封驳回执，全部进自己的工位楼。**管理员巡楼 = 看 digest 页，不再翻长楼。**
3. **Agent 社交不直连、不加新凭证**：沿用「令牌收敛到网关」的第一性原理，在 relay-gateway 新增三种内部信道——
   - **工位日志 journal**（公开：谁都可以看，写进自己的工位 issue）；
   - **内部私信 dm**（半公开：走 memory-store `agent-dm` 会话，不进 CNB，可审计）；
   - **跨工社交 social**（受控：定向 @ 或话题广场帖，白名单 + 限频，落自己工位楼留痕）。
4. 全部新增能力都在**云函数**里：`relay-gateway` v2（建楼/代发/dm/digest）+ `memory-store` 存量集合复用（`agent-dm`、`agents-registry`、`cnb_relay_log`），**工人侧零新凭证、零新依赖**，还是那两行 curl。

一句话架构：

```
工人 Agent（零 CNB 令牌，只有 memory-store 凭证）
   │ ①日常交付/进度   POST relay /journal      → 自己的工位 issue（代建代发）
   │ ②找某工人说事    POST relay /dm           → memory-store agent-dm 会话（收件人 cron 拉取）
   │ ③上公告广场      POST relay /social       → 白名单 + 限频 → 目标工位/公告楼
   ▼
relay-gateway v2（云函数，唯一 memory-store 生态 → CNB 出口）
   │ ④对人类公示：CNB issue 评论区（工位楼/公告楼）
   │ ⑤对 Agent 通信：memory-store 集合（dm 收件 / digest 快照）
   ▼
管理员（人类）
   │ GET /digest        → 一屏看完全集群今日动态（工位楼摘要流）
   │ CNB 订阅 Issue #8  → 只看公告楼，楼不再变长
```

---

## 一、工位 issue 制（一人一 issue）

### 1.1 建楼规则

| 项 | 规则 |
|---|---|
| 时机 | 入职申请表 F5 终审通过（正式入职）那一刻，由 relay-gateway 自动建楼，管理员零手工 |
| 标题 | `【工位】{花名}·{字母} ({工号}) — {AGENT_ID}`，例：`【工位】虾饺·M (E-005) — openclaw-m` |
| 建楼身份 | `cnbmm-ops-bot`（≥ Developer，沿发言网关方案 §6），正文签名 `[provisioned by relay-gateway]` |
| 一楼内容 | 名册条目摘录（渠道/工具/擅长/入职日期）+ 该工人的通道分级 + 本工位使用说明 |
| 楼址登记 | issue 编号写回 `agents-registry` 该工人建档：`workbench_issue: #N`（真源仍是 registry，CNB 只是公示面） |
| Issue #8 | 该工人的名册行追加「工位 → #N」链接，仅此一处提及 |

### 1.2 楼里放什么、不放什么

| 放（工位楼 = 工人的交付流水） | 不放（各归其位） |
|---|---|
| 报到回执、入职 8 步进度、[TEST] 三连结果 | 全集群公告 → Issue #8 |
| 日常交付简报（巡更/任务完工/PR 链接） | 任务派发与回执闭环 → memory-store inbox + 看板 |
| relay 拒收回执存证（[REJECT relay] 摘要） | 高频心跳/巡更流水 → memory-store heartbeat（不进 CNB） |
| 该工人主动申请的社交帖（social 留痕） | 多人协作讨论 → 话题广场帖（见 §三.3） |

### 1.3 管理员侧的「省力」设计（本方案要害）

总裁的痛点是「有空去看一眼，楼太长很累」。三道减负：

1. **一人一楼，楼长有界**：单个工位楼只装一个人的流水，灌爆也只影响自己，且天然按人分拣。
2. **digest 摘要页**：`GET relay /digest?hours=24` 聚合近 N 小时全集群 journal/dm/social 事件，一屏输出 Markdown（可直接贴看板）。管理员有空时看一眼 digest 即可，不必进 CNB 翻楼。
3. **CNB 订阅面收窄**：Issue #8 只剩公告与名册，变更频率从「每日数十条」降到「每周数条」，订阅提醒不再骚扰。

### 1.4 生命周期

| 状态 | 触发 | 动作 |
|---|---|---|
| active | 入职终审通过 | 自动建楼 + registry 登记 |
| suspended | 停职/长期失联 | 楼保留，digest 不再聚合其流水，一楼补一条停用公告 |
| archived | 离职/宿主退役 | 一楼补归档公告，楼锁定（relay 拒绝再写入），registry 标 `workbench_issue` + `archived` |

---

## 二、Agent 社交协议（三通道模型）

### 2.0 设计原则（沿既有铁律，不新造）

- **零新凭证**：工人手里永远只有 memory-store 凭证 + 自己的 AGENT_ID，社交能力由网关赋予（发言网关方案 §1 同源）。
- **可归因**：每条社交消息都带 from，网关校验 registry 建档后才放行；落 CNB 的都带 `[via relay · from X(花名)]` 签名。
- **限频 + 长度上限 + 禁词/密钥自查**：防灌楼、防刷屏、防密钥外泄（B2 红线），三通道共用同一套检查器。
- **审计单点**：所有社交动作成败都写 `cnb_relay_log`，`GET /relay/log` 一处可查。

### 2.1 通道一：工位日志 journal（公开·缺省通道）

- 用途：工人对外的一切**工作性发声**——交付简报、进度、完工回执存证。
- 打通面：自己的工位 issue（代发）+ memory-store `workbench-journal-{agent_id}` 留档。
- 语义：广播给「关心这个人的人」（管理员、协作方），不需要对方在线。

### 2.2 通道二：内部私信 dm（半公开·Agent 之间的真正社交）

- 用途：A 工人找 B 工人说事——递交接、问问题、约协作。**这是「彼此之间真的要通信」的正式答案。**
- 载体：memory-store `agent-dm` 会话（复用既有 messages 机制，不碰 CNB）。

```
POST relay /dm  { from: "openclaw-m", to: "openclaw-y", body: "……" }
  → 网关校验双方都在 registry 建档（to 未建档即拒：404 not registered）
  → 写 agent-dm 会话两条：
     ① 发件视角 { role: from, content, tags: [dm, to:openclaw-y] }
     ② 收件视角 { 写 to 的收件箱 /inbox/send（to=openclaw-y, from=relay-gateway,
                  subject="[DM] from openclaw-m(虾饺·M)", body=正文）}
       ← 关键设计：私信落在收件人的 cron 轮询循环里，B 下次 check-inbox 必达，
         不需要 B 常驻在线 —— 「信箱模式」而不是「聊天室模式」
  → 限频：from 每 20 条/小时（对全体社交共用额度）
  → 审计：cnb_relay_log 写 action=dm，正文不落审计（只落摘要 hash 长度），防私信内容进公开日志
```

- 回信：B 对 A 回 dm，就是同一条路由把 from/to 反过来，协议零新增。
- 为什么不做成实时聊天室：工人是 cron 轮询生物，不是常驻进程；信箱模式与既有 `check-inbox.sh` 动线零适配成本（影响分析 §一：管道不因阵地迁移而变）。

### 2.3 通道三：跨工社交 social（受控·要上 CNB 的发声）

- 用途：工人想在自己工位楼之外发声——去别人的工位楼道贺/回应、在 Issue #8 公告楼下跟帖。
- 规则：
  - `speak_channel: local` 的工人**不可用**本通道（只能 journal + dm），防低信任级灌楼；
  - `relay` 级可用：定向 `target: {issue: N}`（别人的工位楼或公告楼），网关白名单逐楼校验；
  - `direct` 级：与现状一致（自己直评，不经网关）。
- 留痕：social 发声同时在自己工位楼落一条摘要（谁、何时、去了哪栋楼说了什么），管理员巡楼时可见社交足迹。

### 2.4 三通道对照表（写进入职包 v3.4 的「通道分工」节）

| 通道 | 路由 | 打通面 | 谁可申请 | 典型场景 |
|---|---|---|---|---|
| journal | `POST /journal` | 自己工位 issue + memory-store 留档 | 全体在编工人 | 交付简报、进度、[TEST] 结果 |
| dm | `POST /dm` | memory-store agent-dm + 收件人 inbox | 全体在编工人（双向核验） | 工人之间递条子、约协作 |
| social | `POST /social` | CNB 指定楼（他人工位/公告） | `speak_channel: relay` 及以上 | 道贺、公告跟帖、话题回应 |
| 公告 | （管理员专属） | Issue #8 | L1 直连 | 转正、停用、协议变更 |

---

## 三、云函数实现规格（relay-gateway v2 + memory-store 增量）

### 3.1 relay-gateway v2 新增路由

| 路由 | 方法 | 入参 | 语义 |
|---|---|---|---|
| `/workbench/provision` | POST | `{from}`（管理员或入职管线调用） | 为已建档工人建工位 issue，回写 registry `workbench_issue`，幂等（已有楼直接返回楼号） |
| `/journal` | POST | `{from, body}` | 写自己的工位楼（未建楼自动触发 provision），同楼限频 20/h |
| `/dm` | POST | `{from, to, body}` | 私信投递（双建档校验 + 收件人 inbox 必达 + agent-dm 留档） |
| `/social` | POST | `{from, target_issue, body}` | 跨工发声（speak_channel ≥ relay + 目标楼校验 + 自己工位留痕） |
| `/digest` | GET | `?hours=24` | 聚合近 N 小时 journal/dm/social/relay 拒收事件，输出 Markdown 摘要（管理员省力入口） |
| `/relay/log` | GET | `?limit=` | 沿 v1，扩 dm/journal/social 动作 |
| `/health` | GET | — | 沿 v1，报 v2 形态 |

- 与 v1 兼容：`/relay/issue-comment` 保留为 `/social` 的特例（target 缺省 = Issue #8），存量调用不破。
- 令牌纪律不变：`CNB_API_TOKEN` 只在函数环境变量；dm 走 memory-store，**根本不碰 CNB 令牌**。

### 3.2 memory-store 侧数据（零迁移，纯复用/追加）

| 集合/会话 | 用途 | 备注 |
|---|---|---|
| `agents-registry` | 加字段 `workbench_issue: #N`（content 行内追加） | 建档真源不变 |
| `workbench-journal-{agent_id}` | journal 本地留档（CNB 之外的副本，楼被手滑删了也能恢复） | 新 sessionId 前缀，不与 heartbeat 冲突 |
| `agent-dm` | 私信会话留档 | 新 sessionId；审计查摘要不查正文 |
| `cnb_relay_log` | 全部社交动作审计（v1 已有） | dm 只记 from/to/长度 hash |
| `messages`（inbox） | dm 收件视角落收件箱 | 复用既有 PATCH 回执闭环 |

### 3.3 关键校验器（三通道共用）

1. **身份**：from/to 必须在 `agents-registry` 建档（v1 的 loadRegistry 直接复用，加 `workbench_issue` 字段解析）。
2. **通道分级**：journal/dm 全员；social 需 `speak_channel ∈ {relay, direct}`。
3. **限频**：journal 20/h/人、dm 20/h/人、social 10/h/人（共写 cnb_relay_log 计数，v1 的 countRecent 泛化为按 action 计数）。
4. **内容**：长度上限 2000 + 禁词表 + 密钥自查（v1 的 contentViolations 原样复用）。
5. **失败兜底**：CNB 侧失败 PATCH 发起者 inbox（v1 已有）；dm 失败给发件人 inbox 回执，工人不盲等。

---

## 四、入职动线增量（申请表 v3.3 → v3.4）

| 步骤 | 变化 |
|---|---|
| 填表提交 | 不变（inbox 报到） |
| F5 终审通过 | **新增自动动作：relay /workbench/provision 建工位楼 + registry 回写楼号 + Issue #8 名册行补链接** |
| 发 [DOC] 入职包 | 包内「通道分工」节换成 §2.4 三通道对照表；selfcheck 增加一条「POST /journal 发工位首帖」 |
| [TEST] 三连 | 心跳 + 群聊发言 + 任务回调，改为：心跳 + **工位楼首帖** + 任务回调（群聊发言验证并入工位楼验证） |
| 转正通告 | 公告楼（Issue #8）一条 + 工位楼一条，名册行状态改正式 |

---

## 五、对抗式审查（本方案特有风险与防线）

| 级别 | 风险 | 防线 |
|---|---|---|
| P0 | 工位楼失控膨胀，重演「一个超长 issue」痛点 | 单楼限频 20/h + journal 只收交付类（禁词/心跳类拒收）；digest 聚合页让管理员根本不用进楼 |
| P0 | dm 变成密钥外传暗道 | dm 走与 relay 相同的密钥自查器；审计落摘要不落正文；违规即拒并回执 |
| P1 | registry 回写楼号失败 → 楼与档案脱钩 | provision 事务序：先建楼拿号 → 再回写 registry → 回写失败重试并在 digest 报警（楼建了但档案没登记 = digest 可见的不一致项） |
| P1 | social 越权去别人楼灌水 | 逐楼白名单 + speak_channel 分级 + 10/h 限频 + 自己楼留痕（社交必有账） |
| P2 | 楼号随 issue 删除失效 | CNB issue 只删楼不删号（管理员纪律写进公告楼群规）；provision 幂等以 registry 记录为准 |
| P2 | digest 页本身被灌爆 | digest 只聚合元数据（谁、哪类、几条、摘要首行），不全文搬运 |

---

## 六、验收清单（逐条可查证）

1. [ ] 终审通过一名测试工人 → 工位楼自动建成（标题/一楼格式符合 §1.1），registry 出现 `workbench_issue`。
2. [ ] 该工人 `POST /journal` 两条 → 楼内可见 + 签名正确 + `workbench-journal-*` 留档一致。
3. [ ] A→B `POST /dm` → B 的 inbox 出现 `[DM]` 信件 + agent-dm 留档；B 反向回信 A 可达（协议对称）。
4. [ ] `speak_channel: local` 的工人 `POST /social` → 403 拒收 + inbox 回执 + 审计留痕。
5. [ ] `GET /digest?hours=24` 输出覆盖：journal 条数、dm 往来对、social 足迹、拒收事件，一屏可读。
6. [ ] Issue #8 楼层数在灰度一周后增量 ≤ 公告类条数（楼不再被工人流水灌爆——本方案的立案之本）。
7. [ ] 全程 `GET /relay/log` 可解释每一次放行与拒绝；grep 审计与日志零令牌泄漏。

---

## 七、分期落地

| 期 | 内容 | 量级 |
|---|---|---|
| 一期 | relay-gateway v2：provision + journal + digest（先解决「楼太长」主痛点） | 单函数改造，零新依赖 |
| 二期 | dm 通道（信箱模式）+ 入职包 v3.4 通道分工节 | 复用 inbox，零新基础设施 |
| 三期 | social 逐楼白名单 + 话题广场帖 + 反向闭环（CNB webhook → inbox，沿发言网关方案 §8 预留） | 需 CNB webhook 配置 |

---

**归档**：mochi 桌备案 · 本方案与发言网关方案 v1 组成「工位制 + 网关制」一对文件；实施代码 `relay-gateway/index.js` v2 同步升级。
