# 地图字段与例子

`work-map.json` 与项目原件放在同一项目根目录。它使用 `work-map/1`，顶层含 `app`、`current` 和 `root`。节点形如 `{"data":{"id":"ui","text":"UI","kind":"module"},"children":[]}`。

- `data.id` 是稳定标识。可以省略，届时名称须唯一。顶层 `current` 使用唯一标识或名称。
- 项目信息、人员目录、个人资料、会议和索引分别用 `section`、`people`、`person`、`meeting`、`resources`。研发节点用 `module`、`task`、`requirement`、`decision`、`design`、`document`、`repo`。图片、文档等本地附件按扩展名识别。
- 把 `person` 放在 `people` 节点下。`text` 写姓名，`role` 写岗位，`contacts` 用「联系方式名称 → 内容」的对象，`responsibilities` 用项目职责的字符串数组。联系方式填项目中已确认的信息。演示项目可用明确标记的模拟信息。
- `summary` 用于卡片简述，`note` 用于原话、决策、会议结论或验收细节。将会议议程、纪要、资料和行动项挂在对应会议节点下，用 `related` 连到它们影响的任务。
- `weight` 可为 `core` 或 `opt`，`state` 可为 `todo`、`doing`、`done` 或 `discarded`，`gap: true` 标出未明确的需求、时间或验收细节。
- 明确废弃或已被替代的方案可用 `state "<地图路径>" "<节点>" discarded [YYYY-MM-DD]` 灰显。已知废弃日期时写入 `discardedOn`，时间轴会在该日显示这次变化。保留原节点、关联和完成记录，在 `note` 写清适用范围或原因。
- 用 `kind: "history"` 记录一个旧版本或历史里程碑，可用 `date` 标记已知日期，关联发布说明、代码提交记录或回归证据。有多个提交归属同一成果时，汇总为一个用户能识别的节点。
- 完成节点的 `data.completion` 可记录 `input`（原始需求、复现步骤或任务材料）、`output`（实际改动与交付物）、`verification`（完成说明和已通过的验证）、可选 `limitations`（仍待验证的边界）及 `evidence`（已有来源节点 ID 数组）。用 `complete "<地图路径>" "<节点>" "<完成记录 JSON 文件>"` 同时保存状态和记录。JSON 文件内容就是这些字段，用完可清理临时文件。既有仅有 `state: "done"` 和 `note` 的节点仍会显示原完成说明。
- `file` 是相对于项目根目录的原件路径，`url` 是 HTTP(S) 资料或仓库链接。项目资料索引会汇集地图中已挂接的文件、设计、文档和链接。
- `related` 是其他节点 ID 或唯一名称的数组。把同一份规范同时挂到会议和 UI 时，将附件放在主要使用位置，再用 `related` 引用它。

```json
{
  "data": {"id":"kickoff","text":"交互确认会议","kind":"meeting","note":"决定保留表单主操作。","related":["theme-spec","upload-flow"]},
  "children": [
    {"data":{"id":"kickoff-notes","text":"会议纪要","kind":"document","file":"notes/交互确认会议.md"}}
  ]
}
```

用 `add "<地图路径>" "<父节点>" "<新节点>"` 可添加一个普通任务。通过编辑 JSON 可以补齐其他字段和上下文分支。依照项目范围添加已知信息，保留原件路径和已有节点 ID。
