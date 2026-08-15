<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore } from "../stores/game";

const store = useGameStore();
const emit = defineEmits<{ close: [] }>();

const players = computed(() => store.snap?.players ?? []);
const meIdx = computed(() => store.snap?.currentPlayerIdx ?? 0);

/** 默认质疑者 = 当前座位；默认被质疑者 = 最近出牌玩家 */
const defaultTarget = computed(() => {
  const s = store.snap;
  if (!s) return null;
  const last = s.board[s.board.length - 1];
  return last ? last.playerId : s.currentPlayerIdx;
});

const challengerId = ref<number>(meIdx.value);
const targetId = ref<number | null>(defaultTarget.value);
const errorMsg = ref("");

/** 被质疑者限制为「打过当前化学方程式的人」（issue：#2）：场上所有出牌玩家 */
const contributors = computed(() => {
  const s = store.snap;
  if (!s) return new Set<number>();
  return new Set(s.board.map((t) => t.playerId));
});
const targetOptions = computed(() =>
  players.value.filter((p) => p.id !== challengerId.value && contributors.value.has(p.id)),
);

function confirm() {
  errorMsg.value = "";
  if (targetId.value === null) {
    errorMsg.value = "请选择被质疑者";
    return;
  }
  if (store.challenge(challengerId.value, targetId.value)) emit("close");
  else errorMsg.value = store.lastError || "无法发起质疑";
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>发起质疑</h3>
      <p class="dim">质疑可在任意玩家回合发动；选择质疑者与被质疑者（仅限打过当前方程式的人）</p>
      <div class="row">
        <label>
          质疑者
          <select v-model.number="challengerId">
            <option v-for="p in players" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </label>
        <label>
          被质疑者
          <select v-model.number="targetId">
            <option :value="null" disabled>选择被质疑者</option>
            <option v-for="p in targetOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </label>
      </div>
      <p v-if="errorMsg" class="error">{{ errorMsg }}</p>
      <div class="actions">
        <button class="primary" @click="confirm">确认质疑</button>
        <button class="ghost" @click="emit('close')">取消</button>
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
  z-index: 45;
}
.modal-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 24px 32px;
  min-width: 420px;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.row {
  display: flex;
  gap: 20px;
  margin: 16px 0;
}
label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}
select {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--panel-light);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 14px;
}
.error {
  color: var(--danger);
  font-size: 13px;
}
.actions {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
}
</style>
