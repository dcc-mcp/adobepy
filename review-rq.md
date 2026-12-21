## Review — PR #28 (head: `b40340d`)

CI: 7/7 passed | Merge: CLEAN | Review decision: **changes requested**

### 整体评估

方向正确，`pyoxidizer.bzl` 结构清晰，参照 photoshop-python-interpreter 的配置合理。但有两个必须修复的问题：

---

### 1. 必须修复 — `ADOBEPY_WHEEL` 未传时静默通过

`pyadobe/pyoxidizer.bzl` 第 36 行：

```python
if wheel_path:
    exe.add_python_resources(exe.pip_install([wheel_path]))
```

如果 CI 构建时忘记传 `--var ADOBEPY_WHEEL`（或 wheel 路径错误），`VARS.get()` 返回 `None`，这里会静默跳过，产出一个**没有 adobepy SDK 的独立解释器** — 下游下载后运行什么都不会报错，只有 `import adobe` 时才失败，排查成本很高。

应改为显式报错：

```python
wheel_path = VARS.get("ADOBEPY_WHEEL")
if not wheel_path:
    fail("ADOBEPY_WHEEL variable is required")
exe.add_python_resources(exe.pip_install([wheel_path]))
```

### 2. 必须修复 — 缺少 standalone 解释器的 smoke 验证

三个 standalone job 构建了 `adobepy-python` 二进制和 zip 包，但没有任何步骤验证产出物可以正常工作。对比现有 `windows-package` job（有 `smoke_install.ps1`）和 `ci.yml` 的 "Windows package smoke" job，这是一个明显的质量缺口。

在每个 standalone job 的 "Locate build output and package" 步骤后、upload-artifact 前，添加 smoke 步骤（示例 Windows ps1 版，macOS/Linux 同理）：

```
- name: Smoke test standalone interpreter
  shell: pwsh
  run: |
    $exe = Join-Path $buildDir.FullName "adobepy-python"
    & $exe -c "from adobe.photoshop import Photoshop; from adobe.dcc_mcp import adobe_success; print('standalone smoke OK')"
    if ($LASTEXITCODE -ne 0) { throw "standalone interpreter smoke failed" }
```

---

### 3. 建议改进 — macOS/Linux zip 相对路径脆弱

```bash
(cd "$build_dir" && zip -r "$(pwd)/../../../../dist/$package_name.zip" .)
```

`../../../../` 硬编码了 PyOxidizer build 目录的深度。如果将来 PyOxidizer 版本改变目录结构，路径会断裂。建议用绝对路径：`${{ github.workspace }}/dist/$package_name.zip`

---

### 需求确认

- parse_argv = True 已设置 — `adobepy-python /path/xxx.py` 支持
- 三平台 job 结构一致
- resources_location_fallback + $ORIGIN/lib 路径正确，下游可额外 pip install
- contents: write permission 已在 job 级别正确隔离

---

### 下一步

以上 #1 和 #2 修复后重新提交，我会 re-review。修复点都很小，预计一轮即可通过。

**交付报告**：
- PR state: open, mergeable CLEAN
- Head SHA: `b40340d866478972f54fc6bccfbd2b7768262064`
- CI: 7/7 passed
- Review status: **changes_requested**
- loonghao_reviewed_head_sha: `b40340d866478972f54fc6bccfbd2b7768262064`
