---
"@kalfa/codehost": minor
---

`redeliverer(options)` from `@kalfa/codehost/github/webhook` asks GitHub to send its failed webhook deliveries again. A pass asks once for each delivery of the six `events` that failed and was never tried again, over the App's own delivery list, and a later pass reads only what is new. Passes take turns, and each request goes out at least `pause` after the last one ended, across passes too.
