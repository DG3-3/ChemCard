<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useGameStore } from "../stores/game";
import CardView from "./CardView.vue";
import { SKILLS, type SkillId } from "@chemcard/engine";

const props = defineProps<{ skillId: SkillId }>();
const emit = defineEmits<{ close: [] }>();

const store = useGameStore();
const snap = computed(() => store.snap);

const isReorder = props.skillId === "peek-reorder";
const isPeekDraw = props.skillId === "peek-draw";
const isNoMarket = props.skillId === "no-market";
const isNoChemistry = props.skillId === "no-chemistry";

// ---- 技能参数（第一段） ----
const deck = ref<"element" | "number" | "symbol">("element");
const targetPlayerId = ref<number | null>(null);
const category = ref<"element" | "number">("element");
const bannedFormula = ref("");
const suggestion = ref("");
/** 技能发动者（禁化学式可在他人回合由持有者发动，issue：#2；默认当前视角玩家） */
const casterPlayerId = ref<number | null>(null);
const errorMsg = ref("");

const players = computed(() => snap.value?.players ?? []);
const meIdx = computed(() => snap.value?.currentPlayerIdx ?? 0);
/** 视角玩家（当前操作者） */
const viewIdx = computed(() => store.viewPlayerId);

/** 目标玩家选项（禁化学式排除发动者自己；禁化学式目标可为当前回合玩家） */
const targetOptions = computed(() => {
  const excludeSelf = isNoChemistry;
  return players.value.filter((p) => !excludeSelf || p.id !== (casterPlayerId.value ?? viewIdx.value));
});
/** 发动者选项：持有该技能的玩家（禁化学式他人回合发动） */
const casterOptions = computed(() => {
  const sid = props.skillId;
  const assign = store.game?.config.skillAssignments ?? {};
  const holder = Object.entries(assign).find(([skill, pid]) => skill === sid && pid !== undefined);
  if (!holder) return [];
  const pid = holder[1] as number;
  return players.value.filter((p) => p.id === pid);
});

// ---- 第二段（pending） ----
const pending = computed(() => snap.value?.skillPending ?? null);
const pendingPhase = computed(() => (pending.value ? true : false));
const order = ref<string[]>([]);
const takeCardId = ref<string | null>(null);
const giveCardId = ref<string | null>(null);

// peek-reorder：初始化顺序为当前牌序（顶 → 底）
const peeked = computed(() => pending.value?.peeked ?? []);
function initOrder() {
  if (order.value.length === 0 && peeked.value.length) {
    order.value = peeked.value.map((c) => c.instanceId);
  }
}

const ownHand = computed(() => {
  const s = snap.value;
  if (!s) return [];
  return s.players[s.currentPlayerIdx]?.hand ?? [];
});
/** 可给出的同类牌（与所取牌同类） */
const giveOptions = computed(() => {
  if (!takeCardId.value) return [];
  const taken = peeked.value.find((c) => c.instanceId === takeCardId.value);
  if (!taken) return [];
  return ownHand.value.filter((c) => c.type === taken.type);
});

function move(id: string, dir: -1 | 1) {
  const i = order.value.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.value.length) return;
  const arr = [...order.value];
  [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  order.value = arr;
}

// 进入第二段时初始化重排顺序
watch(pendingPhase, (v) => {
  if (v) initOrder();
});

/** 第一段：确认技能参数 → 发动技能 */
function confirmSetup() {
  errorMsg.value = "";
  const opts: Record<string, unknown> = {};
  if (isReorder) opts.deck = deck.value;
  if (isPeekDraw || isNoChemistry) {
    if (targetPlayerId.value === null) {
      errorMsg.value = "请选择目标玩家";
      return;
    }
    opts.targetPlayerId = targetPlayerId.value;
  }
  if (isPeekDraw) opts.category = category.value;
  if (isNoChemistry) {
    if (casterPlayerId.value === null) casterPlayerId.value = viewIdx.value;
    opts.casterPlayerId = casterPlayerId.value;
    if (!bannedFormula.value.trim()) {
      errorMsg.value = "请输入被禁化学式（如 CO2）";
      return;
    }
    opts.bannedFormula = bannedFormula.value.trim();
    opts.suggestion = suggestion.value.trim();
  }
  const r = store.useSkill(props.skillId, opts);
  if (!r) {
    errorMsg.value = store.lastError || "技能发动失败";
    return;
  }
  // 发动成功：两段式技能等待第二段；否则直接关闭
  if (!store.snap?.skillPending) emit("close");
}

function doResolve(o: { order?: string[]; take?: string; give?: string; discard?: string; cancel?: boolean }) {
  if (store.skillResolve(o)) emit("close");
}

function cancelSkill() {
  if (pending.value) {
    store.skillResolve({ cancel: true });
  }
  emit("close");
}
</script>

<template>
  <div class="skill-overlay">
    <div class="skill-card">
      <h3>{{ isReorder ? "看牌重排" : isPeekDraw ? "看牌抽/弃" : isNoMarket ? "禁市场" : "禁化学式" }}</h3>
      <p class="desc" v-if="!pendingPhase">{{ SKILLS.find((s) => s.id === props.skillId)?.desc }}</p>

      <!-- 第二段：处理查看结果 -->
      <template v-if="pendingPhase">
        <!-- 看牌重排：任意调换顺序 -->
        <template v-if="isReorder">
          <p class="dim">{{ deck }} 牌堆顶 {{ peeked.length }} 张：点击上下箭头任意调换顺序（顶部 → 底部）</p>
          <div class="peeked reorder">
            <div v-for="(cid, i) in order" :key="cid" class="peek-item">
              <CardView :card="peeked.find((c) => c.instanceId === cid)!" />
              <div class="reorder-btns">
                <button class="mini" :disabled="i === 0" @click="move(cid, -1)">▲</button>
                <button class="mini" :disabled="i === order.length - 1" @click="move(cid, 1)">▼</button>
              </div>
              <span class="peek-label">{{ ["顶部", "中间", "底部"][i] }}</span>
            </div>
          </div>
          <div class="actions">
            <button class="primary" @click="doResolve({ order })">确认顺序</button>
            <button class="ghost" @click="cancelSkill">取消</button>
          </div>
        </template>

        <!-- 看牌抽/弃：拿走（给同类牌）或弃掉 -->
        <template v-else-if="isPeekDraw">
          <p class="dim">目标玩家的 {{ category === "element" ? "3 张元素" : "2 张数字" }}：拿走一张（并给其一张同类牌）或弃一张</p>
          <div class="peeked">
            <div v-for="c in peeked" :key="c.instanceId" class="peek-item" :class="{ chosen: takeCardId === c.instanceId }">
              <CardView :card="c" />
              <div class="peek-btns">
                <button class="mini ok" @click="takeCardId = c.instanceId; giveCardId = null">拿走</button>
                <button class="mini bad" @click="doResolve({ discard: c.instanceId })">弃掉</button>
              </div>
            </div>
          </div>
          <template v-if="takeCardId">
            <p class="dim">选择要给出的同类牌：</p>
            <div class="give-row">
              <button v-for="g in giveOptions" :key="g.instanceId" class="give-card" :class="{ chosen: giveCardId === g.instanceId }" @click="giveCardId = g.instanceId">
                {{ g.name }}
              </button>
              <span v-if="giveOptions.length === 0" class="dim">没有同类牌可给出，只能选择「弃掉」</span>
            </div>
            <div class="actions">
              <button class="primary" :disabled="!giveCardId" @click="doResolve({ take: takeCardId!, give: giveCardId! })">确认拿走</button>
              <button class="ghost" @click="cancelSkill">取消</button>
            </div>
          </template>
        </template>
      </template>

      <!-- 第一段：选择参数 -->
      <template v-else>
        <template v-if="isReorder">
          <p class="dim">选择要查看的牌堆（顶 3 张）</p>
          <div class="row">
            <button v-for="d in (['element', 'number', 'symbol'] as const)" :key="d" class="choice" :class="{ chosen: deck === d }" @click="deck = d">
              {{ d === "element" ? "元素" : d === "number" ? "数字" : "符号" }}
            </button>
          </div>
        </template>

        <template v-if="isPeekDraw">
          <p class="dim">选择目标玩家与查看类别</p>
          <div class="row">
            <select v-model.number="targetPlayerId">
              <option :value="null" disabled>选择目标玩家</option>
              <option v-for="p in targetOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <select v-model="category">
              <option value="element">3 张元素</option>
              <option value="number">2 张数字</option>
            </select>
          </div>
        </template>

        <template v-if="isNoMarket">
          <p class="dim">禁止谁进入市场一轮？</p>
          <div class="row">
            <select v-model.number="targetPlayerId">
              <option :value="null" disabled>选择目标玩家</option>
              <option v-for="p in targetOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </div>
        </template>

        <template v-if="isNoChemistry">
          <p class="dim">由谁发动？禁止谁打出哪个化学式？（并给出替代方案，仅建议性质）</p>
          <div class="col">
            <select v-model.number="casterPlayerId">
              <option v-for="p in casterOptions" :key="p.id" :value="p.id">发动者：{{ p.name }}</option>
            </select>
            <select v-model.number="targetPlayerId">
              <option :value="null" disabled>选择目标玩家</option>
              <option v-for="p in targetOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <input v-model="bannedFormula" placeholder="被禁化学式，如 CO2" />
            <input v-model="suggestion" placeholder="替代方案（建议，可选），如 CO" />
          </div>
        </template>

        <p v-if="errorMsg" class="error">{{ errorMsg }}</p>
        <div class="actions">
          <button class="primary" @click="confirmSetup">确认发动</button>
          <button class="ghost" @click="emit('close')">取消</button>
        </div>
      </template>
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
  max-width: 520px;
  text-align: center;
}
.desc {
  color: var(--warn);
  font-size: 13px;
}
.dim {
  color: var(--text-dim);
  font-size: 13px;
}
.row {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin: 12px 0;
  align-items: center;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 12px 0;
  align-items: center;
}
.col input,
select {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--panel-light);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 13px;
}
.choice {
  background: var(--panel-light);
  border-radius: 8px;
  padding: 8px 14px;
}
.choice.chosen,
.give-card.chosen,
.peek-item.chosen {
  outline: 2px solid var(--accent);
}
.peeked {
  display: flex;
  justify-content: center;
  gap: 12px;
  margin: 14px 0;
  flex-wrap: wrap;
}
.peek-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.peek-item.reorder {
  width: 120px;
}
.reorder-btns {
  display: flex;
  gap: 4px;
}
.mini {
  font-size: 12px;
  padding: 2px 8px;
}
.mini.ok {
  background: var(--ok);
  color: #083018;
}
.mini.bad {
  background: var(--danger);
}
.peek-btns {
  display: flex;
  gap: 4px;
}
.peek-label {
  font-size: 11px;
  color: var(--accent);
}
.give-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin: 8px 0;
}
.give-card {
  background: var(--panel-light);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
}
.error {
  color: var(--danger);
  font-size: 13px;
}
.actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin-top: 10px;
}
</style>
