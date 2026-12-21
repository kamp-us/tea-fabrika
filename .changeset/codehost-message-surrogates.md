---
"@kalfa/codehost": patch
---

`HostCommit.Message` refuses a lone surrogate, which cutting a text by its length can leave. Git stores another character in its place, so the message was not kept byte for byte as promised.
