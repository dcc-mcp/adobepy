import json, sys, io
sys.stdout.reconfigure(encoding="utf-8")
d = json.load(open(r"P:\monica\issues\i-01a0e732fe24\agents\a-32ae990e957f\workdir\ctx89.json", encoding="utf-8"))
print("TOP KEYS:", list(d.keys()))
cs = d.get("comments") or d.get("review_comments") or []
if isinstance(cs, dict):
    print("comments is dict, keys:", list(cs.keys()))
    cs = cs.get("items") or []
for c in cs:
    if not isinstance(c, dict):
        continue
    print("-" * 70)
    for k in ("author", "login", "type", "kind", "created_at", "commit_id", "original_commit_id",
              "resolved", "stale_vs_head", "outdated", "path", "line", "url", "source"):
        if k in c:
            print(f"  {k} = {c[k]}")
    body = (c.get("body") or "").strip()
    print("  body:")
    for ln in body.splitlines():
        print("   |", ln)
