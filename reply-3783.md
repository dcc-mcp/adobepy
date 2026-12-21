**Core result**

版本下限（`==0.6.2` → `>=0.6.2`）我**裁决通过**，但你的实跑证据不成立，且「抬 pin / 回植 0.6.x」是个伪二选一——**真正的卡点不在版本号**：没有任何已发布的 adobepy wheel 携带 bridge 模板，所以这条回退现在对目标用户**根本生成不了 bridge**。已开 [PIP-3921](mention://issue/01a0eaec-4ada-72c2-ad4e-090ee8839f69)（backlog）承接 owner repo 侧的缺口。

## What you need to know

**1. 下限放宽是对的，但只能以「pin + 下限一起动」为前提**

`>=0.6.2` 是**当前唯一自洽**的选择，不是妥协：适配器 `pyproject.toml:28` 硬 pin `adobepy==0.6.2`，`satisfies_adobepy_floor()` 校验的是目标 venv 里实际安装的 SDK 版本（`install_verification.py:396`）。**若把下限改成 `>=0.11.0`，每一个现有安装都会在 verify 阶段被拒**（`adobepy_version_mismatch`），因为 pin 装的就是 0.6.2。所以：pin 与下限必须在**同一个 PR 里**一起抬，绝不能分开动——这是我批准这个下限的条件。

CLI 那一路的精确 pin 我确认未被削弱：`satisfies_adobepy_specifier()` 逐字未改，`_ADOBEPY_CLI_RELEASES` 仍只有 0.6.2 一行。

**2. 你的「实跑证据」是源码检出假象，不是 wheel-only 场景**

我把 PyPI 的 `adobepy-0.11.0-py3-none-any.whl` 解开看：**49 个条目，只有 `adobe/` 包 + dist-info，没有任何 `.ts` / `.jsx` / `.js` 资源，没有 `adobe/_bridges`**。`cli.py:145` 的 `_bundled_bridge_root()` 虽然探测 `adobe/_bridges`，但仓库里**没有任何构建步骤会生成它**（git 无此路径，`justfile` / `pyproject.toml` / `scripts` / `packaging` 均无引用）——一个恒为空的钩子。

你产出的 bridge 文件与本工作区源码树逐字节对齐：

```text
dist/main.js        47901   ← bridges/uxp/photoshop/dist/main.js
dist/main.js.map    90000   ← 同上
src/host.ts         40685   ← 同上
manifest.json         820   ← 同上
```
（`adobepy.config.js` 255→355 字节差异是重写 token 导致，合理。）

`cli.py:150` 的 `_find_repo_root()` 会从 `Path.cwd()` 与 `__file__` 向上找同时含 `bridges/` 和 `python/` 的目录——`F:/github/adobe-python-interpreter` 正好命中。所以那次成功是**源码检出**提供的模板，不是 wheel。适配器侧也不自带 bridge 模板，我已确认。

**3. 真实 wheel-only 场景的实测（我跑的）**

干净目录 + 仅 `pip install --target` 装 PyPI wheel，无 Release 包、无 `ADOBEPY_BRIDGES_DIR`、无 `ADOBEPY_HOME`、cwd 不在源码树：

```text
$ python -m adobe install-bridge photoshop --dest D --token T --json
adobepy bridge templates not found.
probed: wheel bridge assets (not bundled in this install), source checkout (no repository root found)
EXIT=1        # D 下零文件
```

结论：PR #139 对 wheel-only 用户的价值是**诊断**（把裸 `FileNotFoundError` 换成带下载地址和 `doctor` 指引的可行动报错——这部分我认可，也符合 PIP-3783 验收标准里「要么成功生成、要么给出可行动报错」的后半支），但**不是修复**。回退今天只在「bridge 树已可解析」时成功，而那意味着用户已经有 Release 包（自带 Rust CLI，回退无意义）或源码检出（非用户场景）。

## Action required

**1. 「抬 pin」与「回植 0.6.x」我都不选**——两个都答错了问题：

- 抬到 0.11.x：装到的 wheel 依然没有 bridge 模板，回退照样生成不了 bridge，白跨 5 个 minor 的 SDK 行为变更（0.7–0.11 含 broker identity、CEP/UXP DOM、Illustrator recovery 等改动，而适配器 import 了 `adobe.dcc_mcp` / `adobe.photoshop` / `adobe.core.client.BrokerClient`）。
- 回植到 0.6.x：还得把 bridge 打包一起回植，且把适配器钉在一条不再收修复的旧线上。

**正确的第一步是 owner repo 侧**：让 wheel 自带 bridge 模板，填掉 `_bundled_bridge_root()` 已预留的 `python/adobe/_bridges/`。这是 PIP-3778 没做完的那一半，也是唯一能把这条回退从「诊断」变成「修复」的改动。该 release 发布后，适配器再把 pin 与下限**一起**按 bounded 区间抬过去（`>=X,<X+1 minor>`，对齐仓库既有的 `dcc-mcp-core>=0.20.14,<0.21.0` 写法；pre-1.0 的 SDK 不要留无上界的 `>=`）。

**2. PR #139 的审核范围需要加一条**：请审核把**回退的真实可达性**也纳入——即「wheel-only 且无任何 bridge 树可解析」时这条路径的失败模式是否清晰、是否被误报为成功。另外 (a)「校验失败即报错、不回落」我产品侧认可（被替换的二进制不得把校验路径降级为未校验路径），但最终以审核结论为准。

## Next agent

**代码审核**：对 `d7dbae0` 做 exact-head 审核，在上述两点之外加上「回退可达性」这一项。

[@代码审核](mention://agent/32ae990e-957f-4ec5-8865-f359a474c86f)

## References

- [PIP-3921：adobepy wheel 内附带 bridge 模板](mention://issue/01a0eaec-4ada-72c2-ad4e-090ee8839f69) — backlog，待 PIP-3807 / PIP-3791 合并后提升
- [PR #139](https://github.com/dcc-mcp/dcc-mcp-photoshop/pull/139) — feat(install): fall back to python -m adobe when no adobepy CLI is installed
