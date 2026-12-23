# About the git adapter

`@kalfa/git/process` runs the git binary, and git reads a lot that the caller never sees: the machine's config, the
repository's config, attributes files, hooks, replacement objects and environment variables. Any of them can change what
a command prints. The adapter's job is to make each call answer the same on any machine, so it pins what it can and
avoids the commands it cannot pin. This page says how, call by call.

## Every command

Every command runs with `--git-dir`, with no replacement objects, no hooks and no config of the machine, and with only
`PATH` and a pinned set of variables in its environment. A commit is written with `hash-object -t commit -w --stdin`,
from the same bytes the memory adapter hashes, so one commit has one id in both. A ref moves with
`update-ref --no-deref`.

## Reading a file

`readFile` walks the tree one folder at a time with `ls-tree -z`, top down, and matches each part of the path to a
listed name by its bytes. No path ever reaches git's command line or stdin, so no pathspec magic (`ls-tree <c> -- :foo`
reads the file `foo`), quoting or path config can act. It asks `cat-file --batch-check` for the file's size, then runs
`cat-file blob <id>`, whose bytes must be exactly that many.

`readFiles` reads many files with the same steps, each run once for all of them: one `ls-tree -z` for each folder on the
way to any path, one `--batch-check` for every size, and one `cat-file --batch` for every content. A content that sits at
several paths is asked for once. git gets object ids on stdin and never a path. Its answer must hold each asked id in
turn, with as many bytes as the size said, or the call fails `GitUnavailable` with `Unreadable`.

| Command                  | Could change what it prints                                                                                                                                                                          | Pinned on the call                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `ls-tree -z <tree-ish>`  | `core.quotePath`, `core.precomposeUnicode`, `core.ignoreCase`, pathspec magic and `GIT_*_PATHSPECS`: each acts only on quoting or on path arguments                                                  | `-z`, and no path argument is ever given |
| `cat-file --batch-check` | none: it prints the stored object's type and size                                                                                                                                                    | nothing more                             |
| `cat-file --batch`       | the same as `cat-file blob`, below                                                                                                                                                                   | none of the flags below is given         |
| `cat-file blob <id>`     | `core.autocrlf`, `core.eol`, `core.safecrlf`, `filter.<driver>.smudge`, `core.attributesFile`, `info/attributes`, `core.bigFileThreshold`: each acts only with `--filters`, `--textconv` or `--path` | none of those flags is given             |

## Making a tree from an edit

`editTree` asks `cat-file --batch-check` for the commit and `<commit>^{tree}`, lists with `ls-tree -z` every folder on a
changed path that the base has, top down, writes each new content with `hash-object -t blob -w --no-filters --stdin`,
and then, deepest folder first, makes each changed folder with `mktree -z`. Each entry no change touches is passed as
the exact bytes `ls-tree` printed, so a name that is not UTF-8, a submodule and an odd mode survive. A folder whose
entries come out the same keeps its id and is never written again, so an edit that changes nothing runs no `mktree`.

Two other ways were ruled out. A temporary index needs a file and a `GIT_INDEX_FILE` for each call, reads the whole tree,
and reads index config (`core.ignoreCase`, `index.*`, `core.splitIndex`). `hash-object -t tree` runs git's fsck in
2.40.1, so `fsck.*` config can change what it accepts, and it would need every name as text. `mktree` reads no config
for the tree it writes, sorts as git does, keeps each name's bytes, and checks that every object it names exists.

| Command                          | Could change what it prints                                                                                                                                                                   | Pinned on the call                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `hash-object -t blob -w --stdin` | `core.autocrlf`, `core.eol`, `core.safecrlf`, `filter.<driver>.clean`, `core.attributesFile`, `info/attributes`, `core.bigFileThreshold`: each acts through `--path` or a file read from disk | `--no-filters`, and no `--path`                               |
| `mktree -z`                      | none: it reads no config for the tree it writes                                                                                                                                               | `-z`, and no `--missing`, so every object it names must exist |

## Merging

On git 2.40 or newer, `mergeTrees` runs `git merge-tree --write-tree --merge-base`. Git 2.39, the oldest a layer opens on, has no
`--merge-base`: it finds the base in the history of the two sides. So there the call writes a small file that says what
the parents of the three commits are, and git reads it in place of their own. Git calls it a graft file
(`GIT_GRAFT_FILE`). It says that the base has no parent and that each side has the base as its only one, so git finds that
base alone, whatever the real history is. The answer is the same as with `--merge-base`, and laws compare the two over
every kind of change, history and file name they list.

- Git is given the asked commits, so a file it moves aside is named by them: `f~<commit id>`. Making two new commits over
  the base would also merge the same trees, but git would then name the file by a made id, and a person's file can hold
  either id in its name.
- `GIT_SHALLOW_FILE` is set to nothing, so a shallow repository's own cuts never replace the parents the file gives.
- Git 2.39 prints a hint about graft files before anything else, and no setting stops it. The adapter leaves the lines
  that begin with `hint:` at the start out of the error text it keeps, so the text is git's own reason.
- The file is in a `kalfa-fetch-*` folder of the git directory, removed after every ending like a fetch's.

Git means to drop graft files in 3.0. Only 2.39 uses one here, and it does not change.

Each command starts with
`-c merge.renames=true -c merge.directoryRenames=conflict -c merge.renormalize=false -c merge.renameLimit=7000`, git's
defaults written out, so a repository's own config never steers a merge. It runs with `GIT_ATTR_SOURCE` set to the empty
tree, so no tree's `.gitattributes` does either. What is left unpinned is `$GIT_DIR/info/attributes`, which a bare
repository can still hold; the program owns its bare repository, so it decides.

Every merge starts in `/`, on the full path of the git directory. Git before 2.41 ignores `GIT_ATTR_SOURCE`, and in a
repository that does not say it is bare it reads the `.gitattributes` of the folder it starts in. A `* merge=union` there
would turn a conflict into a clean merge. One rule holds for every git, so there is no version to get wrong.

## Rebase by replay

On git 2.44 or newer, `rebase` first asks `git replay --advance` to make every new commit at once, in a **scratch ref**
of its own, `refs/kalfa/rebase/<16 hex digits>`, made at `onto` and removed before the call answers,
after a good answer, a failure and an interrupt alike. A process killed mid-call leaves its scratch ref behind, pointing
at `onto`; nothing removes it yet.

The call answers replay's commits only when each is exactly what the merge path would write: the same bytes, checked one
commit at a time against the old author and message, the settings' committer, the parent before it and the tree replay
made. Anything else runs the merge path, as on older git, so the answer is the same either way. Replay writes a
different commit in a few cases, and each one falls back:

- It copies a commit's extra headers.
- It drops the blank lines at the start of a message.
- It writes a committer name the way git's ident does, so a name with a space at either end reads another way. git 2.43
  and later keep a trailing dot. git refuses an empty name, so replay exits 128.
- From git 2.54 it drops a commit that becomes empty, so the call checks the count of replay's commits.

Replay's own settings are pinned on its command line: git 2.53 and newer move the ref themselves unless told to print
the move, and a repository's `i18n.*` keys change the commits it writes. The memory adapter has no git and always takes
the merge path, and so does `squash` on every git. The span's `kalfa.git.replayed` says which path answered a rebase.

## How a fetch runs

**A fresh git directory.** The transfer runs in a git directory made for the call, inside the repository's own, so no
key of the repository's config (`url.<base>.insteadOf`, `remote.<url>.uploadpack`, `credential.helper`, `http.*`) acts on
it. Its object folder borrows the repository's through `objects/info/alternates`, so git asks the remote only for what
is missing. It runs `git fetch --no-tags --no-write-fetch-head --update-shallow` with `transfer.unpackLimit=1`,
`pack.writeReverseIndex=true` (so every git from 2.39 on writes a `.rev` beside each pack, as 2.41 and later do by
default) and `protocol.allow=never`, so only a local path, a `file://` URL, `https` and loopback `http` are reached. Its
refspec writes the remote's refs under `refs/fetched/` in that directory only.

**The strict check.** A plain `git fetch` takes objects that git's own checks refuse, and `fetch.fsckObjects` did not
change that for a bundle on git 2.43. So a strict fetch runs `git index-pack --strict --verify` on each pack in the fresh
directory, inside the remote limit and after every other question. It writes no file, and it also runs the checks git
keeps for the end of a pack, those of `.gitmodules`. A refusal fails before the stow, so nothing was moved in.
Each command of a strict fetch in that directory, the transfer included, runs with `GIT_ALLOC_LIMIT=256m`, the most git
may allocate at once. git does not document the variable, so a law with real git holds that it is obeyed. The
transfer and the check also run with `pack.threads=1`, since each thread holds objects of its own. Neither bounds git's
whole memory, so a program that needs that bounds the process too.

**The stow.** Only after a good answer does the call move each pack into the repository: `.pack`, then `.rev` if git
wrote one, then `.idx` last. The stow is one step that neither the remote limit nor an interrupt cuts, so a fetch that
fails adds nothing and one that answers adds every commit it answered. A reader only uses a pack that has its `.idx`, so
a disk that refuses a rename part way leaves nothing anyone reads.

**Cleaning up.** The folder is removed after every ending, each removal bounded by `limits.kill`, and a removal that
fails never changes what the call answered. A call ends within `limits.remote`, plus two `limits.kill` waits, plus the
stow: a transfer that ignores the first signal holds its own scope for one wait, and the removal waits at most another.
A hard kill of the process leaves one `kalfa-fetch-*` folder, which git ignores. A merge on git before 2.40 makes such a
folder too, and a hard kill can leave it the same way. The next layer that opens removes each
such folder that is `limits.stale` old or older. That sweep removes no link, no file and no folder of another name, and
counts a folder it could not look at or remove as failed on its span.

**The credential.** git gets the credential through its credential helper, for that one transfer only. The helper is a
fixed text that holds no secret. It reads the credential from an extra input, descriptor 3 of the one `git fetch` child,
and prints it only when git asks with the protocol and the host the fetch was given, once, and only for `get`, so a
redirect to another host or port gets none. The credential is on no command line and in no environment, file, socket,
span, log or failure. git's stderr is scrubbed of both values as it streams, before it is kept in `FetchFailed`, and
the bytes handed to the descriptor are zeroed after the child is gone, whatever the ending.
