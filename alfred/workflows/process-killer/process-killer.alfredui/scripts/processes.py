"""自分のプロセスを集めて検索する。

クエリの書き方:
  :3000   待ち受けポートだけを検索
  3000    待ち受けポート・PID・名前・コマンドラインを検索
  node    名前とコマンドラインを検索 (空白区切りは AND)
"""

import os
import re
import subprocess

# 終了するとログインセッションごと落ちる
PROTECTED = {"loginwindow", "WindowServer", "launchd"}
MAX_ITEMS = 100


def run(*args):
    env = {**os.environ, "LC_ALL": "C"}
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env)
    return result.stdout.decode("utf-8", "replace")


def listening_ports():
    ports, pid = {}, None
    for line in run("/usr/sbin/lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn").splitlines():
        if line.startswith("p"):
            pid = int(line[1:])
        elif line.startswith("n"):
            port = line.rsplit(":", 1)[-1]
            if port.isdigit():
                ports.setdefault(pid, set()).add(int(port))
    return ports


def processes():
    # comm と args はどちらも空白を含みうるので、行末の列になるよう分けて取る
    commands = {}
    for line in run("/bin/ps", "-xww", "-o", "pid=,args=").splitlines():
        pid, _, args = line.strip().partition(" ")
        commands[int(pid)] = args.strip()

    ports = listening_ports()
    ignored = {os.getpid(), os.getppid()}
    result = []
    for line in run("/bin/ps", "-xww", "-o", "pid=,ppid=,pcpu=,rss=,lstart=,comm=").splitlines():
        # lstart は "Sun Dec 27 10:00:00 2026" の 5 語
        fields = line.split(None, 9)
        if len(fields) < 10:
            continue
        pid, ppid = int(fields[0]), int(fields[1])
        path = fields[9].strip()
        name = os.path.basename(path)
        if pid in ignored or ppid == os.getpid() or name in PROTECTED:
            continue
        result.append({
            "pid": pid,
            "cpu": float(fields[2]),
            "rss": int(fields[3]),
            "started": " ".join(fields[4:9]),
            "path": path,
            "name": name,
            "command": commands.get(pid, path),
            "ports": sorted(ports.get(pid, ())),
        })
    return result


def rank(process, query):
    """小さいほど上位。一致しなければ None。"""
    ports = [str(p) for p in process["ports"]]
    if query.startswith(":"):
        number = query[1:]
        if number in ports:
            return 0
        return 1 if any(p.startswith(number) for p in ports) else None

    if query.isdigit():
        if query in ports:
            return 0
        if query == str(process["pid"]):
            return 1
        if any(p.startswith(query) for p in ports):
            return 2

    words = query.lower().split()
    name, command = process["name"].lower(), process["command"].lower()
    if all(w in name for w in words):
        return 3 if name.startswith(words[0]) else 4
    if all(w in name or w in command for w in words):
        return 5
    return None


def memory(kib):
    mib = kib / 1024
    return f"{mib / 1024:.1f} GB" if mib >= 1024 else f"{mib:.0f} MB"


def short_command(process):
    """実行ファイルのパスで表示幅を使い切らないよう、先頭をファイル名だけにする。"""
    path, command = process["path"], process["command"]
    if command.startswith(path):
        return process["name"] + command[len(path):]
    return command


def uid(process):
    # PID は再利用されるので、開始時刻と組にして見分ける
    return f"{process['pid']}-{process['started']}"


def icon_path(process):
    app = re.match(r"(/.*?\.app)/", process["path"])
    return app.group(1) if app else process["path"]


def search(query, sort):
    query = query.strip()
    key = "rss" if sort == "memory" else "cpu"
    found = []
    for process in processes():
        order = rank(process, query) if query else 0
        if order is not None:
            found.append((order, -process[key], process["pid"], process))
    found.sort(key=lambda entry: entry[:3])
    return [entry[3] for entry in found[:MAX_ITEMS]]
