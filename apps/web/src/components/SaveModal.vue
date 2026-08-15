<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore, AUTO_SAVE, MAX_MANUAL_SAVES } from "../stores/game";

const store = useGameStore();
const emit = defineEmits<{ close: [] }>();

const saves = ref<string[]>([]);
const newName = ref("");
const errorMsg = ref("");

function refresh() {
  saves.value = store.listSaves().sort((a, b) => (a === AUTO_SAVE ? -1 : b === AUTO_SAVE ? 1 : a.localeCompare(b)));
}
refresh();

const manualSaves = computed(() => saves.value.filter((s) => s !== AUTO_SAVE));
const canNew = computed(() => manualSaves.value.length < MAX_MANUAL_SAVES);

function doSave(name: string) {
  const r = store.saveGame(name);
  if (r.ok) {
    emit("close");
  } else {
    errorMsg.value = r.reason ?? "存档失败";
  }
}

function saveTo(slot: string) {
  errorMsg.value = "";
  doSave(slot);
}

function saveNew() {
  errorMsg.value = "";
  const n = newName.value.trim();
  if (!n) {
    errorMsg.value = "请输入存档名称";
    return;
  }
  doSave(n);
}

function remove(name: string) {
  store.deleteSave(name);
  refresh();
}
</script>

<template>
  <div class="modal" @click.self="emit('close')">
    <div class="modal-card">
      <h3>存档</h3>
      <p class="dim">
        退出对局时自动保存到「{{ AUTO_SAVE }}」；手动存档最多 {{ MAX_MANUAL_SAVES }} 个
        （当前 {{ manualSaves.length }}/{{ MAX_MANUAL_SAVES }}）。
      </p>

      <div class="list">
        <div v-for="s in saves" :key="s" class="row">
          <span class="name">{{ s }}</span>
          <div class="ops">
            <button class="primary small" @click="saveTo(s)">保存到此槽位</button>
            <button v-if="s !== AUTO_SAVE" class="ghost small" @click="remove(s)">删除</button>
          </div>
        </div>
      </div>

      <div v-if="canNew" class="new-row">
        <input v-model="newName" placeholder="新存档名称（如 第二局-3轮）" @keyup.enter="saveNew" />
        <button class="primary" @click="saveNew">新建存档</button>
      </div>
      <p v-else class="dim">手动存档已满，请先删除旧档。</p>

      <p v-if="errorMsg" class="error">{{ errorMsg }}</p>
      <div class="actions">
        <button class="ghost" @click="emit('close')">关闭</button>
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
  z-index: 46;
}
.modal-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 24px 32px;
  min-width: 440px;
  max-width: 560px;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.list {
  margin: 12px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid #ffffff12;
  padding: 4px 0;
}
.ops {
  display: flex;
  gap: 6px;
}
.small {
  font-size: 12px;
  padding: 2px 8px;
}
.new-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.new-row input {
  flex: 1;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--panel-light);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 13px;
}
.error {
  color: var(--danger);
  font-size: 13px;
}
.actions {
  margin-top: 12px;
  text-align: right;
}
</style>
