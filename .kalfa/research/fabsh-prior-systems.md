---
summary: Which earlier systems fabsh descends from, what each one built and learned, and what that says about the kernel, packs, flows, name lookup and the folder tree.
---

# The systems fabsh descends from

Question: fabsh is a Unix-style shell on an actor system whose actors are shaped like chat rooms. Which earlier systems already tried its parts, what did each build, where did each go wrong, and what does that say about the calls still open on the map "Fabrika's first run" (https://github.com/kamp-us/tea-fabrika/issues/3464)?

Read this before you propose anything about the kernel, programs and processes, packs and how code loads, an adapter per environment, flows, name lookup or the folder tree. Each of those has been built at least once before, and several have a ruling.

Method: on 2026-12-13 one reading agent went through twelve years of the public repositories this design grew out of, and wrote a report with a file path or link for each claim. The lead session then read the report, the Tuval kernel issue and the 2018 microverse paper whole, and rechecked a sample of claims against their sources. A claim marked **(checked)** was rechecked that way. An unmarked claim comes from an agent's reading and was not rechecked. The microverse code was read by an agent on 2026-10-19. A wider read of code that was never published was still running when this was written; see "What this cannot tell us".

Words: "Tuval" is the desk for agents that came right before this repo. "demlik" is the state machine library this repo builds on.

**Headline:** almost nothing in fabsh is new. The kernel with a process table is the third try. The shell is the sixth. One bundle per unit, named by hash and run in its own isolated runner, was built in 2018. The parts with no ancestor are a folder tree with mounts, people and agents as folders, and packs pinned by a hash and a lock file.

## The ideas that keep coming back

| Idea | Earlier versions | In fabsh |
|---|---|---|
| A window only shows a thing; the thing lives elsewhere (vim's buffers and windows) | `layout-tree` (2016), ported in 2022, 2023, 2024 and 2026; Tuval lets one process show in many windows | A process can show in zero, one or many windows. A window never keeps state. |
| Named services that talk by messages, over a transport you can swap | Kite in Koding, an open-source cloud development environment (2014 to 2017): `kite.tell(method, args)`, a registry, an agent on each machine; `spellcaster` (2025); `tell` in demlik (2026) | `@name input`; the sender does not know where the process runs. |
| A small kernel with a registry beside it | `simple-kernel` (2016, about sixty lines) **(checked)**; an actor kernel package (2024, deleted unused in 2025) **(checked)**; the Tuval kernel (2026-09) **(checked)** | The kernel named in the map's notes. |
| A command is a named, typed thing that a person, a key and an agent call the same way | A shell in a browser terminal, `hterm-shell` (2016), where the shell is itself a command; `spellbook` (2024); Tuval's command registry; `tsh` (2026-10) | fabsh is a program; a line either starts a program or sends an input to a process. |
| Write the process down as data a machine can check | One state machine file per feature with retries and a stop rule (2026-04); an append-only lane ledger folded by a reducer (2026-08) | Flows, and the Ledger. |
| One bundle per unit of code, run in its own isolated runner | microverse (2018) **(checked, from its paper)** | A pack's bundle, its declaration, and the dynamic worker. |
| One environment object per place code runs, with its own transports | microverse (2018) **(checked, from its paper)**; a terminal transport with one adapter per kind of machine (2026-02); demlik's core that imports no runtime, with a build check (2026-09) | A node per environment (decision 0116). |

The word "kernel" changed meaning on the way. Until 2023 it meant the ordered steps that boot an app. From 2024 it means the thing that owns the table of running processes.

## microverse (2018): bundles, isolated runners and environments

Sources: the 2018 paper that describes microverse (31 pages, not published), read whole, and one agent's read of the code on 2026-10-19. The code is not published either.

From the paper:

- **What it was.** A framework that turns the visitors of one web app into a peer-to-peer network that shares code and computing.
- **A unit of code gets its own bundle.** A developer marks a module at the place it is imported. The build then makes a separate bundle for that module, so that it runs in an isolated context, and leaves a small stand-in in the main bundle. The stand-in holds four things: the build's hash, the bundle's file name, the list of names the module exports, and a function that starts the runner.
- **The runner is a web worker that lives on.** The paper calls it a long running process that accepts requests from other peers.
- **Find it before you load it.** A peer that needs a module first asks the network whether some peer already has it. If one does, the call is routed there. If none does, the peer loads the bundle and tells the network it now has it.
- **One environment per place code runs.** The core has an `Environment` for each of browser, web worker, daemon and Node. Each environment has its own peer, and each peer has its own transports (local, WebRTC, WebSocket, web worker, and one that combines several). A transport hands out connections. The stated aim is to treat a web worker as if it ran on another machine, so that local and remote calls take one path.
- **Calls are messages.** A function call becomes a message that is passed from peer to peer, and the answer follows the same route back.
- **Two plug-in points.** Who handles a request (round-robin ships in the box) and who is allowed (a token check ships in the box).
- **Tooling.** A command line with `init`, `serve` and `build`; one config file that lists the transports and the address peers meet at; a build folder with one bundle per marked module.
- **What it found.** Sharing the computing worked. File size got worse with every marked module, because each one carries the code that makes it part of the network. The named future work is to shrink the first bundle and that per-module code.

From the code, which went further than the paper:

- **A small runtime in every browser tab and every Node process.** Each peer is a node, and named modules run inside it. A module's label is `name:id`.
- **A tracker** for finding peers and introducing them, and a relay for the first handshake between two browsers.
- **Many streams over one link.** All transports between two peers share one connection.
- **Call by name, and it starts when needed.** A call tries the local node first, then a remote one, and starts the module if nobody runs it.
- **Each module's description carries its build hash.**
- **Agents ran shipped code.** A node could be told to fetch code by address and run it in a sandbox library.
- **A ledger package.** An append-only log of entries with a sender, a receiver and a payload, meant to hold one entry for every call that ran. It never ran: nothing created it, its import was stale and its command had a syntax error.
- **A logger that replays its cache to peers that join late,** and a viewer that draws the nodes and the cluster.

Of the paper's three goals (sharing, distributing requests, access control) only the first was built, and nothing was measured.

What it left open, all of which fabsh has to answer: a node's identity was a random id it gave itself; code was fetched by address and run; results were not checked; two writers were settled by last write wins; there was no supervision, no timeout and no cleanup when a peer left.

The same cost showed up again in this repo. Experiment 173 loaded a program into the brain with Worker Loader and measured that the Effect runtime was 94% of each 423 KB bundle; its part 2 cut that by keeping the runtime once in the core (https://github.com/kamp-us/tea-fabrika/pull/221).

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

| What happened | The lesson |
|---|---|
| A standard library was designed before the kernel had one user: twelve design documents in 2024 for widgets, ports, streams and plugins, with no app. All of it was deleted or never built. | Let one real program force each kernel feature. |
| The 2024 actor kernel copied Erlang's `spawn`, `send` and `receive` directly. It polled its mailbox on a timer, nothing imported it, and it was deleted **(checked)**. | What worked later was a reducer per process with declared inputs and outputs. |
| A terminal bridge wrapped a WebSocket in a stream that the core pulled from. A read could not be cancelled, so tasks stayed stuck after a page refresh. | An adapter is handed `send` and `close` and is told about messages. It never owns the loop. |
| Tuval's commands ran outside the process model and needed a special rule (0372). | Anything in the kernel that is not a process will need a patch like it. |
| Tuval keyed saved state by an absolute path on one machine (0402). Moving to the cloud meant archiving whole containers. | Keep the log inside one tree rooted at `/`. |
| A node canvas was the place you edited, twice (2024 and 2026). Both times it lost to a text file. | The text is the source. The drawing is a view of it. |
| Two flow engines ran at once, each with its own ledger and retry counters. One was deleted. | One engine. |
| A plugin system sorted plugins by declared dependencies and never had a plugin. | Order between packs has not been needed in anything that ran. |
| A pipeline was packaged as a plugin while one piece still needed its home repo. | The home repo must use its own pack by the same route as everyone else. |
| An abstraction that shrank a Durable Object class to a few lines hid too much and was replaced within three weeks by a toolkit of plain layers. | Do not hide the layer below. |
| Agents each satisfied their own ticket and shipped three features that no person could reach. | A check on the whole path, not only on each step. An agent's own report of success is not a check. |

## What this says about the open calls

**The kernel, and the standard library in `/bin`.** The kernel never grew by taking in features. Features became programs, and in Tuval even the scheduler and the shell were programs. The test this gives: a thing that could be a program others reach by messages goes in `/bin`. fabsh already applies it once, since wiring sat in the Tuval kernel and is the `flow` program here.

**Loading code, and an adapter per environment.** This is the best-covered question: four builds of "one contract, an adapter per environment" plus microverse's bundles. Two cautions come with it. The adapter is message-based (see the mistakes table). And the contract between programs moved toward plain data even in the most Effect-heavy build (0445), so expect the pack contract to stay free of any one runtime's types.

**Packs.** Every earlier unit-with-a-manifest agrees on three points: it is installed and never copied in, its author's own repo gets it by the same route, and version fit is checked against a recorded floor. None was pinned by a content hash or had its own lock file. microverse did give each bundle a build hash and a list of exports.

**Flows.** The text is the source, and retry limits and the stop state are part of that text. One open point: Tuval ruled that each node owns its outgoing routes and that a top-level edge list is not how wiring is written. A flow script is a list of routes held by one program. The script does name the source first and its route after it, which fits the ruling, but the difference from a central wiring list has not been written down.

**Finding a program by a bare name.** Four shapes were used: a flat registry keyed by a declared name, a folder path that is the name, `owner/name`, and Tuval's scoped ids (0419). The last ruling is 0419's: the nearer name wins for the one asking, and it never replaces the global name for others.

**A shell for people and agents.** One registry for people, keys and agents is ruled (0348). In Tuval a command and an input to a process were two things. fabsh has one line form for both, and no record says whether commands were merged into inputs or dropped.

**Trust.** Fine-grained permissions were designed twice and both times lost to trust by place: people in the same room in a terminal multiplexer, and fully trusted local code in Tuval. fabsh's rule that a process acts as its input's sender is the first design here where a check on each message is meant to be built.

**Where the Ledger comes from.** Two lines meet. The name and the idea of an append-only log with one entry per call are in microverse (2018), where the ledger was written and never ran. The first ledger that worked comes from the pipeline line: a state file per run (2026-04), then the append-only lane ledger folded by a reducer (2026-08).

**The folder tree, mounts, and people and agents as folders.** Nothing earlier speaks to these. The nearest things are a command that mounted a remote machine's folder into the local tree (2016), a file system kept in memory behind the same interface as a real one (2016), and 0346's two identities.

## What this cannot tell us

- **A wider read of unpublished code was still running.** The microverse code facts above come from one agent's read in October and were not rechecked. Anything this record says has no ancestor may change when the wider read lands; this file should then be updated in place.
- **Most claims rest on one agent's reading.** The lead session rechecked seven of them. Six held, and one quote sat in a different file than the report said. One of the report's summaries was wrong in a way that matters (it called 0419 the opposite of a search path), and it is corrected above. Expect a few more errors of that size in the unmarked claims.
- **About 20 of the 464 Tuval-era decision records were read.** The five rulings on the kernel were read from the kernel issue, which restates them, and not from their own issues.
- **Why a project stopped is a guess** in nearly every case, and so is every statement about intent.
- **Much of the text in the 2025 and 2026 repositories was written by agents.** A decision record shows what was approved, which is not always what its author would say.
- **Work done for an employer was left out on purpose,** and two years (2019 and 2020) are nearly blank.
- **None of this was run.** Every behavior comes from reading code, records and one paper.
