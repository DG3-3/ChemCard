import { describe, it, expect, beforeEach } from "vitest";
import { Game, type GamePhase } from "../src/game";
import { CompoundIndex, type CompoundIndexData } from "../src/compounds";
import { loadCards } from "../src/cards";
import { standardPreset } from "../src/config";
import cardsData from "../../../data/cards.json";
import type { CardDataFile } from "../src/types";
const cardData = cardsData as CardDataFile;
import { defToCard } from "../src/cards";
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
    const pledge = p0.cardsOfType("element")[0]!;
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
    const pledge = p0.cardsOfType("element")[0]!;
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
