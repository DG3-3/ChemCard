import { describe, it, expect } from "vitest";
import { CompoundIndex, type CompoundIndexData } from "../src/compounds";

function indexOf(entries: Array<{ e: string[]; s: Record<string, number> }>): CompoundIndex {
  return CompoundIndex.fromData({
    version: 1,
    generatedAt: "",
    source: "fixture",
    stats: { totalEquations: 0, parsedEquations: 0, skippedEquations: 0, uniqueCompounds: entries.length, buildSeconds: 0 },
    compounds: entries,
  } as CompoundIndexData);
}

describe("化合物索引（FR-3.4.2）", () => {
  const idx = indexOf([
    { e: ["Cu", "S"], s: { Cu: 1, S: 1 } }, // CuS
    { e: ["Cu", "O", "S"], s: { Cu: 1, O: 4, S: 1 } }, // CuSO4
    { e: ["H", "O"], s: { H: 2, O: 1 } }, // H2O
    { e: ["C", "Cu", "H", "O"], s: { C: 1, Cu: 2, H: 2, O: 5 } }, // Cu2(OH)2CO3
  ]);

  it("前缀覆盖：CuS 合法", () => {
    expect(idx.hasCover({ Cu: 1, S: 1 })).toBe(true);
  });
  it("前缀覆盖：CuSO₄ 扩展过程合法（CuS → CuSO₄）", () => {
    expect(idx.hasCover({ Cu: 1, S: 1, O: 1 })).toBe(true);
    expect(idx.hasCover({ Cu: 1, S: 1, O: 4 })).toBe(true);
  });
  it("前缀覆盖：Cu₂(OH)₂CO₃ 合法（O 累计 5）", () => {
    expect(idx.hasCover({ Cu: 2, O: 2, H: 2 })).toBe(true);
    expect(idx.hasCover({ Cu: 2, O: 5, H: 2, C: 1 })).toBe(true);
  });
  it("前缀覆盖：无意义组合非法", () => {
    expect(idx.hasCover({ Cu: 1, O: 6 })).toBe(false); // 无化合物 O≥6
    expect(idx.hasCover({ H: 3, O: 1 })).toBe(false); // H2O 最多 H=2
    expect(idx.hasCover({ C: 5, H: 5 })).toBe(false);
  });
  it("精确匹配（D-10）", () => {
    expect(idx.hasExact({ Cu: 1, S: 1 })).toBe(true);
    expect(idx.hasExact({ H: 2, O: 1 })).toBe(true);
    expect(idx.hasExact({ Cu: 1, S: 1, O: 1 })).toBe(false); // 不是真实化合物
    expect(idx.hasExact({ Cu: 2, O: 5, H: 2, C: 1 })).toBe(true);
  });
});

describe("真实反应库索引", () => {
  it("加载 data/compounds.index.json 并校验典型化合物", async () => {
    const data = (await import("../../../data/compounds.index.json")).default as CompoundIndexData;
    expect(data.compounds.length).toBeGreaterThan(5000);
    const idx = CompoundIndex.fromData(data);
    // SRS 验收 3 样例
    expect(idx.hasCover({ Cu: 1, S: 1 })).toBe(true); // CuS
    expect(idx.hasCover({ Cu: 2, O: 5, H: 2, C: 1 })).toBe(true); // Cu2(OH)2CO3
    expect(idx.hasExact({ H: 2, O: 1 })).toBe(true); // H2O
    expect(idx.hasExact({ Cu: 1, S: 1 })).toBe(true);
    expect(idx.hasCover({ Au: 1, Xe: 1, Ne: 1 })).toBe(false); // 无意义组合
  });
});
