/** 数据装载：卡片与化合物索引（随应用打包，Vite JSON 导入） */
import cardsData from "../../../data/cards.json";
import compoundIndexData from "../../../data/compounds.index.json";
import type { CardDataFile, CompoundIndexData } from "@chemcard/engine";

export const CARD_DATA = cardsData as CardDataFile;
export const COMPOUND_INDEX_DATA = compoundIndexData as CompoundIndexData;
