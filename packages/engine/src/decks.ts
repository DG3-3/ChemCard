/** 牌堆：抽牌/弃牌/抽空时洗回弃牌堆（FR-3.1.2 / FR-3.1.5） */

import type { Card, CardType } from "./types";
import type { RNG } from "./rng";

export class Deck {
  readonly type: CardType;
  /** 牌堆（顶部在末尾，便于 push/pop） */
  pile: Card[] = [];
  /** 弃牌堆 */
  discard: Card[] = [];

  constructor(type: CardType, cards: Card[] = []) {
    this.type = type;
    this.pile = [...cards];
  }

  get remaining(): number {
    return this.pile.length;
  }
  get discardCount(): number {
    return this.discard.length;
  }

  shuffle(rng: RNG): void {
    const a = this.pile;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
  }

  /** 抽一张；抽空时把弃牌堆洗回继续（D-17） */
  draw(rng: RNG): Card | null {
    if (this.pile.length === 0) {
      if (this.discard.length === 0) return null;
      this.pile = this.discard;
      this.discard = [];
      this.shuffle(rng);
    }
    return this.pile.pop()!;
  }

  addToDiscard(card: Card): void {
    this.discard.push(card);
  }
}
