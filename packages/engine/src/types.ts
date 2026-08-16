/** 核心类型定义 */

export type CardType = "beaker" | "element" | "symbol" | "number" | "penalty";
export type Duration = "permanent" | "once" | "rounds";
export type ElementKind = "metal" | "nonmetal";

/** 元素牌特殊效果（解析自 cards.json 编码） */
export type ElementSpecial =
  | { kind: "none" }
  | { kind: "market" } // 抵用市场
  | { kind: "restricted"; hand: ElementKind; substitute: string[] }; // 仅金属/仅非金属 + 可替代元素

/** cards.json 中的卡牌定义 */
export interface CardDef {
  id: string;
  type: CardType;
  name: string;
  count: number;
  ph?: number;
  special?: string | null;
  symbol?: "+" | "=";
  value?: number;
  alias?: number[];
  effect?: string;
  duration?: Duration;
  rounds?: number;
}

/** data/cards.json 整体结构 */
export interface CardDataFile {
  version: number;
  generatedAt: string;
  summary: Record<string, number>;
  cards: CardDef[];
}

/** 游戏内卡牌实例（每张实体牌一个实例） */
export interface Card {
  instanceId: string;
  defId: string;
  type: CardType;
  name: string;
  /** 元素牌 pH（其他类型 0） */
  ph: number;
  /** 符号牌：+ / = */
  symbol: "+" | "=" | null;
  /** 数字牌牌面值（其他 0） */
  value: number;
  /** 特殊4 可替代值（如 [2,3]） */
  alias: number[];
  /** 元素牌特殊效果 */
  special: ElementSpecial;
  /** 惩罚牌效果编码（其他 null） */
  effect: string | null;
  /** 惩罚牌时长 */
  duration: Duration | null;
  /** 限期惩罚轮数 */
  rounds: number | null;
  /** 元素符号（元素牌；其他 null） */
  element: string | null;
}

/** 化合物组成：元素 → 下标 */
export type Composition = Record<string, number>;

/** 已解析的场上化合物 */
export interface Compound {
  /** 元素 → 累计下标（含数字绝对值+1 修正；evaluate 后为最佳匹配组成） */
  composition: Composition;
  /** 组成该化合物的牌（元素/数字，按摆放顺序） */
  cards: Card[];
  /** 是否与真实化合物精确匹配（∃ 数字分配，自由分配模型） */
  complete: boolean;
  /** 是否可被某真实化合物前缀覆盖（∃ 数字分配，自由分配模型） */
  covered: boolean;
  /** 创建/最后一张牌由谁打出 */
  lastPlayerId: number;
  /** 去重元素（按首次出现顺序） */
  elementList: string[];
  /** 各元素出现次数（重复出现累加隐含下标） */
  occurrence: Record<string, number>;
  /** 数字牌值（按出现顺序） */
  digitList: number[];
}

/** 场上解析结果 */
export interface ParsedBoard {
  /** 反应物侧化合物列表 */
  reactants: Compound[];
  /** 生成物侧化合物列表（= 之后） */
  products: Compound[];
  /** 是否已打出 = */
  equalsPlayed: boolean;
  /** 当前正在构造的化合物（最后一侧最后一个） */
  current: Compound | null;
  /** 场上全部牌（按摆放顺序） */
  cards: Card[];
}
