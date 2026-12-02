#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
wm_mcp.py — 把 wm.py 包成 MCP 服务（stdio），让任何支持 MCP 的 agent 直接调工具。

不需要装任何依赖。启动方式（在支持 MCP 的客户端里配置）：
  command: py
  args: ["-B", "<包目录>/bin/wm_mcp.py"]

提供 7 个工具：wm_where / wm_mark / wm_state / wm_add / wm_next / wm_tree / wm_check
每个工具都是转调 wm.py 的同名子命令，所以行为和命令行完全一致。
"""

import io
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WM = os.path.join(HERE, "wm.py")
PROTOCOL_VERSION = "2024-11-05"

TOOLS = [
    {
        "name": "wm_where",
        "description": "读 work-map.json，返回 AI 当前所在节点：完整路径、第几层、80/20 归属、主线锚点（该退回哪一格）、同层还有什么、整体进度。开会话或接任务时先调它。",
        "inputSchema": {"type": "object", "properties": {"path": {"type": "string", "description": "同名节点出现多次时，用路径片段区分"}}},
    },
    {
        "name": "wm_mark",
        "description": "把 AI 当前位置挪到某个节点。动手改代码/文档之前必须先调；node 必须和树里某个节点的文字完全一致，不存在会报错并给出最接近的名字。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "node": {"type": "string", "description": "目标节点文字，必须一字不差"},
                "path": {"type": "string", "description": "同名节点出现多次时用于区分"},
            },
            "required": ["node"],
        },
    },
    {
        "name": "wm_state",
        "description": "改某个节点的完成状态：todo / doing / done。一件事做完调 done；父节点标 done 前会提示子节点是否还有没做完的。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "node": {"type": "string"},
                "value": {"type": "string", "enum": ["todo", "doing", "done"]},
                "path": {"type": "string"},
            },
            "required": ["node", "value"],
        },
    },
    {
        "name": "wm_add",
        "description": "在某个父节点下面挂一个新节点。当你说不清这一步属于项目哪一块时，不要硬塞——先问人。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "parent": {"type": "string"},
                "node": {"type": "string"},
                "level": {"type": "string", "enum": ["项目", "定义层", "模块层", "功能层", "执行层", "参数层"]},
                "weight": {"type": "string", "enum": ["core", "opt"], "description": "core=不做就跑不起来的 80%；opt=做好了更好的 20%"},
                "state": {"type": "string", "enum": ["todo", "doing", "done"]},
            },
            "required": ["parent", "node"],
        },
    },
    {
        "name": "wm_next",
        "description": "列出还没做完的基本功能（weight=core 且 state≠done），按层级由浅到深。用于判断「是不是已经做完了、下一步该推哪」。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "wm_tree",
        "description": "用文字把整棵树打出来，带层级、80/20、状态，▶ 标出当前节点。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "wm_check",
        "description": "校验 work-map.json 有没有写坏：current 是否存在于树里、state/weight 枚举、重名、孤立叶子。有错误时返回非零状态。",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def call_wm(args):
    """转调 wm.py，把 stdout/stderr 一起拿回来。"""
    proc = subprocess.run([sys.executable, "-B", WM, "--file", os.environ.get("WM_FILE", os.path.join(os.path.dirname(HERE), "work-map.json"))] + args,
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (proc.stdout or "") + (proc.stderr or "")
    return {"content": [{"type": "text", "text": out.strip() or "(无输出)"}], "isError": proc.returncode != 0}


def build_args(name, a):
    if name == "wm_where":
        return ["where"] + (["--path", a["path"]] if a.get("path") else [])
    if name == "wm_mark":
        return ["mark", a["node"]] + (["--path", a["path"]] if a.get("path") else [])
    if name == "wm_state":
        return ["state", a["node"], a["value"]] + (["--path", a["path"]] if a.get("path") else [])
    if name == "wm_add":
        v = ["add", a["parent"], a["node"]]
        if a.get("level"):
            v += ["--level", a["level"]]
        if a.get("weight"):
            v += ["--weight", a["weight"]]
        if a.get("state"):
            v += ["--state", a["state"]]
        return v
    if name == "wm_next":
        return ["next"]
    if name == "wm_tree":
        return ["tree"]
    if name == "wm_check":
        return ["check"]
    raise KeyError(name)


def respond(rid, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": rid}
    if error is not None:
        msg["error"] = error
    else:
        msg["result"] = result
    sys.stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    for s in (sys.stdout, sys.stdin, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    log = open(os.path.join(HERE, "..", "mcp.log"), "a", encoding="utf-8") if os.environ.get("WM_LOG") else io.StringIO()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            log.write("bad json: %r\n" % line[:200])
            continue
        method = req.get("method")
        rid = req.get("id")

        if method == "initialize":
            respond(rid, {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "ai-work-map", "version": "1.0.0"},
            })
        elif method in ("notifications/initialized", "initialized"):
            continue
        elif method == "ping":
            respond(rid, {})
        elif method == "tools/list":
            respond(rid, {"tools": TOOLS})
        elif method == "tools/call":
            p = req.get("params") or {}
            name = p.get("name")
            args = p.get("arguments") or {}
            if name not in {t["name"] for t in TOOLS}:
                respond(rid, error={"code": -32601, "message": "unknown tool: %s" % name})
                continue
            try:
                respond(rid, call_wm(build_args(name, args)))
            except KeyError as e:
                respond(rid, error={"code": -32602, "message": "missing argument: %s" % e})
            except Exception as e:  # noqa
                respond(rid, error={"code": -32603, "message": "%s: %s" % (type(e).__name__, e)})
        elif rid is not None:
            respond(rid, error={"code": -32601, "message": "unknown method: %s" % method})
    log.flush()


if __name__ == "__main__":
    main()
