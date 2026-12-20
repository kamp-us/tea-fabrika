---
summary: How shells, actors, Elm, chat commands and durable workflows obtain defaults, keep answers across retries and check access.
---

# Settings, arguments and durable reads

A retry can change a read's answer until someone saves it. What does that mean for
[Which settings can a .fab script read, and whose permissions apply?](https://github.com/kamp-us/tea-fabrika/issues/3775)?

The evidence comes from makers' documentation, local probes and an offline model. None used the mini.

## What the existing pieces can do

```fab
from . use land
land --ticket 7 --builder @forge --reviewer @scout as t7
```

This is the [current script](../guidelines/programs/fabsh.md#the-land-script).
The [watch experiment](https://github.com/kamp-us/tea-fabrika/blob/50c63c00e78966b572d730409ed860c87a3fd542/kalfa/program/prototype/flow-run/calls/ordinary/scope/native/per-run-watch/README.md)
adds an argument for the maximum age of a review observation. The application can check
a known duration before any paid work. A second script, `try_once`, uses the same builder
with its own age. The earlier experiment required an explicit duration.

An [ordinary reader](../guidelines/programs/fabsh.md#reading-a-ticket) can send an event
to a waiting input. The builder in the watch experiment needs the age among its starting
arguments. An arrow cannot set those on a running process. The reader trial below therefore
adds an unpaid step that takes the answer and starts the builder. The other trial lets an
omitted argument request one answer during launch. Both are sketches.

The [parser trial](../../kalfa/fabsh/prototype/settings/README.md) parses an omitted
argument's default as a provider request and checks its declared answer against the
builder's expected Duration. Run `node kalfa/fabsh/prototype/settings/try.mjs`.
The checker is a small fixture. It tests declarations, with no live settings, execution,
authorization or storage.

Run `node kalfa/fabsh/prototype/settings/compare.mjs` to [compare the two defaults](../../kalfa/fabsh/prototype/settings/compare.mjs).
Replacing the read with a literal and removing `use @config` preserved the builder call.
An explicit duration skipped the read while leaving an explicitly declared role required.
Supplying an actor for one call left its sibling alone. Missing flag values failed in
the reader. A misspelled unit survived parsing and failed in the example's duration check.
The fixture knows minutes and seconds and three actors. It has no production type checker.

## Try the actual loader

From this branch's root, run `pnpm install --frozen-lockfile` and
`node kalfa/config/prototype/review-age.mjs`. The [probe](../../kalfa/config/prototype/review-age.mjs)
uses the real [Configuration group](../../kalfa/config/src/SettingGroup.ts) with
[in-memory files](../../kalfa/config/src/MemoryFiles.test-support.ts), a supplied environment
and the [Fabrika app convention](../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md).
The key is an example. The project computer's final folder layout is outside this trial.

| What changed                                                      | What the probe printed                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Only a simulated personal file exists. No home is supplied.       | Declared default, 5 minutes                                             |
| Give the loader that account's home.                              | 7 seconds from the personal file                                        |
| Add a project value.                                              | 30 seconds from the repo file                                           |
| Break the personal value, keep the project value valid.           | Load fails. Remove the home from the inputs and 30 seconds works again. |
| Supply a project environment value, then a provider startup flag. | 45 seconds, then 90 seconds                                             |
| Use the shell spelling `30sec` in TOML.                           | Refused. The file takes `"30 seconds"`.                                 |
| Set the file to the declared default.                             | The value hash stays the same. The origin changes.                      |

The [loader checks both files before choosing a value](../../kalfa/config/src/internal/start.ts).
The [user location](../../kalfa/config/src/internal/place.ts) can come from the app's own home
variable or `HOME`. Removing the personal value from a reply comes too late to prevent the load
failure. An explicit environment for the project can leave both variables out. A provider
startup flag sets its configuration. A caller's argument affects just one invocation.

Then the probe feeds the [Worker receiver](../../kalfa/config/src/internal/receive.ts) two checked
snapshots. The first gives 30 seconds from the repo. The next removes that key, leaving 5 minutes.
Both trials report **5 minutes in the latest snapshot**. The [running group](../../kalfa/config/src/internal/apply.ts)
gives two different answers.

| Declaration | Value effective now | Origin       | Can a listener with a 60 second minimum meet it? |
| ----------- | ------------------- | ------------ | ------------------------------------------------ |
| Restart     | 30 seconds          | Repo, line 2 | No                                               |
| Live        | 5 minutes           | Default      | Yes                                              |

That last column compares Effect durations, following [Transport's conversion](../../kalfa/transport/src/Settings.ts).
A pack can keep [plain duration text](../decisions/1981-a-settings-value-is-plain-data.md)
in its group and hand a consumer one typed duration. A snapshot of all the files can give
the wrong answer for a running provider. The [hash covers values alone](../../kalfa/config/src/internal/snapshot.ts).
It cannot explain where a value came from. This trial waits for the update before reading.
It leaves open whether separate live reads of a value and its origin are atomic.

The [second loader probe](../../kalfa/config/prototype/effective-pair.mjs) tests exactly that.
Run `node kalfa/config/prototype/effective-pair.mjs` from the installed worktree root.
The probe reads the live value (30 seconds from the repo), waits for a removal update,
then reads its origin (default). The resulting pair, 30 seconds from default, never
existed in either accepted snapshot. Reading both fields from the accepted snapshot
gives 5 minutes from default. For the restart setting, however, the running value
remains 60 seconds from the repo while the latest snapshot says 10 seconds from default.
The probe also rejects an invalid initial duration and shows that a bad transported
snapshot leaves the last accepted pairs intact. It uses the real group and simulated
files and updates.

## A delayed update and a deliberate rollback

The first loader probe used the standalone app name `fabrika`. The [installed pack
probe](../../kalfa/config/prototype/deploy.mjs) uses `kalfa`. Run
`node kalfa/config/prototype/deploy.mjs` to compare them. A file in memory contains a
synthetic Records key and the pack table in `.kalfa/kalfa.toml`. The pack group ignores
the unrelated key. A group with both declarations rejects a bad value for that key.
The captured duration is 30000ms, from line 5. An explicit project environment gives
45 seconds. Allowing either home variable back into the loader makes it reject a
personal value of the repo-only key even when a valid project override would win.

The real snapshot receiver accepts valid snapshots in arrival order. A small test
outside the receiver tracks the order in which the project accepted them.

| Change arriving                             | Receiver alone | With an order check |
| ------------------------------------------- | -------------- | ------------------- |
| 1, project file                             | 30 seconds     | 30 seconds          |
| 2, change                                   | 5 minutes      | 5 minutes           |
| 2 again                                     | 5 minutes      | 5 minutes           |
| 1, late                                     | 30 seconds     | 5 minutes           |
| 2 again                                     | 5 minutes      | 5 minutes           |
| 3, deliberate rollback to the contents of 1 | 30 seconds     | 30 seconds          |

The snapshots for 1 and 3 are identical. The comparison assumes trusted, validated
updates and holds their order in memory. The [deployment decision](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556)
puts the order on the project computer.

Run `node --experimental-strip-types kalfa/program/prototype/settings/recovery/activation.ts`
to [try ordering a read and a change on SQLite](../../kalfa/program/prototype/settings/recovery/activation.ts).
This second example uses different values to make a stale save easy to spot.
Reading from revision 1, activating 3, then saving the earlier result gave a new
request the stale answer. Looking up the current value and saving the answer in one
local Ledger transaction gave the first request revision 1 and the later one revision 3.
Reopening SQLite and activating rollback 4 preserved both answers. A delayed 2 could
not change 4 even though the values matched. An exact repeat of 4 succeeded and a
different value with the same number failed. Withdrawing permission blocked delivery.

These are separate tests. The second takes public values and an activation number as
inputs. It cannot verify the installer, the active Worker, permission changes on another
computer, or the connection between the two tests.

## Try a lost reply

Open [the offline demo](../../kalfa/program/prototype/settings/index.html) in a browser.
Try **Reader loses a reply** and **Crash before any answer**. A pending request alone leaves
the value open. In the model, a saved answer stays at 30 seconds even when delivery fails.
With no saved answer, the first read after the change gets 5 minutes. Try **Listener changes**
to keep the paid builder's work while the replacement cannot meet the saved request.
The example models one paid turn. Its prices, history rows, permission checks and
restarts are simulated. Ada's job is a fixed comparison.

## Try an actual journal

Run `node --experimental-strip-types kalfa/program/prototype/settings/recovery/recovery.ts`
from the installed worktree root. The [recovery probe](../../kalfa/program/prototype/settings/recovery/README.md)
uses the real Program, JournalLedger and SQLite Ledger, closing and reopening a temporary
database. The interruption is a simulated defect. The separate begin step costs $0.

- Before journal confirmation, 31337ms is absent from raw history and recovery reads
  the changed 300000ms. After confirmation, repeating the delivery keeps 31337ms.
  A fresh run reads 300000ms.
- Raw repeated delivery enters the handler again. A guard in the fixture recognizes a
  final state and prevents another source read. Denial of a new read also prevents begin.
- The fixture denies inspection after revocation, but a raw Ledger read still contains
  the direct value 31337ms.
- A separate private SQLite table stores 47531ms and the journal holds a reference.
  The probe reuses the value without exposing it in the raw journal. A second run saves
  98765ms in that table before journal confirmation fails. Recovery finds the earlier
  row even after the source changes. Revocation then prevents another begin.

The private row and journal write are independent. This leaves a window in which a row
exists before the journal confirms it. Authority, request identity, the final-state guard
and the private table are fixture code. Atomic confirmation, real authorization, Inbox
or paid-work deduplication, private-data cleanup and access control over the private
table remain untested.

## Two readers get their answers out of order

Run `node --experimental-strip-types kalfa/program/prototype/settings/recovery/parallel.ts`.
The [two-reader probe](../../kalfa/program/prototype/settings/recovery/parallel.ts) uses the
local Ledger's transaction to look up one public answer by issuer and request id. If the
entry is missing, it saves the request with the answer. The receiver checks the reply
against its own request and the saved entry. This is a model of two trusted programs.

1. Ada and Noor both ask for a duration. Hold both replies. Deliver Noor's 30 seconds
   before Ada's 5 minutes. Each job accepts its own answer. Giving Noor's reply to
   Ada fails even though the type fits. So do changing just the value, replacing the
   provider, dropping a sender, or returning an answer with no saved entry.
2. Change the source to 60 seconds. Two repeats of Noor's request get 30 seconds.
   A new job gets 60 seconds. Three distinct requests left three rows and read the
   source three times. Reusing an id for a different job failed.

The fixture can compare a reply with an authoritative row. It cannot tell whether the
provider was right to save that row. SQLite serializes the transactions. The replies
overlap, the source reads run locally, and the simulated sender and provider have no
actual sign-in or permissions. A trusted owner would have to protect writes to that
record. The test exercises neither a remote Inbox nor an actual actor replacement.

## The familiar systems

- **Unix.** The shell expands a missing or empty parameter with `${name:-word}`. The default
  expression runs only when needed. An executable receives arrays of argument and environment
  strings at launch. It may parse the strings into types. Reading a file is a separate
  operation, which can fail with `EACCES`. The file's access check and the value passed to a
  program are independent.
  [OpenBSD ksh](https://man.openbsd.org/ksh),
  [execve](https://man.openbsd.org/execve.2),
  [open](https://man.openbsd.org/open.2).
- **Erlang/OTP.** `application:get_env(App, Key, Default)` reads an application parameter, using
  the supplied default if the parameter is absent. Values are Erlang terms. `set_env` changes
  the application environment and the docs caution that the effect depends on when the application
  reads it. `gen_server:start_link` hands arguments to `init`. Alternatively a consumer sends a
  request and receives a correlated reply. A response timeout can abandon reception even if the
  server handled the request. OTP supplies no durable setting-read commitment through that call.
  [Application](https://www.erlang.org/doc/apps/kernel/application.html),
  [gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html).
- **Elm.** The host hands typed flags to `init`. Elm validates incoming data against the flag
  type. A live read uses a command and a message, like the guide's HTTP example, which models
  loading, failure and success as different states. The caller can therefore pass a duration it
  already knows, or the child can wait for an answer before emitting the build command.
  [Flags](https://guide.elm-lang.org/interop/flags),
  [HTTP](https://guide.elm-lang.org/effects/http).
- **Discord.** A registered command declares each option's type, whether it is required, and
  constraints. An omitted optional value is the handler's concern.
  Command access is controlled by separate permission settings. Bot permissions and authorized OAuth
  scopes govern what the app can do. An option's value has no effect on those permissions.
  [Application Commands](https://docs.discord.com/developers/interactions/application-commands),
  [Command Permissions](https://support-apps.discord.com/hc/en-us/articles/26501869403159-Command-Permissions),
  [Scopes and bot permissions](https://docs.discord.com/developers/quick-start/getting-started).
  Discord also makes replies from external apps private when public posting by those apps is
  disabled. This distinguishes who may invoke a command from who may see its answer.
  [Moderating Apps](https://support-apps.discord.com/hc/en-us/articles/26501864012951-Moderating-Apps-on-Discord).

## What Temporal saves

Temporal separates workflow input from work that reads a changing external system. Its TypeScript
SDK supports typed workflow arguments and typed activity calls. A workflow with an optional age
could use an explicit input or await an activity that reads the default before scheduling its
build activity. This is an example constructed from its primitives.
[Workflow basics](https://docs.temporal.io/develop/typescript/workflows/basics),
[Activity basics](https://docs.temporal.io/develop/typescript/activities/basics).

Temporal records completed work in event history, and replay reconstructs execution from that
history. A failed or timed-out activity can be retried under its retry policy.
[Event History](https://docs.temporal.io/encyclopedia/event-history),
[Activity Execution](https://docs.temporal.io/activity-execution),
[retries after a worker crash](https://docs.temporal.io/activity-definition).
Temporal also has a Side Effect facility in some SDKs for recording a nondeterministic answer.
Its docs send fallible operations to activities, since a failure can cause the Side Effect
function to run again.
[Events and Event History](https://docs.temporal.io/workflow-execution/event).

Consider this hypothetical timeline for Noor.

| Point in time                                 | Value on recovery                       |
| --------------------------------------------- | --------------------------------------- |
| Caller supplies and starts with `30sec`       | Saved workflow input is `30sec`.        |
| Read returns `30sec`, worker dies before save | Activity can run again and read `5min`. |
| Completion saved, reply or worker lost        | Replay gets saved `30sec`.              |
| Later build fails, setting now `5min`         | Build retry uses the recorded input.    |
| New invocation omits the argument             | The new read can obtain `5min`.         |

The answer becomes stable when the system saves it.
An early read reply alone cannot pin the value. If an implementation needs the first read to
survive even an unsaved reply, the provider needs to retain the answer by a stable read identity
and return the same result on retry. This is an inference from the history and retry rules above.

## Saved value and access

Temporal stores workflow inputs and activity results in its history. It supports encrypting
those payloads before sending them to the service, and a separate codec server can decode
them for a viewer subject to its own authorization. A private value inside a plain history
payload is still visible to anyone with raw history access.
[Codecs and Encryption](https://docs.temporal.io/production-deployment/data-encryption).

For a shared job, the analogous questions are whether a job's recovery data is visible to the room,
whether a permission change prevents a later read or action, and whether a saved value itself
may be shown after revocation. The saved setting is a piece of work state. A permission
decision still belongs to the operation that uses or discloses it. The sources above specify
their own access models. None proves that the same principal or storage rule fits Fabrika.

The research does not settle syntax, the first-build storage mechanism, or whether recovery
may use a previously authorized private value after the original reader loses access.
It also does not determine the active listener's interval. That is a separate running-program
fact in [How does a flow check which running project processes its steps need?](https://github.com/kamp-us/tea-fabrika/issues/3764).
