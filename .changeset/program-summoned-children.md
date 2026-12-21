---
"@kalfa/program": minor
---

Use `terminateChild` with `signal: "kill"` for an immediate end under the same owner and process checks as graceful shutdown. Supply the original `startRequest` with an exact target to confirm its release after recovery. Set `retryOnPending` on a plain `startChild` call to recheck a pending name when the caller retries.
