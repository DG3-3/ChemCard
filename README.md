# ChemCard

**Chemophlage 化学卡牌游戏 · 数字版** —— 本地热座策略卡牌桌游，全 TypeScript + Vue 3。

## 快速开始

```bash
npm install          # 安装依赖（npm workspaces monorepo）
npm run dev          # 启动开发服务器（Vite），浏览器打开 http://localhost:5173
npm run test         # 引擎单元测试（Vitest）
npm run typecheck    # 全仓类型检查
npm run build        # 生产构建（apps/web/dist）
npm run build:data   # 重新生成卡牌数据与化合物索引（一般无需执行）
```

## 技术栈与架构

| 层 | 选型 |
|---|---|
| 同构核心引擎 | `packages/engine` — 纯 TypeScript、零 DOM 依赖，浏览器与 Node 通用 |
| 前端 | `apps/web` — Vue 3 + Vite + Pinia（本地热座） |
| 联机服务（二期） | `packages/server` — Node + WebSocket（本期仅骨架） |

**架构要点**：核心引擎与表现层/网络层解耦（`GameHost` 适配器，见 `packages/engine/src/protocol.ts`）。
本地模式引擎直跑在浏览器内；未来联机时同一引擎上 Node 服务端，前端仅切换连接地址，UI 零改动。

```
ChemCard/
  packages/engine/    同构核心引擎（cards/decks/formula/compounds/game/penalty/market/vote/save…）
  packages/server/    联机服务骨架（二期）
  apps/web/           Vue 3 前端（菜单/设置/对局界面/投票/结算弹窗）
  data/               cards.json（232 张牌）· merged_reactions.csv（24,633 条反应）· compounds.index.json（构建产物）
  scripts/            build-cards.ts · build-compound-index.ts（数据构建）
  docs/               SRS.md（需求基线）· DECISIONS.md（规则裁定）· class.md（架构类图）
```

## 游戏规则速览

- **目标**：避免 pH 累计到烧杯容量（初始 4）而被淘汰。**首个被淘汰者即为败者，本局无胜者**（DECISIONS D-03）。
- **回合**：进市场（可选）→ 出牌 1 张（必选）→ 补牌至 元素5/数字3/符号2。
- **化学式**：按书写顺序摆放元素与数字牌（`Cu₂(OH)₂CO₃` → `Cu O H C` + 数字 `2 5 2`，数字按顺序对应元素、可先打完元素再补数字）；同元素只打一次；化合物合法性 = 能否被真实化合物前缀覆盖（基于 24,633 条反应构建的索引）。
- **轮结束**：A 有人打不出合法牌（结算：记 pH 或吃粉牌）；B 有人凑成完整方程式。
- **结算**：方式一记本轮场上全部元素牌 pH；方式二弃一张+补一张+摸一张惩罚牌执行。
- **市场**：借牌 + 背面抵押，3 轮内归还（同元素牌或抵用市场牌），逾期借牌 pH 记入烧杯。
- **质疑投票**：任意时刻可对场上化学式发起全员投票，超半数判「不合理」则被质疑者吃粉牌。
- 技能 / 组队 / AI / 联机 / 桌面打包为二期目标。

## 文档

- [需求规格说明书（SRS）](docs/SRS.md)
- [规则裁定记录（DECISIONS）](docs/DECISIONS.md)
- [架构类图](docs/class.md)

## 二期路线

自动整理手牌 · 技能系统（6 种）· 组队模式（一队一杯、按队算轮）· AI 三档难度 · 在线联机（复用同构引擎）· 桌面打包（Tauri）。
