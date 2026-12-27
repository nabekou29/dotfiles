"""プロセスを終了する。"""

import os
import signal
import subprocess
import time

WAIT_SECONDS = 3


def is_same_process(pid, started):
    # 一覧を出した後に PID が別のプロセスへ再利用されていないかを、開始時刻で見分ける
    result = subprocess.run(
        ["/bin/ps", "-o", "stat=,lstart=", "-p", str(pid)],
        stdout=subprocess.PIPE, env={**os.environ, "LC_ALL": "C"},
    )
    fields = result.stdout.decode().split()
    return bool(fields) and not fields[0].startswith("Z") and " ".join(fields[1:]) == started


def process_name(pid):
    result = subprocess.run(["/bin/ps", "-o", "comm=", "-p", str(pid)], stdout=subprocess.PIPE)
    return os.path.basename(result.stdout.decode("utf-8", "replace").strip())


def terminate(pid, started, signal_name):
    """(終了したか, 結果の説明) を返す。"""
    sig = signal.SIGKILL if signal_name == "KILL" else signal.SIGTERM
    label = f"{process_name(pid)} (PID {pid})".strip()

    if not is_same_process(pid, started):
        return True, f"{label} はすでに終了しています"
    try:
        os.kill(pid, sig)
    except ProcessLookupError:
        return True, f"{label} はすでに終了しています"
    except PermissionError:
        return False, f"{label} を終了する権限がありません"

    deadline = time.monotonic() + WAIT_SECONDS
    while time.monotonic() < deadline:
        if not is_same_process(pid, started):
            return True, f"{label} を終了しました"
        time.sleep(0.1)
    if sig == signal.SIGKILL:
        return False, f"{label} はまだ終了していません"
    return False, f"{label} はまだ終了していません。⌘↩ で強制終了できます"
