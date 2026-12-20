# adobepy

[Website](https://dcc-mcp.github.io/) · [llms.txt](https://dcc-mcp.github.io/llms.txt) · [Photoshop](https://github.com/dcc-mcp/dcc-mcp-photoshop) · [Illustrator](https://github.com/dcc-mcp/dcc-mcp-illustrator) · [After Effects](https://github.com/dcc-mcp/dcc-mcp-aftereffects) · [Premiere Pro](https://github.com/dcc-mcp/dcc-mcp-premiere)

Shared Adobe desktop communication runtime for Python tools and DCC MCP
adapters. Python talks to a local Rust broker; Adobe applications run thin UXP
or CEP/ExtendScript bridges.

`adobepy` is intended to be the common Adobe host layer for projects such as
[`dcc-mcp-photoshop`](https://github.com/dcc-mcp/dcc-mcp-photoshop),
[`dcc-mcp-illustrator`](https://github.com/dcc-mcp/dcc-mcp-illustrator),
[`dcc-mcp-aftereffects`](https://github.com/dcc-mcp/dcc-mcp-aftereffects),
and [`dcc-mcp-premiere`](https://github.com/dcc-mcp/dcc-mcp-premiere). The public Python surface mirrors Adobe's JavaScript DOM where
possible, while adding Pythonic aliases for agent and script ergonomics.

## Install the CLI

Install the official `dccmcp` CLI from the
[dcc-mcp-cli repository](https://github.com/dcc-mcp/dcc-mcp-cli). The installer
adds `dccmcp` and the `dcc-mcp-cli` compatibility alias to an install directory.
The CLI follows its own release line; shared runtime contracts and libraries
live in `dcc-mcp-core`.

Linux and macOS:

```bash
curl -fL https://raw.githubusercontent.com/dcc-mcp/dcc-mcp-cli/main/scripts/install-cli.sh -o install-cli.sh
cat install-cli.sh
sh ./install-cli.sh
```

The Unix installer puts the binaries in `~/.local/bin` by default and prints a
hint to add that directory to `PATH` if it is missing; it does not edit your
shell profile. Set `DCC_MCP_INSTALL_DIR`, or pass `--install-dir`, to choose a
different directory. Add the install directory to `PATH` in your shell profile
and start a new shell (or re-login) before running `dccmcp` from any terminal.

Windows PowerShell:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/dcc-mcp/dcc-mcp-cli/main/scripts/install-cli.ps1 -OutFile .\install-cli.ps1
Get-Content -Raw .\install-cli.ps1
& .\install-cli.ps1
```

The Windows installer adds its install directory to the user `PATH` and asks
you to open a new terminal before running `dccmcp`.

Verify the CLI, then discover which Adobe hosts are installed:

```bash
dccmcp --version
dccmcp discover
```

`dccmcp discover` detects installed DCC applications without launching them;
use `--dcc-type <type>` to filter (for example `photoshop`) and `--path <root>`
to scan a mounted or studio-managed volume. `dccmcp dcc-types` lists the DCC
types that have adapter support in the release catalog. Once an Adobe host is
running, `dccmcp list` lists live DCC instances registered from the gateway,
not installed applications or available adapters.

Use `dccmcp marketplace search` and
`dccmcp marketplace install <package_name> --dcc <dcc_type>` to enable Adobe
adapter Skills from the official catalog; `--dcc` is optional for packages that
declare several hosts. After installing or updating skills, run
`dccmcp reload-skills --dcc-type <dcc_type>` so running adapters rescan their
skill paths. The `marketplace install` command also accepts `--reload` to
request a reload as part of the install. See the
[CLI README](https://github.com/dcc-mcp/dcc-mcp-cli#install) and the
[agent guide](https://dcc-mcp.github.io/agents) for current self-update and
application-specific setup commands. Existing `dcc-mcp-cli` automation can
keep using the compatibility alias after switching its installation source.

The SDK and broker setup below remains the direct path for `adobepy`; the CLI
manages the surrounding DCC MCP components and does not replace the Adobe
runtime bundle or bridge loader.

Implemented pieces:

- Rust `adobepy` CLI with `broker`, `doctor`, `install-bridge`, and `repl`.
- `python -m adobe` helpers (`doctor`, `install-bridge`, `broker`) so a
  wheel-only install can be diagnosed and can stage a bridge from Python.
- Local JSON-RPC broker with per-session token, target, timeout, and capability gates.
- Authenticated, typed broker/host/bridge runtime identity attestation for
  exact-instance checks by DCC MCP adapters.
- Bounded Photoshop UXP bootstrap with one-time exact-instance binding and a
  typed verification continuation; no arbitrary plug-in, command, script, or UI fallback.
- Bounded Illustrator CEP bootstrap that binds the receipted bridge and selected
  product process to a one-time claim and fixed adapter verification command.
- Python SDK under `adobe.core`, `adobe.raw`, `adobe.photoshop`, `adobe.indesign`, `adobe.premiere`, `adobe.after_effects`, and `adobe.illustrator`.
- Structured, non-eval access to the complete installed InDesign, Premiere,
  After Effects, and Illustrator object models.
- Optional DCC MCP result helpers under `adobe.dcc_mcp` for adapter skill code.
- UXP bridge templates for Photoshop, InDesign, and Premiere that dispatch to host APIs and broker raw JavaScript escape hatches.
- CEP bridge templates for After Effects and Illustrator.
- IR validation, proxy-aware `.pyi` stub generation, and stub/runtime drift checks.
- `vx just package` distribution workflow.

Validate everything:

```powershell
npm install
npm run test:all
```

Bridge bundles under `bridges/**/dist` are generated artifacts and are not
tracked. `npm run test:all` builds them for local verification; release CI
rebuilds them before packaging. Run `npm run uxp:build` and `npm run cep:build`
before using `install-bridge` directly from a source checkout.

The distribution name is `adobepy` and the import name is `adobe`. The PyPI
wheel carries the SDK, built bridge templates, and the `python -m adobe` entry
point. The Windows runtime bundle on GitHub Releases supplies the broker and
bootstrap helper as well. Run `python -m adobe doctor` to see which parts are
present and where to obtain the missing ones.

Installation, standalone use, broker startup, bridge loading, and
troubleshooting are documented in [`install.md`](install.md).

The full test suite type-checks bridge code, builds and exercises UXP/CEP
bundles with mocked host runtimes, validates IR contracts, checks Python
coverage, and runs Rust workspace tests.

Python support starts at 3.8. The current SDK wheel is pure Python; any future
native Python extension must publish `cp38-abi3-*` wheels rather than
per-minor-version wheels.

Build a redistributable Windows package:

```powershell
vx just package
```

The archive is written to `dist/adobepy-<version>-windows-x64.zip` with a sibling
SHA256 file. Usage and packaging notes are in `docs/usage.md` and
`docs/distribution-contract.md`. Architecture boundaries and Adobe API source tracking
are documented in `docs/architecture.md`, `docs/api-sources.md`, and
`docs/dcc-mcp-integration.md`.

Python facade example:

```python
from adobe.photoshop import Photoshop

app = Photoshop()
for layer in app.activeLayers:
    print(layer.name)

doc = app.activeDocument
doc.selection.select_rectangle({"top": 10, "left": 10, "bottom": 256, "right": 256})
for channel in doc.channels:
    print(channel.name)

text = app.activeText
if text:
    text.set_contents("Hello from Python")
    text.character_style.update(size=36, tracking=20)
    text.paragraph_style.update(justification="center")

layer = app.activeLayer
if layer:
    layer.filters.apply_gaussian_blur(2)
    layer.smart_object.convert_to_smart_object()

doc.exports.jpg_high("C:/renders/demo.jpg")
```
