# duo-bot

> 用 Playwright 驱动真 Chrome，在多邻国（duolingo.cn）上自动沿学习路径做课，完成每日三项特别任务。

## 当前主线

- 无人值守连续做课不中断：路径上常见节点和题型都能处理

## Backlog

- P2 路径上其余节点类型（小故事、单元复习、跳级测试）按实际出现情况适配
  线索：`shots/stuck-round-*.html` 里出现新的节点或页面

## Bug

- 「选词填空」（`partialReverseTranslate`，错题重练题型）认不出输入位置，碰到就停
  线索：下次停在这题时 `shots/stuck-round-*.html` 会存下页面结构
- 「按顺序补全句子」（`orderTapComplete`）读不出空位，第一次出现只能跳过，错题重出时才按页面答案答对
  线索：下次模型跳过它时 `shots/skip-orderTapComplete-*.html` 会存下页面结构

## 长期目标

- 每天无人值守完成三项特别任务，失败时留足现场证据，不需要人盯
