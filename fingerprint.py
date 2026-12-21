"""Compute the canonical compare-lines-final-lf diff fingerprint.

Recipe (PIP-3817 / ack_fingerprint_contract):
  entries = filename + TAB + patch per changed file (compare / PR-files API)
  join with LF; split into LINES; LC_ALL=C sort the lines;
  add ONE trailing LF; sha256 (64-hex).
"""
import hashlib
import json
import sys
from pathlib import Path

files = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))

entries = ["%s\t%s" % (f["filename"], f.get("patch") or "") for f in files]
text = "\n".join(entries)
lines = text.split("\n")
# LC_ALL=C sorts by byte value; emulate with a UTF-8 byte key.
lines.sort(key=lambda s: s.encode("utf-8"))
canonical = "".join(l + "\n" for l in lines)
print("files: %d" % len(files))
print("sha256: %s" % hashlib.sha256(canonical.encode("utf-8")).hexdigest())
