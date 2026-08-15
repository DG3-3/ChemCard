<script setup lang="ts">
import { computed, ref } from "vue";
import { useGameStore } from "../stores/game";
import CardView from "./CardView.vue";
import VoteModal from "./VoteModal.vue";
import SettlementModal from "./SettlementModal.vue";
import SkillModal from "./SkillModal.vue";
import ChallengeModal from "./ChallengeModal.vue";
import LiabilityModal from "./LiabilityModal.vue";
import MarketCounterModal from "./MarketCounterModal.vue";
import SaveModal from "./SaveModal.vue";
import { SKILLS, type SkillId } from "@chemcard/engine";
import type { Card, PlayOption, Compound, Team } from "@chemcard/engine";

const store = useGameStore();
const snap = computed(() => store.snap);

/** 当前操作视角玩家（issue：#7）：默认当前回合玩家；点击右侧玩家切换；不改变出牌顺序 */
const viewPlayerId = computed(() => store.viewPlayerId);
const viewPlayer = computed(() => snap.value?.players[viewPlayerId.value] ?? null);
/** 视角玩家是否 = 当前回合玩家（出牌等操作仅此时可用） */
const isTurnView = computed(() => viewPlayerId.value === snap.value?.currentPlayerIdx);

/** 阶段中文名（issue：#8） */
const phaseLabel = computed(() => {
  const map: Record<string, string> = {
    "turn-start": "回合开始",
    play: "出牌",
    settlement: "结算",
    vote: "投票",
    liability: "追究",
    counter: "市场反击",
    "game-over": "游戏结束",
  };
  return map[snap.value?.phase ?? ""] ?? snap.value?.phase ?? "";
});

/** 牌堆资源条（issue：/frontend）：元素/数字/符号/惩罚四叠实体堆叠 */
const piles = computed(() => {
  const d = snap.value?.deckCounts;
  if (!d) return [];
  return [
    { key: "element", label: "元素", count: d.element, title: "元素牌堆 · 打出构成化学式" },
    { key: "number", label: "数字", count: d.number, title: "数字牌堆 · 下标与系数" },
    { key: "symbol", label: "符号", count: d.symbol, title: "符号牌堆 · + 与 =" },
    { key: "penalty", label: "惩罚", count: d.penalty, title: "惩罚牌堆 · 触发惩罚时摸取" },
  ];
});

/** 烧杯填充色：pH 低（安全绿）→ 高（危险红），视觉即规则 */
function phFill(pct: number): string {
  const t = Math.max(0, Math.min(1, pct));
  const hue = Math.round(165 * (1 - t)); // 165 绿 → 0 红
  return `hsl(${hue} 78% 52%)`;
}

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

/** 视角玩家手牌（issue：#7：显示视角玩家而非仅当前回合玩家；自动整理：元素按 pH 升序 → 数字升序 → 符号） */
const currentHand = computed<Card[]>(() => {
  const s = snap.value;
  const hand = s?.players[viewPlayerId.value]?.hand ?? [];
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
  if (snap.value?.phase !== "play" || !isTurnView.value) return; // 仅当前回合玩家可出牌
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

// ---- 市场（按视角玩家操作，issue：#7） ----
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
// issue：#6/#7 市场归属视角玩家：任意玩家回合的 turn-start/play 均可借/还（受本人惩罚/借牌上限约束）
const canBorrow = computed(() => {
  const s = snap.value;
  const g = store.game;
  if (!g || (s?.phase !== "turn-start" && s?.phase !== "play")) return false;
  return g.canEnterMarketFor(viewPlayerId.value);
});
const canReturn = computed(() => {
  const s = snap.value;
  const g = store.game;
  if (!g || (s?.phase !== "turn-start" && s?.phase !== "play")) return false;
  return g.canReturnBorrowFor(viewPlayerId.value);
});

/** 数字牌显示值（「数字绝对值+1」惩罚，可叠加，issue：#8） */
function numberOverride(card: Card, playerId: number): number | undefined {
  if (card.type !== "number") return undefined;
  return store.game?.players[playerId]?.numberAdjust(card.value);
}

function pickPledge(card: Card) {
  if (selectedSlot.value === null) return;
  if (store.borrow(selectedSlot.value, card.instanceId, viewPlayerId.value)) {
    marketAction.value = null;
    selectedSlot.value = null;
  }
}
function doReturn(card: Card) {
  if (store.returnBorrow(card.instanceId, viewPlayerId.value)) marketAction.value = null;
}

// ---- 牌桌公式文本 ----
/** HTML 转义（formulaText 经 v-html 渲染，元素符号/替代元素来自卡牌或存档，需防注入） */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function compoundText(c: Compound): string {
  return Object.entries(c.composition)
    .map(([el, n]) => escapeHtml(el) + (n > 1 ? `<sub>${n}</sub>` : ""))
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
  // issue：#6 存档弹窗（SaveModal 处理选槽位/新建/删除与上限提示）
  saveOpen.value = true;
}
const saveOpen = ref(false);
function backToMenu() {
  if (store.game && store.snap && store.snap.phase !== "game-over") store.saveGame("自动存档");
  store.teardownGame();
  store.go("menu");
}

const voteCountdown = computed(() => {
  const v = snap.value?.vote;
  if (!v) return 0;
  return Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
});

// ---- 技能（按视角玩家展示；禁化学式可在他人回合由持有者发动） ----
const skillModalSkill = ref<SkillId | null>(null);
/** 即时技能（ph10 / mix）的预览确认（issue：#1：不想用可取消） */
const skillConfirm = ref<SkillId | null>(null);
const skillPanel = computed(() => {
  const s = snap.value;
  if (!s?.skillsEnabled) return null;
  if (s.phase !== "turn-start" && s.phase !== "play") return null;
  return s.players[viewPlayerId.value] ?? null; // 展示视角玩家的技能
});
/** 技能是否分配给视角玩家（独占分配，D-32） */
function skillAssignedToView(id: SkillId): boolean {
  return store.game?.config.skillAssignments?.[id] === viewPlayerId.value;
}
/** 视角玩家拥有的技能列表（issue：技能栏只显示自己拥有的，其余不显示） */
const viewSkills = computed(() => {
  if (!snap.value?.skillsEnabled) return [];
  return SKILLS.filter((s) => skillAssignedToView(s.id as SkillId));
});
function useSkill(id: SkillId) {
  const def = SKILLS.find((s) => s.id === id)!;
  if (id === "no-market") {
    // 反应式技能：不可主动发动
    store.lastError = "禁市场为反应式技能：有人借入市场牌后自动询问是否发动";
    return;
  }
  if (def.needsDeck || def.needsTarget) {
    skillModalSkill.value = id; // 参数类技能先打开配置弹窗
  } else {
    skillConfirm.value = id; // 即时类技能先预览确认（可取消）
  }
}
function confirmInstantSkill() {
  if (!skillConfirm.value) return;
  store.useSkill(skillConfirm.value, { casterPlayerId: viewPlayerId.value });
  skillConfirm.value = null;
}
/** 玩家被分配的技能名（状态栏展示，issue：#5） */
function assignedSkillOf(playerId: number): string {
  const assignments = store.game?.config.skillAssignments ?? {};
  for (const [skillId, pid] of Object.entries(assignments)) {
    if (pid === playerId) return SKILLS.find((s) => s.id === skillId)?.name ?? skillId;
  }
  return "";
}
/** 玩家技能状态文本：技能名 + 冷却具体轮数/可用（issue：#5/#1） */
function skillStatusText(playerId: number): string {
  const name = assignedSkillOf(playerId);
  if (!name) return "";
  const cd = snap.value?.players[playerId]?.skillCooldowns ?? {};
  const cdVals = Object.values(cd).filter((v) => (v ?? 0) > 0);
  return cdVals.length ? `${name}·剩 ${Math.max(...cdVals)} 轮` : `${name}·可用`;
}
const skillEffectText = computed(() => {
  const s = snap.value;
  if (!s) return "";
  const parts: string[] = [];
  if (s.noChemistry) parts.push("禁化学式生效中");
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
      <span class="round">第 <b>{{ snap.round }}</b> 轮</span>
      <span class="cur">当前：{{ snap.players[snap.currentPlayerIdx]?.name }}</span>
      <span class="phase" :class="'ph-' + snap.phase">{{ phaseLabel }}</span>
      <span v-if="skillEffectText" class="skill-effect">{{ skillEffectText }}</span>
      <div class="spacer" />
      <span v-if="!isTurnView" class="view-badge" title="点击右侧玩家可切换视角，不改变出牌顺序">视角：{{ viewPlayer?.name }}</span>
      <span v-else class="view-badge ok" title="操作当前回合玩家">视角：{{ viewPlayer?.name }}</span>
      <button class="ghost sm" @click="saveNow">存档</button>
      <button class="ghost sm" @click="backToMenu">退出</button>
    </header>

    <!-- 牌堆资源条（issue：/frontend）：四叠实体牌堆 + 余量 -->
    <div class="piles" aria-label="牌堆">
      <div v-for="pl in piles" :key="pl.key" class="pile" :class="pl.key" :title="pl.title">
        <div class="stack">
          <span class="back b1"></span>
          <span class="back b2"></span>
          <span class="back b3"></span>
          <span class="top">{{ pl.label }}</span>
          <span class="count">{{ pl.count }}</span>
        </div>
      </div>
    </div>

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
        <div v-if="snap.phase === 'turn-start' || snap.phase === 'play'" class="market-actions">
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
        <!-- 牌桌：黑板公式区 -->
        <div class="board">
          <div class="board-tokens">
            <template v-for="(token, i) in snap.board" :key="i">
              <span v-if="token.card.type === 'symbol'" class="sym">{{ token.card.symbol }}</span>
              <CardView
                v-else
                :card="token.card"
                :as-element="token.asElement"
                :override-value="token.card.type === 'number' ? token.value : undefined"
                :dimmed="i < snap.board.length - 2"
              />
            </template>
            <p v-if="!snap.board.length" class="empty">牌已洗好，请打出第一张元素牌</p>
          </div>
          <p v-if="snap.board.length" class="formula" v-html="formulaText"></p>
        </div>

        <!-- 操作区（仅当前回合玩家视角可操作） -->
        <div class="controls">
          <template v-if="isTurnView && snap.phase === 'turn-start'">
            <button class="primary" @click="store.finishTurnStart()">开始出牌</button>
            <button v-if="canChallenge" @click="challengeOpen = true">质疑</button>
          </template>
          <template v-else-if="isTurnView && snap.phase === 'play'">
            <button class="danger" :disabled="plays.length > 0" @click="store.cannotPlay()">无法出牌</button>
            <button v-if="canChallenge" @click="challengeOpen = true">质疑</button>
          </template>
          <template v-else-if="!isTurnView && (snap.phase === 'turn-start' || snap.phase === 'play')">
            <span class="dim">当前视角为 {{ viewPlayer?.name }}（非出牌回合），仅可借市场 / 发动禁化学式 / 质疑</span>
          </template>
        </div>

        <!-- 技能区（展示视角玩家的技能，默认关） -->
        <div v-if="skillPanel" class="skills">
          <span class="dim">技能 · {{ viewPlayer?.name }}</span>
          <template v-if="viewSkills.length">
            <button
              v-for="sk in viewSkills"
              :key="sk.id"
              :disabled="(sk.id !== 'no-chemistry' && !isTurnView) || skillPanel.skillCooldowns[sk.id] > 0"
              :title="sk.desc + (sk.id === 'no-market' ? '（反应式：借牌后自动询问）' : ` · ${sk.cooldownRounds} 轮冷却` + (skillPanel.skillCooldowns[sk.id] > 0 ? ` · 剩 ${skillPanel.skillCooldowns[sk.id]} 轮` : ''))"
              @click="useSkill(sk.id as SkillId)"
            >
              {{ sk.name }}
              <span v-if="sk.id === 'no-market'" class="cd">反应式</span>
              <span v-else-if="skillPanel.skillCooldowns[sk.id] > 0" class="cd">冷却{{ skillPanel.skillCooldowns[sk.id] }}轮</span>
              <span v-else class="cd ready">可发动</span>
            </button>
          </template>
          <span v-else class="dim no-skill">该玩家未分配技能</span>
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

        <!-- 手牌（视角玩家） -->
        <div class="hand-wrap">
          <h3>{{ viewPlayer?.name }} 的手牌
            <span class="dim sort-toggle" @click="store.toggleSortHand()">{{ store.sortHand ? "整理中 ✓" : "未整理" }}</span>
          </h3>
          <div class="hand">
            <div v-for="card in currentHand" :key="card.instanceId" class="hand-card" @click="selectCard(card)">
              <CardView
                :card="card"
                :selected="selectedCardId === card.instanceId"
                :override-value="numberOverride(card, viewPlayerId)"
                :dimmed="!isTurnView || (!plays.some((p) => p.cardId === card.instanceId) && !risky.some((p) => p.cardId === card.instanceId))"
              />
              <div v-if="marketAction === 'borrow' && canBorrow" class="hand-action" @click.stop="pickPledge(card)">抵押</div>
              <div v-else-if="marketAction === 'return' && canReturn" class="hand-action" @click.stop="doReturn(card)">归还</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右：烧杯（组队 = 队杯） -->
      <aside class="beakers">
        <template v-if="snap.teamMode">
          <div v-for="t in snap.teams" :key="t.id" class="beaker" :class="{ current: t.playerIds.includes(snap.currentPlayerIdx), viewed: t.playerIds.includes(viewPlayerId) }">
            <div class="b-head">
              <span>{{ teamLabel(t) }}</span>
              <span class="ph">{{ t.ph.toFixed(2) }}</span>
              <span class="cap">/ {{ t.beakerCapacity }}</span>
            </div>
            <div class="bar">
              <div class="fill" :style="{ width: Math.min(100, (t.ph / t.beakerCapacity) * 100) + '%', background: phFill(Math.min(1, t.ph / t.beakerCapacity)) }"></div>
            </div>
            <div v-for="pid in t.playerIds" :key="pid" class="member" :class="{ viewed: pid === viewPlayerId }" @click="viewPlayerId !== pid ? store.setView(pid) : store.resetView()">
              <span class="dim">{{ snap.players[pid]?.name }}<span v-if="pid === viewPlayerId" class="view-mark">◉</span>：手牌 {{ snap.players[pid]?.hand.length }}</span>
              <div class="penalties">
                <span v-if="skillStatusText(pid)" class="pen-chip skill" :title="assignedSkillOf(pid) + ' · 冷却轮数见技能面板'">{{ skillStatusText(pid) }}</span>
                <span v-for="(pn, i) in snap.players[pid]?.penalties" :key="i" class="pen-chip" :class="pn.duration"
                  :title="pn.duration === 'rounds' ? `限期惩罚，剩 ${pn.roundsLeft} 轮` : pn.duration === 'permanent' ? '永久生效' : '一次性'"
                >{{ pn.name }}<template v-if="pn.duration === 'rounds'">·剩{{ pn.roundsLeft }}轮</template><template v-else-if="pn.duration === 'permanent'">·永久</template></span>
                <span v-if="snap.players[pid]?.borrowedCardId" class="pen-chip borrow">借牌中</span>
              </div>
            </div>
          </div>
        </template>
        <template v-else>
          <div v-for="p in snap.players" :key="p.id" class="beaker" :class="{ current: p.id === snap.currentPlayerIdx, viewed: p.id === viewPlayerId }" @click="viewPlayerId !== p.id ? store.setView(p.id) : store.resetView()">
            <div class="b-head">
              <span>{{ p.name }}<span v-if="p.id === viewPlayerId" class="view-mark">◉</span></span>
              <span class="ph">{{ p.ph.toFixed(2) }}</span>
              <span class="cap">/ {{ p.beakerCapacity }}</span>
            </div>
            <div class="bar">
              <div class="fill" :style="{ width: Math.min(100, (p.ph / p.beakerCapacity) * 100) + '%', background: phFill(Math.min(1, p.ph / p.beakerCapacity)) }"></div>
            </div>
            <div class="penalties">
              <span v-if="skillStatusText(p.id)" class="pen-chip skill" :title="assignedSkillOf(p.id) + ' · 冷却轮数见技能面板'">{{ skillStatusText(p.id) }}</span>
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
    <LiabilityModal v-if="snap.phase === 'liability' && snap.liabilityPending" />
    <MarketCounterModal v-if="snap.phase === 'counter' && snap.marketCounterPending" />
    <SaveModal v-if="saveOpen" @close="saveOpen = false" />
    <!-- 即时技能预览确认（issue：#1） -->
    <div v-if="skillConfirm" class="overlay" @click.self="skillConfirm = null">
      <div class="overlay-card">
        <h3>发动技能「{{ SKILLS.find((s) => s.id === skillConfirm)?.name }}」？</h3>
        <p class="dim">{{ SKILLS.find((s) => s.id === skillConfirm)?.desc }}</p>
        <div class="actions">
          <button class="ghost" @click="skillConfirm = null">取消</button>
          <button class="primary" @click="confirmInstantSkill">确认发动</button>
        </div>
      </div>
    </div>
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
  gap: 14px;
  align-items: center;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 7px 12px;
  font-size: 13px;
}
.round {
  font-size: 12px;
  color: var(--ink-dim);
}
.round b {
  font-family: var(--mono);
  font-size: 15px;
  color: var(--ink);
  margin: 0 2px;
}
.cur {
  color: var(--alkali);
  font-weight: 700;
}
/* 阶段胶囊：颜色映射语义 */
.phase {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 2px 12px;
  font-size: 12px;
  font-weight: 700;
}
.phase::before {
  content: "";
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.phase.ph-turn-start,
.phase.ph-play {
  color: var(--alkali);
}
.phase.ph-settlement {
  color: var(--neutral);
}
.phase.ph-vote,
.phase.ph-liability {
  color: var(--acid);
}
.phase.ph-counter {
  color: var(--violet);
}
.phase.ph-game-over {
  color: var(--danger);
}
/* 牌堆资源条：四叠实体牌堆 */
.piles {
  display: flex;
  gap: 18px;
  align-items: center;
  padding: 6px 16px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.pile {
  position: relative;
  width: 46px;
  height: 54px;
}
.stack {
  position: relative;
  width: 100%;
  height: 100%;
}
.back {
  position: absolute;
  inset: 0;
  border-radius: 6px;
  border: 1px solid #00000055;
  background: repeating-linear-gradient(45deg, #2a3f58, #2a3f58 6px, #22344a 6px, #22344a 12px);
}
.back.b1 {
  transform: translate(3px, 4px);
  opacity: 0.3;
}
.back.b2 {
  transform: translate(2px, 2px);
  opacity: 0.5;
}
.back.b3 {
  transform: translate(1px, 1px);
  opacity: 0.72;
}
.top {
  position: absolute;
  inset: 0;
  border-radius: 6px;
  border: 1px solid #ffffff2a;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: #eef6ff;
  letter-spacing: 2px;
}
.pile.element .top {
  background: linear-gradient(165deg, #2e6a47, #1d4530 85%);
}
.pile.number .top {
  background: linear-gradient(165deg, #8a7434, #5d4c1f 85%);
}
.pile.symbol .top {
  background: linear-gradient(165deg, #2d5b8f, #1c3d66 85%);
}
.pile.penalty .top {
  background: linear-gradient(165deg, #a04a5e, #6e2f3d 85%);
}
.count {
  position: absolute;
  right: -9px;
  top: -9px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 999px;
  font-family: var(--mono);
  font-size: 10px;
  padding: 0 6px;
  color: var(--ink);
  min-width: 22px;
  text-align: center;
}
.skill-effect {
  color: #ffb3b3;
  font-weight: 700;
  background: #6e2f3d;
  border-radius: 4px;
  padding: 1px 6px;
}
.view-badge {
  color: var(--warn);
  font-weight: 700;
  background: #6e2f3d;
  border-radius: 4px;
  padding: 1px 6px;
}
.view-badge.ok {
  color: #bfe8c4;
  background: #2d5b3f;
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
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 12px;
  overflow-y: auto;
}
.market-panel h3,
.hand-wrap h3 {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--ink-dim);
  letter-spacing: 2px;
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
  min-height: 150px;
  background: #0d1721;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 14px 14px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: relative;
}
.board-tokens {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  justify-content: center;
  align-content: center;
  min-height: 96px;
}
.sym {
  font-family: var(--mono);
  font-size: 26px;
  font-weight: 800;
  color: var(--alkali);
  padding: 0 2px;
}
.empty {
  color: var(--ink-faint);
  width: 100%;
  text-align: center;
  font-size: 13px;
}
/* 黑板公式：大号等宽 + 真实下标 */
.formula {
  margin: 0;
  text-align: center;
  font-family: var(--mono);
  font-size: 22px;
  font-weight: 700;
  color: var(--neutral);
  letter-spacing: 1px;
  border-top: 1px dashed var(--line);
  padding: 8px 0 2px;
}
.formula sub {
  font-size: 0.62em;
  font-weight: 400;
  color: #c9efc5;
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
  color: var(--ink-dim);
  font-family: var(--mono);
}
.skills .cd.ready {
  color: var(--neutral);
}
.no-skill {
  font-size: 12px;
  font-style: italic;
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
.hand-card:hover .card {
  transform: translateY(-4px);
  border-color: #ffffff4d;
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
.beaker.viewed {
  outline: 2px solid var(--warn);
}
.member.viewed {
  color: var(--warn);
}
.view-mark {
  color: var(--warn);
  margin-left: 2px;
}
.b-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 13px;
  gap: 4px;
}
.ph {
  font-weight: 800;
  color: var(--ink);
  font-family: var(--mono);
  font-size: 14px;
}
.cap {
  color: var(--ink-faint);
  font-family: var(--mono);
  font-size: 11px;
}
.bar {
  height: 9px;
  background: #ffffff12;
  border-radius: 5px;
  margin: 6px 0;
  overflow: hidden;
  border: 1px solid #00000044;
}
.fill {
  height: 100%;
  border-radius: 4px;
  transition: width 0.4s, background 0.4s;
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
.pen-chip.skill {
  background: #2d5b8f;
}
.log {
  height: 84px;
  overflow-y: auto;
  background: #0d1721;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 6px 12px;
  font-size: 12px;
}
.msg {
  color: var(--ink-dim);
  padding: 1px 0;
}
.msg.warning {
  color: var(--acid);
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
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 32px 48px;
  text-align: center;
  box-shadow: 0 24px 60px #0008;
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
