/**
 * 存档/读档（FR-3.12）：JSON + 版本 + 校验和；损坏/不兼容拒绝加载（D-18）
 * 存储适配器抽象：localStorage（浏览器）可替换为文件/远端。
 */

import { CompoundIndex } from "./compounds";
import type { GameConfig } from "./config";
import { Game, type Snapshot } from "./game";
import { loadCards, validateCardData } from "./cards";
import { createVote, type Verdict } from "./vote";
import type { Card, CardDataFile } from "./types";

export interface SaveStorage {
  list(): string[];
  load(key: string): string | null;
  save(key: string, data: string): void;
  remove(key: string): void;
}

export const SAVE_PREFIX = "chemcard-save-";

export function localStorageStorage(): SaveStorage {
  return {
    list: () => {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(SAVE_PREFIX)) out.push(k.slice(SAVE_PREFIX.length));
      }
      return out;
    },
    load: (key) => localStorage.getItem(SAVE_PREFIX + key),
    save: (key, data) => localStorage.setItem(SAVE_PREFIX + key, data),
    remove: (key) => localStorage.removeItem(SAVE_PREFIX + key),
  };
}

/** 轻量校验和（djb2） */
export function checksum(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

export interface SaveData {
  version: number;
  savedAt: string;
  checksum: string;
  config: GameConfig;
  round: number;
  currentPlayerIdx: number;
  starterIdx: number;
  phase: string;
  voteSeq: number;
  phaseBeforeVote: string;
  /** 进行中的投票会话（无则为 null；C1 修复：投票中存档/读档不再死锁） */
  vote: {
    id: number;
    trigger: "system" | "player" | "liability";
    challengerPlayerId: number | null;
    targetPlayerId: number;
    description: string;
    voted: boolean[];
    verdicts: (Verdict | null)[];
    deadline: number;
    resolved: boolean;
    rollbackCardIds: string[];
  } | null;
  /** instanceId → 状态（手牌/牌堆/场上/市场） */
  deckPiles: Record<string, string[]>;
  deckDiscards: Record<string, string[]>;
  board: Array<{ cardId: string; playerId: number; value: number; asElement?: string; asNumber?: boolean }>;
  marketSlots: Array<{ cardId: string | null; replacementId: string | null }>;
  /** 组队模式队伍（队杯 pH/容量；个人模式每玩家一队） */
  teams: Array<{ id: number; playerIds: number[]; ph: number; beakerCapacity: number }>;
  /** 技能「禁化学式」效果（目标玩家不可打被禁化学式，直到其完成一个回合） */
  noChemistry: { round: number; by: number; targetPlayerId: number; banned: Record<string, number>; suggestion?: string } | null;
  /** 禁市场（反应式）待处理询问 */
  marketCounterPending: { borrowerId: number; slotIndex: number; pledgeCardId: string; borrowedCardId: string } | null;
  /** 禁市场询问超时时间戳（旧档无此字段 → 不超时，向后兼容） */
  marketCounterDeadline: number | null;
  /** 待处理的强制弃牌（limit:* 超上限，问题6） */
  discardPending: {
    playerId: number;
    type: "element" | "number" | "symbol";
    count: number;
    phaseBefore: string;
    remaining: Array<{ type: "element" | "number" | "symbol"; count: number }>;
  } | null;
  /** 冒险责任追踪（issue：#4） */
  riskyPassed: { playerId: number; cardIds: string[] } | null;
  /** 待处理的追究选择（issue：#4） */
  liabilityPending: { targetId: number; riskyPlayerId: number; riskyCardNames: string[]; rollbackCardIds: string[] } | null;
  /** 待处理的两段式技能 */
  skillPending: { skillId: string; peekedCardIds: string[]; deck?: string; target?: { playerId: number; category: string } } | null;
  players: Array<{
    id: number;
    name: string;
    ph: number;
    beakerCapacity: number;
    hand: string[];
    penalties: Array<{
      id: string;
      defId: string;
      name: string;
      effect: string;
      duration: "permanent" | "once" | "rounds";
      roundsLeft: number | null;
      acquiredRound: number;
    }>;
    pinkHistory: Array<{ id: string; defId: string; name: string; effect: string; acquiredRound: number; status: "active" | "once" | "expired" }>;
    borrowedCardId: string | null;
    borrowSlotIndex: number | null;
    borrowDeadlineRound: number | null;
    teamId: number;
    skillCooldowns: Record<string, number>;
    skillActive: { ph10?: boolean; mix?: boolean };
    turnsCompleted: number;
  }>;
  gameOver: { loserId: number; loserName: string } | null;
}

export const SAVE_VERSION = 1;

/** 序列化对局为可存储 JSON 字符串 */
export function serializeGame(game: Game): string {
  const cardById = new Map<string, Card>();
  for (const c of game.deps.cards) cardById.set(c.instanceId, c);
  const idOf = (c: Card | null | undefined) => c?.instanceId ?? null;

  const data: SaveData = {
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    checksum: "",
    config: game.config,
    round: game.round,
    currentPlayerIdx: game.currentPlayerIdx,
    starterIdx: game.starterIdx,
    phase: game.phase,
    voteSeq: game.voteSeq,
    phaseBeforeVote: game.phaseBeforeVote,
    vote: game.vote
      ? {
          id: game.vote.id,
          trigger: game.vote.trigger,
          challengerPlayerId: game.vote.challengerPlayerId ?? null,
          targetPlayerId: game.vote.targetPlayerId,
          description: game.vote.description,
          voted: [...game.vote.voted],
          verdicts: [...game.vote.verdicts],
          deadline: game.vote.deadline,
          resolved: game.vote.resolved,
          rollbackCardIds: [...game.vote.rollbackCardIds],
        }
      : null,
    deckPiles: {
      element: game.decks.element.pile.map(idOf).filter(Boolean) as string[],
      number: game.decks.number.pile.map(idOf).filter(Boolean) as string[],
      symbol: game.decks.symbol.pile.map(idOf).filter(Boolean) as string[],
      penalty: game.decks.penalty.pile.map(idOf).filter(Boolean) as string[],
    },
    deckDiscards: {
      element: game.decks.element.discard.map(idOf).filter(Boolean) as string[],
      number: game.decks.number.discard.map(idOf).filter(Boolean) as string[],
      symbol: game.decks.symbol.discard.map(idOf).filter(Boolean) as string[],
      penalty: game.decks.penalty.discard.map(idOf).filter(Boolean) as string[],
    },
    board: game.board.map((t) => ({
      cardId: t.card.instanceId,
      playerId: t.playerId,
      value: t.value,
      asElement: t.asElement,
      asNumber: t.asNumber,
    })),
    marketSlots: game.market.slots.map((s) => ({ cardId: idOf(s.card), replacementId: idOf(s.replacement) })),
    teams: game.teams.map((t) => ({ ...t, playerIds: [...t.playerIds] })),
    noChemistry: game.noChemistry,
    marketCounterPending: game.marketCounterPending ? { ...game.marketCounterPending } : null,
    marketCounterDeadline: game.marketCounterDeadline,
    discardPending: game.discardPending ? { ...game.discardPending } : null,
    riskyPassed: game.riskyPassed ? { ...game.riskyPassed, cardIds: [...game.riskyPassed.cardIds] } : null,
    liabilityPending: game.liabilityPending
      ? {
          ...game.liabilityPending,
          riskyCardNames: [...game.liabilityPending.riskyCardNames],
          rollbackCardIds: [...game.liabilityPending.rollbackCardIds],
        }
      : null,
    skillPending: game.skillPending
      ? {
          skillId: game.skillPending.skillId,
          peekedCardIds: game.skillPending.peeked.map(idOf).filter(Boolean) as string[],
          deck: game.skillPending.deck,
          target: game.skillPending.target
            ? { playerId: game.skillPending.target.playerId, category: game.skillPending.target.category }
            : undefined,
        }
      : null,
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      ph: p.ph,
      beakerCapacity: p.beakerCapacity,
      hand: p.hand.map(idOf).filter(Boolean) as string[],
      penalties: p.penalties.map((x) => ({ ...x })),
      pinkHistory: p.pinkHistory.map((x) => ({ ...x })),
      borrowedCardId: idOf(p.borrowedCard),
      borrowSlotIndex: p.borrowSlotIndex,
      borrowDeadlineRound: p.borrowDeadlineRound,
      teamId: p.teamId,
      skillCooldowns: { ...p.skillCooldowns },
      skillActive: { ...p.skillActive },
      turnsCompleted: p.turnsCompleted,
    })),
    gameOver: game.gameOver,
  };

  const body = JSON.stringify(data);
  const sum = checksum(body);
  return JSON.stringify({ ...data, checksum: sum });
}

/** 从存档 JSON 恢复对局；损坏/不兼容返回错误信息 */
export function deserializeGame(
  json: string,
  cardData: CardDataFile,
  compoundIndex: CompoundIndex,
): { ok: true; game: Game } | { ok: false; error: string } {
  let parsed: SaveData;
  try {
    parsed = JSON.parse(json) as SaveData;
  } catch {
    return { ok: false, error: "存档损坏：无法解析 JSON" };
  }
  if (parsed.version !== SAVE_VERSION) {
    return { ok: false, error: `存档版本不兼容（存档 v${parsed.version}，当前 v${SAVE_VERSION}）` };
  }
  const body = JSON.stringify({ ...parsed, checksum: "" });
  if (checksum(body) !== parsed.checksum) {
    return { ok: false, error: "存档校验和不匹配：文件已损坏或被篡改" };
  }
  const cardErrors = validateCardData(cardData);
  if (cardErrors.length) return { ok: false, error: `卡牌数据异常：${cardErrors.join("; ")}` };

  const cards = loadCards(cardData);
  const cardById = new Map(cards.map((c) => [c.instanceId, c]));
  let missing = 0;
  const find = (id: string | null): Card | null => {
    if (id === null) return null;
    const c = cardById.get(id);
    if (!c) missing++; // M3：数据不兼容时不再静默丢卡
    return c ?? null;
  };

  // 重建对局（不洗牌、不发牌，直接恢复状态）
  const game = new Game(parsed.config, { cards, compoundIndex }, parsed.config.seed);
  game.round = parsed.round;
  game.currentPlayerIdx = parsed.currentPlayerIdx;
  game.starterIdx = parsed.starterIdx;
  game.phase = parsed.phase as Snapshot["phase"];
  game.gameOver = parsed.gameOver;
  game.voteSeq = parsed.voteSeq ?? 0;
  game.phaseBeforeVote = (parsed.phaseBeforeVote as Snapshot["phase"]) ?? "play";

  // C1：phase 与 vote 一致性校验（vote 阶段必须有可恢复的投票会话）
  if (game.phase === "vote" && !parsed.vote) {
    return { ok: false, error: "存档损坏：投票阶段的存档缺少投票会话" };
  }
  if (game.phase !== "vote" && parsed.vote) {
    return { ok: false, error: "存档损坏：非投票阶段的存档包含投票会话" };
  }
  if (parsed.vote) {
    const v = createVote(
      parsed.vote.id,
      game.players.length,
      parsed.vote.trigger,
      parsed.vote.targetPlayerId,
      parsed.vote.description,
      1,
      parsed.vote.deadline,
      parsed.vote.rollbackCardIds ?? [],
      parsed.vote.challengerPlayerId ?? null,
    );
    v.voted = [...parsed.vote.voted];
    v.verdicts = [...parsed.vote.verdicts];
    v.deadline = parsed.vote.deadline;
    v.resolved = parsed.vote.resolved ?? false;
    game.vote = v;
  }
  // 问题6：discard 阶段必须有待弃牌记录
  if (game.phase === "discard" && !parsed.discardPending) {
    return { ok: false, error: "存档损坏：弃牌阶段的存档缺少待弃牌记录" };
  }

  for (const type of ["element", "number", "symbol", "penalty"] as const) {
    game.decks[type].pile = (parsed.deckPiles[type] ?? []).map(find).filter(Boolean) as Card[];
    game.decks[type].discard = (parsed.deckDiscards[type] ?? []).map(find).filter(Boolean) as Card[];
  }
  game.board = parsed.board
    .map((t) => {
      const card = find(t.cardId);
      return card ? { card, playerId: t.playerId, value: t.value, asElement: t.asElement, asNumber: t.asNumber } : null;
    })
    .filter(Boolean) as Snapshot["board"];
  game.market.slots = parsed.marketSlots.map((s) => ({ card: find(s.cardId), replacement: find(s.replacementId) }));

  // 组队/技能状态恢复（向后兼容：旧档缺字段走默认）
  if (parsed.teams?.length) {
    game.teams.length = 0;
    for (const t of parsed.teams) game.teams.push({ id: t.id, playerIds: [...t.playerIds], ph: t.ph, beakerCapacity: t.beakerCapacity });
    for (const p of game.players) {
      const t = game.teams.find((x) => x.id === (p.teamId ?? (parsed.teams.find((y) => y.playerIds.includes(p.id))?.id ?? p.id)));
      p.setTeam(t ?? game.teams.find((x) => x.playerIds.includes(p.id))!);
    }
  } else {
    // 旧档：按玩家重建队伍（每人一队）
    game.teams.length = 0;
    for (const p of game.players) {
      const t = { id: p.id, playerIds: [p.id], ph: 0, beakerCapacity: p.beakerCapacity };
      game.teams.push(t);
      p.setTeam(t);
    }
  }
  // 技能状态恢复（向后兼容：旧档缺字段走默认）
  game.noChemistry = parsed.noChemistry
    ? {
        round: parsed.noChemistry.round,
        by: parsed.noChemistry.by,
        targetPlayerId: parsed.noChemistry.targetPlayerId ?? -1,
        banned: parsed.noChemistry.banned ?? {},
        suggestion: parsed.noChemistry.suggestion,
      }
    : null;
  game.marketCounterPending = parsed.marketCounterPending
    ? { ...parsed.marketCounterPending }
    : null;
  game.marketCounterDeadline = parsed.marketCounterDeadline ?? null;
  game.discardPending = parsed.discardPending
    ? {
        ...parsed.discardPending,
        phaseBefore: (parsed.discardPending.phaseBefore ?? "settlement") as never,
        remaining: parsed.discardPending.remaining ?? [],
      }
    : null;
  game.riskyPassed = parsed.riskyPassed
    ? { playerId: parsed.riskyPassed.playerId, cardIds: [...(parsed.riskyPassed.cardIds ?? [])] }
    : null;
  game.liabilityPending = parsed.liabilityPending
    ? {
        targetId: parsed.liabilityPending.targetId,
        riskyPlayerId: parsed.liabilityPending.riskyPlayerId,
        riskyCardNames: [...(parsed.liabilityPending.riskyCardNames ?? [])],
        rollbackCardIds: [...(parsed.liabilityPending.rollbackCardIds ?? [])],
      }
    : null;
  if (parsed.skillPending) {
    const peeked = (parsed.skillPending.peekedCardIds ?? []).map(find).filter(Boolean) as Card[];
    if (peeked.length) {
      game.skillPending = {
        skillId: parsed.skillPending.skillId as never,
        peeked,
        deck: parsed.skillPending.deck as "element" | "number" | "symbol" | undefined,
        target: parsed.skillPending.target
          ? { playerId: parsed.skillPending.target.playerId, category: parsed.skillPending.target.category as "element" | "number" }
          : undefined,
      };
    }
  }

  parsed.players.forEach((sp) => {
    const p = game.players[sp.id];
    if (!p) return;
    p.name = sp.name;
    p.ph = sp.ph; // 组队：代理写队杯（teams 已重建）
    p.beakerCapacity = sp.beakerCapacity;
    p.hand = sp.hand.map(find).filter(Boolean) as Card[];
    p.penalties = sp.penalties.map((x) => ({ ...x }));
    p.pinkHistory = (sp.pinkHistory ?? []).map((x) => ({ ...x }));
    p.borrowedCard = find(sp.borrowedCardId);
    p.borrowSlotIndex = sp.borrowSlotIndex;
    p.borrowDeadlineRound = sp.borrowDeadlineRound;
    p.teamId = sp.teamId ?? (game.config.teamMode ? (game.teams.find((t) => t.playerIds.includes(sp.id))?.id ?? sp.id) : sp.id);
    p.skillCooldowns = sp.skillCooldowns ? { ...sp.skillCooldowns } : {};
    p.skillActive = sp.skillActive ? { ...sp.skillActive } : {};
    p.turnsCompleted = sp.turnsCompleted ?? 0;
  });

  if (missing > 0) {
    return { ok: false, error: `存档引用了 ${missing} 张当前卡牌数据中不存在的牌（数据版本不兼容）` };
  }

  return { ok: true, game };
}
