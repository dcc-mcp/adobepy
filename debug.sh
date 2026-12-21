#!/usr/bin/env bash
set -u
W=/mnt/p/monica/issues/i-01a0e732fe24/agents/a-32ae990e957f/workdir
echo "W exists: $([ -d "$W" ] && echo yes || echo no)"
ls -l "$W"/gate_*.sh 2>&1 | head
echo "--- jq direct test ---"
JQ=$(command -v jq); echo "jq=$JQ"
echo '[{"headSha":"a","status":"completed","conclusion":"success"}]' > /tmp/dbg.json
printf '%s\n' '.[].headSha' > /tmp/expr.txt
"$JQ" -r '.[].headSha' < /tmp/dbg.json 2>&1 | head -3
echo "jq rc=$?"
echo "--- stub trace ---"
STUB=/tmp/dbgstub; rm -rf "$STUB"; mkdir -p "$STUB"
cp "$W/harness.sh" /tmp/harness.sh
sed -n '/^cat > "\$STUB\/gh"/,/^EOS$/p' /tmp/harness.sh | sed '1d;$d' > "$STUB/gh"
chmod +x "$STUB/gh"
head -5 "$STUB/gh"
export GH_LOG=/tmp/dbg.log GH_TOKEN=x GH_REPO=dcc-mcp/adobepy \
  PR_ENTRY="89 b a" CURRENT_SHA=a CREATED_AT=2026-01-01T00:00:00Z \
  RUNS_JSON=/tmp/dbg.json CHECKS_JSON=/tmp/dbg.json MERGED_FLAG=/tmp/dbgm
: > "$GH_LOG"
echo "run list ->" "$("$STUB/gh" run list --branch b --workflow ci.yml --limit 50 --json headSha,status,conclusion --jq '.[].headSha' 2>&1)"
echo "cat log:"; cat "$GH_LOG"
