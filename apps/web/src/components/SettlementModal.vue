<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore } from "../stores/game";
import CardView from "./CardView.vue";

const store = useGameStore();
const opts = computed(() => store.game?.settlementOptions() ?? { method1: true, method2: false });
const discardId = ref<string | null>(null);

const currentHand = computed(() => {
  const s = store.snap;
  if (!s) return [];
  return s.players[s.currentPlayerIdx]?.hand ?? [];
});

function confirmMethod2() {
  if (!discardId.value && currentHand.value.length > 0) discardId.value = currentHand.value[0]!.instanceId;
  // 空手牌：方式二退化为只吃粉牌（引擎支持，I2 修复）
  store.settle(2, discardId.value ?? undefined);
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>结算选择</h3>
      <p class="dim">{{ store.snap?.players[store.snap.currentPlayerIdx]?.name }} 无法打出合法牌</p>
      <div class="methods">
        <button v-if="opts.method1" class="method" @click="store.settle(1)">
          <strong>方式一 · 记 pH</strong>
          <span>本轮全部元素牌 pH 计入你的烧杯</span>
        </button>
        <button v-if="opts.method2" class="method" @click="confirmMethod2">
          <strong>方式二 · 吃粉牌</strong>
          <span>弃一张牌并补回，再摸一张惩罚牌执行</span>
        </button>
      </div>
      <p v-if="!opts.method1 && opts.method2" class="dim">持「只摸惩罚」：仅可选方式二</p>
      <p v-if="opts.method1 && !opts.method2" class="dim">持「不摸惩罚」：仅可选方式一</p>
      <template v-if="opts.method2">
        <p v-if="currentHand.length" class="dim">选择要弃的牌（默认第一张）：</p>
        <p v-else class="dim">手牌为空：方式二将只吃粉牌（不弃不补）</p>
        <div class="hand">
          <div v-for="card in currentHand" :key="card.instanceId" class="hand-card" :class="{ chosen: discardId === card.instanceId }" @click="discardId = discardId === card.instanceId ? null : card.instanceId">
            <CardView :card="card" />
          </div>
        </div>
        <button class="primary" @click="confirmMethod2">确认方式二</button>
      </template>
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
  z-index: 40;
}
.modal-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 24px 32px;
  min-width: 420px;
  max-width: 640px;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.methods {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 14px 0;
}
.method {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 12px 16px;
  background: var(--panel-light);
}
.hand {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.hand-card {
  border-radius: 8px;
  padding: 2px;
  cursor: pointer;
}
.hand-card.chosen {
  outline: 2px solid var(--warn);
}
</style>
