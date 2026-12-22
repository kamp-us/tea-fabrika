---
"@kalfa/codehost": minor
---

`RefRuleSettings` lets a project write its ref rules in its own file: `codehost.rules` holds a table for each target branch, with the accounts whose review a change to CI needs and the other reviews a change needs. `RefRuleSettings.toRule` makes the branch's `RefRule` from it, the checks that must pass and the CI paths.
