/**
 * build-cards.ts — 生成 data/cards.json（卡牌唯一数据源）
 * 数据来源：SRS 第 8 章卡表（原《卡牌统计数据.xlsx》转录）
 * 运行：npm run build:data
 * 注意：generatedAt 仅在文件首次生成时写入当前时间，之后保留旧值 → 重建产物与仓库一致（CI 校验）。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(root, "data/cards.json");

// ---------------------------------------------------------------------------
// 类型定义（与引擎 packages/engine/src/cards.ts 对齐）
// ---------------------------------------------------------------------------
type CardType = "beaker" | "element" | "symbol" | "number" | "penalty";
type Duration = "permanent" | "once" | "rounds";

interface CardDef {
  id: string;
  type: CardType;
  name: string;
  count: number;
  /** 元素牌：pH */
  ph?: number;
  /** 元素牌特殊效果：null / MKT(抵用市场) / NM:x,y(仅非金属,可替代) / M:x,y(仅金属,可替代) */
  special?: string | null;
  /** 符号牌：+ / = */
  symbol?: "+" | "=";
  /** 数字牌：牌面值 */
  value?: number;
  /** 数字牌：特殊4 可替代值 */
  alias?: number[];
  /** 惩罚牌效果编码 */
  effect?: string;
  /** 惩罚牌时长 */
  duration?: Duration;
  /** 限期惩罚轮数（rounds） */
  rounds?: number;
}

// ---------------------------------------------------------------------------
// 元素牌明细（SRS 8.2，52 种，共 122 张）
// 特殊编码：—→null；抵用市场→MKT；仅非金属，Fe→NM:Fe；仅金属，O→M:O
// ---------------------------------------------------------------------------
const ELEMENT_ROWS: Array<[name: string, count: number, ph: number, special: string | null]> = [
  ["O", 10, 0.2, null],
  ["O-抵用市场", 10, 0.2, "MKT"],
  ["C", 5, 0.2, null],
  ["C-仅非金属，Fe", 2, 0.2, "NM:Fe"],
  ["C-仅非金属，Al或Mg", 2, 0.2, "NM:Al,Mg"],
  ["C-仅非金属，Ca或Ba", 3, 0.2, "NM:Ca,Ba"],
  ["H", 10, 0.1, null],
  ["H-抵用市场", 7, 0.1, "MKT"],
  ["N", 2, 0.3, null],
  ["N-仅非金属，K", 1, 0.3, "NM:K"],
  ["N-仅非金属，Ca或Ba", 1, 0.3, "NM:Ca,Ba"],
  ["N-仅非金属，Fe", 2, 0.3, "NM:Fe"],
  ["N-抵用市场", 2, 0.3, "MKT"],
  ["S", 3, 0.3, null],
  ["S-仅非金属，K或Li", 2, 0.3, "NM:K,Li"],
  ["S-抵用市场", 2, 0.3, "MKT"],
  ["Cl", 1, 0.2, null],
  ["Cl-仅非金属，Fe", 2, 0.2, "NM:Fe"],
  ["Cl-仅非金属，Ca或Ba", 4, 0.2, "NM:Ca,Ba"],
  ["Cl-抵用市场", 1, 0.2, "MKT"],
  ["Si", 3, 0.3, null],
  ["Fe", 1, 0.3, null],
  ["Fe-仅金属，O", 3, 0.3, "M:O"],
  ["Mg", 1, 0.4, null],
  ["Mg-仅金属，O", 1, 0.4, "M:O"],
  ["Mn", 1, 0.3, null],
  ["Mn-仅金属，O", 1, 0.3, "M:O"],
  ["Ag", 1, 0.3, null],
  ["Ag-仅金属，O", 1, 0.3, "M:O"],
  ["Al", 1, 0.3, null],
  ["Al-仅金属，O", 1, 0.3, "M:O"],
  ["K", 1, 0.4, null],
  ["K-仅金属，H或C", 1, 0.4, "M:H,C"],
  ["K-仅金属，O", 1, 0.4, "M:O"],
  ["Ca", 2, 0.4, null],
  ["Ca-仅金属，H或Cl", 1, 0.4, "M:H,Cl"],
  ["Ca-仅金属，O", 1, 0.4, "M:O"],
  ["I", 2, 0.4, null],
  ["Hg", 1, 0.3, null],
  ["Hg-仅金属，H或C", 1, 0.3, "M:H,C"],
  ["Hg-仅金属，O", 1, 0.3, "M:O"],
  ["P", 3, 0.5, null],
  ["F", 3, 0.3, null],
  ["Br", 3, 0.3, null],
  ["Cu", 1, 0.4, null],
  ["Cu-仅金属，O", 2, 0.4, "M:O"],
  ["Na", 1, 0.4, null],
  ["Na-仅金属，O", 2, 0.4, "M:O"],
  ["Na-仅金属，Si或P", 1, 0.4, "M:Si,P"],
  ["Ba", 5, 0.3, null],
  ["Zn", 1, 0.4, null],
  ["Zn-仅金属，O或H", 1, 0.4, "M:O,H"],
];

// ---------------------------------------------------------------------------
// 符号 / 数字 / 惩罚 / 烧杯
// ---------------------------------------------------------------------------
const SYMBOL_ROWS: Array<[symbol: "+" | "=", count: number]> = [
  ["+", 15],
  ["=", 15],
];

const NUMBER_ROWS: Array<[value: number, count: number, alias?: number[]]> = [
  [5, 2],
  [4, 6],
  [4, 6, [2, 3]], // 特殊4：手牌数字全≥4 时可当 2/3
  [3, 15],
  [2, 15],
];

// 惩罚效果编码（与引擎 penalty.ts 对应）
// limit:element/number/symbol=对应手牌摸牌上限-1；beaker:-1；ph:x1.5；ph:+1.5；
// no-market；number:+1；draw2；heavy；metal-only；number-only；no-pink；pink-only；skill-cd:+3
const PENALTY_ROWS: Array<
  [name: string, count: number, effect: string, duration: Duration, rounds?: number]
> = [
  ["数字上限-1", 2, "limit:number", "permanent"],
  ["元素上限-1", 2, "limit:element", "permanent"],
  ["降级烧杯", 2, "beaker:-1", "permanent"],
  ["pH×1.5", 2, "ph:x1.5", "permanent"],
  ["不进入市场", 2, "no-market", "permanent"],
  ["数字绝对值+1", 3, "number:+1", "permanent"],
  ["摸两张", 1, "draw2", "once"],
  ["数字加重", 2, "heavy", "permanent"],
  ["只出金属", 2, "metal-only", "rounds", 3],
  ["符号上限-1", 2, "limit:symbol", "permanent"],
  ["只出数字", 2, "number-only", "rounds", 3],
  ["不摸惩罚", 1, "no-pink", "permanent"],
  ["只摸惩罚", 1, "pink-only", "permanent"],
  ["pH+1.5", 2, "ph:+1.5", "permanent"],
  ["技能CD+三轮", 2, "skill-cd:+3", "permanent"],
];

// ---------------------------------------------------------------------------
// 组装
// ---------------------------------------------------------------------------
const cards: CardDef[] = [
  { id: "B01", type: "beaker", name: "烧杯", count: 8 },
  ...ELEMENT_ROWS.map(([name, count, ph, special], i) => ({
    id: `E${String(i + 1).padStart(2, "0")}`,
    type: "element" as const,
    name,
    count,
    ph,
    special,
  })),
  ...SYMBOL_ROWS.map(([symbol, count]) => ({
    id: `SYM${symbol}`,
    type: "symbol" as const,
    name: symbol === "+" ? "加号" : "等号",
    count,
    symbol,
  })),
  ...NUMBER_ROWS.map(([value, count, alias], i) => ({
    id: alias ? `N${value}S` : `N${value}`,
    type: "number" as const,
    name: alias ? `特殊${value}` : String(value),
    count,
    value,
    ...(alias ? { alias } : {}),
  })),
  ...PENALTY_ROWS.map(([name, count, effect, duration, rounds], i) => ({
    id: `P${String(i + 1).padStart(2, "0")}`,
    type: "penalty" as const,
    name,
    count,
    effect,
    duration,
    ...(rounds ? { rounds } : {}),
  })),
];

// ---------------------------------------------------------------------------
// 校验（NFR-4.8）
// ---------------------------------------------------------------------------
const EXPECT = { beaker: 8, element: 122, symbol: 30, number: 44, penalty: 28, total: 232 };
const byType: Record<string, number> = {};
for (const c of cards) byType[c.type] = (byType[c.type] ?? 0) + c.count;
const total = Object.values(byType).reduce((a, b) => a + b, 0);

const errors: string[] = [];
for (const [t, n] of Object.entries(EXPECT)) {
  if (t !== "total" && byType[t] !== n) errors.push(`类型 ${t}: 期望 ${n} 实际 ${byType[t]}`);
}
if (total !== EXPECT.total) errors.push(`总计: 期望 ${EXPECT.total} 实际 ${total}`);
const ids = new Set(cards.map((c) => c.id));
if (ids.size !== cards.length) errors.push("存在重复 ID");
for (const c of cards) {
  if (!c.name) errors.push(`${c.id} 缺 name`);
  if (c.type === "element" && typeof c.ph !== "number") errors.push(`${c.id} 缺 ph`);
  if (c.type === "number" && typeof c.value !== "number") errors.push(`${c.id} 缺 value`);
  if (c.type === "penalty" && !c.effect) errors.push(`${c.id} 缺 effect`);
  if (c.type === "symbol" && !c.symbol) errors.push(`${c.id} 缺 symbol`);
  if (c.type === "element" && c.special && !/^(MKT|NM:[\w,]+|M:[\w,]+)$/.test(c.special)) {
    errors.push(`${c.id} special 编码非法: ${c.special}`);
  }
}
if (errors.length) {
  console.error("卡表校验失败：");
  for (const e of errors) console.error("  -", e);
  process.exit(1);
}

// 保留既有 generatedAt，保证重建产物与仓库一致（issue：#6 CI 数据产物一致性）
let generatedAt = new Date().toISOString();
if (existsSync(OUT)) {
  try {
    const prev = JSON.parse(readFileSync(OUT, "utf8")) as { generatedAt?: string };
    if (prev.generatedAt) generatedAt = prev.generatedAt;
  } catch {
    /* 损坏则重新生成 */
  }
}

const out = {
  version: 1,
  generatedAt,
  summary: { ...byType, total },
  cards,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`✓ data/cards.json 已生成（${total} 张：`, Object.entries(byType).map(([k, v]) => `${k}=${v}`).join(", "), "）");
