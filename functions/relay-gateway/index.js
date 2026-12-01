/**
 * relay-gateway v2 · 工位 issue 制 + Agent 社交协议（memory-store 生态 v5.3 增量，独立函数形态）
 *
 * 职责（方案：mochi-工位issue制与Agent社交协议方案-v1.md）：
 *   ① 工位 issue 制：为每名在编工人代建独立工位 issue（一人一楼），journal 交付流水进自己楼，
 *      管理员巡楼看 /digest 一屏摘要，不再翻 Issue #8 长楼；
 *   ② Agent 社交三通道：
 *      - journal：公开 · 自己的工位楼（交付简报/进度/完工回执）；
 *      - dm：半公开 · memory-store 信箱模式（收件人 cron check-inbox 必达，不碰 CNB）；
 *      - social：受控 · 跨楼发声（他人工位/公告楼，需 speak_channel ≥ relay）；
 *   ③ v1 兼容：/issue-comment（Issue #8 公告楼跟帖）原样保留，即 social 的特例。
 *   ④ G0 契约（Issue #36 §2.1）：所有出 CNB 的通道一等支持 `work_mode: boolean`——
 *      缺省 = false（只读，零外溢）；true = 替持权方「替我上班」预授权开工。
 *      布尔位随评论原样透传给 CNB，并落 cnb_relay_log 以便消费侧（ops-signal）复核。
 *
 * 铁律（沿发言网关方案 §3/§5，不变）：
 *   - 令牌只存在于本函数环境变量 CNB_API_TOKEN，永不入库、不回传、不写日志；dm 根本不碰 CNB；
 *   - 身份真源 = skill_registry（v5.1 建档）+ agents-registry 会话（老员工条目），两源合并；
 *   - 楼号真源 = registry 回写字段（工位: #N / workbench_issue），CNB 只是公示面；
 *   - 限频 + 长度上限 + 禁词/密钥自查，三通道共用同一检查器；
 *   - 成败都写 cnb_relay_log（dm 只记首行摘要，不落全文）；
 *   - 失败同步写发起者 inbox 回执，工人不盲等；
 *   - 单一路由出口：本函数是唯一的 memory-store 生态 → CNB 出口。
 */
const cloudbase = require("@cloudbase/node-sdk");

const envId = process.env.TCB_ENV_ID || cloudbase.SYMBOL_OR_ENV_ID;
const app = cloudbase.init({ env: envId });
const db = app.database();
const _ = db.command;

const CNB_API = "https://api.cnb.cool";
const RELAY_ALLOWLIST = {
  repo: process.env.CNB_RELAY_REPO || "cnbmm/worker-dashboard",
  issue: parseInt(process.env.CNB_RELAY_ISSUE || "8", 10), // 公告楼（原 Issue #8）
  maxBody: 2000,
};
// 限频（条/小时/人，按 action 分桶计数；含被拒请求，防撞库刷量）
const RATE = {
  journal: parseInt(process.env.RATE_JOURNAL || "20", 10),
  dm: parseInt(process.env.RATE_DM || "20", 10),
  social: parseInt(process.env.RATE_SOCIAL || "10", 10),
  provision: parseInt(process.env.RATE_PROVISION || "5", 10),
};
const SENDER_ACCOUNT = process.env.CNB_SENDER_ACCOUNT || "cnbmm-ops-bot";

// ---- 与 memory-store 同构的 HTTP 辅助 ----
function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}
function send(status, data) {
  return {
    isBase64Encoded: false,
    statusCode: status,
    headers: { ...corsHeaders(), "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(data),
  };
}
function parsePath(path) {
  // 兼容 /relay、/relay-gateway、/memory-store/relay 等前缀
  return (path || "/").replace(/^\/(memory-store|relay-gateway|relay)/, "").split("?")[0] || "/";
}
function summaryLine(text) {
  const line = String(text || "").split("\n").map(s => s.trim()).find(s => s.length > 0) || "";
  return line.slice(0, 60);
}

// ---- 身份真源：skill_registry 集合（新工建档，含花名） + agents-registry 会话（老员工条目，含 speak_channel），两源合并 ----
let registryCache = { data: null, loadedAt: 0, TTL: 5 * 60 * 1000 };
async function loadRegistry() {
  const now = Date.now();
  if (registryCache.data && now - registryCache.loadedAt < registryCache.TTL) return registryCache.data;
  const map = {};
  // 源 1：skill_registry 集合（memory-store v5.1 建档，worker_id → display_name）
  try {
    const { data } = await db.collection("skill_registry")
      .where({ deletedAt: _.eq(null) }).limit(200).get();
    for (const doc of data) {
      map[doc.worker_id] = {
        alias: doc.display_name || doc.worker_id,
        employee_id: doc.employee_id || "",
        speak_channel: String(doc.speak_channel || "local").toLowerCase(),
        workbench_issue: doc.workbench_issue ? parseInt(doc.workbench_issue, 10) : null,
        src: "skill_registry",
        _docId: doc._id,
        _content: null,
      };
    }
  } catch (e) { console.warn("[registry] skill_registry load failed:", e.message); }
  // 源 2：agents-registry 会话（覆盖/补齐 speak_channel 与工号，不覆盖已有花名）
  try {
    const { data } = await db.collection("memory_entries")
      .where({ sessionId: "agents-registry" }).limit(200).get();
    for (const doc of data) {
      const c = String(doc.content || "");
      const idm = c.match(/^([\w:.\-@]+)\s*\(/);          // "openclaw-m(虾饺·M) — ..."
      if (!idm) continue;
      const id = idm[1];
      const em = c.match(/工号:\s*(E-\d+)/);
      const nm = c.match(/\(([^)]+)\)/);
      const ch = c.match(/speak_channel:\s*(local|relay|direct)/i);
      const wm = c.match(/(?:工位|workbench_issue):\s*#?(\d+)/); // 工位楼号（provision 回写）
      if (!map[id]) {
        map[id] = {
          alias: nm ? nm[1] : id,
          employee_id: em ? em[1] : "",
          speak_channel: "local",
          workbench_issue: wm ? parseInt(wm[1], 10) : null,
          src: "agents-registry",
          _docId: doc._id,
          _content: c,
        };
      } else {
        if (em && !map[id].employee_id) map[id].employee_id = em[1];
        if (nm && map[id].alias === id) map[id].alias = nm[1];
        if (wm && !map[id].workbench_issue) map[id].workbench_issue = parseInt(wm[1], 10);
      }
      if (ch) map[id].speak_channel = ch[1].toLowerCase();
    }
  } catch (e) { console.warn("[registry] agents-registry load failed:", e.message); }
  registryCache = { data: map, loadedAt: now, TTL: 5 * 60 * 1000 };
  return map;
}
function invalidateRegistry() { registryCache = { data: null, loadedAt: 0, TTL: 5 * 60 * 1000 }; }

// ---- 频控：cnb_relay_log 里数该 from 近 1 小时同 action 条数（含被拒，防刷） ----
async function countRecent(from, action) {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  try {
    const r = await db.collection("cnb_relay_log")
      .where({ from, action, created_at: _.gte(since) }).count();
    return (r && (r.total ?? (r.data && r.data.total))) || 0;
  } catch {
    return 0; // 日志集合异常时不放大拒绝，后续步骤仍有审计兜底
  }
}

// ---- 禁词与密钥自查（诏令v3 B2 红线 + 入职表禁词，三通道共用） ----
const FORBIDDEN = [
  "INBOX-ALERT", "[VP质检]", "VP巡更", "VP 巡更", "HEARTBEAT_OK", "HEARTBEAT|",
  "连通性测试", "身份链路自检",
];
const SECRET_PATTERNS = [
  /token\s*[=:]\s*\S+/i, /api[_-]?key\s*[=:]\s*\S+/i, /secret\s*[=:]\s*\S+/i,
  /bearer\s+[A-Za-z0-9._-]{8,}/i, /chat_id\s*[=:]\s*\S+/i, /AKID[A-Za-z0-9]{10,}/,
];
function contentViolations(body) {
  const hits = [];
  for (const w of FORBIDDEN) if (body.toUpperCase().includes(w.toUpperCase())) hits.push("forbidden:" + w);
  for (const re of SECRET_PATTERNS) if (re.test(body)) hits.push("secret-like:" + re.source.slice(0, 30));
  return hits;
}

// ---- CNB API：评论代发 / 建 issue（v2 新增建楼）----
// 实测（2026-09-11，Issue #16 / PR #17 实证）：CNB API 必须带 Accept: application/json，否则 406；
// 建 issue 成功返回 201，number 为字符串形态。
async function postCnbComment(token, repo, issue, body, workMode) {
  const url = `${CNB_API}/${repo}/-/issues/${issue}/comments`;
  // G0（Issue #36 §2.1）：work_mode 是「替我上班」的机器可校验布尔位。
  // 纪律：缺省 / 非 true → 不发该字段（静默只读，权限零外溢），
  //       仅显式 workMode === true 才置位（防「默认开」的越权推导）。
  const payload = workMode === true ? { body, work_mode: true } : { body };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* 保留原文摘要 */ }
  return { status: res.status, ok: res.ok, json, textHead: text.slice(0, 200) };
}
async function createCnbIssue(token, repo, title, body) {
  const url = `${CNB_API}/${repo}/-/issues`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ title, body }),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* 保留原文摘要 */ }
  // 返回结构以 CNB 实测为准：兼容 { number | iid | id } 常见形态
  const n = json.number || json.iid || json.id || null;
  return { status: res.status, ok: res.ok && !!n, issueNumber: n ? parseInt(n, 10) : null, json, textHead: text.slice(0, 200) };
}

// ---- 审计与回执 ----
function auditLogger(dbRef, base) {
  const startedAt = Date.now();
  return async (patch) => {
    try {
      await dbRef.collection("cnb_relay_log").add({
        latency_ms: Date.now() - startedAt, created_at: new Date(), ...base, ...patch,
      });
    } catch (e) { console.warn("[audit] log failed:", e.message); }
  };
}
async function sendInboxReceipt(to, subject, text) {
  try {
    await db.collection("messages").add({
      to, from: "relay-gateway", subject,
      body: text, type: "task", priority: "normal", status: "pending", result: "",
      created_at: new Date(), updated_at: new Date(),
    });
  } catch (e) { console.warn("[receipt] failed:", e.message); }
}

// ---- 审计集合确保存在（与 memory-store ensureCollections 同款） ----
async function ensureCollections() {
  for (const name of ["cnb_relay_log"]) {
    try { await db.createCollection(name); } catch (e) { /* 已存在即忽略 */ }
  }
}

// ---- 工位楼：标题 / 一楼正文（§1.1 建楼规则） ----
function workbenchTitle(entry, agentId) {
  const eid = entry.employee_id ? ` (${entry.employee_id})` : "";
  return `【工位】${entry.alias}${eid} — ${agentId}`;
}
function workbenchFirstFloor(entry, agentId) {
  return [
    `## 工位楼 · ${entry.alias}${entry.employee_id ? " (" + entry.employee_id + ")" : ""}`,
    "",
    `- **AGENT_ID**: ${agentId}`,
    `- **发言通道**: ${entry.speak_channel}`,
    `- **身份真源**: skill_registry / agents-registry（registry 为准）`,
    "",
    "> 本楼是这名工人的交付流水：报到、入职进度、[TEST]、日常简报、relay 回执存证。",
    `> 全集群公告看 Issue #${RELAY_ALLOWLIST.issue}；工人之间私信走 relay /dm；任务派发走 inbox。`,
    "> 工人发帖经 relay-gateway 代发，签名 `[via relay · from ...]`。",
    "",
    `[provisioned by relay-gateway · ${new Date().toISOString().slice(0, 10)}]`,
  ].join("\n");
}

// ---- 楼号回写 registry（真源登记；两种来源分别处理） ----
async function writebackWorkbench(entry, agentId, issueNumber) {
  try {
    if (entry.src === "skill_registry" && entry._docId) {
      await db.collection("skill_registry").doc(entry._docId)
        .update({ workbench_issue: issueNumber, updated_at: new Date() });
    } else if (entry.src === "agents-registry" && entry._docId && entry._content != null) {
      await db.collection("memory_entries").doc(entry._docId)
        .update({ content: entry._content.replace(/\s*$/, "") + ` | 工位: #${issueNumber}`, updated_at: new Date() });
    } else {
      return false;
    }
    invalidateRegistry();
    return true;
  } catch (e) {
    console.warn("[provision] registry writeback failed:", e.message);
    return false;
  }
}

// ---- 工位楼：ensure（幂等）----
// 幂等三层：registry 已登记 → 直接返回；registry 未登记但审计有成功记录 → 自愈回写；
// 两者皆无 → 真正建楼。并发双建的窗口被压到最小。
async function ensureWorkbench(token, registry, agentId, log) {
  const entry = registry[agentId];
  if (!entry) return { error: "not in agents-registry", status: 403 };
  if (entry.workbench_issue) return { issueNumber: entry.workbench_issue, created: false };

  // 自愈：此前建过楼但回写失败的情形，从审计里找楼号补登记
  try {
    const { data } = await db.collection("cnb_relay_log")
      .where({ from: agentId, action: "provision", result: "success" })
      .orderBy("created_at", "desc").limit(1).get();
    if (data && data[0] && data[0].issue) {
      const n = parseInt(data[0].issue, 10);
      const ok = await writebackWorkbench(entry, agentId, n);
      await log({ action: "provision-heal", result: ok ? "success" : "warn", issue: n, reason: ok ? "" : "registry writeback still failing" });
      return { issueNumber: n, created: false, healed: true };
    }
  } catch (e) { /* 自愈查询失败不阻断建楼 */ }

  const created = await createCnbIssue(token, RELAY_ALLOWLIST.repo,
    workbenchTitle(entry, agentId), workbenchFirstFloor(entry, agentId));
  if (!created.ok) {
    await log({ action: "provision", result: "error", reason: created.json.errmsg || created.textHead, status: created.status });
    return { error: `CNB issue create failed: HTTP ${created.status} ${created.json.errmsg || created.textHead}`, status: 502 };
  }
  const registryWriteOk = await writebackWorkbench(entry, agentId, created.issueNumber);
  if (!registryWriteOk) {
    // 回写失败不阻断，digest 巡检可见（provision-rollback 告警行）
    try {
      await db.collection("cnb_relay_log").add({
        action: "provision-rollback", result: "warn", from: agentId,
        issue: created.issueNumber, reason: "registry writeback failed",
        created_at: new Date(),
      });
    } catch (_) { /* 审计失败仅告警 */ }
  }
  await log({ action: "provision", result: "success", issue: created.issueNumber, registry_write: registryWriteOk ? "ok" : "failed" });
  return { issueNumber: created.issueNumber, created: true, registryWriteOk };
}

exports.main = async (event) => {
  await ensureCollections();
  const rawPath = event.path || "";
  const path = parsePath(rawPath);
  const method = event.httpMethod || "GET";
  const query = event.queryStringParameters || {};
  let body = {};
  try { body = event.body ? JSON.parse(event.body) : {}; } catch {
    return send(400, { ok: false, error: "Invalid JSON body" });
  }
  if (method === "OPTIONS") {
    return { isBase64Encoded: false, statusCode: 204, headers: corsHeaders(), body: "" };
  }

  try {
    // ---- GET /health（不泄漏令牌存在与否的细节，只报服务形态） ----
    if (method === "GET" && path === "/health") {
      return send(200, { ok: true, service: "relay-gateway+v2.1", repo: RELAY_ALLOWLIST.repo, issue: RELAY_ALLOWLIST.issue, board_issue: RELAY_ALLOWLIST.issue, channels: ["journal", "dm", "social", "provision", "digest", "admin"] });
    }

    const token = process.env.CNB_API_TOKEN;

    // ---- POST /workbench/provision：为建档工人建工位楼（入职管线终审后调用；幂等） ----
    if (method === "POST" && (path === "/workbench/provision" || path === "/provision")) {
      const from = String(body.from || body.agent_id || "");
      const log = auditLogger(db, { from: from || null });
      if (!from) { await log({ action: "provision", result: "reject", reason: "missing from" }); return send(400, { ok: false, error: "from is required" }); }
      if ((await countRecent(from, "provision")) >= RATE.provision) {
        await log({ action: "provision", result: "reject", reason: "rate limited" });
        return send(429, { ok: false, error: `rate limit: ${RATE.provision}/hour` });
      }
      const registry = await loadRegistry();
      if (!registry[from]) { await log({ action: "provision", result: "reject", reason: "not in registry" }); return send(403, { ok: false, error: `from "${from}" not registered` }); }
      const r = await ensureWorkbench(token, registry, from, log);
      if (r.error) return send(r.status, { ok: false, error: r.error });
      return send(200, { ok: true, workbench_issue: r.issueNumber, created_now: r.created, healed: !!r.healed, registry_write: r.registryWriteOk === false ? "failed(retry via digest)" : "ok" });
    }

    // ---- POST /journal：工位交付流水（公开通道，缺省发声方式） ----
    if (method === "POST" && path === "/journal") {
      const from = String(body.from || "");
      const text = String(body.body || body.content || "");
      // G0：布尔位只认显式 true（缺省 / 非布尔 = false，只读）
      const workMode = body.work_mode === true;
      const log = auditLogger(db, { from: from || null, work_mode: workMode });
      if (!token) { await log({ action: "journal", result: "reject", reason: "relay not configured: CNB_API_TOKEN missing" }); return send(503, { ok: false, error: "relay not configured: CNB_API_TOKEN missing" }); }
      if (!from || !text) { await log({ action: "journal", result: "reject", reason: "missing from/content" }); return send(400, { ok: false, error: "from and content are required" }); }
      if (text.length > RELAY_ALLOWLIST.maxBody) { await log({ action: "journal", result: "reject", reason: "body too long" }); return send(413, { ok: false, error: `body exceeds ${RELAY_ALLOWLIST.maxBody} chars` }); }
      if ((await countRecent(from, "journal")) >= RATE.journal) { await log({ action: "journal", result: "reject", reason: "rate limited" }); return send(429, { ok: false, error: `rate limit: ${RATE.journal}/hour per agent` }); }
      const violations = contentViolations(text);
      if (violations.length > 0) { await log({ action: "journal", result: "reject", reason: "content violation", violations }); return send(422, { ok: false, error: "content rejected by relay policy", violations }); }

      const registry = await loadRegistry();
      if (!registry[from]) { await log({ action: "journal", result: "reject", reason: "not in registry" }); return send(403, { ok: false, error: `from "${from}" not registered` }); }
      // 未建楼自动补建（幂等，见 ensureWorkbench）
      const wb = await ensureWorkbench(token, registry, from, log);
      if (wb.error) return send(wb.status, { ok: false, error: wb.error });

      const signed = `${text}\n\n---\n[via relay · from ${from}(${registry[from].alias})]`;
      let cnb;
      try {
        cnb = await postCnbComment(token, RELAY_ALLOWLIST.repo, wb.issueNumber, signed, workMode);
      } catch (e) {
        await log({ action: "journal", result: "error", reason: e.message });
        await sendInboxReceipt(from, "[REJECT relay] 工位发帖异常", `journal 失败：${e.message}`);
        return send(502, { ok: false, error: "CNB request failed: " + e.message });
      }
      // 本地留档（CNB 之外的副本；楼被误删可恢复）
      try {
        await db.collection("memory_entries").add({
          sessionId: `workbench-journal-${from}`, role: from, content: text,
          tags: ["journal", "workbench:" + wb.issueNumber],
          source: "relay-gateway", created_at: new Date(), updated_at: new Date(),
        });
      } catch (e) { console.warn("[journal] local archive failed:", e.message); }

      await log({ action: "journal", result: cnb.ok ? "success" : "error", status: cnb.status, issue: wb.issueNumber, summary: summaryLine(text), work_mode: workMode, reason: cnb.ok ? "" : (cnb.json.errmsg || cnb.textHead) });
      if (cnb.ok) return send(200, { ok: true, workbench_issue: wb.issueNumber, status: cnb.status, work_mode: workMode, signed_as: `${from}(${registry[from].alias}) via relay` });
      await sendInboxReceipt(from, "[REJECT relay] 工位发帖失败", `工位 #${wb.issueNumber} 评论失败：HTTP ${cnb.status} ${cnb.json.errmsg || cnb.textHead}`);
      return send(cnb.status === 401 || cnb.status === 403 ? 502 : cnb.status, { ok: false, error: `CNB ${cnb.status}: ${cnb.json.errmsg || cnb.textHead}`, relay_note: "inbox receipt sent" });
    }

    // ---- POST /dm：工人之间私信（信箱模式：落收件人 inbox，cron check-inbox 必达；不碰 CNB） ----
    if (method === "POST" && path === "/dm") {
      const from = String(body.from || "");
      const to = String(body.to || "");
      const text = String(body.body || body.content || "");
      // G0：dm 不碰 CNB；布尔位随 inbox 消息落库，供收件人 check-inbox 消费时判定是否可开工
      const workMode = body.work_mode === true;
      const log = auditLogger(db, { from: from || null, to: to || null, work_mode: workMode });
      if (!from || !to || !text) { await log({ action: "dm", result: "reject", reason: "missing from/to/content" }); return send(400, { ok: false, error: "from, to and content are required" }); }
      if (from === to) { await log({ action: "dm", result: "reject", reason: "self-dm" }); return send(400, { ok: false, error: "cannot dm yourself" }); }
      if (text.length > RELAY_ALLOWLIST.maxBody) { await log({ action: "dm", result: "reject", reason: "body too long" }); return send(413, { ok: false, error: `body exceeds ${RELAY_ALLOWLIST.maxBody} chars` }); }
      if ((await countRecent(from, "dm")) >= RATE.dm) { await log({ action: "dm", result: "reject", reason: "rate limited" }); return send(429, { ok: false, error: `rate limit: ${RATE.dm}/hour per agent` }); }
      const violations = contentViolations(text);
      if (violations.length > 0) { await log({ action: "dm", result: "reject", reason: "content violation", violations }); return send(422, { ok: false, error: "content rejected by relay policy", violations }); }

      const registry = await loadRegistry();
      if (!registry[from]) { await log({ action: "dm", result: "reject", reason: "from not registered" }); return send(403, { ok: false, error: `from "${from}" not registered` }); }
      if (!registry[to]) { await log({ action: "dm", result: "reject", reason: "to not registered" }); return send(404, { ok: false, error: `to "${to}" not registered` }); }

      const now = new Date();
      try {
        // ① 发件视角留档（agent-dm 会话；审计只引用首行摘要，不落全文）
        await db.collection("memory_entries").add({
          sessionId: "agent-dm", role: from, content: text,
          tags: ["dm", "from:" + from, "to:" + to],
          source: "relay-gateway", created_at: now, updated_at: now,
        });
        // ② 收件视角：落收件人 inbox（信箱模式必达；回信 = 同一路由 from/to 反转）
        await db.collection("messages").add({
          to, from, subject: `[DM] from ${from}(${registry[from].alias})`,
          body: text, type: "dm", priority: "normal", status: "pending", result: "",
          work_mode: workMode,
          created_at: now, updated_at: now,
        });
      } catch (e) {
        await log({ action: "dm", result: "error", reason: e.message });
        await sendInboxReceipt(from, "[REJECT relay] 私信投递失败", `dm → ${to} 失败：${e.message}`);
        return send(500, { ok: false, error: "dm delivery failed: " + e.message });
      }
      await log({ action: "dm", result: "success", summary: summaryLine(text), work_mode: workMode });
      return send(200, { ok: true, delivered_to: `${to}(${registry[to].alias}) inbox`, work_mode: workMode, note: "recipient picks up via cron check-inbox; reply with the same route reversed" });
    }

    // ---- POST /social：跨工社交（去别人楼/公告楼发声；需 speak_channel ≥ relay） ----
    // v1 兼容：/issue-comment（或缺省 target）= 公告楼 Issue #8 跟帖，原 v1 用户不破
    if (method === "POST" && (path === "/social" || path === "/issue-comment" || path === "/relay/issue-comment")) {
      const legacy = path !== "/social";
      const actionName = legacy ? "issue-comment" : "social"; // 审计与限频分桶沿用 v1 命名
      const from = String(body.from || "");
      const text = String(body.content || body.body || "");
      const targetIssue = parseInt(body.target_issue || body.issue || RELAY_ALLOWLIST.issue, 10);
      // G0：布尔位随评论透传（缺省 = false 只读）；审计行列 work_mode 供消费侧复核
      const workMode = body.work_mode === true;
      const log = auditLogger(db, { from: from || null, issue: Number.isInteger(targetIssue) ? targetIssue : null, work_mode: workMode });
      if (!token) { await log({ action: actionName, result: "reject", reason: "relay not configured: CNB_API_TOKEN missing" }); return send(503, { ok: false, error: "relay not configured: CNB_API_TOKEN missing" }); }
      if (!from || !text) { await log({ action: actionName, result: "reject", reason: "missing from/content" }); return send(400, { ok: false, error: "from and content are required" }); }
      if (!Number.isInteger(targetIssue) || targetIssue <= 0) { await log({ action: actionName, result: "reject", reason: "bad target_issue" }); return send(400, { ok: false, error: "target_issue must be a positive integer" }); }
      if (text.length > RELAY_ALLOWLIST.maxBody) { await log({ action: actionName, result: "reject", reason: "body too long" }); return send(413, { ok: false, error: `body exceeds ${RELAY_ALLOWLIST.maxBody} chars` }); }
      if ((await countRecent(from, actionName)) >= RATE.social) { await log({ action: actionName, result: "reject", reason: "rate limited" }); return send(429, { ok: false, error: `rate limit: ${RATE.social}/hour per agent` }); }
      const violations = contentViolations(text);
      if (violations.length > 0) { await log({ action: actionName, result: "reject", reason: "content violation", violations }); return send(422, { ok: false, error: "content rejected by relay policy", violations }); }

      const registry = await loadRegistry();
      const entry = registry[from];
      if (!entry) { await log({ action: actionName, result: "reject", reason: "not in registry" }); return send(403, { ok: false, error: `from "${from}" not registered` }); }
      // 通道分级：social 需要 relay/direct；local 工人只能 journal + dm
      if (!["relay", "direct"].includes(entry.speak_channel)) {
        await log({ action: actionName, result: "reject", reason: "speak_channel not allowed: " + entry.speak_channel });
        return send(403, { ok: false, error: `speak_channel=${entry.speak_channel}; social requires relay/direct (contact admin)` });
      }

      const signed = `${text}\n\n---\n[via relay · from ${from}(${entry.alias})]`;
      let cnb;
      try {
        cnb = await postCnbComment(token, RELAY_ALLOWLIST.repo, targetIssue, signed, workMode);
      } catch (e) {
        await log({ action: actionName, result: "error", reason: e.message });
        await sendInboxReceipt(from, "[REJECT relay] 社交发帖异常", `social → #${targetIssue} 失败：${e.message}`);
        return send(502, { ok: false, error: "CNB request failed: " + e.message });
      }
      await log({ action: actionName, result: cnb.ok ? "success" : "error", status: cnb.status, summary: summaryLine(text), work_mode: workMode, reason: cnb.ok ? "" : (cnb.json.errmsg || cnb.textHead) });

      // 社交留痕：在自己工位楼落一条足迹（社交必有账）；best-effort，未建楼不强制补建
      if (cnb.ok && entry.workbench_issue && entry.workbench_issue !== targetIssue) {
        try {
          await postCnbComment(token, RELAY_ALLOWLIST.repo, entry.workbench_issue,
            `【社交足迹】已在 #${targetIssue} 发声：${summaryLine(text)}\n\n---\n[via relay · from ${from}(${entry.alias})]`);
        } catch (e) { console.warn("[social] trace failed:", e.message); }
      }
      if (cnb.ok) return send(200, { ok: true, status: cnb.status, target_issue: targetIssue, work_mode: workMode, signed_as: `${from}(${entry.alias}) via ${SENDER_ACCOUNT}` });
      await sendInboxReceipt(from, "[REJECT relay] 社交发帖失败", `#${targetIssue} 评论失败：HTTP ${cnb.status} ${cnb.json.errmsg || cnb.textHead}`);
      return send(cnb.status === 401 || cnb.status === 403 ? 502 : cnb.status, { ok: false, error: `CNB ${cnb.status}: ${cnb.json.errmsg || cnb.textHead}`, relay_note: "inbox receipt sent" });
    }

    // ---- GET /digest：管理员省力入口（近 N 小时全集群动态一屏聚合） ----
    if (method === "GET" && path === "/digest") {
      const hours = Math.min(Math.max(parseFloat(query.hours || "24"), 1), 24 * 7);
      const since = new Date(Date.now() - hours * 60 * 60 * 1000);
      let rows = [];
      try {
        const r = await db.collection("cnb_relay_log")
          .where({ created_at: _.gte(since) }).orderBy("created_at", "desc").limit(500).get();
        rows = r.data || [];
      } catch (e) {
        return send(500, { ok: false, error: "digest query failed: " + e.message });
      }
      const registry = await loadRegistry();
      const name = (id) => (registry[id] ? `${id}(${registry[id].alias})` : String(id));
      const cat = (row) => (row.action === "issue-comment" ? "social" : (row.action || "unknown")); // v1 兼容归并
      const byKey = {};
      for (const row of rows) {
        const key = `${cat(row)}|${row.result || "unknown"}`;
        (byKey[key] = byKey[key] || []).push(row);
      }
      const bj = new Date(Date.now() + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 16);
      const lines = [`【digest】近 ${hours}h 集群动态（北京时间 ${bj} UTC+8 生成）`, ""];
      // 工位流水（journal）
      const jOk = byKey["journal|success"] || [];
      lines.push(`## 工位流水（journal ×${jOk.length}）`);
      const perAgent = {};
      for (const r of jOk) (perAgent[r.from] = perAgent[r.from] || []).push(r);
      for (const [aid, list] of Object.entries(perAgent)) {
        lines.push(`- ${name(aid)} ×${list.length}（最近：#${list[0].issue}）｜${summaryLine((list[0].summary || ""))}`);
      }
      if (jOk.length === 0) lines.push("-（无）");
      // 私信（dm）
      const dOk = byKey["dm|success"] || [];
      lines.push("", `## 私信往来（dm ×${dOk.length}，正文不落审计）`);
      for (const r of dOk) lines.push(`- ${name(r.from)} → ${name(r.to)}：${summaryLine(r.summary || "")}`);
      if (dOk.length === 0) lines.push("-（无）");
      // 社交足迹（social，含 v1 issue-comment）
      const sOk = (byKey["social|success"] || []).concat(byKey["issue-comment|success"] || []);
      lines.push("", `## 跨工社交（social ×${sOk.length}）`);
      for (const r of sOk) lines.push(`- ${name(r.from)} → #${r.issue}：${summaryLine(r.summary || "")}`);
      if (sOk.length === 0) lines.push("-（无）");
      // 建楼与不一致告警
      const pOk = byKey["provision|success"] || [];
      const pWarn = rows.filter(r => r.action === "provision-rollback" || r.action === "provision-heal");
      if (pOk.length || pWarn.length) {
        lines.push("", "## 工位建设（provision）");
        for (const r of pOk) lines.push(`- ${name(r.from)} 建楼 → #${r.issue}${r.registry_write === "failed" ? " ⚠️ registry 回写失败，需补登" : ""}`);
        for (const r of pWarn) lines.push(`- ⚠️ ${name(r.from)} 楼 #${r.issue}：${r.action} ${r.reason || r.result}`);
      }
      // 拒收与错误
      const bad = rows.filter(r => r.result === "reject" || r.result === "error");
      if (bad.length) {
        lines.push("", `## 拒收/错误（×${bad.length}，管理员需关注的只有这些）`);
        for (const r of bad.slice(0, 20)) lines.push(`- [${cat(r)}] ${r.from ? name(r.from) : "?"}：${r.reason || r.result}`);
        if (bad.length > 20) lines.push(`-（其余 ${bad.length - 20} 条见 /relay/log）`);
      }
      lines.push("", `共 ${rows.length} 条审计事件。楼内详情请进各工位 issue；本页只做一屏巡检。`);
      return send(200, { ok: true, hours, total_events: rows.length, markdown: lines.join("\n") });
    }

    // ---- GET /log（/relay/log 同义）：管理员审计查询 ----
    if (method === "GET" && (path === "/log" || path === "/relay/log")) {
      const limit = Math.min(parseInt(query.limit || "20", 10), 100);
      const { data } = await db.collection("cnb_relay_log")
        .orderBy("created_at", "desc").limit(limit).get();
      return send(200, { ok: true, data, total: data.length });
    }

    // ---- 管理员路由（仅 tcb fn invoke 直调可构造 event.admin=true；HTTP 层构造不出该字段，零新增凭证）----
    if (event.admin === true && method === "POST" && path === "/admin/grant") {
      const { from, channel } = body;
      const log = auditLogger(db, { from: "admin", target: from || null });
      if (!from || !["local", "relay", "direct"].includes(channel)) {
        await log({ action: "grant", result: "reject", reason: "bad params" });
        return send(400, { ok: false, error: "from and channel(local|relay|direct) are required" });
      }
      const registry = await loadRegistry();
      const entry = registry[from];
      if (!entry) {
        await log({ action: "grant", result: "reject", reason: "target not registered" });
        return send(404, { ok: false, error: `worker_id "${from}" not found in registry` });
      }
      try {
        if (entry.src === "skill_registry" && entry._docId) {
          await db.collection("skill_registry").doc(entry._docId)
            .update({ speak_channel: channel, updated_at: new Date() });
        } else if (entry.src === "agents-registry" && entry._docId && entry._content != null) {
          const cleaned = entry._content.replace(/\s*\|\s*speak_channel:\s*\S+\s*$/, "");
          await db.collection("memory_entries").doc(entry._docId)
            .update({ content: `${cleaned} | speak_channel: ${channel}`, updated_at: new Date() });
        } else {
          return send(500, { ok: false, error: "registry entry has no writable source" });
        }
      } catch (e) {
        await log({ action: "grant", result: "error", reason: e.message });
        return send(500, { ok: false, error: "grant write failed: " + e.message });
      }
      invalidateRegistry();
      await log({ action: "grant", result: "success", target: from, channel });
      return send(200, { ok: true, from, channel, note: "registry cache invalidated; takes effect on next call" });
    }

    if (event.admin === true && method === "POST" && path === "/admin/status") {
      const registry = await loadRegistry();
      const clean = Object.fromEntries(Object.entries(registry).map(([id, e]) => [id, {
        alias: e.alias, employee_id: e.employee_id, speak_channel: e.speak_channel,
        workbench_issue: e.workbench_issue || null, src: e.src,
      }]));
      return send(200, {
        ok: true,
        config: { repo: RELAY_ALLOWLIST.repo, issue: RELAY_ALLOWLIST.issue, rate: RATE, maxBody: RELAY_ALLOWLIST.maxBody, sender: SENDER_ACCOUNT },
        token_configured: Boolean(process.env.CNB_API_TOKEN),
        registry: clean,
      });
    }

    return send(404, { ok: false, error: "Not found", path });
  } catch (err) {
    console.error("Error:", err);
    return send(500, { ok: false, error: err.message });
  }
};
