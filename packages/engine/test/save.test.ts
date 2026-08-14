import { describe, it, expect } from "vitest";
import { Game } from "../src/game";
import { CompoundIndex, type CompoundIndexData } from "../src/compounds";
import { loadCards } from "../src/cards";
import { standardPreset } from "../src/config";
import { serializeGame, deserializeGame, checksum } from "../src/save";
import cardsData from "../../../data/cards.json";
import type { CardDataFile } from "../src/types";
const cardData = cardsData as CardDataFile;

const indexData = (await import("../../../data/compounds.index.json")).default as CompoundIndexData;
const index = CompoundIndex.fromData(indexData);
const allCards = loadCards(cardData);

function playSomeTurns(g: Game, n: number) {
  let guard = 0;
  while (n > 0 && guard < 100) {
    guard++;
    g.tick();
    if (g.phase === "turn-start") g.finishTurnStart();
    else if (g.phase === "play") {
      const plays = g.legalPlays();
      if (plays.length) {
        g.playCard(plays[0]!.cardId, { element: plays[0]!.element, value: plays[0]!.value });
        n--;
      } else {
        g.cannotPlay();
      }
    } else if (g.phase === "settlement") {
      const opts = g.settlementOptions();
      const m = opts.method1 ? 1 : 2;
      g.settle(m, m === 2 ? g.currentPlayer.hand[0]?.instanceId : undefined);
    } else if (g.phase === "vote") {
      for (let i = 0; i < g.players.length; i++) g.castVote(i, "continue");
    } else break;
  }
}

describe("存档/读档（FR-3.12 / D-18）", () => {
  it("序列化 → 反序列化状态一致", () => {
    const g = new Game(standardPreset(), { cards: allCards, compoundIndex: index }, 7);
    g.start();
    playSomeTurns(g, 4);
    const json = serializeGame(g);
    const loaded = deserializeGame(json, cardData, index);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const g2 = loaded.game;
    expect(g2.round).toBe(g.round);
    expect(g2.currentPlayerIdx).toBe(g.currentPlayerIdx);
    expect(g2.phase).toBe(g.phase);
    for (let i = 0; i < g.players.length; i++) {
      expect(g2.players[i]!.ph).toBe(g.players[i]!.ph);
      expect(g2.players[i]!.hand.map((c) => c.instanceId)).toEqual(g.players[i]!.hand.map((c) => c.instanceId));
    }
    expect(g2.board.map((t) => t.card.instanceId)).toEqual(g.board.map((t) => t.card.instanceId));
    expect(g2.market.slots.map((s) => s.card?.instanceId ?? null)).toEqual(g.market.slots.map((s) => s.card?.instanceId ?? null));
    // 读档后继续可玩
    playSomeTurns(g2, 2);
  });

  it("损坏存档被拒绝", () => {
    const g = new Game(standardPreset(), { cards: allCards, compoundIndex: index }, 7);
    g.start();
    const json = serializeGame(g);
    const corrupted = json.replace(/"(ph)":([0-9.]+)/, '"$1":99.9');
    const loaded = deserializeGame(corrupted, cardData, index);
    expect(loaded.ok).toBe(false);
  });

  it("版本不兼容被拒绝", () => {
    const g = new Game(standardPreset(), { cards: allCards, compoundIndex: index }, 7);
    g.start();
    const json = serializeGame(g).replace('"version":1', '"version":999');
    const loaded = deserializeGame(json, cardData, index);
    expect(loaded.ok).toBe(false);
  });

  it("checksum 稳定性", () => {
    expect(checksum("abc")).toBe(checksum("abc"));
    expect(checksum("abc")).not.toBe(checksum("abd"));
  });
});
