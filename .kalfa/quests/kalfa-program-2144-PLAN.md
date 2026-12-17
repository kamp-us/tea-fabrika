Plancheck-Version: 3

# Plan: @kalfa/program, process facts and the registry on the ledger, across places (ticket 2144)

This is the kalfa packages (`kalfa/`): `@kalfa/program`, its core and its ledger entry point. It is not today's frozen
version and not `next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2144. Its parent is the settled
protocol, https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 0065 (processes follow OTP). The branch
`umut/t2144-facts-on-ledger` stacks on 2136's branch `umut/t2136-process-registry`
(https://github.com/kamp-us/tea-fabrika/pull/3274, in the merge queue) with origin/main merged in, so 2136's registry,
2140's `JournalLedger` and 2086's `streams` and `wait` are all here. It lands as one pull request, after 3274.

```ts
// The whole idea, as a sketch. Read against Effect 4.1.3, tea 0.31.0 and this branch's code; nothing was run.
import * as MemoryLedger from "@kalfa/ledger/memory";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";

// Place "tab-1" runs the children; each life's start and end are facts on `processes/<process name>`.
const tab1 = Layer.mergeAll(
  ProcessLedger.layer({ place: Process.Place.make("tab-1") }), // gives Process
  SupervisorLedger.layer, // gives Supervisor: restarts and stops on the ledger
  JournalLedger.layer(), // gives Journal
);

// Place "tab-2", on the same ledger, runs nothing of tracker:1 and still finds it.
const where = yield * (yield * Process).whereis(Process.Name.make("tracker:1"));
//    ^? Option<{ pid, place: "tab-1", program: "tracker" }>, folded from processes/tracker:1
const live = yield * ProcessLedger.readRegistry;
//    ^? ReadonlyArray<{ process, pid, place, program }>, every live process, from listing `processes/`
```

## Doubts, at the top

The owner is away and said the lanes make the design calls. Each line is a call the lead can take or flip in the build
brief. The ones under 80% come first.

1. **Exited-fact and Supervisor-record append failures do not change what the process does (65%).** A `started` append
   that fails ends the life with `ProgramUnavailable`, as a journal failure does in 2140: a plain child answers
   `not_started { defect: ProgramUnavailable }`, a supervised one restarts. But an `exited` fact, or a `restart` or
   `stop` record, is written when the life is already over, or inside the restart loop. Making that failure a defect
   would turn a lost record into a lost restart. So it goes to Effect's `ErrorReporter` as `ProgramUnavailable`, and
   the name ends (or restarts) as it would have. The cost: a lost `exited` leaves a stale `live` for other places
   until the name is started again. The other way, a defect, is safer for the record and worse for the process.
2. **No sweep of a dead place's lives in this ticket (65%).** An app that crashes writes no `exited`. Its lives stay
   `live` on the ledger until the name is started again somewhere, since the newest `started` wins (doubt 5). OTP
   drops a dead node's global names when the node goes down; we have no node-down signal. A sweep at a place's boot
   (write `killed` for each of its own lives with no `exited`) is possible, but it needs place names to be unique,
   which nothing checks yet, and it overlaps takeover (2142). Left to 2142 and the Cloudflare runner, named in "What
   this cannot tell us".
3. **This pull request adds the `ExitReason` schema, with the shape 2139's lane proposed on 2138 (70%).** The `exited`
   fact needs an exit reason, and 2136 moved exit reasons to 2138, which is not built or planned yet. 2139's comment on
   https://github.com/kamp-us/tea-fabrika/issues/2138 says whoever merges first adds `ExitReason` in
   `internal/schemas.ts` with that exact shape (`normal`, `shutdown`, `killed`, `defect { class }`, `taken_over`,
   `noproc`). This lane joins that agreement. The mapping from how a run ended to a reason is the one 2136's plan
   handed to 2138 ("What later tickets need from this"), written at the points the registry already changes a name's
   life. 2138 then reads the reasons this writes, and adds the `Down` message.
4. **The `exited` fact's reason is narrower than `ExitReason`: `normal`, `shutdown`, `killed` or `defect` (75%).**
   Decision 0065 says "The exit reason `taken_over` is seen only in the Supervisor's records", and a takeover keeps the
   pid, so no pid exits as taken over. `noproc` is an answer to a monitor or a link, never how a pid ended (glossary,
   **Exit reason**). So the fact's schema refuses both, and an invalid fact cannot be written.
5. **The fold: the newest `started` on a stream is the live one, unless its pid has an `exited` (75%).** Two places
   can start one name before takeover exists. "The newest open owns the journal" (glossary, **Taken over**) says the
   newer start wins. So an older `started` with no `exited` is hidden by a newer one, and `whereis` answers the newer
   pid or none.
6. **`./ledger` becomes an index of three namespaces: `JournalLedger`, `ProcessLedger`, `SupervisorLedger` (70%).**
   Issue 1765 puts "JournalLedger, the inbox stream per process, and the Supervisor's records" on that one entry point.
   Today `./ledger` is `JournalLedger.ts` itself, so two more modules need a home. The import changes from
   `import * as JournalLedger from "@kalfa/program/ledger"` to `import { JournalLedger } from "@kalfa/program/ledger"`,
   as the root does with `Program`. No file outside the package imports it today (`rg "@kalfa/program/ledger"` finds
   only the package's own docs). The other way, piling every layer into `JournalLedger.ts`, names a module for one of
   its three jobs.
7. **On the ledger, `whereis` reads `processes/<name>` on every call (70%).** It does not trust the local table, so the
   place that started a child and any other place give the same answer, which is the ticket's test. Its cost is one
   read of one small stream. Inside a step it is still the 2136 tool, so a step run again reads its saved answer. A
   Ledger failure there dies with `ProgramUnavailable`, as 2140's doubt 1 rules for the journal.
8. **Supervisor records go on `supervisor/<process name>`, not on `processes/<process name>` (70%).** A raw supervised
   run has no process name and no facts, only its program's name, and its records must not make a facts stream that
   holds no `started`. Kind first, as 1900 rules for `inbox/`, `journal/` and `processes/`.
9. **`parent` is `{ process, pid }`, not the pid alone (70%).** The ticket lists "parent pid if any". A child's parent
   is known by its process name (glossary, **Child**), and from a pid alone a reader would have to read every stream
   under `processes/` to find the name. The name is known only at the start, so writing it now is the one chance
   ("The data shape comes first" in the design reference).
10. **"Place" means where a process runs; the journal's sense gets reworded in the public docs only (75%).** See
    "The word place". The test suite's own names (`places`, `placeOf`) stay: a finding.
11. **A stream under `processes/` that holds an entry no fact schema reads ends `readRegistry` with a defect naming the
    stream (70%).** As 2140's L10 does for a journal stream. Skipping it would hide a forged or broken fact. Who may
    write `processes/` at all is the app's admission (a finding).
12. **An interrupt from the layer's scope closing, the app stopping, is `killed` (70%).** 2136's mapping: "any other
    interrupt, or the shutdown time running out, is `killed`". OTP's application stop sends `shutdown`, but our layer
    interrupts its children's fibers, which is the hard stop.
13. **Calls at 80% or more:** the `exited` fact has no "restart owed" field, because no 2137 plan exists on any branch
    (`git branch -r | grep 2137` finds `origin/umut/t2137-process-send`, whose `.kalfa/quests/` holds no 2137 plan);
    `ProcessLedger.layer` takes a required place, since a default would give two apps the same place name (85%); the
    facts and records take no `expectedRevision`, since one runner writes one pid's facts and the id makes a resend
    safe (85%); the core gets a port for facts and no Ledger import, as decision 0091 and the `kalfa-program` layer rule
    keep it (90%).

## What changes, in one paragraph

The registry now tells a port about each life. When a life is ready, the port gets a `started` fact: the pid, the
process name, the program name, the parent when a process started it, the place, and the journal key the life opened.
When a life ends, it gets an `exited` fact: the pid and the exit reason. `Process.layerMemory` gives a port that keeps
nothing, so nothing changes in memory. The ledger entry point gets `ProcessLedger.layer({ place })`, which runs children
exactly as `layerMemory` does, appends each fact to `processes/<process name>` under the id `started:<pid>` or
`exited:<pid>`, and answers `whereis` by folding that stream. `ProcessLedger.readRegistry` lists every stream under
`processes/` and folds each, so a second place builds the same registry. `SupervisorLedger.layer` keeps the Supervisor's
`restart` and `stop` records on `supervisor/<process name>`, each under an id built from its pid and its count. A failed
Ledger is `ProgramUnavailable` with the failure as its `reason`. Time and sender are never fields: time is the entry's
`arrivedAt`, the sender is a metadata slot the app's stamp fills, and args stay in the journal.

## How others do it

- **Erlang/OTP** (decision 0065). `global:register_name/2` keeps one cluster-wide name table; `global:whereis_name/1`
  answers a pid or `undefined`, on any node. When a node goes down, `global` removes the names its pids held. A pid
  ends with one exit reason, and `erlang:monitor` delivers it in `{'DOWN', Ref, process, Pid, Reason}`, where `noproc`
  is the answer for a pid that is gone, not a way to end. (https://www.erlang.org/doc/apps/kernel/global.html and
  https://www.erlang.org/doc/apps/erts/erlang.html, from memory, not re-read for this plan.) This plan follows the
  table's shape and `noproc`'s place; it differs on node-down (doubt 2), because no place here reports its own death.
- **Event sourcing, EventStoreDB** (decision 0090 cites it). A stream per aggregate, facts appended with ids the writer
  makes, state folded on read. `processes/<name>` is one aggregate per name; listing streams by prefix is the "category"
  read, `$ce-processes` in EventStoreDB's system projections (from memory).
- **Our base, today's version.** `next/packages/libfabrika/src/processes/Process.ts` (frozen) already keeps each name's
  lifecycle events on `processes/<name>` (`eventStream`, line 121) and folds them in `ProcessTable`; only the brain may
  write under `processes/` (line 129). This plan takes the stream name and the fold, drops `registered`, `restarted` and
  `down` (the Supervisor and 2138 own those), and leaves who may write to the app's admission.
- **Our base, this branch.** 2136's `internal/registry.ts` already holds each name's life and each entry's parent, and
  its `Hooks` (`internal/self.ts`) already say when a life is ready and when a restart is owed. 2140's `JournalLedger.ts`
  is the pattern for a ledger layer beside the core: `ProgramUnavailable`, `RemoteLedger` only, errors kept as `reason`.
- **Elm.** No processes and no registry; nothing to follow.

## Searched first

- `rg -il` for "exited", "started fact", "registry", "processes/", "place", "where a process runs", "exit reason",
  "taken_over" over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and
  `kalfa/program/GLOSSARY.md`. Read: decisions 0007, 0009, 0065, 0066 (Agents reads Program's registry, no second
  list), 0076, 0090, 0091; `GLOSSARY-MAP.md`; the Program and Ledger glossaries; the pattern
  `effect-errors-keep-their-cause.md`.
- Issues: 1765 and 1900 with every comment; 2136, 2137, 2138 (with 2139's `ExitReason` comment), 2142 and 2143, each
  for the shape it reads from this one; 1864 (an id from the act's id plus a fixed name); 1870 (`<Package>Unavailable`).
- Plans: 2136 and 2140 on this branch, each whole. No plan for 2137, 2138, 2139 or 2141 exists on any branch.
- Code on this branch: `Process.ts`, `internal/registry.ts`, `internal/self.ts`, `internal/schemas.ts`,
  `internal/supervise.ts`, `internal/process.ts` (`mintPid`, `ready`), `Supervisor.ts`, `SupervisorMemory.ts`,
  `JournalLedger.ts`, `internal/ledger.ts`, `Journal.ts`, `Package.test.ts`, `Process.test-support.ts`,
  `JournalLedger.test-support.ts` (`standIn`), `layer-rules.json`; `kalfa/ledger/src/Ledger.ts`, `Entry.ts`,
  `EntryId.ts` (`child`).
- Helpers: the Ledger's `child` and `EntryName`; Effect's `ErrorReporter.report`, `Schema.encodeSync`, `Arbitrary`,
  `TestClock`; 2140's `standIn` for failures and resends. Nothing new from npm.

## The word place

The glossary's **Place** is where a process runs: "such as one browser tab or one server. The app names its places".
2136 made it a value in code (`Process.Place`), and this ticket writes it on every `started` fact. The other sense is a
process's part of a journal: `Journal.ts` ("One process's place in a journal"), the glossary's **Restart** ("starting
again on its own place"), `Program.supervise`'s doc, `Supervisor.ts`'s `Restart` doc and the root's doc.

- **This ticket's "across places" is the glossary's sense.** A second place is a second app or tab on the same ledger.
- **The journal's sense becomes "its journal"**, since every process has one journal (glossary, **Journal**), opened
  under its journal key (a new word, below). Reworded here: the glossary's **Restart** line and **Place**'s `_Avoid_`,
  and the doc comments in `Journal.ts`, `Program.ts` (`supervise`), `Supervisor.ts` (`Restart`), `index.ts`,
  `internal/supervise.ts` and `JournalLedger.ts`. About 8 doc lines; no code name changes.
- **Left as it is:** the test suite's names (`places`, `placeOf`, "J5 places do not mix") in `laws/*.ts` and the test
  support. They are part of `@kalfa/program/test`'s law titles, and renaming them is a change of its own (finding 3).

## The shape

### The core: facts, and a port for them (`kalfa/program/src/internal/facts.ts`, new; `internal/schemas.ts`)

```ts
// Sketch. Effect Schema; every union's tag is `_tag`.

// internal/schemas.ts: the shared shape from 2139's comment on 2138. Whoever lands first adds it.
export const Normal = Schema.TaggedStruct("normal", {});
export const Shutdown = Schema.TaggedStruct("shutdown", {});
export const Killed = Schema.TaggedStruct("killed", {});
export const Defect = Schema.TaggedStruct("defect", { class: Schema.String });   // the class, never the message
export const TakenOver = Schema.TaggedStruct("taken_over", {});
export const NoProc = Schema.TaggedStruct("noproc", {});
export const ExitReason = Schema.Union([Normal, Shutdown, Killed, Defect, TakenOver, NoProc]);

// internal/facts.ts
/** How a pid ended, as a fact says it: a takeover keeps the pid (0065), and noproc is an answer, not an end. */
export const Ended = Schema.Union([Normal, Shutdown, Killed, Defect]);

export const Started = Schema.TaggedStruct("started", {
  pid: Pid,
  process: Name,
  program: Schema.String,
  /** The process that started it, by name and by its pid at the start. Left out: the app started it. */
  parent: Schema.optionalKey(Schema.Struct({ process: Schema.String, pid: Pid })),
  place: Place,
  /** The key its journal is opened under: the same for every life of one start, new for each start of the name. */
  journal: Schema.String,
});

export const Exited = Schema.TaggedStruct("exited", { pid: Pid, reason: Ended });

export const Fact = Schema.Union([Started, Exited]);
export type Fact = typeof Fact.Type;

/** What the registry tells about each life. The memory layer's port keeps nothing. */
export interface Facts {
  /** A life is ready. A failure ends the life: it dies with what this failed with. */
  readonly started: (fact: typeof Started.Type) => Effect.Effect<void>;
  /** A life ended. A failure is reported and changes nothing. */
  readonly exited: (fact: typeof Exited.Type) => Effect.Effect<void, unknown>;
}
export const noFacts: Facts = { started: () => Effect.void, exited: () => Effect.void };

/** The live process of one name, from its facts in stream order: the newest `started`, unless its pid has exited. */
export const whereisFrom = (facts: Iterable<Fact>): Option.Option<Where>;
```

`whereisFrom` is a plain function with no Effect in it, so the fold law runs on generated fact lists alone.

### The core: the registry writes facts (`internal/registry.ts`, `internal/self.ts`, `internal/supervise.ts`)

```ts
// Sketch of the changes.
export const makeRegistry = (place: Place, facts: Facts = noFacts) => ...;

// Entry gains how its end was asked for, so the reason can be told:
type Ending =
  | { readonly _tag: "none" }       // nobody asked: a success is `normal`, an interrupt is `killed`
  | { readonly _tag: "gentle" }     // terminateChild ended the mailbox: a success is `shutdown`
  | { readonly _tag: "hard" };      // the shutdown time ran out and the fiber was interrupted: `killed`

// Hooks.restarting gains the defect's class (supervise.ts passes `defectClass(cause)`):
readonly restarting: (pid: Pid, defect: string) => Effect.Effect<void>;
```

Where each fact is written:

| When                                                                         | What the registry does                                                                   | Fact                                                                       |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `ready(pid)`                                                                 | appends first, outside the lock; then, under the lock, `live pid` and the start's answer | `started { pid, process, program, parent, place, journal: hooks.journal }` |
| `restarting(pid, class)`, the life was `live pid`                            | `restarting pid` under the lock, then appends                                            | `exited { pid, reason: defect { class } }`                                 |
| `restarting(pid, class)`, the life never got ready (its init died)           | `restarting` only                                                                        | none: no `started`, so no `exited`                                         |
| run ends, life `live pid`                                                    | appends, then `ended`, then `entry.ended` is done                                        | `exited { pid, reason }`, by the table below                               |
| run ends, life `restarting last` (the policy ran out, or a kill in the wait) | `ended`                                                                                  | none: `last` has its `exited` already                                      |
| run ends before ready                                                        | the name is free, `not_started`                                                          | none                                                                       |

| How the run ended     | Ending                                   | Reason                                                      |
| --------------------- | ---------------------------------------- | ----------------------------------------------------------- |
| success               | none                                     | `normal`                                                    |
| success               | gentle                                   | `shutdown`                                                  |
| interrupt             | hard, or none (the layer's scope closed) | `killed`                                                    |
| a die, or any failure | any                                      | `defect { class }`, `classOf` of the die, else of the error |

`terminateChild` answers once `entry.ended` is done, which is after the `exited` append, so a read of the ledger after it
returns sees the end. An `exited` append that fails is reported with `ErrorReporter.report` and the name still ends
(doubt 1).

### `Process.ts`: one builder for both layers

`layerMemory` keeps its signature. Its body moves into an internal `serviceOver(registry, whereis?)` that both it and
`ProcessLedger.layer` call: the same `startChild`, `terminateChild`, spans and `remember`, with `whereis` the table's or
the one handed in. No public type changes.

### The ledger entry point (`kalfa/program/src/ledger.ts`, `ProcessLedger.ts`, `SupervisorLedger.ts`, new)

```ts
// ledger.ts, the new target of "./ledger" (sketch)
export * as JournalLedger from "./JournalLedger.ts";
export * as ProcessLedger from "./ProcessLedger.ts";
export * as SupervisorLedger from "./SupervisorLedger.ts";

// ProcessLedger.ts (sketch)
/** A process's facts stream: the kind first, then the process name whole. */
export const streamOf = (name: Name): string => `processes/${name}`;

/** A fact's entry id: its fixed name and its pid, so a fact sent again gets the first answer (issue 1864). */
const idOf = (fact: Fact): EntryId => child(EntryName.make(fact._tag), EntryId.make(fact.pid));

/** Schemas for the facts, for a reader that folds a stream itself. */
export const Started = facts.Started; export const Exited = facts.Exited; export const Fact = facts.Fact;

/** One live process, as the registry lists it. */
export const Registered = Schema.Struct({ process: Name, pid: Pid, place: Place, program: Schema.String });

/**
 * Every child in this place, run as `Process.layerMemory` runs them, with each life's facts on the Ledger. `whereis`
 * folds `processes/<name>`, so every place on the ledger answers alike.
 */
export const layer: (options: { readonly place: Place }) => Layer.Layer<Process, never, RemoteLedger>;

/** Every live process on the ledger: lists the streams under `processes/`, folds each, sorted by process name. */
export const readRegistry: Effect.Effect<ReadonlyArray<typeof Registered.Type>, ProgramUnavailable, RemoteLedger>;

// SupervisorLedger.ts (sketch)
export const streamOf = (process: string): string => `supervisor/${process}`;
/** A record's id: its tag, then its pid and its count, as `restart:<pid>.3`. */
const idOf = (entry: Entry): EntryId => child(EntryName.make(entry._tag), EntryId.make(`${entry.pid}.${entry.restarts}`));
/** The Supervisor, keeping each record on `supervisor/<process name>`. A failed append is reported; the restart goes on. */
export const layer: Layer.Layer<Supervisor, never, RemoteLedger>;
```

- Each entry: `type` is the fact's or record's `_tag`, `body` is `Schema.encodeSync` of it, no metadata of Program's own
  (2143 adds Program's slot). No `expectedRevision`.
- Ledger answers: `Unreachable`, `StorageFailed` or `BadRow` become `ProgramUnavailable({ reason })`, the same class
  2140 exports, never retried. A refusal (`BadEntry`, `TooBig`, `IdReused`, `AdmissionRefused`) is a defect with
  itself, as 2140's table does. `readRegistry` fails `ProgramUnavailable` typed; inside the layer, `whereis` and a
  failed `started` die with it.
- `readRegistry` reads each stream with `types: ["started", "exited"]` and decodes the rest of the name with `Name`.
  A body that does not decode, or a suffix that is no process name, dies with an `Error` naming the stream (doubt 11).
- `layer-rules.json`: `kalfa-program-ledger`'s paths gain `kalfa/program/src/ledger.ts`,
  `kalfa/program/src/ProcessLedger*.ts` and `kalfa/program/src/SupervisorLedger*.ts`. `kalfa-program` keeps
  `"imports": []`.
- `package.json`: `"./ledger": "./src/ledger.ts"`.

## One value traced

Places `tab-1` and `tab-2` on one memory ledger, each with `ProcessLedger.layer`, `SupervisorLedger.layer` and
`JournalLedger.layer()`. The app in `tab-1` starts `boss`; `boss`'s step starts `tracker:1`, a supervised child.

1. `tab-1`: `startChild({ name: "boss", program: boss }, { id: "start-boss" })`. The registry forks `boss` with journal
   key `boss#k1` (a new UUID). Life 1 mints pid `B1`, opens `journal/boss#k1`, boots, calls `ready(B1)`.
2. `ready` appends to `processes/boss`, id `started:B1`, type `started`, body
   `{ _tag: "started", pid: "B1", process: "boss", program: "boss", place: "tab-1", journal: "boss#k1" }`, no `parent`.
   `Placed` at revision 1. Then `boss` is `live B1`, and the start answers `started { pid: B1 }`.
3. `boss`'s step calls `Process.startChild({ name: "tracker:1", program: tracker })`, as 2136's tool. The registry forks `tracker:1` with journal key `tracker:1#k2`. Pid `T1` is ready: `processes/tracker:1`
   gets `started:T1` with `parent: { process: "boss", pid: "B1" }` and `journal: "tracker:1#k2"`.
4. `tab-2` calls `whereis("tracker:1")`. Its layer reads `processes/tracker:1` (types `started`, `exited`): one
   `started`, no `exited`. Answer `some { pid: T1, place: "tab-1", program: "tracker" }`, the same as `tab-1`'s.
5. `tracker:1`'s step dies on a `TypeError`. `runSupervised` calls `restarting(T1, "TypeError")`: the life is `live T1`,
   so the name goes to `restarting T1` and `exited:T1` is appended, `{ pid: "T1", reason: { _tag: "defect", class:
   "TypeError" } }`. The policy grants a restart: `SupervisorLedger` appends to `supervisor/tracker:1` the id
   `restart:T1.1`. `tab-2`'s `whereis` now folds `started:T1`, `exited:T1`: none.
6. Life 2 mints `T2` on the same journal key and is ready: `started:T2` with `journal: "tracker:1#k2"`, the same key.
   `whereis` from either place: `T2`.
7. The append of `started:T2` was sent twice by a connection that lost its first answer: the Ledger answers the first
   `Placed` again, and the stream holds it once.
8. `boss` calls `terminateChild("tracker:1")`. Ending `gentle`; the mailbox ends; the run succeeds; `exited:T2` with
   reason `shutdown` is appended; then the name is `ended` and the call answers. `readRegistry` in `tab-2` lists
   `boss` alone, with program `boss` and place `tab-1`.
9. The app in `tab-1` crashes. Nothing more is written; `boss` still reads `live B1` from `tab-2` (doubt 2). After a
   restart, the app reads `processes/boss`'s `started:B1` and knows its journal was `journal/boss#k1`.

## Generators

Every law draws with Effect's `Arbitrary` and a fixed seed, reusing 2136's and 2140's support where named.

- **(c) call runs:** 2136's `callRuns` (1 to 30 `startChild`, `terminateChild`, `whereis` calls over 3 names, 3 callers
  and 4 ids), each call now also given a place, `a` or `b`, for two `ProcessLedger` layers on one ledger.
- **(n) names:** 2136's good names, always with pairs where one name is a path inside another (`ada` and `ada/scout`),
  and the three ticket names. They pass `Name` and reach `streamOf` and the listing's prefix strip.
- **(x) ends:** how a ready life ends: the input ends by itself; a gentle `terminateChild`; a `terminateChild` on a
  step that blocks past its shutdown time; an unsupervised defect; a supervised defect with a restart granted; a
  supervised defect past the policy; a kill during the restart wait; the layer's scope closing. Plus two that never get
  ready: a typed init failure and an init that dies.
- **(d) cut points:** 2136's, around a parent's `startChild`: before the use, after `execute`, after the answer was
  kept, with the parent supervised so its next life has a new pid.
- **(f) failures:** 2140's `standIn` with `Fails` at call k, `Unreachable`, `StorageFailed` or `BadRow`, on a fact's
  append, a `whereis` read, a `readRegistry` list or read, or a record's append; kept or not.
- **(r) resends:** 2140's `standIn` with `Resent` at call k: the append reaches the ledger twice.
- **(l) fact lists:** for the fold alone: 1 to 12 facts over 1 to 4 pids, in any order a stream can hold (an `exited`
  only after its pid's `started`), with two `started` and no `exited` between them.
- **(s) foreign entries:** written straight to the ledger before a read: a `processes/<suffix>` stream whose suffix is
  no process name (`processes/A`, `processes/`); a `started` entry whose body misses `journal`; an `exited` entry whose
  reason is `taken_over` or `noproc`. Each passes the read's type filter and reaches the schema it tests.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind           | Inputs                             | Plant (product code made wrong, and what turns red)                                                                                                                                                                                              | File                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| F1, a fact holds the ruled fields and no others: `Started`'s keys are exactly `_tag`, `pid`, `process`, `program`, `parent` (optional), `place`, `journal`; `Exited`'s are `_tag`, `pid`, `reason`; no fact schema, nested ones included, has a key `by`, `at`, `time`, `sender` or `args`. Read from the schemas' fields                                                                                                                                                                                                                                                                                                      | test           | none: the schemas themselves       | add `at: DateTimeUtc` to `Started`: red; add `by` to `parent`: red                                                                                                                                                                               | kalfa/program/src/Facts.test.ts               |
| F2, `exited` takes only how a pid ends: `Exited` decodes `normal`, `shutdown`, `killed` and `defect { class }`, and refuses `taken_over` and `noproc`; on the ledger, (s)'s `exited` with `taken_over` ends `readRegistry` with a defect naming the stream                                                                                                                                                                                                                                                                                                                                                                     | test           | (s)                                | use the full `ExitReason` as the reason: red                                                                                                                                                                                                     | kalfa/program/src/Facts.test.ts               |
| F3, the fold: for every (l) list, `whereisFrom` answers the pid, place and program of the newest `started` when its pid has no `exited`, and none otherwise; a model written as a plain loop agrees                                                                                                                                                                                                                                                                                                                                                                                                                            | test, 200 runs | (l)                                | answer the first `started`: red on two starts; let an `exited` of an older pid hide the newer one: red; answer `live` for a pid that exited: red                                                                                                 | kalfa/program/src/Facts.test.ts               |
| F4, the registry writes one `started` per ready life and one `exited` per `started`, with the reason the table gives: for every (x) end, a recording `Facts` port sees, for each ready pid, `started` then exactly one `exited` with the reason from the table; for the two never-ready ends, nothing; for a supervised defect, the `exited` comes before the restart record and before the policy's wait ends (`TestClock`); for the policy running out and for a kill during the wait, no second `exited`                                                                                                                    | test, 50 runs  | (x)                                | write `exited` at `settle` again after `restarting`: red, two; map an interrupt to `shutdown`: red at "past the shutdown time"; write `exited` for a pid that was never ready: red on the init that dies; write the `exited` after the wait: red | kalfa/program/src/Facts.test.ts               |
| F5, the journal key: for every (x) supervised run and every start of a reused name, each `started`'s `journal` equals the key the life opened its journal under (2136's `keyedJournal` records it), is the same for every life of one start, and differs between two starts; on `JournalLedger`, the stream `journal/<that key>` exists                                                                                                                                                                                                                                                                                        | test, 50 runs  | (x), (n)                           | write the process name as `journal`: red on two starts; mint the key per life: red on a restart                                                                                                                                                  | kalfa/program/src/Facts.test.ts               |
| F6, the parent: for every (d) cut, the child's `started.parent` is the calling process's name and its pid at the call, the pid of the parent's first life even after the parent restarted; an app's start has no `parent` key                                                                                                                                                                                                                                                                                                                                                                                                  | test, 50 runs  | (d)                                | write the parent's current pid at `ready`: red after the restart; write `parent: undefined` for the app: red (the key is there)                                                                                                                  | kalfa/program/src/Facts.test.ts               |
| F7, one stream per name, kind first, ids from the pid: for every (c) run on `ProcessLedger`, `streams("processes/")` is exactly `processes/<name>` for each name that ever had a ready life; every entry on it has the id `started:<pid>` or `exited:<pid>` and the type of its tag; each id appears once; every `exited` follows its pid's `started` on the same stream                                                                                                                                                                                                                                                       | test, 100 runs | (c), (n)                           | name the stream `<name>/processes`: red; build the id from the name and the revision: red; give every fact the id `started`: red (`IdReused`, the second life dies)                                                                              | kalfa/program/src/ProcessLedger.test.ts       |
| F8, two places give the same answers: for every (c) run, after each call, for each name in the pool, `whereis` in place `a`, `whereis` in place `b` and 2136's table model agree, with the place that ran the child; after the run, `readRegistry` read through `b` lists exactly the model's live names, each with its pid, place and program name, sorted                                                                                                                                                                                                                                                                    | test, 100 runs | (c), (n)                           | answer `whereis` from the local table: red, `b` misses `a`'s children; drop `program` from `Registered`: red; strip `processes` without the `/`: red on (n)'s nested names                                                                       | kalfa/program/src/ProcessLedger.test.ts       |
| F9, a resent fact gets the first answer: for every (r) resend at a fact's append, each id is on its stream once, the revisions run with no gap, and every `whereis` answer equals the run without the resend                                                                                                                                                                                                                                                                                                                                                                                                                   | test, 50 runs  | (r)                                | build the body at each send with a fresh UUID in it: red, `IdReused` on the resend                                                                                                                                                               | kalfa/program/src/ProcessLedger.test.ts       |
| F10, a failed Ledger is `ProgramUnavailable` with that failure as `reason`: for every (f) failure: on a `started` append of a plain child, the start answers `not_started { defect { class: "ProgramUnavailable" } }`; of a supervised child, the life is restarted and the next life's `started` lands; on a `whereis` read, the call dies with `ProgramUnavailable` whose `reason` is the very failure object; on `readRegistry`, it fails typed with the same; on an `exited` append, `ErrorReporter` hears `ProgramUnavailable` once, the name still ends and `terminateChild` still answers; no failed call is sent again | test, 50 runs  | (f)                                | leave the Ledger's failure unwrapped: red; retry a `BadRow`: red, a second call; make an `exited` failure a defect: red, `terminateChild` never answers within the `TestClock`                                                                   | kalfa/program/src/ProcessLedger.test.ts       |
| F11, a foreign entry is loud: for every (s) entry, `readRegistry` dies with an `Error` that names the stream, and `whereis` on a bad body dies likewise                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test           | (s)                                | skip a body that does not decode: red                                                                                                                                                                                                            | kalfa/program/src/ProcessLedger.test.ts       |
| F12, the Supervisor's records on the ledger: for every (x) supervised run, the entries on `supervisor/<process>` decode to the records `SupervisorMemory` keeps for the same run, in the same order; each id is `<tag>:<pid>.<restarts>`; with (r) each is kept once; with (f) on a record's append, `ErrorReporter` hears `ProgramUnavailable` and the restart still happens                                                                                                                                                                                                                                                  | test, 50 runs  | (x), (r), (f)                      | build the id from the count alone: red, `IdReused` once the policy counts again from zero; put the records on `processes/`: red; make a failed record a defect: red, no restart                                                                  | kalfa/program/src/SupervisorLedger.test.ts    |
| F13, the types: `ProcessLedger.layer` needs `{ place }` and gives `Layer<Process, never, RemoteLedger>`; `SupervisorLedger.layer` is `Layer<Supervisor, never, RemoteLedger>`; `readRegistry` is `Effect<ReadonlyArray<Registered>, ProgramUnavailable, RemoteLedger>`; `layer({})` does not compile                                                                                                                                                                                                                                                                                                                           | type           | none: types                        | ask for `Ledger`: red; make `place` optional: red                                                                                                                                                                                                | kalfa/program/src/ProcessLedger.types.test.ts |
| F14, memory is unchanged: `Process.layerMemory`'s port writes nothing and every 2136 law stays green with `restarting` now given the class                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test           | as 2136's                          | as 2136's                                                                                                                                                                                                                                        | kalfa/program/src/Process.test.ts             |
| P1, changed: `./ledger` is `./src/ledger.ts`, which exports exactly `JournalLedger`, `ProcessLedger` and `SupervisorLedger`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | scenario       | the manifest and the entry at head | point `./ledger` at `JournalLedger.ts`: red                                                                                                                                                                                                      | kalfa/program/src/Package.test.ts             |
| L15, widened: no product file of the `kalfa-program-ledger` rule imports a Ledger subpath; `ProcessLedger.ts` and `SupervisorLedger.ts` import only `effect`, the Ledger's root and files of this package                                                                                                                                                                                                                                                                                                                                                                                                                      | scenario       | the source at head                 | import `@kalfa/ledger/memory` in `ProcessLedger.ts`: red                                                                                                                                                                                         | kalfa/program/src/Package.test.ts             |
| L16, unchanged: the core stays free of the Ledger; `pnpm lint:layers` passes with the new files under `kalfa-program-ledger`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | lint           | lint                               | leave `ProcessLedger*.ts` out of the rule's paths: red, a core file imports `@kalfa/ledger`                                                                                                                                                      | layer-rules.json                              |

No host-only law and no `.integration.test.ts`: every law runs on `@kalfa/ledger/memory`, 2140's `standIn` and Effect's
`TestClock`. No workerd, Electron, real signal or `launchctl`. The Ledger's own Cloudflare laws already prove a far
`RemoteLedger` keeps the promises these layers use.

## Acceptance criteria and their laws

| Criterion                                                                                                          | Laws                                                                                             |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `started` and `exited` hold the ruled fields; time and sender from the ledger's metadata; args stay in the journal | F1, F2, F6                                                                                       |
| `exited` says whether a restart is owed, if 2137's plan picks it                                                   | left out: no 2137 plan exists (doubt 13)                                                         |
| Facts on `processes/<process name>`; a second place finds every process by listing `processes/`                    | F7, F8                                                                                           |
| A fact's id is the pid plus its fixed name; a resend gets the first answer                                         | F7, F9                                                                                           |
| A registry built by a second place gives the same `whereis` answers, with the program name beside each name        | F3, F8                                                                                           |
| Restarts, stops and `taken_over` are Supervisor records on the ledger, each id from the pid and the count          | F12 (`taken_over`'s record is 2142's; the layer keeps any record the Supervisor's `Entry` holds) |
| No fact has a bare `by` field                                                                                      | F1                                                                                               |
| A failed Ledger is `ProgramUnavailable` with the failure as `reason`                                               | F10, F12                                                                                         |
| Brief: the `started` fact stores the journal key                                                                   | F5                                                                                               |
| Brief: settle the word place                                                                                       | "The word place", glossary below                                                                 |

## What later tickets need from this

- **2137 (send):** "restart owed" is the registry's `restarting` life, in one place. On the ledger, a reader tells it
  from `exited { defect }` followed by a `restart` record for that pid on `supervisor/<name>`, or no record yet. If
  2137's plan wants one more field instead, it is an optional key on `Exited`, written in the `restarting` hook, and
  F1's key list grows by that one name.
- **2138 (monitors):** `ExitReason` and the end-to-reason table are here; `Down` reads the `exited` reason.
- **2142 (takeover):** a takeover keeps the pid, so it must not append a second `started` for it: `started:<pid>` with a
  new place is `IdReused`. It records the move as its own fact on the same stream, such as `moved` with an id from the
  open's count, and teaches `whereisFrom` to read it. It also writes the `taken_over` Supervisor record;
  `SupervisorLedger` keeps it as it is, under `taken_over:<pid>.<count>`.
- **2143 (inbox on the ledger):** "the registry stream" in its ticket is `processes/<name>`; its head is the one a send
  reads before it appends to the inbox.

## Files

| File                                                                                                | Change     | Product lines expected | What                                                                                                    |
| --------------------------------------------------------------------------------------------------- | ---------- | ---------------------- | ------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/facts.ts                                                                 | build, new | 60                     | `Ended`, `Started`, `Exited`, `Fact`, `Facts`, `noFacts`, `whereisFrom`                                 |
| kalfa/program/src/internal/schemas.ts                                                               | build      | 15                     | `ExitReason` and its members                                                                            |
| kalfa/program/src/internal/registry.ts                                                              | build      | 45                     | the port, `Ending`, the reason table, `started` before `live`, `exited` before `ended`                  |
| kalfa/program/src/internal/self.ts                                                                  | build      | 3                      | `restarting(pid, defect)`                                                                               |
| kalfa/program/src/internal/supervise.ts                                                             | build      | 3                      | pass the class to `restarting`; doc wording                                                             |
| kalfa/program/src/Process.ts                                                                        | build      | 15                     | `serviceOver`, shared by both layers                                                                    |
| kalfa/program/src/ProcessLedger.ts                                                                  | build, new | 110                    | `streamOf`, ids, the port on the Ledger, `whereis` by fold, `readRegistry`, `Registered`, failures      |
| kalfa/program/src/SupervisorLedger.ts                                                               | build, new | 40                     | `streamOf`, ids, the layer, failures reported                                                           |
| kalfa/program/src/ledger.ts                                                                         | build, new | 10                     | the entry point's three namespaces                                                                      |
| kalfa/program/src/Journal.ts, Program.ts, Supervisor.ts, index.ts, JournalLedger.ts                 | docs       | 8                      | the journal's "place" reworded                                                                          |
| kalfa/program/package.json                                                                          | build      | 1                      | `./ledger` to `./src/ledger.ts`                                                                         |
| layer-rules.json                                                                                    | build      | 3                      | the new paths under `kalfa-program-ledger`                                                              |
| kalfa/program/src/Facts.test.ts, Facts.test-support.ts                                              | laws, new  | none                   | F1 to F6                                                                                                |
| kalfa/program/src/ProcessLedger.test.ts, ProcessLedger.test-support.ts, ProcessLedger.types.test.ts | laws, new  | none                   | F7 to F11, F13                                                                                          |
| kalfa/program/src/SupervisorLedger.test.ts                                                          | laws, new  | none                   | F12                                                                                                     |
| kalfa/program/src/Process.test.ts, JournalLedger.test.ts, Package.test.ts                           | laws       | none                   | F14; imports from `./ledger.ts`; P1, L15                                                                |
| kalfa/program/README.md                                                                             | docs       | none                   | "Processes across places": facts, streams, `readRegistry`, the Supervisor on the ledger; the new import |
| kalfa/program/GLOSSARY.md                                                                           | docs       | none                   | the words below                                                                                         |
| .changeset/kalfa-program-facts-on-ledger.md                                                         | docs       | none                   | one line                                                                                                |

About 315 product lines.

**Files sibling lanes touch too:** `internal/registry.ts`, `internal/self.ts`, `internal/supervise.ts`, `Process.ts`,
`internal/schemas.ts` (2137, 2138, 2139, 2141); `README.md`, `GLOSSARY.md`, `Package.test.ts`. The edits here are
small and listed; the lane that lands second merges main and adapts. `ExitReason` is the one shared shape, agreed on 2138.

## Existing tools

The Ledger's `child`, `EntryId`, `EntryName`, `RemoteLedger.streams` and `read` with `types`; 2140's
`ProgramUnavailable` and `standIn`; 2136's registry, `Hooks`, `keyedJournal`, `callRuns` and table model;
`SupervisorMemory` as the model for F12; Effect's `ErrorReporter`, `Schema.encodeSync`, `Arbitrary`, `TestClock`.
Nothing new from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Process fact**: One of the two entries a runner writes about one pid on its facts stream: `started` when the life
  is ready (its pid, process name, program name, parent, place and journal key) and `exited` when it ends (its pid and
  exit reason). Time and sender come from the entry, never from a field. _Avoid_: lifecycle event, history entry,
  record (the Supervisor's).
- **Facts stream**: The Ledger stream that holds one process name's facts, `processes/<process name>`. The registry is
  folded from these streams, so every place reads the same list. _Avoid_: registry stream, process stream, history.
- **Journal key**: What a process's journal is opened under: its process name, `#` and its start's id, the same across
  a supervised child's restarts and new each time the name is started. A raw run's is its program's name. _Avoid_:
  journal id, journal name, stream (the Ledger's).
- **Place**, amended: "... a program never reads one. Each `started` fact says its place." _Avoid_ gains: place for a
  process's part of a journal (say its journal).
- **Restart**, amended: "starting again on its own journal" in place of "on its own place".
- **Registry**, amended: "The list of live processes: each process name with its pid, its place and its program,
  folded from the facts streams."
- **Supervisor**, amended: one sentence, "On the ledger its records are on `supervisor/<process name>`."

`Ended` (the exited reason's schema), `Registered`, `readRegistry`, `streamOf` and `serviceOver` are code names, not
domain words.

## Settings

None new. The place is per `ProcessLedger.layer`, required. The shutdown time stays per child spec (2136).

## What fact is lost if not recorded now

- The parent's name and pid at the start, and the journal key: no later read rebuilds them once the parent restarts or
  the app stops. Both are written now (doubt 9, F5, F6).
- The place of a life: written now.
- Restart owed: not lost. It follows from `exited { defect }` and the Supervisor's records, both written now.

## Size

About 315 product lines, about 900 lines of tests and test support. One agent, about six hours. The slices, each landing
whole on the branch as one commit:

1. The core: `ExitReason`, the fact schemas, `whereisFrom`, the port in the registry with the reason table,
   `restarting(pid, class)`, `serviceOver`. F1 to F6 and F14 on a recording port; every older law green.
2. The ledger entry: `ledger.ts`, `package.json`, `layer-rules.json`, `ProcessLedger.ts`. F7 to F11, F13, P1, L15, L16.
3. `SupervisorLedger.ts`. F12.
4. Docs: the place rewording, README, glossary, changeset.

## What this cannot tell us

- Nothing was built or run. The Ledger's and the registry's code were read on this branch; OTP and EventStoreDB are
  from memory.
- A place that dies without stopping leaves its lives `live` for every other place until the name starts again
  (doubt 2). A send to such a name (2137, 2143) would be kept for a process nobody runs.
- Two places starting one name at once both write a `started`; the newer wins the fold, and the older keeps running
  until takeover (2142) stops it. Nothing here stops it.
- Anyone who may append to the ledger may write a forged fact. Who may write under `processes/` and `supervisor/` is the
  app's admission (finding 2).
- Whether the order of `ready`'s append and the lock holds under a Ledger that answers slowly: a start waits for the
  append before it answers. The laws use the memory ledger, which answers at once.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. Each is a lane call for
the lead, with its lean.

1. Exited or record append failure: report, don't change the process? Lean yes, 65%.
2. No boot sweep of a dead place's lives here? Lean yes, 65%.
3. Add `ExitReason` here, 2139's shape, if 2138 not landed? Lean yes, 70%.
4. `exited` reason refuses `taken_over` and `noproc`? Lean yes, 75%.
5. Fold: newest `started` wins? Lean yes, 75%.
6. `./ledger` an index of three namespaces? Lean yes, 70%.
7. Ledger `whereis` reads the stream every call? Lean yes, 70%.
8. Records on `supervisor/<process name>`? Lean yes, 70%.
9. `parent` as `{ process, pid }`? Lean yes, 70%.
10. Place = where a process runs; reword journal sense in public docs only? Lean yes, 75%.
11. Foreign entry under `processes/` kills `readRegistry`? Lean yes, 70%.
12. Scope close = `killed`? Lean yes, 70%.
13. No "restart owed" field (no 2137 plan)? Lean yes, 90%.

## Findings

1. **The glossary's Exit reason lists `taken_over` as how a process ended; decision 0065 says it is seen only in the
   Supervisor's records and the pid is kept.** Proof: `kalfa/program/GLOSSARY.md` (**Exit reason**, **Taken over**) and
   `.kalfa/decisions/0065-program-processes-follow-otp.md` (Consequences). This plan follows 0065 for the `exited` fact
   (doubt 4); the glossary line wants 2142's wording.
2. **Nothing keeps other writers out of `processes/`.** Today's version lets only the brain write it
   (`next/packages/libfabrika/src/processes/Process.ts`, line 129). In `@kalfa/program` the guard is the app's (0065),
   but no app admission for `processes/` or `supervisor/` exists or is ticketed.
3. **The test suite still says "place" for a process's part of a journal.** `kalfa/program/src/laws/journal.ts`
   (`places`, "J5 property: places do not mix"), `laws/support.ts` (`placeOf`, `isPlace`) and `laws/tools.ts`. These are
   law titles of `@kalfa/program/test`, so renaming them is its own change.
4. **Issue 1900 says the ledger journal needs a Ledger with `transaction` for takeover; 2140 built it on
   `RemoteLedger`.** Proof: 1900's answers ("On a ledger journal, the takeover check and the save are one Ledger
   transaction") and `kalfa/program/src/JournalLedger.ts` (`layer`, `RemoteLedger`). 2142's ticket already plans a
   conditional append instead, which fits 2140; 1900's line is the stale one.
