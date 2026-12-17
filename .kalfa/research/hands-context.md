---
summary: How Temporal, GitHub Actions self-hosted runners and Buildkite split the queue of work from the worker that does it, how they match work to a worker, the states one unit of work goes through, and their words; whether handing machine work to hands is its own kalfa context; and what other systems call the place a process runs; every claim cited
---

# Is handing machine work to hands its own kalfa context?

**Decided** ([3376's resolution](https://github.com/kamp-us/tea-fabrika/issues/3376#issuecomment-7444515308)): yes, Dispatch, as this note leans; pool and moving a task stay open.

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3376 (child of the map https://github.com/kamp-us/tea-fabrika/issues/3159).

Sources are official docs only. Quotes are short, each with its link. A claim I could not find in a primary source
is marked **guess**. Fabrika's code is read only to see what is needed, never to pick a word (the map's aim).

## The answer

**Yes, lean: it is its own kalfa context.** All three systems keep the queue of work apart from the worker that does
it, and none of them puts that machinery inside the thing that asks for the work. Temporal is the clearest: a workflow
schedules an activity and only reads its result, while task queues and workers do the hand-off. That is the same line
Program already draws with its deferred tool. The hand-off has its own states, its own matching rule, its own "run at
most once" promise and its own words, and it reaches Identity, Transport and Permissions. Program needs none of that.

**Lean name and words** (how sure: about 60%): the context is **Dispatch**: handing a task to hands that can do it.
Its core words: **task**, **hands**, **capability** (hands **have** some, a task **needs** some), **target**,
**take**, **assignment** and **execution**, then the states **requested**, **assigned**, **started**, **finished**,
**collected**, and the result **unknown** for a crash mid-run. Most of these are built today; the reasons for each
are in [Words](#words-a-lean).

**Place: lean keep it** (about 65%). Everyone else says **node**, but in kalfa "Node" already names a platform
(Node.js), and `place` is a stored field on every `started` fact. Hands are not a place either: no process runs on
them. Details in [Place](#side-question-the-place-a-process-runs).

## What Fabrika needs (today's code, `next/`)

Read from `next/packages/libfabrika/src/tasks/Task.ts`, `tasks/Tasks.ts`, `runtime/Hands.ts`,
`client/HandsMachine.ts`, `node/client/CommandsNode.ts` and ADR 0044, since replaced by [ADR 3652](../decisions/3652-a-program-runs-on-any-node-and-a-window-is-a-node-that-runs-one.md), which keeps its lines on hands.

- A program yields the `hands` Cmd with one closed command. The runner saves it as a task **request** and answers the
  program when the result is **collected** (`runtime/Hands.ts`). To Program this is one deferred tool call.
- A request names its **target**: one hands key, chosen by a setting. Each key has its own stream of open tasks
  (`targetStream`, `target:<key>`). So there is no shared pool; each hands key has its own queue.
- A command's `needs` is a fact of the command, never the caller's choice. Hands say what they `has` in their hello.
  A **take** is refused with `lacks_capability` when a need is missing, and `not_target` for any other key.
- States: `absent`, `requested`, `assigned`, `started`, `finished`, `collected`. A take makes one **assignment**
  with an **execution** id; "Not a lease: it never moves" (`Task.ts`).
- The hands client lists, takes, saves `prepared`, asks the brain to mark it started, saves `executing`, runs it,
  then finishes. A crash after `executing` ends the task `unknown interrupted`, so a command never runs twice
  (`HandsMachine.ts`).
- Hands always dial the brain, never the reverse (ADR 0044). Hands have a key of kind `hands` (Identity glossary).

## Temporal

- **Queue apart from worker.** A task queue is a "lightweight, dynamically allocated queue that one or more Worker
  Entities poll for Tasks" ([task queues](https://docs.temporal.io/task-queue)). It needs no setup: task queues
  "don't require explicit registration".
- **Workers pull.** "Workers poll for Tasks in Task Queues via synchronous RPC", and a worker process polls "only when
  it has spare capacity" ([task queues](https://docs.temporal.io/task-queue)).
- **The server never runs your code.** It "doesn't execute any of your code (Workflow and Activity Definitions)" on
  its machines; developers are "operating Worker Processes" ([workers](https://docs.temporal.io/workers)). This is
  Fabrika's "the brain never touches a machine", made by the product, not by the platform.
- **Worker words.** "Worker" means a Worker Program ("the static code"), a Worker Process, or a Worker Entity, "the
  individual Worker within a Worker Process that listens to a specific Task Queue" ([workers](https://docs.temporal.io/workers)).
- **Matching is by queue name only.** "Any Worker can pick up any Task on a given Task Queue"
  ([task queues](https://docs.temporal.io/task-queue)). For one machine, "a unique Task Queue would exist for each
  Worker Process"; for kinds of machine, such as GPU boxes, each kind gets "its own Task Queue and a Workflow can pick
  one" ([task routing](https://docs.temporal.io/task-routing)). No label or capability matching; worker sessions and
  versioning are extra routing on top.
- **Task vs execution.** An Activity Execution "orchestrates its full lifecycle, including retries"; it is a chain
  of Activity Task Executions, each named by a task token
  ([activity execution](https://docs.temporal.io/activity-execution)).
- **States (history events).** ActivityTaskScheduled ("The Workflow scheduled an Activity Task"), ActivityTaskStarted
  ("A Worker picked up the Activity Task"), then one ending: Completed, Failed, TimedOut or Canceled, with
  CancelRequested before Canceled ([events](https://docs.temporal.io/references/events)). Started is written only when
  the execution closes, and shows the last attempt.
- **Timeouts.** Schedule-To-Start limits time in the queue and is "non-retryable by design"; Start-To-Close is "the
  maximum time allowed for a single Activity Task Execution", and its timeout is retried; Schedule-To-Close covers all
  attempts; a heartbeat timeout marks a silent worker failed
  ([detecting activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures)).
- **Words:** task queue, worker (program, process, entity), poll, activity, activity task, activity execution,
  schedule, start, complete, heartbeat, task token, retry policy, task routing, session.

## GitHub Actions self-hosted runners

- **Queue apart from worker.** A job is queued; runners "connect to GitHub to receive job assignments" over
  "outbound HTTPS connections over port 443"
  ([self-hosted runners reference](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)). The
  runner "starts listening for jobs via the message queue HTTP long poll"
  ([runner auth design](https://github.com/actions/runner/blob/main/docs/design/auth.md)).
- **Keys.** At setup, "an RSA public/private key pair is created"; the runner signs a request with it to get a token
  for the queue ([runner auth design](https://github.com/actions/runner/blob/main/docs/design/auth.md)). Close to
  Fabrika's hands key and sign-in.
- **Matching by labels, all of them.** Jobs are "queued on runners that have all the labels that you specify", and
  only `self-hosted` is added by default
  ([choose the runner](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job)).
  Labels "route jobs to specific types of self-hosted runners"
  ([labels](https://docs.github.com/en/actions/hosting-your-own-runners/managing-self-hosted-runners/using-labels-with-self-hosted-runners)).
- **Assignment can move.** If a matching runner is online and idle the job goes to it; if it does not pick the job up
  within 60 seconds, "the job is re-queued so that a new runner can accept it". A job queued "for more than 24 hours"
  fails ([reference](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)).
- **States.** A job's `status` is `queued`, `in_progress`, `completed`, `waiting`, `requested` or `pending`; its
  `conclusion` is `success`, `failure`, `neutral`, `cancelled`, `skipped`, `timed_out` or `action_required`
  ([workflow jobs API](https://docs.github.com/en/rest/actions/workflow-jobs)). A job carries `runner_id` and `labels`.
- **Words:** runner, job, label, `runs-on`, runner group, queued, in progress, completed, conclusion, registration
  token.

## Buildkite agents

- **Queue apart from worker.** A pipeline step targets a queue, and an agent joins one with a `queue` tag; "Agents can
  only be assigned to a single self-hosted queue within a cluster" ([queues](https://buildkite.com/docs/agent/v3/queues)).
  An agent with no queue tag goes to the default queue. A job runs on "the first available agent within a queue".
- **Matching by tags, all of them.** Agents carry `key=value` tags; a step's `agents:` map holds "agent query rules",
  and a build "will only run on agents that have **all** the specified tags"; `*` matches any value
  ([agent start](https://buildkite.com/docs/agent/v3/cli-start)). Docs call tags a way to reach "agents with specific
  capabilities".
- **Workers pull or stream.** The agent's dispatch mode will "prefer streaming, but fall back to polling"
  ([agent start](https://buildkite.com/docs/agent/v3/cli-start)). Outbound only is a **guess** from that; the page
  does not say it.
- **States, the closest match to Fabrika.** `scheduled` (waiting for an agent), `assigned` ("Assigned to an agent,
  which has not yet accepted it"), `accepted` (waiting to start), `running`, `finished`; plus `canceled`,
  `timed_out`, and `expired` for a job no agent picked up in time
  ([defining steps](https://buildkite.com/docs/pipelines/configure/defining-steps)).
- **Words:** agent, queue, tag, agent query rule, job, step, cluster, scheduled, assigned, accepted, running,
  finished, expired.

## How the three compare with Fabrika

|                   | Temporal                                                        | GitHub Actions                                | Buildkite                                        | Fabrika today                                     |
| ----------------- | --------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------ | ------------------------------------------------- |
| Who does the work | worker                                                          | runner                                        | agent                                            | hands                                             |
| Unit of work      | activity task (one try), activity execution (all tries)         | job                                           | job                                              | task, with one execution                          |
| Queue             | task queue, by name                                             | queued job, no named queue                    | queue                                            | one stream per hands key (`target:<key>`)         |
| Match rule        | queue name only                                                 | all labels                                    | queue, then all tags                             | target key, then all needs in `has`               |
| Who connects      | worker polls                                                    | runner long-polls out                         | agent polls or streams                           | hands dial the brain                              |
| States            | scheduled, started, then completed, failed, timed out, canceled | queued, in progress, completed (+ conclusion) | scheduled, assigned, accepted, running, finished | requested, assigned, started, finished, collected |
| A lost worker     | retried on start-to-close or heartbeat timeout                  | re-queued after 60 s if not picked up         | not checked                                      | `unknown interrupted`, never run again            |

Three things stand out.

1. **Every system keeps "who asked" out of the hand-off.** Temporal's workflow, a GitHub workflow and a Buildkite
   pipeline describe work and read results; the queue and the worker are a separate part with separate words. That is
   the line between Program's deferred tool and this context.
2. **Fabrika matches like GitHub and Buildkite (all of a set), plus a named target like Temporal's per-worker
   queue.** It has both a fixed address and a capability check. It has no shared pool that any able hands could
   take from. ADR 0044 speaks of "the queue", but the built code has one queue per key. Whether a pool comes later is
   a design question, not a word question.
3. **Fabrika has one state none of them has: collected.** In Temporal the result lands in the workflow's own history
   as an event; Fabrika records the asking process taking it as a task state. And Fabrika never moves an assignment,
   where GitHub re-queues and Temporal retries. Both are deliberate choices in the code, not gaps in words.

## Is it its own kalfa context?

**Lean: yes.** Why:

- **Its own language.** About a dozen words (task, hands, capability, has, needs, target, take, assignment,
  execution, requested, assigned, started, finished, collected, unknown) that no other kalfa glossary holds. Program's
  glossary already names only the deferred tool, and the [3307 resolution](https://github.com/kamp-us/tea-fabrika/issues/3307)
  says a task is one call of one.
- **Its own rules.** At most one run, a crash is `unknown`, a take checks target and needs, an assignment never
  moves. These are invariants of the hand-off, not of a process.
- **The prior art splits it the same way.** Temporal's own product keeps task queues and workers apart from
  workflows; GitHub and Buildkite keep runners and agents apart from workflow and pipeline files.
- **Clear relationships.** Program is its customer (the deferred tool's hand-off is a task request, the answer is a
  collect). Identity supplies the hands key (kind `hands` already exists). Transport carries the take and finish.
  Permissions decides whether a key may be targeted; a capability says what hands can do, never what they may do
  (ADR 0044). Ledger keeps each task as a stream.

**Why not:** it could be folded into Program as "the deferred tool's backend". That keeps one context fewer, but puts
capability, key and connection words inside Program, which today needs none of them. It could also share words with
CI, which already has slots and seating. It should not: CI is about which builds start on someone else's CI, and its
glossary already avoids "runner" and "worker" for its slot.

**Cost:** one glossary file, about 60 to 100 lines, and one line on the
[glossary map](../glossary/GLOSSARY-MAP.md), in the map's docs pull request: under one agent hour. Moving the code
into a kalfa package is a later build ticket: `tasks/` holds about 2,400 lines, half of it test support, besides
`HandsMachine.ts` (858 lines); a few agent days, not sized here.

**How sure:** about 75% that it is its own context; about 60% on the name.

## Words: a lean

The standard words are mostly taken inside kalfa, which is why Fabrika's custom words may be right here.

- **Context name: Dispatch.** Kalfa names contexts by what they do (Delivery, Transport). Dispatch is a plain verb
  for handing work out, and Buildkite's agent docs use it ("dispatching work to this agent"). Other options:
  **Hands** (the thing, not the act), **Tasks** (clashes with the "task queue" read of Temporal, and is very general).
- **hands**, not worker, runner or agent. Each industry word is taken: **worker** is Cloudflare's word for the
  script, and the brain is workerd, so "worker" reads as the brain, the exact thing that never touches a machine;
  Program's Runner glossary already avoids it. **runner** is Program's Durable Object that hosts processes.
  **agent** is the Agents context's word for a coding harness. Identity already has a key kind `hands`. Hands is
  odd but unambiguous; how sure: about 65%.
- **task**, not job or activity. **job** is CI's word for a piece of a build. **activity** is Temporal's, and
  Program's Tool use already avoids it. Program's 3307 resolution already says a task is one deferred tool call.
- **capability**, with fields `has` and `needs`. GitHub says **label**, Buildkite **tag**, Ray **resource**. **tag**
  is a Shared name (what kind of value something is). **resource** in Ray is a count ("enough of the required logical
  resources", [Ray resources](https://docs.ray.io/en/latest/ray-core/scheduling/resources.html)), and Fabrika's are
  yes or no. **label** is free in kalfa and is the plainest match, but capability is already built and in ADR 0044,
  and Buildkite's own docs explain tags as capabilities. Lean capability; about 60%.
- **target** for the hands key a request names. Temporal would make it a per-worker queue name.
- **take**, **assignment**, **execution.** Temporal's split of task and execution is the same split as Fabrika's
  task and its one execution. Buildkite's `assigned` then `accepted` maps onto Fabrika's `assigned` then `started`.
- **States:** keep requested, assigned, started, finished, collected. Buildkite's `scheduled` and Temporal's
  "schedule" are the main rivals to requested; "scheduled" also reads as "set for a time", so requested is plainer.
- **unknown** for "it may have run; nobody saw how it ended". None of the three has this word, since they retry
  instead.

## Side question: the place a process runs

| System     | Word                                                                                                                                                                                            | Source                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Erlang/OTP | node: "an executing Erlang runtime system that has been given a name", written `name@host`; `spawn(Node, M, F, A)`                                                                              | [distributed Erlang](https://www.erlang.org/doc/system/distributed.html)                                                                                                               |
| Kubernetes | node: "may be a virtual or physical machine"; Pods run "on Nodes"                                                                                                                               | [nodes](https://kubernetes.io/docs/concepts/architecture/nodes/)                                                                                                                       |
| Ray        | head node and worker nodes; worker nodes "serve only to run user code in Ray tasks and actors"                                                                                                  | [cluster key concepts](https://docs.ray.io/en/latest/cluster/key-concepts.html)                                                                                                        |
| Orleans    | silo: "A silo hosts one or more grains"; silos form a cluster; choosing one is "grain placement"                                                                                                | [Orleans overview](https://learn.microsoft.com/en-us/dotnet/orleans/overview)                                                                                                          |
| Akka       | address: the part of an actor path "describing the protocol and location by which the corresponding actor is reachable"; a cluster node is "A logical member of a cluster", `hostname:port:uid` | [addressing](https://doc.akka.io/libraries/akka-core/current/general/addressing.html), [cluster concepts](https://doc.akka.io/libraries/akka-core/current/typed/cluster-concepts.html) |
| Temporal   | worker process; no word for where a workflow runs                                                                                                                                               | [workers](https://docs.temporal.io/workers)                                                                                                                                            |

**Node is the common word,** and OTP, which Program follows, uses it. But:

- Kalfa's Shared names define **Platform** as "such as Node, a browser or a Durable Object", so "node" already means
  Node.js here. Replica and CI's Copy both list node under Avoid.
- **Address** is Akka's word for how to reach an actor, not where it runs. **Silo** is Orleans' own and unknown
  outside it. Orleans' "placement" is the act of choosing, which is close to place.
- `place` is a field on every stored `started` fact (Program glossary), so a rename is a ledger data change, not
  only a code rename.
- In OTP, Ray and Kubernetes the same word covers where processes run and where machine work runs. In Fabrika these
  are two different things: a place runs processes (a Durable Object, a tab), hands run commands and never run a
  process (ADR 0044). One word for both would blur a line kalfa keeps on purpose.

**Lean: keep Place,** and add "OTP's node" to its Avoid line with the reason (Node.js). Why: node is the only strong
rival and it clashes with a Shared name. Cost: one glossary line now; zero code. A rename would touch
`Process.Place`, the `started` fact and its stored data. How sure: about 65%. If the owner wants node anyway, the
Platform line would need to say Node.js instead of Node first.

## What this cannot tell us

- Whether kalfa wants a shared pool of hands (any able hands take a task), as Temporal and Buildkite do. The built
  code targets one key. That changes the words (queue, pool) and is a design call.
- Whether an assignment should ever move (GitHub re-queues after 60 seconds; Temporal retries). Fabrika chose never.
- I did not read Jenkins, Nomad or Kubernetes Jobs, which use agent, executor and client for nearby things.
- Buildkite's docs did not say how a lost agent's job ends; GitHub's did not name runner states (idle, active,
  offline) on the pages read.
- Temporal's server has a matching part that dispatches tasks; I did not read its docs, so its word is not here.
