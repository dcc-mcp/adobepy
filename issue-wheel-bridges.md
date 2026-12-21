## 背景

PIP-3783（适配器侧 `python -m adobe` 回退）实跑时暴露了一个跨仓缺口：`python -m adobe install-bridge` 的入口点虽然在 adobepy 0.11.0 的 wheel 里，但 **wheel 本身不携带任何 bridge 模板**，因此纯 pip 安装场景里它无法生成 bridge。

实测证据（adobepy 0.11.0 PyPI wheel，无 Release 平台包、无 `ADOBEPY_BRIDGES_DIR`、无 `ADOBEPY_HOME`、cwd 不在源码树内）：

```text
$ python -m adobe install-bridge photoshop --dest D --token T --json
adobepy bridge templates not found.
probed: wheel bridge assets (not bundled in this install), source checkout (no repository root found)
EXIT=1
```

- PyPI `adobepy-0.11.0-py3-none-any.whl` 共 49 个条目，只有 `adobe/` 包与 dist-info，**没有任何 `.ts` / `.jsx` / `.js` 资源**。
- `python/adobe/cli.py:145` 的 `_bundled_bridge_root()` 已经在探测 `adobe/_bridges`，但仓库里**没有任何构建步骤会生成它**（git 中不存在，`justfile` / `pyproject.toml` / `scripts` / `packaging` 均无引用）——目前是一个恒为空的钩子。
- 适配器 `dcc-mcp-photoshop` 侧同样不自带 bridge 模板。

结果：wheel-only 用户从 PIP-3783 只能得到**可读的报错**（诊断价值），拿不到 bridge（无修复价值）。bridge 模板目前只存在于 Release 平台包（该包同时自带 Rust CLI，因此回退对它无意义）或源码检出（非用户场景）。

## 需要做的事（owner repo: dcc-mcp/adobepy）

让 wheel 自带 bridge 模板，填掉 `_bundled_bridge_root()` 已预留的 `python/adobe/_bridges/`：

1. 在打包流程里把**已构建**的 bridge 树（`bridges/uxp/*`、`bridges/cep/*`，需含 `npm run uxp:build` / `npm run cep:build` 产出的 `dist/`）复制进 `python/adobe/_bridges/`，并纳入 wheel 的 package-data。
2. CI 构建顺序必须先 `npm ci` + 构建 bridge，再构建 wheel，保证 `pip install adobepy` 拿到的是已构建产物。
3. `python -m adobe doctor` 应把 `adobe/_bridges` 报告为可用来源（现在恒报 "wheel bridge assets (not bundled in this install)"）。
4. 记录 wheel 体积影响（单个 UXP bridge 的 `dist/main.js` 约 47 KB、`main.js.map` 约 90 KB）。

## 验收标准

- 干净 venv 中仅执行 `pip install adobepy==<X>`（无 Release 平台包、无 `ADOBEPY_*`、cwd 不在源码树内），
  `python -m adobe install-bridge photoshop --dest D --token T --json` **退出码 0**，且 D 下产出完整 UXP bridge 树（`manifest.json` / `index.html` / `src/` / `dist/` / `adobepy.config.js`）。这是当前必然失败的同一条命令。
- `python -m adobe doctor` 的 bridge 探测列表里出现 `adobe/_bridges` 且判定为可用。
- 该 release 发布后，由适配器侧把 pin 与版本下限**在同一个 PR 里一起**抬到该版本（bounded，形如 `>=X,<X+1 minor>`），见 PIP-3783 的产品结论。

## 排期约束

创建时为 backlog：`dcc-mcp/adobepy` 上 PIP-3807（release gate hardening）与 PIP-3791（release-please publish）正在施工，本 issue 会改动打包与 CI，避免同仓并发冲突。待其合并后提升为 todo。
