`tests/bootstrap_transaction.rs` 里的 `host_*` 集成测试在负载下会间歇 `Spawn` 失败（真起 OS 进程 + Windows Job），是 PR #94（PIP-3283）审核时由代码审核点名、建议「另单跟踪」的既有 flake。它们与 PIP-3283 属于同一风险类别。

## 为什么值得单独跟踪

`host_*` 由 `cargo test --workspace` 执行，而 `Quick contracts` job 经 `npm run test:quick → test:rust → cargo test --workspace` 跑到它们；`Windows package smoke` 声明 `needs: [quick, bridges, quality]`。任一 `Quick contracts` 格子挂掉 → `Windows package smoke` 被 skip → release PR 的 auto-merge 无限等待，直到 `STALL_HOURS` 告警。这与 PIP-3283 描述的「flake 决定无人值守发布链路健壮性上限」是同一条链路。

## 现象与证据

- PIP-3283 修复过程中，实现方在 Windows 本机测得 `host_*` 间歇 `Spawn` 失败；改前/改后交错 A/B 同为 3/6，确认与本次修复零耦合、属既有 flake。
- CI 尚未复现：`Quick contracts` 8/8 全绿（含 windows/py3.8、py3.12），见 run 38992902860。
- 这些用例全程不碰 `BootstrapBlockingBoundary`。

## 与 PIP-4540 的边界

PIP-4540「硬化 adobepy-broker 时序脆弱测试」当前范围限定在 `--lib` 单元测试（`src/photoshop_bootstrap.rs` 的 `public_cancel_after_spawn_reaps_...`），验收为 `cargo test -p adobepy-broker --lib` 连续 20 轮全绿。本单指向的是 `tests/bootstrap_transaction.rs` 的**集成测试二进制**，不在其 `--lib` 范围内。二者同类（进程/Job/挂钟断言脆弱），推进时可考虑合并到 PIP-4540 的进程测试硬化工作下。

## 建议方向

- 先在能稳定复现的环境（Windows 高负载，`cargo test -p adobepy-broker --test bootstrap_transaction` 多轮）确认 `Spawn` 失败根因：进程/Job 句柄耗尽、并发 spawn 竞态，还是 bootstrap-helper 进程启动竞争。
- 修根因，不放宽断言语义换取变绿；目标是让用例不再依赖机器负载/时序运气。

## 验收

- `cargo test -p adobepy-broker --test bootstrap_transaction` 在 Windows 高负载下连续多轮全绿（建议 ≥20 轮）。
- `npm run test:quick` 在 windows runner 上稳定通过。
- CI `Quick contracts` 四格稳定通过。

## References

- 来源：PIP-3283 审核 ACK 的「另单跟踪」建议
- 相关：PIP-4540（`--lib` 时序脆弱测试硬化，推进中）
- CI：run 38992902860（8/8 success）
