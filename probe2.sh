#!/usr/bin/env bash
set -u
echo "--- which -a jq ---"; which -a jq 2>&1
echo "--- python3 ---"; command -v python3 || command -v python || echo NO_PY
echo "--- look for gh ---"
for p in "/mnt/c/Program Files/GitHub CLI/gh.exe" "/mnt/c/Program Files (x86)/GitHub CLI/gh.exe" "/mnt/c/Users/hallong/scoop/shims/gh.exe" "/mnt/c/Users/hallong/AppData/Local/Programs/GitHub CLI/gh.exe"; do
  [ -f "$p" ] && echo "FOUND $p"
done
ls /mnt/c/Users/hallong/.local/bin/ 2>&1 | head -20
echo "--- vx? ---"; command -v vx || echo NO_VX
ls -l /mnt/c/Users/hallong/.local/bin/jq 2>&1
head -8 /mnt/c/Users/hallong/.local/bin/jq 2>&1
