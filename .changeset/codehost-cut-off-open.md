---
"@kalfa/codehost": patch
---

`@kalfa/codehost/local`: an open that is cut off, or whose source branch is deleted under it, no longer makes every change request of its repository unreadable. The host records patch set 1 before it saves the change request, so what is left is no change request or a whole one.
