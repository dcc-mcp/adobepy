#!/usr/bin/env bash
set -u
GH="/mnt/c/Program Files/GitHub CLI/gh.exe"
"$GH" --version | head -1

REAL=8bc872edfb0f85191f5907ce2217ce5f20dace51
BOGUS=deadbeef00000000000000000000000000000000

echo
echo "=== NEW expression (array + .[0] // empty) ==="
for sha in $REAL $BOGUS; do
  out=$("$GH" run list --repo dcc-mcp/adobepy --branch main --workflow ci.yml --limit 50 \
        --json headSha,status,conclusion \
        --jq "[.[] | select(.headSha == \"$sha\") | \"\\(.status)|\\(.conclusion)\"] | .[0] // empty" 2>&1)
  rc=$?
  printf 'sha=%.12s rc=%d out=<%s>\n' "$sha" "$rc" "$out"
done

echo
echo "=== OLD expression (bare iteration) for the real head ==="
out=$("$GH" run list --repo dcc-mcp/adobepy --branch main --workflow ci.yml --limit 50 \
      --json headSha,status,conclusion \
      --jq ".[] | select(.headSha == \"$REAL\") | \"\\(.status)|\\(.conclusion)\"" 2>&1)
printf 'rc=%d out=<%s>\n' "$?" "$out"

echo
echo "=== multi-run head: does a head appear twice? count runs per head ==="
"$GH" run list --repo dcc-mcp/adobepy --branch main --workflow ci.yml --limit 50 \
    --json headSha --jq 'group_by(.headSha)[] | "\(length) x \(.[0].headSha)"' 2>&1 | sort -rn | head -5

echo
echo "=== null conclusion interpolation (jq semantics) ==="
"$GH" api "repos/dcc-mcp/adobepy/actions/runs?per_page=2&branch=main" \
    --jq '.workflow_runs[0] | {status, conclusion, interp: "\(.status)|\(.conclusion)"}' 2>&1
