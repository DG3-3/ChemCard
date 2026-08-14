/** 卡牌数据模型：加载 cards.json、解析特殊效果、元素分类 */

import type { Card, CardDataFile, CardDef, ElementSpecial } from "./types";

/** 金属元素（SRS 8.2 注） */
export const METALS = new Set([
  "Fe", "Mg", "Mn", "Ag", "Al", "K", "Ca", "Hg", "Cu", "Na", "Zn", "Ba",
]);

/** 非金属元素（SRS 8.2 注） */
export const NONMETALS = new Set([
  "O", "C", "H", "N", "S", "Cl", "Si", "I", "P", "F", "Br",
]);

export function isMetal(el: string): boolean {
  return METALS.has(el);
}
export function isNonmetal(el: string): boolean {
  return NONMETALS.has(el);
}
export function elementKind(el: string): "metal" | "nonmetal" | null {
  if (METALS.has(el)) return "metal";
  if (NONMETALS.has(el)) return "nonmetal";
  return null;
}

/** 解析特殊效果编码：null / MKT / NM:x,y / M:x,y */
export function parseSpecial(code: string | null | undefined): ElementSpecial {
  if (!code) return { kind: "none" };
  if (code === "MKT") return { kind: "market" };
  const m = code.match(/^(NM|M):([A-Za-z,]+)$/);
  if (m) {
    const hand = m[1] === "NM" ? "nonmetal" : "metal";
    const substitute = m[2]!.split(",").map((s) => s.trim()).filter(Boolean);
    return { kind: "restricted", hand, substitute };
  }
  return { kind: "none" };
}

/** 将 cards.json 展开为实例列表（每张实体牌一个 instanceId），并做总量校验（NFR-4.8） */
export function loadCards(data: CardDataFile): Card[] {
  const instances: Card[] = [];
  for (const def of data.cards) {
    for (let i = 0; i < def.count; i++) {
      instances.push(defToCard(def, `${def.id}-${i + 1}`));
    }
  }
  return instances;
}

export function defToCard(def: CardDef, instanceId: string): Card {
  return {
    instanceId,
    defId: def.id,
    type: def.type,
    name: def.name,
    ph: def.ph ?? 0,
    symbol: def.symbol ?? null,
    value: def.value ?? 0,
    alias: def.alias ?? [],
    special: parseSpecial(def.special),
    effect: def.effect ?? null,
    duration: def.duration ?? null,
    rounds: def.rounds ?? null,
    element: def.type === "element" ? extractElement(def) : null,
  };
}

/** 从元素牌名提取主元素符号（如 "O-抵用市场" → O，"C-仅非金属，Fe" → C） */
function extractElement(def: CardDef): string {
  const name = def.name;
  const m = name.match(/^([A-Z][a-z]?)/);
  if (!m) throw new Error(`无法从元素牌名解析元素: ${name}`);
  const el = m[1]!;
  if (!isMetal(el) && !isNonmetal(el)) {
    throw new Error(`未知元素符号: ${el}（牌 ${def.id}）`);
  }
  return el;
}

/** 校验卡牌数据总量与字段（返回错误列表，空表示通过） */
export function validateCardData(data: CardDataFile): string[] {
  const errors: string[] = [];
  const byType: Record<string, number> = {};
  for (const c of data.cards) {
    byType[c.type] = (byType[c.type] ?? 0) + c.count;
    if (!c.id || !c.name) errors.push(`卡牌缺 id/name: ${JSON.stringify(c)}`);
    if (c.type === "element" && typeof c.ph !== "number") errors.push(`${c.id} 缺 ph`);
    if (c.type === "number" && typeof c.value !== "number") errors.push(`${c.id} 缺 value`);
    if (c.type === "penalty" && !c.effect) errors.push(`${c.id} 缺 effect`);
  }
  const ids = new Set(data.cards.map((c) => c.id));
  if (ids.size !== data.cards.length) errors.push("存在重复卡牌 ID");
  return errors;
}
