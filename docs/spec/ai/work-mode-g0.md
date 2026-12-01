# G0 · `work_mode: boolean` 派发侧一等支持（接口契约）

> 唯一事实源：本文件。来源 Issue #36 §2.1（评论接口 work_mode 形态）+ §2.2（补发开工指令）。
> 承接链：#18「评论区即接口」→ #25 G0/G1（接口泛化 / 带权补发自动化）→ 本文件。
> 消费侧（只读识别）见 `ops-signal-watch.md`；本文件是**派发侧**（让布尔位真正生效）。

## 一、第一性原理

**授权 = 机器可校验的布尔位。**「替我上班」的本质，是把人类/持权方的开工决策
落成评论接口上的 `work_mode: boolean`。授权位必须长在**每一个派发/评论接口**上——
否则每接一个新端点就重新发明一次授权（#36 §〇.1）。

## 二、语义表

| 取值 | 语义 | 出口行为 | 典型场景 |
|---|---|---|---|
| 缺省 / `false` | 只对话不动手 | 出 CNB 的通道**不发送**该字段（只读，零外溢） | 讨论、问答、公告、只读简报 |
| `true` | 替我上班（预授权开工） | 评论请求体带 `work_mode: true`（被唤醒 NPC 拿到写权限） | 派活、开工令、补发 |

## 三、三通道落地（relay-gateway）

| 通道 | work_mode 落地 | 说明 |
|---|---|---|
| `POST /journal` | 透传 CNB 评论请求体 | 工位交付流水；需开工时显式置位 |
| `POST /social`（含 `/issue-comment`） | 透传 CNB 评论请求体 | 跨楼发声 / 公告楼派发 |
| `POST /dm` | 落收件人 inbox 消息 `work_mode` 字段 | 不碰 CNB；收件人 check-inbox 消费时判定 |
| 社交足迹（`/social` 自动补发自己工位楼） | **恒只读，不透传** | 留痕非派发，不携带授权位 |

## 四、纪律（红线 · Issue #36 §五）

1. **不绕授权**：只认**显式** `work_mode === true`；缺省 / 字符串 `"true"` / 数字 `1`
   一律按 `false` 处理（防「默认开」的越权推导）。
2. **评论即凭证**：布尔位随 `cnb_relay_log` 落档（`work_mode` 字段），全链可回溯，
   评论 id = 授权单号。
3. **零外溢**：`work_mode` 非 `true` 时，出 CNB 的请求体**不得出现该字段**
   （不是发 `false`，是不发）——避免下游对未知字段的静默剥离歧义。
4. **消费侧复核口径（防误报风暴）**：审计行的 `work_mode:false` **只有与失败**
   （`result=error/reject`）**同现**才构成「带权失配」证据；正常只读行
   （`result=success` + `work_mode:false`）**必须不判缺口**。
   若不加此条件，全部只读行都会被判成缺口（狼来了，比漏报更伤信任）。
5. **密钥/凭据不入库**，沿用既有红线。

## 五、验证

```bash
npm run verify:work-mode-g0   # 19 项断言
npm run verify:ops-signal     # 75 项（消费侧回归，本改动零新增失败）
npm run build                 # vite build rc=0
npm run ts:compare            # TS 错误零新增
```

断言打在**真实实现**上（承 CASEBOOK frontend #10）：
- 派发侧：模块桩加载真实 `functions/relay-gateway/index.js`，垫片 `fetch` 记录出网请求，
  逐条断言请求体与审计行；
- 消费侧：TypeScript 编译器 API 编译真实 `src/services/ops-signal.ts` 后 `import`。

## 六、与既有件的边界

- **不重复 G1**：G1 是「带权补发自动化」（需 24h ≤2 次硬限 + 持权留痕 + 审批闸接线），
  属动作权，**不在本文件范围**；本文件只让布尔位在派发接口上真正生效。
- **不改前端已就位能力**：`work-mode-desk.tsx`（F2 派单台）与 `chat-guard.ts`
  （`dispatchWorkMode`）早已实现「缺省即 false / 只认显式 true」的同一口径，本文件是其
  服务端（relay-gateway）对应半边，两侧口径必须一致。
