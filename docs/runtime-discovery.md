# Runtime Discovery Contract

This document defines how a DCC MCP adapter (e.g. `dcc-mcp-photoshop`)
discovers, starts, and manages the `adobepy` broker process.

---

## 1. Discovery Order

When a DCC MCP adapter needs to locate `adobepy.exe` (the broker CLI), it
**must** probe the following locations **in order**. It stops at the first hit.

| Priority | Mechanism | Example |
| --- | --- | --- |
| 1 | `ADOBEPY_BROKER_PATH` environment variable | `C:\tools\adobepy\bin\adobepy.exe` |
| 2 | `ADOBEPY_CLI` environment variable | `C:\tools\adobepy\bin\adobepy.exe` |
| 3 | `PATH` search | `where adobepy.exe` / `adobepy` on PATH |
| 4 | `ADOBEPY_HOME/bin` | `C:\tools\adobepy\bin\adobepy.exe` |

`adobe.runtime.ensure_broker()` and `python -m adobe broker` implement this
order in `adobe.cli.resolve_broker_executable()`. A directory may be given in
place of the executable path, in which case `adobepy[.exe]` inside it is used.

### 1.1 Environment Variable: `ADOBEPY_BROKER_PATH`

Absolute path to the `adobepy.exe` binary, including the filename. When set,
the adapter **must** use this value directly and skip all subsequent discovery
steps.

A set pin that does not resolve is an error, not a reason to continue with the
remaining steps. Adapters pin the binary they verified by checksum, so falling
through to `PATH` would start a different, unverified binary for token-bearing
broker traffic.

```python
import os
import shutil


def resolve_adobepy_broker() -> str | None:
    # A pin that does not resolve must fail, never fall through to PATH.
    for variable in ("ADOBEPY_BROKER_PATH", "ADOBEPY_CLI"):
        explicit = os.environ.get(variable)
        if not explicit:
            continue
        if os.path.isfile(explicit):
            return explicit
        candidate = os.path.join(explicit, "adobepy.exe")
        if os.path.isdir(explicit) and os.path.isfile(candidate):
            return candidate
        return None

    resolved = shutil.which("adobepy")
    if resolved:
        return resolved

    home = os.environ.get("ADOBEPY_HOME")
    if home:
        candidate = os.path.join(home, "bin", "adobepy.exe")
        if os.path.isfile(candidate):
            return candidate

    return None
```

### 1.2 PATH Search

If `ADOBEPY_BROKER_PATH` is not set, the adapter calls the platform equivalent
of `where adobepy.exe`. The standard Python API `shutil.which("adobepy")` is
sufficient.

When the release bundle is installed with `install.ps1 -AddToUserPath`, the
unpack directory's `bin\` is added to the user `PATH`, which makes `adobepy`
resolvable via `shutil.which()` in new terminal sessions.

---

## 2. Broker Startup

Adapters should reuse the Python helper, which implements discovery, health
polling, environment handoff, and owned-process shutdown:

```python
from adobe.runtime import ensure_broker

broker = ensure_broker()
try:
    ...
finally:
    broker.stop()
```

The helper first checks the configured broker URL. If it responds with HTTP
200, the helper reuses it only when a token is configured; without one it
raises `RuntimeError` and does not start a child. If the URL is unhealthy, it
locates the executable and starts a child broker. A successful health check
does not establish broker or host identity; see section 3 before claiming
that an adapter is directly usable.

Bootstrap work performed by the broker uses a different executable,
`adobepy-bootstrap-helper.exe`. It is an internal fixed sibling of
`adobepy.exe`: adapters must not discover, invoke, or override it independently.
The broker validates its canonical path and regular-file identity before use.

### 2.1 Command

```powershell
adobepy broker --token <token> [--bind 127.0.0.1:47391] [--default-timeout-ms 30000]
```

### 2.2 Arguments

| Argument | Default | Description |
| --- | --- | --- |
| `--bind` | `127.0.0.1:47391` | Local address to listen on. |
| `--token` | auto-generated UUID | Auth token for client and bridge connections. |
| `--default-timeout-ms` | `30000` | Default request timeout in milliseconds. |

The `adobepy broker` command prints the token to stderr on startup:

```
ADOBEPY_TOKEN=dev-<uuid>
```

Automated installers should pass the token through `ADOBEPY_TOKEN` or
`--token`; they must not assume `dev-token`.

### 2.3 Lifecycle Ownership

The returned handle owns only a process started by that call. `stop()`
terminates that child, and kills it if it does not exit within the timeout.
For a reused broker the handle has no child process, so `stop()` leaves that
broker running. Coordinate callers that may start a broker on the same port;
the helper does not provide a cross-process startup lock.

### 2.4 Port Allocation

The default port is `47391`. If the adapter needs to use a different port, it
passes `--bind 127.0.0.1:<custom-port>`. The resulting broker URL must be
communicated to consuming code via the environment.

---

## 3. Health Check

The adapter verifies broker readiness by polling the health endpoint:

```http
GET http://127.0.0.1:47391/health
```

Expected response (HTTP 200):

```json
{
  "status": "ok",
  "sessions": 0,
  "protocol": "jsonrpc-2.0"
}
```

The adapter polls this endpoint with a 100 ms interval and a total timeout of
5 seconds before declaring the broker unhealthy.

Health proves only that an HTTP broker is listening. It does not prove that the
broker is the selected process or that a particular Photoshop/UXP session is
ready. Before reporting `directly_usable`, the adapter must fetch the broker's
own identity from the authenticated `/v1/broker-identity` endpoint (see §3.1),
then call the session-scoped `/v1/runtime-identity` endpoint, and compare both
against independent OS process observations and its owned install receipt. A
missing `__ADOBEPY_HOST_IDENTITY` launch context therefore remains fail-closed
even when `/health` and `/v1/capabilities` succeed.

### 3.1 Broker identity endpoint

The broker reports its own runtime identity over an endpoint that requires the
broker token but does not require a live host/bridge session. It succeeds from
the moment the broker starts listening, so an adapter can identify the broker
before any Photoshop/UXP session exists and a pre-session watchdog can keep
checking liveness separately.

```http
GET http://127.0.0.1:47391/v1/broker-identity
x-adobepy-token: <token>
```

Expected response (HTTP 200):

```json
{
  "pid": 4100,
  "processStartIdentity": "windows-filetime:133700000000000000",
  "executablePath": "C:/adobepy/adobepy.exe",
  "runtimeVersion": "0.6.2",
  "instanceId": "76db1078-74c9-45c1-87e1-e8258649815e"
}
```

Without a valid `x-adobepy-token` the endpoint returns `401` and discloses no
identity. Identity is never added to the token-less `/health` liveness probe:
liveness and identity stay on separate surfaces. `runtimeVersion` is the
release-managed product version, not the Rust crate version, so it matches the
`installer_version` an adapter records in its owned install receipt.

`processStartIdentity` follows the single canonical, cross-platform scheme fixed
by ADR 0002 — Windows `windows-filetime:{ticks}`, macOS
`macos:{seconds}:{microseconds:06}`, Linux `linux:{boot_id}:{start_ticks}` — and
is encoded identically whether the broker describes itself or an observed host
process, so an adapter can reproduce and compare the value byte for byte.

### 3.2 After Effects CEP identity

After Effects CEP is a first-class host under the same typed, secret-free
runtime identity contract as Photoshop UXP and Illustrator CEP. There is no
After Effects-only `adapterOwnedLaunchReceipt` field and no AE-specific broker
bypass: the broker validates After Effects claims through the shared
`validate_bridge_identity_claim` path and returns the same
`RuntimeIdentityAttestation` from `POST /v1/runtime-identity`.

The bridge builds its claim from bounded, non-executing inputs only:

- a fixed `app.version` probe with a 1 s timeout,
- the CEP extension root from `getSystemPath("extension")` and the loaded
  module origin from the host-observable `document.currentScript.src`,
- one runtime instance UUID, and
- PID, process-start identity, executable path, and profile ID taken only from
  the bounded adapter-owned `__ADOBEPY_HOST_IDENTITY` launch context.

The adapter owns the bounded launch and its install/launch receipt. It starts or
selects the After Effects process, observes its PID/start/executable/profile
independently from the OS, injects the launch context into the CEP extension,
and cross-checks the connected session with
`AfterEffects().runtime_identity(expected=expected_identity)` using the same
`expected` comparison described in §3 and the Adobe Host Protocol. A connected
session that cannot produce an exact attestation is never reported as verified.

Failures stay fail-closed and distinguishable through the shared identity error
codes: a missing session or an incomplete claim returns
`ERROR_IDENTITY_UNAVAILABLE` (-32010) with a `missingFields` list naming the
absent field (`bridge.session`, `host.pid`, and so on), a reused PID or changed
connection epoch returns `ERROR_IDENTITY_STALE` (-32011), an omitted target with
multiple matching sessions returns `ERROR_IDENTITY_AMBIGUOUS` (-32012), and a
foreign executable/profile/target/module, a non-CEP bridge, or a host-version
or module-shadowing mismatch returns `ERROR_IDENTITY_MISMATCH` (-32013). A
standalone WebSocket handshake without a claim still connects for backward
compatibility, but it cannot attest identity.

No After Effects-specific broker-side host-launch bootstrap is exposed: unlike
the bounded Photoshop and Illustrator bootstrap transactions, the After Effects
launch, receipt, and nonce ownership stays with the adapter. The broker never
runs arbitrary JSX/ExtendScript, executes a generic command, or falls back to
UI automation for identity. Adapters must not treat CEP connectivity or
compile/package evidence as a verified identity or bootstrap success signal.

---

## 4. Environment Variables for Consumer Handoff

Once the broker is running, the adapter exports these environment variables so
downstream Python code (skill scripts, facades) can discover and connect to the
broker:

| Variable | Required | Description |
| --- | --- | --- |
| `ADOBEPY_BROKER_URL` | Yes | Full broker URL, e.g. `http://127.0.0.1:47391` |
| `ADOBEPY_TOKEN` | Yes | The token printed by `adobepy broker` |
| `ADOBEPY_TARGET` | No | Target session name, defaults to `default` |
| `ADOBEPY_BROKER_PATH` | No | Path to the broker binary (for reference) |

The Python SDK reads these variables automatically when a facade is constructed
without explicit arguments:

```python
from adobe.photoshop import Photoshop

# Uses ADOBEPY_BROKER_URL, ADOBEPY_TOKEN, and ADOBEPY_TARGET from the environment
app = Photoshop()
```

---

## 5. Graceful Shutdown Sequence

1. Adapter stops sending new RPC requests.
2. Adapter sends `Ctrl+C` or `SIGTERM` to the broker process.
3. Adapter calls `GET /health` every 500 ms until the broker exits or a 5
   second timeout elapses.
4. If the broker does not exit within the timeout, the adapter force-kills the
   process.

---

## 6. Error Recovery

| Scenario | Adapter behavior |
| --- | --- |
| Broker not found | Log a clear error including all probed paths. Fail fast; do not start MCP server. |
| Broker exits during idle | Log warning; restart once with backoff (2 s delay). |
| Broker repeatedly crashes | Log error; surface through MCP server diagnostics; do not infinite-loop. |
| Port already in use | Log the conflicting process name if possible; fail with a clear message. |

---

## 7. install.ps1 Behavior

The `install.ps1` script bundled in the release archive has a limited scope:

1. Finds the first `*.whl` file in the `wheels/` directory.
2. Installs the wheel via `pip install --user --force-reinstall`.
3. If `-AddToUserPath` is passed, adds the archive's `bin\` directory to the
   user `PATH`.

It does **not** write registry keys, create versioned directories or junctions,
or automatically install bridge templates into Adobe plugin directories. Those
capabilities are out of scope for Phase 1.

The user is expected to extract the archive to a location of their choice and
run `install.ps1` from that extracted directory.
