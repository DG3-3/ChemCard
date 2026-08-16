<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore } from "../stores/game";
import CardView from "./CardView.vue";
import type { Card } from "@chemcard/engine";

const store = useGameStore();
const emit = defineEmits<{ close: [] }>();

const dp = computed(() => store.snap?.discardPending ?? null);
/** 待弃牌的玩家手牌（仅展示待弃类型） */
const cards = computed<Card[]>(() => {
  const s = store.snap;
  if (!s || !dp.value) return [];
  return s.players[dp.value.playerId]?.hand.filter((c) => c.type === dp.value!.type) ?? [];
});
const chosen = ref<string[]>([]);

const typeName = computed(() => (dp.value?.type === "element" ? "元素" : dp.value?.type === "number" ? "数字" : "符号"));
const need = computed(() => dp.value?.count ?? 0);

function toggle(cid: string) {
  if (chosen.value.includes(cid)) {
    chosen.value = chosen.value.filter((x) => x !== cid);
  } else if (chosen.value.length < need.value) {
    chosen.value = [...chosen.value, cid];
  }
}
function confirm() {
  if (chosen.value.length !== need.value) return;
  if (store.resolveDiscard(chosen.value)) emit("close");
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>手牌超上限 · 请弃牌</h3>
      <p class="dim">
        {{ store.snap?.players[dp?.playerId ?? -1]?.name ?? "" }} 吃到「{{ typeName }}牌摸牌上限-1」，
        手牌中 {{ typeName }}牌超过新上限，请弃置 <b>{{ need }}</b> 张（已选 {{ chosen.length }}/{{ need }}）。
      </p>
      <div class="hand">
        <div v-for="card in cards" :key="card.instanceId" class="hand-card" :class="{ chosen: chosen.includes(card.instanceId) }" @click="toggle(card.instanceId)">
          <CardView :card="card" />
        </div>
        <p v-if="!cards.length" class="dim">无可弃的{{ typeName }}牌</p>
      </div>
      <div class="actions">
        <button class="primary" :disabled="chosen.length !== need" @click="confirm">确认弃置</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal {
  position: fixed;
  inset: 0;
  background: #000000a8;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 42;
}
.modal-card {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 24px 32px;
  min-width: 420px;
  max-width: 720px;
  box-shadow: 0 24px 60px #0008;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.hand {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0;
}
.hand-card {
  border-radius: 8px;
  padding: 2px;
  cursor: pointer;
}
.hand-card.chosen {
  outline: 2px solid var(--acid);
  transform: translateY(-6px);
}
.actions {
  text-align: right;
}
</style>
