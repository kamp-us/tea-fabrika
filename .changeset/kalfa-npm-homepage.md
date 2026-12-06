---
"@kalfa/diagnostics": patch
"@kalfa/git": patch
"@kalfa/markdown": patch
"@kalfa/config": patch
"@kalfa/github": patch
"@kalfa/codehost": patch
"@kalfa/transport": patch
"@kalfa/ledger": patch
"@kalfa/program": patch
---

npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
