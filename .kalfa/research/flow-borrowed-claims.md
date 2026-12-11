---
summary: Which of 30 facts that the fabsh and flow design borrows from Erlang/OTP and Elixir, Discord, Unix shells, Plan 9, typed holes, Temporal, the Contract Net Protocol, Lisp and workflow nets are true, read from each maker's own documents and some run locally; 25 true, 2 partly true, 1 wrong, 2 with a part no official page confirms; every claim cited
---

# Are the facts the fabsh design borrows true?

Question (for https://github.com/kamp-us/tea-fabrika/issues/3494): the design of fabsh and its flow language leans on
30 facts about other systems. They were stated from memory during the design work. Which are true, according to each
maker's own documents?

Read on 2026-12-10. Some claims were also run on a Mac with Erlang/OTP 26, zsh 5.9 and bash 3.2.

How to read this file:

- **Quotes** are short and come from the page linked in the same row.
- **"Could not confirm"** means no official page says it. It does not mean the claim is false.
- The claims are numbered 1 to 30. The list comes first, then the verdicts.

## The 30 claims

Erlang/OTP and Elixir

1. A process started with plain `spawn` keeps running after the process that started it dies.
2. With a link, a child dies when its parent crashes, and does not die when the parent exits with reason `normal`.
3. A supervisor that shuts down stops its children first, in reverse start order, and gives each its shutdown time.
4. `register/2` names a process on one node only. `global` registers a name across connected nodes, and assumes the
   nodes trust each other.
5. A pid carries which node its process is on, and a send to a pid on another node uses the same syntax as a local send.
6. A registered name is dropped when its process dies.
7. In the Erlang shell, a variable bound to a pid is local to that shell session.
8. Elixir's `Task` runs one piece of work to a result. `GenServer` is long-lived and takes messages. A `Task` started
   with `Task.async` is linked to its caller.
9. An Elixir sigil such as `~r/ab+/` is rewritten to a call to a function named `sigil_r`.
10. `gen_statem` is OTP's state-machine behaviour, written as ordinary code, and it receives events as messages.

Discord

11. A person can read a public thread without joining it. Joining a thread is what gives them its notifications, and
    leaving stops them.
12. Mentioning a person in a thread adds them to it. In a private thread this also lets them see it, if they can see
    the parent channel.
13. `@here` notifies the members of the channel who are online.
14. A bot receives only the gateway events for the intents it declared.
15. Bots ignore other bots' messages by default, as a rule of the platform.
16. Per channel, a member can set notifications to all messages, only mentions, or nothing.
17. The API calls a server a "guild". A direct message and a group direct message are channels.
18. Permissions are computed from role permissions and then channel overwrites, with allow and deny, in a fixed order.

Unix and shells

19. To open `/a/b/c` a process needs search (execute) permission on `/a` and `/a/b`, and does not need read permission
    on them.
20. When a parent process dies, its children keep running and are adopted by init or a subreaper.
21. Closing a terminal sends SIGHUP to the session's processes. `nohup` and `disown` are the usual ways to survive it.
22. `[` is a program on disk, as well as a shell builtin.
23. In zsh, a line that is only `< file` shows the file.
24. In bash, `!` starts history expansion in an interactive shell (`!!`, `!$`).
25. In Plan 9, `/proc` shows processes as files, and each process has its own name space built with mounts and binds.

Languages and tools

26. Haskell's typed holes (`_`) report the hole's type and "valid hole fits". Scala's `???` compiles and throws
    `NotImplementedError` when run. Hazel runs a program around its holes and continues when a hole is filled.
27. Temporal runs workflows written as ordinary code and replays them from a saved event history after a crash, so
    finished steps are not run again.
28. In the Contract Net Protocol (Reid Smith, 1980) a manager announces a task, contractors bid, and the manager awards
    it.
29. In Lisp, the reader turns `'x` into `(quote x)`, and reader macros are user-definable.
30. A workflow net is sound (van der Aalst) when the end can be reached from every reachable state, nothing is left
    when the end is reached, and no transition is dead.

## The answer

- **25 are true.** Several carry a caveat. The tables say which.
- **2 are partly true:** 21 and 25.
- **1 is wrong as stated:** 15.
- **2 have a part that no official page confirms:** 11 and 12. Nothing found contradicts them.

The ones to fix or handle with care:

- **15 (wrong as a platform rule).** Discord has no rule that bots ignore other bots. The gateway sends a bot every
  message, with the author's `bot` flag set. The library or the bot's author chooses to skip it: discord.py's command
  handler skips bot authors by default. A design that wants "one agent's answer does not wake another agent" must
  write that rule itself.
- **21 (partly true).** The kernel sends SIGHUP to the session leader (the shell) only, not to every process in the
  session. The shell then resends it to its jobs. When the session leader exits, the kernel sends SIGHUP to the
  foreground process group.
- **25 (partly true).** A Plan 9 name space belongs to a process, but a child made with plain `fork` shares its
  parent's name space. It gets its own copy only with `rfork(RFNAMEG)`.
- **11 (part not confirmed).** Anyone who can see the parent channel can read a public thread, and a thread's
  notification settings live on the person's thread-member record. No official page says in words that joining turns
  notifications on or that leaving turns them off.
- **12 (part not confirmed).** Official pages confirm three things. A mention invites a person into a private thread.
  A mention of a small role adds the role's members who can view the thread. Nobody sees any thread without
  `VIEW_CHANNEL` on the parent. No official page says that a mention of one user in a public thread adds that person.
  Only user reports say so.

Caveats on true claims that a design could trip on:

- **2.** Links go both ways: the parent also dies when a linked child crashes.
- **4.** The trust comes from Erlang distribution, not from `global` itself. The cookie is not real security: the docs
  say an insecure node gives an attacker "complete access to the node and by extension the cluster".
- **6.** Erlang drops a name when its process dies. A design that keeps a name taken until someone releases it is
  choosing against Erlang here, on purpose.
- **14.** A few gateway events arrive with no intent at all, and privileged intents must also be switched on in the
  Developer Portal.
- **23.** `< file` in zsh runs `$READNULLCMD`, which is `more` by default, so on a terminal it pages. In sh or ksh
  emulation it does nothing.
- **27.** After a crash Temporal runs the workflow code again from the top and feeds it recorded results. Finished
  activities are not run again, but the workflow code must be deterministic.
- **29.** True for Common Lisp. Clojure's read table "is currently not accessible to user programs".

## Each claim, with its source

### Erlang/OTP and Elixir

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 1 | True | Plain `spawn` makes no link, so the new process is not tied to its starter. Local run: after the parent crashed, the child was still alive. The Elixir guide says "processes are isolated. If we want the failure in one process to propagate to another one, we should link them." | https://hexdocs.pm/elixir/processes.html (Links), https://www.erlang.org/doc/system/ref_man_processes.html (Links) |
| 2 | True | A linked child that does not trap exits dies when the parent exits with any reason other than `normal`. A `normal` exit signal "is silently dropped". If the child traps exits it does not die: it gets the message `{'EXIT', ParentPid, Reason}`, for a crash and for `normal` alike. Local run confirmed all four cases. Caveat: links are bidirectional, so the parent dies with a crashing child too. | https://www.erlang.org/doc/system/ref_man_processes.html (Receiving Exit Signals) |
| 3 | True | "When the supervisor is going to terminate, it first terminates its child processes in reversed start order". Each child gets its own `shutdown` value: a time in milliseconds, then a kill; `brutal_kill` gives no time; `infinity` waits forever. | https://www.erlang.org/doc/apps/stdlib/supervisor.html, https://www.erlang.org/doc/system/sup_princ.html |
| 4 | True, with a caveat | "Registered names, however, are local to each node." `global` gives "the equivalent of the register/2 and whereis/1 BIFs ... but for a network of Erlang nodes". Nodes join only with a matching magic cookie. The trust is a property of distribution, not of `global`, and the docs warn the cookie is not cryptographic security. | https://www.erlang.org/doc/system/distributed.html, https://www.erlang.org/doc/apps/kernel/global.html |
| 5 | True | `node(Arg)` "Returns the node where Arg, a pid, reference, or port, is located." "Message passing between processes at different nodes, as well as links and monitors, are transparent when pids are used." | https://www.erlang.org/doc/system/distributed.html |
| 6 | True | The name "is automatically unregistered if the process terminates". Local run: `whereis` returned `undefined` after the process died. `global` names are dropped the same way. | https://www.erlang.org/doc/system/ref_man_processes.html (Registered Processes) |
| 7 | True | The shell itself holds the bindings: "Variable bindings ... generated in user expressions are preserved, and the variables can be used in later commands". `b()` lists them and `f()` forgets them. No other process or shell job sees them. The page does not use the words "local to the session"; that follows from the shell holding them. | https://www.erlang.org/doc/apps/stdlib/shell.html |
| 8 | True | "Tasks are processes meant to execute one particular action throughout their lifetime, often with little or no communication with other processes." `Task.async` "spawns a process that is linked to and monitored by the caller". A GenServer is "the server of a client-server relation" that keeps state and handles calls, casts and plain messages. | https://hexdocs.pm/elixir/Task.html, https://hexdocs.pm/elixir/GenServer.html |
| 9 | True | "using the sigil ~r/foo/i is equivalent to calling sigil_r with a binary and a char list as the argument". "Sigils are expressed as non-qualified calls prefixed with sigil_". Detail: the built-in `sigil_r` is a macro; a custom sigil can be a function. | https://hexdocs.pm/elixir/sigils.html, https://hexdocs.pm/elixir/syntax-reference.html, https://hexdocs.pm/elixir/Kernel.html#sigil_r/2 |
| 10 | True | `gen_statem` is the "generic state machine behaviour". The state machine is a callback module of plain functions. The engine "receives all process messages ... and calls the callback module". Event types include `cast`, `{call, From}` and `info`, where `info` is "any regular process message". Timeouts and internal events are events too. | https://www.erlang.org/doc/apps/stdlib/gen_statem.html, https://www.erlang.org/doc/system/statem.html |

### Discord

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 11 | True in part, rest could not confirm | Confirmed: "Public threads are viewable by everyone who can view the parent channel of the thread." Confirmed: a person can set a thread to "all messages/mentions only / no messages", and "Clients use their own thread member to calculate read states and notification settings", so the setting exists only for a member. Confirmed: you join by pressing Join or by sending a message, and leave with Leave Thread. Not found on any official page: a sentence saying joining turns notifications on or leaving turns them off. User posts say joining defaults to all messages and that a mention can add you again after you leave. | https://docs.discord.com/developers/topics/threads, https://support.discord.com/hc/en-us/articles/4403205878423-Threads-FAQ |
| 12 | True in part, rest could not confirm | The exact rules I could confirm: (a) Private thread: "You can invite new people into private threads by @mentioning them, even if the thread has already been created." (b) Role mention in any thread: "all of the members of that small role that are able to view the thread will be added to it and notified", for roles under 100 members, at most 10 roles per message, and only if the thread stays under 1,000 members. (c) Seeing it: "Users must have the VIEW_CHANNEL permission to view any threads in the channel, even if they are directly mentioned or added to the thread." So a mention never grants sight of the parent channel. (d) A private thread's `invitable` flag says "whether non-moderators can add other non-moderators". (e) People with Manage Threads see private threads without being added. Not found on an official page: that mentioning one user in a public thread adds them. User reports and a thread in Discord's docs repo say it does. | https://docs.discord.com/developers/topics/permissions (Inherited Permissions), https://support.discord.com/hc/en-us/articles/4403205878423-Threads-FAQ, https://docs.discord.com/developers/resources/channel, https://discord.com/blog/connect-the-conversation-with-threads-on-discord |
| 13 | True | The `MENTION_EVERYONE` permission "Allows for using the @everyone tag to notify all users in a channel, and the @here tag to notify all online users in a channel". A member can suppress both in their own settings. | https://docs.discord.com/developers/topics/permissions |
| 14 | True, with a caveat | "If you do not specify an intent when identifying, you will not receive any of the Gateway events associated with that intent." Caveat: "some events are sent to your app automatically", with no intent. Privileged intents (members, presences, message content) must also be enabled in the Developer Portal. | https://docs.discord.com/developers/events/gateway (Gateway Intents) |
| 15 | Wrong as a platform rule | Discord's docs hold no such rule. Message Create is "Sent when a message is created", for any author, and the user object carries a `bot` flag so code can tell. The skipping is done by libraries and authors: discord.py's `process_commands` "checks if the message's author is a bot and doesn't call get_context() or invoke() if so". Raw `on_message` handlers still get bot messages. | https://docs.discord.com/developers/events/gateway-events (Message Create), https://docs.discord.com/developers/resources/message, https://discordpy.readthedocs.io/en/stable/ext/commands/api.html |
| 16 | True | Per channel a member picks All Messages, Only @mentions or Nothing, or keeps the server default. A channel can also be muted. "You can override notifications for specific channels through Notification Overrides". | https://support.discord.com/hc/en-us/articles/215253258-Notifications-Settings-101 (read through web.archive.org copy of 2026-03-02), https://discord.com/blog/how-to-manage-your-discord-desktop-notifications |
| 17 | True | "Guilds in Discord represent an isolated collection of users and channels, and are often referred to as 'servers' in the UI." The channel object "Represents a guild or DM channel". Channel type 1 is `DM`, type 3 is `GROUP_DM`. Threads are channels too (types 10, 11 and 12). | https://docs.discord.com/developers/resources/guild, https://docs.discord.com/developers/resources/channel |
| 18 | True | The fixed order: @everyone base permissions, then the member's role permissions, then channel overwrites for @everyone (deny, then allow), for roles (deny, then allow), for the member (deny, then allow). The owner and `ADMINISTRATOR` skip all of it. Role position does not matter among role overwrites: an allow from any role beats a deny from another. | https://docs.discord.com/developers/topics/permissions (Permission Overwrites) |

### Unix and shells

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 19 | True | `open` fails with EACCES when "Search permission is denied on a component of the path prefix". Read permission on the directories is not needed. Local run: with `/a` and `/a/b` set to `--x`, `cat a/b/c` worked and `ls a` failed; with `/a/b` set to `r--`, `cat a/b/c` failed. The file itself still needs read permission. | https://pubs.opengroup.org/onlinepubs/9699919799/functions/open.html, https://man7.org/linux/man-pages/man7/path_resolution.7.html |
| 20 | True | POSIX: "Termination of a process does not directly terminate its children" and they "shall be inherited by a special system process". Linux: children "are inherited by init(1) (or by the nearest 'subreaper' process" set with `PR_SET_CHILD_SUBREAPER`). Caveat: a SIGHUP can still reach them, see 21. | https://pubs.opengroup.org/onlinepubs/9699919799/functions/_exit.html, https://man7.org/linux/man-pages/man2/_exit.2.html |
| 21 | Partly true | On hangup "the SIGHUP signal shall be sent to the controlling process", which is the session leader, usually the shell. Not to every process. Then bash: "Before exiting, an interactive shell resends the SIGHUP to all jobs, running or stopped." And when the session leader exits, the kernel sends SIGHUP "to each process in the foreground process group". `nohup` starts a command with SIGHUP ignored; `disown` takes a job out of the shell's table so the shell does not resend to it. Both are the usual ways. | https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap11.html (Modem Disconnect), https://www.gnu.org/software/bash/manual/html_node/Signals.html, https://pubs.opengroup.org/onlinepubs/9699919799/utilities/nohup.html, https://www.gnu.org/software/bash/manual/html_node/Job-Control-Builtins.html |
| 22 | True | Local run: `/bin/[` exists, the same file as `/bin/test` (two hard links), and both zsh and bash report `[` as a shell builtin first. POSIX lists `[ [expression] ]` as a form of the `test` utility. | https://pubs.opengroup.org/onlinepubs/9699919799/utilities/test.html, local `ls -l '/bin/['` |
| 23 | True, with a caveat | With no command name, zsh runs `$NULLCMD`, and "If both NULLCMD and READNULLCMD are set, then the value of the latter will be used ... when the redirection is an input. The default for NULLCMD is 'cat' and for READNULLCMD is 'more'." Local run: `zsh -f -c '< file'` printed the file. On a terminal it pages. In sh or ksh emulation it runs `:` and shows nothing; bash shows nothing. | https://zsh.sourceforge.io/Doc/Release/Redirection.html (7.3) |
| 24 | True | "History expansion is enabled by default for interactive shells" and is started by "the history expansion character, which is '!' by default". `!!` is the previous command and `!$` is its last argument. Local run: the `H` option was set in an interactive bash and unset in a script. | https://www.gnu.org/software/bash/manual/html_node/History-Interaction.html, https://www.gnu.org/software/bash/manual/html_node/Event-Designators.html, https://www.gnu.org/software/bash/manual/html_node/Word-Designators.html |
| 25 | Partly true | `/proc` part is true: it holds "numbered directories corresponding to pids of live processes; each such directory contains a set of files representing the corresponding process". Name space part needs a fix: the name space is "a per-process attribute" built with `bind` and `mount`, but "Fork is just a call of rfork(RFFDG\|RFREND\|RFPROC)", and without `RFNAMEG` "the new process shares the parent's name space". So processes share a name space until one asks for its own copy. | https://9p.io/magic/man2html/3/proc, https://9p.io/sys/doc/names.html, https://9p.io/magic/man2html/2/fork |

### Languages and tools

| # | Verdict | The fact, in plain words | Source |
|---|---|---|---|
| 26 | True | GHC: a hole (`_` or `_name`) gives "Found hole: _ :: a" and "Valid hole fits include ...". It is a compile error unless `-fdefer-typed-holes` moves it to run time. Scala: `def ???: Nothing`, "can be used for marking methods that remain to be implemented", throws `NotImplementedError` "when ??? is invoked". Hazel: "evaluation proceeds around holes", and hole closures "enable a fill-and-resume operation that avoids the need to restart evaluation after edits that amount to hole filling". | https://ghc.gitlab.haskell.org/ghc/doc/users_guide/exts/typed_holes.html, https://www.scala-lang.org/api/current/scala/Predef$.html, https://arxiv.org/abs/1805.00155, https://hazel.org/ |
| 27 | True, with a caveat | Workflows are written "in a general-purpose programming language such as Go, Java, TypeScript, or Python". After a failure Temporal "starts the Workflow code from the beginning, replays the Event History step by step ... So the Workflow code is re-run, but uses the recorded events instead of redoing work." Caveat: the workflow code itself does run again, so it must be deterministic; only the recorded steps (activities, timers) are not redone. | https://docs.temporal.io/workflows, https://docs.temporal.io/workflow-execution |
| 28 | True | Smith, IEEE Transactions on Computers C-29(12), December 1980: "available contractors evaluate task announcements made by several managers and submit bids on those for which they are suited. The managers evaluate the bids and award contracts". A node can be manager for one task and contractor for another. | https://www.reidgsmith.com/The_Contract_Net_Protocol_Dec-1980.pdf |
| 29 | True for Common Lisp | "Single-quote followed by an expression exp is treated by the Lisp reader as an abbreviation for and is parsed identically to the expression (quote exp)." A program can add its own with `set-macro-character`. Not true of every Lisp: Clojure says "The read table is currently not accessible to user programs." | http://www.lispworks.com/documentation/HyperSpec/Body/02_dc.htm, http://www.lispworks.com/documentation/HyperSpec/Body/f_set_ma.htm, https://clojure.org/reference/reader |
| 30 | True | Definition 7 (Sound): "(i) For every state M reachable from state i, there exists a firing sequence leading from state M to state o. (ii) State o is the only state reachable from state i with at least one token in place o. (iii) There are no dead transitions". This is for a workflow net: one start place, one end place, every node on a path between them. | https://www.vdaalst.com/publications/p53.pdf (van der Aalst, "The Application of Petri Nets to Workflow Management", 1998, section 5.2) |

## How this was checked

- Each page was fetched and the settling sentence read from the page text. Quotes above are from those pages.
- Local runs: an Erlang script for claims 1, 2 and 6; `ls -l '/bin/['` and `type -a [` for 22; a throwaway directory for 19; `zsh -f -c '< file'` for 23; `$-` in bash for 24. All throwaway files were removed.
- Discord's developer docs were read from their source at https://github.com/discord/discord-api-docs (folder `developers/`), which is what docs.discord.com serves.

## What this cannot tell us

- **Discord client behavior that Discord has not written down.** Claims 11 and 12 depend on what the app does. Nothing was tested in a live Discord server. The support site blocked automated reads after one page, so the Threads FAQ was read once live and the notification article from an archive copy.
- **Claim 15 covers the docs and one library.** I confirmed discord.py's default. I could not load the discord.js guide pages, so I did not confirm its convention.
- **Claim 7** rests on the shell manual's description, not on a sentence that says "local to the session".
- **Versions.** Local runs used OTP 26, zsh 5.9 and Apple's bash 3.2. The docs read were the current ones (OTP stdlib 8.1, Elixir 1.20, POSIX.1-2017).
