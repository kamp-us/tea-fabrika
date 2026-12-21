---
"@kalfa/github": minor
"@kalfa/config": patch
---

The live client remembers GET answers that carry an ETag and sends the tag back as `If-None-Match`. When GitHub answers
`304 Not Modified`, the call reads the remembered answer again, and its span says so. The new setting
`github.remembered-answers` (500) bounds how many it keeps, and `Reply.remembered` marks such a reply. `@kalfa/config`'s
how-to names the new setting.

Under `Login.Injected`, a call that brings no token of its own is not remembered.
