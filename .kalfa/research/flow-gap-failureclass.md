---
summary: How Temporal, Restate, Azure Durable Functions, AWS Step Functions, gRPC, JSON-RPC 2.0, Nexus and CWL name and split failure classes (a retry may help versus it never will), who is allowed to assign a class and whether a caller can route on it, and whether the reserved answer list (down, timeout, limit, over, error, gap, drift) needs a permanence class and a closed list of `error` kinds.
---

# Does a failure need a permanence class, and who names it?

Question (q06, gap read): durable engines and RPC systems tell "a retry may help" from "it never will". How do they
name the classes, who may assign one (the thrower, the caller or the engine), and can the caller route on it? Then:
does our reserved list (`down`, `timeout`, `limit`, `over`, `error`, `gap`, `drift`) need a permanence class and a
closed list of `error` kinds? Touches C1 to C10, C48 and D156. Every spelling below is a placeholder. Read on
2026-12-08. No model was run, so the cost of this file is $0.00.

## The answer

**No permanence field on the reserved answers. Yes to a closed list of `error` kinds, with the class a default of the
kind and one escape hatch for the thrower.** Moderate certainty (70%). The facts under it are high certainty. The design
call is judgment, since no controlled study (grade C) exists on this question.

1. **Every system I read puts the class on the callee side and the policy on the caller side.** The thrower says what
   kind of failure it was. The caller (or the operator) decides what to do. The engine decides alone only for failures
   it makes itself. Six sources of grade A or B agree and I checked each against its text or code (table below). High.
2. **The class has three homes, and the good ones use more than one.** A flag per throw (Temporal `non_retryable`,
   Restate `TerminalError`, Nexus `retryableOverride`). A closed list of kinds with a default class (gRPC codes, Nexus
   handler errors, CWL exit-code lists). An open name matched by the caller's list (Step Functions, Azure, Temporal's
   `type`). Open names are the only home that leaves a flow author guessing, so they fit us worst.
3. **Seven of our reserved answers already carry their class in the name.** `limit` and `over` mean "this run's meter
   is spent", `drift` and `gap` mean "retrying changes nothing", `timeout` means "outcome unknown" and `down` means
   "retried already, ran out". Adding a class field to each repeats what the word says, and a second place to write the
   same fact is how two places disagree. Only `error` varies, so only `error` gets a kind.
4. **Three of the seven are not a plain "yes or no" and the class alone cannot say so.** `timeout` may hide a step that
   finished (gRPC says so for its deadline code; Temporal says the timed-out attempt keeps running). That is a question
   of "did it happen", a second axis from "will it help". Keep it on `timeout` and `down`, not on a class.
5. **A class that is a pure function of the kind breaks on one real case:** a permission refusal for one repo of many.
   gRPC tells servers to use `PERMISSION_DENIED` per user, so `denied` is not always "nothing will work for this flow".
   Temporal, Restate and Nexus all ended with a thrower override beside the type default. Take the same (lean 55%).

**What it costs.** About 60 lines: one table in the spec (kind, class, who may mint it), one closed enum in the
declaration schema, and a check that a program does not declare a flow-minted answer. No new reserved word, so C10
(page one is crowded) is not touched. Sized by analogy with the P6 in [flow-enduser.md](flow-enduser.md), not measured.

**How sure.** 90% that the callee names and the caller decides. 75% on a closed `error` kind list over open names. 70%
on "no class field on the seven". 55% on the six kind names, the three class names and the thrower override.

## How the systems compare

"Caller can route" means the caller's code or config can branch on the class or name, not only see "failed".

| System | Class names | Who assigns | Caller can route | Default for an unclassified failure |
| --- | --- | --- | --- | --- |
| Temporal | Application failure with an open `type` string and a `non_retryable` flag; separate Timeout, Cancelled, Terminated, Server failures; `RetryState` says why retries stopped | Thrower sets the flag. Caller lists `type`s in the retry policy. Engine decides for its own timeouts (schedule-to-start never retried) | Yes: the workflow catches an Activity failure and reads `type` and the flag | Retry (activity: unlimited by default) |
| Restate | Two classes: transient and terminal. `RetryableError` (with a delay) is a third spelling of transient | Thrower picks the class by what it throws. Service author may map errors to terminal with a hook. Operator sets the retry policy | Only terminal ones reach the caller (with a code and a metadata map); transient ones are retried unseen | Transient (retry) |
| Azure Durable Functions | One exception type (`TaskFailedException`) with `ErrorType`, message, stack; an engine-only `IsNonRetriable` bit | Caller's retry policy or handler decides. Only the engine sets the bit, for its own failures | Yes, by type name in a handler (.NET, Java); loops in other languages | Fail (no retry unless a policy is given) |
| AWS Step Functions | Open strings. `States.*` is reserved for the engine (more than a dozen names). `States.Timeout` is outside the `TaskFailed` wildcard | Thrower names the error. Caller lists names in `Retry` and `Catch`. Engine marks `States.Runtime` as not retriable | Yes, `Catch` by name | Fail the whole state machine |
| gRPC | 17 closed codes. Guide splits three actions: retry the call (`UNAVAILABLE`), retry higher up (`ABORTED`), not until fixed (`FAILED_PRECONDITION`) | Server picks the code. Seven codes are never made by the library. Client config lists retryable codes. Server may push back with a delay or "never" | Yes, by code | `UNKNOWN`, not retried |
| JSON-RPC 2.0 | 5 reserved codes and a reserved band of 100 for server errors; the rest of the number line is the application's | Spec fixes the reserved ones. The server picks others. The spec says nothing on retry | Yes, by code, but no class | None |
| Nexus (Temporal's cross-author RPC) | 11 closed handler error types, each with a default retry behavior | Handler picks the type and may override retry with one boolean | Yes, by type | Retryable for the types the spec lists as "permissible" |
| CWL | Three exit-code lists: success, temporary fail, permanent fail. Workflow status joins them | Tool author declares the lists. Engine "may choose" to retry a temporary one | No. A permanent step fails the workflow | Permanent (but see the conflict below) |

## Evidence

Grades are the ones in the brief. Stance: steal, avoid or open.

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | `ApplicationFailureInfo` has `type` (open string) and `non_retryable` (bool); `ServerFailureInfo` has its own `non_retryable` | [failure message.proto](https://github.com/temporalio/api/blob/master/temporal/api/failure/v1/message.proto) | B | steal (flag beside a name) |
| 2 | `non_retryable: true` "will always be non-retryable"; else the retry policy's type list decides; the docs say use it "sparingly" | [Retry Policies](https://docs.temporal.io/encyclopedia/retry-policies) | D | open (two places can disagree) |
| 3 | Permanent failures "require you to make some change to your logic or your input" | [Retry Policies](https://docs.temporal.io/encyclopedia/retry-policies) | D | steal as the definition of the class |
| 4 | Other exceptions fail the Workflow Task, which "is retried" until a timeout that is "unlimited by default" | [Failures reference](https://docs.temporal.io/references/failures) | D | avoid (a bug looks like a hang) |
| 5 | Schedule-to-start timeout is "non-retryable by design"; start-to-close and heartbeat retry; schedule-to-close ends all attempts | [Detecting activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures) | D | steal (one clock, one class) |
| 6 | A timed-out attempt "keeps running" on the worker | [Detecting activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures) | D | steal (timeout means unknown outcome) |
| 7 | `RetryState` lists why retries ended: non-retryable failure, timeout, maximum attempts reached, policy not set, cancel | [enums workflow.proto](https://github.com/temporalio/api/blob/master/temporal/api/enums/v1/workflow.proto) | B | steal (the end says why retrying stopped) |
| 8 | Restate retries all errors by default; a `TerminalError` "does not lead to Restate retries"; `TimeoutError` and `CancelledError` are subclasses of it | [errors.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/types/errors.ts) | B | steal (timeout is not retried) |
| 9 | A service may map its own errors to terminal with `asTerminalError`; returning nothing keeps them retryable | [rpc.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/types/rpc.ts) | B | steal (the callee's author maps) |
| 10 | A terminal error propagates across calls and is "thrown at the line where the RPC was made"; it carries a code and a metadata map | [Restate error handling](https://docs.restate.dev/guides/error-handling) | D | steal (class survives the hop) |
| 11 | `RetryableError` carries an explicit `retryAfter`; a run block that runs out of retries ends in a terminal error | [Restate error handling](https://docs.restate.dev/guides/error-handling) | D | steal (delay hint; exhaustion makes terminal) |
| 12 | Azure's `TaskFailureDetails` has `isNonRetriable`; the public .NET type hardcodes `false` when converting, so user code cannot set it | [orchestrator_service.proto](https://github.com/microsoft/durabletask-protobuf/blob/main/protos/orchestrator_service.proto), [TaskFailureDetails.cs](https://github.com/microsoft/durabletask-dotnet/blob/main/src/Abstractions/TaskFailureDetails.cs) | B | steal (engine-minted ends cannot be forged) |
| 13 | The engine sets `IsNonRetriable = true` for version mismatch, a missing orchestrator or activity name, and an oversize response | [Processor.cs](https://github.com/microsoft/durabletask-dotnet/blob/main/src/Worker/Grpc/GrpcDurableTaskWorker.Processor.cs) | B | steal |
| 14 | The retry loop checks `IsNonRetriable` before it asks the user's policy or handler | [TaskOrchestrationContextWrapper.cs](https://github.com/microsoft/durabletask-dotnet/blob/main/src/Worker/Core/Shims/TaskOrchestrationContextWrapper.cs) | B | steal (the class outranks policy) |
| 15 | Azure's docs show one exception type with `ErrorType` and `FailureDetails`, and a retry handler that tests the type; no class in the user API | [Handle errors and retries](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-error-handling) | D | avoid (open type names as the only key) |
| 16 | Error names are case-sensitive strings. Built-in names start `States.`; other names "MUST NOT begin with" it | [ASL spec, Error representation](https://states-language.net/spec.html) | A | steal (reserved prefix) |
| 17 | `States.ALL` is a wildcard that must be alone and last; it does not catch `States.DataLimitExceeded` or `States.Runtime`; `States.TaskFailed` matches all but `States.Timeout` | [Step Functions error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) | D | steal (a catch-all must not swallow caps) |
| 18 | `States.Runtime` "isn't retriable, and will always cause the execution to fail" | [Step Functions error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) | D | steal (one engine-only permanent) |
| 19 | The default for an unhandled error is "to fail the whole state machine" | [ASL spec](https://states-language.net/spec.html) | A | steal (fail by default) |
| 20 | gRPC has 17 closed codes; seven "are never generated by the library", so any of them was "actually returned by the application" | [gRPC status codes](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md) | D | steal (origin tells who minted it) |
| 21 | Guide for the three actions: `UNAVAILABLE` retry the call, `ABORTED` retry higher up, `FAILED_PRECONDITION` "should not retry until the system state has been explicitly fixed" | [google.rpc.Code](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto) | B | steal (class by action, not cause) |
| 22 | "There is no fixed list of status codes on which it is appropriate to retry in all applications"; each app decides | [gRPC status codes](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md) | D | steal (class is a default, policy is the caller's) |
| 23 | `RESOURCE_EXHAUSTED` covers a quota, flow control and an oversize message; the retry guide says "generally" not retryable, but retryable if the cause is short-lived | [statuscodes.md](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md), [AIP-194](https://google.aip.dev/194) | D | steal for C48 (a lumped word needs a caveat) |
| 24 | `DEADLINE_EXCEEDED` "may be returned even if the operation has completed successfully"; AIP-194 lists it as never auto-retried | [code.proto](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto), [AIP-194](https://google.aip.dev/194) | B, D | steal (timeout is unknown outcome) |
| 25 | Retry config is a list of codes per method; a server may send pushback "retry after n ms" or "do not retry" (negative or unparseable) | [gRFC A6](https://github.com/grpc/proposal/blob/master/A6-client-retries.md) | D | steal (server-supplied delay or stop) |
| 26 | `ErrorInfo` pairs a machine `reason` with a `domain`; two errors are the same if the client's expected action is the same | [Google API errors](https://google.aip.dev/193) | D | steal (identity by action) |
| 27 | JSON-RPC reserves -32768 to -32000 (five named codes, -32099 to -32000 for the server); "the remainder of the space is available for application defined errors"; the spec never mentions retry | [JSON-RPC 2.0](https://www.jsonrpc.org/specification) | A | steal (reserved band plus open space) |
| 28 | Nexus: 11 predefined handler errors, each with "predefined, overridable, retry semantics"; the override is one optional boolean | [Nexus SPEC](https://github.com/nexus-rpc/api/blob/main/SPEC.md) | A | steal (kind default plus a bool) |
| 29 | Temporal maps a Nexus handler error to retryable (`ResourceExhausted`, `Internal`, `Unavailable`) or not (`BadRequest`, `Unauthenticated`, `Unauthorized`, `NotFound`, `NotImplemented`) | [Failures reference](https://docs.temporal.io/references/failures) | D | open (conflicts with row 30) |
| 30 | The proto comment says "internal errors are not retryable by default"; the Nexus spec says `INTERNAL` allows later requests | [enums nexus.proto](https://github.com/temporalio/api/blob/master/temporal/api/enums/v1/nexus.proto), row 28 | B, A | open (the two sources conflict on `INTERNAL`) |
| 31 | CWL: three lists, `successCodes`, `temporaryFailCodes` ("same ... inputs may produce different results") and `permanentFailCodes` ("expected to always fail") | [CWL CommandLineTool 1.2](https://www.commonwl.org/v1.2/CommandLineTool.html) | A | steal (the definitions) |
| 32 | A workflow with any permanent step is permanent; only temporary steps and successes give temporary; an engine "may choose to retry" a temporary step | [CWL Workflow 1.2](https://www.commonwl.org/v1.2/Workflow.html) | A | steal (permanent wins a join) |
| 33 | CWL conflicts with itself on the default: the section text says an implementation "may choose" temporary or permanent for an unlisted code; the field text says all non-zero codes are permanent | [CWL CommandLineTool 1.2](https://www.commonwl.org/v1.2/CommandLineTool.html) | A | avoid (state one default) |

## Per source

**Temporal.** The failure message splits by who made it: Application (thrower), Timeout, Cancelled, Terminated, Server
(engine). Only Application carries the throw-time flag and an open `type`. The retry policy has a second list of
non-retryable types, so a thrower and a caller can each say "no". The docs' own rule of thumb is that a thrower uses it
"sparingly". Timeouts are the engine's call: schedule-to-start is never retried, schedule-to-close ends the retries.
The same word `timeout` therefore has two classes by clock. Our `timeout` has one clock (the deadline on a send or a
start, D147), so it is the schedule-to-close kind. Nexus, Temporal's cross-author channel, drops open names for a closed
list of 11 types with a default behavior and a boolean override. That is the nearest cousin of our case: authors who
share no package.

**Restate.** Two classes only. All errors are transient unless the thrower or the service's mapping hook says terminal.
The caller never sees a transient error (the server retries it); it sees a terminal one, with a code and a metadata map.
Timeout and cancel are terminal by subclass. A run block whose retries run out turns terminal. So in Restate "ran out of
retries" is a way to become permanent, which is how our `down` after a restart policy behaves.

**Azure Durable Functions.** The user-facing story is one exception type plus a type name. The retry policy and handler
sit on the caller. The protobuf has an `isNonRetriable` bit, and the .NET source shows the engine alone sets it, for
failures only it can detect, and checks it before the user's handler runs. I read that bit in the proto and in three
.NET files. The docs page never mentions it. So the stronger form of "engine-minted ends cannot be forged by user code"
is B (source), not D (docs).

**AWS Step Functions.** Open names with one reserved prefix, and a retrier or catcher that lists names. There is no
class: a flow author must know every thrower's names. Two engine-made names show a rule worth taking: the wildcard
`States.ALL` skips the cap-style `States.DataLimitExceeded` and the non-retriable `States.Runtime`, and `States.TaskFailed`
skips `States.Timeout`. A catch-all cannot hide a cap or a timeout.

**gRPC.** The one closed list large enough to stress-test. It splits by what to do next, not by cause. It also splits by
origin (library codes against application codes). Its worst lump is `RESOURCE_EXHAUSTED`, which covers a spent quota,
a full flow-control window and an oversize message. The retry guide then has to say "generally non-retryable, unless the
cause is short-lived", which is a class that failed to fit one code. That is the evidence for C48: when recovery
differs, split the word (see below).

**JSON-RPC 2.0.** Gives the shape for a closed list that does not close the door: a reserved band the spec owns and the
rest of the number line for authors. It has no retry notion, so it is the "class-less" control case. Zero hits for
"retr" in the text.

**CWL.** The only source where the class is declared up front by the tool's author, in the tool's description, with
plain definitions. The weakness is that the caller cannot route (any permanent step fails the whole workflow) and that
the default is stated two ways. Its join rule (permanent wins) is worth copying for a parent that waits on several.

## What this means for our language

All spellings are placeholders.

**1. The class of each reserved answer (no new field).** Scope matters: "never" means inside this run unless said.

| Reserved | Class today | Why | Source |
| --- | --- | --- | --- |
| `limit` | never, this run | the route's count is spent; a retry is what was refused | rows 17, 23 |
| `over` | never, until a grant | a spent meter; retries have billing weight | row 23 |
| `timeout` | unknown outcome | the step may have finished; not auto-retried | rows 5, 6, 8, 24 |
| `down` | ran out of retries | the restart policy already retried | rows 8, 11 |
| `gap` | never by retry | a lost range needs a person's choice of cursor | none read; from [flow-delivery.md](flow-delivery.md) |
| `drift` | never | the same record fails the same way ([flow-cutstep.md](flow-cutstep.md) lesson 11) | none read |
| `error` | by kind | below | rows 20, 21, 28 |

**2. A closed `error` kind list, placeholder six, each with a default class.** Names echo
[flow-enduser.md](flow-enduser.md) P6 (`busy`, `unreachable`, `denied`, `misconfigured`, `bug`) with `data` renamed
`invalid`, because gRPC keeps "bad argument" apart from "data lost" and Make's `data` can mean either.

| Kind | Class (placeholder) | Meaning | Nearest cousin |
| --- | --- | --- | --- |
| `busy` | `wait` | a retry after a pause may help | `UNAVAILABLE`, short-lived `RESOURCE_EXHAUSTED` |
| `unreachable` | `wait` | network or a down host | `UNAVAILABLE` |
| `invalid` | `input` | this message was refused; a different one may work | `INVALID_ARGUMENT` |
| `denied` | `change` | a person must grant something | `PERMISSION_DENIED` |
| `misconfigured` | `change` | the world is not in the needed state | `FAILED_PRECONDITION` |
| `bug` | `change` | the program broke its own contract, or a flow-minted `bad-answer` | `INTERNAL` |

Three classes, because the platform behaves three ways: `wait` slows the count (a circuit breaker per kind, see
[flow-autooff.md](flow-autooff.md)), `input` counts as usual, `change` goes off at the first end (D158). Two classes
would merge `input` into one of the others and give the wrong auto-off for a bad ticket.

**3. Who may mint what.** The program mints a kind and a short free `reason` for the person reading. The flow mints
`bug` with a closed reason (`bad-answer`, `bad-input`, from [flow-types.md](flow-types.md) (d)). The checker refuses a
program that declares a reserved answer, as Azure's engine-only bit and gRPC's library-only codes keep user code from
forging an end it did not cause. `reason` is never matched by a route; it is shown. That is Google's `reason` plus
`domain`, minus the matching.

**4. The thrower override (lean, 55%).** A kind gives the default class. A program may state, per throw, that this one
is not that class (placeholder: `error denied --retry later`). Reason: Temporal, Restate and Nexus all have one, and
the `PERMISSION_DENIED` per-user rule shows a kind alone cannot know its scope. Against: two places to say one fact.
If the trial shows nobody uses it, drop it.

**5. D156 and D158.** D156's closed list of bad ends can stay a plain list; it is the table above read by name, and the
`wait` class gives it the one thing it lacks (a slower count for a host outage). D158's "a permanent kind goes off at
the first end" should read "a `change` kind", not "a permanent kind". The word "permanent" is too wide: `invalid` is
permanent for one input and healthy for the next push.

**6. C48.** This leans toward three cap answers: gRPC's single `RESOURCE_EXHAUSTED` needed a caveat in the retry guide
(row 23), which is the cost of lumping count, money and time. Keep `limit`, `over`, `timeout` apart. The reason is the
recovery differs: an author's edit, a person's grant, or a new deadline.

**7. C1 to C10.** No new reserved word and none removed. The list stays at seven; the class is on the `error` kinds.

**8. A catch-all route.** If one ever exists, it must not catch `limit` and `over` (Step Functions rows 17, 18). Not a
current design; recorded so it is not added by accident.

**9. Carry the kind across a hop.** When a step's `error` ends a script or a child flow, the parent hears the same kind
(Restate row 10). When several children end badly, the worst class wins (CWL row 32).

**10. A route out of `timeout` or `down` is not a safe retry** unless the message is keyed (a repeat of the same key
does nothing). The timed-out attempt may have run (rows 6, 24). That belongs with D149 (drain before timeout) and
[flow-delivery.md](flow-delivery.md)'s keys; I did not check the key rules here.

### A trace that tries to break it

`ship` is saved and starts on each push: `build --ticket $ticket as b | ci.check as c { red max 2 -> b.fix }`, with no
route on `error`. Limit 3 bad ends.

| Push | What happens | Class | Count |
| --- | --- | --- | --- |
| 1 | `ci.check` answers `error invalid` (the ticket field is malformed) | `input` | 1 |
| 2 | clean run, `done` | | resets to 0 |
| 3 | GitHub is down; `error unreachable` after the platform's pauses | `wait` | 1, but slow |
| 4 | same outage, hours later | `wait` | 2, still slow |
| 5 | token expired: `error denied` | `change` | off at once, owner told |
| 6 | person renews the token, switches on, one bad end puts it back off | | |

Where it nearly breaks: step 5 if `denied` meant "no access to this one repo". Then the whole flow goes off over one
repo. This is why lean item 4 above exists (the override), and why D158 must say `change`, not "permanent".
Where it holds: steps 3 and 4. A plain streak of 3 would switch off a healthy flow in an outage; the `wait` class is
what stops that. Where it is untested: the speed of the slow count (a number, not measured).

## What this cannot tell us

- **No controlled study (grade C).** Nobody I read measured whether closed kinds or open names make authors write
  better routes. The lean on closed kinds rests on specs (A), source (B) and docs (D) agreeing, plus our own bar that
  authors share no package. It is a judgment.
- **Whether six kinds is the right six.** gRPC has 17, Nexus 11, Make 10 (cited in [flow-enduser.md](flow-enduser.md),
  not re-read here). Six is a guess in that range. Only a trial that writes real programs can test it.
- **The thrower override and the slow count for `wait`.** Both are suggested by three or more systems, but I read no
  report of how often a thrower overrides, nor of a good number for the slow count.
- **Idempotency is a second axis I only touched.** gRPC says it is "not always safe to retry non-idempotent
  operations"; our keyed sends may answer it, and I did not check them.
- **The Temporal sources conflict on `INTERNAL`** (rows 29, 30). I could not tell which is current.
- **CWL conflicts with itself on the default** for an unlisted exit code (row 33).
- **Date.** Docs pages change. All read on 2026-12-08; the Temporal and Restate pages show current text, not the text
  the earlier files were built on.

### Read in part, or not read

I fetched raw bytes with `curl`, turned the HTML into text with a small script, and read the parts quoted. I did not use
a summarizing fetch. Large pages were searched and read around the hits, not start to end: the ASL spec (error and
Appendix A sections), the CWL CommandLineTool and Workflow specs (exit codes, workflow status), the Azure page (error and
retry sections), the Restate page (error and timeout sections), gRFC A6 (retry, hedging and pushback sections), the
Temporal Failures and Retry Policy pages.

Not read: Temporal's TypeScript, Java and Go SDK source for `ApplicationFailure` (I read the proto and the docs); the
Temporal "Workflow Task errors" page; the Restate server source (so how it pauses or kills after retries run out is from
docs only, grade D); gRPC library source (what each library does with a code); the Azure Durable Task SDKs for Java and
JavaScript, and a GitHub code search that returned only its first page (ten files) for `IsNonRetriable` in the .NET repo;
Azure's `Durable Task Go` retry sample the page points to; the HTTP semantics RFC; Make's error pages (taken from
[flow-autooff.md](flow-autooff.md) and [flow-enduser.md](flow-enduser.md), not checked again); the claims about `gap` and
`drift` in the first table come from earlier files in this repo, not from an outside source. The gRFC A6 and AIP-194 are
Google design documents, not ratified standards, so I graded them D.
