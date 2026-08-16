/** 对局状态 Pinia store：持有引擎实例 + 快照，转发操作并收集消息 */
import { defineStore } from "pinia";
import {
  CompoundIndex,
  Game,
  loadCards,
  validateCardData,
  standardPreset,
  serializeGame,
  deserializeGame,
  localStorageStorage,
  type GameConfig,
  type Snapshot,
  type Verdict,
} from "@chemcard/engine";
import { CARD_DATA, COMPOUND_INDEX_DATA } from "../data";

const compoundIndex = CompoundIndex.fromData(COMPOUND_INDEX_DATA);
const allCards = loadCards(CARD_DATA);
const cardErrors = validateCardData(CARD_DATA);

export type Screen = "menu" | "setup" | "game";

/** 存档上限（issue：#6）：自动存档 1 个 + 手动 ≤3 个 */
export const AUTO_SAVE = "自动存档";
export const MAX_MANUAL_SAVES = 3;

export const useGameStore = defineStore("game", {
  state: () => ({
    screen: "menu" as Screen,
    game: null as Game | null,
    snap: null as Snapshot | null,
    messages: [] as Array<{ text: string; kind: "info" | "error" | "warning" }>,
    lastError: "",
    saveName: "",
    tickTimer: null as ReturnType<typeof setInterval> | null,
    /** 自动整理手牌（排序显示，不影响引擎手牌顺序）；默认开，localStorage 持久化 */
    sortHand: localStorage.getItem("chemcard-sorthand") !== "0",
    /** 当前操作视角玩家（默认当前回合玩家；点击右侧玩家切换，不改变出牌顺序，issue：#7） */
    viewPlayerId: 0,
    /** 是否手动锁定视角（锁定后回合轮转不跟随） */
    viewPinned: false,
  }),
  actions: {
    init() {
      if (cardErrors.length) {
        this.lastError = `卡牌数据异常：${cardErrors.join("; ")}`;
      }
    },

    go(screen: Screen) {
      this.screen = screen;
    },

    /** 切换操作视角玩家（issue：#7） */
    setView(playerId: number) {
      this.viewPlayerId = playerId;
      this.viewPinned = true;
    },
    /** 回到当前回合玩家视角 */
    resetView() {
      this.viewPinned = false;
      this.viewPlayerId = this.snap?.currentPlayerIdx ?? 0;
    },

    toggleSortHand() {
      this.sortHand = !this.sortHand;
      localStorage.setItem("chemcard-sorthand", this.sortHand ? "1" : "0");
    },

    startGame(cfg: GameConfig) {
      if (this.game) this.teardownGame();
      const game = new Game(cfg, { cards: allCards, compoundIndex });
      game.onChange(() => {
        this.snap = game.snapshot();
        // 视角未锁定时跟随当前回合玩家
        if (!this.viewPinned && this.snap) this.viewPlayerId = this.snap.currentPlayerIdx;
      });
      game.start();
      this.game = game;
      this.snap = game.snapshot();
      this.viewPlayerId = game.currentPlayerIdx;
      this.viewPinned = false;
      this.syncMessages();
      this.screen = "game";
      this.startTick();
    },

    startTick() {
      this.stopTick();
      this.tickTimer = setInterval(() => this.game?.tick(), 500);
    },
    stopTick() {
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
    },

    syncMessages() {
      if (!this.game) return;
      this.messages = [...this.game.messages].reverse().slice(0, 12);
    },

    teardownGame() {
      this.stopTick();
      this.game = null;
      this.snap = null;
    },

    /** 执行操作并同步消息；失败时记录错误并返回 false */
    run(fn: () => { ok: boolean; reason?: string }): boolean {
      if (!this.game) return false;
      const r = fn();
      this.syncMessages();
      if (!r.ok) {
        this.lastError = r.reason ?? "操作失败";
        this.messages.unshift({ text: r.reason ?? "操作失败", kind: "error" });
      }
      return r.ok;
    },

    // ---- 操作转发 ----
    playCard(cardId: string, opts?: { element?: string; value?: number; ph10Skip?: boolean }) {
      return this.run(() => this.game!.playCard(cardId, opts));
    },
    cannotPlay() {
      return this.run(() => this.game!.cannotPlay());
    },
    settle(method: 1 | 2, discardCardId?: string) {
      return this.run(() => this.game!.settle(method, discardCardId));
    },
    challenge(challengerPlayerId?: number, targetPlayerId?: number) {
      return this.run(() => this.game!.challenge(challengerPlayerId, targetPlayerId));
    },
    castVote(playerId: number, verdict: Verdict) {
      return this.run(() => this.game!.castVote(playerId, verdict));
    },
    resolveLiability(prosecute: boolean) {
      return this.run(() => this.game!.resolveLiability(prosecute));
    },
    borrow(slotIndex: number, replacementCardId: string, playerId?: number) {
      return this.run(() =>
        playerId !== undefined
          ? this.game!.borrowFor(playerId, slotIndex, replacementCardId)
          : this.game!.borrow(slotIndex, replacementCardId),
      );
    },
    returnBorrow(cardId: string, playerId?: number) {
      return this.run(() =>
        playerId !== undefined
          ? this.game!.returnBorrowFor(playerId, cardId)
          : this.game!.returnBorrow(cardId),
      );
    },
    resolveMarketCounter(veto: boolean) {
      return this.run(() => this.game!.resolveMarketCounter(veto));
    },
    resolveDiscard(cardIds: string[]) {
      return this.run(() => this.game!.resolveDiscard(cardIds));
    },
    useSkill(skillId: string, opts?: { deck?: "element" | "number" | "symbol"; targetPlayerId?: number; category?: "element" | "number"; bannedFormula?: string; suggestion?: string; casterPlayerId?: number }) {
      return this.run(() => this.game!.useSkill(skillId as never, opts));
    },
    skillResolve(opts: { order?: string[]; take?: string; give?: string; discard?: string; cancel?: boolean }) {
      return this.run(() => this.game!.skillResolve(opts));
    },
    finishTurnStart() {
      return this.run(() => {
        this.game!.finishTurnStart();
        return { ok: true };
      });
    },

    // ---- 存档（issue：#6 自动存档 1 + 手动 ≤3） ----
    saveGame(name?: string): { ok: boolean; reason?: string } {
      if (!this.game) return { ok: false, reason: "无进行中的对局" };
      const n = ((name ?? this.saveName) || "default").trim() || "default";
      const storage = localStorageStorage();
      const existing = storage.list();
      const isAuto = n === AUTO_SAVE;
      if (!isAuto && !existing.includes(n) && existing.filter((s) => s !== AUTO_SAVE).length >= MAX_MANUAL_SAVES) {
        return { ok: false, reason: `手动存档已满（最多 ${MAX_MANUAL_SAVES} 个），请先删除旧档` };
      }
      try {
        storage.save(n, serializeGame(this.game as Game));
        this.saveName = n;
        return { ok: true };
      } catch (e) {
        this.lastError = `存档失败：${String(e)}`;
        return { ok: false, reason: this.lastError };
      }
    },
    listSaves(): string[] {
      return localStorageStorage().list();
    },
    loadGame(name: string): boolean {
      const json = localStorageStorage().load(name);
      if (!json) {
        this.lastError = "存档不存在";
        return false;
      }
      const loaded = deserializeGame(json, CARD_DATA, compoundIndex);
      if (!loaded.ok) {
        this.lastError = loaded.error;
        return false;
      }
      if (this.game) this.teardownGame();
      const game = loaded.game;
      game.onChange(() => {
        this.snap = game.snapshot();
        if (!this.viewPinned && this.snap) this.viewPlayerId = this.snap.currentPlayerIdx;
      });
      this.game = game;
      this.snap = game.snapshot();
      this.viewPlayerId = game.currentPlayerIdx;
      this.viewPinned = false;
      this.saveName = name;
      this.syncMessages();
      this.screen = "game";
      this.startTick();
      return true;
    },
    deleteSave(name: string) {
      localStorageStorage().remove(name);
    },
  },
});

export { standardPreset };
