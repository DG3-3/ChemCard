/**
 * 化学式/方程式引擎（FR-3.3）
 *
 * 摆放规则（D-19，已确认）：
 * - 场上为线性牌序，与化学式书写顺序一致；每个化合物首牌必须是元素牌。
 * - **数字牌不必紧跟元素**：化合物内数字牌按打出顺序，依次分配给按打出顺序打出的元素
 *   （第 i 张数字牌 → 第 i 个元素；无数字的元素隐含下标 1）。
 *   例：Cu 2 O 5 H 2 C 与 Cu O H C 2 5 2 均解析为 {Cu:2, O:5, H:2, C:1}。
 * - 同一元素在一个化合物中默认只打一次（D-22）；重复打出时**允许冒险落场并触发投票**（issue：#10），
 *   投票通过后下标按「各次出现累加」解析。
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
    // 未分配到数字的元素 → 隐含下标 1（重复出现时累加）
    if (current) {
      for (const el of pendingElements.slice(numberCount)) {
        current.composition[el] = (current.composition[el] ?? 0) + 1;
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
      // 替代元素（限制牌/混用技能）按**打出时的元素**计入化合物（issue：#5 修正：
      // 手牌被当作不同元素时，场上以替代元素计，避免同元素重复无法识别）
      const el = token.asElement ?? card.element!;
      pendingElements.push(el);
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    } else if (card.type === "number") {
      if (!current) throw new Error("数字牌前无化合物");
      // D-19：第 numberCount 张数字牌分配给第 numberCount 个元素；重复元素时累加
      if (numberCount >= pendingElements.length) {
        throw new Error("数字牌数量超过该化合物的元素数量");
      }
      const target = pendingElements[numberCount]!;
      current.composition[target] = (current.composition[target] ?? 0) + token.value;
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
    // 元素牌：轮首 / 符号之后 / 任意位置均可摆放（结构上无限制）
    const parsed = parseBoard(tokens);
    const cur = parsed.current;
    if (cur && cur.composition[intent.element] !== undefined) {
      // 同元素重复打出（D-22）：允许冒险落场并触发全员投票（issue：#10）
      return { ok: true, vote: true, reason: `元素 ${intent.element} 已在当前化合物中出现过` };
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
    // 未完成 → 允许冒险落场并触发全员投票（issue：#7）
    return { ok: true, vote: true, reason: "当前化合物未完成（需与真实化合物完全匹配）" };
  }
  if (intent.symbol === "=" && parsed.equalsPlayed) {
    return { ok: false, reason: "等号全场唯一" };
  }
  return { ok: true };
}

/** 全部化学元素符号（供化学式字符串解析，如「禁化学式」技能输入 CO2） */
export const ALL_ELEMENTS = new Set([
  "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne",
  "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca",
  "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
  "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr",
  "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn",
  "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd",
  "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb",
  "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg",
  "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th",
  "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm",
  "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds",
  "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
]);

/**
 * 解析化学式字符串（如 "CO2"、"Cu2O"）→ 元素组成；失败返回 null。
 * 不支持括号/水合物（UI 输入从简，非法输入直接拒绝）。
 */
export function parseComposition(formula: string): Composition | null {
  const s = formula.replace(/\s+/g, "");
  if (!s) return null;
  const comp: Composition = {};
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (!/[A-Z]/.test(ch)) return null;
    let sym = ch;
    if (i + 1 < s.length && /[a-z]/.test(s[i + 1]!)) {
      sym += s[i + 1];
      i++;
    }
    if (!ALL_ELEMENTS.has(sym)) return null;
    let n = 0;
    while (i + 1 < s.length && /\d/.test(s[i + 1]!)) {
      n = n * 10 + Number(s[i + 1]);
      i++;
    }
    comp[sym] = (comp[sym] ?? 0) + (n || 1);
    i++;
  }
  return Object.keys(comp).length ? comp : null;
}

/** 比较两份元素组成是否相等 */
export function compositionsEqual(a: Composition, b: Composition): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] ?? 0) !== (b[k] ?? 0)) return false;
  return true;
}

/** 该牌落场后的化合物组成（用于化学覆盖判定；符号牌返回 null） */
export function compositionAfter(tokens: BoardToken[], intent: PlayIntent): Composition | null {
  if (intent.kind === "symbol") return null;
  const all: BoardToken[] = [
    ...tokens,
    intent.kind === "element"
      ? {
          card: intent.card,
          playerId: 0,
          value: 0,
          // 替代元素同样带入组成（与 board token 一致）
          asElement: intent.element !== intent.card.element ? intent.element : undefined,
        }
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
