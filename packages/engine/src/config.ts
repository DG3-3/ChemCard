import type { SkillId } from "./skill";

/** 对局配置与默认值（SRS 5.4 / FR-3.11） */

export interface GameConfig {
  /** 玩家人数 2..8 */
  numPlayers: number;
  /** 玩家名（长度可少于人数，缺省按 "玩家N"） */
  playerNames: string[];
  /** 座位顺序："random" 或显式座位编号数组 */
  seatOrder: "random" | number[];
  /** 数字上限（初始 5，按原始牌值检查，D-07） */
  maxNumber: number;
  /** 烧杯容量（初始 4） */
  beakerCapacity: number;
  /** 投票开关（默认开） */
  voteEnabled: boolean;
  /** 投票时限 ms（默认 30s） */
  voteTimeoutMs: number;
  /** 市场归还期限轮数（默认 3） */
  marketReturnRounds: number;
  /** 技能开关（默认关） */
  skillsEnabled: boolean;
  /**
   * 技能分配（D-32）：skillId → 玩家 id。
   * 一局中每个技能至多一名玩家可用、每名玩家至多一个技能；未分配技能不可用。
   * 开启技能且未提供分配时，引擎按座位轮流自动分配。
   */
  skillAssignments: Partial<Record<SkillId, number>>;
  /** 队伍模式：相邻 teamSize 人一队、共用一个烧杯（默认关） */
  teamMode: boolean;
  /**
   * 队伍模式：每队人数（默认 2，上限 4）；提供 teams 时按显式队伍建队（可自由组队，issue：#5）
   */
  teamSize: number;
  /** 显式队伍组成（可选）：每支队伍包含的玩家 id；每人恰好一队、每队 1–4 人、覆盖全部玩家 */
  teams?: Array<{ playerIds: number[] }>;
  /** 随机种子（undefined = 随机） */
  seed?: number;
}

export function standardPreset(): GameConfig {
  return {
    numPlayers: 2,
    playerNames: [],
    seatOrder: "random",
    maxNumber: 5,
    beakerCapacity: 4,
    voteEnabled: true,
    voteTimeoutMs: 30_000,
    marketReturnRounds: 3,
    skillsEnabled: false,
    skillAssignments: {},
    teamMode: false,
    teamSize: 2,
  };
}

/** 校验配置，返回错误列表（空 = 合法） */
export function validateConfig(cfg: GameConfig): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(cfg.numPlayers) || cfg.numPlayers < 2 || cfg.numPlayers > 8) {
    errors.push(`人数必须为 2–8，收到 ${cfg.numPlayers}`);
  }
  if (cfg.maxNumber < 2 || cfg.maxNumber > 9) errors.push(`数字上限需在 2–9，收到 ${cfg.maxNumber}`);
  if (cfg.beakerCapacity < 1) errors.push(`烧杯容量需 ≥1`);
  if (cfg.voteTimeoutMs < 1000) errors.push(`投票时限需 ≥1000ms`);
  if (cfg.marketReturnRounds < 1) errors.push(`市场归还期限需 ≥1 轮`);
  if (cfg.playerNames.length > cfg.numPlayers) errors.push("玩家名数量超过人数");
  if (cfg.teamSize < 1 || cfg.teamSize > 4) errors.push(`每队人数需在 1–4`);
  if (cfg.teamSize > cfg.numPlayers) errors.push(`每队人数不能超过总人数 ${cfg.numPlayers}`);
  // 显式队伍组成校验：每人恰好一队、每队 1–4 人、覆盖全部玩家
  if (cfg.teams) {
    const seen = new Set<number>();
    for (const [i, t] of cfg.teams.entries()) {
      if (t.playerIds.length < 1 || t.playerIds.length > 4) errors.push(`队伍 ${i + 1} 人数需在 1–4`);
      for (const pid of t.playerIds) {
        if (pid < 0 || pid >= cfg.numPlayers) errors.push(`队伍 ${i + 1} 包含不存在的玩家 ${pid}`);
        if (seen.has(pid)) errors.push(`玩家 ${pid} 出现在多个队伍中`);
        seen.add(pid);
      }
    }
    if (seen.size !== cfg.numPlayers) errors.push("显式队伍未覆盖全部玩家");
  }
  // 技能分配（D-32）：目标玩家存在、每技能至多一人、每人至多一个技能
  const seenSkills = new Set<string>();
  const seenPlayers = new Set<number>();
  for (const [skillId, pid] of Object.entries(cfg.skillAssignments ?? {})) {
    if (pid === undefined) continue;
    if (pid < 0 || pid >= cfg.numPlayers) errors.push(`技能 ${skillId} 分配给了不存在的玩家 ${pid}`);
    if (seenSkills.has(skillId)) errors.push(`技能 ${skillId} 被重复分配`);
    if (seenPlayers.has(pid)) errors.push(`玩家 ${pid} 被分配了多个技能`);
    seenSkills.add(skillId);
    seenPlayers.add(pid);
  }
  return errors;
}
