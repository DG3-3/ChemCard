import { describe, it, expect, beforeEach } from "vitest";
import { Game, type GamePhase } from "../src/game";
import { CompoundIndex, type CompoundIndexData } from "../src/compounds";
import { loadCards } from "../src/cards";
import { standardPreset } from "../src/config";
import { serializeGame, deserializeGame } from "../src/save";
import cardsData from "../../../data/cards.json";
import type { CardDataFile } from "../src/types";
const cardData = cardsData as CardDataFile;
import { defToCard, isMetal } from "../src/cards";
import type { Card } from "../src/types";

const indexData = (await import("../../../data/compounds.index.json")).default as CompoundIndexData;
const index = CompoundIndex.fromData(indexData);
const allCards = loadCards(cardData);

function makeGame(numPlayers = 2, overrides: Record<string, unknown> = {}) {
  const cfg = standardPreset();
  Object.assign(cfg, { numPlayers }, overrides);
  const g = new Game(cfg, { cards: allCards, compoundIndex: index }, 42);
  g.start();
  return g;
}

/** 清空手牌并放入指定牌（牌实例必须来自 allCards） */
function setHand(g: Game, playerId: number, cards: Card[]) {
  const p = g.players[playerId]!;
  p.hand = [...cards];
}
function findInHand(g: Game, playerId: number, name: string): Card {
  const c = g.players[playerId]!.hand.find((x) => x.name === name);
  if (!c) throw new Error(`手牌中无 ${name}`);
  return c;
}

describe("开局（FR-3.1.3/3.2.2）", () => {
  it("2 人局：手牌 5/3/2，市场 2 张", () => {
    const g = makeGame(2);
    for (const p of g.players) {
      expect(p.cardsOfType("element")).toHaveLength(5);
      expect(p.cardsOfType("number")).toHaveLength(3);
      expect(p.cardsOfType("symbol")).toHaveLength(2);
    }
    expect(g.market.slots).toHaveLength(2);
    expect(g.market.slots.every((s) => s.card && !s.replacement)).toBe(true);
    expect(g.phase).toBe("turn-start");
  });

  it("8 人局可创建", () => {
    const g = makeGame(8);
    expect(g.players).toHaveLength(8);
    expect(g.market.slots).toHaveLength(8);
  });

  it("非法人数被拒绝", () => {
    expect(() => new Game({ ...standardPreset(), numPlayers: 9 }, { cards: allCards, compoundIndex: index })).toThrow();
  });
});

describe("出牌与回合流转（FR-3.2.3/3.2.4）", () => {
  it("轮首必须元素牌；出牌后进入补牌并轮转", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    // 结构违规：数字牌不能开局
    const n = p0.cardsOfType("number")[0]!;
    expect(g.playCard(n.instanceId).ok).toBe(false);
    // 合法元素牌
    const e = p0.cardsOfType("element")[0]!;
    const r = g.playCard(e.instanceId);
    expect(r.ok).toBe(true);
    expect(g.board).toHaveLength(1);
    // 补牌：手牌元素恢复 5 张
    expect(p0.cardsOfType("element")).toHaveLength(5);
    // 轮转到下一位
    expect(g.phase).toBe("turn-start");
    expect(g.currentPlayerIdx).toBe(1);
  });

  it("无法出牌 → 结算方式一（pH 累计）→ 新轮", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    // 场上摆一张 H（pH 0.1）；p0 手牌清空 → 无合法可出
    const hCard = defToCard({ id: "E-H", type: "element", name: "H", count: 1, ph: 0.1 }, "E-H-x");
    g.board = [{ card: hCard, playerId: 1, value: 0 }];
    setHand(g, 0, []);
    const cnp = g.cannotPlay();
    expect(cnp.ok).toBe(true);
    expect(g.phase).toBe("settlement");
    const before = p0.ph;
    const r = g.settle(1);
    expect(r.ok).toBe(true);
    expect(p0.ph).toBeCloseTo(before + 0.1);
    expect(g.round).toBe(2);
    expect(g.board).toHaveLength(0);
    expect(g.currentPlayerIdx).toBe(1); // 被罚者的下一位开局
  });

  it("结算方式二：弃一张+补一张+吃粉牌", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const sym = p0.cardsOfType("symbol")[0]!;
    setHand(g, 0, [sym]);
    g.cannotPlay();
    const before = p0.hand.length;
    const r = g.settle(2, sym.instanceId);
    expect(r.ok).toBe(true);
    expect(p0.hand).toHaveLength(before); // 弃 1 补 1
    expect(g.phase).toBe("turn-start");
  });
});

describe("淘汰与终局（D-03 / FR-3.2.7）", () => {
  it("pH ≥ 容量即终局，被淘汰者为败者，无胜者", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    setHand(g, 0, []); // 空手牌 → 无合法可出
    // 场上摆一张 H（pH 0.1）
    const hCard = defToCard({ id: "E-H", type: "element", name: "H", count: 1, ph: 0.1 }, "E-H-x");
    g.board = [{ card: hCard, playerId: 1, value: 0 }];
    g.cannotPlay();
    p0.ph = 3.9; // 容量 4，方式一 +0.1 → 4.0 → 淘汰
    const r = g.settle(1);
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("game-over");
    expect(g.gameOver).toEqual({ loserId: 0, loserName: p0.name });
  });
});

describe("市场（FR-3.7）", () => {
  it("借牌+抵押+归还", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    // 给 p0 一张与市场 0 号牌同元素的牌用于归还，一张抵押牌
    const slot = g.market.slots[0]!;
    const borrowedEl = slot.card!.element!;
    const sameEl = allCards.find((c) => c.type === "element" && c.element === borrowedEl && c.defId !== slot.card!.defId);
    const pledge = allCards.find((c) => c.type === "element" && c.element !== borrowedEl)!;
    setHand(g, 0, [pledge, ...(sameEl ? [sameEl] : [])]);
    expect(g.canEnterMarket()).toBe(true);
    const r = g.borrow(0, pledge.instanceId);
    expect(r.ok).toBe(true);
    expect(p0.borrowedCard).toBeTruthy();
    expect(p0.hand).toContain(p0.borrowedCard!);
    expect(g.market.slots[0]!.replacement).toBe(pledge);
    expect(g.market.slots[0]!.card).toBeNull();
    // 归还
    if (sameEl) {
      const rr = g.returnBorrow(sameEl.instanceId);
      expect(rr.ok).toBe(true);
      expect(p0.borrowedCard).toBeNull();
      expect(g.market.slots[0]!.card).toBeTruthy();
    }
  });

  it("逾期：借牌 pH 记入烧杯", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    const slot = g.market.slots[0]!;
    const pledge = allCards.find((c) => c.type === "element" && c.element !== slot.card!.element)!;
    setHand(g, 0, [pledge]);
    const r = g.borrow(0, pledge.instanceId);
    expect(r.ok).toBe(true);
    const borrowed = p0.borrowedCard!;
    const before = p0.ph;
    // 模拟到期：把轮次推到期限之后并轮转回 p0
    g.round = p0.borrowDeadlineRound! + 1;
    g.finishTurnStart(); // 进入 play 再退回？直接用 checkTurnStart
    g.phase = "turn-start";
    g.checkTurnStart();
    expect(p0.ph).toBeCloseTo(before + borrowed.ph);
    expect(p0.borrowedCard).toBeNull();
  });
});

describe("投票（FR-3.5）", () => {
  it("玩家质疑：多数不合理 → 被质疑者吃粉牌", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const e = p0.cardsOfType("element")[0]!;
    g.playCard(e.instanceId);
    g.finishTurnStart(); // p1 回合开始
    const r = g.challenge();
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("vote");
    // 2 人局：需两人都投不合理才判不合理
    g.castVote(0, "unreasonable");
    expect(g.phase).toBe("vote");
    g.castVote(1, "unreasonable");
    expect(g.phase).not.toBe("vote");
    expect(g.players[0]!.penalties.length).toBeGreaterThan(0); // 吃了粉牌
  });

  it("平局视为可继续（D-15）", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    g.playCard(g.currentPlayer.cardsOfType("element")[0]!.instanceId);
    g.finishTurnStart(); // p1 进入出牌阶段
    g.challenge();
    g.castVote(0, "unreasonable");
    g.castVote(1, "continue"); // 平局 → 可继续
    expect(g.phase).toBe("play"); // 回到质疑前阶段（p1 出牌阶段）
  });
});

describe("技能/组队/AI 为二期占位", () => {
  it("config 默认关闭技能", () => {
    const g = makeGame(2);
    expect(g.config.skillsEnabled).toBe(false);
  });
});

describe("系统判不合法 → 落场+投票（FR-3.5.1 / D-20 已确认）", () => {
  function setupVote(g: Game): { el: Card; n3: Card } {
    const p0 = g.players[0]!;
    const el = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    const n3 = allCards.find((c) => c.type === "number" && c.value === 3)!;
    // 直接构造：p0 回合出牌阶段，场上已有元素牌
    g.board = [{ card: el, playerId: 0, value: 0 }];
    g.currentPlayerIdx = 0;
    g.phase = "play";
    p0.hand = [n3];
    return { el, n3 };
  }

  it("数字超上限：允许落场并触发投票；可继续则出牌成立", () => {
    const g = makeGame(2, { maxNumber: 2 });
    const { n3 } = setupVote(g);
    const r = g.playCard(n3.instanceId); // 3 > 上限 2 → 投票
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("vote");
    g.castVote(0, "continue");
    g.castVote(1, "continue");
    expect(g.phase).toBe("turn-start"); // 出牌成立，补牌后轮到下一位
    expect(g.board.map((t) => t.card.instanceId)).toContain(n3.instanceId);
  });

  it("判不合理：回滚出牌 + 强制吃粉牌 + 清场进入新方程式（issue：#7/#8）", () => {
    const g = makeGame(2, { maxNumber: 2 });
    const { n3 } = setupVote(g);
    const p0 = g.players[0]!;
    g.playCard(n3.instanceId);
    expect(g.phase).toBe("vote");
    g.castVote(0, "unreasonable");
    g.castVote(1, "unreasonable");
    expect(g.phase).toBe("turn-start"); // 吃完惩罚 → 下一位玩家开始
    expect(g.currentPlayerIdx).toBe(1); // 被质疑者 p0 的下一位
    expect(g.round).toBe(2);
    expect(g.board).toHaveLength(0); // 清空界面进入新的方程式
    expect(g.board.map((t) => t.card.instanceId)).not.toContain(n3.instanceId); // 出牌被回滚
    expect(p0.penalties.length).toBeGreaterThan(0); // 吃了粉牌（强制方式二，自动弃 hand[0]）
    expect(p0.hand).toHaveLength(1); // 弃1补1后仍有一张
  });
});

describe("pH×1.5 持续倍率（已确认）", () => {
  it("对所有 pH 增益生效", () => {
    const g = makeGame(2);
    const p = g.players[0]!;
    p.addPenalty({ id: "px", defId: "P04", name: "pH×1.5", effect: "ph:x1.5", duration: "permanent", roundsLeft: null, acquiredRound: 1 });
    expect(p.phGain(1.0)).toBe(1.5);
    expect(p.phGain(0.2)).toBe(0.3);
    expect(p.phGain(0.05)).toBe(0.08); // 四舍五入保留 2 位
  });

  it("结算方式一计入倍率", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    setHand(g, 0, []);
    const hCard = defToCard({ id: "E-H", type: "element", name: "H", count: 1, ph: 0.1 }, "E-H-x");
    g.board = [{ card: hCard, playerId: 1, value: 0 }];
    p0.addPenalty({ id: "px", defId: "P04", name: "pH×1.5", effect: "ph:x1.5", duration: "permanent", roundsLeft: null, acquiredRound: 1 });
    g.cannotPlay();
    const before = p0.ph;
    g.settle(1);
    expect(p0.ph).toBeCloseTo(before + 0.15); // 0.1 × 1.5
  });
});

describe("摸两张 = 再摸两张粉牌（已确认）", () => {
  it("结算方式二触发 draw2 时再摸两张惩罚牌", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const sym = p0.cardsOfType("symbol")[0]!;
    setHand(g, 0, [sym]);
    const draw2 = allCards.find((c) => c.effect === "draw2")!;
    const heavy = allCards.find((c) => c.effect === "heavy")!;
    // Deck.draw 从队尾弹出：先抽到 draw2（触发再摸两张），再抽到 heavy
    g.decks.penalty.pile = [heavy, draw2];
    g.decks.penalty.discard = [];
    g.cannotPlay();
    g.settle(2, sym.instanceId);
    expect(p0.hasPenalty("heavy")).toBe(true); // draw2 后再摸到的粉牌被执行
    expect(g.decks.penalty.remaining).toBe(0); // 两张粉牌都消耗
  });
});

describe("完整对局冒烟（验收 1）", () => {
  it("模拟若干回合不死循环", () => {
    const g = makeGame(2);
    let guard = 0;
    while (g.phase !== "game-over" && guard < 400) {
      guard++;
      g.tick();
      if (g.phase === "turn-start") {
        g.finishTurnStart();
      } else if (g.phase === "play") {
        const plays = g.legalPlays();
        if (plays.length) {
          const r = g.playCard(plays[0]!.cardId, { element: plays[0]!.element, value: plays[0]!.value });
          if (!r.ok) {
            // 理论上不应发生；兜底走结算避免卡死
            g.cannotPlay();
          }
        } else {
          const c = g.cannotPlay();
          if (!c.ok) break;
        }
      } else if (g.phase === "settlement") {
        const opts = g.settlementOptions();
        const m = opts.method1 ? 1 : 2;
        const discard = m === 2 ? g.currentPlayer.hand[0]?.instanceId : undefined;
        g.settle(m, discard);
      } else if (g.phase === "vote") {
        for (let i = 0; i < g.players.length; i++) g.castVote(i, "continue");
      }
    }
    expect(guard).toBeLessThan(400);
    if (g.phase === "game-over") {
      expect(g.gameOver).toBeTruthy();
    }
  });
});

describe("阶段类型", () => {
  it("phase 类型合法", () => {
    const g = makeGame(2);
    const valid: GamePhase[] = ["turn-start", "play", "settlement", "vote", "game-over"];
    expect(valid).toContain(g.phase);
  });
});

describe("评审修复回归", () => {
  it("C1: 投票中存档读档可继续投票（不死锁）", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    g.playCard(g.currentPlayer.cardsOfType("element")[0]!.instanceId);
    g.finishTurnStart();
    g.challenge();
    expect(g.phase).toBe("vote");
    const json = serializeGame(g);
    const loaded = deserializeGame(json, cardData, index);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const g2 = loaded.game;
    expect(g2.phase).toBe("vote");
    expect(g2.vote).toBeTruthy();
    g2.castVote(0, "continue");
    g2.castVote(1, "continue");
    expect(g2.phase).not.toBe("vote");
  });

  it("C1b: 载入 phase=vote 但缺投票会话的存档被拒绝", () => {
    const g = makeGame(2);
    const json = serializeGame(g).replace(/"phase":"turn-start"/, '"phase":"vote"');
    const loaded = deserializeGame(json, cardData, index);
    expect(loaded.ok).toBe(false);
  });

  it("C2: 打出借来的牌后借贷解除、市场补牌、不再逾期计 pH", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    const slot = g.market.slots[0]!;
    const pledge = allCards.find((c) => c.type === "element" && c.element !== slot.card!.element)!;
    setHand(g, 0, [pledge]);
    expect(g.borrow(0, pledge.instanceId).ok).toBe(true);
    const borrowed = p0.borrowedCard!;
    g.finishTurnStart();
    g.currentPlayerIdx = 0;
    g.phase = "play";
    const r = g.playCard(borrowed.instanceId);
    expect(r.ok).toBe(true);
    expect(p0.borrowedCard).toBeNull();
    expect(g.market.slots[0]!.card).toBeTruthy(); // 市场已补牌
    expect(g.canEnterMarket()).toBe(true);
    const before = p0.ph;
    g.round = 99;
    g.phase = "turn-start";
    g.checkTurnStart();
    expect(p0.ph).toBe(before); // 不再重复计 pH
  });

  it("I1: 限期惩罚按持有者完整回合递减（当轮获取不计）", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    p0.addPenalty({ id: "mo", defId: "P09", name: "只出金属", effect: "metal-only", duration: "rounds", roundsLeft: 3, acquiredRound: g.round });
    // 第 1 轮 p0 回合：打出金属牌（Fe）结束回合
    const fe = allCards.find((c) => c.type === "element" && c.element === "Fe")!;
    p0.hand = [fe];
    g.finishTurnStart();
    g.playCard(fe.instanceId);
    expect(p0.penalties[0]!.roundsLeft).toBe(3); // 当轮获取不减
    // 第 2 轮 p0 回合：再打一张金属牌 → 减 1
    g.round = 2;
    g.currentPlayerIdx = 0;
    g.board = [];
    g.phase = "turn-start";
    const cu = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    p0.hand = [cu];
    g.finishTurnStart();
    g.playCard(cu.instanceId);
    expect(p0.penalties[0]!.roundsLeft).toBe(2);
  });

  it("I2: 空手牌 + 只摸惩罚（只能方式二）可完成结算", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    p0.addPenalty({ id: "po", defId: "P13", name: "只摸惩罚", effect: "pink-only", duration: "permanent", roundsLeft: null, acquiredRound: 1 });
    g.finishTurnStart();
    p0.hand = [];
    const opts = g.settlementOptions();
    expect(opts).toEqual({ method1: false, method2: true });
    g.cannotPlay();
    const r = g.settle(2); // 不指定弃牌（手牌为空）
    expect(r.ok).toBe(true);
    expect(p0.penalties.length).toBeGreaterThan(0); // 吃了粉牌
  });

  it("D-26: 降级烧杯后 pH ≥ 新容量立即淘汰", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    p0.ph = 3.0;
    g.finishTurnStart();
    const sym = p0.cardsOfType("symbol")[0]!;
    p0.hand = [sym];
    const beaker = allCards.find((c) => c.effect === "beaker:-1")!;
    g.decks.penalty.pile = [beaker];
    g.decks.penalty.discard = [];
    g.cannotPlay();
    g.settle(2, sym.instanceId);
    expect(p0.beakerCapacity).toBe(3);
    expect(g.phase).toBe("game-over");
    expect(g.gameOver?.loserId).toBe(0);
  });

  it("FR-3.5.5: 投票超时未投视为弃权（平局→可继续）", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    g.playCard(g.currentPlayer.cardsOfType("element")[0]!.instanceId);
    g.finishTurnStart();
    g.challenge();
    expect(g.phase).toBe("vote");
    g.castVote(0, "unreasonable");
    g.tick(Date.now() + 100_000); // 注入超时
    expect(g.phase).not.toBe("vote");
  });

  it("D-17: 牌堆抽空自动洗回弃牌堆", () => {
    const g = makeGame(2);
    const deck = g.decks.element;
    const [a, b, ...rest] = deck.pile;
    deck.pile = [a!, b!];
    const c1 = deck.draw(g.rng);
    expect(c1).toBeTruthy();
    deck.pile = [];
    deck.discard = rest.slice(0, 3);
    const c2 = deck.draw(g.rng);
    expect(c2).toBeTruthy(); // 洗回弃牌堆
    expect(deck.remaining + deck.discardCount).toBe(2); // 洗回的 3 张中已抽 1 张
  });
});

describe("技能系统（FR-3.8，D-32 独占分配 + issue：#2 修订）", () => {
  it("开启技能且未提供分配时自动按座位分配；未分配技能不可用", () => {
    const g = makeGame(2, { skillsEnabled: true });
    // 6 技能轮流：p0 → peek-reorder，p1 → ph10-number
    expect(g.config.skillAssignments).toMatchObject({ "peek-reorder": 0, "ph10-number": 1 });
    expect(g.canUseSkill("peek-reorder")).toEqual({ ok: true });
    expect(g.canUseSkill("ph10-number").ok).toBe(false); // 已分配给 p1
    expect(g.canUseSkill("no-market").ok).toBe(false); // 未分配
  });

  it("看牌重排：任意牌堆顶 3 张、任意调换顺序（issue：#2-1）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "peek-reorder": 0 } });
    const p0 = g.players[0]!;
    g.finishTurnStart();
    const before = g.decks.number.pile.length;
    const r = g.useSkill("peek-reorder", { deck: "number" });
    expect(r.ok).toBe(true);
    expect(g.skillPending?.deck).toBe("number");
    expect(g.skillPending?.peeked).toHaveLength(3);
    expect(g.decks.number.pile.length).toBe(before - 3);
    const [a, b, c] = g.skillPending!.peeked;
    // 任意顺序：顶部 → a, 中间 → c, 底部 → b
    expect(g.skillResolve({ order: [a!.instanceId, c!.instanceId, b!.instanceId] }).ok).toBe(true);
    expect(g.skillPending).toBeNull();
    expect(g.decks.number.pile.length).toBe(before);
    const top = g.decks.number.pile[g.decks.number.pile.length - 1]!;
    expect(top.instanceId).toBe(a!.instanceId);
    const mid = g.decks.number.pile[g.decks.number.pile.length - 2]!;
    expect(mid.instanceId).toBe(c!.instanceId);
    expect(g.decks.number.pile[g.decks.number.pile.length - 3]!.instanceId).toBe(b!.instanceId);
  });

  it("ph10 当数字：非 H 元素可当数字打出（O 0.2 → 2）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "ph10-number": 1 } });
    g.currentPlayerIdx = 1;
    g.phase = "play";
    const p1 = g.currentPlayer;
    const cu = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    g.board = [{ card: cu, playerId: 0, value: 0 }]; // 场上已有 Cu，保证数字牌可落
    const o = allCards.find((c) => c.type === "element" && c.element === "O")!;
    p1.hand = [o];
    expect(g.useSkill("ph10-number").ok).toBe(true);
    const ph10Opts = g.legalPlays().filter((x) => x.skill === "ph10");
    expect(ph10Opts).toHaveLength(1);
    expect(ph10Opts[0]!.value).toBe(2); // O 0.2 → 2
    const played = g.playCard(ph10Opts[0]!.cardId, { value: 2 });
    expect(played.ok).toBe(true);
    expect(g.board[g.board.length - 1]!.value).toBe(2);
    expect(g.board[g.board.length - 1]!.asNumber).toBe(true);
  });

  it("ph10：选择 H（pH=0.1）视为跳过本回合出牌（issue：#2-2）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "ph10-number": 1 } });
    g.currentPlayerIdx = 1;
    g.phase = "play";
    const p1 = g.currentPlayer;
    const cu = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    g.board = [{ card: cu, playerId: 0, value: 0 }];
    const h = allCards.find((c) => c.type === "element" && c.element === "H")!;
    p1.hand = [h];
    expect(g.useSkill("ph10-number").ok).toBe(true);
    // H 不再作为数字 1 打出（0.1 → 跳过）
    expect(g.legalPlays().some((o) => o.skill === "ph10" && o.value === 1)).toBe(false);
    const skipOpt = g.legalPlays().find((o) => o.skill === "ph10-skip");
    expect(skipOpt).toBeTruthy();
    expect(g.playCard(h.instanceId, { ph10Skip: true }).ok).toBe(true);
    expect(g.board).toHaveLength(1); // H 未落场
    // 用元素牌代替数字牌：H 必须打出（弃入弃牌堆）
    expect(g.players[1]!.hand.map((c) => c.instanceId)).not.toContain(h.instanceId);
    expect(g.decks.element.discard.some((c) => c.instanceId === h.instanceId)).toBe(true);
    expect(g.currentPlayerIdx).toBe(0); // 轮到下一位
  });

  it("看牌抽/弃：指定一人查看 3 张元素，抽取一张并给出同类牌（issue：#2-3）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "peek-draw": 0 } });
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const o = allCards.find((c) => c.type === "element" && c.element === "O")!;
    const n = allCards.find((c) => c.type === "element" && c.element === "N")!;
    const s = allCards.find((c) => c.type === "element" && c.element === "S")!;
    const giveEl = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    setHand(g, 1, [o, n, s]);
    setHand(g, 0, [giveEl]);
    const r = g.useSkill("peek-draw", { targetPlayerId: 1, category: "element" });
    expect(r.ok).toBe(true);
    expect(g.skillPending?.peeked).toHaveLength(3);
    // 拿走 O，给出 Cu（同类元素）
    expect(g.skillResolve({ take: o.instanceId, give: giveEl.instanceId }).ok).toBe(true);
    expect(g.players[0]!.hand.map((c) => c.instanceId)).toContain(o.instanceId); // 取走给自己
    expect(g.players[1]!.hand.map((c) => c.instanceId)).toContain(giveEl.instanceId); // 给其同类牌
    expect(g.players[1]!.hand.map((c) => c.instanceId)).not.toContain(o.instanceId);
  });

  it("看牌抽/弃：查看 2 张数字并弃一张（issue：#2-3）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "peek-draw": 0 } });
    g.finishTurnStart();
    const n2 = allCards.find((c) => c.type === "number" && c.value === 2)!;
    const n3 = allCards.find((c) => c.type === "number" && c.value === 3)!;
    setHand(g, 1, [n2, n3]);
    expect(g.useSkill("peek-draw", { targetPlayerId: 1, category: "number" }).ok).toBe(true);
    expect(g.skillPending?.peeked).toHaveLength(2);
    expect(g.skillResolve({ discard: n3.instanceId }).ok).toBe(true);
    expect(g.players[1]!.hand.map((c) => c.instanceId)).not.toContain(n3.instanceId);
    expect(g.decks.number.discard.some((c) => c.instanceId === n3.instanceId)).toBe(true);
  });

  it("mix 混用：O/I/N/K 互相替代", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "mix-ink": 0 } });
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const o = allCards.find((c) => c.type === "element" && c.element === "O")!;
    p0.hand = [o];
    expect(g.useSkill("mix-ink").ok).toBe(true);
    const mixOpts = g.legalPlays().filter((x) => x.skill === "mix");
    expect(mixOpts.map((x) => x.element).sort()).toEqual(["I", "K", "N"]);
  });

  it("禁市场：目标玩家本轮不能进市场，发动者不受影响（issue：#2-5）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "no-market": 0 } });
    const p0 = g.players[0]!;
    const m0 = g.market.slots[0]!.card!;
    p0.hand = [allCards.find((c) => c.type === "element" && c.element !== m0.element)!];
    expect(g.useSkill("no-market", { targetPlayerId: 1 }).ok).toBe(true);
    expect(g.canEnterMarket()).toBe(true); // 发动者不受影响
    g.currentPlayerIdx = 1;
    g.phase = "turn-start";
    expect(g.canEnterMarket()).toBe(false); // 目标玩家被禁
    g.currentPlayerIdx = 0;
    g.phase = "turn-start";
    expect(g.canEnterMarket()).toBe(true);
  });



  it("冷却按发动者完成回合递减（含技能CD+三轮惩罚）", () => {
    const g = makeGame(2, { skillsEnabled: true, skillAssignments: { "ph10-number": 0 } });
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    expect(g.useSkill("ph10-number").ok).toBe(true);
    expect(p0.skillCooldown("ph10-number")).toBe(3);
    // p0 完成一回合
    const el = p0.hand.find((c) => c.type === "element")!;
    g.playCard(el.instanceId);
    expect(p0.skillCooldown("ph10-number")).toBe(2);
    // 冷却结束后才可再次发动
    p0.skillCooldowns = {};
    expect(g.phase).toBe("turn-start");
    // 带惩罚
    const p1 = g.players[1]!;
    p1.addPenalty({ id: "cd", defId: "P15", name: "技能CD+三轮", effect: "skill-cd+3", duration: "permanent", roundsLeft: null, acquiredRound: 1 });
    p1.skillCooldowns = {};
    g.config.skillAssignments = { ...g.config.skillAssignments, "no-market": 1 };
    g.currentPlayerIdx = 1;
    g.phase = "turn-start";
    g.finishTurnStart();
    expect(g.useSkill("no-market", { targetPlayerId: 0 }).ok).toBe(true);
    expect(p1.skillCooldown("no-market")).toBe(3 + 3);
  });

  it("禁化学式：目标玩家不可打出被禁化学式，其余牌不受限（issue：#2-6）", () => {
    const g = makeGame(3, { skillsEnabled: true, skillAssignments: { "no-chemistry": 0 } });
    expect(g.useSkill("no-chemistry", { targetPlayerId: 1, bannedFormula: "CO2", suggestion: "可打 CO" }).ok).toBe(true);
    expect(g.noChemistry?.banned).toEqual({ C: 1, O: 2 });
    expect(g.noChemistry?.suggestion).toBe("可打 CO");
    // 非法被禁化学式被拒绝
    expect(g.useSkill("no-chemistry", { targetPlayerId: 1, bannedFormula: "Xx9" }).ok).toBe(false);
    const c = allCards.find((x) => x.type === "element" && x.element === "C")!;
    const o = allCards.find((x) => x.type === "element" && x.element === "O")!;
    const n2 = allCards.find((x) => x.type === "number" && x.value === 2)!;
    // 目标玩家 p1：场上 O+C，打出数字 2 → 第一个数字分配给第一个元素 O → {C:1,O:2} = CO2 被禁
    g.board = [{ card: o, playerId: 0, value: 0 }, { card: c, playerId: 0, value: 0 }];
    g.currentPlayerIdx = 1;
    g.phase = "play";
    g.players[1]!.hand = [n2];
    const r = g.playCard(n2.instanceId);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("禁化学式");
    // 非目标玩家 p0：同样局面可正常打出 CO2
    g.players[1]!.hand = [];
    g.players[0]!.hand = [n2];
    g.currentPlayerIdx = 0;
    g.phase = "play";
    const r0 = g.playCard(n2.instanceId);
    expect(r0.ok).toBe(true); // CO2 合法且未被禁
  });
});

describe("质疑：可选质疑者/被质疑者（issue：#9）", () => {
  it("在其他玩家回合由任意玩家发动，指定质疑者与被质疑者", () => {
    const g = makeGame(3, { seatOrder: [0, 1, 2] });
    g.finishTurnStart();
    g.playCard(g.currentPlayer.cardsOfType("element")[0]!.instanceId);
    g.finishTurnStart(); // p1 出牌阶段
    // p2 质疑 p0
    const r = g.challenge(2, 0);
    expect(r.ok).toBe(true);
    expect(g.vote?.challengerPlayerId).toBe(2);
    expect(g.vote?.targetPlayerId).toBe(0);
    // 质疑自己被拒绝
    expect(g.challenge(1, 1).ok).toBe(false);
  });

  it("玩家质疑判不合理：被质疑者吃粉牌后清场，下一位开始", () => {
    const g = makeGame(2);
    g.finishTurnStart();
    const p0 = g.currentPlayer;
    const e = p0.cardsOfType("element")[0]!;
    g.playCard(e.instanceId);
    g.finishTurnStart(); // p1 回合开始
    expect(g.challenge(1, 0).ok).toBe(true);
    expect(g.phase).toBe("vote");
    g.castVote(0, "unreasonable");
    g.castVote(1, "unreasonable");
    expect(g.phase).toBe("turn-start");
    expect(g.board).toHaveLength(0); // 清空进入新方程式
    expect(g.round).toBe(2);
    expect(g.currentPlayerIdx).toBe(1); // 被质疑者 p0 的下一位
    expect(g.players[0]!.penalties.length).toBeGreaterThan(0); // 吃了粉牌
  });
});

describe("当元素已打过时允许冒险（issue：#10）", () => {
  it("重复元素出牌落场并触发投票；判不合理回滚并清场", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    const cu = allCards.find((c) => c.type === "element" && c.element === "Cu")!;
    const cu2 = allCards.find((c) => c.type === "element" && c.element === "Cu" && c.instanceId !== cu.instanceId)!;
    g.board = [{ card: cu, playerId: 0, value: 0 }]; // 场上已有 Cu
    g.currentPlayerIdx = 0;
    g.phase = "play";
    p0.hand = [cu2];
    // 再打一张 Cu → 冒险出牌 + 投票
    const r = g.playCard(cu2.instanceId);
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("vote");
    expect(g.board.map((t) => t.card.instanceId)).toContain(cu2.instanceId);
    // 判不合理 → 回滚 + 吃粉牌 + 清场
    g.castVote(0, "unreasonable");
    g.castVote(1, "unreasonable");
    expect(g.phase).toBe("turn-start");
    expect(g.board).toHaveLength(0);
    // 回滚后的 cu2 被强制方式二当作弃牌弃掉（自动弃手牌第一张）
    expect(g.decks.element.discard.some((c) => c.instanceId === cu2.instanceId)).toBe(true);
  });
});

describe("替代元素导致场上同元素（issue：#5）", () => {
  it("限制牌当作 Fe 打出后，真 Fe 视为重复元素 → 冒险出牌+投票；可继续则组成按替代元素累加", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    const cAsFe = allCards.find((c) => c.type === "element" && c.name.startsWith("C-仅非金属，Fe"))!;
    const fe = allCards.find((c) => c.type === "element" && c.element === "Fe")!;
    g.board = [{ card: fe, playerId: 1, value: 0 }]; // 场上已有真 Fe
    g.currentPlayerIdx = 0;
    g.phase = "play";
    p0.hand = [cAsFe];
    // 限制牌当作 Fe 打出 → 与场上 Fe 重复 → 落场 + 全员投票
    const r = g.playCard(cAsFe.instanceId, { element: "Fe" });
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("vote");
    expect(g.board).toHaveLength(2);
    // 判可继续：组成按替代元素（Fe）累加
    g.castVote(0, "continue");
    g.castVote(1, "continue");
    expect(g.snapshot().parsed.current!.composition).toEqual({ Fe: 2 });
  });

  it("替代元素不再被记为卡面元素（如 Fe 不会变成 FeC）", () => {
    const g = makeGame(2);
    const p0 = g.players[0]!;
    const cAsFe = allCards.find((c) => c.type === "element" && c.name.startsWith("C-仅非金属，Fe"))!;
    g.currentPlayerIdx = 0;
    g.phase = "play";
    p0.hand = [cAsFe];
    const r = g.playCard(cAsFe.instanceId, { element: "Fe" });
    expect(r.ok).toBe(true);
    expect(g.phase).toBe("turn-start"); // 无投票：Fe 单质可覆盖，回合正常流转
    expect(g.snapshot().parsed.current!.composition).toEqual({ Fe: 1 });
  });
});

describe("组队模式（FR-3.9，二期）", () => {
  it("4 人 2 队：一队一杯，pH 共同累计", () => {
    const g = makeGame(4, { teamMode: true, teamSize: 2 });
    expect(g.teams.length).toBe(2);
    const t0 = g.teams[0]!;
    expect(t0.playerIds).toEqual([0, 1]);
    g.finishTurnStart();
    const p0 = g.players[0]!;
    p0.ph = 1.5; // 走队杯代理
    expect(t0.ph).toBe(1.5);
    expect(g.players[1]!.ph).toBe(1.5); // 队友读到同一队杯
    expect(g.players[2]!.ph).toBe(0); // 另一队独立
  });

  it("整队淘汰：队杯 pH ≥ 容量 → 整队结束", () => {
    const g = makeGame(4, { teamMode: true, teamSize: 2 });
    g.finishTurnStart();
    const p0 = g.players[0]!;
    p0.ph = 4.0; // 容量 4
    g.players[0]!.ph = 3.5;
    g.finishTurnStart();
    g.players[1]!.ph = 0.6; // 队杯 4.1 ≥ 4
    g.players[1]!.ph = 4.1;
    g.checkElimination();
    expect(g.phase).toBe("game-over");
    expect(g.gameOver?.loserName).toContain("1 队");
  });

  it("按队算轮：限期惩罚在队内全部成员完成回合后递减", () => {
    const g = makeGame(4, { teamMode: true, teamSize: 2, seatOrder: [0, 1, 2, 3] });
    const p0 = g.players[0]!;
    p0.addPenalty({ id: "mo", defId: "P09", name: "只出金属", effect: "metal-only", duration: "rounds", roundsLeft: 3, acquiredRound: 0 });
    const fe = allCards.find((c) => c.type === "element" && c.element === "Fe")!; // 金属，metal-only 可打
    const c0 = allCards.find((c) => c.type === "element" && c.element === "C")!;
    p0.hand = [fe];
    g.players[1]!.hand = [c0];
    const playFor = (idx: number) => {
      g.board = []; // 模拟轮结束后新化合物，避免跨回合累积触发投票
      g.currentPlayerIdx = idx;
      g.phase = "turn-start";
      g.finishTurnStart();
      const el = g.players[idx]!.hand.find((c) => c.type === "element" && (idx !== 0 || isMetal(c.element!)))!;
      const r = g.playCard(el.instanceId);
      expect(r.ok).toBe(true);
    };
    // p0 完成回合：队友 p1 未完成 → 队轮 0，不减
    playFor(0);
    expect(g.teamRound(p0)).toBe(0);
    expect(p0.penalties[0]!.roundsLeft).toBe(3);
    // p1 完成回合 → 队轮 1
    playFor(1);
    expect(g.teamRound(p0)).toBe(1);
    // p0 再完成一回合 → 递减
    playFor(0);
    expect(p0.penalties[0]!.roundsLeft).toBe(2);
  });
});
