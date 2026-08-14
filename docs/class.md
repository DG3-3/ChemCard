# ChemCard 架构类图

> 同构引擎（纯 TS，零 DOM 依赖）+ Vue 3 表现层。核心逻辑与 UI/网络解耦（FR-3.14）。

## 模块结构

```mermaid
graph TD
  subgraph 引擎 packages/engine
    CFG[config.ts 对局配置] --> GAME[game.ts 对局调度]
    CARD[cards.ts 卡牌模型] --> GAME
    DECK[decks.ts 牌堆/弃牌堆] --> GAME
    FORM[formula.ts 化学式引擎] --> GAME
    COMP[compounds.ts 化合物索引] --> FORM
    PLAYER[player.ts 玩家状态] --> GAME
    MARKET[market.ts 市场] --> GAME
    PEN[penalty.ts 惩罚系统] --> GAME
    VOTE[vote.ts 投票] --> GAME
    SAVE[save.ts 存档] --> GAME
    RNG[rng.ts 种子随机] --> GAME
    PROTO[protocol.ts GameHost] --> GAME
  end

  subgraph 前端 apps/web
    STORE[stores/game.ts Pinia] --> PROTO
    UI[components/* Vue] --> STORE
    DATA[data.ts 数据装载] --> STORE
  end

  subgraph 数据 data/
    J1[(cards.json 232 张)]
    J2[(compounds.index.json 5401 化合物)]
  end
  CARD --> J1
  COMP --> J2
```

## 关键类关系（mermaid classDiagram）

```mermaid
classDiagram
  class Game {
    +round, phase, board
    +start()
    +playCard(cardId, opts)
    +cannotPlay() / settle(method)
    +challenge() / castVote()
    +borrow() / returnBorrow()
    +snapshot(): Snapshot
  }
  class Card {
    +instanceId, type, name, ph
    +special: ElementSpecial
    +effect, duration
  }
  class Deck {
    +pile, discard
    +draw(rng): Card
    +addToDiscard(card)
  }
  class Player {
    +hand, ph, beakerCapacity
    +penalties, borrowedCard
    +hasPenalty(effect)
    +upgradePh(ph)
  }
  class CompoundIndex {
    +hasCover(composition)
    +hasExact(composition)
  }
  class Market {
    +slots: MarketSlot[]
    +borrow(slot, replacement)
  }
  class VoteSession {
    +verdicts, deadline
  }
  Game --> Player
  Game --> Deck
  Game --> Market
  Game --> CompoundIndex
  Game --> VoteSession
  Game --> Card
  formula.ts --> CompoundIndex
  save.ts --> Game
  protocol.ts --> Game : GameHost 适配
```

## 状态机

```mermaid
stateDiagram-v2
  [*] --> turn-start
  turn-start --> play : 开始出牌
  play --> settlement : 无法出牌
  play --> vote : 质疑/系统判定
  vote --> play : 投票结束
  settlement --> turn-start : 结算完成（新轮）
  turn-start --> game-over : 首位淘汰
  play --> game-over : 首位淘汰
```
