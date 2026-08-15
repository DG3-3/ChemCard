<script setup lang="ts">
import { computed } from "vue";
import { useGameStore } from "../stores/game";
import type { VoteSession } from "@chemcard/engine";

const props = defineProps<{
  session: VoteSession;
  countdown: number;
}>();

const store = useGameStore();

const pending = computed(() =>
  props.session.voted.map((v, i) => (v ? null : i)).filter((i): i is number => i !== null),
);

function vote(playerId: number, verdict: "continue" | "unreasonable") {
  store.castVote(playerId, verdict);
}
</script>

<template>
  <div class="modal">
    <div class="modal-card">
      <h3>质疑投票</h3>
      <p class="desc">{{ session.description }}</p>
      <p class="dim">
        <template v-if="session.trigger === 'liability'">被追究者：{{ store.snap?.players[session.targetPlayerId]?.name }}</template>
        <template v-else>被质疑者：{{ store.snap?.players[session.targetPlayerId]?.name }}</template>
        ·
        <template v-if="session.challengerPlayerId !== null">
          {{ session.trigger === "liability" ? "发起者" : "质疑者" }}：{{ store.snap?.players[session.challengerPlayerId]?.name }} ·
        </template>
        剩余 {{ countdown }}s（超时视为弃权）
      </p>
      <div class="voters">
        <div v-for="p in store.snap?.players ?? []" :key="p.id" class="voter" :class="{ voted: session.voted[p.id] }">
          <span>{{ p.name }}</span>
          <span v-if="session.voted[p.id]" class="verdict">{{ session.verdicts[p.id] === "unreasonable" ? "不合理" : "可继续" }}</span>
          <div v-else class="vote-btns">
            <button class="ok" @click="vote(p.id, 'continue')">可继续</button>
            <button class="bad" @click="vote(p.id, 'unreasonable')">不合理</button>
          </div>
        </div>
      </div>
      <p v-if="pending.length === 0" class="dim">等待结算…</p>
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
  min-width: 380px;
}
.desc {
  color: var(--warn);
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.voters {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.voter {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.vote-btns {
  display: flex;
  gap: 6px;
}
.ok {
  background: var(--ok);
  color: #083018;
}
.bad {
  background: var(--danger);
  color: #fff;
}
.verdict {
  font-weight: 700;
}
</style>
