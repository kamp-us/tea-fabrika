# Plan: @kalfa/git scrubs a fetch's stderr as it streams, so the read stays linear and holds near the limit (ticket 2847)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2847, so the pull request says `Closes #2847`. It came
from finding 1 of the review of https://github.com/kamp-us/tea-fabrika/pull/2819
(https://github.com/kamp-us/tea-fabrika/pull/2819#issuecomment-7277442717). Every path is checked against `origin/main`
at `f836af6`. Installed: effect 4.1.3 (patched), vitest 5.1.2, Node 26. Every changed file is inside `kalfa/git`.

```ts
// The whole idea, a sketch. Today: read up to `reach` raw bytes (209 MB for a 2000-character password at a 1 MiB limit),
// copying everything kept on each chunk, then scrub, then cut. After: decode and scrub as stderr arrives, keep only the
// scrubbed text up to the limit plus an undecided tail shorter than the longest value, and drain the rest unkept.
const read: Keep = Option.match(secret, {
  onNone: () => firstText(limits.bytes),
  onSome: (each) => scrubbed(each.values, limits.bytes),
});
const moved = yield* disk.transfer(fresh, fd3, read)([...]); // moved.stderr is already scrubbed and cut
```

**No call under 80%.** The two closest are below under "Calls taken": where `scrub` lives if the dead-code lint names it
(75%), and whether to unify the plain path into the scrubber (80%, no).

## The answer

- The lead's reading holds, and it is the plan: "keeps at most the limit plus the longest value" is memory held while
  streaming, not raw bytes read. A raw-bytes read cannot hold F24: scrubbing shrinks a value of `L` bytes to the ten of
  `<redacted>`, so a stderr made only of values needs about `ceil(L / 10)` times the limit of raw text before the scrubbed
  text reaches the limit. That is why `reach` multiplies today, and why it reads 209 MB.
- The scrub becomes a pure fold (the Elm `update` shape): a `_tag` state, a `step` per decoded text chunk, an `end`. It
  uses the same cover rule as today's `scrub`, decided one start at a time: a start is decided once the longest value's
  length of text from it has come in. The state holds the scrubbed text (under `most` bytes) and the undecided tail
  (under the longest value's length). Once the scrubbed text reaches `most` bytes, the state is `Full` and every later
  chunk is drained unkept.
- `reach` goes away, and so does the second `scrub` in `ProcessRepository.ts`. `exec` takes how to keep stderr as an
  argument (`Keep`), so `command.ts` knows nothing of credentials.
- `firstBytes` keeps the chunks it is given (a `subarray` of the last one) and joins them once, so no path recopies.
- New laws: F31 (the fold, chunked any way, equals the model, and its held size stays bounded after every step), F32
  (the wiring: many byte chunks cut mid-character, and a 16 MiB stderr of a 2000-character password), F33 (`firstBytes`
  keeps the very chunks it was given, never a copy). F23, F24, F30 keep their claims as they are.

## What I read, and what runs today

- `kalfa/git/src/internal/credential.ts`: `reach` (line 69) is `most * max(1, ceil(longest / 10)) + longest`, in UTF-8
  bytes. `scrub` (line 94) finds every occurrence of every non-empty value with `indexOf`, sorts by start then longest
  first, and walks them as a cover: an occurrence is taken when it ends past what is covered, and writes `<redacted>`
  once. It works on UTF-16 positions, then cuts with `fit`.
- `kalfa/git/src/internal/command.ts`: `firstBytes` (line 70) builds a new `Uint8Array` of `kept + added` on every chunk,
  so the fold copies O(n²) bytes. `firstText` (line 84) folds to `most + PAST_THE_CUT` bytes, decodes once with
  `readText` (BOM kept), then `fit`s. `exec` (line 120) reads stdout, `firstText(stderr, most)` and the exit code
  together (F29). `lister` (line 178) uses `firstText` for its stderr too.
- `kalfa/git/src/ProcessRepository.ts:946-975`: with a credential, the transfer gets `reach(limits.bytes, values)` as
  its `most`, and on a non-zero exit scrubs `moved.stderr` and cuts it to `limits.bytes`. Line 1191: `transfer` is
  `exec(...)(most, fd3)` with `GIT_ASKPASS` empty.
- `kalfa/git/src/internal/bytes.ts`: `joined` (join once), `PAST_THE_CUT` (3), `readText`, `fit`, and `latin1` from
  https://github.com/kamp-us/tea-fabrika/pull/2869. `fit` looks only at bytes `0..most` of the text, so it gives the
  same answer for any prefix of the text that is at least `most` bytes long (used below).
- Laws: F23 and F30 in `internal/credential.test.ts` hold `scrub` against `redactedModel` and `cutBytes` in
  `Credential.test-support.ts` at every cut. F24 in `ProcessFetch.credential.test.ts:229` holds the wiring: values at
  every depth past the limit, one across the limit, two byte chunks cut anywhere, and a worst case of 40-byte values
  that tests `reach`'s `+ longest`. F25 holds that no value leaks anywhere; F29 that stdout and stderr are read together.
- The stand-in spawner (`StandIn.test-support.ts:193`) gives stderr as any list of `string | Uint8Array` chunks, so a law
  can hand 16 MiB as 256 references to one 64 KB block at almost no memory cost.
- Effect 4.1.3: `Stream.decodeText` passes no options to `TextDecoder`, so it drops a leading byte order mark, which F30's
  class with `﻿` would catch. `Channel.decodeText(encoding, options)` (`Channel.ts:9214`) takes them, decodes with
  `{ stream: true }` and flushes with `decoder.decode()` at the end. `Stream.pipeThroughChannel(channel)` takes it.
- `Credentials.ts:14`: a value has no length limit, so time is linear in the stderr size times the number of values and
  the longest value's length at worst (`indexOf` per value per window), never quadratic in the stderr size.
- Settled notes: `rg -il "scrub|redact|stderr"` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`,
  `.kalfa/runbooks` and `kalfa/git/GLOSSARY.md`. Hits: decision 0015 (a state keeps a secret's name, never its value:
  this plan keeps values only in the closure of one read), and the pattern `effect-errors-keep-their-cause.md` (no cause
  quotes a value; unchanged). No note decides stderr handling. `kalfa/git/GLOSSARY.md` has Credential but no Scrub.
- A scratch timing on this box, same 64 KB chunks of a 2000-character value: the copy fold took 263 ms for 8 MB and
  4,167 ms for 32 MB; a decode-and-`indexOf` scan with a carried tail took 51 ms and 471 ms. A 9x gap at 32 MB is too
  small for a law that times anything, which is why no law here times anything.

## How others do it

- **Go's `golang.org/x/text/transform.Transformer`** (https://pkg.go.dev/golang.org/x/text/transform, recalled, not
  re-read): `Transform(dst, src, atEOF)` answers `ErrShortSrc` when it cannot decide the end of `src` yet, and the caller
  hands that undecided tail back with the next input. That is this fold's tail: the part whose occurrences are not known.
- **Effect's own `Channel.decodeText`** (read, `Channel.ts:9214`): the same carry, inside `TextDecoder`'s stream mode,
  for a character cut across chunks. This plan uses it as is.
- **Erlang/OTP**: output read from a port is gathered as a list of binaries and joined once (`iolist_to_binary`), and
  `os:cmd/2` takes `max_size` to stop keeping output past a size (https://www.erlang.org/doc/apps/kernel/os.html,
  recalled). That is the `firstBytes` fix: keep the chunks, join once, keep nothing past the cap.
- **Elm**: the fold is an `update`: a `_tag` union for the state, a pure step, no effect inside.
- **Streaming search with a carry of `longest - 1`** is the textbook way (Aho–Corasick or plain search over a window that
  keeps the last `m - 1` characters). With at most two values, `indexOf` per value is enough; no Aho–Corasick package is
  installed and none is needed. npm's `replacestream` does string replacement over a stream with such a carry
  (recalled), but not this cover rule, and not inside Effect.

## The shape

### The fold (`kalfa/git/src/internal/credential.ts`)

```ts
// A sketch. Positions are UTF-16 code units, as `scrub` uses today. `L` is the longest non-empty value's length.
export type Scrubbing =
  /** Still reading. `kept` is the scrubbed text so far, under `most` bytes (`bytes` is its UTF-8 size). `tail` is the
   *  text whose starts are not decided yet, shorter than `L`. `over` is how much of `tail`'s head an occurrence already
   *  taken covers, from 0 to `tail.length`. */
  | { readonly _tag: "Reading"; readonly kept: string; readonly bytes: number; readonly tail: string; readonly over: number }
  /** The scrubbed text reached `most` bytes: `kept` is the answer, cut with `fit`. Every later chunk is drained unkept. */
  | { readonly _tag: "Full"; readonly kept: string };

export interface Scrubber {
  readonly empty: Scrubbing; // Reading, all empty; Full "" when most is 0
  readonly step: (so: Scrubbing, text: string) => Scrubbing;
  readonly end: (so: Scrubbing) => string; // decides the tail as if the text ended, then `fit(kept, most)`
}

export const scrubber: (secrets: ReadonlyArray<string>, most: number) => Scrubber;

// The whole text at once: the fold over one chunk. F23 and F30 keep holding it.
export const scrub = (stderr: string, secrets: ReadonlyArray<string>, most: number): string => {
  const { empty, step, end } = scrubber(secrets, most);
  return end(step(empty, stderr));
};

// The reader the transfer is given: decode as it comes, fold, end.
export const scrubbed =
  (secrets: ReadonlyArray<string>, most: number): Keep =>
  (stderr) => {
    const { empty, step, end } = scrubber(secrets, most);
    return stderr.pipe(
      Stream.pipeThroughChannel(Channel.decodeText("utf-8", { ignoreBOM: true })),
      Stream.runFold(() => empty, step),
      Effect.map(end),
    );
  };
```

`step(Reading, text)`, in words (the builder writes it; this is the rule, not the code):

1. `window = tail + text`. The window's first position is the first undecided start. With `L` the longest length, the
   starts decided now are those with at least `L` units of window from them: the first `max(0, window.length - (L - 1))`
   starts. With no non-empty value, `L` is 0 and every start is decided.
2. For each non-empty value, `indexOf` it in `window`, taking only decided starts. Sort by start, then longest first.
   Every such occurrence lies whole in the window, since a value is at most `L` long.
3. Walk them with today's cover rule. `covered` starts at `over`. An occurrence that ends past `covered` emits the
   window's text from `covered` to its start (empty when it starts inside the covered part) and `<redacted>`, and moves
   `covered` to its end.
4. Emit the window's text from `covered` to the decided edge, when `covered` is short of it. No later occurrence can
   cover that text, since every later one starts at the edge or after.
5. The new `tail` is the window from the decided edge; the new `over` is `max(0, covered - edge)`, which is at most the
   tail's length, since an occurrence ends inside the window.
6. Emitting stops at `most` bytes: a piece is appended only as far as it takes to reach `most` bytes (never splitting a
   surrogate pair), and `bytes` counts the UTF-8 size of what was appended. Once `bytes >= most`, the step answers
   `Full { kept: fit(kept, most) }`.

`step(Full, text)` answers the same `Full`. `end(Reading)` runs steps 2 to 4 with every start decided, then `fit`.

Why `Full` is exact: `kept` is a prefix, in whole characters, of the scrub of everything git said (each start is
decided with all its occurrences known, in order). `fit(t, most)` reads only bytes `0..most` of `t`, so once `kept` holds
`most` bytes or more, `fit(kept, most)` equals `fit(whole scrub, most)`. That is F24's claim, for any stderr length.

Why it is linear: each step works on `tail + text`, with the tail under `L`, so a step costs O((L + chunk) × values ×
L) at worst for `indexOf`, and much less for ordinary text. Summed over the chunks that is linear in the stderr size.
After `Full`, a chunk costs its decode only. Held memory after any step: under `most` bytes of scrubbed text plus under
`L` units of tail plus the decoder's up to 3 bytes. Today the read holds up to `reach` raw bytes and copies them O(n²).

### The command (`kalfa/git/src/internal/command.ts`)

```ts
// A sketch. How a command keeps its stderr: as text of at most `most` bytes, plain or scrubbed.
export type Keep = <E>(stderr: Stream.Stream<Uint8Array, E>) => Effect.Effect<string, E>;

// What a stream said so far, kept as the chunks it gave: never copied until the one join.
interface Firsts { readonly chunks: Array<Uint8Array>; size: number } // sketch; the builder picks the exact form

/** @internal The first `most` bytes: each chunk is kept as given, the last as a `subarray` of it; past `most`, read and dropped. */
export const firstBytes = (most: number) => (kept: Firsts, chunk: Uint8Array): Firsts;

/** @internal As today: the first `most + PAST_THE_CUT` bytes, joined once with `joined`, decoded, cut with `fit`. */
export const firstText = (most: number): Keep;

export const exec = (spawner, path, env, kill) => (keep: Keep, fd3?: Uint8Array): Run; // was (most, fd3)
```

`runner` passes `firstText(settings.limits.bytes)`. `lister` calls `firstText(settings.limits.bytes)(handle.stderr)`. The
fold's accumulator is local to one `runFold`, so pushing into its array is safe and keeps the step O(1) per chunk.

### The transfer (`kalfa/git/src/ProcessRepository.ts`)

- `transfer` becomes `(path, fd3, keep: Keep): Run => exec(spawner, path, { ...env, GIT_ASKPASS: "" }, kill)(keep, fd3)`.
- The fetch passes `Option.match(secret, { onNone: () => firstText(limits.bytes), onSome: (each) => scrubbed(each.values, limits.bytes) })`.
- On a non-zero exit, `FetchFailed.stderr` is `moved.stderr` as it is. The import of `reach` and `scrub` goes; `scrubbed`
  comes in.
- A gain: with a credential, `Output.stderr` never holds a value, even for a moment, on any exit code.

### What the README and the glossary gain

- `kalfa/git/README.md:87` already says stderr "is scrubbed of both values before it is kept". Add one clause: it is
  scrubbed as git prints it, so the call keeps at most `limits.bytes` of it, however much git prints.
- `kalfa/git/GLOSSARY.md` gains, after **Credential slot**:

  **Scrub**:
  Taking a credential's values out of what git said before any of it is kept: every character a value covers becomes
  `<redacted>`, then the text is cut to `limits.bytes`. It runs as git's stderr arrives, so no more than the limit is held.
  _Avoid_: mask, sanitize, censor, strip, redact (the placeholder's word, not the act's)

## One value traced

Values `["abc", "cdxy"]` (so `L` = 4, the tail is under 4), `most` = 40, git's stderr arrives as `zzab` then `cdxyQ`.

1. `step(empty, "zzab")`: window `zzab`, 1 start decided (4 - 3). No value starts at 0. Emit `z`. Tail `zab`, `over` 0.
2. `step(_, "cdxyQ")`: window `zabcdxyQ`, 5 starts decided. Occurrences: `abc` at 1 to 4, `cdxy` at 3 to 7. Take `abc`:
   emit `z` and `<redacted>`, covered 4. Take `cdxy` (ends at 7, past 4): emit nothing between, then `<redacted>`,
   covered 7. The decided edge is 5 and covered is past it, so nothing more. Tail `xyQ`, `over` 2. Kept
   `zz<redacted><redacted>`, 22 bytes, under 40.
3. The decoder's flush gives nothing more. `end`: every start decided, none matches in `xyQ`, emit from 2: `Q`.
   `fit("zz<redacted><redacted>Q", 40)`.
4. The model: `redactedModel("zzabcdxyQ", ...)` is `zz<redacted><redacted>Q`. Equal.
5. With `most` = 12 instead, step 2 reaches 22 bytes, so it answers `Full { kept: "zz<redacted>" }`; a third chunk of
   any size is drained. `cutBytes(model, 12)` is `zz<redacted>`. Equal.

## Generators

- **(a) every split**: the said text cut into two chunks at every code point, and into chunks of one code point each,
  so an occurrence is cut at each of its positions and the tail is tested at its shortest.
- **(b) drawn splits**: the said text cut at 1 to 12 drawn code point places, empty chunks allowed (the decoder can give
  `""` for a chunk that holds only part of a character).
- **(c) every secret class**: `SECRET_PAIRS` as F23 uses it, with `anyCredentialArb` and `smallArb`: values that hold,
  start, end or overlap each other, values over themselves, one or both empty, pattern characters, and values with a
  byte order mark or `�` at an end.
- **(d) crowded past the mark**: what follows the first `most` bytes is values at every depth, as F24's `crowd` does,
  so `Full` is reached mid-stream and later chunks still hold values; plus F24's worst case of 40-byte values that
  shrink to 10.
- **(e) every cut**: `most` from 0 to the model's size plus 2 for small texts (F30's loop), and F23's `CUTS` otherwise.
- **(f) long values**: a value of 500 to 2000 characters, so `L` is far above the chunk size and the tail spans many
  chunks.
- **(g) byte chunks**: the said text as UTF-8 cut at 2 to 64 drawn bytes, inside a character too, through the fetch.
- **(h) large**: 16 MiB of stderr as 256 references to one 64 KB block made of a 2000-character password, `limits.bytes`
  4096, through the fetch.
- **(i) chunks for `firstBytes`**: 1 to 40 fresh arrays of 0 to 300 drawn bytes each, and a cap from 0 to past their
  total.

## Laws

| Law | Kind | File                              | Claim                                                                                                                                                                                                                                                                                                                                                                                                              | Inputs                         | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ---- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F23 | test | `internal/credential.test.ts`     | Unchanged claim and code: `scrub` of a whole text is the model's text cut.                                                                                                                                                                                                                                                                                                                                         | as today                       | as today (a fold that forgets `over` between steps still passes here, since it is one chunk: F31 holds that)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| F24 | test | `ProcessFetch.credential.test.ts` | Unchanged claim. Only its plant comment changes to name today's ways to break it.                                                                                                                                                                                                                                                                                                                                  | as today                       | wire `firstText(limits.bytes)` and scrub after (a value across the mark leaves its head); drop the scrub; pass `firstText` for a credential too                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| F30 | test | `internal/credential.test.ts`     | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                                         | as today                       | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| F31 | test | `internal/credential.test.ts`     | The fold, fed the said text in any chunks, ends at the model's text cut to `most` bytes, `cutBytes(redactedModel(said, values), most)`; and after every step, `Reading` keeps under `most` bytes with `bytes` equal to its UTF-8 size, a tail shorter than the longest non-empty value (0 when none), and `over` within the tail; `Full` keeps at most `most` bytes and stays the same `Full` for any later chunk. | (a) to (f), 200 runs, seeded   | (a)/(d)/(f): keep the raw text whole and scrub it at `end` (today's design in the new shape): the tail outgrows `L`; (a): keep `L - 2` of tail: an occurrence cut by a chunk is missed; (c): decide a start once the shortest value's length is in, so a longer value starting there loses to a shorter one; (a)/(c): reset `over` to 0 each step, so a value covered from the last chunk is written again; (d): answer `Full` with `kept` uncut, or count `kept.length` in place of bytes: over `most`; (c) with `�`/BOM and (e): `Full` at `bytes > most` and no `fit`: one character too many |
| F32 | test | `ProcessFetch.credential.test.ts` | Wired through the fetch: with a credential, `FetchFailed.stderr` is the model's text cut, for stderr in many byte chunks cut mid-character and for a 16 MiB stderr of one long password; with none, it is `cutBytes(said, most)` for the same chunks.                                                                                                                                                              | (c), (g), (h), 50 runs, seeded | `Stream.decodeText()` (drops a leading BOM: the (c) BOM class at the head); decode each chunk alone, with no stream mode (a character cut by a chunk becomes `�`); keep `exec`'s old `firstText(most)` for the transfer and scrub after (a value across the mark)                                                                                                                                                                                                                                                                                                                                |
| F33 | test | `internal/command.test.ts` (new)  | `firstBytes(most)` folded over chunks keeps exactly their first `min(total, most)` bytes, and each kept part is the given chunk itself or a `subarray` of it on the same buffer, never a copy; past `most`, every later chunk is dropped.                                                                                                                                                                          | (i), 200 runs, seeded          | today's fold (`new Uint8Array(kept.length + added.length)`, then `set`): a kept part is on a new buffer; keep the whole last chunk: more than `most`; stop at `most - 1`                                                                                                                                                                                                                                                                                                                                                                                                                         |

Why F31 turns red on today's code without timing anything: today has no fold, so the import fails; and today's design,
written in the fold's shape (keep raw text to the end, scrub at `end`), breaks F31's tail bound on the first step past
`L`. The bound is what makes the read linear and its memory near the limit: a step's work is bounded by its chunk plus
the tail, and the tail by `L`. So F31 pins the ticket's "linear" by a count of what is held, never by a clock. F32's 16
MiB case pins that the fetch is wired to that fold and answers right at size; it does not time anything either (it
takes about 0.5 s on the new code and about 5 s on today's, under the 60 s test limit, so it is not the red for today's
code, and says so in its comment).

No law needs a real process: the stand-in spawner gives the bytes, as F24 does. No host-only law.

A lint rule? None fits: "no copy in a fold" and "the transfer uses the scrubber" are behavior, which F31 to F33 hold.

## Files

| File                                            | Change                                                                                                                                   | Product lines expected                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `kalfa/git/src/internal/credential.ts`          | `reach` goes; `Scrubbing`, `Scrubber`, `scrubber`, `scrubbed` come; `scrub` is the fold over one chunk                                   | +95, -35                                             |
| `kalfa/git/src/internal/command.ts`             | `Keep`; `firstBytes` keeps chunks, exported `@internal`; `firstText(most)` is a `Keep`; `exec` takes a `Keep`; `runner`, `lister` follow | +20, -15                                             |
| `kalfa/git/src/ProcessRepository.ts`            | `transfer` takes a `Keep`; the fetch passes `firstText` or `scrubbed`; the second scrub and `reach` go                                   | +4, -10                                              |
| `kalfa/git/src/internal/credential.test.ts`     | F31                                                                                                                                      | 0 (about 150 test lines)                             |
| `kalfa/git/src/ProcessFetch.credential.test.ts` | F32; F24's plant comment                                                                                                                 | 0 (about 110 test lines; the file stays under 1,000) |
| `kalfa/git/src/internal/command.test.ts`        | new: F33                                                                                                                                 | 0 (about 60 test lines)                              |
| `kalfa/git/README.md`                           | one clause at line 87                                                                                                                    | 0                                                    |
| `kalfa/git/GLOSSARY.md`                         | **Scrub**                                                                                                                                | 0                                                    |

`ProcessRepository.ts` sits at its `max-lines` cap of 1201 in the root `.oxlintrc.json`; it shrinks here, which the cap
allows. Lowering the cap is outside `kalfa/git`, so it is left for the next regeneration of the list (call below).

## Size

1. **Laws first**: F31, F32, F33 written and red on main (F31 and F33 by a missing export, F32 green on main except
   that its 16 MiB case runs slow; say so in the commit). About 1 agent hour.
2. **The build, one commit**: the fold, `firstBytes`, `Keep`, the wiring, `reach` gone, README and glossary. F23 to F33
   green, F25 and F29 still green. About 1.5 agent hours.

Both land whole in one pull request. Checks: `pnpm format`, `pnpm lint` (it runs `lint:dead`, see the call on `scrub`),
the three test files by path, `nice -n 15 pnpm exec turbo run test typecheck --affected`, then `pnpm check`.

## Calls taken

- **Stream the scrub, as the lead read it (95%).** The raw-bytes reading of "done when" cannot hold F24 (above). The
  review's cheaper rule (read `most + longest`, cut short where the read cannot vouch) changes F24's answer: it can keep
  fewer than `limits.bytes` bytes when values crowd stderr, which F24 forbids.
- **The fold works on decoded text, not bytes (90%).** `scrub` and the model already work on UTF-16 text, and
  `Channel.decodeText` with `ignoreBOM` gives exactly the whole decode's text, in pieces, never splitting a character.
- **`exec` takes a `Keep`, not the secrets (90%).** `command.ts` stays free of credentials; the scrub stays in the one
  file that holds values (`credential.ts`), as PR https://github.com/kamp-us/tea-fabrika/pull/2819 placed it.
- **The plain path keeps `firstBytes`, fixed, and is not routed through the scrubber with no values (80%).** The lead
  asked for `firstBytes` fixed; the plain path then never decodes past the cap, and its answer stays byte for byte what
  it is today, including where invalid UTF-8 meets the cut. The cost: two readers instead of one.
- **`scrub` stays in `credential.ts` as the one-chunk fold (75%).** It is the plain statement of the rule, and F23/F30
  test it unchanged. Only tests call it after this change. If `pnpm lint:dead` names it, move it to
  `Credential.test-support.ts` as is and change only the two laws' import line.
- **Decode stays on after `Full` (85%).** `Channel.decodeText` decodes the drained rest; that is linear and cheap
  (about 0.1 s for 32 MB here). Skipping it would mean a hand-written decoder in the fold, where Effect's own one fits.
- **The `.oxlintrc.json` cap is not lowered here (85%).** The brief keeps the change inside `kalfa/git`, and a cap may
  sit above its file's size.
- **Is this a setting?** No. The limit is already `limits.bytes`; the tail's size follows from the values.

## Records

- The glossary entry above, in this pull request.
- No ADR: the choice is not hard to reverse and is held by F31.
- No pattern doc: the fold is one function.

## What this plan cannot tell us

- How Node chunks a real git's stderr. The stand-in gives the chunks the law draws; F28 (real git) runs the plain sizes.
- The real cost on the laptop. The timings above are one cloud box, one run each.
- A value with a lone surrogate cannot occur (`Credentials.ts` refuses it), so no law splits one; the fold still never
  cuts a surrogate pair when it stops at `most`.
- F32's 16 MiB case shows the wiring at size, not the bound; only F31 shows the bound, on the pure fold.

## Open questions

None for the owner.

## Findings

1. **`lister` copies its list of chunks on every chunk (1 case).** `kalfa/git/src/internal/command.ts:201`:
   `chunks: [...so.chunks, chunk]` inside `Stream.scan` copies the array of references each time, so it is quadratic in
   the number of stdout chunks of a `diff-tree -z`. It copies references, not bytes, and the list stops at the files
   limit, so it is small today. Not fixed here: it is outside this ticket's stderr path.
2. **`Stream.decodeText` in effect 4.1.3 cannot be given `TextDecoder` options**, so it always drops a leading byte order
   mark (`Stream.ts:16877` passes only `encoding` to `Channel.decodeText`). Not a bug in our code; anyone who decodes git
   output with it loses a BOM. Use `Channel.decodeText` with `{ ignoreBOM: true }`, as here.
