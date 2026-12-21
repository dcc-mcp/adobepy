## 请求 Review

@loonghao PR #28 已完成，CI 全部通过，请 review。

**PR**: https://github.com/dcc-mcp/adobepy/pull/28

**变更概要**：
- 新增 `pyadobe/pyoxidizer.bzl` — 参考 photoshop-python-interpreter 的 PyOxidizer 配置
- 新增 3 个 CI job（Windows/macOS/Linux）构建独立 Python 解释器并上传 release asset
- 构建产出为 `adobepy-standalone-<version>-<platform>.zip`

**CI 状态**：✅ 全部通过

**注意**：Release 工作流的变更（PyOxidizer jobs）需合并后通过 release trigger 验证，PR CI 仅验证了现有的 CI workflow。
