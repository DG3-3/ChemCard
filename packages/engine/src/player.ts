/** 玩家状态：手牌、pH、烧杯容量、惩罚、市场债务 */

import type { Card, CardType } from "./types";

/** 队伍（game.ts Team 的轻量引用；避免循环 import） */
export interface TeamLike {
  id: number;
  playerIds: number[];
  ph: number;
  beakerCapacity: number;
}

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
  /** 个人 pH（组队模式经 team 代理读写队杯） */
  private _ph = 0;
  /** 个人烧杯容量（组队模式代理队容量） */
  private _beakerCapacity: number;
  /** 组队模式所属队伍（setTeam 注入；null = 尚未设置） */
  private _team: TeamLike | null = null;
  penalties: PenaltyInstance[] = [];
  /** 粉牌历史（问题5）：本局吃到的所有粉牌；active=生效中 / once=一次性已结算 / expired=限期已失效 */
  pinkHistory: Array<{ id: string; defId: string; name: string; effect: string; acquiredRound: number; status: "active" | "once" | "expired" }> = [];
  /** 借来的市场牌（持有的元素牌之一） */
  borrowedCard: Card | null = null;
  /** 借牌来源槽位 */
  borrowSlotIndex: number | null = null;
  /** 归还期限所在轮（含该轮）；逾期判定见 game.ts */
  borrowDeadlineRound: number | null = null;
  /** 组队模式所属队伍 id（个人模式为 -1） */
  teamId = -1;
  /** 技能冷却：skillId → 剩余轮数（0 = 可用） */
  skillCooldowns: Record<string, number> = {};
  /** 本回合激活的技能标记（回合结束自动清除） */
  skillActive: { ph10?: boolean; mix?: boolean } = {};
  /** 已完成的完整回合数（组队「按队算轮」与技能冷却用） */
  turnsCompleted = 0;

  constructor(id: number, name: string, beakerCapacity: number) {
    this.id = id;
    this.name = name;
    this._beakerCapacity = beakerCapacity;
  }

  /** 绑定队伍（组队模式共杯；个人模式每人一队） */
  setTeam(team: TeamLike): void {
    this._team = team;
  }

  /** pH 读写（组队模式代理到队杯） */
  get ph(): number {
    return this._team ? this._team.ph : this._ph;
  }
  set ph(v: number) {
    if (this._team) this._team.ph = v;
    else this._ph = v;
  }

  /** 烧杯容量读写（组队模式代理到队容量） */
  get beakerCapacity(): number {
    return this._team ? this._team.beakerCapacity : this._beakerCapacity;
  }
  set beakerCapacity(v: number) {
    if (this._team) this._team.beakerCapacity = v;
    else this._beakerCapacity = v;
  }

  /** 技能冷却剩余轮数 */
  skillCooldown(skillId: string): number {
    return this.skillCooldowns[skillId] ?? 0;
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
  /** 记录一条粉牌历史（问题5）；status 由调用方决定（once = 一次性/立即效果） */
  addPinkHistory(rec: { id: string; defId: string; name: string; effect: string; acquiredRound: number; status: "active" | "once" | "expired" }): void {
    this.pinkHistory.push(rec);
  }
  /** 标记某条粉牌历史已失效（限期惩罚到期，问题5） */
  expirePinkHistory(id: string): void {
    const r = this.pinkHistory.find((x) => x.id === id);
    if (r) r.status = "expired";
  }
  /** 移除指定 id 的限期惩罚（到期） */
  removePenalty(id: string): void {
    this.penalties = this.penalties.filter((p) => p.id !== id);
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

  /** 数字绝对值+1（D-06，可叠加）：每张该惩罚牌数字 +1（issue：#8） */
  numberAdjust(value: number): number {
    const n = this.penalties.filter((p) => p.effect === "number:+1").length;
    return n > 0 ? value + n : value;
  }

  /** 吃到的 pH 增益（受「pH×1.5」持续倍率影响，已确认：对今后所有 pH 生效） */
  phGain(raw: number): number {
    const mult = this.hasPenalty("ph:x1.5") ? 1.5 : 1;
    return Math.round(raw * mult * 100) / 100;
  }
}
