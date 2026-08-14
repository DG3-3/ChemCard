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
    <h1 class="title">ChemCard</h1>
    <p class="subtitle">Chemophlage 化学卡牌游戏 · 数字版</p>
    <div class="actions">
      <button class="primary" @click="store.go('setup')">开始对局</button>
      <button v-if="store.game" @click="store.screen = 'game'">继续对局</button>
      <button :disabled="saves.length === 0" @click="refreshSaves">刷新存档</button>
    </div>
    <div v-if="saves.length" class="saves">
      <h3>读取存档</h3>
      <div v-for="s in saves" :key="s" class="save-row">
        <span>{{ s }}</span>
        <button @click="loadSave(s)">读取</button>
        <button class="ghost" @click="store.deleteSave(s); refreshSaves()">删除</button>
      </div>
      <p v-if="loadError" class="error">{{ loadError }}</p>
    </div>
    <p class="hint">本地热座 · 2–8 人 · 无需网络</p>
  </div>
</template>

<style scoped>
.menu {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
}
.title {
  font-size: 56px;
  margin: 0;
  color: var(--accent);
  letter-spacing: 6px;
}
.subtitle {
  color: var(--text-dim);
  margin: 0 0 24px;
}
.actions {
  display: flex;
  gap: 12px;
}
.saves {
  margin-top: 24px;
  min-width: 320px;
  background: var(--panel);
  padding: 16px;
  border-radius: 10px;
}
.saves h3 {
  margin: 0 0 10px;
  font-size: 14px;
  color: var(--text-dim);
}
.save-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 1px solid #ffffff12;
}
.error {
  color: var(--danger);
  font-size: 13px;
}
.hint {
  margin-top: 32px;
  color: var(--text-dim);
  font-size: 13px;
}
</style>
