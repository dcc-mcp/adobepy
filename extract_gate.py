import sys, io, re
sys.stdout.reconfigure(encoding="utf-8")

base = r"P:\monica\issues\i-01a0e732fe24\agents\a-32ae990e957f\workdir"

def extract(src, dst):
    lines = open(src, encoding="utf-8").read().split("\n")
    anchor = "set -euo pipefail"
    start = None
    for i, ln in enumerate(lines):
        if ln.strip() == anchor:
            start = i
            break
    if start is None:
        raise SystemExit(f"anchor not found in {src}")
    end = None
    for j in range(start, len(lines)):
        s = lines[j]
        if s.strip() and not s.startswith(" " * 10):
            end = j
            break
    if end is None:
        end = len(lines)
    body = lines[start:end]
    while body and body[-1].strip() == "":
        body.pop()
    indents = [len(b) - len(b.lstrip(" ")) for b in body if b.strip()]
    cut = min(indents)
    out = "\n".join((b[cut:] if b.strip() else "") for b in body)
    open(dst, "w", encoding="utf-8", newline="\n").write(out + "\n")
    print(f"{dst}: {len(body)} lines, dedented by {cut}")

extract(base + r"\rp_base.yml", base + r"\gate_base.sh")
extract(base + r"\rp_head.yml", base + r"\gate_head.sh")
