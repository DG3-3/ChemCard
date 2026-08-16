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
/** 座位顺序（issue：#4）：随机 或 手动排列的玩家顺序 */
const seatRandom = ref(true);
const seatOrder = ref<number[]>([0, 1, 2, 3, 4, 5, 6, 7]);
/** 队伍模式（issue：#5）：队伍人数 + 每名玩家所属队伍 */
const teamSize = ref(2);
const teamOf = ref<Record<number, number>>({ 0: 1, 1: 1 });
const teamEnabled = ref(false);

function onPlayerCount(n: number) {
  cfg.numPlayers = n;
  while (names.value.length < n) names.value.push(`玩家${names.value.length + 1}`);
  names.value = names.value.slice(0, n);
  skillPick.value = Object.fromEntries(Array.from({ length: n }, (_, i) => [i, skillPick.value[i] ?? ""]));
  seatOrder.value = seatOrder.value.slice(0, n);
  // 重置队伍为顺序分组
  teamSize.value = Math.min(2, n);
  teamOf.value = Object.fromEntries(Array.from({ length: n }, (_, i) => [i, Math.floor(i / teamSize.value) + 1]));
  if (teamSize.value > 4) teamSize.value = 4;
}

/** 队伍总数与每队人数上限 */
const numTeams = computed(() => {
  const ids = new Set(Object.values(teamOf.value));
  return Math.max(1, ids.size);
});
const teamOptions = computed(() => Array.from({ length: numTeams.value }, (_, i) => i + 1));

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

/** 座位顺序：上移/下移（issue：#4） */
function moveSeat(idx: number, dir: -1 | 1) {
  const j = idx + dir;
  if (idx < 0 || j < 0 || j >= cfg.numPlayers) return;
  const arr = [...seatOrder.value];
  [arr[idx], arr[j]] = [arr[j]!, arr[idx]!];
  seatOrder.value = arr;
}

/** 队伍人数调整：重置为顺序分组 */
function applyTeamSize() {
  const n = cfg.numPlayers;
  teamOf.value = Object.fromEntries(Array.from({ length: n }, (_, i) => [i, Math.floor(i / teamSize.value) + 1]));
}

function start() {
  cfg.playerNames = names.value.map((s, i) => s.trim() || `玩家${i + 1}`);
  cfg.voteTimeoutMs = voteTimeoutSec.value * 1000;
  cfg.seatOrder = seatRandom.value ? "random" : seatOrder.value.slice(0, cfg.numPlayers);
  const assignments: Partial<Record<SkillId, number>> = {};
  for (const [pid, skill] of Object.entries(skillPick.value)) {
    if (skill) assignments[skill] = Number(pid);
  }
  cfg.skillAssignments = assignments;
  cfg.teamMode = teamEnabled.value;
  if (teamEnabled.value) {
    cfg.teamSize = teamSize.value;
    // 显式队伍：按队伍号分组（每人恰好一队）
    const groups = new Map<number, number[]>();
    for (let pid = 0; pid < cfg.numPlayers; pid++) {
      const t = teamOf.value[pid] ?? 1;
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t)!.push(pid);
    }
    cfg.teams = [...groups.values()].map((playerIds) => ({ playerIds }));
  }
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
      <label v-for="(_n, i) in names" :key="i">
        {{ i + 1 }} 号
        <input v-model="names[i]" placeholder="玩家名" />
      </label>
    </div>

    <!-- 座位顺序（issue：#4）：随机 或 手动排列 -->
    <label>座位顺序
      <input type="checkbox" v-model="seatRandom" />
      随机
    </label>
    <div v-if="!seatRandom" class="seat-list">
      <div v-for="(pid, i) in seatOrder.slice(0, cfg.numPlayers)" :key="i" class="seat-row">
        <span>{{ i + 1 }} 位：{{ names[pid] ?? `玩家${pid + 1}` }}</span>
        <div class="ops">
          <button class="small" :disabled="i === 0" @click="moveSeat(i, -1)">▲</button>
          <button class="small" :disabled="i === seatOrder.slice(0, cfg.numPlayers).length - 1" @click="moveSeat(i, 1)">▼</button>
        </div>
      </div>
    </div>

    <label>投票时限（秒）
      <input type="number" min="10" max="120" v-model.number="voteTimeoutSec" />
    </label>

    <label>技能系统
      <input type="checkbox" v-model="cfg.skillsEnabled" />
    </label>

    <!-- 技能分配（D-32：每人一个、不可重复） -->
    <div v-if="cfg.skillsEnabled" class="panel">
      <div class="head">
        <span class="dim">技能分配（每人一个、不可重复）</span>
        <button class="ghost small" @click="autoAssign">自动分配</button>
      </div>
      <div v-for="(n, i) in names" :key="i" class="row">
        <span>{{ i + 1 }} 号 {{ n }}</span>
        <select :value="skillPick[i] ?? ''" @change="assignSkill(i, ($event.target as HTMLSelectElement).value as SkillId | '')">
          <option value="">无</option>
          <option v-for="sk in SKILLS" :key="sk.id" :value="sk.id" :disabled="takenSkills.has(sk.id) && skillPick[i] !== sk.id">
            {{ sk.name }}
          </option>
        </select>
      </div>
    </div>

    <!-- 队伍模式（issue：#5）：可选人数与自由组队，最多 4 人一队 -->
    <label>队伍模式
      <input type="checkbox" v-model="teamEnabled" />
    </label>
    <div v-if="teamEnabled" class="panel">
      <div class="head">
        <span class="dim">每队人数（1–4）</span>
        <select v-model.number="teamSize" @change="applyTeamSize">
          <option v-for="n in [1, 2, 3, 4]" :key="n" :value="n">{{ n }} 人</option>
        </select>
      </div>
      <div v-for="(n, i) in names" :key="i" class="row">
        <span>{{ i + 1 }} 号 {{ n }}</span>
        <select :value="teamOf[i] ?? 1" @change="teamOf[i] = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="t in teamOptions" :key="t" :value="t">第 {{ t }} 队</option>
        </select>
      </div>
    </div>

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
.panel {
  background: var(--panel-light);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.seat-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.seat-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}
.ops {
  display: flex;
  gap: 4px;
}
.small {
  font-size: 12px;
  padding: 1px 8px;
}
.dim {
  color: var(--text-dim);
  font-size: 12px;
}
.actions {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
}
</style>
