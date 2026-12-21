import subprocess, sys, json

sys.stdout.reconfigure(encoding="utf-8")
GH = r"C:\Program Files\GitHub CLI\gh.exe"
REAL = "8bc872edfb0f85191f5907ce2217ce5f20dace51"
BOGUS = "deadbeef00000000000000000000000000000000"

NEW_T = '[.[] | select(.headSha == "%s") | "\\(.status)|\\(.conclusion)"] | .[0] // empty'
OLD_T = '.[] | select(.headSha == "%s") | "\\(.status)|\\(.conclusion)"'


def run(args):
    p = subprocess.run([GH] + args, capture_output=True, text=True, encoding="utf-8")
    return p.returncode, p.stdout, p.stderr.strip()


base = ["run", "list", "--repo", "dcc-mcp/adobepy", "--branch", "main",
        "--workflow", "ci.yml", "--limit", "50", "--json", "headSha,status,conclusion"]

print("=== NEW expression: [.[] | select(...)] | .[0] // empty ===")
for label, sha in (("real head", REAL), ("bogus head", BOGUS)):
    rc, out, err = run(base + ["--jq", NEW_T % sha])
    print(f"  {label:12s} rc={rc} stdout={out!r} stderr={err!r}")

print("=== OLD expression (bare iteration) ===")
for label, sha in (("real head", REAL), ("bogus head", BOGUS)):
    rc, out, err = run(base + ["--jq", OLD_T % sha])
    print(f"  {label:12s} rc={rc} stdout={out!r} stderr={err!r}")

print("=== runs per head on main (does any head repeat?) ===")
rc, out, err = run(base[:-2] + ["--json", "headSha", "--jq",
                                'group_by(.headSha)[] | "\\(length) x \\(.[0].headSha)"'])
counts = sorted((int(l.split(" x ")[0]) for l in out.splitlines() if " x " in l), reverse=True)
print(f"  rc={rc} counts={counts[:5]} distinct_heads={len(counts)}")

print("=== null conclusion interpolation semantics ===")
rc, out, err = run(["api", "repos/dcc-mcp/adobepy/actions/runs?per_page=3&branch=main",
                    "--jq", '.workflow_runs[0] | {status, conclusion, interp: "\\(.status)|\\(.conclusion)"}'])
print(f"  rc={rc} {out.strip()}")
