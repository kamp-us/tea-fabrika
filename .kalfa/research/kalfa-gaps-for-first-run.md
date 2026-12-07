---
summary: For each step of a first run and the base under it, which kalfa package does the job, its state (built and tested, used live by fabrikalfa, or words only), what is missing and which next/ copy it replaces, read from main at 38f65b5e9; fabrikalfa runs the code host client, ledger, secrets and permissions live, but nothing in kalfa starts an agent, hands work to a hands node, receives a code host's events or runs a Program in a deployed app, and Task, Agents, Tracker, Delivery and Window are words only
---

# For each step of the first run, which kalfa package does it, and what is missing?

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3470, a child of the map https://github.com/kamp-us/tea-fabrika/issues/3464.

Read on 2026-12-06 from the files on main at commit `38f65b5e9`. Primary sources only: each `kalfa/<package>/` (its
`package.json`, `src`, tests and `GLOSSARY.md`), `fabrikalfa/`, the decisions and the runbook. I did not redo the
inventory of `next/` ([next-inventory-for-first-run](https://github.com/kamp-us/tea-fabrika/blob/research/next-inventory-for-first-run/.kalfa/research/next-inventory-for-first-run.md)).
It tells what `next/` runs; this note tells what kalfa gives instead. A claim I could not settle from a file is marked
**guess**.

## How each part is marked

- **Used live by fabrikalfa.** `fabrikalfa/src` imports it, and it is part of the Worker that
  `.kalfa/runbooks/deploy-fabrikalfa.md` deploys.
- **Built and tested.** The package has code and tests on main. Where fabrikalfa also uses it, the row says so, and
  otherwise no deployed app does. I ran each package's plain tests on this commit (see "What this cannot tell us").
- **Words only.** A `GLOSSARY.md`, a decision or a research note names it, and no package or code stands behind the word. The folders
  `kalfa/agents`, `kalfa/chat`, `kalfa/delivery`, `kalfa/incidents`, `kalfa/reconciliation`, `kalfa/tracker` and
  `kalfa/window` hold a `GLOSSARY.md` and nothing else (no `package.json`). Dispatch is named in
  `.kalfa/glossary/GLOSSARY-MAP.md` with the path `kalfa/dispatch/GLOSSARY.md`, which does not exist; decision 0116 says
  Dispatch shrinks to picking a node that can do the work.

## The answer

A first run can stand on four real kalfa parts: the code host client (`@kalfa/codehost` over `@kalfa/github`), the ledger
(`@kalfa/ledger`), secrets (`@kalfa/secrets`) and permissions (`@kalfa/permissions`). fabrikalfa runs all four in its
Worker, which the runbook says was deployed on 2026-11-30. It logs in as the GitHub App, comments on an issue and opens
or closes a draft pull request. Apart from the Turborepo cache Worker (`next/apps/turbo-cache`), that is the only kalfa
code deployed anywhere.

What makes it a run and not a bot is missing. Biggest first:

1. **Task, the work whose answer comes later.** Words only. Decision
   [0116](../decisions/0116-kalfa-has-six-core-pieces.md) puts it in `@kalfa/program`. The package has `Tool`, which
   saves an answer when the call ends (`kalfa/program/src/Tool.ts`). The glossary's "Deferred tool" has no code
   (`kalfa/program/GLOSSARY.md` line 152). Plan, build and review are all agent work with a late answer, so three of the
   seven steps wait on this.
2. **An agent harness client.** Words only, and not even a package. `kalfa/agents` holds a `GLOSSARY.md` and nothing
   else. Nothing starts a harness or reads its answer. The protocol facts are in `.kalfa/research/acp-client-facts.md`.
3. **A hands node.** No kalfa package runs git and the harness on the owner's Mac and talks to the brain. Its parts
   exist: Program on a ledger (`@kalfa/program/ledger`), a SQLite ledger (`@kalfa/ledger/sqlite`), Transport and
   Identity's `hands` key. But the Ledger's sign-in refuses a `hands` client on purpose
   (`kalfa/identity/src/MembershipLedger.ts` line 354, decision
   [0076](../decisions/0076-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md)). Hands need another door,
   and no package has one. `@kalfa/git` works on bare repositories only. It has no checkout, no working copy and no push
   (`kalfa/git/src/Repository.ts` header).
4. **A code host's events.** No file in `kalfa/` mentions a webhook. What exists is polling. Codehost reads take a
   `Since` time (`kalfa/codehost/src/Issue.ts`), and the GitHub CI host polls every 30 seconds (`kalfa/ci/README.md`).
   The events research is
   [the codehost events note](https://github.com/kamp-us/tea-fabrika/blob/research/codehost-events/.kalfa/research/codehost-events.md).
5. **The GitHub writes the run needs.** `@kalfa/codehost` has five write kinds: commit, comment, open, close and post a
   check (`kalfa/codehost/src/Write.ts`). It cannot claim a ticket (assign, label), close an issue, push a branch or
   turn on auto-merge. fabrikalfa narrows it more. It comments on issues only, commits only to an existing
   `fabrikalfa/try/*` branch (`fabrikalfa/src/HostCommit.ts` line 11), answers only the asker `owner`, and never shows
   the token it gets (`fabrikalfa/src/Ask.ts` header). The code that logs in as the App and writes is app code in
   `fabrikalfa/src/Grant.ts`. It is not a package.
6. **Children, monitors and supervision on the Cloudflare runner.** `Process.startChild`, `terminateChild`, links and
   monitors die with "does not run on the Cloudflare runner yet", and the runner refuses supervised programs
   (`kalfa/program/src/cloudflare/internal/process.ts`, `kalfa/program/src/cloudflare/RunnerObject.ts` line 111).
   The tickets are https://github.com/kamp-us/tea-fabrika/issues/3343,
   https://github.com/kamp-us/tea-fabrika/issues/3344 and https://github.com/kamp-us/tea-fabrika/issues/3345. Each wake
   also replays a journal from its start (https://github.com/kamp-us/tea-fabrika/issues/3346). A process that sends
   messages and sleeps on a timer works there today. The runner also takes services for a program's tools (`services` in
   `kalfa/program/src/cloudflare/RunnerObject.ts`), but I found no runner test that uses a tool. A ticket process that
   starts a process per step does not work.
7. **No deployed app runs `@kalfa/program`, `@kalfa/identity`, `@kalfa/transport` or `@kalfa/ci`.** Their plain tests
   pass, and the runner's laws run on a real workerd in CI's full run. I searched every `.ts`, `.tsx`, `.mjs` and
   `.json` file outside `node_modules`. Only the `effect-peers` test matrix imports `@kalfa/program`. Only
   `@kalfa/ledger` imports `@kalfa/transport`. A lint config, repo tests and a `package.json` under `.github/ci` are the
   only mentions of `@kalfa/identity` and `@kalfa/ci`. `@kalfa/markdown` has no importer. The first deploy of a Program
   runner will find what tests did not.
8. **Contracts the run names, with no code:** Tracker, Delivery, Chat and Window. A first run can borrow each one.
   Tickets are GitHub issues read through codehost. Landing is GitHub's merge queue (decision
   [0102](../decisions/0102-land-is-fabrikalfas-last-job.md)). The owner's view is a person reading the ledger.
9. **Two links nobody built.** Nothing stamps an Identity sender on a message (no `LedgerMiddleware` in
   `kalfa/identity/src`). Permissions guards a step and has only a memory store (`kalfa/permissions/package.json`,
   exports), so "what may this identity send" is not yet a rule on an inbox append. fabrikalfa's askers are bearer
   tokens and not Identity (`fabrikalfa/GLOSSARY.md`, "Asker").
10. **A way for the owner to see the run.** There is no Window package. Telemetry has no span store on the ledger. Its
    `/ledger` entry holds the build stamp only (`kalfa/telemetry/src/Ledger.ts`). The `kalfa` command has one
    subcommand, `records` (`kalfa/records/package.json`, field `kalfa.cli`).

I am about 70% sure of this order. Items 1 to 3 come first because the three agent steps need all of them and none has code. The order
of items 4 to 6 depends on which run is smallest, which is
https://github.com/kamp-us/tea-fabrika/issues/3468.

For scale, not as an estimate: `@kalfa/ci` is 35 source files and 34 test files, `@kalfa/transport` is 40 and 32, and
`@kalfa/codehost` is 84 and 63. A new package such as Agents would likely land near the small end. **Guess.**

## What fabrikalfa runs live, and how

fabrikalfa is one Cloudflare Worker and one Durable Object. A cloud session deploys it, and the runbook records the first
real deploy on 2026-11-30 (`.kalfa/runbooks/deploy-fabrikalfa.md`). It has two routes, `POST /grants` and `GET /health`
(`fabrikalfa/src/Routes.ts`). It has no webhook route, no Program and no long-running process.

An ask on `POST /grants` runs in one fixed order (`fabrikalfa/src/Grant.ts` header). It checks the asker's permissions
and keeps each decision. It checks that the app may fetch its key, fetches the GitHub App key and logs in as the App. It
does one typed write through codehost, keeps a record and revokes the grant.

| kalfa package | Where fabrikalfa uses it | What it does there |
|---|---|---|
| `@kalfa/ledger/cloudflare` | `fabrikalfa/src/worker.ts` | The `Records` Durable Object holds the ledger on its own SQLite; the Worker reaches it through a stub. Every record is kept here. |
| `@kalfa/secrets` and `/cloudflare` | `fabrikalfa/src/Grant.ts`, `worker.ts` | The App's key is a declared secret, fetched only with the proof of a permission check, from a Worker secret. |
| `@kalfa/permissions` and `/memory` | `fabrikalfa/src/Model.ts`, `Relationships.ts`, `Grant.ts` | One relation and one permission per action on a repository. The rows come from the settings file, into a memory store. |
| `@kalfa/github` and `/live` | `fabrikalfa/src/Grant.ts` | The App login (`Login.App`) and the HTTP client. |
| `@kalfa/codehost` and `/github` | `Grant.ts`, `ChangeRequest.ts`, `Comment.ts`, `HostCommit.ts` | Access grants; open or find a draft change request and close one with a note; comment on an issue; a host commit. |
| `@kalfa/config` | `fabrikalfa/src/Settings.ts`, `alchemy.run.ts` | Reads the settings file at deploy and hands the Worker a snapshot. |
| `@kalfa/telemetry/ledger` | `fabrikalfa/src/LedgerWriter.ts` | Stamps each ledger write with the Worker's build. Only the stamp. |

fabrikalfa declares `@kalfa/telemetry` and uses only that stamp. It does not import `@kalfa/program`,
`@kalfa/identity`, `@kalfa/transport`, `@kalfa/ci` or `@kalfa/git` (`fabrikalfa/package.json`).

The pull request text says which writes were proven live. I did not recheck them.

- Issue comment: one live request with matched receipts
  (https://github.com/kamp-us/tea-fabrika/pull/3064#issuecomment-7329162257).
- Open, repeat and close of a draft pull request:
  https://github.com/kamp-us/tea-fabrika/pull/3065#issuecomment-7334978079.
- Host commit on a trial branch: merged with "No live proof" in its text
  (https://github.com/kamp-us/tea-fabrika/pull/3068). Its ticket is still open
  (https://github.com/kamp-us/tea-fabrika/issues/2670).

## The table

Each row's evidence is the file named in the row.

### The steps

| Step | Kalfa package that does it | State | Missing for a first run | next/ copy it replaces |
|---|---|---|---|---|
| A ticket is picked up | `@kalfa/codehost` reads issues and their comments (`kalfa/codehost/src/Read.ts`; GitHub adapter `kalfa/codehost/src/github/CodeHostGitHub.ts`). Tracker has no package (`kalfa/tracker/GLOSSARY.md`). | Codehost reads: built and tested, not used live (fabrikalfa never reads issues). Tracker: words only. | Something that notices a ticket (see the events row). A write that claims a ticket or closes it: `kalfa/codehost/src/Write.ts` has no assign, label or close-issue kind. The Tracker contract (ticket, status, criteria) has no code. | None. `next/` has no tracker code (`kalfa/tracker/GLOSSARY.md` line 7). Today's frozen version has a tracker, and it is not in `next/`. |
| Planned | An agent task writes the plan file (`.agents/skills/lead/SKILL.md`, step 1). `@kalfa/markdown` reads and writes its frontmatter (`kalfa/markdown/package.json`). `@kalfa/records` checks records. | Markdown and records: built and tested. The agent task: words only (next row). | Everything the next row lists, since a plan is agent work too. A way to get the plan file onto a branch: no kalfa package pushes. | None. |
| Built by an agent on a hands node | Agents (the harness) and Task (the late answer): words only. The hands node's parts: `@kalfa/program/ledger` on Node, `@kalfa/ledger/sqlite`, `@kalfa/transport`, `@kalfa/identity` (key kind `hands`), `@kalfa/git`. | Agents and Task: words only. The parts: built and tested. `@kalfa/git`: built and tested, bare repositories only, no push. | Task (`@kalfa/program`). Agents (a new package: start a harness, send a prompt, read the end and the usage; budget). A hands program and its commands: check out a branch to a working copy, run the harness in it, turn the result into a commit, push or send it. A door for hands, since the Ledger refuses a `hands` sign-in (`kalfa/identity/src/MembershipLedger.ts` line 354). Somewhere on the Mac to keep keys: Secrets has only a memory store and a Cloudflare one (`kalfa/secrets/src/MemoryStore.ts`, `CloudflareStore.ts`). | `next/packages/libfabrika/src/tasks/` (`Task.ts`, `Tasks.ts`, `TasksLedger.ts`), `runtime/Hands.ts`, `runtime/HandsTasks*.ts`, `gateway/Tasks.ts`, `gateway/TaskAccess.ts`, `client/HandsMachine.ts`, `client/HandsStart.ts`, `node/client/` (`CommandsNode.ts`, `JournalSqlite.ts`, `KeyFile.ts`), `next/apps/fabrika/hands.ts`. `next/` starts no agent. `mcp/Tools.ts` only turns a program's ports into tools an agent could call. |
| Reviewed | The same agent task as the build. It reads the change with `@kalfa/codehost` (change request, reviews) and the diff with `@kalfa/git` (`diff`, `readFile`, after a fetch). It posts the verdict with codehost's comment writer. | Reads: built and tested. Comment write: used live by fabrikalfa, on issues only (`fabrikalfa/src/Comment.ts`). The agent: words only. | The agent task. A comment ask on a change request: codehost's GitHub adapter can comment on both a change request and an issue (`kalfa/codehost/src/github/CodeHostGitHub.ts`), but fabrikalfa takes `CommentOnIssue` only. Tying a verdict to the commit it judged: Approval and the carry rule are words only (`kalfa/delivery/GLOSSARY.md`). Codehost has no review write, which fits "no agent approves a pull request" (`AGENTS.md`). | None. `next/`'s queue takes a change with no approval (`kalfa/delivery/GLOSSARY.md`, last section). |
| Checked by CI | `@kalfa/codehost` reads the host's checks (`Read.checks`, `Check` tally in `kalfa/codehost/src/Check.ts`). `@kalfa/ci` asks for a build and waits for a verdict (`CI.verdict`), over a build host. | Both built and tested. Neither used live. `@kalfa/ci` is a dependency of `.github/ci/package.json`, and no file there imports it (checked by search). | What "green" means: the names that count are Delivery's job list, words only. Codehost's tally takes the caller's list of names. For `@kalfa/ci` on GitHub: a login that may push a branch (a workflow's own token starts no run, `kalfa/ci/README.md`), and fabrikalfa shows no token. Cancel is not built on the GitHub host. A first run can skip `@kalfa/ci`: GitHub runs its checks on a pull request by itself, and codehost reads them. | `next/packages/libfabrika/src/ci/Ci.ts` and `CiTest.ts` (`start`, `at`). |
| Landed | Delivery has no package (words only). GitHub's merge queue lands today (decision 0102; `.agents/skills/lead/SKILL.md`, step 5). Codehost can read that a change request is merged. | Delivery: words only. Codehost's read: built and tested. | A write that turns on auto-merge or joins the queue: none in codehost (search for auto-merge finds only a repository setting). A hand step covers it. Delivery (queue, candidate, landing style) has no code in kalfa. | `next/programs/pipeline/src/` (`Queue.ts`, `Merger.ts`, `Mail.ts`, `handlers.ts`, `Settings.ts`, `Change.ts`) and `next/packages/libfabrika/src/codehost/CodeHost.ts` (`update`, `merge`). `kalfa/delivery/GLOSSARY.md` says the pipeline is Delivery's code under another name. |
| The owner watches | `@kalfa/program/view` (a page loop over a process's output stream on the ledger), `@kalfa/ledger` reads, `@kalfa/telemetry`. | View and ledger reads: built and tested. Telemetry: the build stamp is used live; the tracer and a memory span store are built and tested; no ledger span store. Window: words only. | Something that shows the run. A read command: the `kalfa` command has only `records`. Spans kept on the ledger. The smallest view is the owner's choice (the map's open list). | `next/packages/libfabrika/src/telemetry/` (`RecordPart.ts`, `Records.ts`, `Sink.ts`, `Trace.ts`), `next/packages/libfabrika/src/cloudflare/record.ts`, `next/packages/tuval/`, `next/apps/fabrika/src/entry/browser.tsx`. |

### Under several steps

| Part | Kalfa package that does it | State | Missing for a first run | next/ copy it replaces |
|---|---|---|---|---|
| The code host's events | None. `@kalfa/codehost` is request and response (`kalfa/codehost/GLOSSARY.md`; `kalfa/codehost/src/CodeHost.ts` has only `get`). | No code. | A door for GitHub's webhooks, dedupe by delivery id, catch-up reads, and the long-running process per repository that holds them. Read the events note linked in the answer. Polling stands in meanwhile. | None. `next/` has no GitHub client. |

### The base

| Part | Kalfa package that does it | State | Missing for a first run | next/ copy it replaces |
|---|---|---|---|---|
| Runner and processes | `@kalfa/program` (`/cloudflare` runner, `/ledger`, `/memory`, `/view`). | Built and tested (61 test files in a plain run). The Cloudflare runner's laws run on a real workerd in `kalfa/program/src/cloudflare/Runner.integration.test.ts`. Not used by any app. | Task. Children, links, monitors and supervision on the runner (tickets 3343 to 3345). A checkpoint for the journal (3346). `Call` and `Schedule` are "designed, not built" (`kalfa/program/GLOSSARY.md`). The rename of place to node (decision 0116) is not done. | `next/packages/libfabrika/src/runtime/` (`Runner.ts`, `Entry.ts`, `StartChild.ts`, `Send.ts`), `processes/`, `schedules/ScheduledJob.ts`, `cloudflare/ProcessObject.ts`. |
| Ledger | `@kalfa/ledger` (`/memory`, `/sqlite`, `/cloudflare`, `/transport`). | Built and tested. Used live by fabrikalfa through `/cloudflare` (`fabrikalfa/src/worker.ts`). | Nothing found for a first run. fabrikalfa wires no Waker (`nobody`, `fabrikalfa/src/worker.ts`), so the wake from the ledger to a runner has only test proof (`kalfa/program/src/cloudflare/runner-worker.test-support.ts`, run by `Runner.integration.test.ts`). | `next/packages/libfabrika/src/ledger/`, `processes/*Ledger.ts`, `tasks/TasksLedger.ts`, `access/ClientManagerLedger.ts`, `cloudflare/CloudflareSql.ts`. |
| Identity and permissions | `@kalfa/identity` (keys, signed changes, sign-in, membership log on the ledger). `@kalfa/permissions` (model, check, guard). | Identity: built and tested, not used by any app. Permissions: built and tested, used live by fabrikalfa with a memory store. | A sender stamp on messages (no code). A rule on an inbox append: Permissions has no ledger store and guards a step only. A way to bring a hands key in (see above). fabrikalfa's askers are tokens, so Fabrika would need an asker row in the settings file, and a deploy. | `next/packages/libfabrika/src/access/` (`Access.ts`, `ClientManager*.ts`, `SessionManager.ts`), `permissions/` (`Rebac.ts`, `Relations*.ts`, `Senders.ts`), `transport/ClientKey.ts`, `transport/Sshsig.ts`. |
| Transport | `@kalfa/transport` (frames, a Cloudflare gateway that sleeps with its sockets), and the ledger over it (`@kalfa/ledger/transport`). | Built and tested. Not used by any app: fabrikalfa reaches its ledger by a Durable Object stub. | A Node client for it, and the protocol hands speak. The ledger's far read is for window, agent and command clients, not hands (decision 0076, step 2). | `next/packages/libfabrika/src/transport/` (`Handshake.ts`, `Hello.ts`, `Wire.ts`, `Link.ts`, `Connection.ts`), `gateway/Gateway.ts`. |
| Secrets | `@kalfa/secrets` (memory and Cloudflare stores, a ledger record of each use). | Built and tested. Used live by fabrikalfa for the App key. | A store for the hands node on the Mac (only memory and Cloudflare exist). Where a harness's own login lives is not Secrets' job (**guess**). | None. `next/` keeps the hands key in a file, `node/client/KeyFile.ts`. |

Settings are not on the ticket's list, so one line covers them. `@kalfa/config` is built, tested and used live by
fabrikalfa, and `next/` already imports it (`next/packages/libfabrika/package.json`).

## What the smallest-run ticket can pick from

This is not a decision. It sorts the parts into three piles for the smallest-run ticket.

- **Real and usable now.** The code host client, the ledger, secrets, permissions, the GitHub client and settings, all
  run by fabrikalfa. Also built and tested but never deployed are Program with its Cloudflare runner, the ledger over a
  socket, Transport, Identity, CI, Markdown, and `@kalfa/git` for bare repositories.
- **Borrowable, as the map allows.** Tickets as GitHub issues, CI as GitHub's own checks read by codehost, landing as
  GitHub's merge queue armed by hand, events as polling, the owner's view as reading the ledger.
- **No way round building.** Task, Agents, the hands node with a door for it, and a way to put the agent's work on a
  branch (fabrikalfa's host commit reaches only an existing `fabrikalfa/try/*` branch, and `@kalfa/git` has no push).

## What this cannot tell us

- **Whether fabrikalfa is up today.** The runbook says the first deploy was on 2026-11-30, and pull request text says
  which writes were proven. I did not call the Worker. Its address names the account, so it is not in this repo.
- **I did not run any test that starts workerd.** The runner and ledger laws on a real workerd are in
  `*.integration.test.ts` files that the repo runs in CI only. I read them. Whether they are green on main today I did
  not check.
- **What I did run.** Each package's plain tests, one package at a time, every file, at fast depth, on a laptop with
  Node 26.13.0. Passed: program 357 tests, codehost 414, ci 109, identity 182, permissions 28, secrets 141, transport 131,
  telemetry 17, github 150 and fabrikalfa 72. Two laws fail on this laptop with the repo's fixed seed (119120), so they
  fail the same way on every run. Ledger law Q10 (`kalfa/ledger/src/SqliteLedger.test.ts`, 787 of 788 passed) is already
  filed as https://github.com/kamp-us/tea-fabrika/issues/3424, and that ticket says main's CI is green on it. Git law
  F15 (`kalfa/git/src/Remote.test.ts`, 177 of 178 passed), the `xn--` host case, has no ticket that I found, and I did
  not look for its cause. These results say the code does what its tests say. They say nothing about workerd, GitHub or
  an agent.
- **How well the pieces fit.** I read each package alone. I did not wire a Program runner to codehost and secrets to see
  what breaks. Item 7 of the answer is this gap.
- **How a hands node would reach the brain.** 0116 says the hands client is an ordinary process on its node, and decision
  0076 says the Ledger refuses a `hands` client. No file says what the hands' door is. That is a design call, not a
  fact I can read.
- **Cost and time.** No file says. The sizes in the answer are file counts of existing packages, nothing more.
- **Whether the order of the answer holds** once the smallest run is chosen
  ([3468](https://github.com/kamp-us/tea-fabrika/issues/3468)).
