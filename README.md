# Worker Dashboard — OpenClaw 工人集群看板

多 Agent（OpenClaw 工人集群）协作系统前端看板。老板（CEO）通过看板向 AI 工人派活、群聊、
编排工作流、处理告警、配置智能派活策略与自动化规则。

- 线上地址：https://mochi-d7givmyljc62b4c53-1440181407.tcloudbaseapp.com/
- 后端：CloudBase 云函数 `worker-dashboard`（`?action=xxx`，写操作需 `X-API-Secret`）
- 编排引擎：CloudRun `worker-orchestrator`（LLM 任务拆解 / 编排 / 自动化规则）

## 技术栈

React 18 + TypeScript + TDesign + Zustand(+immer) + TanStack Query + axios + Vite 6

## 快速开始

```bash
npm ci
npm run dev        # 本地开发（/orchestrator-api 代理到云托管）
npm run build      # 类型检查 + 产出 dist/（含 sourcemap）
```

## CI/CD

`.cnb.yml`：`main` 分支 push → 构建 → `tcb hosting deploy` 部署到 CloudBase 静态托管
（环境 `mochi-d7givmyljc62b4c53`）。部署凭证通过 CNB Secret 仓库
CNB Secret 仓库（`<secret-repo>`）imports 注入流水线，不落代码库。

## 目录结构

```
src/
  pages/        8 个页面（dashboard/chat/tasks/workflows/workers/brainstorm/alerts/admin）
  components/
    business/   业务组件（派活/编排/自动化规则/智能化策略/头脑风暴/工作流面板…）
    ui/         基础展示组件
    layout/     布局（侧边栏/顶栏）
  services/     API 层（api-client 防腐层适配云函数响应 / orchestrator / automation / brainstorm）
  stores/       Zustand 状态（app / settings / task / automation）
  hooks/        SSE 聊天流 / 看板数据 / 工人列表 / 主题
types/          全局类型定义
config/         平台地址配置（platform.json）
```

## 设计基准

多 Agent 协作体系设计手册见 `cnbll/clawhong-skill/openclaw-multi-agent`（三桶消息路由 /
智能派活评分 / 故障自愈 / 工作流引擎 / 工人自治分级 green-yellow-red）。
