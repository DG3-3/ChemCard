<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useGameStore } from "../stores/game";

const store = useGameStore();
const saves = ref<string[]>([]);
const loadError = ref("");

function refreshSaves() {
  saves.value = store.listSaves();
}
onMounted(refreshSaves);

function loadSave(name: string) {
  loadError.value = "";
  if (!store.loadGame(name)) {
    loadError.value = store.lastError;
  }
}
</script>

<template>
  <div class="menu">
    <p class="kicker">CHEMOPHLAGE · 本地热座</p>
    <h1 class="title">ChemCard</h1>
    <div class="rule"></div>
    <p class="subtitle">化学卡牌 · 构造化学式 · pH 计分淘汰</p>
    <div class="actions">
      <button class="primary" @click="store.go('setup')">开始对局</button>
      <button v-if="store.game" @click="store.screen = 'game'">继续对局</button>
      <button :disabled="saves.length === 0" @click="refreshSaves">刷新存档</button>
    </div>
    <div v-if="saves.length" class="saves">
      <h3>读取存档</h3>
      <div v-for="s in saves" :key="s" class="save-row">
        <span>{{ s }}</span>
        <div class="row-ops">
          <button class="sm" @click="loadSave(s)">读取</button>
          <button class="ghost sm" @click="store.deleteSave(s); refreshSaves()">删除</button>
        </div>
      </div>
      <p v-if="loadError" class="error">{{ loadError }}</p>
    </div>
    <p class="hint">2–8 人 · 无需网络 · 数据仅存本机</p>
  </div>
</template>

<style scoped>
.menu {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
}
.kicker {
  font-family: var(--mono);
  font-size: 12px;
  letter-spacing: 6px;
  color: var(--ink-faint);
  margin: 0 0 6px;
}
.title {
  font-family: var(--mono);
  font-size: 72px;
  margin: 0;
  color: var(--ink);
  letter-spacing: 8px;
  font-weight: 800;
  text-shadow: 0 4px 24px #000000aa;
}
/* pH 指示剂下划线：绿 → 青 → 橙 → 红 */
.rule {
  width: 240px;
  height: 4px;
  border-radius: 2px;
  margin: 4px 0 14px;
  background: linear-gradient(90deg, var(--neutral), var(--alkali), var(--acid), var(--danger));
}
.subtitle {
  color: var(--ink-dim);
  margin: 0 0 26px;
  font-size: 14px;
  letter-spacing: 1px;
}
.actions {
  display: flex;
  gap: 12px;
}
.saves {
  margin-top: 28px;
  min-width: 320px;
  background: var(--panel);
  border: 1px solid var(--line);
  padding: 16px;
  border-radius: 10px;
}
.saves h3 {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--ink-dim);
  letter-spacing: 2px;
}
.save-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 1px solid var(--line);
}
.row-ops {
  display: flex;
  gap: 6px;
}
.error {
  color: var(--danger);
  font-size: 13px;
}
.hint {
  margin-top: 28px;
  color: var(--ink-faint);
  font-size: 12px;
  letter-spacing: 1px;
}
</style>
