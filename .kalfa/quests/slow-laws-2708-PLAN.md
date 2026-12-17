# Plan: five slow laws stop repeating work, and the box runs no more test workers than it has cores (ticket 2708)

This is today's kalfa packages (`kalfa/ledger`, `kalfa/secrets`, `kalfa/transport`, `kalfa/diagnostics`) and one
law in `next/` (`next/apps/fabrika`, see Findings). The ticket is https://github.com/kamp-us/tea-fabrika/issues/2708,
so the pull request says `Closes #2708`. Test files only: no product line changes. Every path is checked against
`origin/main` at `1265256`. Installed: effect 4.1.3, `@effect/vitest` 4.1.3, vitest 5.1.2, turbo 2.11.13, Node 26.

**Two calls under 80%, taken as leans:**

- **p25 gets no change here (70%).** Its profile shows no work the test repeats. The cost is libfabrika's own speed:
  about 1.4 ms of CPU for each letter the runner replays, and 12 ledger transactions per letter. Any fix is product
  code in `next/packages/libfabrika`, with a design of its own, so it gets its own ticket (Findings). The doubt: the
  brief asks for a fix to each of the five laws. The only test-side lever left is fewer letters per run, and that
  loosens the law, which the brief rules out.
- **The transport schema waste stays out of this pull request (75%).** `Hello.ts` builds its hello and answer schemas
  again on every connection, and `jsonRpc.ts` builds its JSON codec again on every frame. Building them once per app
  schema took H1 from 9.8 s to 8.9 s and H4 from 10.9 s to 8.3 s in a scratch copy. It is real product waste, but
  the test-side fix alone already halves H1 and H4, and a product change needs its own laws. The doubt: it touches
  the same file area and would be cheap to add here. A word from the lead settles it.

```text
The whole idea.
  Root cause (Findings 1): this 4-core box has neither TURBO_CONCURRENCY nor VITEST_MAX_WORKERS set.
    turbo runs up to 10 package test tasks at once (its default), and each vitest starts cores - 1 = 3 workers.
    That is up to 30 workers on 4 cores; load average 22.6 in my run, and laws ran 7 to 8 times slower than alone.
    CI's own rule (.github/ci/config.mjs): tasks at once x workers each <= 4. Under CI's 2 x 2, laws ran 1.0 to 1.3x.
  Per law, the repeated work, measured alone before -> after (scratch copy, same machine):
    X13  needles rebuilt for every flow and every place, 627 per class where 130 differ   14.7 s -> 4.5 s
    B4   two BadEntry errors built and 5 expects run per case, 440 cases per run          9.9 s -> 6.2 s
    H1   each hello also runs a chain and traffic that only H6 checks                     12.4 s -> 7.5 s
    H4   the same                                                                         12.0 s -> 8.7 s
    D30  each of 296 bad cases tried after the whole good list                             3.4 s -> 2.1 s
    p25  no repeated work: the runner's own speed                                          16 s, no change
  runs, timeouts and every class each law reaches stay as they are.
```

## The answer

- **The root cause is the box, not the laws.** Measured on this machine: under turbo with no limits, X13 failed at
  60.6 s and D30 took 25.1 s. Under CI's numbers (`--concurrency=2`, `VITEST_MAX_WORKERS=2`), X13 took 16.2 s and
  every law stayed near its time alone. The lead proposes the two variables for the cloud environment (Open questions,
  2). This plan's builder runs the done-when check with them set, as CI does.
- **Each named law also stops repeating work**, the way https://github.com/kamp-us/tea-fabrika/pull/2702 fixed D6.
  X13 builds its needles once per class and drops duplicates. B4 builds its two refusals once per run and checks
  each run with one assertion over every case. H1 and H4 run the hello alone, with no chain after it. D30 splits its
  two claims, as D6 did.
- **H4 joins the list (85%).** It is not in the ticket, but it has H1's waste, takes 12 s alone and 13.9 s under CI's
  numbers, and the same change fixes it.
- **p25 has no change here.** Its cost is product code in `next/` (Findings 4).
- **B4 needs a file outside the one this lane may touch in `kalfa/ledger`** (Open questions, 1). B4's body lives in
  `kalfa/ledger/src/LedgerTest.ts`. `MemoryLedger.test.ts` only calls the suite, and its only knobs are `runs` and
  `timeout`.

## What I read, and what runs today

Each law was profiled alone with the ticket's command, `vitest run <file> --pool=forks --execArgv=--cpu-prof
--execArgv=--cpu-prof-dir=<dir>`, and each lean was timed in a scratch copy of the tree. The checkout was never edited.
Times are Vitest's own, for the law alone, on this 4-core box. Profiled times run about 20% slower than unprofiled ones.

### B4, `kalfa/ledger`

- `kalfa/ledger/src/LedgerTest.ts:686-746`: B4 runs in `LedgerTest.suite`, which `MemoryLedger.test.ts` calls three
  times: memory (200 runs), under `wrap()` (100), and with one admission that lets everything in (100). Alone that is
  9.1 to 9.9 s, 5.3 to 5.9 s and 5.6 s.
- `changes(texture)` (`kalfa/ledger/src/Ledger.test-support.ts:1443`) gives 2 parts x 5 turns x 11 kinds x 4 ways
  = 440 cases per run. Each case makes 3 ledger calls (`sendRaw`, `take`, `send` of `e2`) and runs 5 expects.
- Profile (all three B4 calls, 25.1 s): `said.badEntry` (`Ledger.test-support.ts:846`) builds a new
  `Errors.BadEntry`, a `Schema.TaggedError` that checks its fields, and B4 calls it twice per case: 3.10 s (12.4%).
  Vitest's and chai's expect machinery: chai's proxy 2.48 s (9.9%), with Vitest's matcher chunk 3.58 s (14.3%)
  inclusive. The memory ledger itself: 6.71 s (26.7%). The rest is the Effect runtime.
- The same file already checks many cases with one assertion: A6's `differing(...)` (`LedgerTest.ts:312-325`) lists
  the failing classes and expects `[]`.

### X13, `kalfa/secrets`

- `kalfa/secrets/src/SignLeak.test.ts:147-356`: per run, 2 classes of signed bytes x 16 flows x 7 places. In each
  place, `everything.flatMap((value) => showsAny(found, needles(value)))` rebuilds every needle of every value.
- `needles` (`Secrets.test-support.ts:279`) base64-, hex- and URL-encodes each value's text and its core. The 64 KB
  class makes each encoding 64 to 128 KB long.
- Profile (17.0 s): `needles` 6.93 s (40.7%), mostly `forms` and the encoders. The search itself, `showsAny`:
  4.35 s (25.6%). Sign flows and Effect: the rest.
- Count: 627 needles per class, 126 to 131 of them different. The five `lookedFor` of one key text share one `core`
  (`inner`), so `forms(core)`, `inside(core)` and the 8-character prefix repeat five times.
- Alone: stand-in 13.6 to 14.7 s, real 1.2 s. Scratch: needles once per class, 8.1 s. Once per class and deduped,
  4.5 s (real 0.5 s).

### H1 and H4, `kalfa/transport`

- `kalfa/transport/src/Connect.test.ts:50-67` (H1) and `:139-183` (H4) run `runCase` (`Transport.test-support.ts:1534`)
  over `connectionCases(draw)`: 1 + 13 classes x 1 or 2 seeds, so 5,825 connections over H1's 300 runs (counted).
- `runCase` connects, then runs `end(...)`, a chain on the handed-on socket that sends `each.sent` (up to 20 values)
  and reads the batch, `each.later` (up to 10) and the ACK. The gateway (`honest`, `:1324`) sends `later` and reads
  `sent`. `checkWhole` (`:2156`) reads only version, ping, answer, `made` and `seen.errors`. H4 reads only
  `seen.frames[0]`, the hello. The chain, `later` and `sent` are H6's claim (`checkOrder`, `:2172`) and O1's.
- Profile (H1, 12.3 s): no function above 15% on its own. Effect's queue and fiber machinery hold most of it.
  `send` and `receive` (`src/internal/message.ts`) take 1.80 s and 1.57 s (about 25%). `MemorySocket`'s eager
  `SocketCloseError` takes 0.52 s (4%).
- Scratch, H1: with the chain off and `later` and `sent` empty, 12.4 s -> 7.5 s (twice: 7.7 s, 7.5 s). The batch was
  kept. Off the chain alone: 13%. Tracing off: no change. The `settled` turn poll off: no change.
- Scratch, H4: the same change, 12.0 s -> 8.7 s.
- The other H laws, alone: H2 1.0 s, H3 0.2 s, H5 2.8 s, H6 6.8 s, H7 1.2 s, H8 1.0 s, H9 0.1 s.

### D30, `kalfa/diagnostics`

- `kalfa/diagnostics/src/Diagnostics.test.ts:281-327`: per run, each of the 296 `badHeld` cases
  (`Diagnostic.test-support.ts:1071`) is tried among the whole good list (the drawn list and `everyOnce`), under a
  fresh Layer and tracer (`observedCarried`, `:1122`). This is the shape D6 had before
  https://github.com/kamp-us/tea-fabrika/pull/2702, cut once instead of twice.
- Alone: 3.2 to 3.4 s. Under turbo with no limits: 25.1 s. Scratch, the two claims split: 2.1 s.
- The merged D6 (`Diagnostics.test.ts:131-175`) is the model: claim one with nothing before, claim two with one bad
  case drawn by its own `which`.

### p25, `next/apps/fabrika`

- `next/apps/fabrika/src/exam/runner-contract-replay.test.ts:191-229`, "p25: accepted replay never calls refuse and
  original retries survive later saves": 16.0 s alone. The other four laws titled p25 take 2.7, 7.0, 1.2 and 4.0 s.
- Per run (300 runs, up to 32 bodies, 5,000 bodies in all): one `world` (234 ms over all runs), the appends (1.0 s),
  the save (0.1 s), `runner()` (0.5 s), one `open` (5.2 s) and one `runner.msg` per body (7.0 s).
- By list length, `open` costs about 0.8 ms and `msg` about 1.4 ms per body: linear, no repeated read the test causes.
- Profile (16.3 s): `NodeSqlite.ts` `exec` 4.3 s (26%) inclusive, under `ledgerStore.ts`'s `atomic` steps.
  Counted: 59,920 transactions for 5,000 bodies, about 12 per body (BEGIN and COMMIT cost only 0.26 s of that).
  The mailbox page read `SELECT * FROM entries WHERE stream = ? AND rev > ? ORDER BY rev LIMIT ?` ran 15,600 times
  and returned 140,000 rows. `RecoveryStore` ran `CREATE TABLE IF NOT EXISTS process_recovery` 10,600 times.
- Every step the test takes is the law's subject: replay each accepted body, answer it with its first placing. The
  cost is the runner's, in `next/packages/libfabrika` (Findings 4).

### The box under turbo

- `.github/ci/config.mjs:24-33,61-63`: CI runs `--concurrency=2` with `VITEST_MAX_WORKERS=2`, and the rule is "the
  test tasks at once times each one's vitest workers may not pass" 4 cores.
- Here, neither `TURBO_CONCURRENCY` nor `VITEST_MAX_WORKERS` is set. turbo 2.11.13 reads `turbo_concurrency` from the
  environment (its config list, in the installed binary), and its `--concurrency` default is 10 (Turborepo docs,
  `turbo run --concurrency`). Vitest 5.1.2 starts `availableParallelism() - 1` workers in run mode
  (`getDefaultMaxWorkers`, `vitest/dist/chunks/index.6pLw0FLK.js:1646`), and reads `VITEST_MAX_WORKERS` (`:9163`).
- `turbo run test --force --filter='./kalfa/*' --filter=@kampus/fabrika` (17 packages), with no limits: load average
  22.6, X13 failed at 60.6 s, and turbo stopped the rest. Slow passes: D30 25.1 s, secrets C1 44.9 s, X9 44.4 s, X6
  39.3 s, X4 36.8 s.
- The same run with `--concurrency=2 --continue` and `VITEST_MAX_WORKERS=2`: B4 10.1 s, 6.7 s and 7.0 s; X13 16.2 s;
  H1 11.5 s; H4 13.9 s; H6 7.6 s; D30 under 5 s. Each law ran 1.0 to 1.3 times its time alone. That run took over
  10 minutes, and my background limit stopped it before `@kampus/fabrika` finished, so p25 has no number under it.
- CI on main is green on every recent run (eight runs up to `1265256`), with these numbers.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and the skills, for
`VITEST_MAX_WORKERS|TURBO_CONCURRENCY|oversubscri|cpu-prof`, `slow law|timeout|runs:` and `concurrency`:

- `AGENTS.md`, "Checks": "every machine runs these same commands; its limits and its cache come from its own
  environment", and the laptop sets `TURBO_CONCURRENCY` and `VITEST_MAX_WORKERS`. Nothing says a cloud box does.
- `.agents/skills/laws-and-build/SKILL.md:57`: no raised timeout and no weaker assertion to quiet a red check.
- `kalfa/quality/src/vitest/Base.ts`: one 60 s limit for every test, and "a test does not raise its own limit".
- `.kalfa/patterns/effect-reach-for-what-ships.md`: use what Effect ships (`Arr.dedupe` below).
- `kalfa/turbo-cache/README.md:92-99`: a cloud box's cache misses, a separate issue.
- The other hits (decisions 1811, 1853, 1874, 1878, 1881, 1882, 1883, 2350) use "timeout" about product timers, not
  test limits.

## How others do it

- **One claim per property** (fast-check's guide, QuickCheck practice), as the plan for 2702 cited
  (`.kalfa/quests/diagnostics-d6-d12-PLAN.md`). A property draws only the inputs its claim needs. D30 is D6's shape,
  and H1 and H4 drop the traffic only H6 checks.
- **Build a value once, outside the loop that reads it.** A search set is built once and holds each needle once, as
  any grep-like tool keeps its pattern set (`grep -F -f` reads its patterns once).
- **One assertion over a list of failures** keeps every failing case in the message. Vitest's own `expect.soft` and
  A6's `differing` in the same file do the same, at one matcher call per run instead of per case.
- **No more workers than cores.** Turborepo's `--concurrency` and Vitest's `maxWorkers` each assume they own the
  machine. A monorepo that nests them caps the product, as this repo's CI does (`config.mjs`'s relation).

## The shape

### X13 (a sketch)

```ts
// X13. Plants as today (the comment above `leakLaws`).
for (const each of classes) {
  const signedBytes = lookedFor(new TextDecoder().decode(each.bytes), each.core);
  const everything = [...keyValues, ...held, signedBytes];
  // Every needle of every value, once: built here, not in each flow and place, and each text once, since the
  // forms of one key's core repeat across its five texts.
  const looked = Arr.dedupe(everything.flatMap(needles));
  // ...
  for (const { place, texts: found } of places) {
    expect(
      showsAny(found, looked),
      `${each.id}: ${flow.id}: no key, byte or held value in ${place}`,
    ).toEqual([]);
    // the signature line stays as it is
  }
}
```

Calls, mine to make:

- `Arr.dedupe` from `effect` over a `Set`, per the pattern note. It keeps the first of each, in order, so a failure
  names the same needles. 85% sure. A native `Set` is the same claim if `Arr.dedupe`'s hashing of 128 KB strings
  measures slow.
- `showsAny` and `needles` keep their bodies: the support file does not change.

### B4 (a sketch; in `LedgerTest.ts`, see Open questions, 1)

```ts
// B4. Plant as today: keep the text JSON.stringify gave of the metadata with no read back (z), so a toJSON that turns
// into a number on the last read is kept as 5, and every later read of its stream dies.
({ texture }) =>
  fresh(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      // The two refusals, built once: each is an error a schema checks, and a run asks for one 880 times.
      const refusal = { body: said.badEntry("body"), metadata: said.badEntry("metadata") };
      const tally = { body: { kept: 0, refused: 0 }, metadata: { kept: 0, refused: 0 } };
      // What went wrong, by case: one assertion per run names every case that broke, in order.
      const wrong: Array<string> = [];
      const log = { position: 0 };

      for (const [at, change] of changes(texture).entries()) {
        const stream = `c${at}`;
        const answer = answered(
          yield* Effect.exit(sendRaw(ledger, { stream, id: "e1", entry: change.entry })),
        );
        const kept = answer === said.placed(1, log.position + 1);

        if (!kept && answer !== refusal[change.part]) {
          wrong.push(`${change.id}: answered ${answer}, not kept and not BadEntry for its part`);
        }
        // ...tally and log.position as today...

        const read = yield* Effect.exit(take(ledger, stream, asRevision(0)));
        const held = Exit.isSuccess(read) ? read.value : [];

        if (answerKind(read) !== "ok")
          wrong.push(`${change.id}: a read of the stream answered ${answerKind(read)}`);
        if (held.length !== (kept ? 1 : 0))
          wrong.push(`${change.id}: the stream holds ${held.length}`);
        if (!held.every((entry) => holdsRecord(entry.metadata)))
          wrong.push(`${change.id}: metadata read is no record`);

        const next = answered(yield* Effect.exit(send(ledger, stream, "e2", PLAIN)));

        if (next !== said.placed(held.length + 1, log.position + 1)) {
          wrong.push(`${change.id}: the next append answered ${next}`);
        }

        log.position += 1;
      }

      expect(
        wrong,
        "each change is kept or refused for its part, never a defect, and its stream still reads",
      ).toEqual([]);
      // the two tally expects per part stay as they are
    }),
  );
```

Calls, mine to make:

- One assertion per run, with every broken case named, over five per case. A6 in the same file does this. Every
  check B4 makes today is still made, per case. 85% sure.
- The three ledger calls per case stay: the read is the claim (a bad parse kills every read of the stream), and `e2`
  is the only check that a refused change left the stream's revision where it was.
- A plain `if` per check reads as the old `expect` lines did. Lint decides the brace style.

### H1 and H4 (a sketch)

```ts
// In Transport.test-support.ts.

/** One hello: a connection case with no values after the answer, since only the chain reads those (H6, O1). */
export type HelloCase = Omit<ConnectionCase, "later" | "sent">;

/** The hellos a drawn run makes: the same cases as `connectionCases`, with the answer's batch and nothing after. */
export const helloCases = (draw: HelloDraw): ReadonlyArray<HelloCase> =>
  connectionCases(draw).map(({ later: _later, sent: _sent, ...each }) => each);

/** What one hello came to. */
interface HelloOutcome {
  readonly version: number;
  readonly ping: Duration.Duration;
  readonly answer: unknown;
  readonly made: ReadonlyArray<unknown>;
  readonly seen: Seen;
}

/** Runs one hello on a harness: connect alone, no chain after it, and waits for the far end to end. */
export const runHello = (harness: Harness, each: HelloCase): Effect.Effect<HelloOutcome, ...> =>
  Effect.gen(function* () {
    const before = harness.world.connections.length;

    yield* harness.serve(
      honest({ ...each, ...each.gateway, batch: each.batch, later: [], reads: 0, closes: each.first === "gateway" ? "after reading" : "never" }),
    );

    const made: Array<unknown> = [];
    const connected = yield* harness.within(
      Transport.connect({ /* as runCase does today */ }).pipe(Effect.scoped, Effect.provide(harness.client)),
    );
    const seen = harness.world.connections[before] ?? assert.fail(`${each.name}: no connection was served`);

    yield* harness.within(Deferred.await(seen.ended));

    return { version: connected.version, ping: connected.ping, answer: connected.answer, made, seen };
  });

// checkWhole takes (each: HelloCase, out: HelloOutcome); a ConnectionCase and a CaseOutcome still fit it.
```

```ts
// In Connect.test.ts, H1: the same reaches(...) over helloCases(draw), then
for (const each of helloCases(draw)) {
  checkWhole(each, yield * runHello(yield * dialing, each));
}
// H4: the same loop over helloCases(draw) with runHello; its expects read out.seen.frames[0] as today.
```

Calls, mine to make:

- A runner of its own, not a flag on `runCase`. A hello case has no `later` and no `sent`, so its type cannot ask
  for a chain. `runCase` keeps its callers (H6, O1, Leak, Spans, Trace and the integration file) as they are. 85% sure.
- The batch (k) stays in each hello. The gateway sends the answer and the batch in one write, so `connect` still
  has to take the answer from a pull that holds more frames. H6 checks that those frames reach the chain. 80% sure.
- `first` stays. A gateway that closes right after the answer and one that never closes are both hellos `connect`
  must finish.

### D30 (a sketch, D6's shape)

```ts
const carriedRun = Arbitrary.all({ /* as today */, which: between(0, 1000000) });

describe("D30, carried, then reported", () => {
  // D30. Plant: (j) widen the carried severity, (h) drop a home place's column in carry: as today, this claim only.
  it.effect.prop("a handler that reads each value with fromError ... collects exactly the carried ones, in order, as errors", ...,
    // the drawn list and everyOnce, as today; no bad case
  );

  // D30, bad fields. Plant: (i) answer none from fromError when the fields would not decode: the run does not die.
  it.effect.prop("a carrier of each kind of bad fields, handled alone, kills the run with a SchemaError and reports nothing", ...,
    // for each badHeld(run.bad) case, carrier class index % 3, observedCarried([carrier.value]):
    //   diedOfSchemaError(exit) and reported toEqual []
  );

  // D30, the reports before. Plant: a plant of D2, D3, D18, D19 or D20 that refuses an odd good value's report: the
  // list before the spot is short; or drop what the Layer holds when a report dies: the list is empty.
  it.effect.prop("the carried reports before a bad carrier stay, in order, and the run dies with a SchemaError", ...,
    // one bad case, Arr.getUnsafe(bads, run.which % bads.length), under each of the three carrier classes, at the
    // spot among the good values: died, and reported toEqual before.flatMap(({ reports }) => reports)
  );
});
```

Calls, mine to make:

- `which` is its own draw, as in D6, so the bad case is not tied to the spot. 90% sure.
- Claim three tries the drawn bad case under all three carrier classes, which costs 3 runs. Claim two already covers
  every case, rotating the class. 80% sure.

### p25

No change. See Findings 4.

## One value traced

X13, stand-in, run 1, the class "a key's text". `keyValues` holds 5 `lookedFor` per key text (the text, its body, the
body's hex, the DER's hex and base64url), all with the same `inner`, plus 2 held values and the signed bytes. Today,
for flow `success` and place `facts`, `needles` runs on each of those values: about 627 needles, made from base64,
hex and URL encoding of texts up to 64 KB. The same happens again for each of the 16 flows and 7 places, 112 times
per class. After: `looked` is built once per class, about 130 distinct needles. `showsAny(found, looked)` checks
the same texts for the same set of needles. Plant "put the signature in a fact": the signature needles are still
built per flow, as today, and `facts` holds one, so the place's second expect is red. Plant "keep the key's text in
a kept public key": that text's own needle is in `looked`, so `kept public keys` is red.

B4, memory, run 1, case 7: the metadata is a slot `toJSON` that answers the word, then a BigInt at read 1. `sendRaw`
answers BadEntry for `metadata`, so `answer === refusal.metadata`, and nothing is pushed. The read answers `ok` with
0 entries. `e2` is placed at revision 1 and the next log position. Under the B4 plant (keep the text with no read
back), a case whose `toJSON` turns into a number on its last read is kept as `5`. Its `take` then dies, so `wrong`
gets `"...: a read of the stream answered defect"`, and the one assertion turns red with that case's id.

H1, run 1, the case "r: d: a BigInt, n: one shared, Admitted". `runHello` serves `honest` with the batch and nothing
after. `connect` reads the challenge, makes the proof, sends the hello, and reads the answer from a pull that also
holds the batch. Its scope then ends, so the far end reads the close and ends. `checkWhole` sees version `p0`, the
drawn ping, the Admitted answer, and `make` called once with the BigInt challenge. Plant "write the challenge with
`JSON.stringify`": the BigInt throws in the gateway's write, `seen.errors` holds it, and H1 is red as today.

## Generators

The laws keep their generators and every class they reach. These are the classes each changed law must still reach,
with the id each plant below uses.

- (z) B4's change cases: `changes(texture)`, 440 per run (2 parts x 5 turns x 11 kinds x 4 ways). Every one is still
  sent, read and followed by `e2` in every run.
- (n1) X13's needles: every form of every value's text and core, deduped. The set holds each needle that the old
  per-place list held, so each plant still finds what it found.
- (r) H1 and H4's hellos: the sign-in app and the 13 value classes x the drawn seeds, each with one answer (m), one
  shared list (n) and the drawn batch (k). (t), the values sent after the answer, leaves H1 and H4 and stays in H6
  and O1.
- (b1) D30's bad cases: `badHeld(run.bad)`, 296 per run (27 blanks in the message and the hint, 242 broken places).
  Claim two tries every one, alone, in every run.
- (c1) D30's good values around one bad case: the drawn list and `everyOnce`, cut at the drawn spot, with one bad
  case drawn by `which` under each of the three carrier classes. Claim three tries this in every run.

## Laws

| Law                                                                                                                                                                                                                | Kind | Inputs                                         | Plant, and how it turns red                                                                                                                                                                                                                                                                                                                                         | File                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| X13 stand-in and real: no key text, DER body, signed bytes or held value in any form, in any place, for every flow and class; the signature only in the result. 50 and 5 runs, unchanged                           | test | Effect Arbitrary `signTexture`; (n1)           | the plants in the comment above `leakLaws`, unchanged. Each puts a needle of (n1) into a place, and `showsAny(found, looked)` names it: red. Drop the dedupe and the law is still green, only slower: dedupe never removes a needle                                                                                                                                 | kalfa/secrets/src/SignLeak.test.ts        |
| B4: each change of (z) is kept or BadEntry for its part, never a defect; its stream reads, metadata is a record, and the next append takes the next place. 200, 100 and 100 runs, unchanged                        | test | Effect Arbitrary `changeTexture`; (z)          | keep the metadata's `JSON.stringify` text with no read back: a turning `toJSON` is kept as `5` and its read dies, so `wrong` names the case: red. M2's plant (skip the one read and spread the caller's entry): a getter entry dies, so `wrong` names it: red. A refused change that bumps its stream's revision: `e2` answers revision 2, so `wrong` names it: red | kalfa/ledger/src/LedgerTest.ts            |
| H1: over the dialing stand-in, each hello of (r) succeeds with the highest shared version, the gateway's ping, the app's answer whole, and `make` called once with the challenge sent. 300 runs, unchanged         | test | Effect Arbitrary `helloDraw`; (r)              | a fixed `admitted` answer: the Waiting and Refused cases are red; pick the lowest shared version in `accept`: the cases with several shared versions are red; write the challenge with `JSON.stringify`: the BigInt class's gateway fails, `seen.errors` is not empty: red                                                                                          | kalfa/transport/src/Connect.test.ts       |
| H4: unwritable versions and proofs fail with FormatError `value` and no hello; each hello of (r) is one notification `hello` whose value holds exactly versions, features and proof, as given. 300 runs, unchanged | test | Effect Arbitrary `helloDraw`; (e), (f) and (r) | write the features under `has`: the keys expect is red; write the versions with no `Int` check: an (e) case connects, red; write the proof with `JSON.stringify`: a (d) class's proof differs from the codec's writing, red                                                                                                                                         | kalfa/transport/src/Connect.test.ts       |
| D30: the drawn list and one value of each class (a) to (f) are collected exactly, in order, as errors. 100 runs, unchanged                                                                                         | test | Effect Arbitrary `carriedRun`                  | (j) widen the carried severity: a smuggled `warning` is collected as a warning, red; (h) drop a home place's column in `carry`: the collected place differs, red                                                                                                                                                                                                    | kalfa/diagnostics/src/Diagnostics.test.ts |
| D30, bad fields: each case of (b1), carried alone, dies with a SchemaError and reports nothing. 100 runs                                                                                                           | test | Effect Arbitrary `carriedRun`                  | (i) answer none from `fromError` when the fields would not decode: the run succeeds, `diedOfSchemaError` is false, red                                                                                                                                                                                                                                              | kalfa/diagnostics/src/Diagnostics.test.ts |
| D30, the reports before: under (c1), the run dies with a SchemaError and the reports before the spot stay, in order. 100 runs                                                                                      | test | Effect Arbitrary `carriedRun` plus `which`     | a D2, D3, D18, D19 or D20 plant that refuses a kind of odd good value: its report dies first and `reported` is short, red; clear the Layer's list when a report dies: `reported` is `[]`, red                                                                                                                                                                       | kalfa/diagnostics/src/Diagnostics.test.ts |

Lint, type or test: each is a test, as today. Each checks what code does at run time, which no lint rule or type
reads. No law is host-only: all run in memory over stand-ins, as today. No plant is committed.

What the builder measures, as each law's speed check (none is a law: a time is not a claim about the code):

1. Each changed law alone, before and after, from Vitest's own report.
2. `nice -n 15 pnpm exec turbo run test --affected` twice in a row, with `TURBO_CONCURRENCY=2` and
   `VITEST_MAX_WORKERS=2` set for the command, as CI runs it. Both must pass, and the report gives each named law's time.
3. The same once with neither variable set, for the record only. It may fail on other secrets laws (Findings 2), and
   that is not this pull request's to fix.

## Files

| File                                          | Kind                            | Product lines expected | What changes                                                                                                                 |
| --------------------------------------------- | ------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| kalfa/secrets/src/SignLeak.test.ts            | tests                           | 0                      | `looked`, built once per class and deduped; the place expect reads it; `Array as Arr` import. About 6 lines                  |
| kalfa/ledger/src/LedgerTest.ts                | test support (the shared suite) | 0                      | B4's body: refusals once per run, `wrong` and one assertion. About 30 lines. Only if the lead says yes (Open questions, 1)   |
| kalfa/transport/src/Transport.test-support.ts | test support                    | 0                      | `HelloCase`, `helloCases`, `HelloOutcome`, `runHello`; `checkWhole` takes a `HelloCase` and a `HelloOutcome`. About 45 lines |
| kalfa/transport/src/Connect.test.ts           | tests                           | 0                      | H1 and H4 loop over `helloCases` with `runHello`. About 6 lines                                                              |
| kalfa/diagnostics/src/Diagnostics.test.ts     | tests                           | 0                      | D30 becomes three props under one describe; `carriedRun` gains `which`; the plant comments split with them. About 35 lines   |

No product file, script, config, dependency, `runs` or timeout changes. `MemoryLedger.test.ts` does not change: its
only knobs are `runs` and `timeout`.

## Size

Each slice lands whole and is one commit of laws with no build step, since the change is the laws. In each, the
builder plants each plant in the laws table in a scratch copy, sees each law red, puts one `Plant:` line per law in
the commit body, and records the law's time alone before and after.

1. X13: `SignLeak.test.ts`. About a quarter of an agent hour.
2. D30: `Diagnostics.test.ts`. About half an agent hour.
3. H1 and H4: `Transport.test-support.ts` and `Connect.test.ts`. About an agent hour.
4. B4: `LedgerTest.ts`, only after the lead's yes. About half an agent hour. Without it, B4 waits for its own
   follow-up, and the turbo check below still runs.
5. The measures above: turbo twice with CI's numbers, once without; then `pnpm format`, `pnpm lint`, and
   `nice -n 15 pnpm exec turbo run test typecheck --affected`. About an hour of machine time, since one full run took
   over 10 minutes under CI's numbers.

## Records

No new domain word, so no glossary entry. No decision: each change is how a test does what its law already says.
The box's limits are an environment setting (Open questions, 2), not a decision. Its why sits beside CI's rule in
`config.mjs`.

## What this plan cannot tell us

- p25's time under turbo with CI's numbers: my run hit its 10-minute background limit before `@kampus/fabrika`
  ran. Its time alone is 16 s, so at 1.3 times it should be about 21 s, but that is not measured.
- Whether B4's other lane will touch B4's lines. No open pull request touches `kalfa/ledger` now. The `fabrikalfa`
  ledger branches I found are old, and their diffs say nothing about B4.
- Whether the box's two variables also fix the secrets laws at 37 to 45 s (Findings 2). Under CI's numbers they ran
  5.5 to 7.8 s, so I expect so.
- The times after each change come from a scratch copy on a box that varies about 10% between runs. The builder's
  numbers replace them.

## Open questions

1. B4's fix is in `kalfa/ledger/src/LedgerTest.ts`, B4's body only, not `MemoryLedger.test.ts`. OK to touch, or wait
   for the other ledger lane? Lean: touch it (80%), since no open pull request touches `kalfa/ledger`.
2. The cloud environment gets `TURBO_CONCURRENCY=2` and `VITEST_MAX_WORKERS=2`, as CI uses? It is the root cause
   (Findings 1), and the change needs the owner's yes in the environment prompt. Lean: yes (90%).
3. p25: no change here, with a libfabrika ticket for the runner's per-letter cost? Lean: yes (70%), see the top.
4. The transport schema waste (Findings 3) as its own ticket, not this pull request? Lean: own ticket (75%).

## Findings

1. **The cloud box runs up to 30 test workers on 4 cores.** Neither `TURBO_CONCURRENCY` nor `VITEST_MAX_WORKERS` is
   set in this session. So `turbo run test` runs up to 10 package test tasks (turbo's default), and each Vitest
   starts 3 workers (cores minus 1, `vitest/dist/chunks/index.6pLw0FLK.js:1646-1649`). Proof, 17 packages with
   `--force`: no limits gave load average 22.6, X13 red at 60.6 s and D30 at 25.1 s. CI's numbers gave each law 1.0
   to 1.3 times its time alone. CI's own rule is `turbo_test_concurrency * turbo_test_max_workers <= 4`
   (`.github/ci/config.mjs:61-63`). `AGENTS.md` says the laptop sets both and says nothing of a cloud box. Every
   recent CI run on main is green. The ticket's timeouts and 2702's red turbo runs were both on a cloud box.
2. **Other laws come close to 60 s on a box with no limits.** In `kalfa/secrets`: C1 44.9 s, X9 44.4 s, X6 39.3 s,
   X4 36.8 s, X2 23.1 s. Under CI's numbers they took 5.5 to 7.8 s. Finding 1's fix covers them. No law change
   is needed while the box keeps CI's numbers.
3. **`kalfa/transport` builds schemas again on every connection and frame (product).** `src/Hello.ts:82-94`
   `HelloValue`, `AnswerCase` and `AnswerValue` are built per call of `connect`, `accept` and `answer` (5 per
   connection). `src/internal/jsonRpc.ts:76,90` builds `Schema.fromJsonString(Schema.Unknown)`, and its parser, per
   frame. Each new schema is a new AST, so Effect's compile cache (`internal/schema/compilerRegistry.js:100`, keyed
   by AST) misses. Scratch, with each cached per inner schema and the JSON codecs made once: H1 9.8 -> 8.9 s, H4
   10.9 -> 8.3 s, H6 6.8 -> 4.9 s. Also `src/MemorySocket.ts:64` builds a `SocketWriteError` for each end of every
   pair, used or not: 4% of H1.
4. **libfabrika's runner costs about 1.4 ms of CPU per replayed letter (product, `next/`).** In p25's replay law:
   about 12 ledger transactions per body (59,920 for 5,000). `RecoveryStore` runs `CREATE TABLE IF NOT EXISTS
   process_recovery` on each call (10,600 times in 300 runs). The mailbox page read returned 140,000 rows over
   15,600 calls. `runner.open` takes about 0.8 ms per body. Files: `next/packages/libfabrika/src/ledger/internal/
   ledgerStore.ts`, `src/runtime/RecoveryStore.ts`, `src/ledger/NodeSqlite.ts`.
5. **The ticket's path for p25 is wrong.** It names `programs/fabrika`, which does not exist. The file is
   `next/apps/fabrika/src/exam/runner-contract-replay.test.ts`, in `next/`. Five laws there share the title prefix
   "p25:", and only "accepted replay" is slow (16 s). The others take 1.2 to 7.0 s alone.
