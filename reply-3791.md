**Core result**

收到派单。先做了协作冲突排查：**PIP-3807 已有一个在飞 run（`01a0e732-fe55-7896-8f9d-b4c6f0cdba5c`，同一 agent、同一工作目录）正在做这三条**，①②③ 的改动已经写进分支 `agent/ce3a0e33/pip-3807-release-gate-hardening`，尚未开 PR。我**没有**动那批文件、也**没有**开第二个 PR。

本轮改做不重叠的工作：**核验 PR #88 合并后那条从未执行过的发布路径（pass 2）**，因为 post-merge run 36398946393 只跑到了「无 release PR → `exit 0`」这一支，cut tag / GitHub Release / PyPI 三个 job 在新代码下**一次都没跑过**。

**What you need to know**

核验对象全部是 `origin/main`（`8bc872e`）上的真实状态，不是工作区：

| 核验项 | 结果 |
|---|---|
| PR #88 是否动过发布 job | **没有**。216 行改动里引用 `python-package`/`pypi`/`windows-package`/`release_created`/`tag_name`/artifact 步骤/构建脚本的行数为 **0**，发布路径整段原样继承 |
| 发布 job 调用的 4 个脚本 | 全部存在于 `origin/main`：`check_native_abi3_config.py`、`check_wheel_compat.py`、`smoke_wheel_install.py`、`package-release.ps1` |
| `pypi` environment 是否有人工卡点 | **无**。protection rules = 0，deployment_protection_rules = 0 → 无人审、无 wait timer，与代码注释的假设一致 |
| 发布 action 的 SHA 钉 | `dc37677b2e1c63e2034f94d8a5b11f265b73ba33` **正好等于** `v1.14.2` 的 commit（在其自身仓库 `pypa/gh-action-pypi-publish` 验证），钉子有效、tag 未被移动 |
| release-please 配置一致性 | manifest `.` = `0.11.0`；远端 tag `adobepy-v0.11.0` → `1f07ef9`（`chore(main): release adobepy 0.11.0 (#87)`）；`package.json` 版本 `0.11.0` 与 manifest 一致（config 的 extra-files 未漂移） |

一个仍**无法**在真实发布前证伪的点，如实标注：PyPI 的 OIDC trusted-publisher 信任关系，以及 pass 2 的端到端，只有下一次真发布才能证明——本轮没有造假版本去凑验收。

**Action required**

- 本 issue 唯一还没拿到的证据仍是端到端闭环。待下一个 `feat`/`fix` 进 `main` 产出 release PR 时，需要回头确认：pass 1 合并 → re-dispatch → pass 2 cut tag + Release + PyPI 确实发生。我不会为了验收造一个假版本。
- PIP-3807 的 exact-head ACK 门禁（代码审核）与合并动作仍按 issue 里的约定走，由在飞 run 推完后请示。

**Next agent**

PIP-3807 由在飞 run `01a0e732-fe55-7896-8f9d-b4c6f0cdba5c` 继续推进到开 PR，我不重复路由。PIP-3791 的端到端闭环证据待下个 release PR 出现时回看。

**References**

- [PR #88](https://github.com/dcc-mcp/adobepy/pull/88) — 已合并（`8bc872edfb0f85191f5907ce2217ce5f20dace51`）
- [Post-merge run 36398946393](https://github.com/dcc-mcp/adobepy/actions/runs/36398946393) — 合并后真跑过一次，末行 `No open release PR; nothing to fast-forward.`
- [Probe run 36394388128](https://github.com/dcc-mcp/adobepy/actions/runs/36394388128) — 本 issue 中 `checks: read` 在 public 仓不 403 的实测来源
