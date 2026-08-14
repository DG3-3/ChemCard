/** 玩家状态：手牌、pH、烧杯容量、惩罚、市场债务 */

import type { Card, CardType } from "./types";

export interface PenaltyInstance {
  /** 惩罚实例 id（用于移除） */
  id: string;
  /** 惩罚牌定义 id */
  defId: string;
  name: string;
  /** 效果编码（与 cards.json effect 一致） */
  effect: string;
  duration: "permanent" | "once" | "rounds";
  /** 限期惩罚：剩余轮数（按持有者回合/队轮递减） */
  roundsLeft: number | null;
  /** 取得时轮数（诊断用） */
  acquiredRound: number;
}

export class Player {
  readonly id: number;
  name: string;
  hand: Card[] = [];
  ph = 0;
  beakerCapacity: number;
  penalties: PenaltyInstance[] = [];
  /** 借来的市场牌（持有的元素牌之一） */
  borrowedCard: Card | null = null;
  /** 借牌来源槽位 */
  borrowSlotIndex: number | null = null;
  /** 归还期限所在轮（含该轮）；逾期判定见 game.ts */
  borrowDeadlineRound: number | null = null;

  constructor(id: number, name: string, beakerCapacity: number) {
    this.id = id;
    this.name = name;
    this.beakerCapacity = beakerCapacity;
  }

  // ---- 手牌 ----
  cardsOfType(type: CardType): Card[] {
    return this.hand.filter((c) => c.type === type);
  }
  hasCard(instanceId: string): boolean {
    return this.hand.some((c) => c.instanceId === instanceId);
  }
  removeCard(instanceId: string): Card | null {
    const idx = this.hand.findIndex((c) => c.instanceId === instanceId);
    if (idx < 0) return null;
    return this.hand.splice(idx, 1)[0]!;
  }
  addCard(card: Card): void {
    this.hand.push(card);
  }

  /** 手牌摸牌基准（5/3/2，受 limit:* 惩罚 -1，D-08） */
  handLimit(type: CardType): number {
    const base = type === "element" ? 5 : type === "number" ? 3 : 2;
    let limit = base;
    if (this.hasPenalty("limit:element") && type === "element") limit--;
    if (this.hasPenalty("limit:number") && type === "number") limit--;
    if (this.hasPenalty("limit:symbol") && type === "symbol") limit--;
    return limit;
  }

  // ---- 惩罚 ----
  hasPenalty(effect: string): boolean {
    return this.penalties.some((p) => p.effect === effect);
  }
  addPenalty(p: PenaltyInstance): void {
    this.penalties.push(p);
  }
  /** 移除指定 id 的限期惩罚（到期） */
  removePenalty(id: string): void {
    this.penalties = this.penalties.filter((p) => p.id !== id);
  }
  /** 递减限期惩罚轮数，到期移除；返回是否仍有生效的限期惩罚 */
  tickLimitedPenalties(): void {
    for (const p of [...this.penalties]) {
      if (p.duration === "rounds" && p.roundsLeft !== null) {
        p.roundsLeft--;
        if (p.roundsLeft <= 0) this.removePenalty(p.id);
      }
    }
  }

  // ---- 结算约束（FR-3.6.1/3.6.2） ----
  get canChooseMethod1(): boolean {
    return !this.hasPenalty("pink-only"); // 只摸惩罚：只能方式二
  }
  get canChooseMethod2(): boolean {
    return !this.hasPenalty("no-pink"); // 不摸惩罚：只能方式一
  }

  /** pH 升级表（D-14）：数字加重 */
  upgradePh(ph: number): number {
    if (!this.hasPenalty("heavy")) return ph;
    if (ph === 0.2) return 0.3;
    if (ph === 0.3) return 0.4;
    if (ph === 0.4) return 0.45;
    return ph; // 0.1 / 0.5 不变
  }

  /** 数字绝对值+1（D-06） */
  numberAdjust(value: number): number {
    return this.hasPenalty("number:+1") ? value + 1 : value;
  }
}
