"""マシン全体の CPU 使用率とメモリ使用量。"""

import ctypes
import re
import subprocess

HOST_CPU_LOAD_INFO = 3
PRESSURE = {"2": "警告", "4": "危険"}


def cpu_ticks():
    """起動からの累計 (user, system, idle, nice)。2 時点の差が使用率になる。"""
    lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
    lib.mach_host_self.restype = ctypes.c_uint
    lib.host_statistics.argtypes = [
        ctypes.c_uint, ctypes.c_int, ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint),
    ]
    ticks = (ctypes.c_uint * 4)()
    count = ctypes.c_uint(4)
    if lib.host_statistics(lib.mach_host_self(), HOST_CPU_LOAD_INFO, ticks, ctypes.byref(count)):
        raise OSError("host_statistics failed")
    return list(ticks)


def cpu_percent(before, after):
    # カウンタは 32 bit で一周する
    user, system, idle, nice = ((a - b) % 2**32 for a, b in zip(after, before))
    total = user + system + idle + nice
    return 100 * (total - idle) / total if total else 0.0


def memory_status():
    """(使用中, 搭載量, スワップ) を KiB で、メモリプレッシャーを文字列で返す。"""
    def output(*args):
        return subprocess.run(args, stdout=subprocess.PIPE, check=True).stdout.decode()

    stat = output("/usr/bin/vm_stat")
    page_kib = int(re.search(r"page size of (\d+)", stat).group(1)) // 1024
    pages = {k: int(v) for k, v in re.findall(r"^(.+?):\s+(\d+)\.$", stat, re.M)}
    # アクティビティモニタの「使用済みメモリ」と同じく、アプリ + 確保済み + 圧縮。
    # キャッシュを含めると空きがほぼ無いように見えてしまう
    used = (pages["Anonymous pages"] - pages["Pages purgeable"]
            + pages["Pages wired down"] + pages["Pages occupied by compressor"])

    total, pressure, swap = output(
        "/usr/sbin/sysctl", "-n", "hw.memsize", "kern.memorystatus_vm_pressure_level", "vm.swapusage",
    ).splitlines()
    swap_mib = float(re.search(r"used = ([\d.]+)M", swap).group(1))
    return used * page_kib, int(total) // 1024, int(swap_mib * 1024), PRESSURE.get(pressure, "正常")
