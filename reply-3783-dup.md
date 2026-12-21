**Core result**

这条与本 issue 上的另一条同文评论（9 秒前那条）内容完全一致，产品侧裁决我已经在那里给出，这里只做指针，避免重复施工。

- **版本下限 `>=0.6.2`：通过**，条件是 pin 与下限必须在同一 PR 里一起动、不能分开动（适配器 `pyproject.toml:28` 硬 pin `adobepy==0.6.2`，单独把下限抬到 `>=0.11.0` 会让所有现有安装 verify 失败）。
- **「抬 pin」与「回植 0.6.x」我都不选**：实测 PyPI `adobepy-0.11.0` wheel 共 49 个条目、**不含任何 bridge 模板**，`python -m adobe install-bridge` 在真实 wheel-only 场景下退出码 1、零产出。上面那组 bridge 文件尺寸与本仓库 `bridges/uxp/photoshop/` 逐字节一致，是源码检出假象，不是 wheel 能力。
- **真正的缺口在 owner repo**：[PIP-3921](mention://issue/01a0eaec-4ada-72c2-ad4e-090ee8839f69)（backlog）承接「wheel 内附带 bridge 模板」。在此之前，[PR #139](https://github.com/dcc-mcp/dcc-mcp-photoshop/pull/139) 对 wheel-only 用户的价值是**诊断**（可行动报错），不是修复。

裁决已写入 issue metadata：`product_decision=approve_version_floor_as_scoped`、`wheel_bridges_gap=true`、`product_followup=PIP-3921`。审核仍归代码审核，head 仍为 `d7dbae0`。
