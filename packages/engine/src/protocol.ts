/**
 * 协议与适配器（FR-3.14）：Command/Event 类型 + GameHost 接口
 * 本地直调与未来 WebSocket 走同一接口，UI 层无感知。
 */

import type { Game } from "./game";
import type { GameConfig } from "./config";
import type { GamePhase } from "./game";
import type { Verdict } from "./vote";

/** 客户端 → 引擎 指令 */
export type Command =
  | { type: "startGame"; config: GameConfig }
  | { type: "playCard"; cardId: string; element?: string; value?: number; ph10Skip?: boolean }
  | { type: "cannotPlay" }
  | { type: "settle"; method: 1 | 2; discardCardId?: string }
  | { type: "challenge"; challengerPlayerId?: number; targetPlayerId?: number }
  | { type: "castVote"; playerId: number; verdict: Verdict }
  | { type: "resolveLiability"; prosecute: boolean }
  | { type: "borrow"; slotIndex: number; replacementCardId: string; playerId?: number }
  | { type: "returnBorrow"; cardId: string; playerId?: number }
  | { type: "resolveMarketCounter"; veto: boolean }
  | { type: "resolveDiscard"; cardIds: string[] }
  | { type: "useSkill"; skillId: string; deck?: "element" | "number" | "symbol"; targetPlayerId?: number; category?: "element" | "number"; bannedFormula?: string; suggestion?: string }
  | { type: "skillResolve"; order?: string[]; take?: string; give?: string; discard?: string; cancel?: boolean }
  | { type: "finishTurnStart" }
  | { type: "tick"; now: number };

/** 引擎 → 客户端 事件 */
export type Event =
  | { type: "state"; snapshot: unknown }
  | { type: "message"; text: string; kind: "info" | "warning" | "error" }
  | { type: "gameover"; loserId: number };

/** 引擎宿主接口：本地（进程内）与在线（WebSocket）两种实现 */
export interface GameHost {
  readonly connected: boolean;
  send(cmd: Command): void;
  onEvent(cb: (e: Event) => void): () => void;
  dispose(): void;
}

/** 本地宿主：直接持有 Game 实例（热座） */
export class LocalGameHost implements GameHost {
  readonly connected = true;
  private game: Game;
  private listeners: Array<(e: Event) => void> = [];

  constructor(game: Game) {
    this.game = game;
    game.onChange(() => {
      for (const l of this.listeners) l({ type: "state", snapshot: game.snapshot() });
    });
  }

  send(cmd: Command): void {
    const g = this.game;
    switch (cmd.type) {
      case "startGame":
        g.start();
        break;
      case "playCard":
        g.playCard(cmd.cardId, { element: cmd.element, value: cmd.value, ph10Skip: cmd.ph10Skip });
        break;
      case "cannotPlay":
        g.cannotPlay();
        break;
      case "settle":
        g.settle(cmd.method, cmd.discardCardId);
        break;
      case "challenge":
        g.challenge(cmd.challengerPlayerId, cmd.targetPlayerId);
        break;
      case "castVote":
        g.castVote(cmd.playerId, cmd.verdict);
        break;
      case "resolveLiability":
        g.resolveLiability(cmd.prosecute);
        break;
      case "borrow":
        if (cmd.playerId !== undefined) g.borrowFor(cmd.playerId as number, cmd.slotIndex, cmd.replacementCardId);
        else g.borrow(cmd.slotIndex, cmd.replacementCardId);
        break;
      case "returnBorrow":
        if (cmd.playerId !== undefined) g.returnBorrowFor(cmd.playerId as number, cmd.cardId);
        else g.returnBorrow(cmd.cardId);
        break;
      case "resolveMarketCounter":
        g.resolveMarketCounter(cmd.veto);
        break;
      case "resolveDiscard":
        g.resolveDiscard(cmd.cardIds);
        break;
      case "useSkill":
        g.useSkill(cmd.skillId as never, {
          deck: cmd.deck,
          targetPlayerId: cmd.targetPlayerId,
          category: cmd.category,
          bannedFormula: cmd.bannedFormula,
          suggestion: cmd.suggestion,
        });
        break;
      case "skillResolve":
        g.skillResolve(cmd);
        break;
      case "finishTurnStart":
        g.finishTurnStart();
        break;
      case "tick":
        g.tick(cmd.now);
        break;
    }
  }

  onEvent(cb: (e: Event) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }

  dispose(): void {
    this.listeners = [];
  }
}

export type { GamePhase };
