/**
 * 技能系统（FR-3.8，二期，默认关闭）：6 种技能 + 冷却机制。
 *
 * 冷却（FR-3.8.3 默认解释，待确认）：
 * - 技能只能在发动者自己的回合（turn-start / play）发动。
 * - 冷却按「发动者自己的轮次数」递减：每完成一个完整回合 -1（个人模式按全局轮，组队按队轮）。
 * - 受「技能CD+三轮」惩罚者，发动时冷却轮数 +3。
 * - 「他人出牌阶段按完整轮数冷却」的区分暂按全局轮统一处理（见 DECISIONS D-29）。
 *
 * 六种技能默认解释（D-30，待确认）：
 * 1) 看牌重排（2 轮）：查看元素牌堆顶 3 张，选 1 张放回顶部，其余放回底部。
 * 2) pH×10 当数字（3 轮）：本回合可将一张元素牌当作数字打出（值 = 其 pH×10，取整）。
 * 3) 看牌抽/弃（3 轮）：查看元素牌堆顶 1 张，选择抽入手中或弃入弃牌堆。
 * 4) O/I/N/K 混用（3 轮）：本回合 O、I、N、K 四种元素可互相替代打出。
 * 5) 禁市场（3 轮）：本轮其他玩家不能进入市场。
 * 6) 禁化学式（3 轮）：本轮其他玩家不能打出元素牌。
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
  /** peek 类：发动后需要第二段操作（skillResolve） */
  needsTarget: boolean;
}

export const SKILLS: SkillDef[] = [
  {
    id: "peek-reorder",
    name: "看牌重排",
    desc: "查看元素牌堆顶 3 张，选择一张放回顶部，其余放回底部",
    cooldownRounds: 2,
    needsTarget: true,
  },
  {
    id: "ph10-number",
    name: "pH×10 当数字",
    desc: "本回合可将一张元素牌当作数字打出（值 = pH×10）",
    cooldownRounds: 3,
    needsTarget: false,
  },
  {
    id: "peek-draw",
    name: "看牌抽/弃",
    desc: "查看元素牌堆顶 1 张，抽入手中或弃入弃牌堆",
    cooldownRounds: 3,
    needsTarget: true,
  },
  {
    id: "mix-ink",
    name: "O/I/N/K 混用",
    desc: "本回合 O、I、N、K 四种元素可互相替代打出",
    cooldownRounds: 3,
    needsTarget: false,
  },
  {
    id: "no-market",
    name: "禁市场",
    desc: "本轮其他玩家不能进入市场",
    cooldownRounds: 3,
    needsTarget: false,
  },
  {
    id: "no-chemistry",
    name: "禁化学式",
    desc: "本轮其他玩家不能打出元素牌",
    cooldownRounds: 3,
    needsTarget: false,
  },
];

export function skillById(id: SkillId): SkillDef {
  return SKILLS.find((s) => s.id === id)!;
}

/** O/I/N/K 混用技能的可替换元素集合 */
export const MIXABLE_ELEMENTS = new Set(["O", "I", "N", "K"]);

/** pH×10 当数字：值 = pH×10 取整（H 0.1 → 1，O 0.2 → 2，N 0.3 → 3，I/K 0.4 → 4） */
export function ph10Value(card: Card): number {
  return Math.round((card.ph ?? 0) * 10);
}

/** 元素牌可当作数字打出（pH×10）的前提 */
export function isPh10NumberCard(card: Card): boolean {
  return card.type === "element" && ph10Value(card) >= 1;
}
