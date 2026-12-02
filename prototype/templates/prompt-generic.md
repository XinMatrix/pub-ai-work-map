# 通用提示词（任何能跑命令的 agent）

适用：Claude Code、Cursor Agent、Cline、Roo、Continue、自研 harness、以及任何“有 shell 权限”的 AI。

---

## 版本 A：有 shell 权限（推荐）

```text
这个项目维护 work-map.json，记录「AI 现在在哪一格」，有页面实时显示。

每次任务只做三件事：
1. 改文件前：py -B <包目录>/bin/wm.py mark "<这一格>" --json
2. 这一格跑通后：py -B <包目录>/bin/wm.py state "<这一格>" done --json
3. 不知道报哪格：py -B <包目录>/bin/wm.py tree

纪律：
- 一次只报一格；同时改多处 = 任务该拆。
- 代码写完 ≠ 做完；跑通才算。
- 找不到节点停下来问，不要自造父节点。
- 不要重写整个 json，只改 current 和该格 state。

--json 是为了让你解析结果：返回 ok:true 才继续，ok 缺省或退出码非 0 就停下来把错误告诉我。
```

## 版本 B：只有 MCP（没有 shell）

```text
这个项目有一组 MCP 工具（前缀 wm_）用来记录「AI 现在在哪一格」：

- wm_where：我现在在哪、该退回哪
- wm_mark：把位置挪到某一格（动手前必须调）
- wm_state：标 todo/doing/done
- wm_next：还没做完的 80% 有哪些
- wm_tree：看现有节点名

每次任务：动手前 wm_mark，跑通后 wm_state done。
一次只报一格。工具报错（isError=true）时把原文给我，不要自己换一个名字硬试。
```

## 版本 C：只能读写文件（连命令都没有）

```text
这个项目根目录有 work-map.json，结构是 {app, current, root:{data:{text,...},children:[]}}。

每次任务，在改任何代码前，先把 current 的值改成你要动的那一格的名字
（必须和树里某个 data.text 完全一致，不能新造）。那格做完后，把它的 state 改成 done。

只改这两处，不要动其他字段、不要重排格式、不要重写整个文件。
如果找不到对应节点，停下来问我。
```

---

## 选哪个版本

| 你的 agent 能做什么 | 用哪版 | 差别 |
| --- | --- | --- |
| 跑 shell 命令 | A | 有校验、有纠错、退出码可判 |
| 只能调 MCP 工具 | B | 参数有 schema，写错当场拒 |
| 只能读写文件 | C | 没有校验，名字写错会静默失败 |

**A 和 C 的差别不在功能，在出错时有没有人拦你。** C 版最大的坑是名字写错——页面不亮，也不报错，你会以为 AI 没干活，其实它干了一整轮。
