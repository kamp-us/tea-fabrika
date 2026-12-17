---
"@kalfa/diagnostics": patch
---

The "show a diagnostic" guide counts errors with `count + (severity === "error" ? 1 : 0)`, which prints the same at any width. No behavior changes.
