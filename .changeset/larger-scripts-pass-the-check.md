---
"@kalfa/fabsh": patch
---

Larger scripts pass the check of their file and start: a called script that has ended is now counted once, not many times, so fewer scripts are refused as too large to check, or because the check could not show that their fix works. No other answer changes.
