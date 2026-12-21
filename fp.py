import subprocess, sys, json, hashlib
sys.stdout.reconfigure(encoding="utf-8")
GH = r"C:\Program Files\GitHub CLI\gh.exe"
REPO, PR = "dcc-mcp/adobepy", "89"


def gh(args):
    return subprocess.run([GH] + args, capture_output=True, text=True,
                          encoding="utf-8", check=True).stdout


files = json.loads(gh(["api", f"repos/{REPO}/pulls/{PR}/files", "--paginate"]))

# pulls/{n}/files, line-level sort, drop empty fragments, trailing newline
parts = [f["filename"] + "\t" + (f.get("patch") or "") for f in files]
parts = sorted(p for p in parts if p.strip())
line_fp = hashlib.sha256(("\n".join(parts) + "\n").encode("utf-8")).hexdigest()

# entry-level join variant (no trailing newline) -- for cross-checking only
entry_fp = hashlib.sha256("\n".join(parts).encode("utf-8")).hexdigest()

meta = json.loads(gh(["api", f"repos/{REPO}/pulls/{PR}",
                      "--jq", "{head:.head.sha, base:.base.sha}"]))
print("files          :", len(files))
print("additions/dels :", sum(f["additions"] for f in files), "/",
      sum(f["deletions"] for f in files))
print("filename       :", files[0]["filename"])
print("headRefOid     :", meta["head"])
print("baseRefOid     :", meta["base"])
print("fp_line        :", line_fp)
print("fp_entry       :", entry_fp)
