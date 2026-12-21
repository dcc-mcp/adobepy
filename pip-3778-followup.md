## 背景

PIP-3778 的实现落在 owner repo `dcc-mcp/adobepy`（[PR #86](https://github.com/dcc-mcp/adobepy/pull/86)），
为 wheel 增加了纯 Python 入口 `python -m adobe`（`doctor` / `install-bridge` / `broker`）。
但该 PR **不能单独闭环用户症状**，因为桥接调用方在适配器侧：适配器仍然只按可执行文件方式
调用 `adobepy` CLI，wheel-only 安装场景里该可执行文件不存在。

## 需要做的事（owner repo: `dcc-mcp/dcc-mcp-photoshop`）

1. **CLI 解析增加纯 Python 回退**：当 `ADOBEPY_CLI` 未设置且 PATH 上没有 `adobepy`
   可执行文件时，改用 `<sys.executable> -m adobe install-bridge <host> --dest <staging> --json`
   生成 UXP bridge；`--json` 字段与 Rust CLI 已逐字节对齐（destination / config 原样回传），
   因此回退路径对下游契约透明。
2. **修正预检/桥接阶段的报错文案**：落地位置为
   `src/dcc_mcp_photoshop/install_planning.py:228` 的
   `"A supported adobepy CLI is required to stage the UXP bridge"`，目前未写清去哪获取。
   应改为指向 GitHub Release 平台包 `adobepy-<version>-windows-x64.zip`，
   并在 `ADOBEPY_CLI` 未设置时提示先跑 `python -m adobe doctor`。

## 验收标准

- 仅 `pip install adobepy`（无 GitHub Release 平台包、无 `ADOBEPY_CLI`）的 Windows venv 中，
  `dcc-mcp-photoshop install` 的 bridge 阶段要么成功生成 bridge，要么报错中给出可点击的
  下载地址与 `python -m adobe doctor` 指引 —— 不允许只剩 `FileNotFoundError`。
- 适配器已安装官方 `adobepy` 二进制时，仍优先使用二进制，行为不回退（校验和核验路径不变）。

## 排期约束

创建时为 backlog：同批 PIP-3777 正在 `dcc-mcp/dcc-mcp-photoshop` 上施工，避免同仓并发冲突。
待 PIP-3777 合并后再提升为 todo。
