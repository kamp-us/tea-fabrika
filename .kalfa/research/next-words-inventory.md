---
summary: The domain words next/ code uses today (libfabrika, tuval, the six programs, the fabrika app), each marked same as kalfa, clash, two names or own, with the file that says it; the big finds are process vs pid, rev and pos swapped, the door, and Identity's words said another way
---

# What words next/ uses today, and which clash with kalfa's

Question ([3160](https://github.com/kamp-us/tea-fabrika/issues/3160), on the map
[3159](https://github.com/kamp-us/tea-fabrika/issues/3159)): what domain words does `next/` use today, and which clash
with a kalfa glossary?

Read on 2026-12-01 at commit `ce25dc5b1`. Sources: the code itself (exported names, `_tag`s, error names, doc comments,
UI text) under `next/packages/libfabrika/src/`, `next/packages/tuval/src/`, `next/programs/*/` and
`next/apps/fabrika/src/`; every kalfa glossary on [the glossary map](../glossary/GLOSSARY-MAP.md); `next/AGENTS.md`'s
"Words" section; and the Rooms glossary in [PR 3158](https://github.com/kamp-us/tea-fabrika/pull/3158), not yet merged.
Test files were read only to confirm a meaning.

2026-12-04: PR 3158 has merged, so the Rooms glossary now lives at
[`next/packages/libfabrika/src/rooms/GLOSSARY.md`](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/rooms/GLOSSARY.md) and is the
first `next/` glossary. The three glossaries named below are still missing. Rechecked on main the same day: rev and pos,
the door and `ProcessId` still read as below. The kalfa glossaries for program, transport, ledger, codehost, chat and
telemetry have also changed since the read commit, so a row here may now be incomplete. One example: `K/program` now
defines **Down message** (`_Avoid_`: Down), which the "down" row and the program runtime's "Same as kalfa" list do not
know.

**Every word below is built:** it is a name in `next/` code that runs today. The only designed words are Rooms'. No
`next/` glossary exists yet: the map's leans `next/programs/pipeline/GLOSSARY.md`, `next/programs/inbox/GLOSSARY.md`
and `next/packages/tuval/GLOSSARY.md` are all missing.

Marks:

- **same**: a kalfa glossary defines it with the same meaning.
- **clash**: a kalfa glossary uses it for something else, or names the same thing with another word. Most clashes
  here are the second kind: the code says a word that a kalfa `_Avoid_` line lists.
- **two names**: `next/` names one thing two ways, in code or between code and a record.
- **own**: no kalfa glossary has it. Own words are listed only when a caller sees them.

Short paths: `L/` is `next/packages/libfabrika/src/`, `K/x` is `kalfa/x/GLOSSARY.md`.

## The short answer

1. **Process means something else.** In `next/`, a restart is a new process: `L/ProcessId.ts` ("A restart is a new
   process") and `next/AGENTS.md` "Words". In `K/program`, a process lasts across restarts and each life gets a new
   **Pid**, whose `_Avoid_` lists "Process id". So `ProcessId` names kalfa's pid, and `next/`'s "registered name"
   (`L/processes/Process.ts` `ProcessName`, `L/runtime/Send.ts`) is kalfa's **Process name**. A third name, "life",
   is used for the same thing (`L/processes/internal/processTable.ts` `Life`, about 33 uses in `L/runtime/Runner.ts`).
   This is a meaning clash, not only a spelling one, and `next/AGENTS.md` sides with the code.
2. **`rev` and `pos` are swapped against the Ledger.** `L/ledger/Log.ts` lines 119 to 122: `pos` is "Its place in its
   stream" and `rev` is "Its place in the whole log". `K/ledger` says the opposite: **Revision** is the place in the
   stream (`_Avoid_`: Pos) and **Position** is the place in the whole log (`_Avoid_`: Rev). One type, `L/Rev.ts` `Rev`,
   holds both. The pair spreads to `L/processes/Mailbox.ts` `Letter`, `L/processes/Process.ts` `Acked` and
   `StartAnswer`, `L/tasks/` `Receipt`, `L/packs/RepositoryTrust.ts` `Receipt` and `L/settings/Start.ts`.
3. **The gateway is also "the door".** `L/gateway/Gateway.ts`'s header: "the door a client connects to". The app's
   files are `door.ts`, `door-store.ts` and `door-nonce.ts`, which re-export `Gateway`, `gatewayStore` and
   `gatewayNonce`. `L/cloudflare/bindings.ts` has `type DoorService = GatewayCalls`, and `L/cloudflare/runtime.ts` has
   `ProjectDoorOptions` and a `door:` option. `K/transport` **Gateway** lists "door" under `_Avoid_`. "Door" also means a
   second thing: the "control door", the token-guarded control entry point (`L/cloudflare/Dispatcher.ts`,
   `L/cloudflare/control.ts`).
4. **Identity's words are said another way, almost everywhere.** person for **Human**, `Rank` and `as` for **Kind**,
   `founded` for **Created**, `Writer` for **Sender**, `Access` and `ClientManager` for **Membership**, `MemberEvent`
   for **Change**, knock, initialize, dial, handshake, nonce and `has` (details in [The door and
   who belongs](#the-door-and-who-belongs)).
5. **Program's avoided words are the runtime's everyday words:** letter, mailbox and inbox, `Msg`, model, view, watch,
   alarm and wake, crash, backoff, turn, process table and instance.
6. **The Ledger's code still has the names its glossary retired:** `Referee` (**Ledger object**), `WritePolicy`
   (**Admission**), `Sql` (**Database**), `Line` (**New entry**), `LedgerTurn` (**Transaction**). `K/ledger` names the
   first three as "today's name".
7. **Session has four meanings in code, none of them Agents'.** A signing right (`L/access/SessionManager.ts`
   `Session`), a socket's tag id (`L/transport/Connection.ts`, `L/cloudflare/connection.ts`), one start of the local
   runtime (`L/node/dev/DevLife.ts`), and a client's session process (`L/presence/Connections.ts`). The map says
   session means a harness session only.
8. **The Frame clash is real.** `next/packages/tuval/src/window/style.css` line 61: "The frame fills the window: the
   top bar, the workspace's tiles, then the status bar", with a `.frame` class in `window/main.tsx`. Transport's frame
   is used correctly in `L/transport/` and `L/client/`. Nothing says "chrome" yet.
9. **Shared folder names do not mean shared words, and mostly the words differ.** libfabrika imports only
   `@kalfa/config` (76 imports, in `settings/`, `node/`, `packs/`, `cloudflare/` and `desktop/`). Its `ledger/`,
   `permissions/`, `telemetry/`, `ci/` and `codehost/` each use several words their kalfa namesake avoids. Only
   `settings/`, which re-exports `@kalfa/config`, speaks its context's words.
10. **The programs are not the contexts the map expects.** `next/programs/pipeline` is a merge queue and merger with no
    ticket, step, plan, law, build, review or fix round. `next/programs/inbox` lists email-recovery notices with no ask,
    ticket or plan (its `README.md` says asks come in "later tiers"). So the map's Pipeline and Tracker words have no
    code under `next/` yet.

## Two names for one thing

| One thing                         | Its names                                                       | Where                                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The front door clients connect to | gateway, door, `DoorService`, `ProjectDoorOptions`              | `L/gateway/Gateway.ts`; `L/cloudflare/bindings.ts`; `L/cloudflare/runtime.ts`; `next/apps/fabrika/src/door*.ts`; `next/AGENTS.md`                                    |
| One life of a process             | `ProcessId`, process, life, pid                                 | `L/ProcessId.ts`; `L/processes/internal/processTable.ts` `Life`; `L/runtime/Runner.ts`; `L/runtime/Client.ts` `Pending.pid` (holds "its id, or the registered name") |
| The name a process starts under   | registered name, `ProcessName`                                  | `L/processes/Process.ts`; `L/runtime/Send.ts`; `L/runtime/Monitor.ts`                                                                                                |
| A monitor                         | monitor, watch, `Watch`, `Watched` (tag `"monitored"`), watcher | `L/processes/Monitors.ts`; `L/runtime/Monitor.ts` header; `next/apps/fabrika/src/brain.ts` `programMonitor(watch)`                                                   |
| "Watch" itself                    | a monitor; a client's view subscription; rebuild on save        | `L/runtime/Monitor.ts`; `L/runtime/Watchers.ts`; `L/node/dev/watch.ts`                                                                                               |
| Who sent an input                 | `Writer`, `Sender`                                              | `L/access/SessionManager.ts` `Writer`; `L/permissions/Senders.ts` `Sender`                                                                                           |
| An entry's writer fields          | `Line` fields, "sender fields", `Origin`, `Recorded`, `From`    | `L/ledger/Log.ts`; `L/packs/RepositoryTrust.ts` `Recorded`; `L/settings/Start.ts` `Origin`; `L/tasks/Task.ts` `Recorded`; `L/processes/Mailbox.ts` `From`            |
| Who belongs to the project        | `Access`, `ClientManager`, members                              | `L/access/Access.ts`; `L/access/ClientManager.ts`                                                                                                                    |
| One signed membership fact        | `MemberEvent`, `Change`                                         | `L/access/Access.ts`; `L/access/Text.ts`                                                                                                                             |
| Where an accepted call landed     | `Receipt` with three shapes                                     | `L/tasks/Tasks.ts` `{rev, arrivedAt}`; `L/packs/RepositoryTrust.ts` `{rev, pos}`; `L/settings/Start.ts`                                                              |
| A task's claim                    | `take`, `taken`, `assigned`                                     | `L/tasks/Task.ts`, `L/tasks/Tasks.ts`                                                                                                                                |
| The one who runs a task           | `Executor`, hands                                               | `L/tasks/Task.ts` (code says Executor, docs say hands)                                                                                                               |
| Fault injection                   | Chaos, Nemesis                                                  | `L/runtime/Chaos.ts`; `L/runtime/Nemesis.ts` (its `Off` error says "Chaos is disabled")                                                                              |
| A permission class                | right, `Permission`                                             | `L/permissions/Model.ts`, `L/permissions/Rebac.ts`                                                                                                                   |
| Who is connected now              | presence (folder), `Connections` (service)                      | `L/presence/Connections.ts`                                                                                                                                          |
| The layout area                   | desk, workspace                                                 | `next/packages/tuval/src/window/Layout.tsx`; `window/main.tsx`                                                                                                       |
| "down"                            | the `DOWN` message; a crash-looped name's waiting state         | `L/processes/Process.ts` `Down`; `L/processes/internal/processTable.ts` `State.down`                                                                                 |
| The connection id                 | `ConnectionId`, defined twice                                   | `L/gateway/Gateway.ts`; `L/cloudflare/bindings.ts`                                                                                                                   |
| `window`                          | a client kind; a program's registered view; a rate-limit window | `next/packages/tuval/src/window/main.tsx`; `L/runtime/Window.ts`; `L/gateway/RateLimit.ts`                                                                           |

## Clashes by context

Each row is a word `next/` code uses and the kalfa word it clashes with.

### The door and who belongs

Against `K/transport` and `K/identity`. Folders: `L/gateway/`, `L/access/`, `L/transport/`, `L/client/`,
`L/desktop/`, `L/cloudflare/`, `next/apps/fabrika/src/brain.ts`.

| next/ word                          | Where                                                                                                | kalfa says                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| door                                | see two names above                                                                                  | **Gateway** (`_Avoid_`: door)                                            |
| challenge nonce, `nonce`            | `L/gateway/GatewayNonce.ts`; `L/transport/Wire.ts` `Hello.nonce`                                     | **Challenge** (`_Avoid_`: nonce)                                         |
| initialize                          | `L/gateway/Gateway.ts` `initialize`; `brain.ts`                                                      | **Hello**, **Sign-in** (`_Avoid_`: initialize)                           |
| knock                               | `L/gateway/Gateway.ts` `knock`, RPC `gateway.knock`; `L/transport/Handshake.ts`                      | **Sign-in**, **Accept** (`_Avoid_`: knock)                               |
| dial, dialing                       | `L/transport/Link.ts`; `L/client/internal/dial.ts`; `next/AGENTS.md` ("dial the brain")              | **Connect** (`_Avoid_`: dial)                                            |
| Handshake                           | `L/transport/Handshake.ts`                                                                           | **Hello**, **Signal**, **Sign-in** (`_Avoid_`: handshake)                |
| Link                                | `L/transport/Link.ts`; tuval `window/words.ts` `type Link`                                           | **Connection** (`_Avoid_`: link); also Identity's and Program's **Link** |
| beat                                | `L/transport/Link.ts` `LinkMsg.beat`                                                                 | **Ping** (`_Avoid_`: beat)                                               |
| `has`                               | `L/transport/Wire.ts` `Hello.has`; `L/client/Commands.ts`                                            | **Feature** (`_Avoid_`: has)                                             |
| capability                          | `L/tasks/Task.ts` `Capability`                                                                       | **Feature** (`_Avoid_`: capability)                                      |
| Attached, attachment                | `L/transport/Wire.ts`; `L/cloudflare/connection.ts`                                                  | **Note** (`_Avoid_`: attachment)                                         |
| Answer (ok, refused, parked)        | `L/transport/Wire.ts` `Answer`                                                                       | **Answer** is the reply to a hello only                                  |
| Admission                           | `L/transport/Admissions.ts`                                                                          | Ledger's **Admission**; Identity **Grant** (`_Avoid_`: admission)        |
| `Identity` (a key)                  | `L/transport/ClientKey.ts`                                                                           | **Client key** (`_Avoid_`: identity)                                     |
| person                              | `L/access/Access.ts`, `L/transport/Wire.ts` `Who`, tuval UI "person key", `L/desktop/PersonCheck.ts` | **Human** (`_Avoid_`: person); **Kind** (`_Avoid_`: person key)          |
| `Rank`, `as`                        | `L/access/Access.ts` line 237 `Rank`                                                                 | **Kind** (`_Avoid_`: rank, as)                                           |
| `for`                               | `L/access/Access.ts` `Grant.for`                                                                     | **Acts for** (`_Avoid_`: a bare `for`)                                   |
| founded, Founder                    | `L/access/Access.ts` `MemberEvent.founded`; `L/access/ClientManager.ts`                              | **Created** (`_Avoid_`: founded)                                         |
| `Writer`                            | `L/access/SessionManager.ts`                                                                         | **Sender** (`_Avoid_`: writer)                                           |
| `Access`, `ClientManager`           | `L/access/`                                                                                          | **Membership** (`_Avoid_`: members)                                      |
| enrollment                          | `L/gateway/Gateway.ts`; `L/access/Text.ts`                                                           | **Join** (`_Avoid_`: enroll)                                             |
| approve, remove (menu)              | `L/desktop/Menu.ts`                                                                                  | **Grant** (`_Avoid_`: approval), **Revoke** (`_Avoid_`: remove)          |
| join, leave (a client's connection) | `L/presence/Connections.ts`; `brain.ts`                                                              | Identity's and Rooms' **Join**, **Leave**                                |
| session                             | see the short answer                                                                                 | Agents' **Session**; **Connection** and **Client** avoid it              |
| accept                              | `L/gateway/Gateway.ts` `accept`                                                                      | **Accept** (answering an invite)                                         |

Same as kalfa here: Gateway, Connect, ConnectionId, Hello, Frame (in `L/transport/` and `L/client/`), Ping, Grant,
Revoke, Added, Spent, Replaced, Recovery sheet, Device, Client, Client key, Passkey, Project.

### The program runtime

Against `K/program`. Folders: `L/runtime/`, `L/processes/`, `L/schedules/`, `L/coordination/`.

| next/ word                              | Where                                                                                                         | kalfa says                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ProcessId`, process (one life)         | `L/ProcessId.ts`; `L/processes/ProcessIdGenerator.ts`                                                         | **Pid** (`_Avoid_`: Process id)                                                                                       |
| `ProcessTable`                          | `L/processes/Process.ts`                                                                                      | **Registry** (`_Avoid_`: process table)                                                                               |
| letter                                  | `L/runtime/Runner.ts`, `L/processes/Mailbox.ts` `Letter`, `L/Id.ts` prefix `letter`, tuval `window/spoken.ts` | **Message** (`_Avoid_`: letter); Ledger's **Entry** too                                                               |
| Mailbox, inbox                          | `L/processes/Mailbox.ts`; `L/runtime/Runner.ts`; `L/Id.ts` prefix `mailbox`                                   | **Input** (`_Avoid_`: mailbox)                                                                                        |
| `Msg`                                   | `L/runtime/Client.ts` `ClientMsg`, `Code.ts` `CodeMsg`, `internal/supervisor.ts`; `L/packs/Open.ts`           | **Message** (`_Avoid_`: Msg)                                                                                          |
| model, `Model`                          | `L/runtime/Program.ts`, `State.ts`; every program's machine                                                   | **State** (`_Avoid_`: Model). Also tea's own word                                                                     |
| view                                    | `L/runtime/News.ts` `View`; `Program.ts` `Declaration.view`                                                   | **Output** (`_Avoid_`: View)                                                                                          |
| watch                                   | see two names above                                                                                           | **Monitor** (`_Avoid_`: Watch)                                                                                        |
| alarm, wake, schedule                   | `L/runtime/Entry.ts` `Alarm`; `L/runtime/MailWakeups.ts`; `L/schedules/ScheduledJob.ts`                       | **Timer** (`_Avoid_`: alarm, wake-up, schedule)                                                                       |
| crashed                                 | `L/processes/ExitReason.ts`                                                                                   | **Defect** (`_Avoid_`: crash); **Exit reason** is `killed`, `defect`, `taken_over`, the code has `kill` and `crashed` |
| backoff                                 | `L/runtime/internal/recovery.ts` `Policy.backoff`; `next/programs/pipeline/src/Settings.ts`                   | **Restart policy** (`_Avoid_`: backoff)                                                                               |
| turn                                    | `L/runtime/Runner.ts`; `L/runtime/ProcessStore.ts` `Checkpoint.turn`                                          | **Step**; Agents' **Turn** is another thing                                                                           |
| `Activity` (idle, stepping)             | `L/processes/Process.ts`                                                                                      | **Tool** (`_Avoid_`: Activity); Rooms' **Activity** is another thing                                                  |
| Cmd, handler                            | `L/runtime/Entry.ts`                                                                                          | **Tool**                                                                                                              |
| hands task, ask                         | `L/runtime/Hands.ts`, `HandsTasks.ts` `Ask`                                                                   | **Deferred tool** (`_Avoid_`: Ask)                                                                                    |
| instance                                | `L/node/dev/dev.ts`; `next/apps/fabrika/src/instance.ts`, `local-instance.ts`                                 | **Process** (`_Avoid_`: Instance)                                                                                     |
| restart decided by a supervisor         | `L/processes/Process.ts` `canRestart`; `L/runtime/internal/supervisor.ts`                                     | **Supervisor** only records; the **Restart policy** decides                                                           |
| Journal (one recovery job)              | `L/runtime/internal/supervisor.ts`; `L/runtime/RecoveryStore.ts`                                              | **Journal** is where a process's steps are saved                                                                      |
| `Opened` (a view watcher)               | `L/runtime/Runner.ts`                                                                                         | **Opened input** is an input an agent may send                                                                        |
| signal id space                         | `L/processes/Process.ts`                                                                                      | **Exit signal**; Transport's **Signal**                                                                               |
| `Process` Durable Object (one per name) | `next/apps/fabrika/src/brain.ts`                                                                              | **Process** is one running copy                                                                                       |

Same as kalfa here: Program, Step, Init, Child, Monitor, `noproc`, restart, Restart policy (`L/runtime/internal/recovery.ts`
`Policy`), Recovery (Program's sense), Journal (`L/client/Journal.ts`, `L/node/client/JournalSqlite.ts`), resend.

### The ledger and the write rules

Against `K/ledger` and `K/permissions`. Folders: `L/ledger/`, `L/permissions/`, `L/Sql.ts`, `L/Rev.ts`.

| next/ word                                                | Where                                                                                | kalfa says                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `rev`, `pos`                                              | `L/ledger/Log.ts`                                                                    | swapped; see the short answer                                              |
| head (newest rev only), end                               | `L/ledger/LedgerTransaction.ts` `LedgerTurn`                                         | **Head** is revision and position together                                 |
| `Line`                                                    | `L/ledger/Log.ts`                                                                    | **New entry** (`_Avoid_`: Line)                                            |
| `Referee`                                                 | `L/ledger/Referee.ts`                                                                | **Ledger object** (`_Avoid_`: Referee, today's name)                       |
| `WritePolicy`                                             | `L/ledger/WritePolicy.ts`                                                            | **Admission** (`_Avoid_`: Write policy)                                    |
| `Sql`                                                     | `L/Sql.ts`                                                                           | **Database** (`_Avoid_`: Sql, today's name)                                |
| `LedgerTurn`, transact                                    | `L/ledger/LedgerTransaction.ts`                                                      | **Transaction** (`_Avoid_`: Turn, transact)                                |
| writer fields (`by`, `for`, `sentAt`, `traceId`, `build`) | `L/ledger/Log.ts` `Line`                                                             | **Metadata**, split into **Slot**s filled by **Stamp**s                    |
| `_tag` on an entry                                        | `L/ledger/Log.ts`                                                                    | **Entry type**; `next/AGENTS.md` wants `_tag`, so the two records disagree |
| Row, `bad_row`                                            | `L/ledger/Log.ts`                                                                    | **Entry** (`_Avoid_`: row)                                                 |
| fact                                                      | `next/programs/inbox/src/program.ts` `Fact`; `L/runtime/Code.ts` `code.loaded` facts | **Entry** (`_Avoid_`: fact)                                                |
| `RuntimeRecord`                                           | `L/runtime/ProcessStore.ts`                                                          | **Entry** (`_Avoid_`: record)                                              |
| History                                                   | `L/processes/Mailbox.ts`, `ProcessHistory.ts`                                        | **Log** (`_Avoid_`: history)                                               |
| `Admission` (a program's check of a message)              | `L/runtime/Program.ts`                                                               | **Admission** is a rule inside an append                                   |
| tuple, row                                                | `L/permissions/Relation.ts`                                                          | **Relationship** (`_Avoid_`: tuple, row)                                   |
| `Relations`                                               | `L/permissions/Relations.ts`                                                         | **Relationship store**                                                     |
| `Ref`                                                     | `L/permissions/Rebac.ts`                                                             | **Reference** (`_Avoid_`: ref)                                             |
| right                                                     | `L/permissions/Model.ts` docs                                                        | **Permission** (`_Avoid_`: right)                                          |
| `within`                                                  | `L/permissions/Rebac.ts`                                                             | **Check** (`_Avoid_`: within)                                              |
| person, member (types in the model)                       | `L/permissions/Model.ts`                                                             | Identity's **Human** (`_Avoid_`: person, member)                           |
| fabrika (object type)                                     | `L/permissions/Model.ts`                                                             | Identity's **Project** (`_Avoid_`: fabrika)                                |
| actor                                                     | `L/packs/RepositoryTrust.ts`                                                         | **Subject** (`_Avoid_`: actor)                                             |

Same as kalfa here: Entry, Append, Read, Wait, Step, Page, Stub, Remote ledger, Relation, Subject, Object, Model,
Permission, Union, Check, Proof, Denied, Sender (`L/permissions/Senders.ts`). `arrivedAt` and `sentAt` are `next/`'s
own, from `next/AGENTS.md`.

### Delivery, CI and code hosting

Against `K/delivery`, `K/ci` and `K/codehost`. Folders: `next/programs/pipeline/`, `L/ci/`, `L/codehost/`.

| next/ word                               | Where                                                                                             | kalfa says                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| change, `ChangeId`                       | `next/programs/pipeline/src/Change.ts`; `L/codehost/CodeHost.ts`                                  | **Change request**, **Change request id** (`_Avoid_`: change id)                           |
| merged, merger, merge                    | `next/programs/pipeline/src/Mail.ts`, `Merger.ts`; `L/codehost/CodeHost.ts` `merge`               | **Landed** (`_Avoid_`: merged); merge is never bare; Delivery never asks the host to merge |
| enqueue                                  | `next/programs/pipeline/src/Mail.ts`                                                              | **Queued** (`_Avoid_`: enqueued)                                                           |
| drop, abandon                            | `next/programs/pipeline/src/Mail.ts`                                                              | **Withdrawn** (`_Avoid_`: abandoned, dropped)                                              |
| line, merge queue                        | `next/programs/pipeline/src/Queue.ts`                                                             | **Queue**                                                                                  |
| verdict green, red, pending, lost        | `next/programs/pipeline/src/Change.ts` lines 53 to 56                                             | **Verdict** (`_Avoid_`: green, red); CI says passed, failed                                |
| `CheckRun`, `runs`                       | `L/ci/Ci.ts`; `next/programs/pipeline/src/Change.ts`                                              | **Check** (`_Avoid_`: check run); `next/AGENTS.md` bans bare "run"                         |
| Conclusion (success, failure, cancelled) | `L/ci/Ci.ts`                                                                                      | **Verdict** (`_Avoid_`: conclusion); **Passed**, **Failed**, **Canceled**                  |
| Status (queued, running, done)           | `L/ci/Ci.ts`                                                                                      | **Pending** (`_Avoid_`: queued, running)                                                   |
| head (of a change)                       | `L/codehost/CodeHost.ts`                                                                          | **Newest commit** (`_Avoid_`: head)                                                        |
| plan (checks per kind)                   | `next/programs/pipeline/src/Change.ts` `Plan`                                                     | the map's Pipeline and Tracker plan                                                        |
| job                                      | `next/programs/pipeline/src/Merger.ts`; `L/schedules/ScheduledJob.ts`; `L/telemetry/` `JobRecord` | CI's **Job**                                                                               |
| build (a code hash, a bundle)            | `L/runtime/Built.ts`; `next/apps/fabrika/src/build.ts`; `L/node/build/`                           | CI's **Build**                                                                             |

Same as kalfa here: Queue, Land, Check (`next/programs/pipeline/src/Change.ts` `Check`), change states open, draft,
closed, merged, Refused, and git's Commit, Tree, Path, Conflict.

### Configuration, telemetry, records, rooms

| next/ word                                | Where                                                                                 | kalfa says                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| version (`fabrika-version`)               | `L/settings/Declarations.ts`                                                          | **Minimum version**                                                                    |
| person's file, repo's file, person path   | `L/settings/Declarations.ts`; `L/repositories/Repositories.ts`                        | **User configuration**, **Repo configuration**                                         |
| `Origin` (writer fields)                  | `L/settings/Start.ts`                                                                 | Configuration's **Origin** is where a value came from                                  |
| Source (a source folder), `starts.source` | `L/repositories/Repositories.ts`; `L/settings/Start.ts`                               | Configuration's **Source**                                                             |
| origin (a clone's remote)                 | `L/repositories/Repositories.ts`                                                      | git's **Remote**                                                                       |
| Snapshot (inbox and restarts; repo state) | `L/processes/ProcessHistory.ts`; `L/repositories/Repositories.ts`                     | Configuration's and Code hosting's **Snapshot**                                        |
| `repo.revision`                           | `L/settings/Start.ts`                                                                 | git's **Commit id**; Ledger's **Revision**                                             |
| Options                                   | `next/apps/fabrika/src/settings.ts`                                                   | **Setting** (`_Avoid_`: options)                                                       |
| tag, `SpanTag`                            | `L/telemetry/Trace.ts`; `L/SpanTag.ts`                                                | **Attribute** (`_Avoid_`: tag)                                                         |
| sink, `SpanSink`                          | `L/telemetry/Sink.ts`                                                                 | **Store** (`_Avoid_`: sink)                                                            |
| record, chain, part                       | `L/telemetry/Records.ts`                                                              | **Span log**                                                                           |
| workspace                                 | `L/tezgah/`; tuval `window/Layout.tsx`; `next/programs/tezgah/`                       | Identity's **Project** (`_Avoid_`: workspace)                                          |
| command, label                            | `next/programs/tezgah/src/commands.ts`                                                | CLI's **Command**; Code quality's and Identity's **Label**                             |
| note                                      | `next/programs/checklist/src/program.ts`                                              | Transport's **Note**                                                                   |
| Usage (isolate timings)                   | `L/runtime/IsolateUsage.ts`                                                           | Agents' **Usage** (tokens and cost)                                                    |
| notice                                    | `L/processes/Process.ts` notice ids; `next/programs/inbox/` rows                      | Rooms' **Notice** (designed) is a speakerless line in a room                           |
| member                                    | `L/processes/internal/processTable.ts` `Start.first.member`; `L/permissions/Model.ts` | Rooms' **Member** (designed); Identity's **Human** avoids it                           |
| presence                                  | `L/presence/Connections.ts`                                                           | **same** as Rooms' **Presence** and Identity's line "presence means who is online now" |

Same as kalfa here: Setting, Setting group, App, Snapshot (`L/settings/Start.ts`), restart setting (field name
`reload`, which comes from `@kalfa/config` itself), Span, Trace, Content record. Rooms' fork, join, leave, typing
indicator and activity have no code under `next/` in their Rooms sense.

## Folder by folder

What each folder's caller-facing words are, in brief. "Mostly own" means few kalfa words apply.

- `L/access/`: who belongs. Identity's subject in other words; see the door table.
- `L/ci/`: a host's check runs and their conclusion and status. Every word clashes with CI or Code hosting.
- `L/client/`: window, hands and headless clients; dial, knock, journal, key bindings, the tezgah client. Kinds match
  Identity; dial and knock clash.
- `L/cloudflare/`: Durable Object wiring (Project, Process, Connection, Brain), door, control door, session, quotas.
- `L/codehost/`: change, head, main, merge. Code hosting's subject in other words.
- `L/coordination/`: defines nothing; re-exports Mailbox, Letter, Activity, Down, Dead, Grant, Revoke, Session and
  others, so their clashes are public surface (`L/coordination/index.ts`).
- `L/desktop/`: the brain process's life, a person check, the menu. Mostly own.
- `L/email/`: test files only.
- `L/gateway/`: the gateway; see the door table.
- `L/ledger/`: the ledger; see its table.
- `L/mcp/`: tools an agent sees. Clashes with Program's **Tool**.
- `L/node/`: Node hosting: dev runtime life, OS `Pid` (a fourth meaning of pid), builds, the hands' journal and key,
  settings load.
- `L/packs/`: program names (`pack/program`) and repository trust. Own, plus actor and `Msg`.
- `L/permissions/`: ReBAC. Close to Permissions, with tuple, row, ref, right and within.
- `L/presence/`: connected clients. Matches presence; join, leave, session and probe clash.
- `L/processes/`: process life, mailbox, monitors, children, quotas. Program's subject, with process meaning pid.
- `L/repositories/`: local clones. Close to git, with snapshot, origin, source and `ObjectId`.
- `L/runtime/`: the program runtime (about 28,000 lines). Program's subject; most avoided words live here.
- `L/schedules/`: a repeating job. Clashes with **Timer** and CI's **Job**.
- `L/settings/`: re-exports `@kalfa/config`. Mostly the same as Configuration.
- `L/tasks/`: work a program hands to a hands client: task, request, take, executor, capability, result. Mostly own.
- `L/telemetry/`: spans. Close to Telemetry, with tag, sink and record.
- `L/tezgah/`: workspace, tile, layout, split, focus. Own, apart from workspace.
- `L/` top-level files: `Id.ts` prefixes include `person`, `letter`, `mailbox`, `cmd`; `ProcessId.ts`, `Rev.ts`,
  `Sql.ts` and `SpanTag.ts` are covered above.
- `next/packages/tuval/src/`: the window: frame, window, tile, desk, workspace, link states, person key, letter.
- `next/programs/chaos/`, `counter/`: own words only.
- `next/programs/checklist/`: item, check, Done, note.
- `next/programs/inbox/`: recovery notices; letter, fact, location, model, view.
- `next/programs/pipeline/`: a merge queue; see the Delivery table.
- `next/programs/tezgah/`: the window manager; workspace, command, label.
- `next/apps/fabrika/src/`: brain, door, instance, build, settings, objects; join and leave for connections.

## What next/'s own records say

- `next/AGENTS.md` "Words" says "a restart is a new process", the opposite of `K/program`. It also says "dial the
  brain" and "`client` means any of them at the door", two words `K/transport` avoids. It wants `_tag` on entries,
  which `K/ledger`'s **Entry type** steers away from.
- `next/AGENTS.md` bans bare "run". The code still has `CheckRun` (`L/ci/Ci.ts`), `runs`
  (`next/programs/pipeline/src/Mail.ts`), `run: LiveWindow` (`next/packages/tuval/src/window/main.tsx`) and
  `const run` (`next/apps/fabrika/src/entry/browser.tsx`).
- "brain" is used everywhere (`next/apps/fabrika/src/brain.ts`, `L/desktop/Brain*.ts`, settings `brainMemory`) and no
  glossary defines it.

## What this cannot tell us

- **The lists were gathered by five read-only readers, one per folder group, and I checked only the headline claims
  against the source:** rev and pos, `Referee`, `WritePolicy`, `Sql`, door, `ProcessId` vs Pid, `Rank`, exit reasons,
  the pipeline verdict, tuval's frame and the import count. A single row in the long tables may be wrong.
- **"Own" is not a verdict that the word is fine.** It only means no kalfa glossary has it. Words like brain, hands,
  tile and letter still need a home in a `next/` glossary.
- **It does not decide anything.** Which side moves in each clash (the code, or a kalfa glossary, as with process and
  `_tag`, where `next/AGENTS.md` already sides with the code) is for the word-list tickets on the map.
- **It is a snapshot.** Code under `next/` moves daily, and the Rooms glossary is not merged yet
  (2026-12-04: it has since merged; see the dated line at the top).
- **It skips general programming words** and anything only a test file says.
