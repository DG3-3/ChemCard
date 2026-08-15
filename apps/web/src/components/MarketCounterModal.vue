<script setup lang="ts">
import { computed } from "vue";
import { useGameStore } from "../stores/game";

const store = useGameStore();
const emit = defineEmits<{ close: [] }>();

const pending = computed(() => store.snap?.marketCounterPending ?? null);
const players = computed(() => store.snap?.players ?? []);
const holderId = computed(() => store.game?.config.skillAssignments?.["no-market"] ?? null);

const borrowerName = computed(() => players.value[pending.value?.borrowerId ?? -1]?.name ?? "");
const holderName = computed(() => players.value[holderId.value ?? -1]?.name ?? "");

function choose(veto: boolean) {
  store.resolveMarketCounter(veto);
  emit("close");
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>禁市场技能</h3>
      <p class="desc">{{ borrowerName }} 刚从市场借入了一张牌。</p>
      <p class="dim">
        {{ holderName }} 持有「禁市场」技能：发动可<b>禁止这次借牌</b>（借牌退回市场、抵押退回手牌），
        发动后技能进入冷却。
      </p>
      <div class="actions">
        <button @click="choose(false)">不发动（借牌成立）</button>
        <button class="primary" @click="choose(true)">发动技能 · 禁止借牌</button>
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
</style>
