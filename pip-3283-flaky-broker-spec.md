# PIP-3283 — Flaky broker test: root cause & bounded fix spec

**Test:** `panicking_mutating_worker_rejects_queued_forward_until_recovery_quiesces`
**Crate/file:** `crates/adobepy-broker/src/lib.rs`
**Baseline analyzed:** `origin/main` @ `c885307` (flaky test at `lib.rs:5415`; failing assertion `assert!(!boundary.poisoned.load(Ordering::SeqCst))` at `lib.rs:5507`).
**Status:** root cause confirmed at source level; fix bounded to a single small PR. Implementation blocked on 研发工程 (see Monica issue PIP-3283 comment).

---

## 1. Root cause (confirmed)

`BootstrapBlockingBoundary::execute_inner` finishes work on a `spawn_blocking` thread and delivers the result to the async awaiter over a `oneshot`. The two branches order "finalize boundary state" vs "deliver result" **oppositely**:

```rust
// cleanup branch — finalize BEFORE the result is observable (correct)
if cleanup {
    boundary.finish_cleanup(epoch, matches!(&outcome, Ok(Ok(_)))); // lib.rs:319 (main)
    let _ = sender.send(outcome);                                  // lib.rs:320
} else {
    if failed {
        boundary.poison(epoch);
    }
    let abandoned = sender.send(outcome).is_err();                 // lib.rs:325  <-- result observable HERE
    boundary.finish_forward(epoch, abandoned);                     // lib.rs:326  <-- state finalized AFTER
}
```

Recovery completion — the only place that sets `poisoned = false` for this scenario — happens inside `finish_forward` → `try_finish_recovery` (`lib.rs:217`; `poisoned.store(false)` at `lib.rs:226`, `quiesced.notify_waiters()` at `lib.rs:227`). Because `finish_forward` runs **after** `sender.send(..)` on the forward path, the async awaiter can observe a completed forward **before** the boundary has quiesced.

### Why this ordering exists

`5d18d0e fix(broker): make bootstrap recovery cancellation-safe` (loonghao, 2026-08-27, ancestor of `main`) introduced the current structure. The forward path needs `abandoned = sender.send(outcome).is_err()` to decide whether to poison on drop, which forced `send` before `finish_forward`. The cleanup branch had no such dependency, so it finalizes first. This asymmetry is the seed of the flake.

### Why the test flakes (scheduling trace)

Test flavor: `#[tokio::test(flavor = "multi_thread", worker_threads = 4)]` — real cross-thread race.

1. `panicking` forward poisons epoch 0 (panic path), returns `Err(Panicked)`.
2. `blocker` forward succeeds; `cleanup` runs and sets `recovery_completed = true` in `finish_cleanup` (cleanup finalizes before its result, so this is deterministic — the test awaited `execute_cleanup(..)`).
3. Recovery can only complete when `active_forward == 0 && active_cleanup == 0 && recovery_completed`. For this test the last condition to be met is the **`blocker`'s `finish_forward`** (`active_forward 1 -> 0`).
4. `blocker.await` / `queued.await` in the test resolve once the `oneshot` **result is sent** (`lib.rs:325`), which happens *before* `finish_forward` (`lib.rs:326`). If the test thread reaches `assert!(!poisoned)` before the blocking thread executes `finish_forward`, `poisoned` is still `true` → flake.

This matches the observed signature exactly: fails only on one scheduling-pressured CI cell (ubuntu/py3.8), always at `!boundary.poisoned`, same head green elsewhere.

---

## 2. Fix options (choose one; both are single-PR, low-risk)

### Option B — production reorder (RECOMMENDED, root cause)

Make the forward path finalize **before** delivering the result, mirroring the cleanup path. Split `finish_forward` so accounting + recovery quiesce happen before `send`, and poison-on-abandon happens after `send`:

```rust
} else {
    if failed {
        boundary.poison(epoch);
    }
    // Settle accounting and let recovery quiesce BEFORE the result is observable,
    // so observing a completed forward implies a finalized (non-poisoned) boundary.
    boundary.settle_forward(epoch);            // active_forward -= 1; active_workers -= 1; try_finish_recovery()
    if sender.send(outcome).is_err() {
        boundary.poison(epoch);                // abandoned: nobody observed the mutating forward
    }
}
```

with `settle_forward` extracted from the current `finish_forward` (drop the `failed_or_abandoned` poison prefix; keep `if failed { poison }` at the call site as above).

**Abandon-after-quiesce semantics (must be confirmed by code review):**
- If this forward was the last `active_forward` and a prior cleanup set `recovery_completed`, `settle_forward` completes recovery: `poisoned_epoch = None`, `epoch` advanced `0 -> 1`. A subsequent `poison(0)` (abandoned) is then a **no-op** (`state.epoch == epoch` is false; `poisoned_epoch == Some(0)` is false). This is *correct*: the op succeeded and the boundary already quiesced, so re-poisoning a healthy boundary would spuriously block later forwards.
- If other forwards are still active, recovery does not complete; `poisoned_epoch` stays `Some(0)` and `poison(0)` reasserts `poisoned = true` without resetting `recovery_completed` (poison only resets `recovery_completed` when `poisoned_epoch.is_none()`). Consistent with current fail-closed behavior.

Benefit: the flaky test passes **deterministically without any test change**, and real callers no longer see a spurious `Overloaded` window immediately after a successful forward.

### Option A — test-only determinism (minimal-risk fallback)

Leave production untouched; make the test wait for the real state transition instead of relying on scheduling coincidence. Add, before the `!poisoned` assertion:

```rust
tokio::time::timeout(Duration::from_secs(2), async {
    while boundary.poisoned.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
})
.await
.expect("boundary must quiesce once cleanup and all forwarded workers settle");
assert!(!boundary.poisoned.load(Ordering::SeqCst));
```

Notes:
- Prefer waiting on the `poisoned` transition (bounded) over the `quiesced` `Notify` directly: `Notify::notify_waiters()` does not store permits and a `notified()` future registers only when first polled, so a naive `notified().await` can miss the wake-up. A bounded condition poll avoids that footgun. If the team prefers `Notify`, use `Notified::enable()` to register before checking, or expose a small `wait_until_quiesced` helper on the boundary.
- This satisfies the issue's stated intent ("让该测试不再依赖 wall-clock 或调度顺序") with the smallest blast radius, but retains the production send-before-finalize asymmetry — recommend tracking Option B as a follow-up if A is chosen.

---

## 3. Acceptance criteria

- `cargo test -p adobepy-broker` fully green — all tests, especially the poison/quiesce neighbours:
  - `rollback_error_keeps_boundary_poisoned_and_forward_blocked`
  - `recovery_failure_reaches_a_waiter_that_is_still_within_its_own_deadline`
  - any test asserting `!state.bootstrap_blocking.poisoned` after a successful forward
- The flaky test no longer depends on scheduling: stress it, e.g.
  `for i in $(seq 1 200); do cargo test -p adobepy-broker panicking_mutating_worker_rejects_queued_forward_until_recovery_quiesces -- --exact || break; done`
  (or run the broker suite under repeated/high-parallelism), with zero failures.
- CI `Quick contracts` green across all four cells (ubuntu/windows × py3.8/py3.12).

---

## 4. Delivery gates (unchanged)

- Git author: loonghao `<hal.long@outlook.com>`.
- PR title/body: English, public-safe, no Augment Code / "Generated by" / "opened by" / `Co-authored-by` boilerplate.
- Implementer must not approve their own change. Merge requires 代码审核 exact-head ACK + required checks green; merge executed by 产品与交付.

---

## 5. References

- Failing assertion: `lib.rs:5507` (on `origin/main` @ `c885307`).
- Ordering origin: commit `5d18d0e fix(broker): make bootstrap recovery cancellation-safe`.
- Related recent broker commits referenced in the issue: `5a0a418` (retain poison after rollback), `e97fa26` (slow identity).
- CI evidence: run `35474983213`, job `105982575072` (ubuntu/py3.8).
