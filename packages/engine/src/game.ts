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
  type BoardToken,
  type PlayIntent,
} from "./formula";
import { Market } from "./market";
import { applyPenalty, settlementPh1 } from "./penalty";
import { Player, type PenaltyInstance } from "./player";
import { hashSeed, mulberry32, type RNG } from "./rng";
import { createVote, castVote as castVoteFn, tryResolve, type VoteSession, type Verdict } from "./vote";import type { Card, Composition } from "./types";

export type GamePhase = "turn-start" | "play" | "settlement" | "vote" | "game-over";

export interface PlayOption {
  cardId: string;
  kind: "element" | "number" | "symbol";
  element?: string;
  value?: number;
  symbol?: "+" | "=";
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

export interface Snapshot {
  phase: GamePhase;
  round: number;
  currentPlayerIdx: number;
  starterIdx: number;
  players: Array<{
    id: number;
    name: string;
    ph: number;
    beakerCapacity: number;
    hand: Card[];
    penalties: PenaltyInstance[];
    borrowedCardId: string | null;
    borrowDeadlineRound: number | null;
  }>;
  market: Array<{ card: Card | null; replacement: Card | null }>;
  board: BoardToken[];
  parsed: ReturnType<typeof parseBoard>;
  vote: VoteSession | null;
  gameOver: { loserId: number; loserName: string } | null;
  deckCounts: Record<string, number>;
  discardCounts: Record<string, number>;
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

    this.market = Market.create([]);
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

  /** tick：处理投票超时（由 UI 定时调用） */
  tick(now = Date.now()): void {
    if (this.phase === "vote" && this.vote) {
      const result = tryResolve(this.vote, now);
      if (result) this.resolveVote(result);
    }
  }

  /** 回合开始：逾期结算检查（FR-3.7.4） */
  checkTurnStart(): void {
    if (this.phase !== "turn-start") return;
    const p = this.currentPlayer;
    if (p.borrowedCard && p.borrowDeadlineRound !== null && this.round > p.borrowDeadlineRound) {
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
  canEnterMarket(): boolean {
    const p = this.currentPlayer;
    if (this.phase !== "turn-start") return false;
    if (p.hasPenalty("no-market")) return false;
    if (p.borrowedCard) return false; // 默认：同时至多持有一张借牌
    return this.market.borrowableSlots().length > 0;
  }

  borrow(slotIndex: number, replacementCardId: string): { ok: boolean; reason?: string } {
    const p = this.currentPlayer;
    if (!this.canEnterMarket()) return { ok: false, reason: "当前不能进入市场" };
    const card = p.removeCard(replacementCardId);
    if (!card) return { ok: false, reason: "手牌中没有该顶替牌" };
    if (card.type === "penalty" || card.type === "beaker") {
      p.addCard(card);
      return { ok: false, reason: "只能用手牌中的元素/数字/符号牌作抵押" };
    }
    const borrowed = this.market.borrow(slotIndex, card);
    p.borrowedCard = borrowed;
    p.hand.push(borrowed);
    p.borrowSlotIndex = slotIndex;
    p.borrowDeadlineRound = this.round + this.config.marketReturnRounds; // G-04 默认：当轮不计
    this.msg(`${p.name} 借入市场牌 ${borrowed.name}`, "info");
    this.emit();
    return { ok: true };
  }

  canReturnBorrow(): boolean {
    const p = this.currentPlayer;
    return this.phase === "turn-start" && p.borrowedCard !== null;
  }

  returnBorrow(cardId: string): { ok: boolean; reason?: string } {
    const p = this.currentPlayer;
    if (!this.canReturnBorrow()) return { ok: false, reason: "当前没有可归还的借牌" };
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
      const key = `${o.cardId}|${o.kind}|${o.element ?? ""}|${o.value ?? ""}|${o.symbol ?? ""}`;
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
        for (const c of candidates) {
          if (metalOnly && c.element !== card.element && !isMetal(c.element)) continue;
          if (metalOnly && c.element === card.element && !isMetal(card.element)) continue;
          add({ cardId: card.instanceId, kind: "element", element: c.element }, c.clean);
        }
      } else if (card.type === "number") {
        const values: number[] = [card.value];
        if (card.alias.length && this.special4Eligible(p)) values.push(...card.alias);
        for (const v of values) {
          const check = this.playCheckNow({ kind: "number", card, value: v, effectiveValue: p.numberAdjust(v) });
          add({ cardId: card.instanceId, kind: "number", value: v }, check.ok && !check.vote);
        }
      } else if (card.type === "symbol") {
        if (numberOnly) continue;
        const sym = card.symbol ?? "+";
        const check = this.playCheckNow({ kind: "symbol", card, symbol: sym });
        if (check.ok && !check.vote) add({ cardId: card.instanceId, kind: "symbol", symbol: sym }, true);
      }
    }
    return options;
  }

  private special4Eligible(p: Player): boolean {
    return p.cardsOfType("number").every((c) => c.value >= 4); // D-04：打出前判定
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
    // 化学覆盖判定（FR-3.5.1）：无法凑成真实化合物 → 允许落场并触发全员投票
    const comp = compositionAfter(tokens, intent);
    if (comp === null) return { ok: false, reason: "无法解析化合物" };
    const covered = ctx.hasCover(comp);
    if (!covered) return { ok: true, vote: true, reason: "该牌无法凑成真实化合物" };
    return { ok: true };
  }

  /** 出牌（结构合法即接受；化学不合法触发系统投票 FR-3.5.1） */
  playCard(cardId: string, opts?: { element?: string; value?: number }): { ok: boolean; reason?: string } {
    if (this.phase !== "play") return { ok: false, reason: "当前不能出牌" };
    const p = this.currentPlayer;
    const card = p.hand.find((c) => c.instanceId === cardId);
    if (!card) return { ok: false, reason: "手牌中没有该牌" };

    let intent: PlayIntent;
    if (card.type === "element") {
      const element = opts?.element ?? card.element!;
      if (element !== card.element) {
        if (card.special.kind !== "restricted") return { ok: false, reason: "该牌不可替代元素" };
        if (!card.special.substitute.includes(element)) return { ok: false, reason: "该限制牌不可替代为所选元素" };
        if (!this.restrictedEligible(p, card.special.hand)) return { ok: false, reason: "手牌不满足该限制牌的打出条件" };
      }
      if (p.hasPenalty("metal-only") && !isMetal(element)) return { ok: false, reason: "「只出金属」惩罚生效中" };
      if (p.hasPenalty("number-only")) return { ok: false, reason: "「只出数字」惩罚生效中" };
      intent = { kind: "element", card, element, ph: card.ph };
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
    this.board.push({ card, playerId: p.id, value });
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
    }

    this.checkElimination();
    if (!this.gameOver) {
      this.tickHolderPenalties(p); // I1：结算同样按持有者回合递减
      this.endRound(this.currentPlayerIdx, "settlement");
    }
    this.emit();
    return { ok: true };
  }

  private applyPink(p: Player, depth = 0): void {
    if (depth > 6) return; // 防无限连锁（摸两张→摸两张…）
    const pink = this.decks.penalty.draw(this.rng);
    if (!pink) return;
    const rec = applyPenalty(p, pink);
    if (rec) rec.acquiredRound = this.round; // M2：只标注本次粉牌创建的记录
    this.msg(`${p.name} 执行粉牌「${pink.name}」`, "warning");
    // 已确认：「摸两张」= 再摸两张惩罚牌
    if (pink.effect === "draw2") {
      this.applyPink(p, depth + 1);
      this.applyPink(p, depth + 1);
    }
  }

  // ---- 投票（FR-3.5） ----
  startVote(trigger: "system" | "player", targetPlayerId: number, description: string, rollbackCardIds: string[] = []): void {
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
    );
    this.msg(`发起投票：${description}（被质疑者：${this.players[targetPlayerId]?.name}）`, "warning");
  }

  challenge(): { ok: boolean; reason?: string } {
    if (this.phase === "vote" || this.phase === "game-over") return { ok: false, reason: "当前不能质疑" };
    if (this.phase !== "turn-start" && this.phase !== "play") return { ok: false, reason: "当前不能质疑" };
    if (this.board.length === 0) return { ok: false, reason: "场上没有可质疑的化学式" };
    if (!this.config.voteEnabled) return { ok: false, reason: "投票已关闭" };
    const last = this.board[this.board.length - 1];
    const target = last ? last.playerId : this.currentPlayerIdx;
    this.startVote("player", target, "玩家对当前化学式合理性提出质疑");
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
        // 出牌成立 → 继续回合后续流程（补牌/轮转）
        this.afterPlay();
      } else {
        this.phase = this.phaseBeforeVote === "settlement" ? "play" : this.phaseBeforeVote;
      }
    } else {
      // 判不合理（FR-3.5.4）：回滚被质疑的出牌 + 被质疑者强制结算方式二
      this.msg(`投票结果：不合理 —— ${target.name} 执行结算方式二（吃粉牌）`, "warning");
      for (const cid of session.rollbackCardIds) {
        const idx = this.board.findIndex((t) => t.card.instanceId === cid);
        if (idx >= 0) {
          const [token] = this.board.splice(idx, 1);
          if (token) target.hand.push(token.card);
        }
      }
      const discard = target.hand[0];
      if (discard) {
        target.removeCard(discard.instanceId);
        this.discardCard(discard);
        this.onBorrowedCardLeft(target, discard);
        if (discard.type === "element" || discard.type === "number" || discard.type === "symbol") {
          this.drawToHand(target, discard.type);
        }
      }
      // 空手牌时强制方式二退化为只吃粉牌（I2 修复）
      this.applyPink(target);
      this.checkElimination();
      if (this.gameOver) return;
      // 系统投票：被质疑者继续完成回合（出牌阶段）；玩家质疑：回到质疑前阶段
      this.phase = session.trigger === "system" ? "play" : this.phaseBeforeVote === "settlement" ? "play" : this.phaseBeforeVote;
    }
    this.emit();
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

  /** 限期惩罚（只出金属/只出数字等）按持有者完整回合递减（G-06）；当轮新获得的跳过 */
  private tickHolderPenalties(p: Player): void {
    for (const pen of [...p.penalties]) {
      if (pen.duration === "rounds" && pen.acquiredRound < this.round) {
        pen.roundsLeft = (pen.roundsLeft ?? 3) - 1;
        if (pen.roundsLeft! <= 0) p.removePenalty(pen.id);
      }
    }
  }

  private boardCompleteEquation(): boolean {
    const parsed = parseBoard(this.board);
    evaluateBoard(parsed, this.formulaCtx());
    if (!parsed.equalsPlayed) return false;
    if (parsed.reactants.length === 0 || parsed.products.length === 0) return false;
    return [...parsed.reactants, ...parsed.products].every((c) => c.complete);
  }

  /** 结束当前轮（FR-3.2.5）：清场 → 轮次+1 → 确定开局者 */
  private endRound(endPlayerIdx: number, _by: "complete" | "settlement"): void {
    for (const t of this.board) this.discardCard(t.card);
    this.board = [];
    this.round++;
    this.starterIdx = (endPlayerIdx + 1) % this.players.length;
    this.currentPlayerIdx = this.starterIdx;
    this.phase = "turn-start";
    this.msg(`——— 第 ${this.round} 轮开始（开局者：${this.currentPlayer.name}）———`, "info");
    this.checkTurnStart();
  }

  private checkElimination(): void {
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
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        ph: p.ph,
        beakerCapacity: p.beakerCapacity,
        hand: [...p.hand],
        penalties: [...p.penalties],
        borrowedCardId: p.borrowedCard?.instanceId ?? null,
        borrowDeadlineRound: p.borrowDeadlineRound,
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
    };
  }
}
