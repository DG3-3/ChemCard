<script setup lang="ts">
import type { SkillPending } from "@chemcard/engine";
import CardView from "./CardView.vue";

const props = defineProps<{ pending: SkillPending }>();
const emit = defineEmits<{
  resolve: [opts: { keepCardId?: string; draw?: boolean; discard?: boolean; cancel?: boolean }];
}>();

const isReorder = props.pending.skillId === "peek-reorder";
const isDraw = props.pending.skillId === "peek-draw";
</script>

<template>
  <div class="skill-overlay">
    <div class="skill-card">
      <h3>{{ isReorder ? "看牌重排" : "看牌抽/弃" }}</h3>
      <p class="dim" v-if="isReorder">牌堆顶 {{ pending.peeked.length }} 张：选择一张放回顶部，其余放回底部</p>
      <p class="dim" v-else>牌堆顶 1 张：抽入手中或弃入弃牌堆</p>

      <div class="peeked">
        <div v-for="c in pending.peeked" :key="c.instanceId" class="peek-item" @click="emit('resolve', { keepCardId: c.instanceId })">
          <CardView :card="c" />
          <span v-if="isReorder" class="peek-label">放回顶部</span>
        </div>
      </div>

      <div v-if="isDraw" class="actions">
        <button class="primary" @click="emit('resolve', { draw: true })">抽入手牌</button>
        <button @click="emit('resolve', { discard: true })">弃入弃牌堆</button>
      </div>
      <div class="actions">
        <button class="ghost" @click="emit('resolve', { cancel: true })">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.skill-overlay {
  position: fixed;
  inset: 0;
  background: #000000a8;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.skill-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 24px 32px;
  max-width: 460px;
  text-align: center;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.peeked {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin: 16px 0;
}
.peek-item {
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.peek-item:hover .peek-label {
  opacity: 1;
}
.peek-label {
  font-size: 11px;
  color: var(--accent);
  opacity: 0;
}
.actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin-top: 8px;
}
</style>
