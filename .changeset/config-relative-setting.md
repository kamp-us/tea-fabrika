---
"@kalfa/config": minor
---

The new `Setting.relative(rebase)` makes a setting whose value, in a repo file, is written from that file's folder, so a package's own `.<app>/<app>.toml` can name a path next to it. The group calls `rebase(value, folder)` with each repo file's value and its folder (`fabrikalfa/app/`, or an empty text at the root) and uses the value it gives, counted from the repo's root. The result is checked against the setting's type again, a joined list is rebased file by file before it is put together and checked whole, and a flag, a variable and the user configuration set the value as written.
