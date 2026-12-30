#!/usr/bin/env python3
"""Fixture matrix tests for scripts/classify_ci_scope.py."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import classify_ci_scope as classifier  # noqa: E402


class TestClassifyCiScope(unittest.TestCase):
    def test_docs_only_pr(self) -> None:
        result = classifier.compute_decision(
            event_name="pull_request",
            branch="docs/readme-update",
            changed_files=["README.md", "docs/architecture.md"],
        )
        self.assertEqual(result["scope"], "docs")
        self.assertEqual(result["run_quality"], "true")
        self.assertEqual(result["run_quick"], "false")
        self.assertEqual(result["run_bridges"], "false")
        self.assertEqual(result["run_release_parity"], "false")
        self.assertEqual(result["run_package_windows"], "false")
        self.assertEqual(result["run_package_linux"], "false")
        self.assertEqual(result["run_macos"], "false")
        self.assertEqual(result["run_package_macos"], "false")

    def test_portable_contract_pr_without_macos_label(self) -> None:
        result = classifier.compute_decision(
            event_name="pull_request",
            branch="fix/protocol-check",
            changed_files=["python/adobe/photoshop.py", "contracts/protocol.json"],
        )
        self.assertEqual(result["scope"], "portable")
        self.assertEqual(result["run_quick"], "true")
        self.assertEqual(result["run_bridges"], "false")
        self.assertEqual(result["run_release_parity"], "false")
        self.assertEqual(result["run_package_windows"], "false")
        self.assertEqual(result["run_macos"], "false")
        self.assertEqual(json.loads(result["quick_os_matrix"]), ["ubuntu-latest", "windows-latest"])

    def test_portable_contract_pr_with_macos_label(self) -> None:
        result = classifier.compute_decision(
            event_name="pull_request",
            branch="fix/protocol-check",
            labels=["ci:macos"],
            changed_files=["python/tests/test_photoshop.py"],
        )
        self.assertEqual(result["scope"], "portable")
        self.assertEqual(result["run_quick"], "true")
        self.assertEqual(result["run_macos"], "true")
        self.assertEqual(result["run_package_macos"], "false")
        self.assertEqual(
            json.loads(result["quick_os_matrix"]),
            ["ubuntu-latest", "windows-latest", "macos-26"],
        )

    def test_bridge_pr(self) -> None:
        result = classifier.compute_decision(
            event_name="pull_request",
            branch="feat/premiere-bridge",
            changed_files=["bridges/uxp/premiere/index.ts", "scripts/test-uxp-bridge.js"],
        )
        self.assertEqual(result["scope"], "bridge")
        self.assertEqual(result["run_quick"], "true")
        self.assertEqual(result["run_bridges"], "true")
        self.assertEqual(result["run_release_parity"], "false")
        self.assertEqual(result["run_package_windows"], "false")
        self.assertEqual(result["run_macos"], "false")

    def test_native_and_workflow_changes_fail_closed(self) -> None:
        for path in (
            "crates/adobepy-broker/src/lib.rs",
            "pyadobe/pyoxidizer.bzl",
            ".github/workflows/ci.yml",
            "Cargo.lock",
            "package.json",
            "scripts/package-release.sh",
            "unknown/new_surface.xyz",
        ):
            with self.subTest(path=path):
                result = classifier.compute_decision(
                    event_name="pull_request",
                    branch="feat/change",
                    changed_files=[path],
                )
                self.assertEqual(result["scope"], "full")
                self.assertEqual(result["run_release_parity"], "true")
                self.assertEqual(result["run_package_windows"], "true")
                self.assertEqual(result["run_package_linux"], "true")
                # PR without ci:macos label still skips macOS lanes.
                self.assertEqual(result["run_macos"], "false")
                self.assertEqual(result["run_package_macos"], "false")

    def test_empty_changed_files_fails_closed(self) -> None:
        result = classifier.compute_decision(
            event_name="pull_request",
            branch="feat/unknown",
            changed_files=[],
        )
        self.assertEqual(result["scope"], "full")
        self.assertEqual(result["run_package_windows"], "true")

    def test_push_to_main_runs_full_including_macos(self) -> None:
        result = classifier.compute_decision(
            event_name="push",
            branch="main",
            changed_files=["README.md"],
        )
        self.assertEqual(result["scope"], "full")
        self.assertEqual(result["run_macos"], "true")
        self.assertEqual(result["run_package_macos"], "true")

    def test_release_please_branch_auto_dispatch_runs_full_including_macos(self) -> None:
        result = classifier.compute_decision(
            event_name="workflow_dispatch",
            branch="release-please--branches--main--components--adobepy",
            requested_scope="auto",
        )
        self.assertEqual(result["scope"], "full")
        self.assertEqual(result["run_macos"], "true")
        self.assertEqual(result["run_package_macos"], "true")
        self.assertEqual(
            json.loads(result["quick_os_matrix"]),
            ["ubuntu-latest", "windows-latest", "macos-26"],
        )

    def test_main_branch_auto_dispatch_runs_full_including_macos(self) -> None:
        for changed in (None, ["README.md"]):
            with self.subTest(changed=changed):
                result = classifier.compute_decision(
                    event_name="workflow_dispatch",
                    branch="main",
                    requested_scope="auto",
                    changed_files=changed,
                )
                self.assertEqual(result["scope"], "full")
                self.assertEqual(result["run_macos"], "true")
                self.assertEqual(result["run_package_macos"], "true")
                self.assertEqual(
                    json.loads(result["quick_os_matrix"]),
                    ["ubuntu-latest", "windows-latest", "macos-26"],
                )

    def test_normalize_preserves_leading_dots(self) -> None:
        self.assertEqual(classifier._normalize("./.github/README.md"), ".github/README.md")
        self.assertEqual(classifier._normalize("///./.gitignore"), ".gitignore")
        self.assertEqual(classifier._normalize(".\\docs\\index.md"), "docs/index.md")
        self.assertEqual(classifier.classify_path(".github/README.md"), "full")
        self.assertEqual(classifier.classify_path("./.github/README.md"), "full")
        self.assertEqual(classifier.classify_path(".gitignore"), "docs")
        self.assertEqual(classifier.classify_path("///./.gitignore"), "docs")

        result = classifier.compute_decision(
            event_name="pull_request",
            branch="docs/github-readme",
            changed_files=[".github/README.md"],
        )
        self.assertEqual(result["scope"], "full")
        self.assertEqual(result["run_release_parity"], "true")
        self.assertEqual(result["run_package_windows"], "true")

    def test_manual_portable_dispatch_skips_macos_unless_requested(self) -> None:
        result = classifier.compute_decision(
            event_name="workflow_dispatch",
            branch="feat/python-only",
            requested_scope="portable",
        )
        self.assertEqual(result["scope"], "portable")
        self.assertEqual(result["run_quick"], "true")
        self.assertEqual(result["run_bridges"], "false")
        self.assertEqual(result["run_package_windows"], "false")
        self.assertEqual(result["run_macos"], "false")
        self.assertEqual(result["run_package_macos"], "false")

        with_mac = classifier.compute_decision(
            event_name="workflow_dispatch",
            branch="feat/python-only",
            requested_scope="portable",
            include_macos=True,
        )
        self.assertEqual(with_mac["run_macos"], "true")
        self.assertEqual(with_mac["run_package_macos"], "false")

    def test_cli_writes_github_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_path = os.path.join(tmp, "github_output.txt")
            rc = classifier.main(
                [
                    "--event-name",
                    "pull_request",
                    "--branch",
                    "docs/test",
                    "--changed-files",
                    "README.md",
                    "--github-output",
                    out_path,
                ]
            )
            self.assertEqual(rc, 0)
            with open(out_path, "r", encoding="utf-8") as handle:
                content = handle.read()
            self.assertIn("scope=docs\n", content)
            self.assertIn("run_quick=false\n", content)


if __name__ == "__main__":
    unittest.main()
