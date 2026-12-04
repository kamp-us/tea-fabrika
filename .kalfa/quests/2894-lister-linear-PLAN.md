# Plan: @kalfa/git's lister keeps its chunks without copying the list, and SECRET_PAIRS cuts at a whole character (ticket 2894)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2894, so the pull request says `Closes #2894`. Both faults
were named, not fixed, by https://github.com/kamp-us/tea-fabrika/pull/2882 (ticket 2847, plan
`.kalfa/quests/2847-git-stderr-linear-PLAN.md`, finding 1). Every path is checked against `origin/main` at `95317d5`.
Installed: effect 4.1.3, vitest 5.1.2. Every changed file is inside `kalfa/git`.

```ts
// The whole idea, a sketch. Today the lister copies its list on every stdout chunk: `[...so.chunks, chunk]` inside `Stream.scan`.
// After: Effect's own fold-while sink, with a step that adds the chunk to the one list it was started with.
const seen = yield* handle.stdout.pipe(Stream.run(firstEntries(entries)), Effect.mapError(unreadable));

// Today SECRET_PAIRS cuts a value's head at 12 UTF-16 units, which can split a four-byte character. After: 12 whole characters.
["(o) a user name whose tail is the password's head", [`${user}${head(password)}`, password]],
```

**No call under 80%.** The closest is where F35 lives (80%).

## The answer

- **The lister.** `lister` in `kalfa/git/src/internal/command.ts:230` folds stdout with `Stream.scan` and a step that
  spreads the list (`chunks: [...so.chunks, chunk]`). With `k` stdout chunks that copies `k(k+1)/2` references: quadratic
  in the chunk count. The fix is the shape `firstBytes` took in PR 2882 (F33): the fold's start is made fresh for each
  read, and the step pushes onto that one list. The fold runs as `Sink.reduceWhile`, Effect's own "fold until a
  condition", which stops pulling stdout once the list holds one entry too many, as `takeUntil` does today.
- **SECRET_PAIRS.** Two classes in `kalfa/git/src/Credential.test-support.ts:212-213` take `.slice(0, 12)` of a value.
  `.slice` counts UTF-16 units, so when a four-byte character sits at units 11 and 12, the head ends in a lone first
  half. `Credentials.ts:14` refuses a lone half, so `credentialFrom` throws and F24 fails on any seed that draws that.
  The fix: a `head(text)` helper that takes the first 12 whole characters (`Array.from(text).slice(0, 12).join("")`).
- **F32's workaround goes.** `ProcessFetch.credential.test.ts:415-416` swaps lone halves for U+FFFD before it builds the
  credential. Once SECRET_PAIRS draws no lone half, that line does nothing, and it would hide the fault if it came
  back. F35 holds the rule instead, so the line and its comment go.
- **New laws.** F35 (every SECRET_PAIRS value is well formed and each class still is what its label says, with a built
  class that puts a four-byte character at every place around the cut, so no seed decides it), F36 (the lister's step
  never makes a new list and counts NULs right), F37 (the lister through the stand-in, with stdout in many chunks cut
  anywhere, answers the list whole or the files limit at exactly one entry over).

## What I read, and what runs today

- `kalfa/git/src/internal/command.ts`: `Firsts` and `firstBytes` (lines 81-106) are PR 2882's fix: the fold's start is
  fresh per read, so the step pushes in place and returns `{ chunks: kept.chunks, size }`. `lister` (lines 214-253) forks
  the stderr read, then `Stream.scan(() => nothing, spread step)`, `Stream.takeUntil(nuls >= 2 * (entries + 1))`,
  `Stream.runLast`, and checks the same rule again for `TooMany`. `Read` (line 193) is its state; `nulsIn` counts NULs
  with `indexOf`, linear in the chunk.
- `kalfa/git/src/internal/command.test.ts`: F33, the "never copies" law for `firstBytes`. It folds with plain
  `Array.reduce` and checks each kept part sits on a given chunk's buffer. F36 takes that shape.
- Effect 4.1.3, `node_modules/effect/src/Sink.ts:1586`: `Sink.reduceWhile(initial, predicate, f)` calls `initial()` once
  per run, applies `f` to each element, and ends the pull as soon as `predicate(state)` is false. `Stream.run(sink)`
  (`Stream.ts:19297`) runs a stream into a sink and closes the stream when the sink is done. `Stream.scan` emits every
  state, so a mutable state there would hand the same list to each emitted value; a sink emits only its end.
- `kalfa/git/src/ProcessRepository.ts:1156`: the one caller of `lister`, for `diff-tree -r -z` in `diff` and the patch
  id. P14 and P16 in `ProcessRepository.diffs.test.ts` hold its answers (the list, and `TooMany` at one entry over) with
  stdout as one chunk.
- `kalfa/git/src/StandIn.test-support.ts:45-46`: a reply's `stderr` may be a list of chunks, `stdout` only one. The
  `chunks` helper (line 194) already takes a list for either; only the `Reply` type stops `stdout` from being one.
- `kalfa/git/src/Credential.test-support.ts`: `SECRET_PAIRS` (line 200) builds 18 classes from one drawn user name and
  password. Only the two `(o)` classes at lines 212-213 cut a value. `anyCredentialArb` (line 127) puts a run of 0 to 4
  code points drawn from the whole range after the first character, and `partArb` (`History.values.test-support.ts:128`)
  draws `😀` and `𝒳` among its wide characters, so a four-byte character can sit at unit 11.
- Who calls SECRET_PAIRS: F23 (`internal/credential.test.ts:170`) and F31 (`:384`) scrub text only and build no
  credential; F24 (`ProcessFetch.credential.test.ts:251`) and F32 (`:414`) build a `Credential` from each pair. F32 is
  why the U+FFFD swap exists: it hit the lone half.
- `Credentials.ts:14`: `Line` is `/^[^\r\n\0\p{Cs}]*$/u`. F16 (`Remote.test.ts:255`) holds that a lone surrogate is
  refused at every place.
- `tsconfig.base.json` targets ES2023, so `String.prototype.isWellFormed` has no type; F35 uses the `\p{Cs}` pattern,
  the same rule `Line` uses.
- Settled notes: `rg -il "surrogate|lister|quadratic|linear"` and `rg -il "fold.*copy|never cop|join once|chunk"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/git/GLOSSARY.md`. Hits:
  `effect-services-and-layers.md`, `effect-long-body-is-a-shelf.md`, decision 0020; none is about folds, chunk lists or
  surrogates. Decision 0015 (a state keeps a secret's name, never its value) is untouched. No note decides this.

## How others do it

- **Erlang/OTP** (recalled, `iolist_to_binary` and `os:cmd/2`'s `max_size`, https://www.erlang.org/doc/apps/kernel/os.html):
  output read from a port is gathered as a list of binaries and joined once; nothing is copied per chunk. In Erlang the
  list is built by prepending (O(1)) and reversed once; JavaScript's `push` onto a list made fresh for the read is the
  same cost. PR 2882 cited the same source for `firstBytes`.
- **Effect** (read, `Sink.ts:1586`): `Sink.reduceWhile` is the library's own fold that stops on a condition. It is the
  plain way to say "fold stdout until the list is full, then let go".
- **Elm**: a fold is an `update`: state in, state out, no effect inside. The step here is pure apart from the push onto a
  list no one else holds, which is the same rule `firstBytes` documents.
- **JavaScript strings** (recalled, ECMAScript `String.prototype.slice` counts code units; `Array.from(string)` and
  `for...of` walk code points): cutting by code points is the standard way to never split a pair.
  `Intl.Segmenter` would cut at whole graphemes, which is more than a credential's rule asks: a credential refuses only a
  lone surrogate, so a combining mark at the cut is fine.

## The shape

### The lister (`kalfa/git/src/internal/command.ts`)

```ts
// A sketch. What `diff-tree -z` has read so far: its chunks, kept as given and never copied, and how many NULs they hold.
/** @internal */
export interface Read {
  readonly chunks: Array<Uint8Array>;
  readonly nuls: number;
}

/** @internal The fold's step: the chunk joins the list the read was started with, and its NULs are counted. */
export const gather = (so: Read, chunk: Uint8Array): Read => {
  so.chunks.push(chunk);

  return { chunks: so.chunks, nuls: so.nuls + nulsIn(chunk) };
};

/** @internal Whether a read holds one entry more than `entries`: an entry ends with its second NUL. */
export const full =
  (entries: number) =>
  (so: Read): boolean =>
    so.nuls >= 2 * (entries + 1);

// stdout read until it is full, then let go: a fresh list for each read, so `gather` may push.
const firstEntries = (entries: number) =>
  Sink.reduceWhile(
    (): Read => ({ chunks: [], nuls: 0 }),
    (so: Read) => !full(entries)(so),
    gather,
  );

// In `lister`, in place of the scan, takeUntil, runLast and getOrElse:
const seen =
  yield *
  handle.stdout.pipe(
    Stream.run(firstEntries(entries)),
    Effect.mapError(unreadable),
  );

if (full(entries)(seen)) {
  return yield * new Repository.TooMany({ limit: "files", most: entries });
}
// ...stderr and the exit code as today...
return { code, stdout: joined(seen.chunks), stderr };
```

- `nothing`, `Option` and the `Option.getOrElse` go: a sink always answers a state.
- The stop rule is written once, in `full`, and read by both the sink and the `TooMany` check, so the two cannot drift.
- Work: `gather` costs `nulsIn(chunk)` plus one push; `joined` copies each byte once at the end. The read is linear in
  stdout's bytes plus its chunk count.

### The stand-in (`kalfa/git/src/StandIn.test-support.ts`)

```ts
readonly stdout?: string | Uint8Array | ReadonlyArray<string | Uint8Array>; // was string | Uint8Array
```

The doc line above `Reply` says "stdout and stderr may come in several chunks". `chunks` needs no change.

### SECRET_PAIRS (`kalfa/git/src/Credential.test-support.ts`)

```ts
/** The first twelve whole characters of a value, so a cut never leaves half of a pair, which no credential holds. */
const head = (text: string): string => Array.from(text).slice(0, 12).join("");

["(o) a user name whose tail is the password's head", [`${user}${head(password)}`, password]],
["(o) a password whose tail is the user name's head", [user, `${password}${head(user)}`]],
```

Every other class is unchanged. The labels stay, so `SECRET_CLASSES` and every law that checks it stay as they are.

### F32 (`kalfa/git/src/ProcessFetch.credential.test.ts:414-417`)

The loop reads `for (const [label, secrets] of SECRET_PAIRS(...))` and `const [user = "", password = ""] = secrets;`.
The comment at line 415 and the `replaceAll(/\p{Cs}/gu, "�")` line go. Nothing else in F32 changes.

## Two values traced

**The lister.** `entries` = 1, so `full` needs 4 NULs. Stdout is `A\0a\0B\0b\0` (two entries) as three chunks.

1. `Stream.run` calls `initial()`: `{ chunks: L, nuls: 0 }` with `L` a new empty list. `full(1)` is false, so it pulls.
2. Chunk `A\0a`: `gather` pushes it onto `L`, nuls 1. Not full.
3. Chunk `\0B\0`: pushed onto `L`, nuls 3. Not full.
4. Chunk `b\0`: pushed onto `L`, nuls 4. Full: the sink ends and stdout is let go.
5. `full(1)(seen)` is true: `TooMany { limit: "files", most: 1 }`.
6. With `entries` = 2 instead, `full` needs 6; the stream ends at nuls 4, `seen.chunks` is `L` holding the three given
   chunks, and `stdout` is `joined(L)`, the 8 bytes. Every state along the way had `chunks === L`.

**SECRET_PAIRS.** The password is `" pxxxxxxx-y😀z"` (11 characters before the emoji: the space, `p`, seven `x`, `-` and
`y`, then `😀` at units 11 and 12).

1. Today: `password.slice(0, 12)` ends with `\uD83D`, the emoji's first half. The `(o)` user name ends with a lone half.
   `credentialFrom` throws on `Line`.
2. After: `head(password)` is the first 12 characters: up to and including `😀`, 13 units. The user name ends with a
   whole character; `Line` accepts it; it is still a head of the password and shorter than it.

## Generators

- **(a) drawn credentials**: `anyCredentialArb` and `credentialArb`, with `smallArb` for the small pair, as F23 and F24 draw.
- **(b) a four-byte character at every place around the cut**: for each place `p` from 0 to 13, a user name and a
  password made of `p` one-byte characters, a drawn four-byte character, then a drawn tail from `anyCredentialArb`'s
  field, so at `p` = 11 a 12-unit cut lands between the halves. This is the class that seed luck decides today; here it
  is reached on every run.
- **(c) chunks with many NULs**: 1 to 60 fresh chunks of 0 to 40 bytes drawn from `0x00`, `0x41` and `0xFF`, empty
  chunks included, so a chunk holds no, one or many NULs.
- **(d) entry caps**: 0, the count of whole entries in the bytes, one less, one more, and a drawn one.
- **(e) a `diff-tree -z` list in byte chunks**: 0 to 40 entries of `<meta>\0<path>\0`, the path drawn with `wideArb`, its
  bytes cut at 1 to 63 drawn places (inside a character and next to a NUL too; two places at one byte give an empty
  chunk), sent as the stand-in's stdout list.

## Laws

| Law | Kind | File                          | Claim                                                                                                                                                                                                                                                                                                                                                                                          | Inputs                          | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                |
| --- | ---- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F35 | test | `internal/credential.test.ts` | Every value of every class of `SECRET_PAIRS` holds no lone surrogate (`/\p{Cs}/u`, the rule `Credentials.Line` uses), so a credential can hold it; and each `(o)` class still is what its label says: the first value ends with a non-empty head of the other value, shorter than it. Every class is reached. Each check is a yes or no with the label as its message, so no value is printed. | (a), (b); 200 runs, seed 119120 | (b) today's `.slice(0, 12)`: a lone first half at `p` = 11; (b) cut 12 bytes of UTF-8 and decode: U+FFFD in place of the half, so the tail is no longer a head of the password; (a) `Array.from(text).slice(0, 12)` without `join`, or the whole value as the head: not shorter than it |
| F36 | test | `internal/command.test.ts`    | `gather`, folded over any chunks from a fresh `Read`, keeps the very list it started with after every step (`next.chunks === start.chunks`), whose items are the given chunks themselves, in order; `nuls` equals the NUL bytes in them; `full(entries)` is true exactly when `nuls >= 2 * (entries + 1)`.                                                                                     | (c), (d); 200 runs, seed 119120 | today's step (`[...so.chunks, chunk]`): a new list each step; push `chunk.slice()`: an item is a copy; count a chunk with any NUL as one; `full` with `>`: false at exactly one entry over                                                                                              |
| F37 | test | `internal/command.test.ts`    | `lister` on the stand-in, with stdout as a list of byte chunks cut anywhere: for `n` entries and a cap `c`, it answers `TooMany { limit: "files", most: c }` when `n > c`, and otherwise exit code, stderr and stdout equal to all the bytes, joined.                                                                                                                                          | (d), (e); 100 runs, seed 119120 | stop at `2 * entries` NULs: `n` = `c` answers `TooMany`; keep only the last chunk: stdout short; check `TooMany` with a rule of its own written `nuls > 2 * entries + 2`: `n` = `c + 1` answers a list                                                                                  |

Red on main: F35 by the built class (b), the very fault. F36 by a missing export (`gather`, `full`), and by the identity
check under today's step written as `gather`. F37 is green on main by design (today's answers are right, only the
copying is wrong), like F32 in PR 2882; it holds the wiring and the new sink, and the commit says so.

Why F36 holds "linear" without a clock: the only cost in the step beyond `nulsIn` is what it does to the list. If the
list is the same list after every step, the step never copies it, so a read is one push per chunk plus one join. A
timed law would be flaky at any size a test can afford (PR 2882's plan measured why).

What no law here can see: that `lister` uses `gather`. A plant that writes the spread step inline in `lister` keeps F36
green and F37 green. The plan closes that by shape: `lister` has no step of its own; `firstEntries` is built from
`gather` and `full`, which F36 holds. A lint rule for "no spread of an accumulator" would be a custom rule for one line,
which decision 0100 says not to add while a law holds the rule. The review checks it.

No law needs a real process; no host-only law.

## Files

| File                                            | Change                                                                                                                                                             | Product lines expected        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `kalfa/git/src/internal/command.ts`             | `Read` exported with a mutable list; `gather`, `full`, `firstEntries`; `lister` runs the sink and checks `full`; `Option` import and `nothing` go; `Sink` imported | +22, -14                      |
| `kalfa/git/src/Credential.test-support.ts`      | `head`; the two `(o)` classes use it                                                                                                                               | 0 (+4, -2 test-support lines) |
| `kalfa/git/src/StandIn.test-support.ts`         | `Reply.stdout` takes a list of chunks; its doc line                                                                                                                | 0 (+2, -2 test-support lines) |
| `kalfa/git/src/ProcessFetch.credential.test.ts` | F32's U+FFFD swap and its comment go                                                                                                                               | 0 (-3 test lines)             |
| `kalfa/git/src/internal/credential.test.ts`     | F35                                                                                                                                                                | 0 (about 60 test lines)       |
| `kalfa/git/src/internal/command.test.ts`        | F36, F37; its header names ticket 2894 too                                                                                                                         | 0 (about 130 test lines)      |

No README or glossary change: `gather`, `full` and `Read` are internal, and no word a caller of `@kalfa/git` sees changes.

## Size

1. **Laws first, one commit**: F35, F36, F37 and the stand-in's `stdout` type. F35 red on main by (b); F36 red by a
   missing export; F37 green on main, said in the commit. About 1 agent hour.
2. **The build, one commit**: `head` in SECRET_PAIRS, F32's swap gone, the lister's sink. F23, F24, F30 to F37 and P14,
   P16 green. About 0.5 agent hours.

Both land whole in one pull request. Checks: `pnpm format`; `pnpm lint` (runs `lint:dead`: `gather` and `full` are used by
`lister`, so neither is dead); `nice -n 15 pnpm exec vitest run kalfa/git/src/internal/command.test.ts
kalfa/git/src/internal/credential.test.ts kalfa/git/src/ProcessFetch.credential.test.ts
kalfa/git/src/ProcessRepository.diffs.test.ts`; `nice -n 15 pnpm exec turbo run test typecheck --affected`; `pnpm check`.

## Calls taken

- **`Sink.reduceWhile`, not `scan` with an in-place step (85%).** `scan` emits each state, so an in-place list would be
  shared by every emitted value, a trap for anyone who later reads more than the last one. The sink emits only its end,
  is Effect's own fold-until, and drops `runLast`, `Option` and the fallback state. Cost: `lister` changes shape, not
  only its step.
- **`full` is one function read twice (90%).** Today the stop rule is written twice (`takeUntil` and the `TooMany` `if`).
  One rule cannot disagree with itself.
- **`gather` keeps whole chunks, not `subarray`s (95%).** The lister keeps every byte up to the stop; it has no byte cap.
- **A head is 12 code points, not 12 units backed off a half (90%).** `Array.from` is the plain way to cut at whole
  characters. Backing off one unit is also right but is one more rule to read. Graphemes (`Intl.Segmenter`) would ask more than a credential's rule does.
- **F32's U+FFFD line goes (95%).** It does nothing once SECRET_PAIRS is well formed, and if the fault came back it would
  hide it in F32 while F24 failed by luck. F35 holds the rule on every run.
- **F35 lives in `internal/credential.test.ts`, beside F23 (80%).** F23 is the first law that walks every SECRET_PAIRS
  class. A file of its own for one test-support law would be a new kind of file here (`*.test-support.test.ts` exists
  nowhere in `kalfa/git`).
- **F36 and F37 live in `internal/command.test.ts`, beside F33 (90%).** Same file, same shape, the file is 70 lines.
- **F37 tests `lister` on the stand-in directly, not through `diff` (80%).** `diff` runs four commands before and after
  the list, and P16 already holds that order. Driving `lister` alone keeps the law about chunks and caps. The stand-in's
  `stdout` gets the list type either way.
- **Is this a setting?** No. The files limit is already `limits.files`; nothing new is tunable.

## Records

- No glossary entry: no new word a caller sees.
- No ADR: easy to reverse, and held by F35 to F37.
- No pattern doc: `firstBytes` and `gather` are two folds of one shape in one file. A third would earn a pattern
  ("a stream read keeps its chunks and joins once").

## What this plan cannot tell us

- How often a seed hits the lone half today. The proof that it happens is F32's swap, which PR 2882 added after a draw
  hit it; Effect's integer arbitraries lean to small values, so the four-byte draws are rarer than the range suggests.
  F35's class (b) makes the rate not matter.
- That `lister` uses `gather` (above): held by shape and review, not by a law.
- Real git's stdout chunk sizes. The stand-in gives the chunks the law draws.

## Open questions

None for the owner.

## Findings

1. **F24's leak check cuts at 12 units too.** `kalfa/git/src/ProcessFetch.credential.test.ts` (in F24, the check "no first
   or last part of a value is left") uses `secret.slice(0, 12)` and `secret.slice(-12)` as substrings to look for. Those
   can end or start on half of a pair. It builds no credential, so it never throws; at worst the substring check matches
   a different four-byte character that shares the half, after 11 units of the value already leaked. Not a real gap;
   `head` could be reused there if anyone touches the line.
2. **A credential law compares against a string holding the password**
   (`internal/credential.test.ts:164-166`, `toBe(\`...password=${password}\n\`)`): on a failure, vitest prints both
   sides, so a drawn password would be printed. Drawn values are test text, not real secrets, so this is not a leak; it
   breaks the house habit of yes/no checks that F32 and F35 follow.
