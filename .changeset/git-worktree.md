---
"@kalfa/git": minor
---

The new entry point `@kalfa/git/Worktree` gives a program you do not trust a private worktree and takes its exact contents back out. `seed` and `open` put one commit into a prepared folder, with no older history, no remote and no login. `take` reads the commits, the index and the files as one bundle and runs no hook, filter or other program the worktree names. `check` brings that bundle into your repository by a strict fetch and answers a `Snapshot`, or fails `Refused` with a reason and no text of the worktree. The reason tells a new executable, a changed mode, a link or a submodule (`mode`), a name (`path`) and text that is not UTF-8 (`text`) apart.
