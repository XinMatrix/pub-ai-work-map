# AI 工作地图

和 AI 一起写代码，最难受的不是它写不出来，是你不知道它写到第几步了：改了哪些文件、下一步该干什么、哪一处验过、哪一处还欠着。换一个对话，还得从头把背景讲一遍。

这个工具给一个项目建一棵树，让 AI 在动手前先在树上报一次位置，做完把当时的输入、实际输出、怎么验的写进那个节点。你抬头看一眼，就知道它现在站在哪。

![工作地图](docs/screenshot-map.png)

## 三件事

- **一张活的图**：项目概况、交付与时间、人员、会议、研发各占一支，节点带状态。AI 当前待的节点是金色的，一根金线从根连到它那儿。
- **一条能查的记录**：点开任何完成的节点，能看到当时要求什么、实际做出来什么、凭什么算验过、哪些边界还没覆盖。不是"我做完了"，是"我这么做完了，你可以不用信我，自己去核"。
- **一个资料索引**：同一张画布上另一个模式，把散在各处的文件收进一棵树，只存位置，点一下回到原件。原件不动。

![完成记录](docs/screenshot-record.png)

## 还能往回看

- **按天回放**：把底下的滑杆拉回某一天，看到的是那天的样子——哪些节点当时还没做完、那天新增了什么。查「这一步是什么时候定的」不用翻记录。
- **主线与待细化**：列出没做完的主线，和标了 `gap` 还没写清楚的需求、验收细节。点一条能复制带完整节点路径的话，直接交给正在干活的 AI。

![按天回放](docs/screenshot-playback.png)

项目多的时候，`/projects/` 会把它们并排摆出来，谁停在哪一步一眼能看到。视图可以全屏，AI 在跑的时候视角跟着它走，想翻别处就点「跟随 AI」暂停。

## 跑起来

需要 Node.js 18 或更新版本，没有任何依赖。

```bash
node server.mjs --open
```

它会打开 `http://127.0.0.1:8917/projects/`，里面已经带了一个演示项目「慢跑打卡」，可以直接点进去看。

想换端口：`WORK_MAP_PORT=9000 node server.mjs`。

## 接到自己的项目

在一个项目目录里跑：

```bash
node connect.mjs "E:\path\to\your-project" --slug my-project
```

它会在这个项目下建 `work-map.json`（已存在就不覆盖），把它登记进项目总控，并打印项目页地址。

在 Codex / Claude Code 这类会动文件的 AI 里用，先装 skill：

```powershell
powershell -ExecutionPolicy Bypass -File install-codex.ps1
```

然后在项目里说一句：

```
$ai-coding-map 把这个项目的上下文放进地图，并跟踪我接下来交给你的编码任务。
```

AI 会照着 `AGENTS.md` 里的约定，动手前报位、验完写记录。

## 三个命令

```bash
# 我现在在哪（打印路径和节点数，检查关联有没有断）
node coding.mjs "path/to/work-map.json" where

# 报位：我接下来要做这个
node coding.mjs "path/to/work-map.json" mark "轨迹平滑"

# 完成：写一条带输入、输出、验证方式的记录
node coding.mjs "path/to/work-map.json" complete "轨迹平滑" record.json

# 废弃：改过的方案不删，灰显并记下日期
node coding.mjs "path/to/work-map.json" state "轨迹平滑" discarded 2026-11-05
```

`record.json` 至少要三个字段：

```json
{
  "input": "这次要做什么，边界在哪",
  "output": "实际做出来什么",
  "verification": "怎么验的，验到什么程度",
  "limitations": "哪些地方还没覆盖"
}
```

`complete` 会把节点状态设成「完成」，并保留 `limitations` 作为验收边界。缺 `input`、`output`、`verification` 会直接报错，写不进去。

## 节点怎么写

`work-map.json` 就是一棵普通 JSON 树：

```json
{
  "_protocol": "work-map/1",
  "app": "项目名",
  "current": "smoothing",
  "root": {
    "data": { "text": "项目名" },
    "children": [
      {
        "data": {
          "id": "smoothing",
          "text": "轨迹平滑",
          "kind": "task",
          "state": "doing",
          "weight": "core",
          "summary": "把抖动的点拉成一条顺的线",
          "note": "现在的做法会误删等红灯的位置"
        }
      }
    ]
  }
}
```

| 字段 | 可选值 | 作用 |
| --- | --- | --- |
| `id` | 任意唯一字符串 | 重名节点靠它区分 |
| `kind` | `section` `people` `person` `meeting` `resources` `module` `task` `requirement` `decision` `design` `document` `repo` `history` | 决定图标和详情面板的排版 |
| `state` | `todo` `doing` `done` `discarded` | 待做 / 进行中 / 完成 / 废弃 |
| `discardedOn` | `YYYY-MM-DD` | 废弃日期，回放时在那一天显示这次变化 |
| `weight` | `core` `opt` | 主线 / 优化 |
| `gap` | `true` | 标出还缺细节的节点，会进「待细化」列表 |
| `file` | 相对地图文件的路径 | 挂附件 |
| `url` | http(s) 链接 | 挂参考 |
| `related` | 节点 id 数组 | 虚线关联，不复制内容 |
| `summary` / `note` | 文本 | 卡片副标题 / 详情正文 |
| `completion` | `input` `output` `verification` `limitations` `evidence` | 完成记录 |

资料索引的配置在 `sources.json`：

```json
{
  "title": "资料",
  "collections": [
    { "id": "docs", "under": "reference", "title": "项目文档", "path": "demo/jog-log/materials", "groupBy": "topic" }
  ]
}
```

三个大类固定是 `reference` / `creation` / `materials`（参考资料、创作素材、项目原件）。`groupBy` 用 `topic` 时按子目录分组，用 `type` 时按文件类型分组。

## 目录

```
server.mjs           本机服务，只监听 127.0.0.1
map.js / style.css   画布与交互
fullscreen.js        全屏按钮（浏览器不给全屏时退化成扩展可视区）
coding.mjs           读工作地图、报位、写完成记录、文件锁
catalog.mjs          扫资料目录，建索引
connect.mjs          把某个项目接入总控
skills/              给 Codex 用的 skill
prototype/           早期的进度视图，保留作参考
demo/jog-log/        演示项目（虚构数据）
```

## 一点边界

- 只在本机跑，不联网，没有账号体系。
- 数据全在 `work-map.json` 里，可以跟着项目进 git。
- 报位是"AI 主动说自己到哪了"。它不报，图就停在原地——这不是监控，是记账。

## License

MIT
