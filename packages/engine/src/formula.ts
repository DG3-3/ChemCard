/**
 * 化学式/方程式引擎（FR-3.3）
 *
 * 摆放规则（D-19，已确认）：
 * - 场上为线性牌序，与化学式书写顺序一致；每个化合物首牌必须是元素牌。
 * - **数字牌不必紧跟元素**：化合物内数字牌按打出顺序，依次分配给按打出顺序打出的元素
 *   （第 i 张数字牌 → 第 i 个元素；无数字的元素隐含下标 1）。
 *   例：Cu 2 O 5 H 2 C 与 Cu O H C 2 5 2 均解析为 {Cu:2, O:5, H:2, C:1}。
 * - 同一元素在一个化合物中只打一次（D-22）。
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
  /** 限制牌作为替代元素打出时的实际元素（卡面展示用，如 C-仅非金属,Fe 作 Fe） */
  asElement?: string;
  /** 技能「pH×10 当数字」：元素牌当作数字打出（卡面展示用） */
  asNumber?: boolean;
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

/**
 * 方程式元素种类守恒预判（D-28）：'=' 已出现后，若产物侧包含左侧（反应物侧）没有的
 * 元素种类，则该方程式**不可能**守恒（产物侧元素种类只会增加、不会减少），
 * 判系统不合法 → 允许落场并触发全员投票（FR-3.5.1）。
 * 反例（有救，不判非法）：C + O2 = C —— 产物侧 ⊂ 反应物侧，可继续补 O2 使其守恒。
 * 例：C = Si → 右侧含 Si 而左侧无 → 不可能守恒 ✓ 拦截。
 */
export function equationConservationBroken(tokens: BoardToken[], intent: PlayIntent): boolean {
  const parsed = parseBoard(tokens);
  if (!parsed.equalsPlayed) return false;
  const left = new Set<string>();
  for (const c of parsed.reactants) {
    for (const el of Object.keys(c.composition)) left.add(el);
  }
  const right = new Set<string>();
  for (const c of parsed.products) {
    for (const el of Object.keys(c.composition)) right.add(el);
  }
  // '=' 之后打出的元素必然进入产物侧
  if (intent.kind === "element") right.add(intent.element);
  for (const el of right) {
    if (!left.has(el)) return true;
  }
  return false;
}

/** 解析场上牌序 → 结构 */
export function parseBoard(tokens: BoardToken[]): ParsedBoard {
  const reactants: Compound[] = [];
  const products: Compound[] = [];
  let equalsPlayed = false;
  let current: Compound | null = null;
  let side: Compound[] = reactants;
  /** 当前化合物按打出顺序的元素列表 */
  let pendingElements: string[] = [];
  /** 当前化合物已分配的数字数量 */
  let numberCount = 0;

  const startCompound = (): Compound => {
    const c: Compound = {
      composition: {},
      cards: [],
      complete: false,
      covered: false,
      lastPlayerId: -1,
    };
    side.push(c);
    current = c;
    pendingElements = [];
    numberCount = 0;
    return c;
  };

  const closeCompound = () => {
    // 未分配到数字的元素 → 隐含下标 1
    if (current) {
      for (const el of pendingElements.slice(numberCount)) {
        if (current.composition[el] === undefined) current.composition[el] = 1;
      }
    }
  };

  for (const token of tokens) {
    const card = token.card;
    if (card.type === "symbol") {
      closeCompound();
      if (card.symbol === "=") {
        equalsPlayed = true;
        side = products;
        current = null;
      } else {
        current = null; // '+'
      }
    } else if (card.type === "element") {
      if (!current) current = startCompound();
      // D-22：同一元素只打一次
      if (current.composition[card.element!] !== undefined) {
        throw new Error("同一元素在一个化合物中只能打一次");
      }
      pendingElements.push(card.element!);
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    } else if (card.type === "number") {
      if (!current) throw new Error("数字牌前无化合物");
      // D-19：第 numberCount 张数字牌分配给第 numberCount 个元素
      if (numberCount >= pendingElements.length) {
        throw new Error("数字牌数量超过该化合物的元素数量");
      }
      const target = pendingElements[numberCount]!;
      current.composition[target] = token.value;
      numberCount++;
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    }
  }
  closeCompound();

  return { reactants, products, equalsPlayed, current, cards: tokens.map((t) => t.card) };
}

/** 评估化合物合法性状态（complete = 精确匹配；covered = 前缀覆盖） */
export function evaluateBoard(parsed: ParsedBoard, ctx: FormulaContext): void {
  for (const c of [...parsed.reactants, ...parsed.products]) {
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
    // 元素牌：轮首 / 符号之后 / 任意位置均可摆放（结构上无限制），但同元素只打一次
    const parsed = parseBoard(tokens);
    const cur = parsed.current;
    if (cur && cur.composition[intent.element] !== undefined) {
      return { ok: false, reason: `元素 ${intent.element} 已在当前化合物中出现过` };
    }
    return { ok: true };
  }

  if (intent.kind === "number") {
    const parsed = parseBoard(tokens);
    const cur = parsed.current;
    // 数字数不得超过已打出的元素数（化合物首牌必须是元素，D-19）
    if (!cur || cur.cards.filter((c) => c.type === "element").length <= cur.cards.filter((c) => c.type === "number").length) {
      return { ok: false, reason: "数字牌数量超过该化合物的元素数量" };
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
  try {
    const parsed = parseBoard(all);
    return parsed.current?.composition ?? null;
  } catch {
    // 结构非法（如同元素重复）→ null
    return null;
  }
}
