# The laws, and a provider's side

`@kalfa/ledger/test` holds the laws every provider passes. It is for a provider's author, not meant for outside use,
and leaves the published entry points before the first release
([#3205](https://github.com/kamp-us/tea-fabrika/issues/3205)). To test your own code, use
[the memory ledger](./memory.md) as the fake.

## `@kalfa/ledger/test`

It loads `vitest` and `@effect/vitest`, optional peers of the package, and only this entry point loads them. Each group
takes a name, a subject that says how to make an empty ledger of the provider's kind, and `SuiteOptions`.

| Group | Subject | What it holds |
| --- | --- | --- |
| `suite` | `RemoteSubject` | Revisions and positions, reads, the clock, the size limit, resends, reused ids, the expected revision and two callers at one head, and that no refusal holds a body or metadata. |
| `waits` | `RemoteSubject` | At once when past, only once grown, many at once, no reader's code inside an append, the guards. |
| `follows` | `RemoteSubject` | U1 to U6: the history and each later append once, in order, a follow from past the head, a name no append would take, the guards, a follow stopped and resumed, several follows at once. |
| `streams` | `RemoteSubject` | Each matching name once, only kept streams, the guards. |
| `transactions` | `Subject` | A step sees its own appends, all or nothing, inside answers as outside, a step is synchronous, the guards of a read, two callers founding one stream, and that both keys of one build are one ledger. |
| `spans` | `Subject` | The span and log laws, for a provider that makes its spans on the Ledger's own side. |
| `stamps` | `Subject` | Two slots filled, read once in the caller's context, nothing in the ledger reads a slot, resends, the trace slot, spans, a wrong build. It wraps the subject's ledger itself. |
| `admissions` | `AdmissionSubject` | Every admission in order, a refusal undoes everything, an admission's append runs none, the id and the checks first, every entry, inside a step, the handle, broken admissions, what an admission cannot change. |
| `admissionSpans` | `AdmissionSubject` | The span and secret laws of admissions. |

Each group lives in a file of its own under `src/laws/`.

## The types

| Type | Shape |
| --- | --- |
| `Subject<E>` | `{ ledger: (settings) => Layer<Ledger \| RemoteLedger, E> }`: a new, empty ledger for each run of each law, under both keys. |
| `RemoteSubject<E>` | `{ ledger: (settings) => Layer<RemoteLedger, E> }`: the same, as a client over a connection or a stub has it. Every `Subject` is one. |
| `AdmissionSubject` | How to make the provider's ledger with some settings and a list of admissions. The laws hand it their own test admissions. |
| `SuiteOptions` | `{ runs, timeout }`: how many drawn inputs each law checks, and the most one law may take, in milliseconds. |

## How the providers run them

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as LedgerTest from "@kalfa/ledger/test";

LedgerTest.suite("memory", { ledger: (settings) => MemoryLedger.layer(settings) }, { runs: 200, timeout: 60_000 });
LedgerTest.admissions("memory", { ledger: (settings, admissions) => MemoryLedger.layer(settings, admissions) }, { runs: 300, timeout: 60_000 });
```

- The memory ledger, the SQLite ledger on both drivers, and the Ledger object's `layer` run every group in this
  package's own tests. The stub and the class `LedgerObject` gives run `suite`, `waits`, `follows` and `streams`, the groups a
  `RemoteSubject` takes.
- The Ledger object's laws run twice. On a stand-in of the platform's storage and object call in Node, on every pull
  request (`Object.test.ts`, `Stub.test.ts`, `Class.test.ts`, with `cloudflare:workers` aliased to a stand-in in
  `vitest.config.ts`). And on real workerd, which deploys the test Worker only (`Probe.integration.test.ts`,
  `Laws.integration.test.ts`, `pnpm --filter @kalfa/ledger test:integration`), never on a laptop.
- The parked waits' own laws are `Parked.test.ts` and `StubWait.test.ts`, and the class's follows' own are
  `Following.test.ts`.

## A provider's side

`internal/provider.ts` builds the Ledger for every provider: the five calls and their spans, the gate, the step runner,
the handle and the admissions' place in an append. A provider gives a `Book`:

- `atomically(body)` runs `body` on a `Draft` as one atomic change, kept when it answers a success and dropped when it
  answers a failure.
- `look(body)` runs `body` on the storage as kept.
- `grown` says when an atomic change kept an entry.

A `Draft` is the storage seen synchronously: `get`, `head`, `entries`, `last`, `keep` and `names`. A call of it may
throw only a `Failed` holding the failure. The core records the first one, lets no later Draft call reach the storage,
and fails the atomic change with it, keeping nothing. The core checks a stream name and an id before any Draft call, so
a value past the types never reaches a provider.

These are private: a new provider is a file of this package, not of another.
