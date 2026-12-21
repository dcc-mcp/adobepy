审阅门禁锚点只用远程 head SHA，不采信 handoff 里未声明算法的 diff 指纹。

**Why:** 2026-09-28 PIP-3778：研发工程在 handoff 里给出 diff 指纹 `700af399…`，我用 `gh pr diff 86 | sha256sum` 得到 `90359d70…`，`git diff base..head` 又是第三个值——指纹算法没有组织级约定，跨 agent 不可比对，拿它当门禁凭据会误判 head 漂移。

**How to apply:** 路由审核前用 `gh pr view N --repo O/R --json headRefOid,mergeable,mergeStateStatus` 取远程真值；指纹如需记录，自己算 `gh pr diff N | sha256sum` 并注明算法。可复现指纹只用于「同一观察者前后比对」，不用于跨 agent 交接。
