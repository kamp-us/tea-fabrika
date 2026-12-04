
Plancheck-Version: 3

# Plan: Records' B6 says which plant turns it red, and a new B7 is the real-process law the error listeners can fail (ticket 2388)

This is kalfa package work in `kalfa/records`, not `next/` and not today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2388. It has no comments. It was found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2387, whose plan is `.kalfa/quests/kalfa-records-bin-flush-PLAN.md`.

```ts
// The whole idea, a sketch. Only test files change; no product line moves.

// B6 keeps its scenario (`check runbook | head -n 1`, code 1, no stack). Its comment changes:
//   - its plant is "end 2 when one of the teardown's own writes fails", not "drop the error listeners";
//   - dropping the listeners cannot turn it red, and the comment says why (Node's console guards its own write).
//
// B7 is new: a clean `check` (code 0, nothing printed) whose reader is gone before the bin starts.
// The only write that meets the closed pipe is the teardown's own empty write, and at code 0 `runMain`
// does not exit in its callback, so Node's `EPIPE` event comes. With the listeners dropped, it is red on macOS.
for (const stream of ["stdout", "stderr"] as const) {
  it.effect(`B7 scenario: a clean check whose reader of ${stream} left before the bin started ends 0 and prints nothing`, () =>
    Effect.gen(function* () {
      const folder = yield* makeRepo(CLEAN_REPO);
      const run = yield* goneReader(folder, ["check"], stream);

      expect(run.kept).not.toMatch(STACK);
      expect(run.kept).not.toMatch(ABSOLUTE);
      expect(run.kept).toBe("");
      expect(run.code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
}
```

## Calls under 80%, read these first

- **On Linux, B6 turns red for its new plant (75%).** I saw it red on macOS (see "What I ran"). On Linux the 3 MB
  console write fails first and the teardown's empty write waits behind a stream that has failed, so its callback
  should get an error too. I could not run Linux here. The lead's plant proof run settles it (see "Validation"). If
  it stays green there, the B6 comment says "red on macOS, green on Linux" for that plant, as B4's comment already
  does for its own.

## What the ticket says, and what I found

The ticket is right that B6 stays green with both `error` listeners removed. Its reason is half right.

- **The ticket's reason:** "the exit in the write callback comes before Node's EPIPE event." That is true for a run
  that ends 1. When the teardown's own write fails, its callback runs `onExit(1)`, and `process.exit` runs before the
  `error` event that Node queues next.
- **The reason that holds at every code:** Node's own `console` guards its own writes. When `console.log` writes to
  a pipe whose reader has gone, Node's console adds a do-nothing `error` listener for that write. The `EPIPE` lands
  there, never on ours, and the stream is then destroyed. A later write to a destroyed stream gets its error in its
  callback and emits no event. Effect's `Console` is `globalThis.console` (`effect` 4.1.3, `dist/Console.js` and
  `dist/internal/effect.js:3079`), and `NodeServices.layer` does not replace it, so every finding goes out through
  Node's console. I recalled Node's console code (`lib/internal/console/constructor.js`) and did not fetch it; the
  runs below show the behavior.
- **So the listeners matter on a real process only when the teardown's own empty write is the first write to meet
  the closed pipe, and the code is 0.** That is a clean run whose reader has already gone. B7 builds exactly that.
- **On Linux even that stays green, I expect (80%).** Linux returns at once from a zero-length write to a pipe,
  before it checks for a reader ("Null write succeeds" in `fs/pipe.c`, recalled, not fetched). On macOS the same
  write fails with `EPIPE`, as the runs below show. So no plant of the listeners can turn any real-process law red on
  CI, which is Linux. B3's plant (e) in `kalfa/records/src/Teardown.test.ts` is the check that guards them on every
  pull request, as the ticket says.

### What I ran

Scratch runs on this Mac (Node 26.13.0, the repo's pinned version), in temp git repos outside the repo, with
`kalfa/records/src/bin.ts` as it is on main. No test file ran. "Listeners dropped" means a `--import` preload that
skips the two `on("error", ...)` calls made from `Teardown.ts` and keeps every other listener: the plant, without an
edit to the product file. "End 2" means a preload that makes the teardown's own write callbacks call
`process.exit(2)` when they get an error.

| Scenario | As built | Listeners dropped | End 2 |
|---|---|---|---|
| B6 today: 20,000 dangling links, `check runbook \| head -n 1` | code 1, empty standard error (2 of 2 runs) | code 1, empty standard error (2 of 2): green, as the ticket says | code 2 (3 of 3): red |
| 2,000 long `AGENTS.md` files, `check \| head -n 1` (255 KB of advice, code 0) | code 0, empty | code 0, empty (2 of 2): green at code 0 too, so the exit is not the reason | not run |
| B7 (s): clean `check`, reader of standard output gone before the start | code 0, empty standard error (3 of 3) | code 1 and a 1,419-byte `Unhandled 'error' event` stack with `file://` paths of this machine (3 of 3): red | code 2 (1 of 1): red |
| B7 (t): clean `check`, reader of standard error gone before the start | code 0, empty standard output (3 of 3) | code 1 (3 of 3): red | not run |

The ticket's Linux proof run is https://github.com/kamp-us/tea-fabrika/actions/runs/46130757602.

## How others do it

- **Node.** A program that prints to a pipe ignores `EPIPE` with a listener on `process.stdout`; the
  `epipebomb` package on npm does only that. Node's own `console` does it per write, as above. Recalled, not fetched.
- **Python.** The `signal` module's "Note on SIGPIPE" says a program piped to `head` should catch `BrokenPipeError`
  and point standard output at `os.devnull` before it exits. Recalled, not fetched.
- **Erlang/OTP and Elm.** Elm has no process streams. An Erlang port that loses its reader sends the owner an exit
  message, and nothing is thrown at the writer. Neither says more here.
- **Testing.** A law whose plant stays green is what mutation testing calls a surviving mutant: the check does not
  see the change. StrykerJS, which `.agents/skills/mutation/` runs, reports it the same way. The known fix is to find
  the input that reaches the code (B7), and to say plainly where none exists (Linux).

## The shape

`kalfa/records/src/bin.test-support.ts` gets one helper. A sketch; the tests step may pick other local names.

```ts
/** Which standard stream's reader has gone before the bin starts. */
type Side = "stdout" | "stderr";

// The reader closes its end of the pipe at once and then leaves a file; the writer side waits for that file, so no read end
// is open when the bin starts. The bin's exit code goes to a file, and the other stream goes to another.
const GONE = {
  stdout: '{ while [ ! -e "$GONE" ]; do sleep 0.05; done; "$@" 2>"$KEPT"; echo $? >"$CODE"; } | { exec 0<&-; : >"$GONE"; }',
  stderr: '{ while [ ! -e "$GONE" ]; do sleep 0.05; done; "$@" 2>&1 >"$KEPT"; echo $? >"$CODE"; } | { exec 0<&-; : >"$GONE"; }',
} as const;

/** Runs `node bin.ts <args>` where the reader of `side` has gone before the bin writes anything. */
export declare const goneReader: (
  folder: string,
  args: ReadonlyArray<string>,
  side: Side,
) => Effect.Effect<Closed, PlatformError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope>;
```

- `goneReader` and `closedPipe` share one body: a temp notes folder, `sh -c <script>`, then the code and the kept
  stream read back. The tests step moves `closedPipe`'s body into one local function both call, so the shell line is
  the only difference.
- `Closed.kept` today says "What the bin wrote to standard error". It becomes "what the bin wrote to the stream whose
  reader stayed", since for the (t) row it is standard output.
- B7's repo is B5's clean repo (`AGENTS.md` with one line, a runbook README with a `summary`). The tests step lifts
  it into one constant both laws use.
- The error type in the sketch is whatever `closedPipe` has today; the tests step does not write it by hand.

The comments, as a sketch of their words:

```ts
// B6. A reader that closes early, as in `records check runbook | head -n 1`, is the reader's business: the run's own exit
// code stands, and standard error holds no stack. Plant: end 2 when one of the teardown's own writes fails (`Teardown.ts`,
// the write callbacks): the code is 2, red on macOS. Dropping the `error` listeners is no plant here, on Linux or on macOS:
// Node's console adds a listener of its own for each write it makes, so the `EPIPE` of a finding's write never reaches
// ours, and the stream it destroys raises no second event. B7 is the real-process law the listeners can fail, on macOS
// only; B3's plant (e) in Teardown.test.ts is the one that guards them on every pull request.

// B7. A clean run whose reader had gone before it started: the only write that meets the closed pipe is the teardown's own
// empty one, and at code 0 `runMain` does not exit in its callback, so Node's `EPIPE` event comes. Plants: drop the `error`
// listeners in `Teardown.ts`: on macOS the standard output row ends 1 with a stack on standard error, and the standard error
// row ends 1; drop standard error's only: that row ends 1. On Linux a zero-length write to a closed pipe succeeds, so no
// plant of the listeners turns B7 red there, and CI is Linux.
```

The words after "on Linux" in both comments come from the lead's plant proof run (see "Validation"). The words "on
macOS" come from "What I ran" above, until a run of this file on a Mac replaces them ("Size", 2).

## One value traced

B7's standard output row, on macOS, with the listeners dropped:

1. The shell starts `{ wait for GONE; node bin.ts check 2>KEPT; echo $? >CODE; } | { exec 0<&-; : >GONE; }`.
2. The right side closes its standard input, the only read end of the pipe, then writes `GONE`.
3. The left side sees `GONE` and starts the bin. Its standard output is a pipe with no reader.
4. `check` reads `AGENTS.md` (one line) and the runbook README, finds nothing, prints nothing and succeeds. The bin
   turns that into `0`.
5. `runMain` calls the teardown. The code is 0. `process.stdout.write("", cb)` meets the closed pipe: on macOS the
   write fails with `EPIPE` at once. Node runs `cb` with the error, and `cb` writes `""` to standard error (a file).
6. That callback runs `onExit(0)`. `runMain` does not call `process.exit` for 0, so the process goes on.
7. Node emits `error` on standard output. As built, the teardown's listener reads `EPIPE` and does nothing: the
   process ends 0 and `KEPT` is empty. With the listeners dropped, nothing listens: Node prints the stack to standard
   error, with the `file://` path of `Teardown.ts`, and ends 1. `STACK`, `ABSOLUTE`, `toBe("")` and `toBe(0)` are each
   red.

The same row on Linux: step 5's write of zero bytes succeeds, so no `error` comes, and both builds end 0.

## Generators

B7 runs one row for each stream whose reader has gone. Each row reaches the listener of one stream:

- (s) the reader of standard output has gone before the bin starts. It reaches the listener on `process.stdout`.
- (t) the reader of standard error has gone before the bin starts. It reaches the listener on `process.stderr`.

## Laws

B6 and B7 are in `kalfa/records/src/bin.integration.test.ts`. They start the real bin, so the laptop refuses the
file by name and only main's full run, or a proof run the lead starts, runs it, on Linux. Why no stand-in will do:
what B7 proves is that Node's real stream on a real closed pipe raises the event B3's stand-in raises, and that
`runMain`'s real code-0 path leaves room for it. B3 is that stand-in, and it runs on every pull request.

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| B6, `check runbook \| head -n 1` on 20,000 dangling links keeps code 1, and standard error holds no stack and no absolute path. Scenario unchanged; only its comment changes | test | scenario: the 20,000-link repo, a reader that closes after one line | end 2 when one of the teardown's own writes fails: code 2, red on macOS (seen), on Linux by the proof run. Not a plant: dropping the `error` listeners, green on both (seen on macOS, and run 46130757602 on Linux) | kalfa/records/src/bin.integration.test.ts |
| B7, a clean `check` whose reader has gone before the bin starts ends 0, with nothing on the stream that stayed (no stack, no absolute path) | test | scenario: B5's clean repo, one row each for (s) and (t) | (s) drop the listener on standard output: that row ends 1 with a stack, red on macOS; (t) drop the listener on standard error: that row ends 1, red on macOS. End 2 when a teardown write fails: the (s) row ends 2, red on macOS. On Linux none of these is red (expected; the proof run shows it) | kalfa/records/src/bin.integration.test.ts |

The id B7 is new in `kalfa/records`, which uses B1 to B6, L6, L7 and R11 today; `node oxlint-plugins/law-ids.ts` runs
in `pnpm lint`. No other open pull request touches `kalfa/records`, the brief says.

B3 in `kalfa/records/src/Teardown.test.ts` does not change. Its plant (e) of the flush plan (listen on standard output
only) stays red on every pull request, and only its file's header comment changes to say it is the law that guards
the listeners there.

**Host-only:** none. B6 and B7 start a process and `git`, and run in CI. Their macOS red is what CI cannot show: a run
of this file on the owner's Mac with the listeners dropped waits for his yes, so it is a later part ("Size", 2).

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| kalfa/records/src/bin.integration.test.ts | tests | tests | B6's comment rewritten as in "The shape"; new B7, two rows; the file's header says B4 to B7; B5's clean repo lifted into one constant B5 and B7 share |
| kalfa/records/src/bin.test-support.ts | tests | tests | new `goneReader`; `closedPipe` and `goneReader` share one body; `Closed.kept`'s comment and the file header name the new helper |
| kalfa/records/src/Teardown.test.ts | tests | tests | header comment only: "B4 to B6" becomes "B4 to B7", and one line says B3's plant (e) is the check that guards the listeners on every pull request, since no real-process law can on Linux |
| kalfa/records/src/Teardown.ts kalfa/records/src/bin.ts | tests | tests | no change: read, and planted only by a preload in a scratch run |
| .kalfa/quests/kalfa-records-bin-flush-PLAN.md | tests | tests | no change: it is signed, and its signature covers its body. Its B6 row's plant was wrong; this plan is the record of that ("Records") |
| kalfa/records/GLOSSARY.md | tests | tests | no change: no new domain word ("New names") |
| kalfa/cli/src/bin.integration.test.ts kalfa/cli/src/bin.test-support.ts | tests | tests | no change: read as the model for `goneReader`, and named in "Findings", 2 |
| .github/workflows/host.yaml .github/ci/workflow-lint/host.ts | tests | tests | no change: named in "Calls taken", 5 and "Findings", 1 |
| oxlint-plugins/law-ids.ts | tests | tests | no change: run by `pnpm lint` |

## Existing tools

- kalfa/records/src/bin.test-support.ts, the new `goneReader`: searched `kalfa/` for `closedPipe`, `head -n 1`,
  `exec 0<&-` and `GONE`. Records' `closedPipe` and `kalfa/cli/src/bin.test-support.ts`'s `closedPipe` (which takes
  the closed stream, as `goneReader` does) both close the reader after one line, while the bin is writing. Neither
  closes it before the bin starts, which is the only case that reaches the listeners. `goneReader` reuses
  `closedPipe`'s body and differs only in its shell line. `@kampus/vitest` has no pipe helper.
- The by-hand plant (a `--import` preload): only in this plan's scratch runs, not in the repo.

## Calls taken

1. **Make the claim hold with a new law, rather than only delete it (85%).** The brief prefers that, and it can be
   done: B7 is red on macOS for the listener plant, 3 of 3 runs, for each stream. It is also the real case the
   listeners exist for: a clean run whose reader is gone, where without them the bin prints a stack with this
   machine's paths. The cost is about 40 test lines and no product line. What it cannot do is turn red on CI, and the
   comments say so. The comment-only fix the ticket asks for is in this plan too.
2. **B6 keeps its scenario and gets a true plant (80%).** Its scenario is the common case (`| head`) and guards the
   code and an empty standard error. "End 2 when a teardown write fails" is a real wrong rule that turns it red, seen
   on macOS. B2 on the stand-in also catches that rule, so B6 is the real-process twin, not the only guard.
3. **B7 is a new id, not a second B6 row (80%).** Its setup, its exit code and its plant differ from B6's, and
   `law-ids.ts` treats an id as one law.
4. **The reader leaves a file and the writer waits for it, in place of a sleep (85%).** The pipe has no read end
   when the bin starts, every time, so B7 has no timing in it. A one-second sleep would almost always work, which is
   not the same.
5. **No macOS suite in CI in this pull request (80%).** `.github/workflows/host.yaml` has fixed suites on
   `macos-15`, and one more would let CI show B7 red. That is three CI files (`host.yaml`, its lint
   `.github/ci/workflow-lint/host.ts`, and that lint's test) for a bin that ticket
   https://github.com/kamp-us/tea-fabrika/issues/2277 deletes. It goes under "Findings".

**Is this a setting?** No. The poll of 0.05 seconds and the repo files describe the test, not the product.

## Validation

- Tests step: `pnpm format`, then `pnpm lint` (which runs `law-ids.ts`). The laptop refuses
  `bin.integration.test.ts`, so the tests step runs no vitest on it. It may repeat "What I ran" by hand, the same
  shell lines and preloads in its own scratch folder, to check the new helper's shell line.
- The lead, before review: one proof run in CI that names `kalfa/records/src/bin.integration.test.ts` on the branch,
  green as built. Then one plant proof run from a scratch branch with both listeners deleted and the teardown's
  callbacks made to end 2 on an error, as run 46130757602 was made. Expected on Linux: B6 red (code 2), B7 green.
  The comments' Linux words follow what it shows; if B6 stays green, the call under 80% at the top was wrong, and
  B6's comment says its plant is red on macOS only.
- `pnpm typecheck` once at the end, by the lead. No product file changes, so no build step is expected.

## Size

1. One pull request: 0 product lines, about 60 test lines over three test files (B7 about 25, `goneReader` and the
   shared body about 25, comments about 10). It lands whole: B7 is green as built, and the comments change with it.
2. Later, waiting for the owner's yes: run `bin.integration.test.ts` once on his Mac with the listeners deleted and
   then put back, to show B7 red and then green in vitest, not only in a scratch run. 0 lines.

About 1 agent hour across tests and review, 80% sure. Basis: about $7 a step for small test work copied from a shape
that exists, as in `.kalfa/quests/kalfa-records-bin-flush-PLAN.md`: tests, review, and one likely send-back on the
comment words after the plant proof run.

Estimate: 3 steps, $21

## New names

None in a glossary. `goneReader` and `Side` are code-local test names. Reader, pipe and `EPIPE` are Node's and the
industry's words.

## Records

- The correction lives in the two comments, where the next reader of B6 looks. The approved flush plan is not edited.
- The lead posts on https://github.com/kamp-us/tea-fabrika/issues/2388, when the pull request opens: "Dropping the
  error listeners cannot turn B6 red on any OS: Node's console guards its own writes. B7 is a clean run whose reader
  had gone, the one real case the listeners catch; it is red on macOS without them and green on Linux, where a
  zero-length write to a closed pipe succeeds. B3's plant (e) guards the listeners on every pull request."

## What fact is lost if it is not recorded now

That Node's console guards its own writes against a closed reader, so a law that pipes a bin's console output to
`head` can never see a missing `error` listener. The next bin's law (ticket 2277's move, or a new package's) would
copy B6's claim again. And that only a code-0 run whose first failed write is a raw `write` reaches the listener.

## What this cannot tell us

- Whether Linux really lets a zero-length pipe write succeed for Node. If it does not, B7 is red on CI for the
  listener plant, which is only better, and the comments change to say so. The plant proof run settles it.
- Whether B6's new plant is red on Linux (the call under 80% at the top).
- Whether B7 is red on macOS inside vitest, not only in a scratch run. The child process, the shell line and the
  Node binary are the same, so I expect so (85%), but no Mac run of the file was made. "Size", 2 settles it.
- My account of Node's console comes from memory and from runs, not from reading Node's source.
- Windows: no law runs there.

## Open questions

None.

Each call above picks how the tests do what the ticket and the brief already say. The Mac run in "Size", 2
waits for the owner's yes by the standing rule, so it is a later part, not a question.

## Findings

1. **No CI run can show any real-process law of a bin's `error` listeners red, because CI is Linux.** Proof: "What I
   ran" above, and run 46130757602. `.github/workflows/host.yaml` already runs fixed suites on `macos-15`
   (`config-watch` is a kalfa package's). A `records-pipe` suite there would show B4 (the drain, which also needs
   macOS) and B7 red in CI. It is worth a ticket only if ticket 2277 moves `Teardown.ts` into `kalfa/cli` rather than
   deleting it, since the CLI's bin has the same listeners.
2. **K22 in `kalfa/cli/src/bin.integration.test.ts` makes a listener plant claim of the same family.** Its comment says
   that with no listener "the `--help` and `flood` rows end 1 with a stack". The `--help` row ends 0, B7's shape, so it
   may hold; whether the CLI writes through Node's console or straight to the stream decides it. I did not check it.
   One plant proof run of K22 on Linux and macOS would say.
