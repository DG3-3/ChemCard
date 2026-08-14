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
  /** 技能开关（二期，默认关） */
  skillsEnabled: boolean;
  /** 队伍模式（二期）：相邻 teamSize 人一队、共用一个烧杯（默认关） */
  teamMode: boolean;
  /** 每队人数（默认 2） */
  teamSize: number;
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
  if (cfg.teamSize < 1 || cfg.teamSize > cfg.numPlayers) errors.push(`每队人数需在 1–${cfg.numPlayers}`);
  return errors;
}
