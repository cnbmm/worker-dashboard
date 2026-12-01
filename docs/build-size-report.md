# 构建体积测算报告（B-08 · G12）

> 测算时间：2026-09-10 03:20 · 环境：node v22.23.2 / vite v6.4.3 · 代码基线：v5.2.0（7b82eafa）+ G11 治理文档
> 方法：`npm run build` 全量产物清单（vite 报告的 gzip 为估算值）；**代码零改动**——P-04 网关压缩属管理员配置项（Ask-First）。

## 1. 全量产物基线（20 个文件）

| 产物 | 原始 | gzip |
|---|---|---|
| tdesign JS | 862.32 kB | 242.09 kB |
| chat JS（/chat 页） | 188.28 kB | 61.45 kB |
| data JS（图标等静态数据） | 107.17 kB | 36.77 kB |
| react-vendor JS | 60.49 kB | 20.72 kB |
| index JS（入口+布局） | 39.61 kB | 14.76 kB |
| admin JS | 18.19 kB | 6.65 kB |
| format JS（dayjs 等） | 14.61 kB | 6.08 kB |
| workers JS | 7.21 kB | 3.56 kB |
| workflows JS | 6.26 kB | 2.71 kB |
| dashboard JS | 6.12 kB | 2.23 kB |
| tasks JS | 5.69 kB | 2.55 kB |
| brainstorm JS | 5.62 kB | 2.58 kB |
| orchestrate-dialog JS | 2.72 kB | 1.53 kB |
| alerts JS | 2.48 kB | 1.31 kB |
| dispatch-dialog JS | 1.90 kB | 1.18 kB |
| status-badge JS | 0.68 kB | 0.45 kB |
| clsx JS | 0.42 kB | 0.28 kB |
| tdesign CSS | 515.66 kB | 52.95 kB |
| index CSS | 31.46 kB | 4.03 kB |
| index.html | 0.90 kB | 0.45 kB |
| **合计** | **≈1877.8 kB** | **≈464.3 kB** |

## 2. 首屏关键链（/dashboard 路由首次访问）

index.html + index CSS + tdesign CSS + index/react-vendor/data/tdesign/format/clsx/status-badge/dashboard JS：

- 原始 ≈ **1639.4 kB**；gzip ≈ **380.8 kB**。
- 路由级代码分割已生效：chat（188 kB）、admin（18 kB）等按需加载，不进首屏。
- 最大头是 TDesign 组件库：JS+CSS 合计原始 ≈1378 kB（占全量 73%），gzip ≈295 kB。

## 3. P-04 网关压缩收益测算

前提：当前 CloudBase 网关若未开启压缩，客户端按**原始体积**下载。

| 场景 | 未压缩 | gzip 后 | 收益 |
|---|---|---|---|
| 全量（含所有路由 chunk 的体量池） | ≈1877.8 kB | ≈464.3 kB | **≈1413 kB（-75%）** |
| 首屏关键链（/dashboard） | ≈1639.4 kB | ≈380.8 kB | **≈1258.6 kB（-77%）** |

- 开启方式：CloudBase 静态托管/网关层配置 gzip（或 brotli）——管理员配置项，**代码零改动**。
- brotli 预期：对 TDesign 这类库文本压缩率再提升约 15~20%，总传输有望降至 ≈390 kB。
- 与 P-10 叠加：产物文件名带内容 hash，配 `immutable` 长缓存后，二次访问静态资源 0 下载，压缩收益集中在首访。
- 口径提醒：vite 报告的 gzip 为构建端估算；实际收益以网关开启后浏览器 Network 面板（Content-Encoding/Size 列）为准。

## 4. 代码侧可选项（均属 Ask-First，本轮不做）

1. TDesign 按需引入（babel 插件类方案）——**零新依赖红线**下需先审：P-04 教训即按需引入曾引发问题。
2. `build.rollupOptions.output.manualChunks` 拆分 tdesign JS（把大 chunk 拆成并行下载的小块，不减总量）。
3. 图标数据 chunk（data JS 107 kB）懒加载。
以上任何一项实施前须走 Ask-First 并单独成代。

## 5. 结论

代码侧不动，仅由管理员在网关开启 gzip：**全量 -75%、首屏 -77%** 的传输收益即刻兑现；叠加 P-10 缓存头后二次访问近乎零下载。建议优先级：网关压缩 > 缓存头 > （如仍不够再议）代码侧拆分。
