# ChemCard

**Chemophlage 化学卡牌游戏 · 数字版** —— 本地热座策略卡牌桌游（全 TypeScript + Vue 3）。

## 快速开始

```bash
npm install
npm run dev        # 浏览器打开 http://localhost:5173
```

常用命令：

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动开发服务器 |
| `npm run test` | 引擎单元测试（Vitest） |
| `npm run typecheck` | 全仓类型检查 |
| `npm run build` | 生产构建 |
| `npm run build:data` | 重建卡牌数据/化合物索引（一般无需执行） |
| `npm run tauri:dev` / `tauri:build` | 桌面版开发 / 打包 |

## 桌面版（Tauri）

- Linux 安装：`src-tauri/target/release/bundle/deb/ChemCard_*.deb`，`sudo dpkg -i`（依赖 `libwebkit2gtk-4.1-0`）
- Windows：GitHub **Release 页面**下载安装包（打 `v*` tag 自动构建，workflow 见 `.github/workflows/release.yml`）
- 图标源：`assets/images/tuji.ico`

## 架构

| 层 | 选型 |
|---|---|
| 同构核心引擎 | `packages/engine` — 纯 TS、零 DOM 依赖，浏览器与 Node 通用（本地直跑，未来原样上联机服务端） |
| 前端 | `apps/web` — Vue 3 + Vite + Pinia（本地热座） |
| 联机服务（三期） | `packages/server` — 骨架占位 |

UI 与引擎通过 `GameHost` 适配器解耦（`packages/engine/src/protocol.ts`），未来联机仅切换连接地址，UI 零改动。

```
packages/engine/  引擎（cards/formula/game/penalty/market/vote/save/skill…）
packages/server/  联机骨架（三期）
apps/web/         Vue 3 前端
data/             cards.json(232张) · merged_reactions.csv(24,633条) · compounds.index.json(构建产物)
scripts/          数据构建脚本
docs/             SRS.md(需求基线) · DECISIONS.md(规则裁定) · class.md(架构类图)
```

## 游戏规则速览

- **目标**：避免 pH 累计到烧杯容量（初始 4）被淘汰。**首个被淘汰者即败者，本局无胜者**（D-03）。
- **回合**：进市场(可选) → 技能(可选) → 出牌 1 张 → 补牌至 元素5/数字3/符号2。
- **化学式**：首牌必须元素，之后顺序自由；合法性 = 存在数字分配使元素+数字组成真实化合物（前缀覆盖可继续、精确匹配可封口，D-51）；`=` 后产物侧出现新元素种类即判不可能守恒并投票（D-28）。
- **轮结束**：A 打不出合法牌（结算）；B 凑成完整方程式。
- **结算**：方式一记全场元素牌 pH；方式二弃1+补1+吃粉牌。
- **市场**：借牌 + 背面抵押，3 轮内归还（同元素/抵用牌），逾期 pH 入烧杯。
- **质疑投票**：可对场上化学式全员投票，过半判「不合理」则被质疑者吃粉；系统判不合法同样落场+投票（D-20）。
- **技能**（对局中可开启）：看牌重排、pH×10 当数字、看牌抽/弃、O/I/N/K 混用、禁市场（反应式）、禁化学式。
- **组队**：每队 1–4 人共用一个烧杯，队轮计冷却/期限，整队淘汰（队友代还暂缓）。
- **存档**：自动 1 + 手动 ≤3；投票时限可调。

## 开发约定

- 引擎改动必须补 Vitest 单测并保持全绿。
- 规则二义先按默认实现并记入 `docs/DECISIONS.md`。
- `data/*.json` 为脚本产物，勿手改。

## 文档

[需求规格说明书（SRS）](docs/SRS.md) · [规则裁定记录（DECISIONS）](docs/DECISIONS.md) · [架构类图](docs/class.md)

## 路线图

- ✅ 一期：核心对局、化学式校验、惩罚、市场、投票、存档
- ✅ 二期：技能、组队、自动整理手牌、CI/CD
- 🔜 三期：AI 三档难度 · 在线联机 · 桌面打包（Tauri）✅ 已先行
