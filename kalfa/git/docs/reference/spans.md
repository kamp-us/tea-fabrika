# Spans

Every call of the service runs in one span named `git.<call>`. Attributes follow OpenTelemetry's version control names
where they exist (`vcs.ref.*`) and `kalfa.git.*` where they do not. No message, name, email, path, line, file content or
URL is ever an attribute. A failed span's exception carries the reason chain, since `GitUnavailable`'s `cause` is its
`reason`; a git that cannot start names the command it was given there, the repository path included, and that command
carries no environment and no secret.

| Span                                                       | Attributes                                                                                                                                                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git.readCommit`                                           | `vcs.ref.head.revision`                                                                                                                                                                                    |
| `git.readRefs`                                             | `kalfa.git.under`, `kalfa.git.refs` (how many)                                                                                                                                                             |
| `git.walk`                                                 | `kalfa.git.include`, `kalfa.git.exclude`, `kalfa.git.commits` (how many)                                                                                                                                   |
| `git.mergeBases`                                           | `vcs.ref.head.revision` (a), `vcs.ref.base.revision` (b), `kalfa.git.bases` (how many)                                                                                                                     |
| `git.isAncestor`                                           | `vcs.ref.base.revision` (ancestor), `vcs.ref.head.revision` (descendant), `kalfa.git.ancestor`                                                                                                             |
| `git.patchId`                                              | `vcs.ref.base.revision`, `vcs.ref.head.revision`, `kalfa.git.patch` when there is one                                                                                                                      |
| `git.rangePatchId`                                         | `vcs.ref.base.revision` (upstream), `vcs.ref.head.revision`, `kalfa.git.base` (the merge base), `kalfa.git.patch`                                                                                          |
| `git.readFile`, `git.readText`                             | `vcs.ref.head.revision`, `kalfa.git.found`, `kalfa.git.bytes` when found                                                                                                                                   |
| `git.diff`                                                 | `vcs.ref.base.revision`, `vcs.ref.head.revision`, `kalfa.git.files`, `kalfa.git.lines` (how many)                                                                                                          |
| `git.editTree`                                             | `vcs.ref.base.revision`, `kalfa.git.changes` (how many), `kalfa.git.tree`                                                                                                                                  |
| `git.writeCommit`                                          | `kalfa.git.tree`, `kalfa.git.parents`, `kalfa.git.commit`                                                                                                                                                  |
| `git.moveRef`                                              | `vcs.ref.head.name`, `vcs.ref.head.revision` (to), `kalfa.git.from` when there is one                                                                                                                      |
| `git.mergeTrees`                                           | `vcs.ref.base.revision` (ours), `vcs.ref.head.revision` (theirs), `kalfa.git.merge_base`, `kalfa.git.tree`, or `kalfa.git.conflicts` (how many paths)                                                      |
| `git.fetch`                                                | `kalfa.git.remote` (`named` or `url`), `kalfa.git.under`, `kalfa.git.credential` (whether one was given), `kalfa.git.refs` on an answer                                                                    |
| `git.rebase`                                               | `vcs.ref.base.revision` (upstream), `vcs.ref.head.revision`, `kalfa.git.onto`, `kalfa.git.commits`, `kalfa.git.commit` (the last), `kalfa.git.conflicts` on a conflict, `kalfa.git.replayed` on every call |
| `git.squash`                                               | `vcs.ref.base.revision` (upstream), `vcs.ref.head.revision`, `kalfa.git.onto`, `kalfa.git.commits`, `kalfa.git.commit`, `kalfa.git.conflicts` on a conflict                                                |
| `git.mergeCommit`                                          | `vcs.ref.base.revision` (ours), `vcs.ref.head.revision` (theirs), `kalfa.git.commit`                                                                                                                       |
| `git.commitEdit`                                           | `vcs.ref.base.revision` (parent), `kalfa.git.changes`, `kalfa.git.commit`                                                                                                                                  |
| `git.seedWorktree`, `git.openWorktree`, `git.takeWorktree` | none                                                                                                                                                                                                       |
| `git.checkWorktree`                                        | `vcs.ref.base.revision` (parent), `kalfa.git.commits` (how many) on an answer                                                                                                                              |
| `git.open`                                                 | `kalfa.git.version`                                                                                                                                                                                        |
| `git.sweep`                                                | `kalfa.git.removed`, `kalfa.git.failed`, `kalfa.git.ended` (`swept`, `unlisted`, `cut` or `skipped`)                                                                                                       |

`kalfa.git.replayed` is `true` when `git replay`'s commits were the answer and `false` otherwise, a conflict, a refusal
and a branch with nothing to do included. The raw calls inside `rebase` and `squash` end no span of their own, and the
caller's message and author are never an attribute. A `git.checkWorktree` ends no span for the calls below it either, since
a failed one would hold what git said of a bundle that is not trusted.
