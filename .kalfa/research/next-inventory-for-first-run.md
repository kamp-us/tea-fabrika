---
summary: What in next/ runs today and what a first ticket-to-merged-pull-request run could reuse, read from main at 38f65b5e9; the brain, a hands client with one command, a merge queue that only runs in Node tests, and a ledger all work locally; nothing in next/ is deployed to Cloudflare, no agent is started, no live GitHub backend exists, and next/ imports only three kalfa packages
---

# What in `next/` runs today, and what could a first run reuse?

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3466, a child of the map https://github.com/kamp-us/tea-fabrika/issues/3464.

Read on 2026-12-06 from the files on main at commit `38f65b5e9`. Primary sources only: the code and tests under `next/`, the
`package.json` of each package, the decisions and the runbooks. I also ran the pipeline package's own tests on this commit
(see "What this cannot tell us"). A claim I could not settle from a file is marked **guess**.

## How each part is marked

- **Deployed**: an Alchemy stack that puts it on a Cloudflare account.
- **Built, runs locally**: code on main that starts for real on a laptop, with tests that drive it.
- **Tested only**: code that runs only inside tests, on Node or on test doubles.
- **Absent**: no code in `next/`.

## The answer

A first run could stand on the brain, the door, the ledger and the hands client. Those are real and tested end to end on a
local workerd. They are not deployed anywhere.

Four things are missing for a ticket to reach a merged pull request:

1. **No agent runs.** Nothing in `next/` starts an agent harness. The only hands command is `git_version`.
2. **No live GitHub backend.** `next/` has a `CodeHost` and a `Ci` service, and only test doubles fill them.
3. **The merge queue cannot run in the brain yet.** It is not in the brain's program list, and the brain gives a program no
   handler for the `change`, `update`, `checks` and `merge` commands, so each would be answered `bad_cmd`.
4. **Nothing is deployed.** The one `next/` app that ships, `turbo-cache`, is a build cache.

Also: `next/` imports three kalfa packages, `@kalfa/config`, `@kalfa/quality` (tests) and `@kalfa/turbo-cache`. It does not
import `@kalfa/program`, `@kalfa/ledger`, `@kalfa/codehost`, `@kalfa/ci` or any other core piece. `next/` has its own copies of
the ideas (its own ledger, its own `CodeHost`, its own tasks). Decision
[0116](../decisions/0116-kalfa-has-six-core-pieces.md) says the first run is built on kalfa's six pieces, so the first run
is where those two worlds meet.

## The parts

### The brain on workerd: built, runs locally, not deployed

- `next/apps/fabrika/dev.ts` starts one brain on this machine. It builds the app, writes the home folder's `instance.json`,
  starts the Worker through Alchemy's dev mode, and watches program files to swap code in.
- `next/apps/fabrika/alchemy.run.ts` is the stack. It has a Worker `Brain` with Durable Objects `Project`, `Process`,
  `Connection` and `RecordPart`, a Worker Loader, and one R2 bucket. Its state is `Alchemy.localState()` and its host is
  `127.0.0.1` (lines 28 and 46), so it is a local stack. No script in `next/apps/fabrika/package.json` deploys it.
- The programs run as separate Worker Loader isolates with no outbound network: `globalOutbound: null` in
  `next/packages/libfabrika/src/cloudflare/index.ts:129`. A program cannot call GitHub itself. It asks the host, as
  [0044](../decisions/0044-programs-run-in-the-brain.md) says.
- The programs the brain ships are listed in `next/apps/fabrika/src/table.ts`: `fabrika/counter`, `fabrika/checklist`,
  `fabrika/tezgah`. The boot starts `counter:1`, `checklist:1` and the founder's tezgah
  (`next/apps/fabrika/src/runtime.ts`).
- Tests that run a real workerd: `next/apps/fabrika/src/*.integration.test.ts` (for example `instance-wire`,
  `start-child.laws`, `worker-supervision`, `runtime-recovery.laws`). They run in `pnpm test:integration`, which CI's
  scheduled run covers (`.github/workflows/scheduled.yaml`).
- Laptop service: `next/packages/libfabrika/src/node/launchd/` installs the brain as a launchd job. Its host law runs only on
  a macOS runner (`.github/workflows/host.yaml`, a trial that is not a required check).

### Programs and the runner: built, runs locally

- A program is a pure tea machine plus declarations (`next/packages/libfabrika/src/runtime/Program.ts`). The runner
  (`runtime/Runner.ts`) saves each input first, steps the machine, then runs its commands and saves each answer as a
  letter. Commands the runner performs itself, so no handler ever runs them: `send` and `hands` (`runtime/Entry.ts:102`),
  and `start_child`, `stop_child` and `exit` (`runtime/StartChild.ts`).
- A process has its own inbox, supervision, monitors, exit reasons and restart recovery
  (`next/packages/libfabrika/src/processes/`, `runtime/internal/supervisor.ts`, `recovery.ts`). Tests include
  `RecoveryJournalTest.ts` and the workerd crash laws.
- Wake-ups: a program's `wake` sets the object's one alarm, and the runner sends a `timer` message when it fires
  (`runtime/Runner.ts`, `schedules/ScheduledJob.ts`, `apps/fabrika/src/scheduled-job-alarm.integration.test.ts`).
- Core pieces this is made of: program, process, message. This is `next/`'s own version of what `@kalfa/program` also holds.

### The merge queue in `next/programs/pipeline`: tested only

- Package `@kampus/pipeline-pack`. Two programs: `queue` (`src/Queue.ts`, named `pipeline/queue`) and `merger`
  (`src/Merger.ts`, named `pipeline/merger`), plus `handlers` (`src/handlers.ts`) and settings (`src/Settings.ts`).
- The queue keeps a line of changes, each pinned to a head commit, and lands one at a time. It starts one `merger:<change>.<n>`
  child per landing with `start_child` and gets one reply (`merged`, `red`, `conflict`, `moved`, `closed`, `unset`,
  `abandoned`, `behind`) in `src/Mail.ts`. A refused start or a tree that differs from the checked tree stops the line until
  a person sends `resume`.
- The merger walks `reading` (the change), `updating` (bring the head up to main), `checking` (read CI on that head) and
  `merging` (a squash pinned to the head). It polls with backoff. Which checks must be green per kind of change (rows, docs,
  code) comes from the `queue.checks` and `queue.kinds` settings, and with none set the queue refuses every change
  (`src/Settings.ts`, `Queue.ts` `refuse`).
- It reaches the outside only through two services: `CodeHost` (`change`, `update`, `merge`) in
  `next/packages/libfabrika/src/codehost/CodeHost.ts`, and `Ci` (`start`, `at`) in `ci/Ci.ts`. The command handlers in
  `src/handlers.ts` turn those into answers.
- Tests: `Merger.laws.test.ts`, `Queue.laws.test.ts`, `handlers.test.ts`, `Change.test.ts` and `Settings.test.ts` run in the
  package's plain test run. `src/node/queue.laws.integration.test.ts` and `runner.laws.integration.test.ts` run the real
  runner on Node and SQLite, with `ProgramLoader.layer(programs, handlers)` and `CodeHostTest` / `CiTest` doubles
  (queue test line 294).
- **Why it is tested only.** Three facts:
  - It is not in the brain's table (`next/apps/fabrika/src/table.ts` lists three programs, no pipeline).
  - On workerd the loader gives no handler for any command: `handler: () => Option.none()` at
    `next/packages/libfabrika/src/cloudflare/index.ts:146`. The runner then answers `bad_cmd` for an unknown command
    (`runtime/Runner.ts`, `handle`, line 2371 and following). Only Node's `ProgramLoader.layer` in `runtime/Entry.ts:123` takes handlers.
  - No live `CodeHost` or `Ci` exists. Grep finds only `CodeHostTest.ts` and `CiTest.ts`, and no GitHub client anywhere in
    `next/`.
- Core pieces: program, process, message. It also leans on a task-shaped wait (a command's answer comes back later), which is
  today a runner command, not the `Task` piece of 0116.
- Note for the first run: borrowing GitHub's merge queue is allowed by the map. Then this program is not needed at all. If it
  is wanted later, its `update` and `merge` calls have no home in `@kalfa/codehost`, which has no merge call
  (`kalfa/codehost/GLOSSARY.md` line 85 to 87: the host marks a change merged by itself, and landing belongs to Delivery).

### The hands client and its tasks: built, runs locally, one command

- The client: `next/packages/libfabrika/src/client/HandsMachine.ts` (a pure tea machine: list open tasks for its key, wait,
  take, save to the journal, start, execute, report) and `HandsStart.ts` (the I/O). It dials the brain over a WebSocket, signs
  a hello with its key and says what it `has`.
- The node parts: `node/client/KeyFile.ts` (key in a private file), `JournalSqlite.ts` (its own SQLite journal, the second
  journal 0116 wants folded into Program's), `CommandsNode.ts` (the real command layer).
- The launcher: `next/apps/fabrika/hands.ts`, run as `pnpm hands`. It prints one JSON line per change
  (`waiting` with a code, `online`, `offline`).
- **The only command is `git_version`** (`next/packages/libfabrika/src/tasks/Task.ts:21`, run as `git --version`,
  `node/client/CommandsNode.ts:22`). `Command` is a closed union with no shell text, which is the right shape. A first run
  needs more commands, each declared with what it needs.
- The brain side: `tasks/Task.ts` and `tasks/Tasks.ts` (request, take, started, finish, collected), `tasks/TasksLedger.ts`
  (each task is a ledger stream), `gateway/Tasks.ts` (`tasks.list`, `tasks.wait`, `tasks.take`, `tasks.started`,
  `tasks.finish`, open to a `hands` key only), `runtime/Hands.ts` (the `hands` command a program uses) and
  `runtime/HandsTasks.ts`. A person sets `hands.target`, the fingerprint of the one hands key; unset, the `hands` command is
  refused `no_hands` (`settings/Declarations.ts:275`).
- Tests: `client/HandsMachine.laws.test.ts`, `client/HandsStart.laws.test.ts` and the `node/client/*` laws; `node/gateway/Tasks.integration.test.ts`;
  `next/apps/fabrika/src/tasks-wire.integration.test.ts`; and
  `next/apps/fabrika/src/hands-launcher.integration.test.ts`, which runs a real local brain, a real hands process, real git
  and a real SIGTERM, and checks a `git_version` task ends `finished` with code 0 and is not run twice after a restart. That
  test says it runs only in CI's full run, in a container, never on a laptop.
- **No program asks for hands today.** No program under `next/programs/` uses the `hands` command. The launcher test asks
  its task through a test-only control door (`hands-launcher.test-support.ts`).
- Granting a hands key: `hands.ts` waits for a person to approve its code. The CLI `next/apps/fabrika/grant.ts` signs a
  grant with `as: "window"` only (line 80), so it cannot grant `hands`. The launcher test signs a `hands` grant itself, and the
  approve screen is the window's job. **Guess:** a first run by hand would need `grant.ts` to take `as`, or a small script.
- Core pieces: task, process, message, identity (the hands key). The client has its own loop and journal, which is what 0116
  says to fold into an ordinary process.

### Agent runs: absent

- Nothing in `next/` starts a coding agent. A grep for an agent harness, ACP or a model SDK finds only test files.
- What exists on the agent side: a grant can say `as: "agent"` (`access/Access.ts`), the gateway makes an `agent` writer from
  it (`gateway/Gateway.ts:448`), and `next/packages/libfabrika/src/mcp/Tools.ts` turns a program's ports into MCP tools an
  agent could call (tested by `Tools.*.test.ts`). The exam tests `apps/fabrika/src/exam/agents.test.ts` and
  `agent-may.test.ts` point at `mcp/Server.ts`, `mcp/Bridge.ts` and `node/transport/ClientKeyFile.ts`, which do not exist yet.
  So an agent can be a client in principle, and no server or bridge for it is built.
- What the work would be: a task whose doer is an agent harness on the hands node, with a budget. The facts about ACP are in
  [acp-client-facts.md](./acp-client-facts.md). `kalfa/agents` is only a `GLOSSARY.md`.

### The door and access: built, runs locally

- The door is the gateway (`next/packages/libfabrika/src/gateway/Gateway.ts`, about 2300 lines): it checks a client's signed
  hello (`transport/Handshake.ts`, `Sshsig.ts`), admits it, rate limits per key (`RateLimit.ts`, `RateLimiterSql.ts`), and
  routes calls to the project. The app's `door.ts` re-exports it.
- Who belongs is a tea machine, `access/Access.ts`: signed member events in, a tree of keys out. A person key lets a client
  key in with a grant of kind `window`, `agent` or `hands`. `access/SessionManager.ts` signs sessions for writes.
- What a sender may send is `permissions/` (`Rebac.ts`, `Relations*.ts`, `Senders.ts`). In 0116's words that is the rule on
  identity and message.
- Tests: `apps/fabrika/src/door.integration.test.ts`, `door-recovery.integration.test.ts`, `door-waiting.laws.test.ts`,
  `grant-readers.laws.test.ts`, the `node/access` integration tests and `node/gateway/RateLimit.integration.test.ts`.
- Core pieces: identity, message.

### The ledger: built, runs locally

- Contract `ledger/Ledger.ts`: `append`, `read`, `wait`. In the Project object it is a referee on that object's SQLite
  (`LedgerSql.ts`, `Referee.ts`, `RefereeSql.ts`); anywhere else it is the Project's stub (`LedgerRemote.ts`). Write policy,
  streams and transactions sit beside it (`WritePolicy.ts`, `LedgerStreams*.ts`, `LedgerTransaction*.ts`).
- Everything durable rides it: the process table and mail (`processes/*Ledger.ts`), tasks (`tasks/TasksLedger.ts`), grants
  (`access/ClientManagerLedger.ts`), repository trust (`packs/RepositoryTrustLedger.ts`) and recorded settings starts.
- It runs on Node SQLite in tests (`ledger/NodeSqlite.ts`) and on Durable Object SQLite in the brain
  (`cloudflare/CloudflareSql.ts`). Tests: the unit laws beside each file, `node/ledger/LedgerStreams.integration.test.ts`, and
  the workerd tests above.
- It is **not** `@kalfa/ledger`. `next/` does not import that package (see the last section).
- Core piece: ledger.

### Code host and CI services: contract and test doubles only

- `codehost/CodeHost.ts` is a three-method service (`change`, `update`, `merge`, all pinned to a head commit). `ci/Ci.ts` is a
  two-method service (`start`, `at`). Their fakes are `codehost/CodeHostTest.ts` and `ci/CiTest.ts`.
- No GitHub, no HTTP client and no token handling in `next/` for either. A first run on GitHub needs live layers, or needs
  `@kalfa/codehost/github` (see below).

### Repositories, settings and watching the run

- Opening a repository: `node/repositories/OpenRepository.ts`, `RepositoriesGit.ts` and `packs/RepositoryTrust*.ts` read a
  clone's settings file at one commit and record a person's trust answer on the ledger. `dev.ts --repo <path>` uses it.
  Tests: the `node/repositories/*.integration.test.ts` files and
  `apps/fabrika/src/repository-open.integration.test.ts`.
- Settings: `settings/Declarations.ts` and `node/settings/` over `@kalfa/config`. Built, tested.
- Spans and records: `telemetry/` and the `RecordPart` object (`cloudflare/record.ts`) keep a job's spans on the brain. Built
  and tested (`apps/fabrika/src/record.laws.integration.test.ts`).
- A view: the brain serves a browser tab built from `next/packages/tuval` and `apps/fabrika/src/entry/browser.tsx`
  (`build.ts` has a `tab` entry). Visual tests exist (`apps/fabrika/e2e/first-window.visual.test.ts`). The Electron window is
  not back, as the map says. **Guess:** whether the tab is usable by an owner for a run is not something I checked.

### Deploy: only `turbo-cache`

- `next/apps/turbo-cache` has a real deploy: `alchemy deploy alchemy.run.ts --stage prod`, with state in the account's store
  (`Cloudflare.state()`). It serves Turborepo's remote cache (`@kalfa/turbo-cache`). Runbook:
  `kalfa/turbo-cache/README.md`.
- `.kalfa/runbooks/` has no runbook that deploys the brain. `deploy-fabrikalfa.md` deploys `fabrikalfa/`, a different app that
  is neither version.
- `.kalfa/runbooks/run-a-pipeline-ticket.md` and `write-a-next-program.md` are not about a runnable `next/` run: the first
  says "Today's version" and describes the frozen `programs/` app; the second says its checklist sketch was written before
  the program was built (it has since been built, `next/programs/checklist`).

## Which `@kalfa/*` packages `next/` imports

From every `import` and `package.json` under `next/`:

| Package | Where | Use |
|---|---|---|
| `@kalfa/config` | `libfabrika` and `apps/fabrika` dependencies; many import sites in libfabrika settings and node code | settings files, TOML, snapshots |
| `@kalfa/quality` | dev dependency of every `next/` package; `@kalfa/quality/vitest` | shared test settings |
| `@kalfa/turbo-cache` | `next/apps/turbo-cache` only (`@kalfa/turbo-cache/cloudflare`) | the cache Worker |

No import of `@kalfa/program`, `@kalfa/ledger`, `@kalfa/transport`, `@kalfa/identity`, `@kalfa/permissions`, `@kalfa/codehost`,
`@kalfa/ci`, `@kalfa/git`, `@kalfa/github` or `@kalfa/diagnostics`. Those exist under `kalfa/` (published versions: program,
ledger, transport and codehost at 0.1.1; ci, identity and permissions are private at 0.0.0). `next/AGENTS.md` says the same:
libfabrika "today imports only `@kalfa/config`".

## What a first run could reuse as is

Reuse as is, because it runs and is tested against a real local workerd:

- The brain, its program loader and the runner, with `send`, `start_child`, timers and recovery.
- The ledger and everything durable on it, including the task streams.
- The door, key grants and the `hands` and `agent` client kinds.
- The hands client, its launcher and its journal, for one command. The `Command` union, the `needs` table and the pinned
  environment are the right shape to extend.
- The task path end to end: a program's `hands` command, `tasks.list`, `take`, `started`, `finish`, and the program collecting
  the result. It is proven with `git_version` only, by test-only control calls, because no program asks for hands yet.
- Settings (`hands.target`), repository opening with trust, and the record of spans for watching.
- The `queue` and `merger` programs, as a pattern and for their laws, if the run wants its own queue. Not as a wire-up: they
  need handlers on the brain and live backends first.

Not reusable yet, so borrowed or built:

- A GitHub `CodeHost` and `Ci`. Borrow GitHub's own merge queue and its checks for the first run, as the map allows. Then the
  pipeline package is not on the path at all.
- Any agent. This is new work: a task whose doer is an agent harness on the hands node, with a budget.
- More hands commands: at least what a build step needs (a checkout or worktree, run the agent, commit, push). Each is a new
  closed command.
- A way to hand a program a handler on workerd, or to run its outside calls through hands, if a program must call GitHub.
  Today either the loader's `handler` is empty on workerd, or the call goes as a hands task.
- A deploy of the brain, only if the run must live off the laptop. The map's first run can use the local brain.
- A hands grant by command line (`grant.ts` grants `window` only).

## What this cannot tell us

- **I did not run the workerd, hands launcher or Electron tests.** They start real sockets and processes and the repo says
  they run in CI, not on a laptop. I read them and their headers. Whether they are green on main today I did not check.
- **What I did run:** the pipeline package's plain tests (5 files, 25 tests) and its integration tests (2 files, 11 tests),
  both passed on this commit. They use Node and SQLite and test doubles, so they say nothing about workerd.
- **Whether anyone runs the local brain daily.** The code starts it; I cannot tell from the repo how much it is used.
- **How the `@kalfa/*` packages would replace `next/`'s own copies.** I did not compare `@kalfa/program` or `@kalfa/ledger`
  with their `next/` twins line by line. The decision says they should converge; the cost is not measured here.
- **Whether `@kalfa/codehost`'s GitHub backend fits the run.** I saw its package shape (`./github`, `./memory`) and that it has
  no merge call. I did not read its GitHub client or its rate limits.
- **The browser tab's fitness for an owner watching a run.** Not exercised.
- **Cost and time to close each gap.** No file says; I give no estimate.
