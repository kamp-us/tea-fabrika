---
"@kalfa/os": minor
---

`sentTo` says of each message, sent or still waiting, whether it is a `wake` or a `request`. A wake holds nothing: a
program gets one when it starts, and one from its host when there is news. The new field is `kind`.
