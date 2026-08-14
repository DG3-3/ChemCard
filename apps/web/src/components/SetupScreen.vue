<script setup lang="ts">
import { reactive, ref } from "vue";
import { useGameStore, standardPreset } from "../stores/game";
import type { GameConfig } from "@chemcard/engine";

const store = useGameStore();
const cfg = reactive<GameConfig>({
  ...standardPreset(),
  numPlayers: 2,
});
const names = ref<string[]>(["玩家1", "玩家2"]);
const voteTimeoutSec = ref(30);

function onPlayerCount(n: number) {
  cfg.numPlayers = n;
  while (names.value.length < n) names.value.push(`玩家${names.value.length + 1}`);
  names.value = names.value.slice(0, n);
}

function start() {
  cfg.playerNames = names.value.map((s, i) => s.trim() || `玩家${i + 1}`);
  cfg.voteTimeoutMs = voteTimeoutSec.value * 1000;
  store.startGame({ ...cfg });
}
</script>

<template>
  <div class="setup">
    <h2>创建对局</h2>
    <label>人数
      <select :value="cfg.numPlayers" @change="onPlayerCount(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="n in [2, 3, 4, 5, 6, 7, 8]" :key="n" :value="n">{{ n }} 人</option>
      </select>
    </label>

    <div class="names">
      <label v-for="(n, i) in names" :key="i">
        {{ i + 1 }} 号
        <input v-model="names[i]" placeholder="玩家名" />
      </label>
    </div>

    <label>投票开关
      <input type="checkbox" v-model="cfg.voteEnabled" />
    </label>
    <label v-if="cfg.voteEnabled">投票时限（秒）
      <input type="number" min="10" max="120" v-model.number="voteTimeoutSec" />
    </label>

    <label>技能系统（二期，默认关）
      <input type="checkbox" v-model="cfg.skillsEnabled" />
    </label>

    <label>队伍模式（相邻 2 人一队、共用一个烧杯）
      <input type="checkbox" v-model="cfg.teamMode" />
    </label>

    <label>自动整理手牌
      <input type="checkbox" v-model="store.sortHand" />
    </label>

    <label>座位顺序
      <select v-model="cfg.seatOrder">
        <option value="random">随机</option>
      </select>
    </label>

    <div class="actions">
      <button @click="store.go('menu')">返回</button>
      <button class="primary" @click="start">开始对局</button>
    </div>
  </div>
</template>

<style scoped>
.setup {
  max-width: 480px;
  margin: 40px auto;
  background: var(--panel);
  padding: 24px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
label {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}
input[type="text"],
input[type="number"],
select {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--panel-light);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 14px;
}
.names {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.names label {
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.actions {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
}
</style>
