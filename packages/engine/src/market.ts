/** 市场：借牌/抵押/归还/逾期（FR-3.7） */

import type { Card } from "./types";

export interface MarketSlot {
  /** 市场牌（可借） */
  card: Card | null;
  /** 背面朝上顶替牌（不可借，FR-3.7.1） */
  replacement: Card | null;
}

export class Market {
  slots: MarketSlot[] = [];

  static create(cards: Card[]): Market {
    const m = new Market();
    m.slots = cards.map((card) => ({ card, replacement: null }));
    return m;
  }

  /** 可借出的槽位（有市场牌且无顶替牌） */
  borrowableSlots(): number[] {
    return this.slots
      .map((s, i) => (s.card && !s.replacement ? i : -1))
      .filter((i) => i >= 0);
  }

  /** 借牌：取走市场牌，放入背面顶替牌（FR-3.7.1） */
  borrow(slotIndex: number, replacement: Card): Card {
    const slot = this.slots[slotIndex];
    if (!slot || !slot.card || slot.replacement) {
      throw new Error("该市场槽位不可借");
    }
    const borrowed = slot.card;
    slot.card = null;
    slot.replacement = replacement;
    return borrowed;
  }

  /** 归还：抵回牌与背面顶替牌一同弃掉（FR-3.7.3），市场补牌由 game 负责 */
  returnBorrow(slotIndex: number): { returned: Card; replacement: Card } | null {
    const slot = this.slots[slotIndex];
    if (!slot || !slot.replacement) return null;
    const replacement = slot.replacement;
    slot.replacement = null;
    // 借走的牌永远不回到市场（它留在借牌者手中）
    return { returned: replacement, replacement };
  }

  /** 逾期：清掉顶替牌，市场补牌由 game 负责（FR-3.7.4） */
  clearReplacement(slotIndex: number): Card | null {
    const slot = this.slots[slotIndex];
    if (!slot || !slot.replacement) return null;
    const replacement = slot.replacement;
    slot.replacement = null;
    return replacement;
  }

  refill(slotIndex: number, card: Card): void {
    const slot = this.slots[slotIndex];
    if (!slot) throw new Error("槽位不存在");
    slot.card = card;
  }
}
