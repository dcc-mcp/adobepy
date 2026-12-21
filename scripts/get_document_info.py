"""Print active document information for any supported Adobe host.

Usage:
    python scripts/get_document_info.py --host photoshop
    python scripts/get_document_info.py --host illustrator
    python scripts/get_document_info.py --host photoshop --broker-url http://... --token my-token
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[1]
PYTHON_ROOT = ROOT / "python"
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))

from adobe.core import AdobePythonError  # noqa: E402
from adobe.core.session import HostSession  # noqa: E402

SUPPORTED_HOSTS = ("photoshop", "illustrator", "indesign", "premiere", "after_effects")

_KEY_DOCUMENT_PROPS: dict[str, list[str]] = {
    "name": ["name"],
    "path": ["path"],
    "width": ["width"],
    "height": ["height"],
    "typename": ["typename"],
    "saved": ["saved"],
    "mode": ["mode"],
    "resolution": ["resolution"],
    "artboard_count": ["artboardCount", "artboard_count"],
    "layer_count": ["layerCount", "layer_count"],
    "page_item_count": ["pageItemCount", "page_item_count"],
    "selection_count": ["selectionCount", "selection_count"],
}


def env_or_none(name: str) -> str | None:
    value = os.getenv(name)
    return value or None


def _payload_value(payload: dict[str, Any], keys: list[str]) -> Any:
    for key in keys:
        if key in payload:
            return payload[key]
    return None


def extract_document_info(payload: dict[str, Any]) -> dict[str, Any]:
    info: dict[str, Any] = {}
    for prop_name, keys in _KEY_DOCUMENT_PROPS.items():
        value = _payload_value(payload, keys)
        if value is not None:
            info[prop_name] = value
    return info


def get_document_raw(session: HostSession) -> dict[str, Any] | None:
    try:
        payload = session.invoke("document", "getActive")
        return payload if isinstance(payload, dict) else None
    except AdobePythonError:
        return None


def get_app_version_raw(session: HostSession) -> str | None:
    try:
        return str(session.invoke("app", "getVersion"))
    except AdobePythonError:
        return None


def resolve_host_module(host: str):
    if host == "photoshop":
        from adobe.photoshop import Photoshop
        return Photoshop
    elif host == "illustrator":
        from adobe.illustrator import Illustrator
        return Illustrator
    elif host == "indesign":
        from adobe.indesign import InDesign
        return InDesign
    elif host == "premiere":
        from adobe.premiere import Premiere
        return Premiere
    elif host == "after_effects":
        from adobe.after_effects import AfterEffects
        return AfterEffects
    else:
        raise ValueError(f"Unsupported host: {host!r}. Choose from: {', '.join(SUPPORTED_HOSTS)}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Print active document information for a connected Adobe host."
    )
    parser.add_argument(
        "--host",
        required=True,
        choices=SUPPORTED_HOSTS,
        help="Adobe host application to query.",
    )
    parser.add_argument(
        "--broker-url",
        default=env_or_none("ADOBEPY_BROKER_URL"),
        help="adobepy broker URL. Defaults to ADOBEPY_BROKER_URL env var.",
    )
    parser.add_argument(
        "--token",
        default=env_or_none("ADOBEPY_TOKEN"),
        help="Broker auth token. Defaults to ADOBEPY_TOKEN env var.",
    )
    parser.add_argument(
        "--target",
        default=env_or_none("ADOBEPY_TARGET") or "default",
        help="Broker target id.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=30.0,
        help="Broker request timeout in seconds.",
    )
    parser.add_argument(
        "--json",
        dest="output_json",
        action="store_true",
        help="Output document info as JSON.",
    )
    args = parser.parse_args(argv)

    host_cls = resolve_host_module(args.host)
    session = host_cls(broker_url=args.broker_url, token=args.token, target=args.target, timeout=args.timeout)

    try:
        version = get_app_version_raw(session)
        print(f"host={args.host} version={version!r} target={args.target!r}")

        document = get_document_raw(session)
        if document is None:
            print("status=no-active-document")
            return 0

        info = extract_document_info(document)
        if args.output_json:
            print(json.dumps(info, indent=2, default=str))
        else:
            for key, value in info.items():
                print(f"  {key}={value!r}")

        print("status=ok")
    except AdobePythonError as exc:
        print(f"status=adobepy-error type={type(exc).__name__} code={exc.code} message={exc}")
        return 2
    except Exception as exc:
        print(f"status=error type={type(exc).__name__} message={exc}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
