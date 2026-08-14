/**
 * ChemCard 联机服务端骨架（二期实现）
 * 本期仅占位：定义与引擎同构的宿主接口，验证「同一 Vue UI 切换本地/远程零改动」的可行性。
 */

import type { Command, Event, GameHost } from "@chemcard/engine";

export const SERVER_VERSION = "0.1.0";

/**
 * 远端宿主占位实现。
 * 二期：Node + WebSocket 服务，将 Command 序列化转发给运行同一引擎的服务端实例，
 * 并把引擎事件回传给客户端 —— 与 LocalGameHost 共用 Command/Event 协议。
 */
export class ServerGameHost implements GameHost {
  readonly connected = false;
  private listeners: Array<(e: Event) => void> = [];

  constructor(private readonly wsUrl: string) {
    void wsUrl;
  }

  send(_cmd: Command): void {
    // 二期实现：ws.send(JSON.stringify(cmd))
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

/** 启动占位（二期替换为真实监听） */
export function startServer(_port = 8787): void {
  console.log("[chemcard-server] 骨架就绪（联机功能二期实现）");
}
