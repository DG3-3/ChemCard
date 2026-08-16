/**
 * 化学式/方程式引擎（FR-3.3）
 *
 * 摆放规则（用户修订）：
 * - 场上为线性牌序；每个化合物**首牌必须是元素牌**（结构约束）。
 * - 首牌之后**顺序完全自由**（元素/数字可任意交错打出）。
 * - **总体合法性 = 存在一种「数字→元素」的分配**（每张数字用一次、每元素至多一张数字），
 *   使全部元素与数字能组成一个真实化合物（前缀覆盖可继续；精确匹配可封口）。
 *   例：H 2 4 S O 与 H 2 S O 4 均可解析为 {H:2, S:1, O:4}（H₂SO₄）；
 *   Cu 2 3（数字多于元素）无法分配 → 不可解析（不能作 Cu₅，需一张 5）。
 * - 无数字的元素下标 = 出现次数（D-34 重复出现隐含累加）；有数字的元素下标 = 数字值。
 * - 同元素重复打出允许冒险落场并触发投票（D-34）。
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

/** 解析场上牌序 → 结构（自由分配模型）：每化合物收集去重元素/出现次数/数字列表；
 *  composition 先用「默认分配」（第 i 张数字 → 第 i 个元素）填充供展示，
 *  合法性判定由 evaluateBoard/evaluateCompound 以存在性分配完成。 */
export function parseBoard(tokens: BoardToken[]): ParsedBoard {
  const reactants: Compound[] = [];
  const products: Compound[] = [];
  let equalsPlayed = false;
  let current: Compound | null = null;
  let side: Compound[] = reactants;

  const startCompound = (): Compound => {
    const c: Compound = {
      composition: {},
      cards: [],
      complete: false,
      covered: false,
      lastPlayerId: -1,
      elementList: [],
      occurrence: {},
      digitList: [],
    };
    side.push(c);
    current = c;
    return c;
  };

  for (const token of tokens) {
    const card = token.card;
    if (card.type === "symbol") {
      if (card.symbol === "=") {
        equalsPlayed = true;
        side = products;
        current = null;
      } else {
        current = null; // '+'
      }
    } else if (card.type === "element") {
      if (!current) current = startCompound();
      // 替代元素（限制牌/混用技能）按**打出时的元素**计入化合物（D-35）
      const el = token.asElement ?? card.element!;
      if (current.occurrence[el] === undefined) {
        current.elementList.push(el);
        current.occurrence[el] = 0;
      }
      current.occurrence[el]++;
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    } else if (card.type === "number") {
      if (!current) throw new Error("数字牌前无化合物");
      current.digitList.push(token.value);
      current.cards.push(card);
      current.lastPlayerId = token.playerId;
    }
  }

  // 默认分配（展示用）：有数字的元素 = 数字值（第 i 张数字 → 第 i 个元素）；无数字 = 出现次数；
  // 数字多于元素（不可解析）时保持出现次数基础值（covered/complete 恒 false）。
  for (const c of [...reactants, ...products]) {
    for (const el of c.elementList) c.composition[el] = c.occurrence[el]!;
    c.digitList.forEach((v, i) => {
      const el = c.elementList[i];
      if (el !== undefined) c.composition[el] = v;
    });
  }

  return { reactants, products, equalsPlayed, current, cards: tokens.map((t) => t.card) };
}

/**
 * 评估单个化合物的合法状态（自由分配模型）：枚举「数字→元素」单射分配，
 * 只要存在一种分配使组成被真实化合物前缀覆盖/精确匹配即 covered/complete。
 * 找到匹配时回填 composition 为最佳匹配组成（供展示与禁化学式判定）。
 */
export function evaluateCompound(c: Compound, ctx: FormulaContext): void {
  const { elementList, digitList, occurrence } = c;
  if (digitList.length > elementList.length) {
    c.covered = false;
    c.complete = false;
    return;
  }
  const m = elementList.length;
  const n = digitList.length;
  const used = new Array<boolean>(m).fill(false);
  const assign = new Array<number>(n).fill(-1);
  let bestExact: Composition | null = null;
  let bestCover: Composition | null = null;
  const build = (): Composition => {
    const out: Composition = {};
    elementList.forEach((el, i) => {
      let v = occurrence[el]!;
      for (let k = 0; k < n; k++) {
        if (assign[k] === i) {
          v = digitList[k]!;
          break;
        }
      }
      out[el] = v;
    });
    return out;
  };
  const dfs = (k: number): void => {
    if (k === n) {
      const comp = build();
      if (ctx.hasExact(comp)) {
        if (!bestExact) bestExact = comp;
      } else if (ctx.hasCover(comp) && !bestCover) {
        bestCover = comp;
      }
      return;
    }
    for (let i = 0; i < m; i++) {
      if (used[i]) continue;
      used[i] = true;
      assign[k] = i;
      dfs(k + 1);
      used[i] = false;
      assign[k] = -1;
    }
  };
  dfs(0);
  c.complete = bestExact !== null;
  c.covered = bestExact !== null || bestCover !== null;
  if (bestExact) c.composition = bestExact;
  else if (bestCover) c.composition = bestCover;
}

/** 评估化合物合法性状态（complete = 存在精确匹配；covered = 存在前缀覆盖） */
export function evaluateBoard(parsed: ParsedBoard, ctx: FormulaContext): void {
  for (const c of [...parsed.reactants, ...parsed.products]) {
    evaluateCompound(c, ctx);
  }
}

/**
 * 检查一次出牌是否被允许。
 * - 结构违规（首牌非元素/数字无化合物/等号重复）：直接拒绝（ok=false）
 * - 化学违规（无法凑成真实化合物）：允许落场（ok=true, vote=true，随后触发投票）
 */
export function checkPlay(tokens: BoardToken[], intent: PlayIntent, ctx: FormulaContext): PlayCheck {
  if (intent.kind === "element") {
    // 元素牌：轮首 / 符号之后 / 任意位置均可摆放（结构上无限制）
    const parsed = parseBoard(tokens);
    const cur = parsed.current;
    if (cur && cur.composition[intent.element] !== undefined) {
      // 同元素重复打出（D-22/D-34）：允许冒险落场并触发全员投票
      return { ok: true, vote: true, reason: `元素 ${intent.element} 已在当前化合物中出现过` };
    }
    return { ok: true };
  }

  if (intent.kind === "number") {
    const parsed = parseBoard(tokens);
    const cur = parsed.current;
    // 数字牌必须落在已有化合物上（化合物首牌必须是元素）；数量/位置不限制（自由分配模型）
    if (!cur) {
      return { ok: false, reason: "数字牌前没有化合物" };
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
  if (!current || current.elementList.length === 0) {
    return { ok: false, reason: "场上没有可封口的化合物" };
  }
  // 存在性判定：当前化合物是否存在精确匹配的分配（否则冒险落场+投票）
  evaluateCompound(current, ctx);
  if (!current.complete) {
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

export interface CompositionAfter {
  /** 最佳匹配组成（存在可覆盖分配时的匹配组成；未覆盖时 = 默认分配组成） */
  composition: Composition | null;
  /** 数字多于元素（暂不可解析）：放行不投票，等元素补齐后再判定 */
  overflow: boolean;
  /** 是否存在可覆盖的分配 */
  covered: boolean;
}

/** 该牌落场后的目标化合物评估（自由分配模型）；符号牌返回 null */
export function compositionAfter(tokens: BoardToken[], intent: PlayIntent, ctx: FormulaContext): CompositionAfter {
  if (intent.kind === "symbol") return { composition: null, overflow: false, covered: false };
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
  let parsed: ParsedBoard;
  try {
    parsed = parseBoard(all);
  } catch {
    return { composition: null, overflow: false, covered: false };
  }
  const cur = parsed.current;
  if (!cur) return { composition: null, overflow: false, covered: false };
  if (cur.digitList.length > cur.elementList.length) {
    // 数字过多：暂不可解析（如 H 2 4 打 4 时元素未补全），放行等待元素
    return { composition: cur.composition, overflow: true, covered: false };
  }
  evaluateCompound(cur, ctx);
  return { composition: cur.covered ? cur.composition : null, overflow: false, covered: cur.covered };
}
