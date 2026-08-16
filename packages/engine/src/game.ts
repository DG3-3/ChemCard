/**
 * 对局调度器：回合状态机、轮次流转、结算、淘汰终局（FR-3.2 / 3.6 / 3.7 / 3.12）
 *
 * 终局（D-03）：首个玩家 pH ≥ 容量即被淘汰，游戏立即结束，被淘汰者为败者，无胜者。
 * 出牌策略（D-19 默认，待确认）：
 * - 结构违规直接拒绝；化学不合法（前缀无法覆盖）允许落场并触发系统投票（FR-3.5.1）。
 * - 投票判「可继续」→ 该化合物豁免后续化学校验；判「不合理」→ 回滚出牌 + 被质疑者强制结算方式二。
 */

import { CompoundIndex } from "./compounds";
import type { GameConfig } from "./config";
import { validateConfig } from "./config";
import { isMetal, isNonmetal } from "./cards";
import { Deck } from "./decks";
import {
  checkPlay,
  compositionAfter,
  evaluateBoard,
  parseBoard,
  equationConservationBroken,
  type BoardToken,
  type PlayIntent,
} from "./formula";
import { Market } from "./market";
import { applyPenalty, settlementPh1 } from "./penalty";
import { Player, type PenaltyInstance } from "./player";
import { hashSeed, mulberry32, type RNG } from "./rng";
import { createVote, castVote as castVoteFn, tryResolve, type VoteSession, type Verdict, type VoteTrigger } from "./vote";
import { skillById, isPh10NumberCard, isPh10SkipCard, ph10Value, MIXABLE_ELEMENTS, SKILLS, type SkillId } from "./skill";
import { compositionsEqual, parseComposition } from "./formula";
import type { Card, Composition } from "./types";

export type GamePhase = "turn-start" | "play" | "settlement" | "vote" | "liability" | "counter" | "discard" | "game-over";

/** 问题6：limit:* 惩罚的中文名称（提示用） */
function typeLimitName(type: "element" | "number" | "symbol"): string {
  return { element: "元素牌摸牌上限-1", number: "数字牌摸牌上限-1", symbol: "符号牌摸牌上限-1" }[type];
}
/** 牌类型中文名（提示用） */
function cardTypeName(type: "element" | "number" | "symbol"): string {
  return { element: "元素", number: "数字", symbol: "符号" }[type];
}

export interface PlayOption {
  cardId: string;
  kind: "element" | "number" | "symbol";
  element?: string;
  value?: number;
  /** 数字牌显示值（受「数字绝对值+1」修正，issue：#8/问题9）；与原值不同时 UI 标注原值 */
  displayValue?: number;
  symbol?: "+" | "=";
  /** 技能标记（ph10 = pH×10 当数字；mix = O/I/N/K 混用） */
  skill?: string;
}

export interface GameMessage {
  text: string;
  kind: "info" | "error" | "warning";
  time: number;
}

export interface GameDeps {
  cards: Card[];
  compoundIndex: CompoundIndex;
}

export interface Team {
  id: number;
  playerIds: number[];
  ph: number;
  beakerCapacity: number;
}

export interface SkillPending {
  skillId: SkillId;
  peeked: Card[];
  /** peek-reorder：被查看的牌堆类型（任意牌堆顶 3 张） */
  deck?: "element" | "number" | "symbol";
  /** peek-draw：目标玩家与查看类别（3 张元素 / 2 张数字） */
  target?: { playerId: number; category: "element" | "number" };
}

export interface Snapshot {
  phase: GamePhase;
  round: number;
  currentPlayerIdx: number;
  starterIdx: number;
  teamMode: boolean;
  teams: Array<{ id: number; playerIds: number[]; ph: number; beakerCapacity: number }>;
  players: Array<{
    id: number;
    name: string;
    ph: number;
    beakerCapacity: number;
    hand: Card[];
    penalties: PenaltyInstance[];
    pinkHistory: Array<{ id: string; defId: string; name: string; effect: string; acquiredRound: number; status: "active" | "once" | "expired" }>;
    borrowedCardId: string | null;
    borrowDeadlineRound: number | null;
    teamId: number;
    skillCooldowns: Record<string, number>;
    skillActive: { ph10?: boolean; mix?: boolean };
  }>;
  market: Array<{ card: Card | null; replacement: Card | null }>;
  board: BoardToken[];
  parsed: ReturnType<typeof parseBoard>;
  vote: VoteSession | null;
  gameOver: { loserId: number; loserName: string } | null;
  deckCounts: Record<string, number>;
  discardCounts: Record<string, number>;
  skillsEnabled: boolean;
  skillPending: SkillPending | null;
  noChemistry: { round: number; by: number; targetPlayerId: number; banned: Composition; suggestion?: string } | null;
  /** 禁市场（反应式，issue：#2 修订）：有人借牌后待技能持有者决定的询问 */
  marketCounterPending: { borrowerId: number; slotIndex: number; pledgeCardId: string; borrowedCardId: string } | null;
  /** 禁市场询问超时时间戳（tick 超时后借牌自动成立，防卡死） */
  marketCounterDeadline: number | null;
  /** 冒险责任追踪（issue：#4）：最近一次「冒险出牌判可继续」的发起者与牌（清场时清空） */
  riskyPassed: { playerId: number; cardIds: string[] } | null;
  /** 待处理的追究选择（系统投票判不合理且存在更早的冒险牌时，issue：#4） */
  liabilityPending: { targetId: number; riskyPlayerId: number; riskyCardNames: string[]; rollbackCardIds: string[] } | null;
  /** 进入市场反击询问前的阶段（turn-start / play） */
  phaseBeforeCounter: GamePhase;
  /** 待处理的强制弃牌（limit:* 惩罚导致手牌超上限，问题6）；remaining 为同批后续类型 */
  discardPending: {
    playerId: number;
    type: "element" | "number" | "symbol";
    count: number;
    phaseBefore: GamePhase;
    remaining: Array<{ type: "element" | "number" | "symbol"; count: number }>;
  } | null;
}

export class Game {
  readonly config: GameConfig;
  readonly deps: GameDeps;
  readonly players: Player[];
  readonly decks: Record<"element" | "number" | "symbol" | "penalty", Deck>;
  readonly market: Market;
  board: BoardToken[] = [];

  round = 1;
  currentPlayerIdx = 0;
  starterIdx = 0;
  phase: GamePhase = "turn-start";
  vote: VoteSession | null = null;
  gameOver: { loserId: number; loserName: string } | null = null;
  messages: GameMessage[] = [];
  voteSeq = 0;
  phaseBeforeVote: GamePhase = "play";
  /** 组队模式下的队伍（个人模式：每名玩家一队） */
  readonly teams: Team[] = [];
  /** 禁化学式：轮 + 发动者 + 目标玩家 + 被禁化学式（目标不可打该化学式，直到其完成一个回合，issue：#2） */
  noChemistry: { round: number; by: number; targetPlayerId: number; banned: Composition; suggestion?: string } | null = null;
  /** 禁市场（反应式）：有人借牌后待技能持有者决定的询问（issue：#2 修订） */
  /** 禁市场（反应式）待处理询问；marketCounterDeadline = 超时时间戳（tick 自动放行借牌） */
  marketCounterPending: { borrowerId: number; slotIndex: number; pledgeCardId: string; borrowedCardId: string } | null = null;
  /** 禁市场询问超时时间戳（tick 超时后借牌自动成立） */
  marketCounterDeadline: number | null = null;
  /** 冒险责任追踪（issue：#4）：最近一次「冒险出牌判可继续」的发起者与牌（清场时清空） */
  riskyPassed: { playerId: number; cardIds: string[] } | null = null;
  /** 待处理的追究选择（系统投票判不合理且存在更早的冒险牌时，issue：#4） */
  liabilityPending: { targetId: number; riskyPlayerId: number; riskyCardNames: string[]; rollbackCardIds: string[] } | null = null;
  /** 进入市场反击询问前的阶段（turn-start / play） */
  phaseBeforeCounter: GamePhase = "turn-start";
  /** 待处理的强制弃牌（问题6）；为空 = 无待处理 */
  discardPending: {
    playerId: number;
    type: "element" | "number" | "symbol";
    count: number;
    phaseBefore: GamePhase;
    remaining: Array<{ type: "element" | "number" | "symbol"; count: number }>;
  } | null = null;
  /** 待处理的两段式技能（看牌类） */
  skillPending: SkillPending | null = null;

  readonly rng: RNG;

  private listeners: Array<() => void> = [];

  constructor(config: GameConfig, deps: GameDeps, seed?: number) {
    const errors = validateConfig(config);
    if (errors.length) throw new Error(`配置非法: ${errors.join("; ")}`);
    const s = seed ?? config.seed ?? Math.floor(Math.random() * 0xffffffff);
    this.rng = mulberry32(hashSeed(String(s)));
    this.config = { ...config, seed: s };
    this.deps = deps;

    // 按类型分堆
    const byType = (t: "element" | "number" | "symbol" | "penalty") =>
      deps.cards.filter((c) => c.type === t);
    this.decks = {
      element: new Deck("element", byType("element")),
      number: new Deck("number", byType("number")),
      symbol: new Deck("symbol", byType("symbol")),
      penalty: new Deck("penalty", byType("penalty")),
    };

    // 玩家（含座位顺序）
    const names =
      config.playerNames.length >= config.numPlayers
        ? config.playerNames
        : Array.from({ length: config.numPlayers }, (_, i) => config.playerNames[i] ?? `玩家${i + 1}`);
    let order: number[] = Array.from({ length: config.numPlayers }, (_, i) => i);
    if (config.seatOrder === "random") {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
    } else {
      order = config.seatOrder;
    }
    this.players = order.map((seat, i) => new Player(i, names[seat]!, config.beakerCapacity));

    // 组队模式：优先按显式 teams 配置建队（自由组队，issue：#5）；否则相邻 teamSize 人一队（FR-3.9.1）；个人模式每人一队（pH 逻辑统一走队杯）
    if (config.teamMode) {
      let teamId = 0;
      const groupOf =
        config.teams && config.teams.length > 0
          ? config.teams.map((t) => [...t.playerIds])
          : Array.from({ length: Math.ceil(this.players.length / config.teamSize) }, (_, i) =>
              this.players.slice(i * config.teamSize, (i + 1) * config.teamSize).map((p) => p.id),
            );
      for (const playerIds of groupOf) {
        const team: Team = { id: teamId, playerIds, ph: 0, beakerCapacity: config.beakerCapacity };
        this.teams.push(team);
        for (const pid of playerIds) this.players[pid]!.teamId = team.id;
        teamId++;
      }
      for (const p of this.players) p.setTeam(this.teams.find((t) => t.id === p.teamId)!);
    } else {
      for (const p of this.players) {
        const team: Team = { id: p.id, playerIds: [p.id], ph: 0, beakerCapacity: config.beakerCapacity };
        this.teams.push(team);
        p.teamId = p.id;
        p.setTeam(team);
      }
    }

    this.market = Market.create([]);

    // 技能分配（D-32 / issue：#4）：每个技能至多一人、每人至多一个技能；
    // 开启技能且未提供分配时，按座位轮流自动分配（未分配的技能不可用）。
    if (this.config.skillsEnabled) {
      const assignments: Partial<Record<SkillId, number>> = { ...(this.config.skillAssignments ?? {}) };
      const usedSkills = new Set(Object.keys(assignments));
      const usedPlayers = new Set(Object.values(assignments).filter((v): v is number => v !== undefined));
      let skillIdx = 0;
      for (const p of this.players) {
        if (usedPlayers.has(p.id)) continue;
        while (skillIdx < SKILLS.length && usedSkills.has(SKILLS[skillIdx]!.id)) skillIdx++;
        if (skillIdx >= SKILLS.length) break;
        assignments[SKILLS[skillIdx]!.id] = p.id;
        usedSkills.add(SKILLS[skillIdx]!.id);
        usedPlayers.add(p.id);
        skillIdx++;
      }
      this.config.skillAssignments = assignments;
    } else {
      this.config.skillAssignments = this.config.skillAssignments ?? {};
    }
  }

  // ---- 事件 ----
  onChange(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
  private msg(text: string, kind: GameMessage["kind"] = "info"): void {
    this.messages.push({ text, kind, time: Date.now() });
    if (this.messages.length > 200) this.messages.splice(0, this.messages.length - 200);
  }

  // ======================================================================
  // 开局（FR-3.1.3 / 3.2.2）
  // ======================================================================
  start(): void {
    for (const d of Object.values(this.decks)) d.shuffle(this.rng);
    for (const p of this.players) {
      for (let i = 0; i < 5; i++) this.drawToHand(p, "element");
      for (let i = 0; i < 3; i++) this.drawToHand(p, "number");
      for (let i = 0; i < 2; i++) this.drawToHand(p, "symbol");
    }
    const marketCards: Card[] = [];
    for (let i = 0; i < this.players.length; i++) {
      const c = this.decks.element.draw(this.rng);
      if (c) marketCards.push(c);
    }
    this.market.slots = marketCards.map((card) => ({ card, replacement: null }));

    this.starterIdx = 0;
    this.currentPlayerIdx = 0;
    this.round = 1;
    this.phase = "turn-start";
    this.msg(`对局开始：${this.players.map((p) => p.name).join("、")}`, "info");
    this.emit();
  }

  // ======================================================================
  // 回合状态机
  // ======================================================================
  get currentPlayer(): Player {
    return this.players[this.currentPlayerIdx]!;
  }

  // ---- 组队（FR-3.9） ----
  teamOf(p: Player): Team | null {
    return this.teams.find((t) => t.id === p.teamId) ?? null;
  }
  /** 队轮：队内成员已完成回合数的最小值（每队各成员完成一次 → 队轮 +1） */
  teamRound(p: Player): number {
    const t = this.teamOf(p);
    if (!t) return this.round;
    return Math.min(...t.playerIds.map((id) => this.players[id]!.turnsCompleted));
  }
  /** 当前玩家的“轮”基准：组队 = 队轮；个人 = 全局轮（G-04/G-06 按队算轮，FR-3.9.2） */
  roundOf(p: Player): number {
    return this.config.teamMode ? this.teamRound(p) : this.round;
  }
  /** 队伍名（展示用） */
  teamName(t: Team): string {
    return `${t.playerIds.map((id) => this.players[id]!.name).join("、")}（${t.id + 1} 队）`;
  }

  /** tick：处理投票超时（由 UI 定时调用） */
  tick(now = Date.now()): void {
    if (this.phase === "vote" && this.vote) {
      const result = tryResolve(this.vote, now);
      if (result) this.resolveVote(result);
    }
    // 禁市场反应式询问超时：无人响应则借牌自动成立（防止卡死）
    if (this.phase === "counter" && this.marketCounterPending && this.marketCounterDeadline !== null && now > this.marketCounterDeadline) {
      this.marketCounterPending = null;
      this.marketCounterDeadline = null;
      this.phase = this.phaseBeforeCounter === "play" ? "play" : "turn-start";
      this.msg("禁市场询问超时，借牌成立", "info");
      this.emit();
    }
  }

  /** 回合开始：逾期结算检查（FR-3.7.4） */
  checkTurnStart(): void {
    if (this.phase !== "turn-start") return;
    const p = this.currentPlayer;
    if (p.borrowedCard && p.borrowDeadlineRound !== null && this.roundOf(p) > p.borrowDeadlineRound) {
      const borrowed = p.borrowedCard;
      const ph = p.phGain(p.upgradePh(borrowed.ph));
      p.ph += ph;
      this.msg(`市场借牌逾期：${p.name} 的 ${borrowed.name}（pH ${ph}）记入烧杯`, "warning");
      this.clearBorrow(p);
      this.checkElimination();
      this.emit();
    }
  }

  /**
   * 统一清理借贷状态：回收市场抵押（弃掉）、市场补牌、清空玩家借牌字段。
   * 借牌离开手牌的出口：归还（clearBorrow 只清抵押）、逾期、打出、弃牌、强制弃牌。
   */
  private clearBorrow(p: Player): void {
    if (p.borrowSlotIndex !== null) {
      const rep = this.market.clearReplacement(p.borrowSlotIndex);
      if (rep) this.discardCard(rep);
      const nc = this.decks.element.draw(this.rng);
      if (nc) this.market.refill(p.borrowSlotIndex, nc);
    }
    p.borrowedCard = null;
    p.borrowSlotIndex = null;
    p.borrowDeadlineRound = null;
  }

  /** 借牌被打出/弃掉时触发（C2 修复：避免市场瘫痪与逾期重复计 pH） */
  private onBorrowedCardLeft(p: Player, card: Card): void {
    if (p.borrowedCard && card.instanceId === p.borrowedCard.instanceId) {
      this.clearBorrow(p);
      this.msg(`${p.name} 打出了借来的牌，市场借牌关系解除`, "info");
      this.emit();
    }
  }

  // ---- 市场（FR-3.7） ----
  /** 指定玩家能否进入市场（视角切换后可按任意玩家操作，issue：#7） */
  canEnterMarketFor(playerId: number): boolean {
    const p = this.players[playerId];
    if (!p) return false;
    // issue：#6 出牌阶段也可进市场（未出牌前）；市场反击询问中不可借
    if (this.phase === "counter") return false;
    if (this.phase !== "turn-start" && this.phase !== "play") return false;
    if (p.hasPenalty("no-market")) return false; // 惩罚仅作用于持有者本人（吃粉的人）
    if (p.borrowedCard) return false; // 默认：同时至多持有一张借牌
    return this.market.borrowableSlots().length > 0;
  }
  canEnterMarket(): boolean {
    return this.canEnterMarketFor(this.currentPlayer.id);
  }

  /** 指定玩家借牌（视角切换后按任意玩家操作） */
  borrowFor(playerId: number, slotIndex: number, replacementCardId: string): { ok: boolean; reason?: string } {
    const p = this.players[playerId];
    if (!p) return { ok: false, reason: "无效的玩家" };
    if (this.phase === "counter") return { ok: false, reason: "等待禁市场技能确认" };
    if (!this.canEnterMarketFor(playerId)) return { ok: false, reason: "当前不能进入市场" };
    const card = p.removeCard(replacementCardId);
    if (!card) return { ok: false, reason: "手牌中没有该顶替牌" };
    if (card.type === "penalty" || card.type === "beaker") {
      p.addCard(card);
      return { ok: false, reason: "只能用手牌中的元素/数字/符号牌作抵押" };
    }
    const slot = this.market.slots[slotIndex];
    const borrowed = slot?.card;
    if (!borrowed || slot.replacement) {
      p.addCard(card);
      return { ok: false, reason: "该市场槽位不可借" };
    }
    this.market.borrow(slotIndex, card);
    p.borrowedCard = borrowed;
    p.hand.push(borrowed);
    p.borrowSlotIndex = slotIndex;
    p.borrowDeadlineRound = this.roundOf(p) + this.config.marketReturnRounds; // G-04 默认：当轮不计，组队按队轮
    this.msg(`${p.name} 借入市场牌 ${borrowed.name}`, "info");
    this.maybeOfferMarketCounter(p, slotIndex, card.instanceId, borrowed);
    this.emit();
    return { ok: true };
  }
  borrow(slotIndex: number, replacementCardId: string): { ok: boolean; reason?: string } {
    return this.borrowFor(this.currentPlayer.id, slotIndex, replacementCardId);
  }

  /** 禁市场（反应式）：借牌成立后询问技能持有者是否禁止该操作（issue：#2 修订） */
  private maybeOfferMarketCounter(borrower: Player, slotIndex: number, pledgeCardId: string, borrowed: Card): void {
    if (!this.config.skillsEnabled) return;
    const holderId = this.config.skillAssignments?.["no-market"];
    if (holderId === undefined) return; // 技能未分配
    if (holderId === borrower.id) return; // 借牌者即持有者 → 不询问
    const holder = this.players[holderId]!;
    if (holder.skillCooldown("no-market") > 0) return; // 冷却中
    this.phaseBeforeCounter = this.phase;
    this.marketCounterPending = { borrowerId: borrower.id, slotIndex, pledgeCardId, borrowedCardId: borrowed.instanceId };
    this.marketCounterDeadline = Date.now() + this.config.voteTimeoutMs; // 复用投票时限作为询问超时
    this.phase = "counter";
    this.msg(`「禁市场」技能触发：${holder.name} 可发动技能禁止 ${borrower.name} 的借牌`, "warning");
  }

  /**
   * 处理禁市场询问（issue：#2 修订）。
   * @param veto true = 发动技能禁止该借牌（回滚 + 持有者进入冷却）；false = 借牌成立
   */
  resolveMarketCounter(veto: boolean): { ok: boolean; reason?: string } {
    if (this.phase !== "counter" || !this.marketCounterPending) {
      return { ok: false, reason: "当前没有待处理的禁市场询问" };
    }
    const { borrowerId, slotIndex, borrowedCardId } = this.marketCounterPending;
    const holderId = this.config.skillAssignments?.["no-market"];
    const holder = holderId !== undefined ? this.players[holderId]! : null;
    const borrower = this.players[borrowerId]!;
    this.marketCounterPending = null;
    this.marketCounterDeadline = null;
    if (veto && holder) {
      // 回滚借牌：借牌回市场槽位、抵押牌回借牌者手牌、清除借牌字段
      const slot = this.market.slots[slotIndex];
      if (slot && borrower.borrowedCard && borrower.borrowedCard.instanceId === borrowedCardId) {
        slot.card = borrower.borrowedCard;
        if (slot.replacement) {
          borrower.addCard(slot.replacement);
          slot.replacement = null;
        }
        borrower.borrowedCard = null;
        borrower.borrowSlotIndex = null;
        borrower.borrowDeadlineRound = null;
        this.activateCooldown(holder, skillById("no-market").cooldownRounds, "no-market");
        this.msg(`「禁市场」技能生效：${borrower.name} 的借牌被禁止，${holder.name} 进入冷却`, "warning");
      } else {
        this.msg(`「禁市场」技能发动，但借牌已变化`, "warning");
        this.activateCooldown(holder, skillById("no-market").cooldownRounds, "no-market");
      }
    } else {
      this.msg(`禁市场询问被忽略，${borrower.name} 的借牌成立`, "info");
    }
    this.phase = this.phaseBeforeCounter === "play" ? "play" : "turn-start";
    this.emit();
    return { ok: true };
  }

  canReturnBorrowFor(playerId: number): boolean {
    const p = this.players[playerId];
    if (!p) return false;
    // issue：#6 出牌阶段也可归还
    return (this.phase === "turn-start" || this.phase === "play") && p.borrowedCard !== null;
  }
  canReturnBorrow(): boolean {
    return this.canReturnBorrowFor(this.currentPlayer.id);
  }

  returnBorrowFor(playerId: number, cardId: string): { ok: boolean; reason?: string } {
    const p = this.players[playerId];
    if (!p) return { ok: false, reason: "无效的玩家" };
    if (!this.canReturnBorrowFor(playerId)) return { ok: false, reason: "当前没有可归还的借牌" };
    const borrowed = p.borrowedCard!;
    const card = p.removeCard(cardId);
    if (!card) return { ok: false, reason: "手牌中没有该牌" };
    if (card.instanceId === borrowed.instanceId) {
      p.addCard(card);
      return { ok: false, reason: "不能归还原借走的那张牌" };
    }
    const sameElement = card.type === "element" && card.element === borrowed.element;
    const isMarket = card.special.kind === "market";
    if (!sameElement && !isMarket) {
      p.addCard(card);
      return { ok: false, reason: "需归还同元素牌或抵用市场牌" };
    }
    this.discardCard(card);
    // 归还：只清抵押与借牌字段（借走的牌留在手牌，D-23）
    this.clearBorrow(p);
    this.msg(`${p.name} 归还市场借牌`, "info");
    this.emit();
    return { ok: true };
  }
  returnBorrow(cardId: string): { ok: boolean; reason?: string } {
    return this.returnBorrowFor(this.currentPlayer.id, cardId);
  }

  finishTurnStart(): void {
    if (this.phase !== "turn-start") return;
    this.phase = "play";
    this.emit();
  }

  // ---- 出牌（FR-3.3） ----
  private formulaCtx() {
    const idx = this.deps.compoundIndex;
    return {
      maxNumber: this.config.maxNumber,
      hasCover: (c: Composition) => idx.hasCover(c),
      hasExact: (c: Composition) => idx.hasExact(c),
    };
  }

  /** 当前玩家的合法出牌选项（clean：不触发投票） */
  legalPlays(): PlayOption[] {
    return this.allPlayOptions().filter((o) => o.clean).map((o) => ({ ...o, clean: undefined }));
  }

  /** 当前玩家可冒险打出的牌（结构合法但化学不合法 → 将触发系统投票，FR-3.5.1） */
  riskyPlays(): PlayOption[] {
    return this.allPlayOptions().filter((o) => !o.clean).map((o) => ({ ...o, clean: undefined }));
  }

  private allPlayOptions(): Array<PlayOption & { clean: boolean }> {
    if (this.phase !== "play") return [];
    const p = this.currentPlayer;
    const options: Array<PlayOption & { clean: boolean }> = [];
    const seen = new Set<string>();
    const add = (o: PlayOption, clean: boolean) => {
      const key = `${o.cardId}|${o.kind}|${o.element ?? ""}|${o.value ?? ""}|${o.symbol ?? ""}|${o.skill ?? ""}`;
      if (seen.has(key)) return;
      seen.add(key);
      options.push({ ...o, clean });
    };

    const metalOnly = p.hasPenalty("metal-only");
    const numberOnly = p.hasPenalty("number-only");

    for (const card of p.hand) {
      if (card.type === "element") {
        if (numberOnly) continue;
        const candidates: Array<{ element: string; clean: boolean }> = [];
        // 主元素
        {
          const check = this.playCheckNow({ kind: "element", card, element: card.element!, ph: card.ph });
          candidates.push({ element: card.element!, clean: check.ok && !check.vote });
        }
        // 限制牌替代
        if (card.special.kind === "restricted" && this.restrictedEligible(p, card.special.hand)) {
          for (const sub of card.special.substitute) {
            if (metalOnly && !isMetal(sub)) continue;
            const check = this.playCheckNow({ kind: "element", card, element: sub, ph: card.ph });
            candidates.push({ element: sub, clean: check.ok && !check.vote });
          }
        }
        // 技能：O/I/N/K 混用（互相替代）
        if (p.skillActive.mix && card.element && MIXABLE_ELEMENTS.has(card.element)) {
          for (const sub of MIXABLE_ELEMENTS) {
            if (sub === card.element) continue;
            const check = this.playCheckNow({ kind: "element", card, element: sub, ph: card.ph });
            candidates.push({ element: sub, clean: check.ok && !check.vote });
          }
        }
        for (const c of candidates) {
          if (metalOnly && c.element !== card.element && !isMetal(c.element)) continue;
          if (metalOnly && c.element === card.element && !isMetal(card.element)) continue;
          add(
            { cardId: card.instanceId, kind: "element", element: c.element, skill: p.skillActive.mix && c.element !== card.element ? "mix" : undefined },
            c.clean,
          );
        }
        // 技能：pH×10 当数字
        if (p.skillActive.ph10 && isPh10NumberCard(card)) {
          const v = ph10Value(card);
          const check = this.playCheckNow({ kind: "number", card, value: v, effectiveValue: p.numberAdjust(v) });
          add({ cardId: card.instanceId, kind: "number", value: v, displayValue: p.numberAdjust(v), skill: "ph10" }, check.ok && !check.vote);
        }
        // 技能：pH×10 当数字 —— 选择 H（pH=0.1）视为跳过本回合出牌（问题7：
        // 该选项不入 legalPlays，否则会阻塞「无法出牌」结算；UI 单独提供跳过按钮）
      } else if (card.type === "number") {
        const values: number[] = [card.value];
        if (card.alias.length && this.special4Eligible(p)) values.push(...card.alias);
        for (const v of values) {
          const check = this.playCheckNow({ kind: "number", card, value: v, effectiveValue: p.numberAdjust(v) });
          add({ cardId: card.instanceId, kind: "number", value: v, displayValue: p.numberAdjust(v) }, check.ok && !check.vote);
        }
      } else if (card.type === "symbol") {
        if (numberOnly) continue;
        const sym = card.symbol ?? "+";
        const check = this.playCheckNow({ kind: "symbol", card, symbol: sym });
        // issue：#7 符号牌也可冒险（化合物未完成时落场+投票）
        if (check.ok) add({ cardId: card.instanceId, kind: "symbol", symbol: sym }, !check.vote);
      }
    }
    return options;
  }

  private special4Eligible(p: Player): boolean {
    return p.cardsOfType("number").every((c) => c.value >= 4); // D-04：打出前判定
  }

  // ---- 技能（FR-3.8） ----
  /** 被禁化学式是否命中当前化合物的组成（目标玩家不可打被禁化学式，直到其完成一个回合） */
  private noChemistryBlocksPlay(p: Player, comp: Composition): boolean {
    const nc = this.noChemistry;
    if (!nc) return false;
    if (nc.targetPlayerId !== p.id) return false;
    return compositionsEqual(comp, nc.banned);
  }
  /**
   * 指定玩家能否发动技能（含独占分配检查，D-32）。
   * 「禁化学式」为他人出牌阶段生效技能：可在任意玩家回合由持有者发动（issue：#2）；
   * 其余技能仅限发动者自己的回合。
   */
  canUseSkill(skillId: SkillId, casterPlayerId?: number): { ok: boolean; reason?: string } {
    if (!this.config.skillsEnabled) return { ok: false, reason: "技能系统未开启" };
    if (this.phase !== "turn-start" && this.phase !== "play") return { ok: false, reason: "当前不能发动技能" };
    if (this.skillPending) return { ok: false, reason: "请先完成上一步技能操作" };
    if (skillId === "no-market") return { ok: false, reason: "禁市场为反应式技能：有人借入市场牌后自动询问是否发动" };
    const caster = casterPlayerId !== undefined ? this.players[casterPlayerId] : this.currentPlayer;
    if (!caster) return { ok: false, reason: "无效的发动者" };
    if (skillId !== "no-chemistry" && caster.id !== this.currentPlayer.id) {
      return { ok: false, reason: "该技能仅能在自己的回合发动" };
    }
    const assignedTo = this.config.skillAssignments?.[skillId];
    if (assignedTo === undefined) return { ok: false, reason: "该技能本局未分配，不可使用" };
    if (assignedTo !== caster.id) return { ok: false, reason: "该技能已分配给其他玩家" };
    if (caster.skillCooldown(skillId) > 0) return { ok: false, reason: `技能冷却中（剩 ${caster.skillCooldown(skillId)} 轮）` };
    return { ok: true };
  }

  /** 发动技能；peek 类返回 peeked 卡牌列表，随后调用 skillResolve 完成第二段 */
  useSkill(
    skillId: SkillId,
    opts?: {
      deck?: "element" | "number" | "symbol"; // peek-reorder：任意牌堆
      targetPlayerId?: number; // peek-draw / no-chemistry：目标玩家
      category?: "element" | "number"; // peek-draw：查看 3 张元素 / 2 张数字
      bannedFormula?: string; // no-chemistry：被禁化学式（如 CO2）
      suggestion?: string; // no-chemistry：替代方案（建议性质）
      casterPlayerId?: number; // 技能发动者（默认当前回合玩家；no-chemistry 可在他人回合由持有者发动）
    },
  ): { ok: boolean; reason?: string; peeked?: Card[] } {
    const pre = this.canUseSkill(skillId, opts?.casterPlayerId);
    if (!pre.ok) return pre;
    const p = this.currentPlayer; // 出牌玩家
    const caster = opts?.casterPlayerId !== undefined ? this.players[opts.casterPlayerId]! : p; // 技能发动者
    const def = skillById(skillId);
    const validPlayer = (id: number | undefined, allowSelf = false): id is number =>
      id !== undefined && id >= 0 && id < this.players.length && (allowSelf || id !== caster.id);
    switch (skillId) {
      case "peek-reorder": {
        // issue：#2-1 查看任意牌堆顶 3 张
        const deckType = opts?.deck ?? "element";
        if (deckType !== "element" && deckType !== "number" && deckType !== "symbol") {
          return { ok: false, reason: "无效的牌堆类型" };
        }
        const deck = this.decks[deckType];
        const peeked: Card[] = [];
        for (let i = 0; i < 3; i++) {
          const c = deck.draw(this.rng);
          if (!c) break;
          peeked.push(c);
        }
        if (peeked.length === 0) return { ok: false, reason: `${deckType} 牌堆已空` };
        this.skillPending = { skillId, peeked, deck: deckType };
        break;
      }
      case "peek-draw": {
        // issue：#2-3 指定一人查看其 3 张元素 / 2 张数字
        if (!validPlayer(opts?.targetPlayerId, true)) return { ok: false, reason: "请选择目标玩家" };
        const category = opts?.category ?? "element";
        if (category !== "element" && category !== "number") return { ok: false, reason: "无效的查看类别" };
        const target = this.players[opts.targetPlayerId!]!;
        const peeked = target.cardsOfType(category).slice(0, category === "element" ? 3 : 2);
        if (peeked.length === 0) {
          return { ok: false, reason: `${target.name} 没有可查看的${category === "element" ? "元素" : "数字"}牌` };
        }
        this.skillPending = { skillId, peeked, target: { playerId: target.id, category } };
        break;
      }
      case "ph10-number":
        p.skillActive.ph10 = true;
        break;
      case "mix-ink":
        p.skillActive.mix = true;
        break;
      case "no-market":
        // 反应式技能：不在主动发动（canUseSkill 已拦截）
        return { ok: false, reason: "禁市场为反应式技能：有人借入市场牌后自动询问是否发动" };
      case "no-chemistry": {
        // issue：#2-6 禁止某人打出某一化学式，并给出替代方案（建议性质）；可在任意玩家回合由持有者发动
        if (!validPlayer(opts?.targetPlayerId)) return { ok: false, reason: "请选择其他玩家作为目标" };
        const formula = (opts?.bannedFormula ?? "").trim();
        const comp = parseComposition(formula);
        if (!comp || !this.deps.compoundIndex.hasExact(comp)) {
          return { ok: false, reason: "被禁化学式不合法（需为真实化合物，如 CO2）" };
        }
        this.noChemistry = {
          round: this.round,
          by: caster.id,
          targetPlayerId: opts.targetPlayerId!,
          banned: comp,
          suggestion: opts?.suggestion?.trim() || undefined,
        };
        this.msg(`${caster.name} 发动「禁化学式」：${this.players[opts.targetPlayerId!]!.name} 不能打出 ${formula}（到其完成回合为止）`, "warning");
        break;
      }
    }
    this.activateCooldown(caster, def.cooldownRounds, skillId);
    this.msg(`${caster.name} 发动技能「${def.name}」`, "info");
    this.emit();
    return { ok: true, peeked: this.skillPending?.peeked };
  }

  /** 完成两段式技能（看牌重排 / 看牌抽弃） */
  skillResolve(opts: {
    // peek-reorder：任意顺序（数组第 0 项 = 放回顶部的牌）
    order?: string[];
    // peek-draw：拿走一张（take）并给出同类牌（give）；或弃一张（discard）
    take?: string;
    give?: string;
    discard?: string;
    cancel?: boolean; // 取消（peek-reorder 原样放回；peek-draw 不动目标手牌）
  }): { ok: boolean; reason?: string } {
    if (!this.skillPending) return { ok: false, reason: "没有待处理的技能操作" };
    const { skillId, peeked } = this.skillPending;
    if (skillId === "peek-reorder") {
      const deckType = this.skillPending.deck ?? "element";
      const deck = this.decks[deckType];
      if (opts.cancel) {
        for (const c of [...peeked].reverse()) deck.pile.push(c); // 顶部原样
      } else if (opts.order) {
        if (
          opts.order.length !== peeked.length ||
          new Set(opts.order).size !== peeked.length ||
          !opts.order.every((id) => peeked.some((c) => c.instanceId === id))
        ) {
          return { ok: false, reason: "顺序无效：必须恰好是查看的牌" };
        }
        for (const id of [...opts.order].reverse()) {
          const c = peeked.find((x) => x.instanceId === id)!;
          deck.pile.push(c); // 依次入堆，最后一张在顶部
        }
      } else {
        return { ok: false, reason: "请选择牌的顺序" };
      }
    } else if (skillId === "peek-draw") {
      const target = this.players[this.skillPending.target?.playerId ?? this.currentPlayerIdx]!;
      const category = this.skillPending.target?.category ?? "element";
      const takeCard = opts.take ? peeked.find((c) => c.instanceId === opts.take) : undefined;
      if (opts.cancel) {
        // 不动目标手牌（查看即止）
      } else if (opts.take && takeCard) {
        // 抽取一张给自己并给其一张同类牌
        if (!opts.give) return { ok: false, reason: "请选择要给出的同类牌" };
        const giveCard = this.currentPlayer.removeCard(opts.give);
        if (!giveCard) return { ok: false, reason: "手牌中没有要给出的牌" };
        if (giveCard.type !== category) {
          this.currentPlayer.addCard(giveCard);
          return { ok: false, reason: `需给出与所取牌同类的${category === "element" ? "元素" : "数字"}牌` };
        }
        if (target.removeCard(takeCard.instanceId)) {
          this.currentPlayer.addCard(takeCard);
          target.addCard(giveCard);
          this.msg(`${this.currentPlayer.name} 用「看牌抽/弃」取走 ${target.name} 的 ${takeCard.name}，并给出 ${giveCard.name}`, "warning");
        } else {
          this.currentPlayer.addCard(giveCard);
          return { ok: false, reason: "目标手牌已变化，请重试" };
        }
      } else if (opts.discard) {
        const dc = peeked.find((c) => c.instanceId === opts.discard);
        if (!dc) return { ok: false, reason: "所选牌不在查看的牌中" };
        if (target.removeCard(dc.instanceId)) {
          this.discardCard(dc);
          this.onBorrowedCardLeft(target, dc);
          this.msg(`${this.currentPlayer.name} 用「看牌抽/弃」弃掉 ${target.name} 的 ${dc.name}`, "warning");
        } else {
          return { ok: false, reason: "目标手牌已变化，请重试" };
        }
      } else {
        return { ok: false, reason: "请选择拿走或弃掉一张牌" };
      }
    }
    this.skillPending = null;
    this.emit();
    return { ok: true };
  }

  /** 发动技能后设置冷却（受「技能CD+三轮」惩罚 +3，FR-3.8.3） */
  private activateCooldown(p: Player, base: number, skillId: SkillId): void {
    const extra = p.hasPenalty("skill-cd+3") ? 3 : 0;
    p.skillCooldowns = { ...p.skillCooldowns, [skillId]: base + extra };
  }

  private endTurnEffects(p: Player): void {
    p.skillActive = {}; // 技能激活标记仅本回合有效
    p.turnsCompleted++; // 完成一个完整回合（组队队轮 / 冷却基准）
    for (const k of Object.keys(p.skillCooldowns)) {
      if (p.skillCooldowns[k]! > 0) p.skillCooldowns[k]!--;
    }
    // 禁化学式：目标玩家完成一个回合后效果结束（issue：#2 跨轮生效）
    if (this.noChemistry && this.noChemistry.targetPlayerId === p.id) {
      this.noChemistry = null;
    }
  }

  private restrictedEligible(p: Player, hand: "metal" | "nonmetal"): boolean {
    const kinds = p.cardsOfType("element").map((c) => c.element!); // 打出前整手（含本牌）
    return kinds.length > 0 && kinds.every((e) => (hand === "nonmetal" ? isNonmetal(e) : isMetal(e)));
  }

  private playCheckNow(intent: PlayIntent): ReturnType<typeof checkPlay> {
    const tokens = this.board;
    const ctx = this.formulaCtx();
    const structural = checkPlay(tokens, intent, ctx);
    if (!structural.ok) return structural;
    if (intent.kind === "symbol") return structural;
    // 数字超上限 → 允许落场并投票（FR-3.3.4）
    if (structural.vote) return structural;
    // 化学覆盖判定（自由分配模型，FR-3.5.1）：无法凑成真实化合物 → 允许落场并触发全员投票
    const after = compositionAfter(tokens, intent, ctx);
    if (after.overflow) return { ok: true }; // 数字多于元素：暂不可解析（如 H 2 4 打 4），放行等待元素
    if (after.composition === null) return { ok: true, vote: true, reason: "该牌无法凑成真实化合物" };
    // 技能「禁化学式」（issue：#2-6）：目标玩家不可打出被禁化学式
    if (this.noChemistryBlocksPlay(this.currentPlayer, after.composition)) {
      return { ok: false, reason: "该化学式被「禁化学式」技能禁止" };
    }
    // 方程式元素种类不可能守恒（D-28）→ 允许落场并触发全员投票
    if (equationConservationBroken(tokens, intent)) {
      return { ok: true, vote: true, reason: "方程式两侧元素种类不可能守恒" };
    }
    return { ok: true };
  }

  /** 出牌（结构合法即接受；化学不合法触发系统投票 FR-3.5.1） */
  playCard(
    cardId: string,
    opts?: { element?: string; value?: number; ph10Skip?: boolean },
  ): { ok: boolean; reason?: string } {
    if (this.phase !== "play") return { ok: false, reason: "当前不能出牌" };
    const p = this.currentPlayer;
    const card = p.hand.find((c) => c.instanceId === cardId);
    if (!card) return { ok: false, reason: "手牌中没有该牌" };

    // 技能 pH×10 当数字：选择 H（pH=0.1）视为跳过本回合出牌（issue：#2-2）
    // 该技能相当于用元素牌代替数字牌打出，元素牌必须打出 → H 弃入弃牌堆。
    if (opts?.ph10Skip) {
      if (!p.skillActive.ph10 || !isPh10SkipCard(card)) {
        return { ok: false, reason: "当前不能以 H 触发跳过出牌" };
      }
      p.removeCard(card.instanceId);
      this.discardCard(card);
      this.onBorrowedCardLeft(p, card);
      this.msg(`${p.name} 发动技能跳过本回合出牌（H 弃入弃牌堆）`, "warning");
      this.afterPlay();
      this.emit();
      return { ok: true };
    }

    let intent: PlayIntent;
    if (card.type === "element") {
      const element = opts?.element ?? card.element!;
      // 技能：pH×10 当数字（本回合非 H 元素牌可当数字打出）
      if (opts?.value !== undefined && p.skillActive.ph10 && isPh10NumberCard(card) && opts.value === ph10Value(card)) {
        intent = { kind: "number", card, value: opts.value, effectiveValue: p.numberAdjust(opts.value) };
      } else if (element !== card.element) {
        const mixAlt =
          p.skillActive.mix &&
          MIXABLE_ELEMENTS.has(card.element!) &&
          MIXABLE_ELEMENTS.has(element);
        if (!mixAlt) {
          if (card.special.kind !== "restricted") return { ok: false, reason: "该牌不可替代元素" };
          if (!card.special.substitute.includes(element)) return { ok: false, reason: "该限制牌不可替代为所选元素" };
          if (!this.restrictedEligible(p, card.special.hand)) return { ok: false, reason: "手牌不满足该限制牌的打出条件" };
        }
        if (p.hasPenalty("metal-only") && !isMetal(element)) return { ok: false, reason: "「只出金属」惩罚生效中" };
        if (p.hasPenalty("number-only")) return { ok: false, reason: "「只出数字」惩罚生效中" };
        intent = { kind: "element", card, element, ph: card.ph };
      } else {
        if (p.hasPenalty("metal-only") && !isMetal(element)) return { ok: false, reason: "「只出金属」惩罚生效中" };
        if (p.hasPenalty("number-only")) return { ok: false, reason: "「只出数字」惩罚生效中" };
        intent = { kind: "element", card, element, ph: card.ph };
      }
    } else if (card.type === "number") {
      const value = opts?.value ?? card.value;
      if (value !== card.value) {
        if (!card.alias.includes(value)) return { ok: false, reason: "该数字不可作为所选值打出" };
        if (!this.special4Eligible(p)) return { ok: false, reason: "手牌数字并非全部 ≥4，特殊4 不可作为 2/3" };
      }
      intent = { kind: "number", card, value, effectiveValue: p.numberAdjust(value) };
    } else if (card.type === "symbol") {
      if (p.hasPenalty("number-only")) return { ok: false, reason: "「只出数字」惩罚生效中" };
      intent = { kind: "symbol", card, symbol: card.symbol ?? "+" };
    } else {
      return { ok: false, reason: "不能打出该类型牌" };
    }

    const check = this.playCheckNow(intent);
    if (!check.ok) return { ok: false, reason: check.reason ?? "出牌不合法" };

    p.removeCard(card.instanceId);
    this.onBorrowedCardLeft(p, card);
    const value = intent.kind === "number" ? (intent.effectiveValue ?? intent.value) : 0;
    const asElement =
      intent.kind === "element" && intent.element !== card.element ? intent.element : undefined;
    const asNumber = intent.kind === "number" && card.type === "element";
    this.board.push({ card, playerId: p.id, value, asElement, asNumber });
    const asText = intent.kind === "element" && intent.element !== card.element ? `（作为${intent.element}）` : "";
    this.msg(`${p.name} 打出 ${card.name}${asText}`, "info");

    if (check.vote) {
      // 系统判不合法 → 允许落场并触发全员投票（FR-3.5.1）
      this.startVote("system", p.id, check.reason ?? "化学式不合法", [card.instanceId]);
    } else {
      this.afterPlay();
    }
    this.emit();
    return { ok: true };
  }

  private afterPlay(): void {
    this.endTurnEffects(this.currentPlayer); // 完成回合：清技能标记、turnsCompleted++、冷却递减
    // 轮结束条件 B：完整合法方程式（FR-3.2.5）
    if (this.boardCompleteEquation()) {
      this.msg(`${this.currentPlayer.name} 凑成完整方程式，本轮结束`, "info");
      this.endRound(this.currentPlayerIdx, "complete");
      return;
    }
    this.tickHolderPenalties(this.currentPlayer); // I1：限期惩罚按持有者完整回合递减
    this.replenish(this.currentPlayer);
    this.nextTurn();
  }

  /** 无法打出合法牌 → 结算（轮结束条件 A） */
  cannotPlay(): { ok: boolean; reason?: string } {
    if (this.phase !== "play") return { ok: false, reason: "当前不能结算" };
    if (this.legalPlays().length > 0) return { ok: false, reason: "仍有合法牌可出" };
    this.phase = "settlement";
    this.msg(`${this.currentPlayer.name} 无法打出合法牌，进入结算`, "warning");
    this.emit();
    return { ok: true };
  }

  // ---- 结算（FR-3.6） ----
  settlementOptions(): { method1: boolean; method2: boolean } {
    const p = this.currentPlayer;
    return { method1: p.canChooseMethod1, method2: p.canChooseMethod2 };
  }

  settle(method: 1 | 2, discardCardId?: string): { ok: boolean; reason?: string } {
    if (this.phase !== "settlement") return { ok: false, reason: "当前不在结算阶段" };
    const p = this.currentPlayer;
    const opts = this.settlementOptions();
    if (method === 1 && !opts.method1) return { ok: false, reason: "持「只摸惩罚」不可选择方式一" };
    if (method === 2 && !opts.method2) return { ok: false, reason: "持「不摸惩罚」不可选择方式二" };

    if (method === 1) {
      const elementCards = this.board.filter((t) => t.card.type === "element").map((t) => t.card);
      const ph = settlementPh1(p, elementCards);
      p.ph += p.phGain(ph); // 受 pH×1.5 持续倍率影响
      this.msg(`${p.name} 结算方式一：pH +${p.phGain(ph)}（${p.ph.toFixed(2)}/${p.beakerCapacity}）`, "warning");
    } else {
      if (discardCardId) {
        const discarded = p.removeCard(discardCardId);
        if (!discarded) return { ok: false, reason: "手牌中没有该弃牌" };
        this.discardCard(discarded);
        this.onBorrowedCardLeft(p, discarded);
        if (discarded.type === "element" || discarded.type === "number" || discarded.type === "symbol") {
          this.drawToHand(p, discarded.type);
        }
      } else if (p.hand.length > 0) {
        // 未指定弃牌：自动取手牌第一张
        const discarded = p.hand[0]!;
        p.removeCard(discarded.instanceId);
        this.discardCard(discarded);
        this.onBorrowedCardLeft(p, discarded);
        if (discarded.type === "element" || discarded.type === "number" || discarded.type === "symbol") {
          this.drawToHand(p, discarded.type);
        }
      }
      // 空手牌时方式二退化为只吃粉牌（I2 修复）
      this.applyPink(p);
      if ((this.phase as GamePhase) === "discard") {
        // 问题6：limit:* 超限需当场弃牌，结算尾部推迟到 resolveDiscard 后
        this.emit();
        return { ok: true };
      }
    }

    this.finishSettlement(p, "settlement");
    this.emit();
    return { ok: true };
  }

  /** 结算尾部收尾：淘汰检查 → 完成回合 → 限期递减 → 结束轮次（问题6 后由 resolveDiscard 复用） */
  private finishSettlement(p: Player, reason: "settlement" | "vote"): void {
    this.checkElimination();
    if (this.gameOver) return;
    this.endTurnEffects(p); // 结算同样视为完成一个完整回合
    this.tickHolderPenalties(p); // I1：结算同样按持有者回合递减
    this.endRound(p.id, reason);
  }

  private applyPink(p: Player, depth = 0, newLimits = new Set<"element" | "number" | "symbol">()): void {
    if (depth > 6) return; // 防无限连锁（摸两张→摸两张…）
    const pink = this.decks.penalty.draw(this.rng);
    if (!pink) return;
    const rec = applyPenalty(p, pink);
    if (rec) rec.acquiredRound = this.roundOf(p); // M2：只标注本次粉牌创建的记录（组队按队轮）
    // 问题5：粉牌历史（一次性效果：立即执行类标 once；持续类 active）
    const ONCE_EFFECTS = new Set(["ph:+1.5", "beaker:-1", "skill-cd:+3", "draw2"]);
    p.addPinkHistory({
      id: pink.instanceId,
      defId: pink.defId,
      name: pink.name,
      effect: pink.effect ?? "",
      acquiredRound: this.roundOf(p),
      status: rec && !ONCE_EFFECTS.has(pink.effect ?? "") ? "active" : "once",
    });
    this.msg(`${p.name} 执行粉牌「${pink.name}」`, "warning");
    // 收集本次吃到的 limit:*（仅这些类型参与当场弃牌检查，借牌临时超限不触发，问题6）
    const m = (pink.effect ?? "").match(/^limit:(element|number|symbol)$/);
    if (m) newLimits.add(m[1] as "element" | "number" | "symbol");
    // 已确认：「摸两张」= 再摸两张惩罚牌
    if (pink.effect === "draw2") {
      this.applyPink(p, depth + 1, newLimits);
      this.applyPink(p, depth + 1, newLimits);
    }
    // 问题6：吃 limit:* 后若该类型手牌 > 新上限 → 吃粉者当场弃牌（连锁结束后统一检查）
    if (depth === 0) this.maybeRequireDiscard(p, newLimits);
  }

  /** 问题6：limit:* 手牌超上限 → 进入 discard 阶段待弃牌（仅检查本次吃到的 limit 类型） */
  private maybeRequireDiscard(p: Player, newLimits: Set<"element" | "number" | "symbol">): void {
    const pending: Array<{ type: "element" | "number" | "symbol"; count: number }> = [];
    for (const type of newLimits) {
      if (!p.hasPenalty(`limit:${type}`)) continue;
      const over = p.cardsOfType(type).length - p.handLimit(type);
      if (over > 0) pending.push({ type, count: over });
    }
    if (!pending.length) return;
    const first = pending[0]!;
    this.discardPending = { playerId: p.id, type: first.type, count: first.count, phaseBefore: this.phase, remaining: pending.slice(1) };
    this.phase = "discard";
    this.msg(`${p.name} 因「${typeLimitName(first.type)}」手牌超上限，需弃置 ${first.count} 张${cardTypeName(first.type)}牌`, "warning");
    this.emit();
  }

  /** 处理强制弃牌（问题6）：校验归属/类型/数量 → 弃入弃牌堆 → 恢复阶段 */
  resolveDiscard(cardIds: string[]): { ok: boolean; reason?: string } {
    if (this.phase !== "discard" || !this.discardPending) {
      return { ok: false, reason: "当前没有待处理的弃牌" };
    }
    const dp = this.discardPending;
    const p = this.players[dp.playerId];
    if (!p) return { ok: false, reason: "无效的玩家" };
    if (cardIds.length !== dp.count) return { ok: false, reason: `需要弃置 ${dp.count} 张牌` };
    const seen = new Set<string>();
    for (const cid of cardIds) {
      if (seen.has(cid)) return { ok: false, reason: "重复的弃牌" };
      seen.add(cid);
      const card = p.hand.find((c) => c.instanceId === cid);
      if (!card) return { ok: false, reason: "手牌中没有该牌" };
      if (card.type !== dp.type) return { ok: false, reason: `需弃置 ${cardTypeName(dp.type)}牌` };
    }
    for (const cid of cardIds) {
      const card = p.removeCard(cid)!;
      this.discardCard(card);
      this.onBorrowedCardLeft(p, card);
    }
    this.discardPending = null;
    this.msg(`${p.name} 弃置 ${cardIds.length} 张${cardTypeName(dp.type)}牌`, "info");
    // 同批还有待弃类型 → 链式进入 discard
    if (dp.remaining.length) {
      const next = dp.remaining[0]!;
      this.discardPending = {
        playerId: p.id,
        type: next.type,
        count: next.count,
        phaseBefore: dp.phaseBefore,
        remaining: dp.remaining.slice(1),
      };
      this.phase = "discard";
      this.msg(`${p.name} 因「${typeLimitName(next.type)}」手牌超上限，需弃置 ${next.count} 张${cardTypeName(next.type)}牌`, "warning");
      this.emit();
      return { ok: true };
    }
    // 恢复原阶段；结算流程被中断时继续收尾
    this.phase = dp.phaseBefore;
    if (dp.phaseBefore === "settlement" || dp.phaseBefore === "vote" || dp.phaseBefore === "liability") {
      this.finishSettlement(p, dp.phaseBefore === "settlement" ? "settlement" : "vote");
    }
    this.emit();
    return { ok: true };
  }

  // ---- 投票（FR-3.5） ----
  startVote(
    trigger: VoteTrigger,
    targetPlayerId: number,
    description: string,
    rollbackCardIds: string[] = [],
    challengerPlayerId: number | null = null,
  ): void {
    this.phaseBeforeVote = this.phase;
    this.voteSeq++;
    this.phase = "vote";
    this.vote = createVote(
      this.voteSeq,
      this.players.length,
      trigger,
      targetPlayerId,
      description,
      this.config.voteTimeoutMs,
      Date.now(),
      rollbackCardIds,
      challengerPlayerId,
    );
    const who = challengerPlayerId !== null ? `（质疑者：${this.players[challengerPlayerId]?.name}）` : "";
    this.msg(`发起投票：${description}${who}（被质疑者：${this.players[targetPlayerId]?.name}）`, "warning");
  }

  /**
   * 主动质疑（issue：#9）：可在任意玩家回合发动；质疑者与被质疑者均可选择。
   * @param challengerPlayerId 质疑发起者（默认当前玩家）
   * @param targetPlayerId 被质疑者（默认最近出牌玩家）
   */
  challenge(challengerPlayerId?: number, targetPlayerId?: number): { ok: boolean; reason?: string } {
    if (this.phase === "vote" || this.phase === "game-over") return { ok: false, reason: "当前不能质疑" };
    if (this.phase !== "turn-start" && this.phase !== "play") return { ok: false, reason: "当前不能质疑" };
    if (this.board.length === 0) return { ok: false, reason: "场上没有可质疑的化学式" };
    if (!this.config.voteEnabled) return { ok: false, reason: "投票已关闭" };
    const challenger = challengerPlayerId ?? this.currentPlayerIdx;
    if (challenger < 0 || challenger >= this.players.length) return { ok: false, reason: "无效的质疑者" };
    const last = this.board[this.board.length - 1];
    const target = targetPlayerId ?? (last ? last.playerId : this.currentPlayerIdx);
    if (target < 0 || target >= this.players.length) return { ok: false, reason: "无效的被质疑者" };
    if (challenger === target) return { ok: false, reason: "质疑者不能质疑自己" };
    // issue：#2 被质疑者必须打过当前化学方程式（场上有其牌）
    if (!this.board.some((t) => t.playerId === target)) {
      return { ok: false, reason: "被质疑者未参与当前方程式" };
    }
    this.startVote("player", target, `${this.players[challenger]!.name} 对当前化学式合理性提出质疑`, [], challenger);
    this.emit();
    return { ok: true };
  }

  castVote(playerId: number, verdict: Verdict): { ok: boolean; reason?: string } {
    if (this.phase !== "vote" || !this.vote) return { ok: false, reason: "当前无进行中的投票" };
    if (playerId < 0 || playerId >= this.players.length) return { ok: false, reason: "无效的玩家编号" };
    castVoteFn(this.vote, playerId, verdict);
    this.tick();
    this.emit();
    return { ok: true };
  }

  private resolveVote(result: Verdict): void {
    const session = this.vote!;
    this.vote = null;
    const target = this.players[session.targetPlayerId]!;

    if (result === "continue") {
      this.msg("投票结果：可继续", "info");
      if (session.trigger === "system") {
        // 冒险出牌成立 → 记录责任来源（issue：#4，清场时清空）
        if (session.rollbackCardIds.length) {
          this.riskyPassed = { playerId: target.id, cardIds: [...session.rollbackCardIds] };
        }
        // 出牌成立 → 继续回合后续流程（补牌/轮转）
        this.afterPlay();
      } else if (session.trigger === "liability") {
        // 追究被否决：原被判定者（质疑者）吃粉
        const fallback = session.challengerPlayerId !== null ? this.players[session.challengerPlayerId]! : target;
        this.msg(`追究投票：可继续 —— ${fallback.name} 执行结算方式二`, "warning");
        this.forceMethodTwoAndClear(fallback, { player: fallback, cardIds: session.rollbackCardIds });
      } else {
        this.phase = this.phaseBeforeVote === "settlement" ? "play" : this.phaseBeforeVote;
      }
    } else {
      // 判不合理
      if (session.trigger === "liability") {
        // 追究成立：冒险者承担责任（吃粉）；原被判定者（质疑者）无责，其被质疑的牌回滚
        const origin = session.challengerPlayerId !== null ? this.players[session.challengerPlayerId]! : target;
        this.msg(`追究投票：不合理 —— ${target.name}（冒险者）承担全部责任，${origin.name} 无责`, "warning");
        this.forceMethodTwoAndClear(target, { player: origin, cardIds: session.rollbackCardIds });
      } else if (
        session.trigger === "system" &&
        this.riskyPassed &&
        this.riskyPassed.playerId !== target.id &&
        this.riskyPassed.cardIds.some((cid) => this.board.some((t) => t.card.instanceId === cid))
      ) {
        // issue：#4 存在更早的冒险牌 → 被判定者可选择「直接吃粉 / 发起追究投票」
        const riskyPlayer = this.players[this.riskyPassed.playerId]!;
        const riskyCardNames = this.riskyPassed.cardIds
          .map((cid) => this.board.find((t) => t.card.instanceId === cid)?.card.name)
          .filter(Boolean) as string[];
        this.liabilityPending = {
          targetId: target.id,
          riskyPlayerId: riskyPlayer.id,
          riskyCardNames,
          rollbackCardIds: [...session.rollbackCardIds],
        };
        this.phase = "liability";
        this.msg(`投票结果：不合理 —— ${target.name} 可选择直接吃粉或追究冒险者 ${riskyPlayer.name} 的责任`, "warning");
      } else {
        // 常规：回滚被质疑的出牌 + 被质疑者强制方式二 → 清场进入新方程式（D-33）
        this.msg(`投票结果：不合理 —— ${target.name} 执行结算方式二（吃粉牌）`, "warning");
        this.forceMethodTwoAndClear(target, { player: target, cardIds: session.rollbackCardIds });
      }
    }
    this.emit();
  }

  /**
   * 被判定不合理的玩家选择：直接吃粉 或 发起追究投票（issue：#4）。
   * @param prosecute true = 发起追究冒险者的投票；false = 直接吃粉
   */
  resolveLiability(prosecute: boolean): { ok: boolean; reason?: string } {
    if (this.phase !== "liability" || !this.liabilityPending) {
      return { ok: false, reason: "当前没有待处理的追究选择" };
    }
    const { targetId, riskyPlayerId, rollbackCardIds } = this.liabilityPending;
    const target = this.players[targetId]!;
    const riskyPlayer = this.players[riskyPlayerId]!;
    this.liabilityPending = null;
    if (!prosecute) {
      this.msg(`${target.name} 选择直接吃粉`, "warning");
      this.forceMethodTwoAndClear(target, { player: target, cardIds: [...rollbackCardIds] });
    } else {
      this.startVote("liability", riskyPlayerId, `${target.name} 追究冒险者 ${riskyPlayer.name} 的责任`, [...rollbackCardIds], targetId);
    }
    this.emit();
    return { ok: true };
  }

  /**
   * 强制方式二（弃1+补1+吃粉牌）→ 清场进入新的方程式，下一位玩家开始（D-33）。
   * @param rollbackTo 需要回滚的牌（回到其原主手牌，如系统投票中被质疑的那张）
   */
  private forceMethodTwoAndClear(
    eater: Player,
    rollbackTo?: { player: Player; cardIds: string[] },
  ): void {
    if (rollbackTo) {
      for (const cid of rollbackTo.cardIds) {
        const idx = this.board.findIndex((t) => t.card.instanceId === cid);
        if (idx >= 0) {
          const [token] = this.board.splice(idx, 1);
          if (token) rollbackTo.player.hand.push(token.card);
        }
      }
    }
    const discard = eater.hand[0];
    if (discard) {
      eater.removeCard(discard.instanceId);
      this.discardCard(discard);
      this.onBorrowedCardLeft(eater, discard);
      if (discard.type === "element" || discard.type === "number" || discard.type === "symbol") {
        this.drawToHand(eater, discard.type);
      }
    }
    // 空手牌时强制方式二退化为只吃粉牌（I2 修复）
    this.applyPink(eater);
    if (this.phase === "discard") return; // 问题6：等待弃牌（resolveDiscard 恢复阶段后继续收尾）
    this.finishSettlement(eater, "vote");
  }

  // ======================================================================
  // 内部流程
  // ======================================================================
  private replenish(p: Player): void {
    for (const t of ["element", "number", "symbol"] as const) {
      const limit = p.handLimit(t);
      while (p.cardsOfType(t).length < limit) {
        const c = this.decks[t].draw(this.rng);
        if (!c) break;
        p.addCard(c);
      }
    }
  }

  private drawToHand(p: Player, type: "element" | "number" | "symbol"): Card | null {
    const c = this.decks[type].draw(this.rng);
    if (c) p.addCard(c);
    return c ?? null;
  }

  private discardCard(card: Card): void {
    if (card.type === "beaker") return;
    const deck = this.decks[card.type as "element" | "number" | "symbol" | "penalty"];
    deck.addToDiscard(card);
  }

  private nextTurn(): void {
    this.currentPlayerIdx = (this.currentPlayerIdx + 1) % this.players.length;
    this.phase = "turn-start";
    this.checkTurnStart();
  }

  /** 限期惩罚（只出金属/只出数字等）按持有者完整回合递减（G-06）；组队按队轮（FR-3.9.2）；当轮新获得的跳过 */
  private tickHolderPenalties(p: Player): void {
    const base = this.roundOf(p);
    for (const pen of [...p.penalties]) {
      if (pen.duration === "rounds" && pen.acquiredRound < base) {
        pen.acquiredRound = base; // 记录已递减到的轮基准，防重复递减
        pen.roundsLeft = (pen.roundsLeft ?? 3) - 1;
        if (pen.roundsLeft! <= 0) {
          p.removePenalty(pen.id);
          p.expirePinkHistory(pen.id); // 问题5：限期惩罚失效 → 历史标记 expired
        }
      }
    }
  }

  private boardCompleteEquation(): boolean {
    const parsed = parseBoard(this.board);
    evaluateBoard(parsed, this.formulaCtx());
    if (!parsed.equalsPlayed) return false;
    if (parsed.reactants.length === 0 || parsed.products.length === 0) return false;
    if (![...parsed.reactants, ...parsed.products].every((c) => c.complete)) return false;
    // D-28：完整方程式要求两侧元素种类一致（原子种类守恒，防御性检查）
    const left = new Set<string>();
    const right = new Set<string>();
    for (const c of parsed.reactants) {
      for (const el of Object.keys(c.composition)) left.add(el);
    }
    for (const c of parsed.products) {
      for (const el of Object.keys(c.composition)) right.add(el);
    }
    return [...left].every((el) => right.has(el)) && [...right].every((el) => left.has(el));
  }

  /** 结束当前轮（FR-3.2.5）：清场 → 轮次+1 → 确定开局者 */
  private endRound(endPlayerIdx: number, _by: "complete" | "settlement" | "vote"): void {
    for (const t of this.board) this.discardCard(t.card);
    this.board = [];
    this.round++;
    this.starterIdx = (endPlayerIdx + 1) % this.players.length;
    this.currentPlayerIdx = this.starterIdx;
    this.phase = "turn-start";
    // 冒险责任追踪与追究选择仅在当前轮内有效，清场时一并清空
    this.riskyPassed = null;
    this.liabilityPending = null;
    this.msg(`——— 第 ${this.round} 轮开始（开局者：${this.currentPlayer.name}）———`, "info");
    this.checkTurnStart();
  }

  checkElimination(): void {
    if (this.config.teamMode) {
      // 整队淘汰（FR-3.9.4）：队杯 pH ≥ 容量 → 整队淘汰
      for (const t of this.teams) {
        if (t.ph >= t.beakerCapacity) {
          this.phase = "game-over";
          this.gameOver = { loserId: t.playerIds[0]!, loserName: this.teamName(t) };
          this.msg(`游戏结束：${this.teamName(t)} 被淘汰（pH ${t.ph} ≥ 容量 ${t.beakerCapacity}）`, "warning");
          this.emit();
          return;
        }
      }
      return;
    }
    for (const p of this.players) {
      if (p.ph >= p.beakerCapacity) {
        this.phase = "game-over";
        this.gameOver = { loserId: p.id, loserName: p.name };
        this.msg(`游戏结束：${p.name} 被淘汰（pH ${p.ph} ≥ 容量 ${p.beakerCapacity}）`, "warning");
        this.emit();
        return;
      }
    }
  }

  // ======================================================================
  // 快照（UI 渲染）
  // ======================================================================
  snapshot(): Snapshot {
    const parsed = parseBoard(this.board);
    evaluateBoard(parsed, this.formulaCtx());
    return {
      phase: this.phase,
      round: this.round,
      currentPlayerIdx: this.currentPlayerIdx,
      starterIdx: this.starterIdx,
      teamMode: this.config.teamMode,
      teams: this.teams.map((t) => ({ ...t, playerIds: [...t.playerIds] })),
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        ph: p.ph,
        beakerCapacity: p.beakerCapacity,
        hand: [...p.hand],
        penalties: [...p.penalties],
        pinkHistory: [...p.pinkHistory],
        borrowedCardId: p.borrowedCard?.instanceId ?? null,
        borrowDeadlineRound: p.borrowDeadlineRound,
        teamId: p.teamId,
        skillCooldowns: { ...p.skillCooldowns },
        skillActive: { ...p.skillActive },
      })),
      market: this.market.slots.map((s) => ({ card: s.card, replacement: s.replacement })),
      board: [...this.board],
      parsed,
      vote: this.vote ? { ...this.vote, verdicts: [...this.vote.verdicts], voted: [...this.vote.voted] } : null,
      gameOver: this.gameOver ? { ...this.gameOver } : null,
      deckCounts: {
        element: this.decks.element.remaining,
        number: this.decks.number.remaining,
        symbol: this.decks.symbol.remaining,
        penalty: this.decks.penalty.remaining,
      },
      discardCounts: {
        element: this.decks.element.discardCount,
        number: this.decks.number.discardCount,
        symbol: this.decks.symbol.discardCount,
        penalty: this.decks.penalty.discardCount,
      },
      skillsEnabled: this.config.skillsEnabled,
      skillPending: this.skillPending ? { skillId: this.skillPending.skillId, peeked: [...this.skillPending.peeked] } : null,
      noChemistry: this.noChemistry,
      marketCounterPending: this.marketCounterPending ? { ...this.marketCounterPending } : null,
      marketCounterDeadline: this.marketCounterDeadline,
      discardPending: this.discardPending ? { ...this.discardPending } : null,
      riskyPassed: this.riskyPassed ? { ...this.riskyPassed, cardIds: [...this.riskyPassed.cardIds] } : null,
      liabilityPending: this.liabilityPending ? { ...this.liabilityPending, rollbackCardIds: [...this.liabilityPending.rollbackCardIds] } : null,
      phaseBeforeCounter: this.phaseBeforeCounter,
    };
  }
}
