/**
 * build-compound-index.ts — 从 data/merged_reactions.csv 生成 data/compounds.index.json
 * 流程：解析每行方程式 → 拆分为化合物 → 解析元素组成 → 去重 → 输出索引
 * 运行：npm run build:data
 * 注意：generatedAt / buildSeconds 仅在文件首次生成时写入，之后保留旧值 → 重建产物与仓库一致（CI 校验）。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CSV = resolve(root, "data/merged_reactions.csv");
const OUT = resolve(root, "data/compounds.index.json");

const ELEMENTS = new Set([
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

/** 去掉电荷后缀（如 :4- / :- / :2+ / :+ / 3- / 2- 等） */
function stripCharge(tok: string): string {
  let t = tok.trim();
  const m = t.match(/:(\d*)([+-])$/);
  if (m) return t.slice(0, m.index);
  // 无冒号的电荷写法：末尾 数字+符号 或 符号 且前面是 ) ] 或字母
  const m2 = t.match(/(\d*)([+-])$/);
  if (m2) {
    const idx = m2.index as number;
    const prefix = t.slice(0, idx);
    // 仅在末尾电荷前是括号/字母且电荷为纯符号时才剥离（避免误伤如 "OH-1" 之类，且公式本身不含 +/-）
    if (/[)\]A-Za-z]$/.test(prefix) && /^(\d*)[+-]$/.test(t.slice(idx))) {
      t = prefix;
    }
  }
  return t;
}

/** 解析单个化学式 token → 元素:下标 Map；失败返回 null */
function parseFormula(raw: string): Map<string, number> | null {
  let tok = stripCharge(raw);
  // 水合物分隔符 '*'（如 Fe2O3*H2O）→ 分段解析后合并
  if (tok.includes("*")) {
    const acc = new Map<string, number>();
    for (const part of tok.split("*")) {
      const m = parseFormula(part);
      if (!m) return null;
      for (const [e, n] of m) acc.set(e, (acc.get(e) ?? 0) + n);
    }
    return acc;
  }
  // 忽略前导系数数字（如 "2H2O"）
  tok = tok.replace(/^\d+/, "");

  const stack: Array<Map<string, number>> = [new Map()];
  let i = 0;
  const n = tok.length;
  while (i < n) {
    const ch = tok[i]!;
    if (ch === "(" || ch === "[") {
      stack.push(new Map());
      i++;
    } else if (ch === ")" || ch === "]") {
      if (stack.length <= 1) return null;
      let mult = 0;
      while (i + 1 < n && /\d/.test(tok[i + 1]!)) {
        mult = mult * 10 + Number(tok[i + 1]);
        i++;
      }
      const group = stack.pop()!;
      const target = stack[stack.length - 1]!;
      for (const [e, c] of group) {
        target.set(e, (target.get(e) ?? 0) + c * (mult || 1));
      }
      i++;
    } else if (/[A-Z]/.test(ch)) {
      // 元素符号：大写 + 至多一个小写
      let sym = ch;
      if (i + 1 < n && /[a-z]/.test(tok[i + 1]!)) {
        sym += tok[i + 1];
        i++;
      }
      if (!ELEMENTS.has(sym)) return null;
      let sub = 0;
      while (i + 1 < n && /\d/.test(tok[i + 1]!)) {
        sub = sub * 10 + Number(tok[i + 1]);
        i++;
      }
      const target = stack[stack.length - 1]!;
      target.set(sym, (target.get(sym) ?? 0) + (sub || 1));
      i++;
    } else {
      // 其他字符（如小写开头、中文等）→ 无法解析
      return null;
    }
  }
  if (stack.length !== 1) return null;
  const result = stack[0]!;
  if (result.size === 0) return null;
  return result;
}

/** 解析一行方程式 → 化合物 Map 列表；失败返回 null */
function parseEquation(line: string): Array<Map<string, number>> | null {
  // 行级剔除冒号电荷（如 :+ / :- / :2- / :3+），避免电荷中的 + 与分隔符冲突
  const cleaned = line.replace(/:\d*[+-]/g, "");
  const sides = cleaned.split("=");
  if (sides.length !== 2) return null;
  const compounds: Array<Map<string, number>> = [];
  for (const side of sides) {
    for (const token of side.split("+")) {
      const t = token.trim();
      const c = parseFormula(t);
      if (c) {
        compounds.push(c);
      } else if (stripCharge(t) === "e") {
        // 电子（e:- 等）不是化合物，跳过该 token 而非整行
        continue;
      } else {
        return null;
      }
    }
  }
  return compounds;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
const text = readFileSync(CSV, "utf8");
const lines = text.split("\n").filter((l) => l.trim().length > 0);
// 去掉可能的 \r
const clean = lines.map((l) => l.replace(/\r$/, ""));
const header = clean[0]!;
if (!header.includes("EquationStr")) {
  console.error(`CSV 表头异常: ${header}`);
  process.exit(1);
}

const t0 = Date.now();
const compoundSet = new Map<string, Map<string, number>>(); // key → map
let parsedEq = 0;
let skippedEq = 0;
const skipReasons = new Map<string, number>();
const skipSamples: string[] = [];

for (const line of clean.slice(1)) {
  const compounds = parseEquation(line);
  if (!compounds) {
    skippedEq++;
    const reason = line.length > 80 ? line.slice(0, 80) + "…" : line;
    skipReasons.set(reason, (skipReasons.get(reason) ?? 0) + 1);
    if (skipSamples.length < 8) skipSamples.push(line);
    continue;
  }
  parsedEq++;
  for (const c of compounds) {
    const key = [...c.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([e, s]) => `${e}${s}`)
      .join("");
    if (!compoundSet.has(key)) compoundSet.set(key, c);
  }
}

const compounds = [...compoundSet.values()].map((m) => {
  const sorted = [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { e: sorted.map(([e]) => e), s: Object.fromEntries(sorted) as Record<string, number> };
});

const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
// 保留既有 generatedAt / buildSeconds，保证重建产物与仓库一致（issue：#6 CI 数据产物一致性）
let generatedAt = new Date().toISOString();
let buildSeconds = Number(elapsed);
if (existsSync(OUT)) {
  try {
    const prev = JSON.parse(readFileSync(OUT, "utf8")) as { generatedAt?: string; stats?: { buildSeconds?: number } };
    if (prev.generatedAt) generatedAt = prev.generatedAt;
    if (typeof prev.stats?.buildSeconds === "number") buildSeconds = prev.stats.buildSeconds;
  } catch {
    /* 损坏则重新生成 */
  }
}

const out = {
  version: 1,
  generatedAt,
  source: "merged_reactions.csv",
  stats: {
    totalEquations: parsedEq + skippedEq,
    parsedEquations: parsedEq,
    skippedEquations: skippedEq,
    uniqueCompounds: compounds.length,
    buildSeconds,
  },
  compounds,
};
writeFileSync(OUT, JSON.stringify(out) + "\n");

console.log(`✓ data/compounds.index.json 已生成`);
console.log(`  方程式: ${parsedEq}/${parsedEq + skippedEq} 可解析, 跳过 ${skippedEq}`);
console.log(`  唯一化合物: ${compounds.length}，构建耗时 ${elapsed}s`);
if (skipSamples.length) {
  console.log(`  跳过样例（前 ${skipSamples.length} 条）:`);
  for (const s of skipSamples) console.log("    -", s);
}
