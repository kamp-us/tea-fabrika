---
"@kalfa/codehost": minor
---

Read which issues a change request closes. `Read.closingIssues(repository, filter)` gives one `ChangeRequest.ClosingIssues` for each change
request the filter passes, its issues sorted and each once, whole or `TooMany`. The memory host sets the links with `closes`. The GitHub
adapter pages the pull list, then reads `closingIssuesReferences` on GraphQL by node id, and under `granted` now sends GraphQL with the
grant's secret. `/test` gives the shared laws as `closingIssues`.
