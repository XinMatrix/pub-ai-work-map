# WorkBuddy 提示词与技能安装

WorkBuddy 有两种用法，挑一种即可。

---

## 用法一：装技能（一次装好，之后说一句就行）

1. 把包里的 `skills/ai-work-map/` 整个目录复制到：

   ```
   C:\Users\<你>\.workbuddy\skills\ai-work-map\
   ```

   确认 `SKILL.md` 直接在这个目录下，不要多套一层。

2. 之后在会话里说「用工作地图」或「我现在做到哪一格了」，它会自己读到这个技能。

---

## 用法二：不装，直接贴这段（临时用一次）

```text
这个项目用 work-map.json 记录「AI 现在在哪一格」，外面有个页面（http://127.0.0.1:8901/）
实时显示。包在 <包目录>。

从现在开始，你每做一步：
1. 动手前：py -B <包目录>/bin/wm.py mark "<这一格>"
2. 这一步跑通后：py -B <包目录>/bin/wm.py state "<这一格>" done
3. 不确定报哪一格：先 py -B <包目录>/bin/wm.py tree

要求：
- 一次只报一格，别一口气改五个 state。
- 「代码写完」不等于「做完了」。跑通、看到预期结果，才标 done。
- 找不到对应节点就问我，不要自己造父节点。
- 不要重写整个 work-map.json，只改 current 和你那一格的 state。

先跑一次 where，告诉我现在停在哪，再开始干活。
```

---

## WorkBuddy 的额外要求（写进项目记忆最好）

WorkBuddy 跟 Codex 有个本质区别：**它自己就是执行者**。所以它是“写状态的人”，不是“看图的人”。这条要跟它说清楚，否则它容易一边干活一边替自己打分：

```text
关于工作地图的分工，说清楚：
- 你负责写 work-map.json（当前在哪、哪一格做完了）。
- 我负责看页面判断你对不对。
- 你不要替我判断「这个功能算不算完成」——你没资格当自己的裁判。
  你说完成的标准是：跑通、有输出、我能复现。
```

另外一条实用的：

```text
每次结束前跑一次 py -B <包目录>/bin/wm.py next，
把还没做完的 80%（core）列给我。这是收工前必须报的。
```

---

## 装 MCP 的版本（如果你更想要工具调用而不是敲命令）

编辑 `C:\Users\<你>\.workbuddy\mcp.json`（注意不是 `.mcp.json`）：

```json
{
  "mcpServers": {
    "ai-work-map": {
      "command": "py",
      "args": ["-B", "C:/Users/31191/WorkBuddy/2026-12-01-21-53-14/ai-work-map/bin/wm_mcp.py"]
    }
  }
}
```

存盘后不会自动生效：去连接器管理页右上角「自定义连接器」里找到 `ai-work-map`，点信任。启用后它会直接拿到 `wm_where / wm_mark / wm_state / wm_add / wm_next / wm_tree / wm_check` 七个工具，不用敲命令。
