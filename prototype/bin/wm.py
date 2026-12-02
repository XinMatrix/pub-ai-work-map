#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
wm.py — AI 工作地图 · 位置协议命令行（work-map/1）

只做三件事：读 work-map.json、改 current / state、校验它没写坏。
不联网、不依赖第三方库、Python 3.8+ 即可。

常用：
  py -B bin/wm.py where                 我现在在哪、该退回哪
  py -B bin/wm.py mark "看返回码"        把 AI 当前位置挪到这一格
  py -B bin/wm.py state "看返回码" done   标记这一格做完了
  py -B bin/wm.py check                 检查文件有没有写坏
  py -B bin/wm.py serve --port 8901     起本地服务看页面
  py -B bin/wm.py next                  下一步该做哪个基本功能
"""

import argparse
import datetime as _dt
import difflib
import json
import os
import sys
import threading
import webbrowser

PROTOCOL = "work-map/1"
LEVELS = ["项目", "定义层", "模块层", "功能层", "执行层", "参数层"]
STATES = ["todo", "doing", "done"]
WEIGHTS = {"core": "80% 基本功能", "opt": "20% 优化细节"}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_FILE = os.path.join(ROOT, "work-map.json")
JOURNAL = os.path.join(ROOT, "journal.ndjson")

# ---------- 基础 ----------


def _stdout_utf8():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def die(msg, code=2, hint=None):
    print("✗ " + msg, file=sys.stderr)
    if hint:
        print("  " + hint, file=sys.stderr)
    sys.exit(code)


def load(path):
    if not os.path.isfile(path):
        die("找不到 %s" % path, hint="先在项目根跑：py -B bin/wm.py init --app \"项目名\"")
    with open(path, encoding="utf-8") as f:
        try:
            return json.load(f)
        except json.JSONDecodeError as e:
            die("%s 不是合法 JSON（第 %d 行第 %d 列）：%s" % (os.path.basename(path), e.lineno, e.colno, e.msg),
                hint="JSON 不许有尾随逗号、不许用单引号。不确定就 git checkout 回来重写。")


def save(path, data):
    data["updatedAt"] = _dt.datetime.now().astimezone().replace(microsecond=0).isoformat()
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def log(action, node, a="", b=""):
    try:
        rec = {"ts": _dt.datetime.now().astimezone().replace(microsecond=0).isoformat(),
               "action": action, "node": node, "from": a, "to": b}
        with open(JOURNAL, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:
        pass


def walk(node, trail=()):
    """深度优先，产出 (节点, 路径元组)。路径含自己。"""
    d = node.get("data") or {}
    t = (d.get("text") or "").strip()
    p = trail + (t,)
    yield node, p
    for c in node.get("children") or []:
        for item in walk(c, p):
            yield item


def nodes(data):
    root = data.get("root")
    return list(walk(root)) if root else []


def pick(data, text, want_path=None):
    """按名字找唯一节点；重名时报错并列出候选路径。"""
    hits = [(n, p) for n, p in nodes(data) if p[-1] == text]
    if want_path:
        narrowed = [(n, p) for n, p in hits if want_path in " › ".join(p)]
        if hits and not narrowed:
            die("「%s」存在，但没有路径包含「%s」的那一处" % (text, want_path),
                hint="候选：" + " | ".join(" › ".join(p) for _, p in hits))
        hits = narrowed
    if not hits:
        names = sorted({p[-1] for _, p in nodes(data)})
        near = difflib.get_close_matches(text, names, n=3, cutoff=0.5)
        die("树里没有「%s」这一格" % text,
            hint=("最接近的是：%s" % "、".join(near)) if near else "先 py -B bin/wm.py tree 看一眼有哪些格子")
    if len(hits) > 1:
        die("「%s」在树里有 %d 处，无法确定是哪一格" % (text, len(hits)),
            hint="加 --path 指定路径片段，候选：" + " | ".join(" › ".join(p) for _, p in hits))
    return hits[0]


def anchor_of(path_nodes):
    """主线锚点：路径上最近的功能层祖先（没有就给模块层，再没有给根）。"""
    mod = None
    for n, p in path_nodes[:-1]:
        lv = (n.get("data") or {}).get("level")
        if lv == "功能层":
            return p[-1], "功能层"
        if lv == "模块层" and mod is None:
            mod = p[-1]
    if mod:
        return mod, "模块层"
    return (path_nodes[0][1][-1] if path_nodes else "—"), "项目"


def stats(data):
    core = opt = 0
    core_done = opt_done = 0
    unmarked = 0
    cnt = {"todo": 0, "doing": 0, "done": 0}
    for n, p in nodes(data):
        d = n.get("data") or {}
        st = d.get("state") or "todo"
        cnt[st] = cnt.get(st, 0) + 1
        w = d.get("weight")
        if w == "core":
            core += 1
            core_done += st == "done"
        elif w == "opt":
            opt += 1
            opt_done += st == "done"
        else:
            unmarked += 1
    return {"core": core, "coreDone": core_done, "opt": opt, "optDone": opt_done,
            "unmarked": unmarked, "states": cnt, "total": sum(cnt.values())}


def progress_line(s):
    a = "基本功能 %d/%d" % (s["coreDone"], s["core"]) if s["core"] else "基本功能 0/0"
    b = "优化 %d/%d" % (s["optDone"], s["opt"]) if s["opt"] else "优化 0/0"
    return "进度：%s · %s（未标 weight 的 %d 格不计入）" % (a, b, s["unmarked"])


def siblings(data, path):
    parent_path = path[:-1]
    if not parent_path:
        return []
    parent = None
    for n, p in nodes(data):
        if p == parent_path:
            parent = n
            break
    out = []
    for c in (parent or {}).get("children") or []:
        d = c.get("data") or {}
        if d.get("text") != path[-1]:
            out.append(d)
    return out


def fmt_node(d):
    bits = []
    if d.get("level"):
        bits.append(d["level"])
    if d.get("weight"):
        bits.append(WEIGHTS.get(d["weight"], d["weight"]))
    bits.append(d.get("state") or "todo")
    return " · ".join(bits)


# ---------- 命令 ----------


def cmd_init(a):
    path = a.file
    if os.path.exists(path) and not a.force:
        die("%s 已存在，不覆盖" % path, hint="要重建加 --force（会丢原来的树）")
    root_text = a.root or a.app
    data = {
        "_protocol": PROTOCOL,
        "_说明": "AI 每做一步只改两处：current 换成正在动的那一格的名字；那一格 state 改成 doing/done。其余不动。",
        "app": a.app,
        "updatedAt": "",
        "current": root_text,
        "root": {"data": {"text": root_text, "level": "项目", "state": "doing"}, "children": []},
    }
    save(path, data)
    log("init", root_text)
    print("✓ 建好了 %s" % path)
    print("  根节点：%s" % root_text)
    print("  下一步：把模块层填进 root.children，或 py -B bin/wm.py add \"%s\" \"前端\" --level 模块层" % root_text)


def cmd_where(a):
    data = load(a.file)
    cur = (data.get("current") or "").strip()
    s = stats(data)
    if not cur:
        print("current 是空的——等价于「AI 还没说自己在哪」。")
        print(progress_line(s))
        return 0
    n, p = pick(data, cur, a.path)
    alln = nodes(data)
    chain = [(nn, pp) for nn, pp in alln if pp == p[:len(pp)]]  # 根→当前 这条链
    depth = len(p)
    d = n.get("data") or {}
    up = p[-2] if depth > 1 else None
    if d.get("level") == "功能层":
        anchor, anchor_lv = cur, "功能层"          # 自己就是锚点，别再往上找
    else:
        anchor, anchor_lv = anchor_of(chain)
    sib = siblings(data, p)
    out = {
        "ok": True, "current": cur, "path": list(p), "depth": depth,
        "level": d.get("level"), "weight": d.get("weight"), "state": d.get("state") or "todo",
        "parent": up, "anchor": anchor, "anchorLevel": anchor_lv,
        "siblings": [{"text": x.get("text"), "state": x.get("state") or "todo", "weight": x.get("weight")} for x in sib],
        "progress": s,
    }
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0
    print("当前：%s" % cur)
    print("路径：%s" % " › ".join(p))
    print("层级：%s（第 %d 层%s）" % (d.get("level") or "未标", depth,
                                "，最深一格" if not (n.get("children") or []) else ""))
    print("权重：%s" % (WEIGHTS.get(d.get("weight"), "未标") if d.get("weight") else "未标"))
    print("状态：%s" % (d.get("state") or "todo"))
    if up:
        print("上一层：%s" % up)
    if anchor == cur:
        print("主线锚点：就是你自己（功能层）—— 再往下细就离开主线了")
    else:
        print("主线锚点：%s（%s）—— 往回拽就退到这一格" % (anchor, anchor_lv))
    if sib:
        print("同层还有：%s" % "、".join("%s[%s]" % (x.get("text"), x.get("state") or "todo") for x in sib))
    print(progress_line(s))
    if d.get("state") != "done" and d.get("weight") == "opt":
        print("提示：你在 20% 那一侧。基本功能还有没做完的话，这一格先记下别耗时间。")
    return 0


def cmd_mark(a):
    data = load(a.file)
    n, p = pick(data, a.node, a.path)
    old = data.get("current") or ""
    if old == a.node:
        print("= 已经在这一格，没改：%s" % a.node)
        return 0
    data["current"] = a.node
    d = n.get("data") or {}
    if d.get("state") != "done" and a.set_doing:
        d["state"] = "doing"
    save(a.file, data)
    log("mark", a.node, old, a.node)
    if a.json:
        print(json.dumps({"ok": True, "current": a.node, "from": old, "path": list(p)}, ensure_ascii=False))
        return 0
    print("✓ 当前位置 → %s" % a.node)
    print("  路径：%s" % " › ".join(p))
    if old:
        print("  原来：%s" % old)
    if d.get("weight") == "opt":
        print("  注意：这一格是 20% 优化。如果你原本要推主线，说明跑偏了，用 mark 退回去。")
    return 0


def cmd_state(a):
    data = load(a.file)
    n, p = pick(data, a.node, a.path)
    d = n.setdefault("data", {})
    old = d.get("state") or "todo"
    d["state"] = a.value
    save(a.file, data)
    log("state", a.node, old, a.value)
    if a.json:
        print(json.dumps({"ok": True, "node": a.node, "from": old, "to": a.value}, ensure_ascii=False))
        return 0
    print("✓ %s：%s → %s" % (a.node, old, a.value))
    left = [x for x in (n.get("children") or []) if (x.get("data") or {}).get("state") != "done"]
    if a.value == "done" and left:
        print("  但它的子节点还有 %d 个没做完：%s" % (len(left), "、".join((x["data"]["text"]) for x in left)))
        print("  父节点标 done 会让图看起来比实际完成度高，建议先把子节点收干净。")
    return 0


def cmd_add(a):
    data = load(a.file)
    pn, pp = pick(data, a.parent, a.path)
    kids = pn.setdefault("children", [])
    if any((c.get("data") or {}).get("text") == a.node for c in kids):
        die("「%s」下已经有同名子节点" % a.parent)
    node = {"data": {"text": a.node}}
    if a.level:
        node["data"]["level"] = a.level
    if a.weight:
        node["data"]["weight"] = a.weight
        node["data"]["tag"] = [{"text": "80%" if a.weight == "core" else "20%"}]
    node["data"]["state"] = a.state
    kids.append(node)
    save(a.file, data)
    log("add", a.node, a.parent, a.parent)
    print("✓ %s › %s（%s）" % (a.parent, a.node, fmt_node(node["data"])))
    return 0


def cmd_next(a):
    data = load(a.file)
    todo = []
    for n, p in nodes(data):
        d = n.get("data") or {}
        if d.get("weight") == "core" and (d.get("state") or "todo") != "done":
            todo.append((len(p), p, d))
    todo.sort(key=lambda x: x[0])
    if not todo:
        print("基本功能没有未完成的格子了。剩下的都是 20% 优化——可以收尾，也可以停。")
        print(progress_line(stats(data)))
        return 0
    if a.json:
        print(json.dumps([{"path": list(p), "state": d.get("state") or "todo"} for _, p, d in todo],
                         ensure_ascii=False, indent=2))
        return 0
    print("还没做完的基本功能（越靠前越该先做）：")
    for dep, p, d in todo[:8]:
        print("  %d 层  %s  [%s]" % (dep, " › ".join(p), d.get("state") or "todo"))
    print(progress_line(stats(data)))
    return 0


def cmd_tree(a):
    data = load(a.file)
    cur = (data.get("current") or "").strip()
    lines = []

    def rec(n, prefix, is_last, is_root):
        d = n.get("data") or {}
        name = d.get("text") or "(无名字)"
        mark = "▶ " if name == cur else ""
        w = d.get("weight")
        wtag = "  「%s」" % ("80%" if w == "core" else "20%") if w else ""
        meta = " · ".join(x for x in [d.get("level"), d.get("state") or "todo"] if x)
        lines.append("%s%s%s%s%s  (%s)" % (prefix, "" if is_root else ("└── " if is_last else "├── "),
                                           mark, name, wtag, meta))
        kids = n.get("children") or []
        for i, c in enumerate(kids):
            rec(c, prefix + ("" if is_root else ("    " if is_last else "│   ")), i == len(kids) - 1, False)

    if data.get("root"):
        rec(data["root"], "", True, True)
    print("\n".join(lines))
    print(progress_line(stats(data)))
    return 0


def cmd_check(a):
    data = load(a.file)
    errs, warns = [], []
    if data.get("_protocol") != PROTOCOL:
        warns.append("_protocol 不是 %s（当前 %r），渲染器仍能读，但别的工具可能不认" % (PROTOCOL, data.get("_protocol")))
    if not data.get("app"):
        errs.append("缺 app（项目名，树根那一格用它）")
    root = data.get("root")
    if not isinstance(root, dict):
        errs.append("缺 root")
    seen = {}
    for n, p in nodes(data):
        d = n.get("data") or {}
        t = (d.get("text") or "").strip()
        where = " › ".join(p) or "(根)"
        if not t:
            errs.append("%s：data.text 为空" % where)
            continue
        if t in seen:
            warns.append("重名：「%s」出现在 %s 和 %s；渲染器按名字定位，重名会指错" % (t, seen[t], where))
        seen[t] = where
        lv = d.get("level")
        if lv and lv not in LEVELS:
            warns.append("%s：level=%r 不在 %s 里" % (where, lv, "/".join(LEVELS)))
        st = d.get("state")
        if st and st not in STATES:
            errs.append("%s：state=%r 只能是 todo/doing/done" % (where, st))
        w = d.get("weight")
        if w and w not in WEIGHTS:
            errs.append("%s：weight=%r 只能是 core/opt" % (where, w))
        if d.get("children") and not isinstance(d["children"], list):
            errs.append("%s：children 必须是数组" % where)
        if not (n.get("children") or []) and not w and lv in ("功能层", "参数层"):
            warns.append("%s：叶子节点没标 weight，不计入进度" % where)
    cur = (data.get("current") or "").strip()
    if not cur:
        warns.append("current 为空：页面上不会亮任何链，等于 AI 没报位置")
    elif cur not in seen:
        errs.append("current=%r 在树里找不到，页面会亮不动" % cur)
    s = stats(data)
    print("检查 %s" % a.file)
    for e in errs:
        print("  ✗ " + e)
    for w in warns:
        print("  ! " + w)
    print("  节点 %d 个 · %s" % (s["total"], progress_line(s).replace("进度：", "")))
    if errs:
        print("结果：有 %d 个错误（会让页面或别的工具读不了）" % len(errs))
        return 1
    print("结果：可以发布" + ("（%d 条提醒，不影响渲染）" % len(warns) if warns else ""))
    return 0


def cmd_serve(a):
    import http.server
    import socketserver

    os.chdir(ROOT)

    class H(http.server.SimpleHTTPRequestHandler):
        extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map,
                              **{".js": "text/javascript", ".mjs": "text/javascript",
                                 ".json": "application/json", ".css": "text/css"})

        def end_headers(self):
            if self.path.split("?")[0].endswith((".json", ".html", ".js")):
                self.send_header("Cache-Control", "no-store, must-revalidate")
            super().end_headers()

        def log_message(self, fmt, *args):
            if a.verbose:
                sys.stderr.write("  %s\n" % (fmt % args))

    socketserver.TCPServer.allow_reuse_address = True
    url = "http://127.0.0.1:%d/" % a.port
    try:
        httpd = socketserver.ThreadingTCPServer((a.host, a.port), H)
    except OSError as e:
        die("端口 %d 起不来：%s" % (a.port, e), hint="换一个端口：--port 8902")
    print("服务已起：%s" % url)
    print("页面：%s   数据：%swork-map.json" % (url, url))
    print("关掉：Ctrl+C")
    if a.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停。")


def cmd_journal(a):
    if not os.path.isfile(JOURNAL):
        print("还没有记录（journal.ndjson 尚未生成）")
        return 0
    with open(JOURNAL, encoding="utf-8") as f:
        rows = [json.loads(x) for x in f if x.strip()]
    for r in rows[-a.n:]:
        print("%s  %-6s %s  %s→%s" % (r.get("ts", ""), r.get("action", ""), r.get("node", ""),
                                     r.get("from", ""), r.get("to", "")))
    return 0


def main():
    _stdout_utf8()
    ap = argparse.ArgumentParser(prog="wm.py", description="AI 工作地图 · 位置协议命令行")
    ap.add_argument("--file", default=DEFAULT_FILE, help="work-map.json 路径（默认包内）")
    sub = ap.add_subparsers(dest="cmd")

    p = sub.add_parser("init", help="新建 work-map.json")
    p.add_argument("--app", default="未命名项目")
    p.add_argument("--root", default=None, help="根节点文字，默认同 --app")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("where", help="AI 现在在哪一格")
    p.add_argument("--path", default=None, help="重名时用路径片段区分")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_where)

    p = sub.add_parser("mark", help="把当前位置挪到某一格")
    p.add_argument("node")
    p.add_argument("--path", default=None)
    p.add_argument("--no-doing", dest="set_doing", action="store_false", help="同时把该格 state 设 doing 之外的行为")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_mark, set_doing=True)

    p = sub.add_parser("state", help="改某一格的完成状态")
    p.add_argument("node")
    p.add_argument("value", choices=STATES)
    p.add_argument("--path", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_state)

    p = sub.add_parser("add", help="往某一格下面挂子节点")
    p.add_argument("parent")
    p.add_argument("node")
    p.add_argument("--path", default=None, help="父节点重名时用路径片段区分")
    p.add_argument("--level", choices=LEVELS)
    p.add_argument("--weight", choices=list(WEIGHTS))
    p.add_argument("--state", choices=STATES, default="todo")
    p.set_defaults(func=cmd_add)

    p = sub.add_parser("next", help="还没做完的基本功能有哪些")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_next)

    p = sub.add_parser("tree", help="用文字把整棵树打出来")
    p.set_defaults(func=cmd_tree)

    p = sub.add_parser("check", help="校验协议")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("serve", help="起本地静态服务看页面")
    p.add_argument("--port", type=int, default=8901)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--open", action="store_true", help="起来后自动开浏览器")
    p.add_argument("--verbose", action="store_true")
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("journal", help="看最近的移动记录")
    p.add_argument("-n", type=int, default=15)
    p.set_defaults(func=cmd_journal)

    a = ap.parse_args()
    if not getattr(a, "func", None):
        ap.print_help()
        return 0
    return a.func(a) or 0


if __name__ == "__main__":
    sys.exit(main())
