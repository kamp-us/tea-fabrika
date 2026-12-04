---
"@kalfa/codehost": minor
---

Read issues. `Read.issue` gives one issue, `Open` or `Closed` (with why and when it was closed). `Read.issues` gives one page of a
repository's issues by update time, oldest first, and `Issue.Since`, where the next page starts, so a whole read and a catch-up are the
same loop. The memory host holds whole issues (`file` takes an `Issue`, and `changeIssue` edits one). The GitHub adapter reads
`GET /repos/{owner}/{repo}/issues` by keyset paging and drops pull requests. `/test` gives the shared laws as `issueReads`.
