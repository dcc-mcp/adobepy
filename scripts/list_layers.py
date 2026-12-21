"""List all layers in the active Photoshop document.

Usage:
    python scripts/list_layers.py [--broker-url URL] [--token TOKEN] [--target TARGET] [--flat]

Normal CI skips this script unless ADOBEPY_LIVE_PHOTOSHOP=1 is set.
"""

from __future__ import annotations

import argparse
import os
import pathlib
import sys
from typing import Any


ROOT = pathlib.Path(__file__).resolve().parents[1]
PYTHON_ROOT = ROOT / "python"
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))

from adobe.core import AdobePythonError  # noqa: E402
from adobe.photoshop import Photoshop  # noqa: E402
from adobe.photoshop.session import LayerProxy  # noqa: E402


def env_or_none(name: str) -> str | None:
    value = os.getenv(name)
    return value or None


def format_layer(layer: LayerProxy, indent: int = 0) -> str:
    prefix = "  " * indent
    kind = layer.kind or "unknown"
    name = layer.name or "(unnamed)"
    vid = "V" if layer.visible else "H"
    smart = "[SMART] " if layer.is_smart_object else ""
    children_flag = "+" if layer.has_children else " "
    return f"{prefix}{vid} {children_flag} {smart}[{kind}] {name}"


def list_layers_recursive(layer: LayerProxy, indent: int = 0) -> list[str]:
    lines: list[str] = [format_layer(layer, indent)]
    if layer.has_children:
        try:
            children = layer.layers
        except AdobePythonError:
            children = []
        for child in children:
            lines.extend(list_layers_recursive(child, indent + 1))
    return lines


def list_layers_flat(layer: LayerProxy) -> list[str]:
    lines: list[str] = [format_layer(layer, 0)]
    if layer.has_children:
        try:
            children = layer.layers
        except AdobePythonError:
            children = []
        for child in children:
            lines.extend(list_layers_flat(child))
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="List all layers in the active Photoshop document.")
    parser.add_argument("--broker-url", default=env_or_none("ADOBEPY_BROKER_URL"), help="adobepy broker URL.")
    parser.add_argument("--token", default=env_or_none("ADOBEPY_TOKEN"), help="Broker auth token.")
    parser.add_argument("--target", default=env_or_none("ADOBEPY_TARGET") or "default", help="Broker target id.")
    parser.add_argument("--timeout", type=float, default=30.0, help="Broker request timeout in seconds.")
    parser.add_argument("--flat", action="store_true", help="Print flat list instead of tree view.")
    parser.add_argument("--depth", type=int, default=0, help="Maximum recursion depth for layer groups (0 = unlimited).")
    args = parser.parse_args(argv)

    if os.getenv("ADOBEPY_LIVE_PHOTOSHOP") != "1":
        print("skipped: set ADOBEPY_LIVE_PHOTOSHOP=1 to enable")
        return 0

    app = Photoshop(broker_url=args.broker_url, token=args.token, target=args.target, timeout=args.timeout)

    try:
        version_info = app.version
        document = app.active_document
    except AdobePythonError as exc:
        print(f"connection failed: {exc}")
        return 2
    except Exception as exc:
        print(f"connection failed: {exc}")
        return 2

    if document is None:
        print("no active document")
        return 0

    print(f"Photoshop {version_info}")
    print(f"Document: {document.name or '(unnamed)'}  ({document.width} x {document.height})")
    print()

    try:
        top_layers = app.active_document.layers if app.active_document else []
    except AdobePythonError as exc:
        print(f"failed to fetch layers: {exc}")
        return 2

    if not top_layers:
        print("(no layers)")
        return 0

    print(f"Top-level layers: {len(top_layers)}")
    print("-" * 60)

    for layer in top_layers:
        if args.flat:
            for line in list_layers_flat(layer):
                print(line)
        else:
            for line in list_layers_recursive(layer):
                print(line)

    print("-" * 60)

    total = sum(1 for _layer in _walk_all(top_layers))
    print(f"Total layers (including nested): {total}")
    return 0


def _walk_all(layers: list[LayerProxy]) -> Any:
    for layer in layers:
        yield layer
        if layer.has_children:
            try:
                children = layer.layers
            except AdobePythonError:
                continue
            yield from _walk_all(children)


if __name__ == "__main__":
    raise SystemExit(main())
