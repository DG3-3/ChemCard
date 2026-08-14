# ChemCard

**Chemophlage 化学卡牌游戏 · 数字版** —— 本地热座策略卡牌桌游，全 TypeScript + Vue 3。

一期：核心对局 + 化学式引擎 + 惩罚 + 市场 + 投票 + 存档；二期：技能系统、组队模式、自动整理手牌、CI/CD。三期规划：AI 三档难度、在线联机、桌面打包（Tauri）。

## 快速开始

```bash
npm install          # 安装依赖（npm workspaces monorepo）
npm run dev          # 启动开发服务器（Vite），浏览器打开 http://localhost:5173
npm run test         # 引擎单元测试（Vitest，67 用例）
npm run typecheck    # 全仓类型检查
npm run build        # 生产构建（apps/web/dist）
npm run build:data   # 重新生成卡牌数据与化合物索引（一般无需执行）
```

CI（GitHub Actions，`.github/workflows/ci.yml`）：typecheck · 单元测试 · 数据产物一致性 · 生产构建。

## 技术栈与架构

| 层 | 选型 |
|---|---|
| 同构核心引擎 | `packages/engine` — 纯 TypeScript、零 DOM 依赖，浏览器与 Node 通用 |
| 前端 | `apps/web` — Vue 3 + Vite + Pinia（本地热座） |
| 联机服务（三期规划） | `packages/server` — Node + WebSocket（目前仅骨架） |

**架构要点**：核心引擎与表现层/网络层解耦（`GameHost` 适配器，见 `packages/engine/src/protocol.ts`）。
本地模式引擎直跑在浏览器内；未来联机时同一引擎上 Node 服务端，前端仅切换连接地址，UI 零改动。

```
ChemCard/
  packages/engine/    同构核心引擎（cards/decks/formula/compounds/game/penalty/market/vote/save/skill…）
  packages/server/    联机服务骨架（三期）
  apps/web/           Vue 3 前端（菜单/设置/对局界面/投票/结算/技能弹窗）
  data/               cards.json（232 张牌）· merged_reactions.csv（24,633 条反应）· compounds.index.json（构建产物）
  scripts/            build-cards.ts · build-compound-index.ts（数据构建）
  docs/               SRS.md（需求基线）· DECISIONS.md（规则裁定）· class.md（架构类图）
```

## 游戏规则速览

- **目标**：避免 pH 累计到烧杯容量（初始 4）而被淘汰。**首个被淘汰者即为败者，本局无胜者**（DECISIONS D-03）。
- **回合**：进市场（可选）→ 发动技能（可选）→ 出牌 1 张（必选）→ 补牌至 元素5/数字3/符号2。
- **化学式**：按书写顺序摆放元素与数字牌（`Cu₂(OH)₂CO₃` → `Cu O H C` + 数字 `2 5 2`，数字按顺序对应元素、可先打完元素再补数字，D-19）；同元素只打一次；化合物合法性 = 能否被真实化合物前缀覆盖（基于 24,633 条反应构建的索引）；`=` 之后产物侧出现左侧没有的元素种类即判定不可能守恒并触发投票（D-28）。
- **轮结束**：A 有人打不出合法牌（结算：记 pH 或吃粉牌）；B 有人凑成完整方程式（两侧化合物精确匹配且元素种类一致）。
- **结算**：方式一记本轮场上全部元素牌 pH；方式二弃一张+补一张+摸一张惩罚牌执行。
- **市场**：借牌 + 背面抵押，3 轮内归还（同元素牌或抵用市场牌），逾期借牌 pH 记入烧杯。
- **质疑投票**：任意时刻可对场上化学式发起全员投票，超半数判「不合理」则被质疑者吃粉牌；系统判不合法同样落场+投票（D-20）。
- **技能（默认关，可在创建对局开启）**：看牌重排（2 轮冷却）、pH×10 当数字、看牌抽/弃、O/I/N/K 混用、禁市场、禁化学式（其余 3 轮冷却）；冷却按发动者完成自己的回合递减，受「技能CD+三轮」惩罚 +3（DECISIONS D-29）。
- **组队模式（创建对局开启）**：相邻 2 人一队共用一个烧杯；队轮 = 队内成员各完成一次出牌，限期惩罚/归还期限/技能冷却按队轮计；队杯 pH 达容量即整队淘汰（DECISIONS D-30；队友代还借牌暂缓）。
- **自动整理手牌**：默认开启（元素按 pH 升序→数字→符号），手牌标题可点击切换并持久化。

## 开发约定

- 引擎改动必须补 Vitest 单测（`npm run test` 保持全绿）。
- 规则二义先按默认实现并记入 `docs/DECISIONS.md`，待确认项标「待确认」。
- 数据产物（`data/cards.json`、`data/compounds.index.json`）由脚本生成，勿手改；改动数据源后跑 `npm run build:data`。

## 文档

- [需求规格说明书（SRS）](docs/SRS.md)
- [规则裁定记录（DECISIONS）](docs/DECISIONS.md)
- [架构类图](docs/class.md)

## 路线图

- ✅ 一期：核心对局、化学式/方程式校验、惩罚、市场、投票、存档
- ✅ 二期：技能系统、组队模式、自动整理手牌、CI/CD
- 🔜 三期：AI 三档难度 · 在线联机（复用同构引擎）· 桌面打包（Tauri）
