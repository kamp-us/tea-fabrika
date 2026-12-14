---
summary: Which of 52 facts that the folder tree, fabsh and prototype answers borrow from Unix and POSIX, Plan 9, Erlang/OTP, Discord, Slack, Python, JavaScript, git, npm, Inferno and the join calculus are true, read from each maker's own documents; 37 true, 4 partly true, 1 false as worded, 10 that no official page confirms; every claim cited
---

# Are the facts the folder tree, fabsh and prototype answers borrow true?

Question (for https://github.com/kamp-us/tea-fabrika/issues/3601): three answers lean on facts about other systems.
They were stated from memory during the design work. Which are true, according to each maker's own documents?

The three answers:

- The folder tree answer: https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706
- The fabsh answer: https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304
- The prototype answer: https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060

Read on 2026-12-14. Line numbers are lines of the exact text posted on GitHub, kept as `posted-now.md` for each
answer. A design choice of ours ("we do it as Unix does") is not a fact to check. The thing it says Unix does is.

How to read this file:

- **Quotes** are short and come from the page linked in the same row.
- **"Could not confirm"** means no official page says it. It does not mean the claim is false.
- **"Partly true"** means a part of the sentence holds and a part does not, or the page says less than the sentence.
- Facts are counted once. Two facts sit in two answers (16 and 37), so the per-answer counts add up to 54 mentions
  of 52 facts.
- The earlier check of 30 facts for the flow design,
  https://github.com/kamp-us/tea-fabrika/issues/3494 (file `.kalfa/research/flow-borrowed-claims.md` on the branch
  `research/flow-borrowed-claims`), settles none of these as a whole. Two rows lean on its claims 4, 6 and 17 for part
  of the page (8 and 9). Everything else was read fresh.

## The 52 facts

Counts: the folder tree answer has 44 facts (1 to 44), the fabsh answer has 7 (45 to 51), the prototype answer has 3
(52, plus 16 and 37 that it shares with the tree answer).

### The folder tree answer (issue 3571)

1. L54: "The model here is Slack, not Discord: one user per project". Slack gives a person one account per workspace.
2. L54: the same sentence. Discord has one user across every server (global users).
3. L56: "In Unix a directory is one kind of thing".
4. L56: "a Discord category is a channel of another type".
5. L56: "The word folder belongs to Unix and everyday talk only."
6. L70: "A room name has no spaces. Discord works that way too."
7. L77: "it is how Unix does it (a name and an inode number)".
8. L77: "how Erlang does it (a registered name points at a process id)".
9. L77: "how Discord does it (a channel has a fixed id, a type and a name that can change)".
10. L78: "the name is the fixed part and the id (its hash) moves with each version, as a branch name and a commit do."
11. L88: "Unix differs here (the execute bit)."
12. L108: "`ps` draws the tree from it, as `pstree` does."
13. L110: "Not borrowed from Unix: writing into `/proc` to control a process, and device files."
14. L149: "Unix-like: owner, group, everyone, each read, write or nothing" and "Unix has a third bit for it".
15. L149: "Discord has a separate use-commands permission per channel."
16. L151: "Unix runs a profile's lines as if the person typed them." (also prototype answer L194)
17. L154: "Unix would say whoever started it."
18. L174: "as a Discord channel stays synced with its category, until someone changes the channel itself."
19. L177: "Discord asks at this point, and a shell cannot."
20. L131: "Reopening a room shows the talk from its limited days to everyone, as Discord does."
21. L133: "the new member reads the earlier talk, as in a Discord group."
22. L194: "Unix orders" (a bare command name is found by searching in order).
23. L194: "shadowing is its known trap."
24. L194: "Erlang orders and ships a tool to report the clashes that causes."
25. L194: "Discord shows two bots with one command name side by side, never ordered."
26. L197: "Unix keeps the current folder off its search path for this reason".
27. L197: "Erlang cannot call a file until it is loaded".
28. L197: "Discord has no command until someone registers it."
29. L201: "as Python's import finds `land.py`".
30. L203: "Python and JavaScript have an alias on the import line." First half: Python.
31. L203: the same sentence, second half: JavaScript.
32. L227: "Unix refuses a rename across two file systems and makes it copy and delete".
33. L227: "Erlang promises order only between two processes, never across nodes".
34. L227: "nothing orders two Discord servers against each other."
35. L255: "Erlang's two-version limit" (a module has at most two versions in memory).
36. L255: "Erlang's two-version limit exists to save memory".
37. L289: "In Haskell, Scala and Effect, `Either` means one or the other". (also prototype answer L162)
38. L289: "The research name is a join pattern from the join calculus."
39. L295: "how a child restarts is said by its owner, the flow or the root, as an Erlang child spec does."
40. L308: "its package name is `@kalfa/fabos`, in lowercase because npm allows no capital letters."
41. L310: "We are a hosted operating system, in the sense of Inferno" (Inferno can run hosted).
42. L310: "in the sense of Inferno and Erlang/OTP" (Erlang/OTP is described as an operating system).
43. L311: "Erlang's two base parts are `kernel` and `stdlib`".
44. L90: "`flow` is the program that runs it, as `bash script.sh` does."

### The fabsh answer (issue 3508)

45. L71: bash's `a ; b` runs the two commands one after the other (row "`a ; b` | Two lines").
46. L72: bash's `a && b` runs `b` only if `a` succeeds.
47. L73: bash's `a || b` runs `b` only if `a` fails.
48. L74: bash's `a &` runs `a` in the background and the prompt comes back at once.
49. L75: bash's `$(a)` is replaced by what `a` prints.
50. L112: "the way Discord shows a failed slash command only to the person who typed it."
51. L130: "the way `git push` does not wait for CI."

### The prototype answer (issue 3573)

- 16 (L194), the Unix profile fact, is shared with the folder tree answer.
- 37 (L162), the `Either` fact, is shared with the folder tree answer.
- 52. L205: "The answer is an input to `t7` itself, as Erlang does it."

## The answer

- **37 are true.** Three of those carry a caveat: 13, 16 and 51.
- **4 are partly true:** 17, 25, 27 and 33.
- **1 is false as worded:** 5 (minor, a word).
- **10 have no official page that confirms them:** 6, 20, 21, 23, 26, 34, 36, 42, 50 and 52. Nothing found
  contradicts them, except as noted for 42 and 34.

Per answer: the folder tree answer has 44 facts (31 true, 4 partly, 1 false, 8 not confirmed). The fabsh answer has 7
(6 true, 1 not confirmed). The prototype answer has 3 (2 true, shared; 1 not confirmed).

The ones to fix or handle with care:

- **5 (false as worded).** Unix's own standard says "directory" and never "folder". The tree answer L56 leans on it:
  "The word folder belongs to Unix and everyday talk only." Decision 0123 line 46 has it as a rule about our own
  words: "The word folder is for Unix and everyday talk. Our container is a room." The rule stands. Only the word is
  off: directory is Unix's word, and folder is everyday talk.
- **13 (true, with a caveat).** illumos, a Unix, and Plan 9 both let you control a process by writing to its `ctl`
  file in `/proc`. Linux does not: most of its `/proc` is read-only, and the writable files tune settings, they do
  not signal a process. So the thing the answer says it does not borrow is real, and a reader who knows only Linux
  has never seen it. Tree answer L110. No decision carries it.
- **17 (partly true).** Unix lets a process signal another when the user IDs match, not when it is "whoever started
  it". Tree answer L154, the weak-point Take. No decision carries it.
- **25 (partly true).** Discord allows two apps to have the same command name. No page says how the picker shows them
  or that it never orders them. Tree answer L194. No decision carries it.
- **27 (partly true).** In Erlang's default mode, the first call to a module that is not loaded makes the system find
  its file and load it, and the search starts in the current working directory. Only in embedded mode, the mode
  Erlang recommends for a release, is such a call an error. So in its default mode Erlang does the thing this sentence
  says it cannot do. Tree answer L197 and decision 0127 lines 17 to 19, where it is one of three borrowed reasons for
  the rule that a bare name never finds a file. The rule's own reason, the `land` clash, does not need it.
- **33 (partly true).** Erlang promises order for signals from one process to one other process. The same paragraph
  talks about sending between nodes ("over the distribution") and puts no node limit on the promise: it says only
  that a signal can be lost there. So "never across nodes" is not on the page, and it reads as wrong for a pair of
  processes on two nodes. What is not promised is order between different senders. Tree answer L227. No decision
  carries it.

Not confirmed, and what to do about each:

- **6, 20, 21, 50** are Discord client behavior that Discord has not written in its developer docs, and its support
  site refuses automated reads. They rest on what people see in the app. Tree answer L70, L131, L133 and fabsh answer
  L112. Decision 0123 line 45, 0124 lines 36 to 37 and 0138 line 28 carry the rules themselves without the Discord
  claim, so nothing there needs a change.
- **23, 26, 36** are reasons ("a known trap", "for this reason", "to save memory"). The pages confirm the facts
  under them and state no reason. Tree answer L194, L197, L255. Decision 0127 line 9 and lines 17 to 18 carry 23 and
  26 as written.
- **34** is a negative ("nothing orders two servers") that no page can settle. One page leans against it: a gateway
  connection numbers events in one order across every server it serves.
- **42** Erlang's own page calls OTP "middle-ware", not an operating system. The Inferno half (41) is true.
- **52** no page says anything about how Erlang addresses a supervisor's children. Decision 0125 line 16 carries it.

## Each fact, with its source

### Slack, Discord and git

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 1 | True | A Slack account belongs to one workspace. The same email makes a separate account in each. Caveat: an Enterprise organization can merge matching accounts, so the one-per-workspace model is the plain one. | https://slack.com/help/articles/212675257-Join-a-Slack-workspace: "you'll have separate Slack accounts for each one"; merge: https://slack.com/help/articles/115002532808-Migrate-workspaces-to-an-Enterprise-organization: "choose to merge them" |
| 2 | True | A Discord user is one entity across the platform, and a server only has members of it. | https://docs.discord.com/developers/resources/user: "Users can spawn across the entire platform, be members of guilds" |
| 4 | True | A category is a channel with type 4. | https://docs.discord.com/developers/resources/channel: "GUILD_CATEGORY 4 an organizational category that contains up to 50 channels" |
| 6 | Could not confirm | The API only limits a channel name to 1 to 100 characters. It says nothing about spaces for channels. (Command names are different: chat commands cannot have spaces, user and message commands can.) The support page on channel names was not reachable. | https://docs.discord.com/developers/resources/channel: "name ... 1-100 character channel name" |
| 9 | True | A channel has an `id` (a snowflake), a `type`, and Modify Channel takes a new `name`. The docs never say the id cannot change, but nothing lets you set it. Claim 17 of the earlier file also read the channel types. | https://docs.discord.com/developers/resources/channel: "id snowflake the id of this channel"; Modify Channel: "name string 1-100 character channel name" |
| 10 | True | A commit is named by a hash of its contents and cannot change. A branch is a name whose head moves forward with each commit. | https://git-scm.com/docs/gitglossary: "The tip of the branch is referenced by a branch head, which moves forward as additional development is done"; "It is uniquely identified by the SHA-1 of its contents. Consequently, an object cannot be changed." |
| 15 | True | The `USE_APPLICATION_COMMANDS` permission exists, and it is one of the permissions a channel overwrite can set. | https://docs.discord.com/developers/topics/permissions: "Allows members to use application commands, including slash commands and context menu commands."; "Overwrites can be used to apply certain permissions to roles or members on a channel-level." |
| 18 | True | A channel is either synced with its category or not. A synced channel follows the category. Changing one permission on the channel itself stops the sync. Read from the Internet Archive copy of Discord's support page, because the live site refuses automated reads. | https://support.discord.com/hc/en-us/articles/115001580171-Channel-Categories-101: "A synced channel will have permissions that completely match that of the category."; "if you change an individual permission on the channel level, it will then show that the channel is not synced" |
| 19 | True | When a channel is moved into a category, Discord asks whether to sync the permissions. Same archive copy. | https://support.discord.com/hc/en-us/articles/115001580171-Channel-Categories-101: "you'll be asked if you want to sync the permissions" |
| 20 | Could not confirm | `READ_MESSAGE_HISTORY` is a permission, so history is read by permission. No page says what a channel shows to a new reader after it is opened up again. | https://docs.discord.com/developers/topics/permissions: "Allows for reading of message history" |
| 21 | Could not confirm | A message type for "recipient added" exists, and the API can add a person to a group DM. No page says that every member sees an invite event or that a new member reads the earlier talk. The support page on group chats was not reachable. | https://docs.discord.com/developers/resources/message (type `RECIPIENT_ADD`, value 1); https://docs.discord.com/developers/resources/channel: "Adds a recipient to a Group DM using their access token." |
| 25 | Partly true | Two apps may have commands with the same name. No page says how the command picker lists them, or that it never orders them. | https://docs.discord.com/developers/interactions/application-commands: "Multiple apps can have commands with the same names" |
| 28 | True | A command exists only after an app registers it, and registering is an HTTP call. Discord's own client may ship a few built-in commands, and no developer page covers those. | https://docs.discord.com/developers/interactions/application-commands: "Commands can only be registered via HTTP endpoint." |
| 34 | Could not confirm | No page says anything about order across servers. One page points the other way: a gateway connection gives every event one sequence number, across all the servers it serves. That is delivery order on one connection, not an order of the data. | https://docs.discord.com/developers/events/gateway: "The s field represents the sequence number of the event, which is the relative order in which it occurred." |
| 50 | Could not confirm | Discord's developer docs say an app can send a reply "that only the user can see" (ephemeral). They say nothing about what the app shows when a command fails. Discord's support pages refused the read. | https://docs.discord.com/developers/interactions/receiving-and-responding: "send a message that only the user can see" |
| 51 | True, with a caveat | `git push` updates remote refs and sends data. CI is a separate system that GitHub starts on an event, so the push does not wait for it. Caveat: a server-side `pre-receive` hook runs during the push, so a push can wait for a hook, not for CI. | https://git-scm.com/docs/git-push: "Updates one or more branches, tags, or other references in one or more remote repositories"; https://docs.github.com/en/actions/concepts/workflows-and-actions/workflows: "will run when triggered by an event in your repository" |

### Unix, POSIX and Plan 9

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 3 | True | POSIX defines a directory as a file of a kind. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap03.html: "Directory: A file that contains directory entries." |
| 5 | False as worded | POSIX's definitions use "directory". The word "folder" does not occur on its definitions page (0 hits in chapter 3). The word is everyday and desktop talk. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap03.html: "Directory: A file that contains directory entries." |
| 7 | True | A directory entry ties a filename to a file, and `struct dirent` holds the file serial number (the inode number) and the name. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/dirent.h.html: "ino_t d_ino File serial number."; "char d_name[] Filename string of entry."; https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap03.html: "An object that associates a filename with a file." |
| 11 | True | Whether a file can run is a permission bit on the file, `x`, that its owner can set by hand with `chmod`. | https://pubs.opengroup.org/onlinepubs/9699919799/utilities/chmod.html: "The perm symbols r, w, and x represent the read, write, and execute/search portions of file mode bits" |
| 12 | True | `pstree` draws running processes as a tree. | https://gitlab.com/psmisc/psmisc/-/raw/master/doc/pstree.1: "pstree shows running processes as a tree." |
| 13 | True, with a caveat | On illumos, which calls itself "a Unix operating system", a process's `ctl` file in `/proc` is write-only, and a `PCKILL` message written to it sends a signal. Plan 9: writing words such as `kill` to a process's `ctl` file controls it. Caveat: Linux differs. Most of its `/proc` is read-only and a few files tune settings, such as the out-of-memory score. Nothing there signals a process. Device files exist in POSIX as special files. | https://illumos.org/man/5/proc: "A write-only file to which structured messages are written directing the system to change some aspect of the process's state or control its behavior"; "a signal is sent to the process with semantics identical to those of kill(2)"; https://illumos.org/: "illumos is a Unix operating system"; https://9p.io/magic/man2html/3/proc: "Textual messages written to the ctl file control the execution of the process."; https://man7.org/linux/man-pages/man5/proc.5.html: "Most of the files in the proc filesystem are read-only, but some files are writable"; https://man7.org/linux/man-pages/man5/proc_pid_oom_score_adj.5.html: "adjust the badness heuristic used to select which process gets killed"; POSIX chapter 3: "Block Special File: A file that refers to a device." |
| 14 | True | Unix modes are read, write and execute, kept three times: for the owner, the group and others. Execute is the third bit. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/sys_stat.h.html: "S_IRWXU Read, write, execute/search by owner."; same for group (`S_IRWXG`) and others (`S_IRWXO`) |
| 16 | True, with a caveat | A login shell reads a profile file and runs its commands. The manual does not use the words "as if typed", and the commands run inside the shell itself. | https://www.gnu.org/software/bash/manual/html_node/Bash-Startup-Files.html: "it first reads and executes commands from the file /etc/profile" |
| 17 | Partly true | The kernel's rule for sending a signal is about user IDs, not about who started the target. An unprivileged sender needs the same user ID as the target. A privileged sender may signal any process. | https://pubs.opengroup.org/onlinepubs/9699919799/functions/kill.html: "the real or effective user ID of the sending process shall match the real or saved set-user-ID of the receiving process" |
| 22 | True | A command name with no slash is searched for in the `PATH` list from beginning to end. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap08.html: "The list shall be searched from beginning to end, applying the filename to each prefix"; https://www.gnu.org/software/bash/manual/html_node/Command-Search-and-Execution.html: "Bash searches each element of $PATH for a directory containing an executable file by that name." |
| 23 | Could not confirm | The order is documented. That shadowing is "a known trap" is not on any manual page read. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap08.html (search order only) |
| 26 | Could not confirm | POSIX says a `PATH` entry of zero length means the current directory, and calls that a legacy feature. It states no reason. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap08.html: "A zero-length prefix is a legacy feature that indicates the current working directory." |
| 32 | True | `rename` fails with `EXDEV` across file systems where links between them are not supported. `mv` then copies the tree and removes the source. | https://pubs.opengroup.org/onlinepubs/9699919799/functions/rename.html: "The links named by new and old are on different file systems and the implementation does not support links between file systems."; https://pubs.opengroup.org/onlinepubs/9699919799/utilities/mv.html: "The file hierarchy rooted in source_file shall be removed."; Linux: https://man7.org/linux/man-pages/man2/rename.2.html: "not on the same mounted filesystem" |
| 44 | True | `sh` takes a file of commands as its first operand and runs it. | https://pubs.opengroup.org/onlinepubs/9699919799/utilities/sh.html: "command_file: The pathname of a file containing commands." |
| 45 | True | `;` runs commands in turn. | https://pubs.opengroup.org/onlinepubs/9699919799/utilities/V3_chap02.html (2.9.3 Lists): "Commands that are separated by a ';' shall be executed sequentially." |
| 46 | True | `&&` runs the second command only on exit status zero. | same page (AND Lists): "If its exit status is zero, command2 shall be executed" |
| 47 | True | `\|\|` runs the second command only on non-zero status. | same page (OR Lists): "If its exit status is non-zero, command2 shall be executed" |
| 48 | True | `&` starts the command and the shell does not wait for it. | same page (Asynchronous Lists): "the shell shall not wait for the command to finish before executing the next command" |
| 49 | True | `$(command)` is replaced by the command's standard output. | same page (2.6.3): "The shell shall expand the command substitution by executing command in a subshell environment" |

### Erlang/OTP and Inferno

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 8 | True | `register/2` ties a name to a pid (or a port). Claims 4 and 6 of the earlier file cover the rest of this page. | https://www.erlang.org/doc/apps/erts/erlang.html#register/2: "Registers the name RegName with a process identifier (pid) or a port identifier in the name registry." |
| 24 | True | The code path is searched in order. `code:clash/0` reports modules with the same name in more than one place. | https://www.erlang.org/doc/apps/kernel/code.html: "Searches all directories in the code path for module names with identical names and writes a report to stdout."; "which it searches sequentially" |
| 27 | Partly true | In the default (interactive) mode, a call to a module that is not loaded makes the code server find its file on the code path and load it, and the code path starts with the current working directory. Only in embedded mode is such a call an error. So the sentence holds for embedded mode and is the wrong way round for the default. | https://www.erlang.org/doc/system/code_loading.html: "In interactive mode, code is searched for in a code path and loaded when first referenced."; https://www.erlang.org/doc/apps/kernel/code.html: "the code server searches for and tries to load that module"; "In embedded mode, modules are not auto-loaded. Trying to use a module that has not been loaded results in an error."; "Initially, the code path consists of the current working directory" |
| 33 | Partly true | The one ordering promise is per sender and receiver. The page does not limit it to one node: the sentence just before it is about sending between nodes, and says only that signals can be lost there. The page does not mention an order between different senders. | https://www.erlang.org/doc/system/ref_man_processes.html: "if an entity sends multiple signals to the same destination entity, the order is preserved"; "When communicating over the distribution, signals can be lost if the distribution channel goes down." |
| 35 | True | A module can exist as current and old code. A third load purges the old one and ends processes still in it. | https://www.erlang.org/doc/system/code_loading.html: "The code of a module can exist in two variants in a system: current and old." |
| 36 | Could not confirm | The page gives the limit and gives no reason. Memory is not mentioned. | https://www.erlang.org/doc/system/code_loading.html (no sentence on why) |
| 39 | True | The `restart` rule is a field of a child's specification, which the supervisor holds. | https://www.erlang.org/doc/apps/stdlib/supervisor.html: "restart defines when a terminated child process must be restarted." |
| 41 | True | Inferno runs as an application under another operating system, which it calls hosted Inferno. It is described as a distributed operating system. | https://github.com/inferno-os/inferno-os/blob/master/man/1/emu: "The emulator runs as an application under the machine's native operating system"; https://github.com/inferno-os/inferno-os (README): "Inferno is a distributed operating system" |
| 42 | Could not confirm | Erlang's home page describes OTP as libraries and design principles that give "middle-ware". It does not call OTP an operating system. | https://www.erlang.org/: "OTP is set of Erlang libraries and design principles providing middle-ware" |
| 43 | True | A minimal OTP release is Kernel and STDLIB. | https://www.erlang.org/doc/system/release_structure.html: "The minimal release based on Erlang/OTP consists of the Kernel and STDLIB applications" |
| 52 | Could not confirm | No page says that Erlang sends to a process itself and never through a supervisor to its child. The supervisor module has no call that forwards a message. The sentence is a design reading, not a documented fact. | https://www.erlang.org/doc/apps/stdlib/supervisor.html (no such call) |

### Python, JavaScript, npm and the join calculus

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 29 | True | A Python module's file name is its module name plus `.py`. | https://docs.python.org/3/tutorial/modules.html: "The file name is the module name with the suffix .py appended." |
| 30 | True | `import x as y` and `from x import a as b` both exist. | https://docs.python.org/3/reference/simple_stmts.html: "If the module name is followed by as, then the name following as is bound directly to the imported module." |
| 31 | True | `import { a as b } from "m"` exists. | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/import: `import { export1 as alias1 } from "module-name";` |
| 37 | True | In all three, `Either` is a value of one of two cases, `Left` or `Right`. | https://hackage.haskell.org/package/base/docs/Data-Either.html: "The Either type represents values with two possibilities"; https://www.scala-lang.org/api/current/scala/util/Either.html: "Represents a value of one of two possible types"; https://effect.website/docs/data-types/either/: "The Either data type represents two exclusive values" |
| 38 | True | Join patterns come from the join calculus. A rule on two channels fires only when a message has arrived on both. | https://www.microsoft.com/en-us/research/wp-content/uploads/2017/01/join-tutorial.pdf (Fournet and Gonthier): "each time messages are concurrently sent on both the p and q channels, the process P is run" |
| 40 | True | npm refuses capital letters in the name of a new package. | https://docs.npmjs.com/cli/v10/configuring-npm/package-json: "New packages must not have uppercase letters in the name." |

### The ones the earlier file touched

| # | Where | Use |
|---|---|---|
| 8 | Erlang `register/2` | The earlier file's claims 4 and 6 read the same module: `register/2` is node-local and a name is dropped when its process dies. Claim 8 here adds only that it ties a name to a pid. |
| 9 | Discord channel | The earlier file's claim 17 read the channel object and its types. Claim 9 here adds the `name` parameter of Modify Channel. |

## How this was checked

- Each page was fetched from the maker's site and its text searched for the settling sentence. Quotes above were
  copied from those pages. Nothing was run locally.
- Discord's developer docs were read from docs.discord.com. Discord's support site refuses automated reads, so one
  article (Channel Categories 101) was read through the Internet Archive copy, once. A later attempt to read more
  support articles that way was refused by the tool's own safety check, so I stopped. Facts 6, 20, 21, 25 and 50 rest
  on the developer docs alone for that reason.
- The `pstree` page is from the `psmisc` project, which makes the command. The Haskell page is the `base` library's own
  documentation. The Inferno pages are from the Inferno source repository.
- A second reader then checked twelve rows again, fetching each page directly and searching its text for the quote:
  the six that were not plain "true" at that point (5, 13, 17, 25, 27, 33) and six true ones (12, 24, 28, 32, 40, 43).
  All twelve quotes are on their pages. Two rows changed. Row 13 moved from partly true to true with a caveat, because
  illumos's `proc` page shows a `ctl` file that takes control messages, and the first read had looked only at
  Plan 9 and Linux. Row 27 kept its verdict and gained the `code` module page, which says the default mode loads a
  module on its first call and that the code path starts in the current working directory.
- The answer lines and the decision lines named in this file were printed again and compared. One number was off:
  decision 0124 carries the rule of fact 20 on lines 36 to 37.

## What this cannot tell us

- **Discord client behavior that Discord has not written down.** Facts 6, 20, 21, 25 and 50 are about what the app
  shows. No live Discord server was tested, and the support pages that would settle them were not reachable. Fact 18
  and 19 rest on one archived copy of a support page.
- **Fact 34** cannot be settled by any page: it is a statement that something does not exist.
- **Fact 1** rests on Slack's help pages. Slack's developer docs on Enterprise Grid user IDs were not read, so the
  edge case of one person across many workspaces in one organization is described only from the migration page.
- **Fact 16** rests on the shell manual's wording "reads and executes". It does not say "as if typed".
- **Facts 22 and 45 to 49** are the POSIX shell and Bash behavior. Zsh, fish and the like were not read, and fabsh is
  its own language, so those rows say what bash does and not what fabsh does.
- **Versions.** The pages read are the current ones on 2026-12-14: POSIX.1-2017, OTP 29.2, the current Python docs,
  Bash's current manual, and Discord's docs as served that day. An older version might word things differently.
- **Facts in the decisions that the three answers do not state.** These were not checked, because they are not in
  the three answers. Decision 0133 lines 5 to 6: "Unix runs a script as whoever ran it", "Erlang's send carries data
  and no authority", and how Discord checks a command. Decision 0129 line 7: "Unix keeps its own tools in `/bin`".
  Decision 0132 line 3: bash is a shell and also its language. Decision 0135 line 7: an OTP supervisor owns and
  restarts, and wires nothing. Decision 0135 line 18: `mkdir -p` is quiet when the directory exists. Decision 0133
  line 20 has an Erlang trust claim that claim 4 of the earlier file already settled.
- **Decision 0136 line 3** says "ejabberd and Discord run one process per room". The ejabberd half was read and
  holds: its module reference speaks of "the room process" (https://docs.ejabberd.im/admin/configuration/modules/),
  and its room code, `src/mod_muc_room.erl` in https://github.com/processone/ejabberd, is a state machine process
  started per room. The Discord half is about how Discord is built inside. This check takes Discord facts only from
  its developer docs and support pages, and the pages read here say nothing on that, so that half has no source here.
- **The tree answer's search about a same-named project** ("A search found an existing project of the same name for
  factories", L308) is a search result, not a fact about a system, so it was not checked.
