---
"@kalfa/program": patch
---

`terminateChild` now queues one shutdown message for a live child that traps exits before closing its input. Cleanup shares the existing shutdown time with earlier work.
