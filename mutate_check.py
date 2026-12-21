"""Mutation-test the scenario suite: weakening a guard must fail scenarios.

Rebuilds the two head scripts from the PR diff, then applies mutations that
revert the hardening the suite is supposed to protect, and runs the suite.
Also reports the baseline (unmutated) result.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

files = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
by_name = {f["filename"]: f.get("patch") or "" for f in files}

workdir = Path(sys.argv[2]) / "gate-mut"
workdir.mkdir(parents=True, exist_ok=True)
(workdir / "scripts").mkdir(exist_ok=True)


def rebuild(patch: str) -> str:
    out = []
    for line in patch.split("\n"):
        if line.startswith("@@"):
            continue
        if line.startswith("+"):
            out.append(line[1:])
    return "\n".join(out) + "\n"


(workdir / "scripts" / "gate-release-pr.sh").write_text(
    rebuild(by_name["scripts/gate-release-pr.sh"]), encoding="utf-8"
)
test_src = rebuild(by_name["scripts/test-gate-release-pr.sh"])
test_path = workdir / "scripts" / "test-gate-release-pr.sh"
test_path.write_text(test_src, encoding="utf-8")

MUTATIONS = {
    "baseline (no mutation)": None,
    "revert head re-read guard": (
        'if ! current_sha=$(gh pr view "$number" --json headRefOid --jq .headRefOid); then\n'
        '      echo "::error title=Head re-read failed::could not re-read headRefOid for PR #$number"\n'
        "      fail=1; continue\n"
        "    fi",
        'current_sha=$(gh pr view "$number" --json headRefOid --jq .headRefOid)',
    ),
    "drop --match-head-commit from merge": (
        'gh pr merge --auto --squash --match-head-commit "$head_sha" "$number"',
        'gh pr merge --auto --squash "$number"',
    ),
    "revert check-runs guard": (
        r"""if ! raw=$(gh api --paginate "$check_url" --jq '.check_runs[] | "\(.status)|\(.conclusion)"'); then"""
        + "\n"
        + '    echo "::error title=Check query failed::Could not read check runs for $head_sha"\n'
        "    fail=1\n"
        "    continue\n"
        "  fi",
        r"""raw=$(gh api --paginate "$check_url" --jq '.check_runs[] | "\(.status)|\(.conclusion)"')""",
    ),
    "count every run, not the newest": (
        r"""| "\(.status)|\(.conclusion)"] | .[0] // empty'""",
        r"""| "\(.status)|\(.conclusion)"] | .[]'""",
    ),
}

for label, mut in MUTATIONS.items():
    gate = rebuild(by_name["scripts/gate-release-pr.sh"])
    if mut:
        old, new = mut
        if old not in gate:
            print("%-38s -> MUTATION TARGET NOT FOUND" % label)
            continue
        gate = gate.replace(old, new)
    (workdir / "scripts" / "gate-release-pr.sh").write_text(gate, encoding="utf-8")
    print("=== %s ===" % label, flush=True)
    # stdio inherit: the sandbox blocks piped stdio for spawned processes.
    r = subprocess.run(
        ["bash", "scripts/test-gate-release-pr.sh"],
        cwd=str(workdir),
        stdout=subprocess.DEVNULL if False else None,
        stderr=subprocess.STDOUT,
    )
    print("### exit=%d" % r.returncode, flush=True)
