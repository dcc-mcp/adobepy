## 背景

[dcc-mcp/adobepy#94](https://github.com/dcc-mcp/adobepy/pull/94)（已合并，main commit `a35c4986`）修复了 flaky 测试 `panicking_mutating_worker_rejects_queued_forward_until_recovery_quiesces`：前向路径原本 `sender.send(outcome)` 先于 `finish_forward`，导致 recovery quiesce（唯一会清 `poisoned` 的地方）晚于结果可见，awaiter 可能在 boundary 仍 `poisoned` 时观察到已完成的 forward。修复把 `finish_forward` 拆出 `settle_forward`，并把 `settle_forward()` 移到 `send` 之前。

## 问题

目前**没有任何已提交的测试**钉住「settle 必须在 send 之前」这条不变量。实现方用注入 50ms 延迟的实验（修复前 50/50 失败、修复后 0/50）坐实了根因，但那是临时实验、**未落库**。若日后有人再次把 `settle_forward` 调回 `send` 之后，这个回归只会以间歇性 CI flake 的形式复现（正是本次要消灭的问题），而不是确定性失败。

## 目标

增加一个**确定性、已提交**的回归测试：一旦前向路径在收敛 boundary 状态之前就交付结果，该测试立即失败（而非依赖调度运气偶发失败）。

## 建议方向（来自代码审核）

在 `BootstrapBlockingBoundary` 上加一个 **test-only 的 settle 钩子或 gate 变体**，让测试能确定性地观察「recovery quiesce 是否发生在结果交付之前」，从而把顺序固化成必然失败的断言。测试应断言：观察到已完成的 forward ⇒ `poisoned == false`（happens-before），且**不依赖 sleep / 调度顺序**。

## 验收标准

- 在 `crates/adobepy-broker` 增加一个已提交测试：把 `settle_forward` 移到 `sender.send` 之后时，测试**确定性失败**（非 flaky）。
- 不使用 wall-clock sleep、不依赖多线程序列运气。
- `cargo test -p adobepy-broker --lib` 全绿；`cargo clippy -p adobepy-broker --all-targets -- -D warnings` 与 `cargo fmt --check` 干净。
- 单个有界 PR，不改生产逻辑（除非加 test-only 钩子所必需）。

## 交付门禁

- Git 作者：`loonghao <hal.long@outlook.com>`。
- PR 标题/正文英文、public-safe、无 AI 署名 footer。
- 实现者不得自审；合并需 代码审核 exact-head ACK + required checks 全绿；合并由 产品与交付 执行。

## References

- 来源：PIP-3283（本修复的跟踪单）
- 修复 PR：[dcc-mcp/adobepy#94](https://github.com/dcc-mcp/adobepy/pull/94)（merged commit `a35c4986`）
