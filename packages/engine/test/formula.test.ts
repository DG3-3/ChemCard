import { describe, it, expect } from "vitest";
import { defToCard } from "../src/cards";
import { checkPlay, compositionAfter, parseBoard, evaluateBoard, equationConservationBroken, type BoardToken } from "../src/formula";
import { CompoundIndex, type CompoundIndexData } from "../src/compounds";
import type { Card } from "../src/types";

const idx = CompoundIndex.fromData({
  version: 1,
  generatedAt: "",
  source: "fixture",
  stats: { totalEquations: 0, parsedEquations: 0, skippedEquations: 0, uniqueCompounds: 3, buildSeconds: 0 },
  compounds: [
    { e: ["Cu", "S"], s: { Cu: 1, S: 1 } },
    { e: ["Cu", "O", "S"], s: { Cu: 1, O: 4, S: 1 } },
    { e: ["C", "Cu", "H", "O"], s: { C: 1, Cu: 2, H: 2, O: 5 } },
    { e: ["H", "O", "S"], s: { H: 2, O: 4, S: 1 } },
  ],
} as CompoundIndexData);

const ctx = {
  maxNumber: 5,
  hasCover: (c: Record<string, number>) => idx.hasCover(c),
  hasExact: (c: Record<string, number>) => idx.hasExact(c),
};

function el(sym: string, ph = 0.3, name = sym): Card {
  return defToCard({ id: `E-${sym}`, type: "element", name, count: 1, ph }, `E-${sym}-1`);
}
function num(v: number, alias?: number[]): Card {
  return defToCard({ id: `N${v}`, type: "number", name: String(v), count: 1, value: v, ...(alias ? { alias } : {}) }, `N${v}-1`);
}
function sym(s: "+" | "="): Card {
  return defToCard({ id: `S${s}`, type: "symbol", name: s, count: 1, symbol: s }, `S${s}-1`);
}
function t(card: Card, playerId = 0, value?: number): BoardToken {
  return { card, playerId, value: value ?? card.value };
}

describe("化学式解析（FR-3.3.2/3.3.7）", () => {
  it("Cu₂(OH)₂CO₃：同元素只打一次，O 用一张 5（D-19）", () => {
    const tokens = [t(el("Cu")), t(num(2)), t(el("O")), t(num(5)), t(el("H")), t(num(2)), t(el("C"))];
    const parsed = parseBoard(tokens);
    expect(parsed.current!.composition).toEqual({ Cu: 2, O: 5, H: 2, C: 1 });
    expect(parsed.reactants).toHaveLength(1);
  });

  it("无数字的元素下标按 1 计", () => {
    const tokens = [t(el("Cu")), t(el("S"))];
    const parsed = parseBoard(tokens);
    expect(parsed.current!.composition).toEqual({ Cu: 1, S: 1 });
  });

  it("+ 与 = 切分化合物", () => {
    const tokens = [
      t(el("Cu")), t(num(2)), t(el("O")), t(num(5)), t(el("H")), t(num(2)), t(el("C")),
      t(sym("=")), t(el("Cu")), t(num(2)), t(el("O")), t(num(2)),
    ];
    const parsed = parseBoard(tokens);
    expect(parsed.equalsPlayed).toBe(true);
    expect(parsed.reactants).toHaveLength(1);
    expect(parsed.products).toHaveLength(1);
    expect(parsed.products[0]!.composition).toEqual({ Cu: 2, O: 2 });
  });

  it("先打元素后打数字（不必紧跟，D-19 已确认）", () => {
    const tokens = [t(el("Cu")), t(el("O")), t(el("H")), t(el("C")), t(num(2)), t(num(5)), t(num(2))];
    const parsed = parseBoard(tokens);
    expect(parsed.current!.composition).toEqual({ Cu: 2, O: 5, H: 2, C: 1 });
  });

  it("数字与元素穿插同样按顺序分配", () => {
    const tokens = [t(el("Cu")), t(num(2)), t(el("O")), t(num(5)), t(el("H")), t(num(2)), t(el("C"))];
    const parsed = parseBoard(tokens);
    expect(parsed.current!.composition).toEqual({ Cu: 2, O: 5, H: 2, C: 1 });
  });

  it("同元素重复打出：允许冒险落场并触发投票（issue：#10）", () => {
    const tokens = [t(el("Cu")), t(num(2)), t(el("O")), t(num(2))];
    const r = checkPlay(tokens, { kind: "element", card: el("O"), element: "O", ph: 0.2 }, ctx);
    expect(r.ok).toBe(true);
    expect(r.vote).toBe(true);
    expect(r.reason).toContain("已在当前化合物");
  });

  it("重复元素：无数字时按出现次数隐含（D-34）；有数字时数字替换该元素下标", () => {
    // [Cu 2 O 2 O]：O 出现两次隐含 2，数字 2 分配给 O → {Cu:2, O:2}
    const tokens = [t(el("Cu")), t(num(2)), t(el("O")), t(num(2)), t(el("O"))];
    const parsed = parseBoard(tokens);
    expect(parsed.current!.composition).toEqual({ Cu: 2, O: 2 });
    // [O O]：无数字 → 隐含 2
    const parsedNoNum = parseBoard([t(el("O")), t(el("O"))]);
    expect(parsedNoNum.current!.composition).toEqual({ O: 2 });
  });

  it("数字多于元素：不可解析（不能累加，Cu 2 3 ≠ Cu₅）", () => {
    const tokens = [t(el("Cu")), t(num(2)), t(num(3))];
    const parsed = parseBoard(tokens);
    // 默认分配只分第 1 张数字（2→Cu），第 2 张无处可去 → {Cu:2}
    expect(parsed.current!.composition).toEqual({ Cu: 2 });
    const r = checkPlay(tokens, { kind: "number", card: num(3), value: 3 }, ctx);
    expect(r.ok).toBe(true); // 数字先行放行（等待元素补齐）
    expect(r.vote).toBeUndefined();
    const after = compositionAfter([t(el("Cu")), t(num(2))], { kind: "number", card: num(3), value: 3 }, ctx);
    expect(after.overflow).toBe(true);
  });

  it("替代元素按打出时的元素计入化合物（issue：#5：手牌被当作不同元素）", () => {
    // C-仅非金属,Fe 当作 Fe 打出 → 化合物按 Fe 计（而非卡面 C）
    const cAsFe = { card: el("C", 0.2, "C-仅非金属，Fe"), playerId: 0, value: 0, asElement: "Fe" };
    const fe = t(el("Fe"));
    const tokens = [cAsFe, fe];
    const parsed = parseBoard(tokens);
    // 场上显示两个 Fe（真 Fe + 替代 Fe），组成 Fe:2，而不是 FeC
    expect(parsed.current!.composition).toEqual({ Fe: 2 });
  });

  it("compositionAfter 携带替代元素（与 board token 一致）", () => {
    const tokens: BoardToken[] = [];
    // 替代为 Cu（{Cu:1} 可被 CuS 覆盖）→ 返回匹配组成
    const comp = compositionAfter(tokens, { kind: "element", card: el("C", 0.2, "C-仅非金属，Cu"), element: "Cu", ph: 0.2 }, ctx).composition;
    expect(comp).toEqual({ Cu: 1 });
  });

  it("自由分配：H 2 4 S O 与 H 2 S O 4 均可解析为 H₂SO₄（顺序自由）", () => {
    // H 2 4 S O：数字先行，最终分配 2→H、4→O → {H:2, S:1, O:4}
    const seq1 = [t(el("H")), t(num(2)), t(num(4)), t(el("S")), t(el("O"))];
    const p1 = parseBoard(seq1);
    evaluateBoard({ ...p1 }, ctx);
    expect(p1.current!.complete).toBe(true);
    expect(p1.current!.composition).toEqual({ H: 2, S: 1, O: 4 });
    // H 2 S O 4：数字各跟元素
    const seq2 = [t(el("H")), t(num(2)), t(el("S")), t(el("O")), t(num(4))];
    const p2 = parseBoard(seq2);
    evaluateBoard({ ...p2 }, ctx);
    expect(p2.current!.complete).toBe(true);
    expect(p2.current!.composition).toEqual({ H: 2, S: 1, O: 4 });
  });

  it("数字牌可先行（1 元素 + 2 数字不拒绝，问题8/自由分配）；首牌必须是元素", () => {
    // 无化合物直接打数字 → 拒绝
    const r0 = checkPlay([], { kind: "number", card: num(2), value: 2 }, ctx);
    expect(r0.ok).toBe(false);
    expect(r0.reason).toContain("数字牌前没有化合物");
    // 1 元素 + 2 数字：不拒绝（overflow 放行，等元素补齐）
    const tokens = [t(el("H")), t(num(2))];
    const r2 = checkPlay(tokens, { kind: "number", card: num(4), value: 4 }, ctx);
    expect(r2.ok).toBe(true);
    expect(r2.vote).toBeUndefined();
    // 补元素后可完整解析
    const full = [...tokens, t(num(4)), t(el("S")), t(el("O"))];
    const p = parseBoard(full);
    evaluateBoard({ ...p }, ctx);
    expect(p.current!.complete).toBe(true);
    expect(p.current!.composition).toEqual({ H: 2, S: 1, O: 4 });
  });
});

describe("出牌检查（FR-3.3.1/3.3.3/3.3.4）", () => {
  it("化合物首牌不能是数字牌", () => {
    const r = checkPlay([], { kind: "number", card: num(2), value: 2 }, ctx);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("数字牌前没有化合物");
  });

  it("化学不合法 → 允许落场但标记投票（FR-3.5.1）", () => {
    // 场上 Cu₂O₂ + S（无任何可覆盖分配）
    const tokens = [t(el("Cu")), t(num(2)), t(el("O")), t(num(2))];
    const r = checkPlay(tokens, { kind: "element", card: el("S"), element: "S", ph: 0.3 }, ctx);
    expect(r.ok).toBe(true);
    const after = compositionAfter(tokens, { kind: "element", card: el("S"), element: "S", ph: 0.3 }, ctx);
    expect(after.covered).toBe(false);
    expect(after.composition).toBeNull();
  });

  it("合法扩展：CuS → CuSO₄ 过程均可覆盖", () => {
    // D-19：数字按顺序对应元素 → Cu 1 S 1 O 4
    const tokens = [t(el("Cu")), t(num(1)), t(el("S"))];
    const rS = checkPlay(tokens, { kind: "number", card: num(1), value: 1 }, ctx);
    expect(rS.ok).toBe(true);
    const rO = checkPlay(tokens, { kind: "element", card: el("O"), element: "O", ph: 0.2 }, ctx);
    expect(rO.ok).toBe(true);
    const tokens2 = [t(el("Cu")), t(num(1)), t(el("S")), t(num(1)), t(el("O"))];
    const compO = compositionAfter(tokens2, { kind: "element", card: el("O"), element: "O", ph: 0.2 }, ctx).composition;
    expect(ctx.hasCover(compO!)).toBe(true); // CuSO
    const r4 = checkPlay(tokens2, { kind: "number", card: num(4), value: 4 }, ctx);
    expect(r4).toEqual({ ok: true });
    const tokens3 = [t(el("Cu")), t(num(1)), t(el("S")), t(num(1)), t(el("O"))];
    const comp4 = compositionAfter(tokens3, { kind: "number", card: num(4), value: 4 }, ctx).composition;
    expect(comp4).toEqual({ Cu: 1, S: 1, O: 4 });
    expect(ctx.hasCover(comp4!)).toBe(true); // CuSO4
  });

  it("+ 需当前化合物完整（精确匹配）；未完成时可冒险（issue：#7）", () => {
    const complete = [t(el("Cu")), t(num(1)), t(el("S"))]; // CuS 精确
    expect(checkPlay(complete, { kind: "symbol", card: sym("+"), symbol: "+" }, ctx).ok).toBe(true);
    const partial = [t(el("Cu")), t(num(1)), t(el("S")), t(num(1)), t(el("O"))]; // CuSO 非精确
    const r = checkPlay(partial, { kind: "symbol", card: sym("+"), symbol: "+" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.vote).toBe(true);
    expect(r.reason).toContain("未完成");
  });

  it("= 全场唯一", () => {
    const tokens = [t(el("Cu")), t(num(1)), t(el("S")), t(sym("=")), t(el("Cu")), t(num(1)), t(el("S"))];
    const r = checkPlay(tokens, { kind: "symbol", card: sym("="), symbol: "=" }, ctx);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("等号全场唯一");
  });

  it("数字超上限 → 允许落场但投票", () => {
    const tokens = [t(el("Cu"))];
    const r = checkPlay(tokens, { kind: "number", card: num(5), value: 5 }, { ...ctx, maxNumber: 4 });
    expect(r.ok).toBe(true);
    expect(r.vote).toBe(true);
  });
});

describe("evaluateBoard", () => {
  it("计算 complete / covered", () => {
    const tokens = [t(el("Cu")), t(num(1)), t(el("S"))];
    const parsed = parseBoard(tokens);
    evaluateBoard(parsed, ctx);
    expect(parsed.reactants[0]!.complete).toBe(true);
    expect(parsed.reactants[0]!.covered).toBe(true);
  });
});

describe("方程式元素种类守恒预判（D-28）", () => {
  it("C = Si：产物侧含左侧没有的元素 → 不可能守恒", () => {
    const tokens = [t(el("C")), t(sym("="))];
    expect(equationConservationBroken(tokens, { kind: "element", card: el("Si"), element: "Si", ph: 0.4 })).toBe(true);
  });

  it("C + O2 = CO2：两侧种类一致 → 不拦截", () => {
    const tokens = [t(el("C")), t(sym("+")), t(el("O")), t(num(2)), t(sym("="))];
    expect(equationConservationBroken(tokens, { kind: "element", card: el("C"), element: "C", ph: 0.1 })).toBe(false);
  });

  it("C + O2 = C：产物侧 ⊂ 反应物侧 → 有救不拦截", () => {
    const tokens = [t(el("C")), t(sym("+")), t(el("O")), t(num(2)), t(sym("=")), t(el("C"))];
    expect(equationConservationBroken(tokens, { kind: "number", card: num(1), value: 1 })).toBe(false);
  });

  it("'=' 未打出前不判定", () => {
    const tokens = [t(el("C")), t(sym("+")), t(el("O")), t(num(2))];
    expect(equationConservationBroken(tokens, { kind: "element", card: el("Si"), element: "Si", ph: 0.4 })).toBe(false);
  });
});
