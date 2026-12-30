#!/usr/bin/env python3
"""Classify repository changes for CI scoping.

Classifies a change set into one of:
  - ``docs``: documentation / license / metadata-only edits
  - ``portable``: platform-independent Python SDK, contracts, or IR checks
  - ``bridge``: UXP/CEP bridge sources, build scripts, or protocol mock tests
  - ``full``: packaging, native Rust/PyOxidizer code, dependencies, toolchains,
    workflows, release scripts, or any unrecognized path (fail-closed)

Only Python standard library modules are used so this script runs cleanly in
lightweight CI jobs and on Python 3.7+.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import subprocess
import sys
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

SCOPE_ORDER = {
    "docs": 0,
    "portable": 1,
    "bridge": 2,
    "package": 3,
    "full": 3,
}

DOCS_PATTERNS = (
    "docs/*",
    "docs/**/*",
    "*.md",
    "LICENSE-*",
    ".gitignore",
)

PORTABLE_PATTERNS = (
    "docs/distribution-contract.md",
    "python/adobe/*",
    "python/adobe/**/*",
    "python/tests/*",
    "python/tests/**/*",
    "contracts/*",
    "contracts/**/*",
    "generators/*",
    "generators/**/*",
    "scripts/check_architecture.py",
    "scripts/check_generated_facade_contracts.py",
    "scripts/check_generated_stubs.py",
    "scripts/check_protocol_contract.py",
    "scripts/replay_fixtures.py",
    "scripts/report_api_coverage.py",
    "scripts/run_python_tests.py",
    "scripts/validate_api_sources.py",
)

BRIDGE_PATTERNS = (
    "bridges/*",
    "bridges/**/*",
    "scripts/build-cep.js",
    "scripts/build-uxp.js",
    "scripts/check-bridge-capabilities.js",
    "scripts/test-bridge-status.js",
    "scripts/test-cep.js",
    "scripts/test-premiere-*.js",
    "scripts/test-uxp-bridge.js",
    "scripts/test-uxpdt.js",
    "scripts/uxpdt.js",
)

FULL_PATTERNS = (
    ".github/*",
    ".github/**/*",
    "crates/*",
    "crates/**/*",
    "pyadobe/*",
    "pyadobe/**/*",
    "packaging/*",
    "packaging/**/*",
    "Cargo.toml",
    "Cargo.lock",
    "pyproject.toml",
    "package.json",
    "package-lock.json",
    "justfile",
    "vx.toml",
    "vx.lock",
    "scripts/check-release-versions.js",
    "scripts/check_native_abi3_config.py",
    "scripts/check_package_checksum.py",
    "scripts/check_package_doctor.py",
    "scripts/check_wheel_bridges.py",
    "scripts/check_wheel_compat.py",
    "scripts/gate-release-pr.sh",
    "scripts/live_photoshop_smoke.py",
    "scripts/package-release.ps1",
    "scripts/package-release.sh",
    "scripts/smoke_install.ps1",
    "scripts/smoke_install.sh",
    "scripts/smoke_wheel_install.py",
    "scripts/stage_wheel_bridges.py",
    "scripts/test-gate-release-pr.sh",
    "scripts/test_classify_ci_scope.py",
    "scripts/test_package_smoke.py",
    "scripts/classify_ci_scope.py",
)

RELEASE_BRANCH_PREFIX = "release-please--branches--main"


def _normalize(path: str) -> str:
    norm = path.strip().replace("\\", "/")
    while norm.startswith("./") or norm.startswith("/"):
        if norm.startswith("./"):
            norm = norm[2:]
        else:
            norm = norm[1:]
    return norm


def _matches_any(path: str, patterns: Sequence[str]) -> bool:
    for pattern in patterns:
        if fnmatch.fnmatch(path, pattern):
            return True
    return False


def classify_path(path: str) -> str:
    """Return the minimum scope required for a single repository path."""
    norm = _normalize(path)
    if not norm:
        return "full"
    # Fail closed for anything explicitly sensitive or unrecognized.
    if _matches_any(norm, FULL_PATTERNS):
        return "full"
    if _matches_any(norm, BRIDGE_PATTERNS):
        return "bridge"
    if _matches_any(norm, PORTABLE_PATTERNS):
        return "portable"
    if _matches_any(norm, DOCS_PATTERNS):
        return "docs"
    return "full"


def classify_files(paths: Iterable[str]) -> Tuple[str, str]:
    """Classify a list of changed paths. Returns (scope, reason)."""
    cleaned = [_normalize(p) for p in paths if _normalize(p)]
    if not cleaned:
        return "full", "no changed files provided (fail-closed)"

    highest = "docs"
    trigger_path = cleaned[0]
    for path in cleaned:
        scope = classify_path(path)
        if SCOPE_ORDER[scope] > SCOPE_ORDER[highest]:
            highest = scope
            trigger_path = path
        if highest == "full":
            break
    if highest == "full":
        return "full", "path requires full validation: {}".format(trigger_path)
    return highest, "highest classified path ({}): {}".format(highest, trigger_path)


def _bool_str(value: bool) -> str:
    return "true" if value else "false"


def _has_label(labels: Sequence[str], target: str) -> bool:
    lowered = target.lower()
    return any(label.strip().lower() == lowered for label in labels if label.strip())


def compute_decision(
    event_name: str,
    branch: str = "",
    labels: Optional[Sequence[str]] = None,
    requested_scope: str = "auto",
    include_macos: bool = False,
    changed_files: Optional[Sequence[str]] = None,
) -> Dict[str, str]:
    """Compute CI job flags for an event/path combination."""
    event = (event_name or "").strip()
    ref_name = (branch or "").strip()
    label_list = list(labels or [])
    req_scope = (requested_scope or "auto").strip().lower()
    is_main_branch = ref_name == "main"
    is_release_branch = ref_name.startswith(RELEASE_BRANCH_PREFIX)
    has_ci_macos = _has_label(label_list, "ci:macos")

    if event == "push":
        scope = "full"
        reason = "push event runs full validation"
    elif is_release_branch:
        scope = "full"
        reason = "release-please branch requires full validation"
    elif is_main_branch and event == "workflow_dispatch":
        scope = "full"
        reason = "main branch manual dispatch requires full validation"
    elif req_scope not in ("auto", "full", "docs", "portable", "bridge", "package"):
        scope = "full"
        reason = "unknown requested scope {!r} (fail-closed)".format(req_scope)
    elif req_scope != "auto":
        if req_scope == "package":
            scope = "full"
            reason = "explicit manual scope: package (maps to full package validation)"
        else:
            scope = req_scope
            reason = "explicit manual scope: {}".format(req_scope)
    elif event == "pull_request":
        scope, reason = classify_files(changed_files or [])
    elif event == "workflow_dispatch":
        scope, reason = classify_files(changed_files or [])
    else:
        scope = "full"
        reason = "unknown event {!r} (fail-closed)".format(event)

    run_quick = scope in ("portable", "bridge", "full")
    run_bridges = scope in ("bridge", "full")
    run_release_parity = scope in ("bridge", "full")
    run_package = scope == "full"

    if is_release_branch or (is_main_branch and event == "workflow_dispatch") or event == "push":
        run_macos = run_quick
        run_package_macos = run_package
    elif event == "pull_request":
        run_macos = bool(include_macos or has_ci_macos) and scope in ("portable", "bridge", "full")
        run_package_macos = bool(include_macos or has_ci_macos) and run_package
    elif event == "workflow_dispatch" and req_scope in ("docs", "portable", "bridge"):
        run_macos = bool(include_macos) and scope in ("portable", "bridge")
        run_package_macos = False
    elif req_scope in ("full", "package"):
        run_macos = run_quick
        run_package_macos = run_package
    else:
        run_macos = bool(include_macos or has_ci_macos) and run_quick
        run_package_macos = bool(include_macos or has_ci_macos) and run_package

    quick_os = ["ubuntu-latest", "windows-latest"]
    if run_macos:
        quick_os.append("macos-26")

    return {
        "scope": scope,
        "reason": reason,
        "run_quality": "true",
        "run_quick": _bool_str(run_quick),
        "run_bridges": _bool_str(run_bridges),
        "run_release_parity": _bool_str(run_release_parity),
        "run_package_windows": _bool_str(run_package),
        "run_package_linux": _bool_str(run_package),
        "run_macos": _bool_str(run_macos),
        "run_package_macos": _bool_str(run_package_macos),
        "quick_os_matrix": json.dumps(quick_os, separators=(",", ":")),
    }


def _git_changed_files(base_sha: str, head_sha: str) -> Optional[List[str]]:
    if not base_sha or not head_sha:
        return None
    if set(base_sha) == {"0"}:
        return None
    try:
        proc = subprocess.run(
            ["git", "diff", "--name-only", "--no-renames", base_sha, head_sha],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            universal_newlines=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def _parse_bool(value: str) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes", "on")


def _write_github_output(path: str, data: Dict[str, str]) -> None:
    with open(path, "a", encoding="utf-8") as handle:
        for key, value in data.items():
            if "\n" in value:
                raise ValueError("multiline output not supported for {}".format(key))
            handle.write("{}={}\n".format(key, value))


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Classify changed files for CI scoping.")
    parser.add_argument("--event-name", default=os.environ.get("GITHUB_EVENT_NAME", ""))
    parser.add_argument("--branch", default=os.environ.get("GITHUB_HEAD_REF") or os.environ.get("GITHUB_REF_NAME", ""))
    parser.add_argument("--labels", default="", help="Comma-separated PR labels.")
    parser.add_argument("--requested-scope", default="auto")
    parser.add_argument("--include-macos", default="false")
    parser.add_argument("--base-sha", default="")
    parser.add_argument("--head-sha", default="")
    parser.add_argument("--changed-files", default="", help="Comma- or newline-separated paths.")
    parser.add_argument("--github-output", default=os.environ.get("GITHUB_OUTPUT", ""))
    parser.add_argument("--json", action="store_true", help="Print decision as JSON.")
    args = parser.parse_args(argv)

    labels = [item.strip() for item in args.labels.split(",") if item.strip()]
    changed: Optional[List[str]]
    if args.changed_files.strip():
        raw = args.changed_files.replace(",", "\n")
        changed = [line.strip() for line in raw.splitlines() if line.strip()]
    elif args.base_sha or args.head_sha:
        changed = _git_changed_files(args.base_sha, args.head_sha)
    else:
        changed = None

    decision = compute_decision(
        event_name=args.event_name,
        branch=args.branch,
        labels=labels,
        requested_scope=args.requested_scope,
        include_macos=_parse_bool(args.include_macos),
        changed_files=changed,
    )

    if args.github_output:
        _write_github_output(args.github_output, decision)

    if args.json:
        print(json.dumps(decision, indent=2, sort_keys=True))
    else:
        for key in (
            "scope",
            "reason",
            "run_quality",
            "run_quick",
            "run_bridges",
            "run_release_parity",
            "run_package_windows",
            "run_package_linux",
            "run_macos",
            "run_package_macos",
            "quick_os_matrix",
        ):
            print("{}={}".format(key, decision[key]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
