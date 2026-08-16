<script setup lang="ts">
import { computed } from "vue";
import type { Card } from "@chemcard/engine";

const props = defineProps<{
  card: Card;
  faceDown?: boolean;
  selected?: boolean;
  dimmed?: boolean;
  badge?: string;
  /** 限制牌作为替代元素打出时的实际元素（卡面显示它，原元素在名字上标注） */
  asElement?: string;
  /** 数字牌修正后的显示值（如「数字绝对值+1」惩罚，issue：#8）；大数字显示新值并标注原值 */
  overrideValue?: number;
  /** 粉牌历史状态（问题5）：once=一次性已结算；expired=限期已失效（灰度+斜纹） */
  state?: "active" | "once" | "expired";
}>();

const isElement = computed(() => props.card.type === "element");
const isNumber = computed(() => props.card.type === "number");
const isSymbol = computed(() => props.card.type === "symbol");
const isPenalty = computed(() => props.card.type === "penalty");

const cls = computed(() => {
  if (isElement.value) return "element";
  if (isNumber.value) return "number";
  if (isSymbol.value) return "symbol";
  if (isPenalty.value) return "penalty";
  return "beaker";
});

const specialBadge = computed(() => {
  const s = props.card.special;
  if (s.kind === "market") return "抵用";
  if (s.kind === "restricted") return s.hand === "nonmetal" ? "非金属" : "金属";
  return null;
});

/** 悬浮提示：限制牌显示可替代元素（issue：#9） */
const title = computed(() => {
  const s = props.card.special;
  if (props.card.type === "element" && s.kind === "restricted") {
    const hand = s.hand === "nonmetal" ? "仅非金属" : "仅金属";
    return `${props.card.name}：${hand}时可代替 ${s.substitute.join(" / ")}`;
  }
  return props.card.name;
});
</script>

<template>
  <div class="card" :class="[cls, { selected, dimmed, facedown: faceDown }, props.state ?? '']">
    <template v-if="!faceDown">
      <div class="head">
        <span class="name" :title="title">{{ card.name }}</span>
        <span v-if="isElement && card.ph" class="ph">{{ card.ph }}</span>
      </div>
      <div class="glyph">
        <span v-if="isElement" class="el">{{ asElement ?? card.element }}</span>
        <span v-else-if="isNumber" class="num">{{ overrideValue ?? card.value }}</span>
        <span v-else-if="isSymbol" class="sym">{{ card.symbol }}</span>
        <span v-else class="pen">{{ card.effect }}</span>
      </div>
      <div class="badges">
        <span v-if="asElement" class="badge alt">作{{ asElement }}·原{{ card.element }}</span>
        <span v-if="isNumber && overrideValue !== undefined && overrideValue !== card.value" class="badge alt">原{{ card.value }}</span>
        <span v-if="specialBadge" class="badge">{{ specialBadge }}</span>
        <span v-if="card.alias.length" class="badge">≥4 可当{{ card.alias.join("/") }}</span>
        <span v-if="badge" class="badge">{{ badge }}</span>
        <span v-if="props.state === 'once'" class="badge once">一次性</span>
        <span v-if="props.state === 'expired'" class="badge expired">已失效</span>
      </div>
    </template>
    <div v-else class="glyph"><span class="q">?</span></div>
  </div>
</template>

<style scoped>
.card {
  width: 64px;
  height: 92px;
  border-radius: 7px;
  border: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  padding: 3px 4px 4px;
  font-size: 12px;
  position: relative;
  user-select: none;
  transition: transform 0.12s, box-shadow 0.12s, opacity 0.12s, border-color 0.12s;
  box-shadow: 0 2px 6px #00000066;
}
/* 试剂瓶标签配色：元素绿 / 数字硫金 / 符号铜蓝 / 惩罚酚红 */
.element {
  background: linear-gradient(165deg, #2e6a47, #1d4530 85%);
  border-color: #3f8a5d;
}
.number {
  background: linear-gradient(165deg, #8a7434, #5d4c1f 85%);
  border-color: #a08a45;
}
.symbol {
  background: linear-gradient(165deg, #2d5b8f, #1c3d66 85%);
  border-color: #3f76ad;
}
.penalty {
  background: linear-gradient(165deg, #a04a5e, #6e2f3d 85%);
  border-color: #c05a70;
}
.beaker {
  background: linear-gradient(165deg, #3d4f6b, #28354a 85%);
  border-color: #4a6180;
}
.selected {
  transform: translateY(-10px);
  border-color: var(--alkali);
  box-shadow: 0 0 0 2px var(--alkali), 0 10px 22px #0008;
}
.dimmed {
  opacity: 0.45;
  filter: saturate(0.5);
}
.facedown {
  background: repeating-linear-gradient(45deg, #2a3f58, #2a3f58 6px, #22344a 6px, #22344a 12px);
  border-color: #37506e;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 2px;
}
.name {
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 38px;
  color: #d6e4f2;
}
.ph {
  color: var(--acid);
  font-weight: 800;
  font-family: var(--mono);
  font-size: 11px;
}
.glyph {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
}
/* 元素符号：周期表大字（等宽保证字形稳定） */
.el {
  font-family: var(--mono);
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 1px;
  color: #f2f8ff;
  text-shadow: 0 2px 3px #00000055;
}
.num {
  font-family: var(--mono);
  font-size: 24px;
  font-weight: 700;
  color: #fff3cf;
}
.sym {
  font-family: var(--mono);
  font-size: 30px;
  font-weight: 800;
  color: #cfe5ff;
}
.pen {
  font-size: 10px;
  word-break: break-all;
  line-height: 1.25;
  color: #ffe3ea;
  max-height: 100%;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}
.q {
  font-family: var(--mono);
  font-size: 26px;
  font-weight: 800;
  color: #7d96b5;
}
.badges {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
  min-height: 13px;
  align-content: flex-end;
}
.badge {
  background: #00000033;
  border: 1px solid #ffffff1f;
  border-radius: 4px;
  padding: 0 3px;
  font-size: 9px;
  color: #dbe7f3;
}
.badge.alt {
  background: #b07a2a44;
  border-color: #b07a2a;
  color: #ffe9b8;
}
.badge.once {
  background: #3d4f6b;
  border-color: #4a6180;
  color: #c9d6e6;
}
.badge.expired {
  background: #3a3f4a;
  border-color: #5a5f6b;
  color: #a8adb8;
}
/* 已失效：灰度 + 对角斜纹 + 半透明 */
.expired {
  filter: grayscale(1) opacity(0.55);
  border-color: #555a66;
  box-shadow: none;
}
.expired::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 6px;
  background: repeating-linear-gradient(45deg, transparent 0 6px, #0000002e 6px 8px);
  pointer-events: none;
}
.once {
  filter: saturate(0.8);
}
</style>
