<script setup lang="ts">
import { computed } from "vue";
import { useGameStore } from "../stores/game";

const store = useGameStore();
const emit = defineEmits<{ close: [] }>();

const pending = computed(() => store.snap?.liabilityPending ?? null);
const players = computed(() => store.snap?.players ?? []);

const targetName = computed(() => players.value[pending.value?.targetId ?? -1]?.name ?? "");
const riskyName = computed(() => players.value[pending.value?.riskyPlayerId ?? -1]?.name ?? "");
const riskyCards = computed(() => pending.value?.riskyCardNames ?? []);

function choose(prosecute: boolean) {
  store.resolveLiability(prosecute);
  emit("close");
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>追究冒险者责任</h3>
      <p class="desc">{{ targetName }} 的出牌被判定不合理，但场上存在更早通过的冒险牌。</p>
      <p class="dim">
        冒险牌来自 <strong>{{ riskyName }}</strong>：{{ riskyCards.join("、") || "（已不可见）" }}
      </p>
      <p class="dim">你可以选择直接吃粉，或发起投票追究 {{ riskyName }} 的责任（投票通过则由其吃粉，你无责）。</p>
      <div class="actions">
        <button class="bad" @click="choose(false)">直接吃粉</button>
        <button class="primary" @click="choose(true)">发起追究投票</button>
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
  z-index: 48;
}
.modal-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 24px 32px;
  min-width: 420px;
  max-width: 520px;
}
.desc {
  color: var(--warn);
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.actions {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
}
.bad {
  background: var(--danger);
}
</style>
