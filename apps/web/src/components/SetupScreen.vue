<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { useGameStore, standardPreset } from "../stores/game";
import { SKILLS, type SkillId } from "@chemcard/engine";
import type { GameConfig } from "@chemcard/engine";

const store = useGameStore();
const cfg = reactive<GameConfig>({
  ...standardPreset(),
  numPlayers: 2,
});
const names = ref<string[]>(["玩家1", "玩家2"]);
const voteTimeoutSec = ref(30);
/** 技能分配：玩家 id → 技能（D-32：每技能至多一人、每人至多一个技能） */
const skillPick = ref<Record<number, SkillId | "">>({ 0: "", 1: "" });

function onPlayerCount(n: number) {
  cfg.numPlayers = n;
  while (names.value.length < n) names.value.push(`玩家${names.value.length + 1}`);
  names.value = names.value.slice(0, n);
  skillPick.value = Object.fromEntries(Array.from({ length: n }, (_, i) => [i, skillPick.value[i] ?? ""]));
}

/** 已被其他玩家选走的技能 */
const takenSkills = computed(() => new Set(Object.values(skillPick.value).filter((v): v is SkillId => v !== "")));

function assignSkill(pid: number, skill: SkillId | "") {
  skillPick.value[pid] = skill;
}

/** 自动分配：按座位轮流分配互不相同的技能（每人至多一个、每技能至多一人） */
function autoAssign() {
  const picked = Object.values(skillPick.value).filter((v): v is SkillId => v !== "");
  const used = new Set(picked);
  let skillIdx = 0;
  const next: Record<number, SkillId | ""> = {};
  for (let pid = 0; pid < cfg.numPlayers; pid++) {
    const cur = skillPick.value[pid] ?? "";
    if (cur !== "") {
      next[pid] = cur;
      continue;
    }
    while (skillIdx < SKILLS.length && used.has(SKILLS[skillIdx]!.id)) skillIdx++;
    if (skillIdx >= SKILLS.length) {
      next[pid] = "";
      continue;
    }
    next[pid] = SKILLS[skillIdx]!.id;
    used.add(SKILLS[skillIdx]!.id);
    skillIdx++;
  }
  skillPick.value = next;
}

function start() {
  cfg.playerNames = names.value.map((s, i) => s.trim() || `玩家${i + 1}`);
  cfg.voteTimeoutMs = voteTimeoutSec.value * 1000;
  const assignments: Partial<Record<SkillId, number>> = {};
  for (const [pid, skill] of Object.entries(skillPick.value)) {
    if (skill) assignments[skill] = Number(pid);
  }
  cfg.skillAssignments = assignments;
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

    <label>技能系统（默认关）
      <input type="checkbox" v-model="cfg.skillsEnabled" />
    </label>

    <!-- 技能分配（D-32：每技能至多一人、每人至多一个技能） -->
    <div v-if="cfg.skillsEnabled" class="skill-assign">
      <div class="skill-head">
        <span class="dim">技能分配（每人一个、不可重复）</span>
        <button class="ghost small" @click="autoAssign">自动分配</button>
      </div>
      <div v-for="(n, i) in names" :key="i" class="skill-row">
        <span>{{ i + 1 }} 号 {{ n }}</span>
        <select :value="skillPick[i] ?? ''" @change="assignSkill(i, ($event.target as HTMLSelectElement).value as SkillId | '')">
          <option value="">无</option>
          <option v-for="sk in SKILLS" :key="sk.id" :value="sk.id" :disabled="takenSkills.has(sk.id) && skillPick[i] !== sk.id">
            {{ sk.name }}
          </option>
        </select>
      </div>
    </div>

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
.skill-assign {
  background: var(--panel-light);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.skill-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.skill-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.dim {
  color: var(--text-dim);
  font-size: 12px;
}
.small {
  font-size: 12px;
  padding: 2px 8px;
}
.actions {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
}
</style>
