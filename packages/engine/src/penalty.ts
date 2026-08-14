/**
 * 惩罚系统（FR-3.6）：15 种效果、结算方式一/二、数字加重升级表
 * 效果编码（与 data/cards.json 一致）：
 *   limit:element|number|symbol（摸牌上限-1，永久）
 *   beaker:-1（容量-1，永久）  ph:x1.5（G-01，默认立即乘）  ph:+1.5（立即加）
 *   no-market（禁止进市场，永久）  number:+1（数字+1，永久）  draw2（一次性摸2，G-02）
 *   heavy（数字加重，永久）  metal-only / number-only（3 轮）
 *   no-pink（禁方式二） pink-only（禁方式一）  skill-cd:+3
 */

import type { Card } from "./types";
import type { Player, PenaltyInstance } from "./player";

export const PENALTY_HEAVY_UPGRADE: Record<number, number> = {
  0.2: 0.3,
  0.3: 0.4,
  0.4: 0.45,
};

/** 将惩罚牌应用到一个玩家（一次性/立即效果在此执行；持续效果入 penalties 列表）
 *  返回创建的惩罚记录（一次性/立即效果返回 null） */
export function applyPenalty(player: Player, card: Card): PenaltyInstance | null {
  const effect = card.effect ?? "";
  const id = card.instanceId;

  switch (effect) {
    case "ph:+1.5":
      // 立即 +1.5（受 pH×1.5 持续倍率影响）
      player.ph += player.phGain(1.5);
      break;
    case "beaker:-1":
      // 降级烧杯：容量 -1；若 pH 已 ≥ 新容量立即淘汰（G-03 已确认，由 game 检查）
      player.beakerCapacity = Math.max(1, player.beakerCapacity - 1);
      break;
    case "draw2": {
      // 已确认：「摸两张」= 再摸两张惩罚牌（由 game.applyPink 处理）
      break;
    }
    case "skill-cd:+3":
      // 持续生效：技能冷却轮数 +3（由 game.activateCooldown 读取）
      break;
  }

  // 持续效果（永久 / 限期）记录到玩家
  if (card.duration === "permanent" || card.duration === "rounds") {
    const rec: PenaltyInstance = {
      id,
      defId: card.defId,
      name: card.name,
      effect,
      duration: card.duration === "rounds" ? "rounds" : "permanent",
      roundsLeft: card.duration === "rounds" ? card.rounds ?? 3 : null,
      acquiredRound: 0, // 由 game 填充
    };
    player.addPenalty(rec);
    return rec;
  }
  return null;
}

/** 结算方式一：本轮全部元素牌 pH 累加（含数字加重升级，D-12/D-14） */
export function settlementPh1(player: Player, elementCardsOnBoard: Card[]): number {
  let total = 0;
  for (const c of elementCardsOnBoard) {
    total += player.upgradePh(c.ph);
  }
  return round2(total);
}

/** 浮点 pH 保留 2 位 */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
