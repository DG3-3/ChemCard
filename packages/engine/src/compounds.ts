/** 化合物索引：前缀覆盖判定（FR-3.4.1/3.4.2）与可插拔数据源（FR-3.4.3） */

import type { Composition } from "./types";

export interface CompoundEntry {
  /** 元素列表（已排序） */
  e: string[];
  /** 元素 → 下标 */
  s: Record<string, number>;
}

export interface CompoundIndexData {
  version: number;
  generatedAt: string;
  source: string;
  stats: {
    totalEquations: number;
    parsedEquations: number;
    skippedEquations: number;
    uniqueCompounds: number;
    buildSeconds: number;
  };
  compounds: CompoundEntry[];
}

/** 化合物数据源接口（可插拔：JSON 索引 / 未来 PubChem） */
export interface ICompoundSource {
  load(): CompoundIndexData;
}

export class CompoundIndex {
  private entries: CompoundEntry[];
  /** 元素 → 包含该元素的化合物下标集合 */
  private byElement: Map<string, number[]>;

  private constructor(entries: CompoundEntry[]) {
    this.entries = entries;
    this.byElement = new Map();
    entries.forEach((c, idx) => {
      for (const el of c.e) {
        const list = this.byElement.get(el);
        if (list) list.push(idx);
        else this.byElement.set(el, [idx]);
      }
    });
  }

  static fromData(data: CompoundIndexData): CompoundIndex {
    return new CompoundIndex(data.compounds);
  }

  static empty(): CompoundIndex {
    return new CompoundIndex([]);
  }

  get size(): number {
    return this.entries.length;
  }

  /**
   * 前缀覆盖判定（D-11）：∃ 真实化合物 C 使 ∀e∈query: query[e] ≤ C[e]。
   * query 的元素必须全部出现在同一化合物中。
   */
  hasCover(query: Composition): boolean {
    const els = Object.keys(query);
    if (els.length === 0) return false;
    // 候选 = 包含全部查询元素的化合物
    let candidates: number[] | null = null;
    for (const el of els) {
      const list = this.byElement.get(el);
      if (!list) return false;
      if (candidates === null) {
        candidates = list;
      } else {
        candidates = intersect(candidates, list);
        if (candidates.length === 0) return false;
      }
    }
    for (const idx of candidates!) {
      const entry = this.entries[idx]!;
      let ok = true;
      for (const el of els) {
        if (query[el]! > (entry.s[el] ?? 0)) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
    return false;
  }

  /** 精确匹配（D-10：'='/'+' 封口需当前化合物完整且合法） */
  hasExact(query: Composition): boolean {
    const els = Object.keys(query).sort();
    if (els.length === 0) return false;
    let candidates: number[] | null = null;
    for (const el of els) {
      const list = this.byElement.get(el);
      if (!list) return false;
      if (candidates === null) candidates = list;
      else {
        candidates = intersect(candidates, list);
        if (candidates.length === 0) return false;
      }
    }
    outer: for (const idx of candidates!) {
      const entry = this.entries[idx]!;
      if (entry.e.length !== els.length) continue;
      for (const el of els) {
        if (query[el] !== entry.s[el]) continue outer;
      }
      return true;
    }
    return false;
  }
}

function intersect(a: number[], b: number[]): number[] {
  const bs = new Set(b);
  return a.filter((x) => bs.has(x));
}
