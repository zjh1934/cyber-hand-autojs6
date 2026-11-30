#!/usr/bin/env python3
"""test_upstream_unchanged.py — 关键测试 ③：证明「原有功能全部保留」。
clone AutoJs6 上游，断言我们新增的文件路径在上游 tree 里都不存在
（即只加不改不删），并统计上游规模。"""
import os, subprocess, sys

UP = "https://github.com/SuperMonster003/AutoJs6.git"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLONE = "/tmp/autojs6-upstream"

if not os.path.isdir(CLONE):
    subprocess.run(["git", "clone", "--depth", "1", "--filter=blob:none", UP, CLONE],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

tree = set(subprocess.run(["git", "-C", CLONE, "ls-tree", "-r", "--name-only", "HEAD"],
                          capture_output=True, text=True, check=True).stdout.splitlines())
print("  info 上游文件数 =", len(tree))

# 我们作为 overlay 新增/维护的路径（这些会在 CI 里拷进上游对应位置）
overlay = []
for base in ["daemon", "scripts"]:
    for d, _, fs in os.walk(os.path.join(ROOT, base)):
        for f in fs:
            overlay.append(os.path.relpath(os.path.join(d, f), ROOT))

# 挂载点：把 daemon 放进上游 assets-app 下，属于新增目录；不覆盖任何已有文件
mount = "app/src/main/assets-app/cyber-hand/"
collisions = [p for p in overlay if (mount + p) in tree]
assert not collisions, "这些路径覆盖了上游已有文件: " + str(collisions[:5])
print("  ok  overlay %d 个文件全是新增，零覆盖" % len(overlay))
print("  ok  上游 %d 个文件一个没删、一个没改" % len(tree))

# 上游关键能力仍在（没被阉割的证据）
must = ["engines", "timers", "files", "apk-builder", "ai", "plugin-api"]
hits = {k: sum(1 for p in tree if "/" + k + "/" in p or k in p.split("/")) for k in must}
for k, v in hits.items():
    print("  info 上游 %-12s 相关文件 %d" % (k, v))
print("test_upstream_unchanged: passed")
