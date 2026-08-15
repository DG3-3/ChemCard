/**
 * 投票系统（FR-3.5）：系统判不合法触发 / 玩家主动质疑；超时弃权；平局=可继续
 */

export type Verdict = "continue" | "unreasonable";

/** 投票触发方式：系统判不合法 / 玩家质疑 / 冒险责任追究（issue：#4） */
export type VoteTrigger = "system" | "player" | "liability";

export interface VoteSession {
  id: number;
  /** 触发方式 */
  trigger: VoteTrigger;
  /** 质疑发起者（可选质疑者，issue：#9） */
  challengerPlayerId: number | null;
  /** 被质疑者（判不合理时吃粉牌；liability 时为被追究的冒险者） */
  targetPlayerId: number;
  /** 被质疑对象描述（用于弹窗展示） */
  description: string;
  /** 每个座位是否已投票（true = 已投） */
  voted: boolean[];
  /** 每个座位的投票结果 */
  verdicts: (Verdict | null)[];
  /** 超时时间戳（ms） */
  deadline: number;
  /** 是否已结束 */
  resolved: boolean;
  /** 结束时若判不合理，需要回滚的牌（由 game 处理） */
  rollbackCardIds: string[];
}

export function createVote(
  id: number,
  numPlayers: number,
  trigger: VoteTrigger,
  targetPlayerId: number,
  description: string,
  timeoutMs: number,
  now: number,
  rollbackCardIds: string[] = [],
  challengerPlayerId: number | null = null,
): VoteSession {
  return {
    id,
    trigger,
    challengerPlayerId,
    targetPlayerId,
    description,
    voted: new Array(numPlayers).fill(false),
    verdicts: new Array<Verdict | null>(numPlayers).fill(null),
    deadline: now + timeoutMs,
    resolved: false,
    rollbackCardIds,
  };
}

export function castVote(session: VoteSession, playerId: number, verdict: Verdict): void {
  if (session.resolved) return;
  if (playerId < 0 || playerId >= session.voted.length) return; // M4：越界拒绝
  if (session.voted[playerId]) return;
  session.voted[playerId] = true;
  session.verdicts[playerId] = verdict;
}

/** 尝试结算：全部投完或超时。返回 null 表示未结束 */
export function tryResolve(session: VoteSession, now: number): Verdict | null {
  if (session.resolved) return null;
  const allVoted = session.voted.every(Boolean);
  const timedOut = now >= session.deadline;
  if (!allVoted && !timedOut) return null;

  // 超时未投视为弃权；判不合理需严格超过半数（平局 = 可继续，D-15）
  const unreasonable = session.verdicts.filter((v) => v === "unreasonable").length;
  const total = session.voted.length;
  const result: Verdict = unreasonable > total / 2 ? "unreasonable" : "continue";
  session.resolved = true;
  return result;
}

/** 是否还有未投且在时限内（供 UI 展示倒计时） */
export function pendingPlayers(session: VoteSession): number[] {
  return session.voted.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
}
