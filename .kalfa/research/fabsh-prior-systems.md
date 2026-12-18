---
summary: Which earlier systems fabsh descends from, what each one built and learned, and what that says about the kernel, packs, flows, name lookup and the folder tree.
---

# The systems fabsh descends from

Question: fabsh is a Unix-style shell on an actor system whose actors are shaped like chat rooms. Which earlier systems already tried its parts, what did each build, where did each go wrong, and what does that say about the calls still open on the map "Fabrika's first run" (https://github.com/kamp-us/tea-fabrika/issues/3464)?

Read this before you propose anything about the kernel, programs and processes, packs and how code loads, an adapter per environment, flows, name lookup or the folder tree. Each of those has been built at least once before, and several have a ruling. When you read more of the earlier work, add what you find to this file.

Method: two reads on 2026-12-13. One agent went through twelve years of the public repositories this design grew out of. A second agent read the code that was never published, microverse first, and checked the first agent's report against it. Each wrote a report with a file path or link for every claim. The lead session read both reports, the Tuval kernel issue and the 2018 microverse paper, and rechecked a sample of claims against their sources: seven from the first read and eight from the second. The lead session also read one side project itself, the chat bot of 2026-04. A claim marked **(checked)** was rechecked or read that way. An unmarked claim comes from an agent's reading and was not rechecked.

Words: "Tuval" is the desk for agents that came right before this repo. "demlik" is the state machine library this repo builds on. An "agent" in microverse is a small server installed on a machine so that a network can use the machine. It is not an AI agent.

**Headline:** almost nothing in fabsh is new. Its kernel is the fifth try at a core, and its shell is the seventh. One bundle per unit of code, with a hash, run in its own isolated runner, was built end to end in 2018. The name "ledger" for an append-only log is from 2018 too. The parts with no ancestor are a folder tree with mounts, people and agents as folders, and code that is pinned by its hash.

## The ideas that keep coming back

| Idea                                                                                  | Earlier versions                                                                                                                                                                                                                                                                   | In fabsh                                                                           |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A window only shows a thing; the thing lives elsewhere (vim's buffers and windows)    | `layout-tree` (2016), ported in 2022, 2023, 2024 and 2026; Tuval lets one process show in many windows                                                                                                                                                                             | A process can show in zero, one or many windows. A window never keeps state.       |
| Named services that talk by messages, over a transport you can swap                   | Kite in Koding, an open-source cloud development environment (2014 to 2017): `kite.tell(method, args)`, a registry, an agent on each machine; microverse (2018); a module framework on microverse's message library (2024-03); `spellcaster` (2025); `tell` in demlik (2026)       | `@name input`; the sender does not know where the process runs.                    |
| A small core with a registry beside it                                                | `simple-kernel` (2016, about sixty lines) **(checked)**; microverse's `Environment` (2018); the 2024 module framework; an actor kernel package (2024-06, deleted unused in 2025) **(checked)**; the Tuval kernel (2026-09) **(checked)**                                           | The kernel named in the map's notes.                                               |
| A command is a named, typed thing that a person, a key and an agent call the same way | A shell in a browser terminal (2016), where the shell is itself a command; `spellbook` (2024); a terminal page over a file system service (2025) **(checked that the file system exists)**; Tuval's command registry; `tsh` (2026-10)                                              | fabsh is a program; a line either starts a program or sends an input to a process. |
| Write the process down as data, and get the state by replaying it                     | A terminal session restored by replaying its saved bytes (2026-02); one state machine file per feature with retries and a stop rule (2026-04); an append-only lane ledger folded by a reducer (2026-08)                                                                            | Flows, and the Ledger.                                                             |
| One bundle per unit of code, run in its own isolated runner                           | microverse (2018) **(checked)**                                                                                                                                                                                                                                                    | A pack's bundle, its declaration, and the dynamic worker.                          |
| The core imports nothing from the place it runs; each place has a small adapter       | microverse's two environment packages, 17 and 22 lines **(checked)**; a file system, path, terminal and console service for the browser (2025); one service for a remote machine with a test double (2026-02); demlik's core that imports no runtime, with a build check (2026-09) | A node per environment (decision 3460).                                            |
| A room in a chat tool is where work starts and where it reports back                  | A terminal inside a voice channel, where being in the room is the trust (2026-02); a bot that turns a mention into a thread and an agent session, and a channel into a folder (2026-04) **(checked)**                                                                              | A room is a folder, and a line that starts with `@name` is an input to a process.  |
| A pure step at the center, effects outside                                            | A game engine skeleton (2026-05): `step(state, input, dt)` gives the next state, and the package that holds it cannot import an effect library because its dependency list has none **(checked)**                                                                                  | A program's update.                                                                |

The word "kernel" changed meaning on the way. Until 2023 it meant the ordered steps that boot an app. From 2024 it means the thing that owns the table of running processes.

## microverse (2018): the nearest ancestor

Sources: the 2018 paper that describes microverse (31 pages, not published), read whole, and the code (about 20 packages and 3,000 lines without its command line, not published). A small team built it. The folder is a snapshot from the middle of a refactor, and three of its files cannot load as they stand, so some version ran and this exact tree did not.

**What it was.** A framework that turns the visitors of one web app into a network that shares code and computing. Later it grew a paid side: people run a small server on their own machine, and it runs other people's code.

**The parts.**

- **`Environment`.** One per JavaScript runtime. It owns one node and starts a fixed list of system modules, each switched by a flag: logger, agent, tracker, and a relay for the first handshake between browsers. System modules are written on the same base as user modules and talk over the same streams. A daemon is the same environment with flags turned off.
- **`Node`.** An id, one transport and its open connections.
- **`Transport`.** The whole interface is one method, `connect()`. Three exist: WebSocket, WebRTC and web worker. One more holds several and picks the first that the other side accepts. Every connection carries many named streams over one link.
- **One package per environment.** `microverse-node` is 17 lines and `microverse-browser` is 22 **(checked)**. Each only sets the transports. The core imports no socket library. The paper states the aim: treat a web worker as if it ran on another machine, so local and remote calls take one path.
- **`Module`.** A named thing that opens one stream per connection. Two modules on two nodes talk when their stream names match. That is the only addressing rule.
- **Calls.** Each side sends a table of its methods. A call carries its own resolve and reject as remote callbacks. A remote is chosen by round-robin.
- **`Service`.** The caller's handle for one bundled file. A call goes to a worker that already runs the code, local or remote; if there is none, to the same service on another node; and if there is none, it starts the code here and waits. Code starts on first use.
- **`Agent`.** A daemon that is told `deploy({id, hash, url})`. It fetches the bundle from that address and runs it in a sandbox library **(checked)**.
- **`Tracker`.** The registry. A node reports its modules and the transports it accepts, and asks who else has a module with the same stream name.
- **`Ledger`.** An append-only list of entries with a sender, a receiver and a payload, copied to every connected peer **(checked)**. Its one writer was to add an entry after an agent ran a call. It was dead code: its import points at a layout that no longer exists, its start command cannot parse, nothing creates it, and nothing ever reads it back **(checked)**.
- **`Logger`.** The same append-only list for log lines, and this one worked. A panel in the browser's developer tools joins the logger's stream and shows every node's history.

**How code was bundled and loaded.** A developer marks a file at the line that imports it. There is no manifest. The build compiles that one file into its own bundle, wraps it so that it joins the network when it finds itself inside a worker, and leaves a stub in the main bundle with four fields: `hash`, `filename`, `api` (the file's export names, read by the build) and `deploy` (a function that starts the runner) **(checked)**. The same bundle runs in a web worker and in the agent's sandbox.

**One call over time, with the awkward cases.** App A imports `currentTime.js`, and one agent daemon is online.

| Step | What happens                                                                                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The page loads, the environment starts, and the service hands its `{id, hash, url}` to the agent module.                                                                                                                                           |
| 2    | The tracker says who else has a stream named `agent`. The page connects to the daemon and calls `deploy`. The daemon fetches the bundle and runs it.                                                                                               |
| 3    | The app calls `currentTime()`. Calls then alternate between the local worker and the daemon's worker.                                                                                                                                              |
| 4    | The developer edits the file and rebuilds. The hash changes and the file name does not. The page sends `deploy` again. The daemon sees an id it already has and returns **(checked)**. It keeps running the old code, and half the calls go to it. |
| 5    | App B comes online with a different `currentTime.js`. The file name is the same, so the id is the same. The daemon will not deploy B's code, and B's calls that reach the daemon run A's function.                                                 |
| 6    | The logger daemon restarts. Every node replays its whole cache to it, on this and on every later reconnect. The list gets every old line again.                                                                                                    |

Steps 4 to 6 are the lesson. The description had a hash and nothing compared it. The name was a bare file name with no owner in front of it. The replay had no mark for "already sent up to here".

**What the paper promised and the code lacks.** A plug-in point for who handles a request, one for who is allowed, a token check, and a benchmark. The code has round-robin and no access control of any kind. The paper's first goal, a page finding another page that already runs a module, is not wired either: every service marks itself as not discoverable **(checked)**. What is wired is page to agent.

**What it found.** Sharing the computing worked. File size got worse with every marked file, because each one carries the whole runtime. The same cost showed up again in this repo: experiment 173 loaded a program into the brain with Worker Loader and measured that the Effect runtime was 94% of each 423 KB bundle, and its part 2 cut that by keeping the runtime once in the core (https://github.com/kamp-us/tea-fabrika/pull/221).

## What came between microverse and Tuval

- **A module framework (2024-03 to 2024-05).** microverse again in TypeScript: a module is a name and a record of functions; a transport server hands out connections; a client gets a proxy so that a call becomes a request. It had a memory, an HTTP and a WebSocket transport, and a registry by module id. Three spellings were tried for "this import is a module that lives on the network": a directive at the top of the file, a function, and an import that is a bare name behind a registry prefix.
- **The transport shape, tried three ways.** Callbacks on one object (2025-02). A server and a client with four states each that hand out connection objects (2025-03, never shipped). A pair of streams (2025-03, shipped the next day). A year later the stream shape was torn out of a terminal multiplexer, because a read that was blocked could not be interrupted, and the code went back to a handler that is given `send` and `close`. Callbacks were kept.
- **A shell over a file system service (2025-08 to 2026-02).** Effect has a list of platform services with implementations for Node and Bun. This filled the same list for a browser tab: a file system over an in-memory store (672 lines) **(checked)**, paths, a terminal and a console. A page reads a line, splits it the way a shell does, and runs a command-line program against the page's own file system. It is the only earlier folder tree under a shell. The one service that starts a program was left commented out, and the tree had one flat root, no mounts and no saving.
- **Sessions that outlive the process (2026-02).** A terminal session keeps a buffer of its output, saves it, and on wake replays it before any client is let in. The design note's reason for a byte log over a snapshot is that the byte stream is the terminal's state. The buffer is capped, so the log forgets, and a restored session shows old text above a new process that knows nothing of the old one.
- **A remote machine behind one service (2026-02).** Sessions, processes, files and environment variables behind one interface, with the real one and a test double.
- **A chat bot that relays a coding agent (2026-04).** A mention of the bot in a channel opens a thread and starts an agent session, and every reply in that thread goes to the same session. Each thread has its own queue: one message is worked on at a time, and a message that has to wait gets a mark that is taken off when its turn comes. A channel is matched to a folder on disk by its name. A channel in one named category whose name matches a folder runs its sessions in that folder. A channel in that category with no folder yet counts as a new project. Any other channel is general talk. The table of threads and sessions is saved in a file. This is the first build here of a room that is a folder, a thread that is a session, and a queue per thread **(checked)**.
- **A pure step (2026-05).** See the table above. The decision record's reason: a folder convention decays under edits, and the type-checker does not.

## The Tuval kernel (2026-09): what was ruled

Source: https://github.com/kamp-us/phoenix/issues/7496, read whole **(checked)**.

- **Nouns.** A registry row is a program. A running copy is a process. A window is a view onto a process.
- **A program** is one row: a stable id, a private state machine, public typed ports, host handlers, a list of the capabilities it asks for, and an optional renderer.
- **A process** has a stable id, a parent, ports and a life cycle: spawn, stop, save, restore.
- **The kernel owns** the process table, the program registry, ports and their wiring, saved state, and commands. It exposes the process table for every view to read.
- **Ports are the only way** one process talks to another. A route whose two ends do not fit is refused before anything starts.
- **Every process saves before it acts.**
- **Everything is a plugin,** and what ships in the box registers the same way as the rest.
- **Local code is fully trusted,** with no sandbox. Isolation was to come later, and only for processes on another machine. Records for identity and capabilities ride on the row as data. No check of them was found in the kernel's code.
- **Each node owns its outgoing routes.** A separate list of edges at the top is not how wiring is written.
- **Build order.** The kernel first, then one thin feature at a time, each a whole slice.

Later Tuval decisions, in `.decisions/` of https://github.com/kamp-us/phoenix **(checked that each file exists with this subject)**:

- **0346:** a failed subscription becomes a message to the process, or the process dies. The host never retries in silence. Every process has two identities: a declared name and a process id.
- **0348:** one command registry serves the palette, the key bindings and agent tools.
- **0372:** a command runs under no process, so it cannot emit on a port.
- **0402:** saved state is kept under the home folder, keyed by the project's absolute path.
- **0419:** one desk opens many projects. A project's rows run under `<project>/<id>`, and a global row keeps its bare id. Inside a project, a bare id names that project's row first and the global row second. A project's row never replaces the global row for anyone else **(checked against the decision's text)**.
- **0445:** a port is declared over a plain validator that only checks and never transforms.

demlik's decisions 0026 and 0029 (https://github.com/kamp-us/demlik) **(checked that both exist)** put typed ports into the state machine library and took them out five days later. Ports live on the program, and the machine below knows only messages.

## Mistakes worth not repeating

| What happened                                                                                                                                                                               | The lesson                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| microverse carried a hash from build to deploy and compared it nowhere. A stale deploy ran forever.                                                                                         | A hash that is not checked is decoration. Name code by its hash and refuse a mismatch.                 |
| microverse named a unit by its bare file name. Two apps with the same file name collided, and one ran the other's code.                                                                     | A name needs an owner in front of it.                                                                  |
| microverse fetched code by address and ran what it got.                                                                                                                                     | Run only code that is listed and whose bytes are checked.                                              |
| The list of system modules was fixed inside microverse's core. The ledger was never added to it, so it never started.                                                                       | If the standard library is fixed inside the kernel, every new system program is a kernel change.       |
| microverse's environment was one global, chosen by which package was loaded first. Two environments in one process were not possible.                                                       | An environment is a value that is passed in.                                                           |
| microverse's ledger had a writer and no reader.                                                                                                                                             | A log that nothing folds is a debug print.                                                             |
| microverse's logger replayed its whole cache on every reconnect.                                                                                                                            | A replay needs a mark for how far the other side already has.                                          |
| The saved terminal log was a capped buffer of output.                                                                                                                                       | A log that forgets cannot rebuild state, and replaying output does not bring back what a process knew. |
| A standard library was designed before the kernel had one user: twelve design documents in 2024 for widgets, ports, streams and plugins, with no app. All of it was deleted or never built. | Let one real program force each kernel feature.                                                        |
| The 2024 actor kernel copied Erlang's `spawn`, `send` and `receive` directly. It polled its mailbox on a timer, nothing imported it, and it was deleted **(checked)**.                      | What worked later was a reducer per process with declared inputs and outputs.                          |
| A terminal bridge wrapped a WebSocket in a stream that the core pulled from. A read could not be cancelled, so tasks stayed stuck after a page refresh.                                     | An adapter is handed `send` and `close` and is told about messages. It never owns the loop.            |
| The service that starts a program, the hardest adapter, was left out of the browser's service list.                                                                                         | Test an adapter design on its hardest case first.                                                      |
| Tuval's commands ran outside the process model and needed a special rule (0372).                                                                                                            | Anything in the kernel that is not a process will need a patch like it.                                |
| Tuval keyed saved state by an absolute path on one machine (0402). Moving to the cloud meant archiving whole containers.                                                                    | Keep the log inside one tree rooted at `/`.                                                            |
| A node canvas was started four times from the drawing side (2024-03, 2024-09, 2024-10, 2026-08). None ran a graph. The flow systems that did run were text first.                           | The text is the source. The drawing is a view of it.                                                   |
| Two flow engines ran at once, each with its own ledger and retry counters. One was deleted.                                                                                                 | One engine.                                                                                            |
| A plugin system sorted plugins by declared dependencies and never had a plugin.                                                                                                             | Order between packs has not been needed in anything that ran.                                          |
| A pipeline was packaged as a plugin while one piece still needed its home repo.                                                                                                             | The home repo must use its own pack by the same route as everyone else.                                |
| An abstraction that shrank a Durable Object class to a few lines hid too much and was replaced within three weeks by a toolkit of plain layers.                                             | Do not hide the layer below.                                                                           |
| Agents each satisfied their own ticket and shipped three features that no person could reach.                                                                                               | A check on the whole path, not only on each step. An agent's own report of success is not a check.     |

## What this says about the open calls

**A Durable Object for each process.** The older cloud design chose one object for each program's process, with a
separate project object. The later `fabrika/` runner looked up a process object by project and registered name, so
successive process ids under that name shared an object. That history leaves the new mapping by id and child
behavior after a root program crash untested.
[Cloud design](https://github.com/kamp-us/tea-fabrika/blob/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/docs/direction/the-cloud-is-one-more-host.md#L331-L376),
[fabrika/ runtime](https://github.com/kamp-us/tea-fabrika/blob/56bd7d9c3a686222f1a60a46da7c4c5e5234c69d/fabrika/packages/libfabrika/src/cloudflare/runtime.ts#L408-L415)

**The kernel, and the standard library in `/bin`.** System services as ordinary programs that the kernel happens to start is the oldest habit here: microverse did it in 2018, and in Tuval even the scheduler and the shell were programs. The kernel never grew by taking in features. The test this gives: a thing that could be a program others reach by messages goes in `/bin`. fabsh already applies it once, since wiring sat in the Tuval kernel and is the `flow` program here. The caution from microverse is that the list of what starts must not be fixed inside the kernel.

**Loading code, and an adapter per environment.** This is the best-covered question, with three shapes. microverse's adapter answers one question, how to reach another node. The browser service list answers many questions with one small service each, and it reuses an interface that already has implementations instead of inventing one. The remote-machine service puts processes and files behind one interface with a test double. Two cautions come with it. The adapter is message-based (see the mistakes table). And the contract between programs moved toward plain data even in the most Effect-heavy build (0445), so expect the pack contract to stay free of any one runtime's types.

**Packs.** Every earlier unit-with-a-manifest agrees on three points: it is installed and never copied in, its author's own repo gets it by the same route, and version fit is checked against a recorded floor. microverse adds one idea worth reusing: the list of what a unit offers was read from the code by the build, so nobody wrote a manifest by hand. It also shows what a pack format must say and did not: what is shared with the host and what travels with each unit. No earlier design pinned code by its hash or had its own lock file.

**Flows.** The text is the source, and retry limits and the stop state are part of that text. One open point: Tuval ruled that each node owns its outgoing routes and that a top-level edge list is not how wiring is written. A flow script is a list of routes held by one program. The script does name the source first and its route after it, which fits the ruling, but the difference from a central wiring list has not been written down.

**Finding a program by a bare name.** Five shapes were used: a flat registry keyed by a declared name, a folder path that is the name, `owner/name`, microverse's stream names in one flat space for the whole network, and Tuval's scoped ids (0419). The last ruling is 0419's: the nearer name wins for the one asking, and it never replaces the global name for others. Every flat name space here ended in a collision or in "which one is this".

**A shell for people and agents.** One registry for people, keys and agents is ruled (0348). In Tuval a command and an input to a process were two things. fabsh has one line form for both, and no record says whether commands were merged into inputs or dropped. No earlier shell here had a path, a pipe or a way to start something that keeps running, and none was used by an AI agent.

**Accessibility.** None of the earlier shells or window systems has an accessibility design to reuse. For fabsh it is new work, and it should start with the first screen.

**Trust.** Fine-grained permissions were designed twice and both times lost to trust by place: people in the same room in a terminal multiplexer, and fully trusted local code in Tuval. microverse's paper promised access control and the code had none. fabsh's rule that a process acts as its input's sender is the first design here where a check on each message is meant to be built.

**Where the Ledger comes from.** Three sources. The name, and an append-only list of who did what for whom copied to every peer, are from microverse (2018), where it was written and never ran. Getting state by replaying a saved log is from the terminal sessions of 2026-02. The ledger that worked, a file per run folded by a state machine, is from the pipeline (2026-04 and 2026-08), and it is the direct parent. The lessons of the first two are in the mistakes table: a log needs a reader, a replay needs a mark, and a log must not forget.

**The folder tree, mounts, and people and agents as folders.** The browser file system service is the nearest ancestor of the tree, and it had no mounts and no saving. The chat bot of 2026-04 is the nearest ancestor of a room as a folder: it matched a channel to a folder by name, under one category that held every project channel, which is the shape of one top folder for the rooms people make. Nothing earlier makes a person or an agent a folder. In microverse a node is a machine with a random id, and an agent belongs to a person only through a payout address in a config file. The argument for the tree comes from the collisions above: each of them is solved by a path with an owner at the top.

## Names for a single call

Read on 2026-12-18 for the [Tracker question](https://github.com/kamp-us/tea-fabrika/issues/3511).

- Erlang/OTP's `gen_server:send_request/4` takes a server address and associates a caller-chosen label with the request id used to retrieve its reply. [OTP reference](https://www.erlang.org/doc/apps/stdlib/gen_server.html#send_request/4).
- Akka can give each request a child actor that gathers replies from several actors, sends the combined result and stops itself. Akka recommends `ask` for a single reply with a timeout. [Akka per session child actor](https://doc.akka.io/libraries/akka-core/current/typed/interaction-patterns.html#per-session-child-actor).
- Bash identifies running jobs by job number and rejects command-name matches that could refer to several jobs. [Bash manual, section 7.1](https://www.gnu.org/software/bash/manual/bash.pdf#page=132).
- Discord mentions carry a user id that survives changes to the displayed name, while replies refer to a message id. [Discord mention rendering](https://discord.com/blog/how-discord-renders-rich-messages-on-the-android-app), [message references](https://docs.discord.com/developers/resources/message#message-reference-structure).

In fabsh, `@tracker read --ticket 7 as lookup` could bind a local request id, and `@lookup: found -> ...` could listen for that call's reply. If a later read reuses `lookup`, the two request ids still identify their own replies even if they arrive out of order. These sources leave the spelling, name clashes, label lifetime and restart behavior open.

## What this cannot tell us

- **Most claims rest on two agents' reading.** The lead session rechecked fifteen of them. Fourteen held, and one quote sat in a different file than its report said. The first report was wrong in ways the second read caught: it dated the last work on microverse to mid 2018, counted six shells and two canvas starts, and said the Ledger had no ancestor outside the pipeline. Expect a few more errors of that size in the unmarked claims.
- **Who wrote which part of microverse cannot be settled** from the files. Treat it as a system this design learned from.
- **microverse was never run for this record.** Every statement about its behavior comes from reading code that, as a whole tree, cannot load.
- **About 20 of the 464 Tuval-era decision records were read.** The five rulings on the kernel were read from the kernel issue, which restates them, and not from their own issues.
- **Why a project stopped is a guess** in nearly every case, and so is every statement about intent.
- **Much of the text in the 2025 and 2026 repositories was written by agents.** A decision record shows what was approved, which is not always what its author would say.
- **Left unread on purpose:** work done for an employer, a company's product code, several thousand agent branches, and notes folders. Two years (2019 and 2020) are nearly blank.
