/**
 * 技能系统（FR-3.8，默认关闭）：6 种技能 + 冷却机制。
 *
 * 冷却（FR-3.8.3）：
 * - 技能只能在发动者自己的回合（turn-start / play）发动。
 * - 冷却按「发动者自己的轮次数」递减：每完成一个完整回合 -1（个人模式按全局轮，组队按队轮）。
 * - 受「技能CD+三轮」惩罚者，发动时冷却轮数 +3。
 *
 * 技能独占（D-32）：一局中每个技能至多分配给一名玩家，每名玩家至多一个技能；
 * 未分配的技能不可使用。分配在开黑/设置阶段完成（config.skillAssignments）。
 *
 * 六种技能（issue：#2 修订）：
 * 1) 看牌重排（2 轮）：出牌阶段查看**任意牌堆**顶 3 张并任意调换顺序。
 * 2) pH×10 当数字（3 轮）：出牌阶段将某元素牌 pH×10 作为数字打出（0.2→2、0.3→3、0.4→4、0.5→5）；
 *    选择 H（pH=0.1）时视为跳过本回合出牌。
 * 3) 看牌抽/弃（3 轮）：出牌阶段指定一人查看其 3 张元素或 2 张数字；抽取一张给自己并给其一张
 *    同类牌，或弃其一张牌。
 * 4) O/I/N/K 混用（3 轮）：出牌阶段 O、I、N、K 四种元素可互相替代。
 * 5) 禁市场（3 轮）：他人出牌阶段禁止**某人**进入市场一轮。
 * 6) 禁化学式（3 轮）：他人出牌阶段禁止某人打出**某一化学式**，并给出一个替代方案
 *    （仅建议性质，被禁者不可打被禁化学式）。
 */

import type { Card } from "./types";

export type SkillId =
  | "peek-reorder"
  | "ph10-number"
  | "peek-draw"
  | "mix-ink"
  | "no-market"
  | "no-chemistry";

export interface SkillDef {
  id: SkillId;
  name: string;
  desc: string;
  /** 基础冷却轮数 */
  cooldownRounds: number;
  /** 需要选择牌堆（peek-reorder） */
  needsDeck: boolean;
  /** 需要选择目标玩家（peek-draw / no-market / no-chemistry） */
  needsTarget: boolean;
}

export const SKILLS: SkillDef[] = [
  {
    id: "peek-reorder",
    name: "看牌重排",
    desc: "查看任意牌堆顶 3 张并任意调换顺序（2 轮冷却）",
    cooldownRounds: 2,
    needsDeck: true,
    needsTarget: false,
  },
  {
    id: "ph10-number",
    name: "pH×10 当数字",
    desc: "将某元素牌 pH×10 作为数字打出（0.2→2、0.3→3、0.4→4、0.5→5）；选择 H 视为跳过本回合出牌（3 轮冷却）",
    cooldownRounds: 3,
    needsDeck: false,
    needsTarget: false,
  },
  {
    id: "peek-draw",
    name: "看牌抽/弃",
    desc: "指定一人查看其 3 张元素或 2 张数字；抽取一张给自己并给其一张同类牌，或弃其一张牌（3 轮冷却）",
    cooldownRounds: 3,
    needsDeck: false,
    needsTarget: true,
  },
  {
    id: "mix-ink",
    name: "O/I/N/K 混用",
    desc: "本回合 O、I、N、K 四种元素可互相替代打出（3 轮冷却）",
    cooldownRounds: 3,
    needsDeck: false,
    needsTarget: false,
  },
  {
    id: "no-market",
    name: "禁市场",
    desc: "禁止某人进入市场一轮（3 轮冷却）",
    cooldownRounds: 3,
    needsDeck: false,
    needsTarget: true,
  },
  {
    id: "no-chemistry",
    name: "禁化学式",
    desc: "禁止某人打出某一化学式，并给出替代方案（建议性质）（3 轮冷却）",
    cooldownRounds: 3,
    needsDeck: false,
    needsTarget: true,
  },
];

export function skillById(id: SkillId): SkillDef {
  return SKILLS.find((s) => s.id === id)!;
}

/** O/I/N/K 混用技能的可替换元素集合 */
export const MIXABLE_ELEMENTS = new Set(["O", "I", "N", "K"]);

/** pH×10 当数字：值 = pH×10（H 0.1 除外——选择 H 视为跳过本回合出牌） */
export function ph10Value(card: Card): number {
  return Math.round((card.ph ?? 0) * 10);
}

/** 元素牌可当作数字打出（pH×10）的前提：非 H 且值 ≥1（H 走跳过流程） */
export function isPh10NumberCard(card: Card): boolean {
  return card.type === "element" && card.element !== "H" && ph10Value(card) >= 1;
}

/** 元素牌可触发「pH×10」技能的跳过出牌流程（当前仅 H，pH=0.1） */
export function isPh10SkipCard(card: Card): boolean {
  return card.type === "element" && card.element === "H";
}
