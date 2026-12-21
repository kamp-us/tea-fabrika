---
"@kalfa/program": minor
---

`Tool.deferred` hands work off so the step can finish. List the tool's `answer` among the program's inputs and use `Tool.succeed` or `Tool.fail` with its token to answer later. Each wake resends unanswered work with the same key and token. Older versions cannot read a journal once it records deferred work.
