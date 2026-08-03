# data — 反应/化合物数据

本目录存放化学卡牌游戏所需的反应方程式数据。

## 文件说明

| 文件 | 说明 |
|---|---|
| `merged_reactions.csv` | 去重整合后的反应方程式数据（24,634 条），字段 `EquationStr`，供游戏做化合物合法性校验 |
| `reactions.zip` | 原始分片反应数据压缩包，解压后为 `reactions/reactions_id_*.csv` |

## 数据来源与生成

- 数据来源：https://chemequations.com/
- 爬取脚本：`../scripts/get_compound.py`（从 chemequations.com 拉取反应数据）
- 清洗脚本：`../scripts/data_cleaning.py`（整合并去重）
- 流水线：`get_compound.py` 产出 `reactions_id_*.csv` → `data_cleaning.py` 整合去重 → `merged_reactions.csv`
