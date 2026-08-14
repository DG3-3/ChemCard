import { describe, it, expect } from "vitest";
import { loadCards, validateCardData, parseSpecial, defToCard } from "../src/cards";
import cardsData from "../../../data/cards.json";
import type { CardDataFile } from "../src/types";

const cardData = cardsData as CardDataFile;

describe("卡牌数据（FR-3.1.1）", () => {
  it("加载 232 张实例且分类型数量正确", () => {
    const errors = validateCardData(cardData);
    expect(errors).toEqual([]);
    const cards = loadCards(cardData);
    expect(cards).toHaveLength(232);
    const count = (t: string) => cards.filter((c) => c.type === t).length;
    expect(count("beaker")).toBe(8);
    expect(count("element")).toBe(122);
    expect(count("symbol")).toBe(30);
    expect(count("number")).toBe(44);
    expect(count("penalty")).toBe(28);
  });

  it("实例 ID 唯一", () => {
    const cards = loadCards(cardData);
    const ids = new Set(cards.map((c) => c.instanceId));
    expect(ids.size).toBe(232);
  });

  it("特殊效果编码解析", () => {
    expect(parseSpecial(null)).toEqual({ kind: "none" });
    expect(parseSpecial("MKT")).toEqual({ kind: "market" });
    expect(parseSpecial("NM:Fe")).toEqual({ kind: "restricted", hand: "nonmetal", substitute: ["Fe"] });
    expect(parseSpecial("M:O,H")).toEqual({ kind: "restricted", hand: "metal", substitute: ["O", "H"] });
  });

  it("元素牌主元素提取与 pH", () => {
    const c = defToCard(
      { id: "E04", type: "element", name: "C-仅非金属，Fe", count: 1, ph: 0.2, special: "NM:Fe" },
      "E04-1",
    );
    expect(c.element).toBe("C");
    expect(c.ph).toBe(0.2);
    expect(c.special).toEqual({ kind: "restricted", hand: "nonmetal", substitute: ["Fe"] });
    const ca = defToCard({ id: "E35", type: "element", name: "Ca", count: 1, ph: 0.4 }, "E35-1");
    expect(ca.element).toBe("Ca");
  });
});
