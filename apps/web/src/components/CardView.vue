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
</script>

<template>
  <div class="card" :class="[cls, { selected, dimmed, facedown: faceDown }]">
    <template v-if="!faceDown">
      <div class="top">
        <span class="name" :title="card.name">{{ card.name }}</span>
        <span v-if="isElement && card.ph" class="ph">{{ card.ph }}</span>
      </div>
      <div class="body">
        <span v-if="isElement" class="big">{{ asElement ?? card.element }}</span>
        <span v-else-if="isNumber" class="big num">{{ card.value }}</span>
        <span v-else-if="isSymbol" class="big">{{ card.symbol }}</span>
        <span v-else-if="isPenalty" class="pen">{{ card.effect }}</span>
      </div>
      <div class="badges">
        <span v-if="asElement" class="badge alt">作{{ asElement }}·原{{ card.element }}</span>
        <span v-if="specialBadge" class="badge">{{ specialBadge }}</span>
        <span v-if="card.alias.length" class="badge">≥4 可当{{ card.alias.join("/") }}</span>
        <span v-if="badge" class="badge">{{ badge }}</span>
      </div>
    </template>
    <div v-else class="body"><span class="big">?</span></div>
  </div>
</template>

<style scoped>
.card {
  width: 64px;
  height: 92px;
  border-radius: 8px;
  border: 2px solid #ffffff2e;
  display: flex;
  flex-direction: column;
  padding: 4px 5px;
  font-size: 12px;
  position: relative;
  user-select: none;
  transition: transform 0.12s, box-shadow 0.12s, opacity 0.12s;
}
.element {
  background: linear-gradient(160deg, #2f6b45, #1f4a30);
}
.number {
  background: linear-gradient(160deg, #8a7434, #5d4c1f);
}
.symbol {
  background: linear-gradient(160deg, #2d5b8f, #1c3d66);
}
.penalty {
  background: linear-gradient(160deg, #a04a5e, #6e2f3d);
}
.beaker {
  background: linear-gradient(160deg, #3d4f6b, #28354a);
}
.selected {
  transform: translateY(-10px);
  box-shadow: 0 0 0 2px var(--accent), 0 8px 20px #0008;
}
.dimmed {
  opacity: 0.45;
}
.facedown {
  background: repeating-linear-gradient(45deg, #37506e, #37506e 6px, #2c4159 6px, #2c4159 12px);
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}
.name {
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40px;
}
.ph {
  color: #ffe28a;
  font-weight: 700;
}
.body {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
.big {
  font-size: 26px;
  font-weight: 800;
}
.big.num {
  font-size: 22px;
}
.pen {
  font-size: 10px;
  word-break: break-all;
  line-height: 1.2;
}
.badges {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
  min-height: 14px;
}
.badge {
  background: #ffffff2a;
  border-radius: 4px;
  padding: 0 3px;
  font-size: 9px;
  color: #dbe7f3;
}
.badge.alt {
  background: #b07a2a;
  color: #fff6e0;
}
</style>
