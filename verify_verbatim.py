"""Verify the gate block was moved verbatim from the workflow into the script.

The workflow block was indented 10 spaces inside `run: |`. The script is at
column 0. Dedent the removed lines and diff them against the added script body.
"""
import difflib
import re
import sys
from pathlib import Path

diff_path = Path(sys.argv[1])
lines = diff_path.read_text(encoding="utf-8", errors="replace").splitlines()

sections = {}
current = None
for line in lines:
    if line.startswith("diff --git "):
        current = line[len("diff --git "):].split(" b/")[-1].strip()
        sections.setdefault(current, [])
        continue
    if current is None:
        continue
    sections[current].append(line)

wf = sections.get(".github/workflows/release-please.yml", [])
sc = sections.get("scripts/gate-release-pr.sh", [])
if not wf or not sc:
    print("SECTIONS FOUND: %s" % sorted(sections))
    sys.exit(3)

removed = [l[1:] for l in wf if l.startswith("-") and not l.startswith("---")]
added = [l[1:] for l in sc if l.startswith("+") and not l.startswith("+++")]


def dedent(block):
    return [l[10:] if l.startswith(" " * 10) else l for l in block]


removed_body = dedent(removed)
anchor = 'prs=$(gh pr list --base main --limit 100 --state open --json number,headRefName,headRefOid \\'
try:
    i = added.index(anchor)
except ValueError:
    print("ANCHOR NOT FOUND in added script")
    sys.exit(2)
added_body = added[i:]

print("removed lines (dedented): %d" % len(removed_body))
print("added script body from anchor: %d" % len(added_body))
print("")

diff = list(
    difflib.unified_diff(
        removed_body,
        added_body,
        fromfile="workflow (dedented)",
        tofile="scripts/gate-release-pr.sh",
        lineterm="",
        n=2,
    )
)
if not diff:
    print("VERBATIM: identical")
else:
    print("DIFFERENCES: %d diff lines" % len(diff))
    for l in diff:
        print(l)
