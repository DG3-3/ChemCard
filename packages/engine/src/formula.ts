/**
 * 化学式/方程式引擎（FR-3.3）
 *
 * 摆放规则（D-19 默认，待确认）：
 * - 场上为线性牌序，与化学式书写顺序一致（如 Cu₂(OH)₂CO₃ → [Cu][2][O][2][H][2][C][O][3]）。
 * - 数字牌是其「紧邻前方元素」（左侧）的下标；同一元素再次出现时下标累计（O=2+3=5）。
 * - 元素牌可重复打出（视为同一元素继续累计）；无数字时下标按 1 计。
 * - 化合物合法性 = 前缀覆盖（D-11）；符号封口需当前化合物与真实化合物精确匹配（D-10）。
 */

import type { Card, Composition, Compound, ParsedBoard } from "./types";

/** 一次出牌意图（由 game.ts 解析手牌条件后传入） */
export type PlayIntent =
  | { kind: "element"; card: Card; element: string; ph: number }
  | { kind: "number"; card: Card; value: number; effectiveValue?: number }
  | { kind: "symbol"; card: Card; symbol: "+" | "=" };

export interface BoardToken {
  card: Card;
  playerId: number;
  /** 数字牌实际计入的值（特殊4 可选 2/3；含玩家 number:+1 修正） */
  value: number;
}

export interface PlayCheck {
  ok: boolean;
  reason?: string;
  /** 结构合法但化学不合法 → 触发投票（FR-3.5.1） */
  vote?: boolean;
}

export interface FormulaContext {
  maxNumber: number;
  hasCover: (c: Composition) => boolean;
  hasExact: (c: Composition) => boolean;
}

/** 解析场上牌序 → 结构 */
export function parseBoard(tokens: BoardToken[]): ParsedBoard {
  const reactants: Compound[] = [];
  const products: Compound[] = [];
  let equalsPlayed = false;
  let current: Compound | null = null;
  let side: Compound[] = reactants;
  /** 待定元素：刚放置、尚未收到数字牌的元素（收不到数字则隐含下标 1） */
  let pendingElement: string | null = null;

  const startCompound = (): Compound => {
    const c: Compound = {
      composition: {},
      cards: [],
      complete: false,
      covered: false,
      waived: false,
      lastPlayerId: -1,
    };
    side.push(c);
    current = c;
    return c;
  };

  const flushPending = () => {
    if (pendingElement !== null && current) {
      current.composition[pendingElement] = (current.composition[pendingElement] ?? 0) + 1;
      pendingElement = null;
    }
  };

  for (const token of tokens) {
    const card = token.card;
    if (card.type === "symbol") {
      flushPending();
      if (card.symbol === "=") {
        equalsPlayed = true;
        side = products;
        current = null;
      } else {
        current = null; // '+'
      }
    } else if (card.type === "element") {
      flushPending();
      if (!current) current = startCompound();
      pendingElement = card.element!;
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    } else if (card.type === "number") {
      if (!current) throw new Error("数字牌前无化合物");
      if (pendingElement === null) throw new Error("数字牌必须紧跟元素牌");
      current.composition[pendingElement] = (current.composition[pendingElement] ?? 0) + token.value;
      pendingElement = null;
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    }
  }
  flushPending();

  return { reactants, products, equalsPlayed, current, cards: tokens.map((t) => t.card) };
}

/** 评估化合物合法性状态（complete = 精确匹配；covered = 前缀覆盖；waived 的化合物免化学检查） */
export function evaluateBoard(parsed: ParsedBoard, ctx: FormulaContext): void {
  for (const c of [...parsed.reactants, ...parsed.products]) {
    if (c.waived) {
      c.complete = false;
      c.covered = true;
      continue;
    }
    c.covered = ctx.hasCover(c.composition);
    c.complete = ctx.hasExact(c.composition);
  }
}

/**
 * 检查一次出牌是否被允许。
 * - 结构违规：直接拒绝（ok=false）
 * - 化学违规：允许落场（ok=true, vote=true，随后触发投票）
 */
export function checkPlay(tokens: BoardToken[], intent: PlayIntent, ctx: FormulaContext): PlayCheck {
  if (intent.kind === "element") {
    return { ok: true };
  }

  if (intent.kind === "number") {
    const prev = tokens[tokens.length - 1];
    if (!prev || prev.card.type !== "element") {
      return { ok: false, reason: "数字牌必须紧跟在元素牌之后" };
    }
    if (intent.value > ctx.maxNumber) {
      // 数字上限超限 → 允许落场但触发投票（FR-3.3.4）
      return { ok: true, vote: true, reason: `数字 ${intent.value} 超出数字上限 ${ctx.maxNumber}` };
    }
    return { ok: true };
  }

  // 符号牌
  const parsed = parseBoard(tokens);
  const current = parsed.current;
  if (!current || Object.keys(current.composition).length === 0) {
    return { ok: false, reason: "场上没有可封口的化合物" };
  }
  if (!ctx.hasExact(current.composition)) {
    return { ok: false, reason: "当前化合物未完成（需与真实化合物完全匹配）" };
  }
  if (intent.symbol === "=" && parsed.equalsPlayed) {
    return { ok: false, reason: "等号全场唯一" };
  }
  return { ok: true };
}

/** 该牌落场后的化合物组成（用于化学覆盖判定；符号牌返回 null） */
export function compositionAfter(tokens: BoardToken[], intent: PlayIntent): Composition | null {
  if (intent.kind === "symbol") return null;
  const all: BoardToken[] = [
    ...tokens,
    intent.kind === "element"
      ? { card: intent.card, playerId: 0, value: 0 }
      : { card: intent.card, playerId: 0, value: intent.effectiveValue ?? intent.value },
  ];
  const parsed = parseBoard(all);
  return parsed.current?.composition ?? null;
}
