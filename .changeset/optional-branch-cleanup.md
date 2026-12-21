---
"@kalfa/codehost": minor
"@kalfa/github": minor
---

Add the opt-in `DeleteBranchWriter` and `Write.Write.deleteBranch` for an expected branch head.
GitHub's `branchDeletion(grant)` uses the new `GitHub.Request.singleAttempt` option to skip retries and redirects.
GitHub can still delete a branch that moved between the ref check and DELETE.
