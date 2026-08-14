<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore } from "../stores/game";
import CardView from "./CardView.vue";
import VoteModal from "./VoteModal.vue";
import SettlementModal from "./SettlementModal.vue";
import SkillModal from "./SkillModal.vue";
import ChallengeModal from "./ChallengeModal.vue";
import { SKILLS, type SkillId } from "@chemcard/engine";
import type { Card, PlayOption, Compound, Team } from "@chemcard/engine";

const store = useGameStore();
const snap = computed(() => store.snap);

// ---- 出牌选择 ----
const selectedCardId = ref<string | null>(null);
const marketAction = ref<null | "borrow" | "return">(null);
const selectedSlot = ref<number | null>(null);

const plays = computed<PlayOption[]>(() => {
  void store.snap;
  return store.game?.legalPlays() ?? [];
});
const risky = computed<PlayOption[]>(() => {
  void store.snap;
  return store.game?.riskyPlays() ?? [];
});

const selectedCard = computed<Card | null>(() => {
  const s = snap.value;
  if (!s || !selectedCardId.value) return null;
  return s.players[s.currentPlayerIdx]?.hand.find((c) => c.instanceId === selectedCardId.value) ?? null;
});

/** 当前玩家手牌（自动整理：元素按 pH 升序 → 数字升序 → 符号） */
const currentHand = computed<Card[]>(() => {
  const s = snap.value;
  const hand = s?.players[s.currentPlayerIdx]?.hand ?? [];
  if (!store.sortHand) return hand;
  const rank = (c: Card) => (c.type === "element" ? 0 : c.type === "number" ? 1 : 2);
  const ph = (c: Card) => (c.type === "element" ? c.ph ?? 0 : 0);
  return [...hand].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      ph(a) - ph(b) ||
      (a.element ?? "").localeCompare(b.element ?? "") ||
      (a.value ?? 0) - (b.value ?? 0),
  );
});

const optionsForSelected = computed<PlayOption[]>(() => {
  if (!selectedCard.value) return [];
  return plays.value.filter((p) => p.cardId === selectedCard.value!.instanceId && p.skill !== "ph10-skip");
});
const riskyForSelected = computed<PlayOption[]>(() => {
  if (!selectedCard.value) return [];
  return risky.value.filter((p) => p.cardId === selectedCard.value!.instanceId);
});

function selectCard(card: Card) {
  if (snap.value?.phase !== "play") return;
  const opts = plays.value.filter((p) => p.cardId === card.instanceId);
  const riskyOpts = risky.value.filter((p) => p.cardId === card.instanceId);
  if (opts.length === 0 && riskyOpts.length === 0) return;
  selectedCardId.value = card.instanceId === selectedCardId.value ? null : card.instanceId;
}

function doPlay(opt: PlayOption) {
  if (opt.skill === "ph10-skip") {
    if (store.playCard(opt.cardId, { ph10Skip: true })) selectedCardId.value = null;
    return;
  }
  if (store.playCard(opt.cardId, { element: opt.element, value: opt.value })) {
    selectedCardId.value = null;
  }
}

// ---- 市场 ----
const currentBorrowableSlots = computed(() => {
  const g = store.game;
  if (!g) return [];
  return g.market.borrowableSlots();
});

// ---- 质疑（可在任意玩家回合发动，可选质疑者/被质疑者） ----
const challengeOpen = ref(false);
const canChallenge = computed(() => {
  const s = snap.value;
  return (
    !!s &&
    (s.phase === "turn-start" || s.phase === "play") &&
    s.board.length > 0 &&
    (store.game?.config.voteEnabled ?? false)
  );
});
const canBorrow = computed(() => {
  const s = snap.value;
  return s?.phase === "turn-start" && (store.game?.canEnterMarket() ?? false);
});
const canReturn = computed(() => {
  const s = snap.value;
  return s?.phase === "turn-start" && (store.game?.canReturnBorrow() ?? false);
});

function pickPledge(card: Card) {
  if (selectedSlot.value === null) return;
  if (store.borrow(selectedSlot.value, card.instanceId)) {
    marketAction.value = null;
    selectedSlot.value = null;
  }
}
function doReturn(card: Card) {
  if (store.returnBorrow(card.instanceId)) marketAction.value = null;
}

// ---- 牌桌公式文本 ----
function compoundText(c: Compound): string {
  return Object.entries(c.composition)
    .map(([el, n]) => el + (n > 1 ? `<sub>${n}</sub>` : ""))
    .join("");
}
const formulaText = computed(() => {
  const s = snap.value;
  if (!s) return "";
  const parts: string[] = [];
  const join = (list: Compound[], sep: string) =>
    list.map((c) => compoundText(c)).join(sep);
  if (s.parsed.reactants.length) parts.push(join(s.parsed.reactants, " + "));
  if (s.parsed.equalsPlayed) parts.push("=");
  if (s.parsed.products.length) parts.push(join(s.parsed.products, " + "));
  return parts.join(" ");
});

function saveNow() {
  const ok = store.saveGame(store.saveName || "自动存档");
  if (!ok) alert(store.lastError);
}
function backToMenu() {
  if (store.game && store.snap && store.snap.phase !== "game-over") store.saveGame(store.saveName || "自动存档");
  store.teardownGame();
  store.go("menu");
}

const voteCountdown = computed(() => {
  const v = snap.value?.vote;
  if (!v) return 0;
  return Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
});

// ---- 技能 ----
const skillModalSkill = ref<SkillId | null>(null);
const skillPanel = computed(() => {
  const s = snap.value;
  if (!s?.skillsEnabled) return null;
  if (s.phase !== "turn-start" && s.phase !== "play") return null;
  return s.players[s.currentPlayerIdx] ?? null;
});
/** 技能是否分配给当前玩家（独占分配，D-32） */
function skillAssignedToMe(id: SkillId): boolean {
  return store.game?.config.skillAssignments?.[id] === snap.value?.currentPlayerIdx;
}
function useSkill(id: SkillId) {
  const def = SKILLS.find((s) => s.id === id)!;
  if (def.needsDeck || def.needsTarget) {
    skillModalSkill.value = id; // 参数类技能先打开配置弹窗
  } else {
    store.useSkill(id); // 即时类技能（ph10 / mix）
  }
}
const skillEffectText = computed(() => {
  const s = snap.value;
  if (!s) return "";
  const parts: string[] = [];
  if (s.noMarket && s.noMarket.round === s.round) parts.push("禁市场生效中");
  if (s.noChemistry && s.noChemistry.round === s.round) parts.push("禁化学式生效中");
  return parts.join(" · ");
});

// ---- 组队 ----
const teamLabel = (t: Team) =>
  t.playerIds.map((id) => snap.value?.players[id]?.name ?? `玩家${id + 1}`).join("、");
</script>

<template>
  <div v-if="snap" class="game">
    <!-- 顶栏 -->
    <header class="topbar">
      <span>第 {{ snap.round }} 轮</span>
      <span class="cur">当前：{{ snap.players[snap.currentPlayerIdx]?.name }}</span>
      <span>阶段：{{ snap.phase }}</span>
      <span class="dim">牌堆 元素{{ snap.deckCounts.element }} 数字{{ snap.deckCounts.number }} 符号{{ snap.deckCounts.symbol }} 惩罚{{ snap.deckCounts.penalty }}</span>
      <span v-if="skillEffectText" class="skill-effect">{{ skillEffectText }}</span>
      <div class="spacer" />
      <button class="ghost" @click="saveNow">存档</button>
      <button class="ghost" @click="backToMenu">退出</button>
    </header>

    <!-- 主区 -->
    <main class="main">
      <!-- 左：市场 -->
      <aside class="market-panel">
        <h3>市场</h3>
        <div class="slots">
          <div v-for="(slot, i) in snap.market" :key="i" class="slot" :class="{ pickable: canBorrow && marketAction === 'borrow' }" @click="canBorrow && marketAction === 'borrow' ? (selectedSlot = selectedSlot === i ? null : i) : null">
            <CardView v-if="slot.card" :card="slot.card" />
            <div v-else class="empty-slot">空</div>
            <CardView v-if="slot.replacement" :card="slot.replacement" face-down />
            <div v-if="selectedSlot === i" class="slot-mark">✓</div>
          </div>
        </div>
        <div v-if="snap.phase === 'turn-start'" class="market-actions">
          <button v-if="canBorrow" :class="{ primary: marketAction === 'borrow' }" @click="marketAction = marketAction === 'borrow' ? null : 'borrow'">
            {{ marketAction === "borrow" ? "选择抵押牌" : "借牌" }}
          </button>
          <button v-if="canReturn" :class="{ primary: marketAction === 'return' }" @click="marketAction = marketAction === 'return' ? null : 'return'">
            {{ marketAction === "return" ? "选择归还牌" : "归还" }}
          </button>
        </div>
        <p v-if="snap.players[snap.currentPlayerIdx]?.borrowedCardId" class="dim">
          你持有借牌：{{ snap.players[snap.currentPlayerIdx]?.borrowedCardId }}（{{ snap.round }} / 期限 {{ snap.players[snap.currentPlayerIdx]?.borrowDeadlineRound }} 轮）
        </p>
      </aside>

      <!-- 中：牌桌 -->
      <section class="table">
        <div class="board">
          <template v-for="(token, i) in snap.board" :key="i">
            <span v-if="token.card.type === 'symbol'" class="sym">{{ token.card.symbol }}</span>
            <CardView v-else :card="token.card" :as-element="token.asElement" :dimmed="i < snap.board.length - 2" />
          </template>
          <p v-if="!snap.board.length" class="empty">新的一轮，请打出元素牌</p>
          <p v-else class="formula" v-html="formulaText"></p>
        </div>

        <!-- 操作区 -->
        <div class="controls">
          <template v-if="snap.phase === 'turn-start'">
            <button class="primary" @click="store.finishTurnStart()">开始出牌</button>
            <button v-if="canChallenge" @click="challengeOpen = true">质疑</button>
          </template>
          <template v-else-if="snap.phase === 'play'">
            <button class="danger" :disabled="plays.length > 0" @click="store.cannotPlay()">无法出牌</button>
            <button v-if="canChallenge" @click="challengeOpen = true">质疑</button>
          </template>
        </div>

        <!-- 技能区（默认关） -->
        <div v-if="skillPanel" class="skills">
          <span class="dim">技能</span>
          <button
            v-for="sk in SKILLS"
            :key="sk.id"
            :disabled="skillPanel.skillCooldowns[sk.id] > 0 || !skillAssignedToMe(sk.id as SkillId)"
            :title="sk.desc"
            @click="useSkill(sk.id as SkillId)"
          >
            {{ sk.name }}
            <span v-if="!skillAssignedToMe(sk.id as SkillId)" class="cd">未分配</span>
            <span v-else-if="skillPanel.skillCooldowns[sk.id] > 0" class="cd">冷却{{ skillPanel.skillCooldowns[sk.id] }}</span>
            <span v-else class="cd ready">可发动</span>
          </button>
        </div>

        <!-- 出牌选项 -->
        <div v-if="selectedCard && (optionsForSelected.length || riskyForSelected.length)" class="play-options">
          <span>「{{ selectedCard.name }}」怎么出：</span>
          <button v-for="(o, i) in optionsForSelected" :key="'c' + i" @click="doPlay(o)">
            <template v-if="o.kind === 'element'">作为 {{ o.element }}（pH {{ selectedCard.ph }}）</template>
            <template v-else-if="o.kind === 'number'">数字 {{ o.value }}</template>
            <template v-else>符号 {{ o.symbol }}</template>
            <template v-if="o.skill === 'ph10'"> · pH×10</template>
            <template v-else-if="o.skill === 'mix'"> · 混用</template>
          </button>
          <button v-for="(o, i) in riskyForSelected" :key="'r' + i" class="risky" @click="doPlay(o)">
            <template v-if="o.kind === 'element'">冒险：作为 {{ o.element }}</template>
            <template v-else-if="o.kind === 'number'">冒险：数字 {{ o.value }}</template>
            <template v-else>冒险：符号 {{ o.symbol }}</template>
            <span class="risk-tag">将投票</span>
          </button>
          <button v-if="plays.some((o) => o.skill === 'ph10-skip')" class="skip" @click="store.playCard(selectedCard!.instanceId, { ph10Skip: true })">
            用技能跳过本回合出牌（H pH=0.1）
          </button>
        </div>

        <!-- 手牌 -->
        <div class="hand-wrap">
          <h3>{{ snap.players[snap.currentPlayerIdx]?.name }} 的手牌
            <span class="dim sort-toggle" @click="store.toggleSortHand()">{{ store.sortHand ? "整理中 ✓" : "未整理" }}</span>
          </h3>
          <div class="hand">
            <div v-for="card in currentHand" :key="card.instanceId" class="hand-card" @click="selectCard(card)">
              <CardView :card="card" :selected="selectedCardId === card.instanceId" :dimmed="!plays.some((p) => p.cardId === card.instanceId) && !risky.some((p) => p.cardId === card.instanceId)" />
              <div v-if="marketAction === 'borrow' && canBorrow" class="hand-action" @click.stop="pickPledge(card)">抵押</div>
              <div v-else-if="marketAction === 'return' && canReturn" class="hand-action" @click.stop="doReturn(card)">归还</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右：烧杯（组队 = 队杯） -->
      <aside class="beakers">
        <template v-if="snap.teamMode">
          <div v-for="t in snap.teams" :key="t.id" class="beaker" :class="{ current: t.playerIds.includes(snap.currentPlayerIdx) }">
            <div class="b-head">
              <span>{{ teamLabel(t) }}</span>
              <span class="ph">{{ t.ph.toFixed(2) }} / {{ t.beakerCapacity }}</span>
            </div>
            <div class="bar">
              <div class="fill" :style="{ width: Math.min(100, (t.ph / t.beakerCapacity) * 100) + '%' }"></div>
            </div>
            <div v-for="pid in t.playerIds" :key="pid" class="member">
              <span class="dim">{{ snap.players[pid]?.name }}：手牌 {{ snap.players[pid]?.hand.length }}</span>
              <div class="penalties">
                <span v-for="(pn, i) in snap.players[pid]?.penalties" :key="i" class="pen-chip" :class="pn.duration"
                  :title="pn.duration === 'rounds' ? `限期惩罚，剩 ${pn.roundsLeft} 轮` : pn.duration === 'permanent' ? '永久生效' : '一次性'"
                >{{ pn.name }}<template v-if="pn.duration === 'rounds'">·剩{{ pn.roundsLeft }}轮</template><template v-else-if="pn.duration === 'permanent'">·永久</template></span>
                <span v-if="snap.players[pid]?.borrowedCardId" class="pen-chip borrow">借牌中</span>
              </div>
            </div>
          </div>
        </template>
        <template v-else>
          <div v-for="p in snap.players" :key="p.id" class="beaker" :class="{ current: p.id === snap.currentPlayerIdx }">
            <div class="b-head">
              <span>{{ p.name }}</span>
              <span class="ph">{{ p.ph.toFixed(2) }} / {{ p.beakerCapacity }}</span>
            </div>
            <div class="bar">
              <div class="fill" :style="{ width: Math.min(100, (p.ph / p.beakerCapacity) * 100) + '%' }"></div>
            </div>
            <div class="penalties">
              <span v-for="(pn, i) in p.penalties" :key="i" class="pen-chip" :class="pn.duration"
                :title="pn.duration === 'rounds' ? `限期惩罚，剩 ${pn.roundsLeft} 轮` : pn.duration === 'permanent' ? '永久生效' : '一次性'"
              >{{ pn.name }}<template v-if="pn.duration === 'rounds'">·剩{{ pn.roundsLeft }}轮</template><template v-else-if="pn.duration === 'permanent'">·永久</template></span>
              <span v-if="p.borrowedCardId" class="pen-chip borrow">借牌中</span>
            </div>
            <div class="other-hand dim">手牌 {{ p.hand.length }}</div>
          </div>
        </template>
      </aside>
    </main>

    <!-- 消息 -->
    <footer class="log">
      <div v-for="(m, i) in store.messages" :key="i" class="msg" :class="m.kind">{{ m.text }}</div>
    </footer>

    <!-- 弹窗 -->
    <VoteModal v-if="snap.phase === 'vote' && snap.vote" :session="snap.vote" :countdown="voteCountdown" />
    <SettlementModal v-if="snap.phase === 'settlement'" />
    <SkillModal v-if="skillModalSkill" :skill-id="skillModalSkill" @close="skillModalSkill = null" />
    <ChallengeModal v-if="challengeOpen" @close="challengeOpen = false" />
    <div v-if="snap.phase === 'game-over' && snap.gameOver" class="overlay">
      <div class="overlay-card">
        <h2>游戏结束</h2>
        <p class="loser">{{ snap.gameOver.loserName }} 被淘汰</p>
        <p class="dim">本局无胜者，仅此败者</p>
        <div class="actions">
          <button @click="store.go('menu'); store.teardownGame()">返回主菜单</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.game {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 10px 14px;
  gap: 8px;
}
.topbar {
  display: flex;
  gap: 16px;
  align-items: center;
  background: var(--panel);
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 13px;
}
.cur {
  color: var(--accent);
  font-weight: 700;
}
.skill-effect {
  color: #ffb3b3;
  font-weight: 700;
  background: #6e2f3d;
  border-radius: 4px;
  padding: 1px 6px;
}
.dim {
  color: var(--text-dim);
}
.spacer {
  flex: 1;
}
.main {
  flex: 1;
  display: grid;
  grid-template-columns: 200px 1fr 220px;
  gap: 12px;
  min-height: 0;
}
.market-panel,
.beakers,
.table {
  background: var(--panel);
  border-radius: 10px;
  padding: 12px;
  overflow-y: auto;
}
.market-panel h3,
.hand-wrap h3 {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--text-dim);
}
.slots {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.slot {
  display: flex;
  gap: 6px;
  align-items: center;
  position: relative;
  border-radius: 8px;
  padding: 4px;
}
.slot.pickable {
  cursor: pointer;
  border: 1px dashed var(--accent);
}
.slot-mark {
  position: absolute;
  right: 2px;
  top: 2px;
  color: var(--ok);
  font-weight: 800;
}
.empty-slot {
  width: 64px;
  height: 92px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed #ffffff30;
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 12px;
}
.market-actions {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}
.board {
  min-height: 140px;
  background: #0f1b28;
  border-radius: 10px;
  padding: 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  position: relative;
}
.sym {
  font-size: 26px;
  font-weight: 800;
  color: var(--accent);
  padding: 0 2px;
}
.empty {
  color: var(--text-dim);
  width: 100%;
  text-align: center;
}
.formula {
  position: absolute;
  right: 12px;
  bottom: 4px;
  margin: 0;
  font-size: 15px;
  color: var(--ok);
  font-family: "Courier New", monospace;
}
.controls {
  display: flex;
  gap: 10px;
  margin: 10px 0;
}
.skills {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.skills button {
  font-size: 12px;
  padding: 3px 8px;
}
.skills .cd {
  margin-left: 4px;
  font-size: 10px;
  color: var(--text-dim);
}
.skills .cd.ready {
  color: var(--ok);
}
.member {
  margin-top: 4px;
  font-size: 12px;
}
.play-options {
  display: flex;
  gap: 8px;
  align-items: center;
  background: #ffffff12;
  border-radius: 8px;
  padding: 8px;
  margin-bottom: 8px;
  font-size: 13px;
}
.play-options button.risky {
  background: #6e2f3d;
  border: 1px dashed var(--danger);
}
.play-options button.skip {
  background: #2d5b8f;
}
.risk-tag {
  margin-left: 4px;
  font-size: 10px;
  color: #ffb3b3;
}
.hand-wrap {
  margin-top: 4px;
}
.sort-toggle {
  margin-left: 8px;
  cursor: pointer;
  font-size: 11px;
  border: 1px dashed #ffffff30;
  border-radius: 4px;
  padding: 0 4px;
}
.sort-toggle:hover {
  color: var(--text);
}
.hand {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.hand-card {
  position: relative;
  cursor: pointer;
}
.hand-action {
  position: absolute;
  top: -12px;
  left: 0;
  right: 0;
  text-align: center;
  background: var(--warn);
  color: #1a1206;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  padding: 1px 0;
}
.beaker {
  border-radius: 8px;
  padding: 8px;
  margin-bottom: 8px;
  border: 1px solid transparent;
}
.beaker.current {
  border-color: var(--accent);
  background: #ffffff0d;
}
.b-head {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
}
.ph {
  font-weight: 700;
  color: var(--warn);
}
.bar {
  height: 8px;
  background: #ffffff18;
  border-radius: 4px;
  margin: 6px 0;
  overflow: hidden;
}
.fill {
  height: 100%;
  background: linear-gradient(90deg, var(--ok), var(--warn), var(--danger));
  transition: width 0.4s;
}
.penalties {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.pen-chip {
  background: #a04a5e;
  border-radius: 4px;
  font-size: 10px;
  padding: 1px 5px;
}
.pen-chip.permanent {
  background: #6b46a1; /* 永久：紫色 */
}
.pen-chip.rounds {
  background: #b07a2a; /* 限期：橙色，附剩余轮数 */
}
.pen-chip.once {
  background: #52525e; /* 一次性：灰色 */
}
.pen-chip.borrow {
  background: #2d5b8f;
}
.log {
  height: 90px;
  overflow-y: auto;
  background: #0f1b28;
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
}
.msg {
  color: var(--text-dim);
  padding: 1px 0;
}
.msg.warning {
  color: var(--warn);
}
.msg.error {
  color: var(--danger);
}
.overlay {
  position: fixed;
  inset: 0;
  background: #000000a8;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.overlay-card {
  background: var(--panel);
  border-radius: 14px;
  padding: 32px 48px;
  text-align: center;
}
.loser {
  font-size: 22px;
  color: var(--danger);
  font-weight: 800;
}
.actions {
  margin-top: 16px;
}
</style>
