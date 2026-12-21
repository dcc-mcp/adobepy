# Local validation evidence — adobepy broker 0.12.0 identity path

Date: 2026-10-18/19 (dev host, Windows 11 x64, Python 3.12.10)
Subject: advancing adobepy#91 — `verify --json` reported `invalid_identity` because
`/health` is liveness-only. Fix = adapter reads broker identity from the authenticated,
session-free `GET /v1/broker-identity`.

All checks below ran against the **official released artifact**
`adobepy-0.12.0-windows-x64.zip` from tag `adobepy-v0.12.0`, and the adapter source from
the merged fix branch (`dcc-mcp-photoshop`), **without a live Photoshop host**.

---

## 1. Release-artifact integrity (matches adapter `install_planning` checksum row)

| Item | Expected (adapter row) | Observed | Result |
|---|---|---|---|
| zip sha256 (`asset_sha256`) | `b7c4923b…f12b48a` | `b7c4923b474f01447f6f05666a8bd48c0beb4e0b7409b2842e1b506d1f12b48a` | match |
| `adobepy.exe` bytes (`cli_bytes`) | 4,945,920 | 4,945,920 | match |
| `adobepy.exe` sha256 (`cli_sha256`) | `5ab96c36…e67bf0d` | `5ab96c36a913bd39a30af5d77ee3af17e5e080a50d1a27823be97a4eee67bf0d` | match |
| `package-manifest.json` bytes (`manifest_bytes`) | 815 | 815 | match |
| `package-manifest.json` sha256 (`manifest_sha256`) | `9a19ef55…60713a` | `9a19ef5517e570070f20d95d876dd68c5cc6f0073c04a0855e2b7f095060713a` | match |
| manifest `version` | 0.12.0 | 0.12.0 | match |

Also present in the artifact: `wheels/adobepy-0.12.0-py3-none-any.whl` and
`python/adobe/core/runtime_identity.py` (SDK exposes the identity surface).

**Conclusion:** the adapter's pinned checksum row authenticates this exact broker 0.12.0
install; an `install_planning._adobepy_cli_identity()` lookup will resolve and pass.

---

## 2. Broker runtime contract (launched the released binary)

Launch: `bin/adobepy.exe broker --bind 127.0.0.1:47399 --token qa-smoke-token-0f3c`

| Probe | Expected | Observed | Result |
|---|---|---|---|
| `GET /health` (no auth) | liveness only, NO identity | `{"protocol":"jsonrpc-2.0","sessions":0,"status":"ok"}`; `health_has_identity=false` | pass |
| `GET /v1/broker-identity` (no token) | 401, no disclosure | `401` | pass |
| `GET /v1/broker-identity` (`x-adobepy-token`) | 200 + full identity | 200 (below) | pass |

Authenticated identity payload (camelCase, per ADR 0002):

```json
{
  "pid": 152224,
  "processStartIdentity": "windows-filetime:134368122153471268",
  "executablePath": "\\\\?\\...\\bin\\adobepy.exe",
  "runtimeVersion": "0.12.0",
  "instanceId": "7956190a-fc16-4934-8028-081842126151"
}
```

Field assertions:
- `runtimeVersion == "0.12.0"` — **product release version, not the crate 0.1.0** (this is the
  G2 fix; confirms the release build baked `ADOBEPY_PRODUCT_VERSION` correctly). PASS.
- `pid` equals the launched OS process id. PASS.
- `processStartIdentity` has the canonical `windows-filetime:` prefix. PASS.
- `instanceId` is a UUIDv4. PASS.

## 3. Independent process-start cross-check (PID-reuse safety)

An independent observer calling Win32 `GetProcessTimes` on the broker pid computed
`windows-filetime:134368122153471268` — **byte-identical** to the broker's self-reported
`processStartIdentity`. This is exactly the adapter's `install_verification._process_start_identity()`
algorithm, so the adapter can authenticate the broker it installed, independent of PID.

## 4. Adapter `probe_broker` against the live broker (no Photoshop)

`PYTHONPATH=<dcc-mcp-photoshop/src> probe_broker("http://127.0.0.1:47399", 5.0)`

| Token case | Result |
|---|---|
| correct `ADOBEPY_TOKEN` | `ok:true`, `sessions:0`, `identity` fully mapped: `version:"0.12.0"`, `executable`, `process_start_identity:"windows-filetime:…"`, `instance_id` — **no `invalid_identity`** |
| wrong token | `ok:false`, `error_type:"unauthorized"` (fail closed) |
| no token | `ok:false`, `error_type:"unauthorized"` (fail closed) |

This reproduces the reporter's failing code path (adapter → broker identity) and shows it
now succeeds with the released broker, while still refusing unauthenticated callers.

---

## What this proves
- The broker/adapter identity contract that caused `invalid_identity` works end-to-end with
  released broker 0.12.0 + fixed adapter: identity is read from the authenticated endpoint,
  fields map correctly (`runtimeVersion→version`), and verification is NOT bypassed.
- The release pipeline baked the product version (0.12.0) into the shipped binary.

## What is NOT covered here (needs QA / hardware)
1. `install_planning` + `install_verification` full identity comparison against a real
   extracted 0.12.0 install (broker self-report vs independent OS observation vs install
   receipt) — confirm no `identity_mismatch` / `process_identity_mismatch`.
2. Re-run against the **released** adapter once 0.1.44 publishes (PR #152 currently OPEN).
3. Live Photoshop 2026 host: `dcc-mcp-photoshop verify --json` → `directly_usable:true`
   (also exercises `probe_photoshop` frozen-dataclass flattening). No Photoshop on this host.

## Reproduce
```bash
# download + verify official broker
gh release download adobepy-v0.12.0 --repo dcc-mcp/adobepy \
  --pattern "adobepy-0.12.0-windows-x64.zip" \
  --pattern "adobepy-0.12.0-windows-x64.zip.sha256" --dir ./dl
# (compare sha256sum against the .sha256 file)
# launch
./dl/extracted/adobepy-0.12.0-windows-x64/bin/adobepy.exe broker \
    --bind 127.0.0.1:47399 --token <T>
# probe
curl -s http://127.0.0.1:47399/health
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:47399/v1/broker-identity   # 401
curl -s -H "x-adobepy-token: <T>" http://127.0.0.1:47399/v1/broker-identity          # 200 + identity
# adapter probe
ADOBEPY_TOKEN=<T> PYTHONPATH=<dcc-mcp-photoshop/src> python -c \
  "import json; from dcc_mcp_photoshop.runtime_probe import probe_broker; print(json.dumps(probe_broker('http://127.0.0.1:47399',5.0)))"
```
