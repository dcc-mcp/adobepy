#!/usr/bin/env bash
# Independent reproduction of the release-gate scenarios.
# Drives the extracted `run:` block of release-please.yml with a stub `gh`.
# The stub's --jq handling is a documented Python emulation of the two gh/gojq
# expression shapes; the semantics were separately validated against real
# gh 2.89.0 + real repo data (match -> "completed|success\n"; no match -> empty
# stdout, rc=0).
set -u

W=/mnt/p/monica/issues/i-01a0e732fe24/agents/a-32ae990e957f/workdir
STUB=/tmp/ghstub
rm -rf "$STUB"; mkdir -p "$STUB"

cat > "$STUB/jqemu.py" <<'PYEOF'
import sys, json, re
expr = sys.argv[1]
first_only = ".[0] // empty" in expr
data = json.load(sys.stdin)
items = data if isinstance(data, list) else data.get("check_runs", [])
m = re.search(r'\.headSha\s*==\s*"([^"]+)"', expr)
rows = []
for it in items:
    if m and it.get("headSha") != m.group(1):
        continue
    st, co = it.get("status"), it.get("conclusion")
    rows.append("%s|%s" % (st if st is not None else "", co if co is not None else ""))
if first_only:
    rows = rows[:1]
for r in rows:
    print(r)
PYEOF

cat > "$STUB/gh" <<'EOS'
#!/usr/bin/env bash
echo "gh $*" >> "$GH_LOG"
sub="$1"; shift
case "$sub" in
  pr)
    op="$1"; shift
    case "$op" in
      list) printf '%s\n' "$PR_ENTRY" ;;
      view)
        shift   # number
        field=""; while [ $# -gt 0 ]; do
          case "$1" in --json) field="$2"; shift 2;; --jq) shift 2;; *) shift;; esac
        done
        case "$field" in
          headRefOid)       if [ "${FAIL_HEADREF:-0}" = "1" ]; then echo "gh: transient API error" >&2; exit 1; fi
                            printf '%s\n' "$CURRENT_SHA" ;;
          autoMergeRequest) printf 'true\n' ;;
          state)            if [ -f "$MERGED_FLAG" ]; then printf 'MERGED\n'; else printf 'OPEN\n'; fi ;;
          createdAt)        printf '%s\n' "$CREATED_AT" ;;
        esac ;;
      merge)
        want=""; has=0
        while [ $# -gt 0 ]; do
          if [ "$1" = "--match-head-commit" ]; then has=1; want="$2"; shift 2; else shift; fi
        done
        effective="$CURRENT_SHA"
        [ -n "${MERGE_TIME_SHA:-}" ] && effective="$MERGE_TIME_SHA"
        if [ "$has" = "1" ] && [ "$want" != "$effective" ]; then
          echo "gh: HEAD mismatch: expected $want but head is $effective" >&2
          exit 1
        fi
        : > "$MERGED_FLAG" ;;
    esac ;;
  run)
    shift   # "list"
    jqexpr=""; while [ $# -gt 0 ]; do
      if [ "$1" = "--jq" ]; then jqexpr="$2"; shift 2; else shift; fi
    done
    python3 "$STUB_DIR/jqemu.py" "$jqexpr" < "$RUNS_JSON" ;;
  api)
    jqexpr=""; while [ $# -gt 0 ]; do
      if [ "$1" = "--jq" ]; then jqexpr="$2"; shift 2; else shift; fi
    done
    python3 "$STUB_DIR/jqemu.py" "$jqexpr" < "$CHECKS_JSON" ;;
  workflow)
    shift   # "run"
    wf="$1"   # gh workflow run <workflow> --ref <ref>
    echo "DISPATCH $wf" >> "$GH_LOG" ;;
esac
EOS
chmod +x "$STUB/gh"

H1=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
H2=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
NOW=$(date -u -d "-1 hour" +%Y-%m-%dT%H:%M:%SZ)

run_case() {
  local gate="$1" runs="$2" checks="$3" current="$4" mtime_sha="$5"
  local d; d=$(mktemp -d)
  echo "$runs"   > "$d/runs.json"
  echo "$checks" > "$d/checks.json"
  export GH_LOG="$d/gh.log" MERGED_FLAG="$d/merged" RUNS_JSON="$d/runs.json" \
         CHECKS_JSON="$d/checks.json" GH_TOKEN=x GH_REPO=dcc-mcp/adobepy \
         STALL_HOURS=6 MERGE_TIMEOUT_SECONDS=5 MERGE_POLL_SECONDS=0 \
         PR_ENTRY="89 release-please--branches--main $H1" CURRENT_SHA="$current" \
         CREATED_AT="$NOW" MERGE_TIME_SHA="$mtime_sha" STUB_DIR="$STUB"
  local out rc
  out=$(PATH="$STUB:/usr/bin:/bin:$PATH" bash "$gate" 2>&1); rc=$?
  local verdict="no_action"
  [ -f "$d/merged" ] && verdict="MERGED"
  grep -q "DISPATCH ci.yml" "$d/gh.log" && verdict="${verdict}+ci_request"
  grep -q "::error" <<<"$out" && verdict="${verdict}+ERROR"
  grep -q "skipping this pass" <<<"$out" && verdict="${verdict}+skip"
  grep -q "CI still running" <<<"$out" && verdict="${verdict}+wait"
  printf '%-36s | rc=%s | %s\n' "$CASE" "$rc" "$verdict"
  rm -rf "$d"
}

GREEN='{"check_runs":[{"status":"completed","conclusion":"success"}]}'
NONE='{"check_runs":[]}'
S1RUNS='[{"headSha":"'$H1'","status":"completed","conclusion":"success"},{"headSha":"'$H1'","status":"completed","conclusion":"cancelled"}]'
S2RUNS='[{"headSha":"'$H1'","status":"completed","conclusion":"cancelled"},{"headSha":"'$H1'","status":"completed","conclusion":"success"}]'
S3RUNS='[{"headSha":"'$H1'","status":"completed","conclusion":"failure"}]'
OKRUNS='[{"headSha":"'$H1'","status":"completed","conclusion":"success"}]'
OTHER='[{"headSha":"'$H2'","status":"completed","conclusion":"success"}]'
S7RUNS='[{"headSha":"'$H2'","status":"completed","conclusion":"failure"},{"headSha":"'$H1'","status":"completed","conclusion":"success"}]'
PEND='[{"headSha":"'$H1'","status":"in_progress","conclusion":null}]'

for gate in gate_base.sh gate_head.sh; do
  echo "================ $gate ================"
  CASE="1 newest=success older=cancelled"; run_case "$W/$gate" "$S1RUNS" "$GREEN" "$H1" ""
  CASE="2 newest=cancelled older=success"; run_case "$W/$gate" "$S2RUNS" "$GREEN" "$H1" ""
  CASE="3 newest=failed";                  run_case "$W/$gate" "$S3RUNS" "$GREEN" "$H1" ""
  CASE="4 head moved before re-read";      run_case "$W/$gate" "$OKRUNS" "$GREEN" "$H2" ""
  CASE="4b moved after re-read";           run_case "$W/$gate" "$OKRUNS" "$GREEN" "$H1" "$H2"
  CASE="5 unchanged single success";       run_case "$W/$gate" "$OKRUNS" "$GREEN" "$H1" ""
  CASE="6 no run for head, no checks";     run_case "$W/$gate" "$OTHER"  "$NONE"  "$H1" ""
  CASE="6b no run for head, checks green"; run_case "$W/$gate" "$OTHER"  "$GREEN" "$H1" ""
  CASE="7 other-head fail, own success";   run_case "$W/$gate" "$S7RUNS" "$GREEN" "$H1" ""
  CASE="8 run in progress";                run_case "$W/$gate" "$PEND"   "$GREEN" "$H1" ""
  CASE="9 headRefOid read fails";          FAIL_HEADREF=1 run_case "$W/$gate" "$OKRUNS" "$GREEN" "$H1" ""
done
echo "================ scenario 9 stdout (head version) ================"
CASE="9 detail"; FAIL_HEADREF=1 run_case "$W/gate_head.sh" "$OKRUNS" "$GREEN" "$H1" ""
d=$(mktemp -d)
echo "$OKRUNS" > "$d/runs.json"; echo "$GREEN" > "$d/checks.json"
export GH_LOG="$d/gh.log" MERGED_FLAG="$d/merged" RUNS_JSON="$d/runs.json" CHECKS_JSON="$d/checks.json" \
  GH_TOKEN=x GH_REPO=dcc-mcp/adobepy STALL_HOURS=6 MERGE_TIMEOUT_SECONDS=5 MERGE_POLL_SECONDS=0 \
  PR_ENTRY="89 release-please--branches--main $H1" CURRENT_SHA="$H1" CREATED_AT="$NOW" \
  MERGE_TIME_SHA="" STUB_DIR="$STUB" FAIL_HEADREF=1
PATH="$STUB:/usr/bin:/bin:$PATH" bash "$W/gate_head.sh" 2>&1 | sed 's/^/    /'
echo "    [rc=${PIPESTATUS[0]}]"
