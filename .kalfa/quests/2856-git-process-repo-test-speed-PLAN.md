# Plan: `kalfa/git`'s `ProcessRepository.test.ts` under 30 s (ticket 2856)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2856. Package: `kalfa/git`, today's tooling, not `next/`.
Installed (from `pnpm-workspace.yaml`'s catalog): effect 4.1.3, @effect/vitest 4.1.3, vitest 5.1.2, fast-check 4.10.2,
Node 26.13.

**The answer.** The two slow laws are slow for different reasons, and only one of them is test-side repeated work.

1. **P23 spends 29% of its time in one product line.** `listing` in `internal/parse.ts` reads each `ls-tree` entry's
   head with `String.fromCharCode(...line.subarray(0, 60))`. Spreading a `Uint8Array` into call arguments costs about
   2.5 µs a time on Node 26; a plain loop costs about 0.4 µs net of the regex. The same spread sits at six more places in
   `parse.ts`. One helper, `latin1`, in `internal/bytes.ts`, gives exactly the same string at all seven, faster.
   P23 drops about 2 to 3 s, and production reads big trees faster too.
2. **The test side redoes some work.** P25 calls `expect` four times per git command per class, about 260,000 `expect`
   calls a run of the law (15% of P25). P23 builds and encodes each tree's listing text again on every `ls-tree`
   (about 8%). P25 rebuilds the same commit bytes on each `cat-file`. Each is cut, with the claim unchanged.
3. **That is not enough, so the file splits into six, by part.** The cuts take the file from about 48 s to about 43 s
   on this box (about 41 s to about 36 s on the lead's). The rest of the time is the adapter really running thousands
   of calls on the stand-in, which is the claim. Split along today's section lines, every file is under 1,000 lines and
   about 11 s or less, and the 3,906-line `max-lines` exception goes away.

No law's claim, title, plant comment, `runs`, seed or time limit changes. Slice 3 (the split) runs only if slice 1 and
2 leave the file at 25 s or more by median on a 4-core box. I expect it to run (90% sure).

The stale `max-lines` exception for `SharedLaws.test-support.ts` is already gone on this branch: commit `4fdd1b9`
("lint: drop stale max-lines override for kalfa/git SharedLaws.test-support.ts") is the branch's one commit past main.
Nothing more to do there.

## What is measured

One run on this box (4 cores, load under 1, `nice -n 15 pnpm exec vitest run kalfa/git/src/ProcessRepository.test.ts
--reporter=verbose`): 48.3 s, against the ticket's 41 s. So this box is about 1.17 times slower; the numbers below are
this box's.

| Law |    s | Law  |    s | Law |     s |
| --- | ---: | ---- | ---: | --- | ----: |
| P2  | 3.24 | P8   | 0.57 | P12 |  2.20 |
| U3  | 0.01 | P14  | 1.09 | P13 |  2.65 |
| P3  | 0.24 | P14b | 0.39 | P24 |  0.58 |
| P3k | 0.44 | P14c | 0.78 | P25 | 11.62 |
| P3g | 0.00 | P16  | 1.81 | P19 |  1.17 |
| P4  | 1.63 | P9   | 2.01 | P23 | 10.57 |
| P5  | 0.29 | P10  | 0.82 | P22 |  4.86 |
| P6  | 0.15 | P11  | 0.00 |     |       |
| P7  | 0.34 |      |      |     |       |

I then took CPU profiles of P23, P25, P22, P2 and P13, each alone, with Node's inspector started from a scratch Vitest
setup file outside the repo (not kept). Sampling at 200 µs.

## Repeated work

| Law     | Where its time goes                                                                                                                                                                                                                             | Repeated work?                                                                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| P23     | 29% in one line of `Parse.listing` (`String.fromCharCode(...)` over the 60-byte head); 11% in the stand-in's spawn; 4% `treeText` and 5% `TextEncoder` building each listing again per `ls-tree`; the rest Effect's runtime running `readFile`. | The listing text, yes: built per call from data fixed per commit. The spread is not repeated work but a slow product line; it is the biggest cut. |
| P25     | 55% Effect's runtime running 43 rebases a run (each opens a layer and runs 10 to 25 commands); 15.5% `expectPinned`, nearly all chai's `expect` machinery; 3% the stand-in rebuilding a replayed commit's bytes per `cat-file`.                 | Yes: the per-command `expect` calls and the bytes. The 43 rebases are the claim.                                                                  |
| P22     | 23% the law's own body (building the trees per edit, `concat` per `ls-tree`); 14% opening layers (the law opens up to four per edit, each part of a claim).                                                                                     | A little: the base trees are rebuilt for each of about 12 edits. Left alone: under 1 s to win, and the law is 4.9 s.                              |
| P2, P13 | 15% to 19% opening a layer (`Repository.make` decodes the settings); the rest is the calls.                                                                                                                                                     | No: each sample opens a layer on a drawn git version, which is the claim.                                                                         |

Measured and left alone: the stand-in appends each call by copying its list (`Ref.update(calls, (all) => [...all, call])`),
quadratic in calls per layer. P23 makes about 500 calls per layer, so about 25 million copies a law run, about 50 ms.
Not worth a change.

## How others do it

- **A file is the unit Vitest spreads over workers.** Vitest 5.1.2's `fileParallelism` doc: "Should all test files run
  in parallel. Doesn't affect tests running in the same file." Jest and `--shard` work the same way. Read for
  `.kalfa/quests/kalfa-git-memory-split-PLAN.md` against the same Vitest.
- **This package splits by part already.** `MemoryRepository.<part>.test.ts` (https://github.com/kamp-us/tea-fabrika/pull/2859
  and the memory split before it) and `SharedLaws.<part>.test-support.ts`. Decision
  [2563](../decisions/2563-each-package-owns-its-own-parts.md): a test file shared by several parts is split per part
  once it grows past a few hundred lines. The new files take the memory files' part names where they match: `diffs`,
  `writes`, `rebase`, `files`, `tree-edits`.
- **Precedent for the order "cut, then split":** `.kalfa/quests/kalfa-markdown-test-speed-PLAN.md` (ticket 2813) cut
  two checks, then split by law group, with a one-time title check and a by-eye moved-lines review. This plan copies
  its laws T1 to T3 as L3 to L5.
- **Reading bytes as one character each.** Node's own way is `Buffer.toString("latin1")`, but `parse.ts` is plain
  TypeScript and stays off Node's `Buffer`. The WHATWG Encoding Standard maps the label `latin1` to windows-1252, so
  `new TextDecoder("latin1")` turns bytes 0x80 to 0x9F into other characters (0x80 is `€`): not the same string. A loop
  of `String.fromCharCode(byte)` is exactly today's answer. `String.fromCharCode.apply` is a little faster but needs a
  cast from `Uint8Array` to `number[]` under `strict`; the loop needs none.

Microbenchmark, a scratch script, 1,000,000 heads of 60 bytes plus the `LISTED_HEAD` regex, Node 26.13: spread
2,511 ms, `apply` 459 ms, `TextDecoder("latin1")` 419 ms, UTF-8 `TextDecoder` 366 ms, loop 764 ms.

## The shape

### Slice 1: `latin1`, in product code

In `kalfa/git/src/internal/bytes.ts`:

```ts
/**
 * Each byte as the character of the same number, U+0000 to U+00FF: what `String.fromCharCode(...bytes)` gives, without
 * spreading the bytes into a call. For the ASCII parts of git's output (a head, a key, an id), where a byte past 0x7F
 * must stay a character of its own so the pattern after it fails.
 *
 * @internal
 */
export const latin1 = (bytes: Uint8Array): string => {
  let text = "";

  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }

  return text;
};
```

`for ... of` over a `Uint8Array` is the iterator again; the builder may use an index loop if the measure says so. Either
gives the same string.

In `kalfa/git/src/internal/parse.ts`, each `String.fromCharCode(...x)` becomes `latin1(x)`, at today's lines 269, 277,
279, 363, 542, 664 and 829. Nothing else in the file changes.

### Slice 2: the test-side cuts

**P24 and P25's `expectPinned`.** Today it runs up to four `expect` calls per command. It becomes one comparison of what
each command carries against what it must carry, sketch:

```ts
/** What a command of a rebase carries: the rename limit pin, the attributes' source and the committer in its environment. */
const carried = (call: Call) => ({
  verb: call.verb,
  renameLimit: startConfigs(call.args).includes("merge.renameLimit=7000"),
  attributes: call.env["GIT_ATTR_SOURCE"],
  committer: [
    call.env["GIT_COMMITTER_NAME"],
    call.env["GIT_COMMITTER_EMAIL"],
    call.env["GIT_COMMITTER_DATE"],
  ],
});

const expectPinned = (
  seen: ReadonlyArray<Call>,
  committer: Committer,
  seconds: number,
  place: string,
): void => {
  expect(
    seen.map(carried),
    `${place}: every command's pins, and a committer on replay alone`,
  ).toEqual(
    seen.map((call) => ({
      verb: call.verb,
      renameLimit: true,
      attributes: EMPTY_TREE,
      committer:
        call.verb === "replay"
          ? [committer.name, committer.email, `@${seconds} +0000`]
          : [undefined, undefined, undefined],
    })),
  );
};
```

Same claim: every command has the rename limit and the empty tree as the attributes' source; `replay` alone carries a
committer, the settings' one at the clock's second. A failure now shows a diff of the whole list, which names the
command by its `verb` and position.

**P25's replayed bytes.** In `ranRebase`, `bodyFor(i)` keeps its answer per `i` in a `Map` made inside the call, so
`scene.exact` runs once per own commit and not once per `cat-file`.

**P23's (and P19's) listings.** `readScript(commit, held)` turns each tree of `held.trees` into its `ls-tree -z` bytes
once, when it is called, into a `Map<string, Uint8Array>`. The `ls-tree` answer hands out those bytes. The stand-in
passes a `Uint8Array` through as it is, so no text is built or encoded per call. P19 calls `readScript` once per kind,
P23 once per commit, so each listing is built once per layer.

### Slice 3: the split, only if needed

Each file takes a run of today's file, in today's order, so `git diff --color-moved` shows each law as moved:

| File                                   | Laws                                     | Today's lines | Lines after | Local s now | Local s after cuts |
| -------------------------------------- | ---------------------------------------- | ------------- | ----------: | ----------: | -----------------: |
| `ProcessRepository.test.ts` (stays)    | P2, U3, P3, P3k, P3g, P4, P5, P6, P7, P8 | 118 to 850    |   about 770 |         6.9 |                6.9 |
| `ProcessRepository.diffs.test.ts`      | P14, P14b, P14c, P16                     | 851 to 1662   |   about 850 |         4.1 |            about 4 |
| `ProcessRepository.writes.test.ts`     | P9, P10, P11, P12, P13                   | 1663 to 2183  |   about 560 |         7.7 |                7.7 |
| `ProcessRepository.rebase.test.ts`     | P24, P25                                 | 2185 to 3001  |   about 840 |        12.2 |           about 10 |
| `ProcessRepository.files.test.ts`      | P19, P23                                 | 3002 to 3352  |   about 400 |        11.7 |          about 8.5 |
| `ProcessRepository.tree-edits.test.ts` | P22                                      | 3353 to 3906  |   about 590 |         4.9 |                4.9 |

Each file also pays its own imports, about 0.5 to 1 s.

A new `ProcessRepository.test-support.ts` (about 170 lines) takes what two or more of the six files read, moved from
today's file: `int`, `commitIdFrom`, `treeIdFrom`, `PATH`, `NO_DISK`, `script`, `open`, `failure`, `isTimedOut`,
`unavailable`, `START`, `CHECK`, `ZEROS`, `asked`, `startConfigs`, `answerFailure`, `encoder`, `decoder`, `concat`,
`hexId`, and any other helper the builder finds read in two files. What one file reads stays in it. Its head says it is
the shared part of the adapter's stand-in laws.

Each test file opens with a short head: which laws it holds, that they are the git-binary adapter's laws on a stand-in
spawner, and that they run in six files by part so each runs in its own worker (ticket 2856). Today's head names "P2 to
P16, P19, P23"; each new head names its own. No head names the repo, its home folder or a plan path: law P2 in
`Package.test.ts` fails on `fabrika`, `kampus`, `kamp-us` and `.kalfa/`.

`.oxlintrc.json` loses the line `{ "files": ["kalfa/git/src/ProcessRepository.test.ts"], "rules": { "max-lines":
["error", 3906] } }`. No new exception.

**If slice 3 does not run,** the exception follows the file: set to its new line count (slice 2 changes a few lines).

## One value traced through

P23, run 1, the read of `dir<p>/é<p>0` in the second commit, after all three slices:

1. Vitest gives `ProcessRepository.files.test.ts` a worker of its own; P19 runs first, then P23.
2. P23 draws a `texture`; `nameCarrier` builds two commits of about 60 files each and their read cases.
3. For commit 1, `grow` builds the trees; `readScript(commit, held)` turns each tree's entries into its `ls-tree -z`
   bytes, once.
4. `open` builds the layer: `version` and `rev-parse` on the stand-in.
5. `repo.readFile(commit, "dir<p>/é<p>0")` runs `cat-file --batch-check` (known), then `ls-tree -z <commit>`. The stand-in
   hands back the top tree's bytes from step 3.
6. `Parse.listing` reads each entry: `latin1` over its first 60 bytes, then `LISTED_HEAD`. It finds `dir<p>` as a tree.
7. `ls-tree -z <child>`, the same way; it finds `é<p>0` as a blob, byte for byte, beside `é<p>`, `0é<p>` and the others.
8. `cat-file --batch-check` for its size, then `cat-file blob`. The answer is the file's own bytes, which P23 compares
   with the model, as today.

## Laws

| Id  | Kind                                               | Law                                                                                                                                                                                                                                                                                                                                                                                                             | Generated inputs                                                                                                                       | Plant (what turns it red)                                                                                                                                                  |
| --- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | test, committed, new file `internal/bytes.test.ts` | "B1 latin1: each byte is the character of the same number, for any bytes, as `String.fromCharCode` spreads them"                                                                                                                                                                                                                                                                                                | Yes: `Arbitrary.array` of bytes 0 to 255, length 0 to 200, plus every class of `## Generators` in every run. `runs: 100`, seed 119120. | `new TextDecoder("latin1").decode(bytes)`: (b) red. `new TextDecoder().decode(bytes)`: (b) and (c) red. Start the loop at index 1: (a) and (d) red. Stop at 0x00: (e) red. |
| L2  | test, the existing laws                            | Every law in today's `ProcessRepository.test.ts` and `internal/parse.test.ts` passes unchanged after slice 1. They read `ls-tree`, commits, `cat-file --batch`, raw diffs and hunks through the seven changed lines.                                                                                                                                                                                            | Their own generators.                                                                                                                  | `latin1` that returns `""`: P19, P23, P22, P25 red.                                                                                                                        |
| L3  | test, one-time, not committed                      | The 24 titles of today's file equal the titles across the six new files, each once, all passing. `vitest run --reporter=json` on main's file and on the new ones; the sorted lists are equal. Only with slice 3.                                                                                                                                                                                                | No: two fixed lists.                                                                                                                   | Leave P11 out of `ProcessRepository.writes.test.ts`: 23, red. Put P19 in two files: a title twice, red.                                                                    |
| L4  | review, by eye                                     | Every law body, plant comment, `runs`, seed and helper moves unchanged. The only changed lines: imports, `export`, file heads, `expectPinned`'s body, `bodyFor`'s map, `readScript`'s listing map, and the seven `latin1` calls. `git diff -w --color-moved=dimmed-zebra origin/main`.                                                                                                                          | No: a diff check.                                                                                                                      | Change P25's `runs: 100` to 50 while moving it: shows as changed, review red.                                                                                              |
| L5  | lint, `max-lines` (oxlint, 1,000)                  | Each of the six files and the new support file is under 1,000 lines, with no exception; `.oxlintrc.json` has no line for `ProcessRepository.test.ts`.                                                                                                                                                                                                                                                           | No: lint reads the files.                                                                                                              | Keep P25 in `ProcessRepository.test.ts` and drop the exception: `pnpm lint` red.                                                                                           |
| L6  | test, plants rerun once by hand, not kept          | The rewritten checks still bite. `expectPinned`: drop the rename limit pin in `ProcessRepository.ts` (P24's plant): P24 and P25 red; set `GIT_ATTR_SOURCE` only on `merge-tree`: red; give `rev-list` the committer's variables: red. `readScript`'s map: match a listed name by its start in `folder.ts` (P23's plant): P23 red. `bodyFor`'s map: compare parsed commits and not bytes (P25's (g) plant): red. | The laws' own generators.                                                                                                              | Each named plant is the plant.                                                                                                                                             |
| L7  | measure, in the done-when                          | Run the file (or the six) three times with `--reporter=verbose` on a 4-core box; the median per file is under 25 s, so under 30 s with CI's noise. With the split, every file is under 15 s. The PR body has before and after per law and per file.                                                                                                                                                             | No: a time.                                                                                                                            | Leave `expectPinned` as it is: P25 stays near 11.6 s; leave the spread in `listing`: P23 stays near 10 s.                                                                  |

Why L3 is one-time: it guards a law that is in no new file. Once the PR lands the old file is split, and the PR body
keeps the two title lists. Why L1 draws: a byte's class is a range of values, and the two wrong decoders differ from the
right one only on some ranges.

## Generators

For L1, every run, each built from the run's drawn bytes:

- **(a)** the drawn bytes, kept below 0x80: ASCII, where every decoder agrees.
- **(b)** the drawn bytes moved into 0x80 to 0x9F: where windows-1252 and UTF-8 give other characters.
- **(c)** the drawn bytes moved into 0xA0 to 0xFF: where UTF-8 gives U+FFFD.
- **(d)** a head as `ls-tree` prints it, `100644 blob <40 hex>\t` and a drawn name: the shape `listing` reads.
- **(e)** the drawn bytes with a 0x00 at the start, in the middle and at the end.

Each id is named in a plant of L1.

## Files

| File                                                 | Change                                                                               | Product lines expected    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------- |
| `kalfa/git/src/internal/bytes.ts`                    | add `latin1`                                                                         | about 12                  |
| `kalfa/git/src/internal/parse.ts`                    | seven spreads become `latin1(...)`; one import                                       | about 8 changed           |
| `kalfa/git/src/internal/bytes.test.ts`               | new: L1                                                                              | 0; about 50               |
| `kalfa/git/src/ProcessRepository.test.ts`            | slice 2's cuts; with slice 3, keeps P2 to P8 and a new head                          | 0; about 770 with slice 3 |
| `kalfa/git/src/ProcessRepository.test-support.ts`    | new with slice 3: the shared helpers, moved                                          | 0; about 170              |
| `kalfa/git/src/ProcessRepository.diffs.test.ts`      | new with slice 3: P14, P14b, P14c, P16                                               | 0; about 850              |
| `kalfa/git/src/ProcessRepository.writes.test.ts`     | new with slice 3: P9 to P13                                                          | 0; about 560              |
| `kalfa/git/src/ProcessRepository.rebase.test.ts`     | new with slice 3: P24, P25                                                           | 0; about 840              |
| `kalfa/git/src/ProcessRepository.files.test.ts`      | new with slice 3: P19, P23                                                           | 0; about 400              |
| `kalfa/git/src/ProcessRepository.tree-edits.test.ts` | new with slice 3: P22                                                                | 0; about 590              |
| `.oxlintrc.json`                                     | drop the `ProcessRepository.test.ts` exception (slice 3), or set it to the new count | 0; 1                      |

No change to `StandIn.test-support.ts`, `ProcessRepository.ts`, `Package.test.ts`, `layer-rules.json` or
`boundary-rules.json`: every new file is in `kalfa/git/src`, which the rules already cover, and `Package.test.ts`'s K6
pins only `MemoryRepository.<part>.test.ts` names. No `git mv`: the old file keeps its name and its first laws.

## Checks

From the root: `pnpm format`; `nice -n 15 pnpm exec vitest run kalfa/git/src/internal/bytes.test.ts
kalfa/git/src/internal/parse.test.ts`; the file (or the six) with `--reporter=verbose`, three times, for L7; once with
`--reporter=json` beside main's file for L3; the plants of L6, each once; then `nice -n 15 pnpm exec turbo run test
typecheck --affected`, `pnpm lint` and `pnpm check`.

## Size

About 2 to 3 agent hours, one pull request.

1. `latin1`, its law L1, and the seven calls in `parse.ts`. Lands whole: L1 and every existing law pass.
2. The three test-side cuts. Lands whole: the plants of L6 for `expectPinned`, `readScript` and `bodyFor` go red, then
   are undone. Measure the file three times here (L7).
3. Only if step 2's median is 25 s or more: the split, with `ProcessRepository.test-support.ts` and the `.oxlintrc.json`
   line. Lands whole: half a split leaves a law in two files or in none. Else set the exception to the new count.

## Words

No new domain words. `latin1` is an internal helper's name,
the industry's word for one byte per character (Node's `"latin1"` encoding); no caller of `@kalfa/git` sees it.

## What this plan cannot tell us

- How long each file takes on CI. The numbers are one local run and five single-law profiles, on a box about 1.17 times
  slower than the ticket's. The ticket's done-when is a median, known only after landing.
- The savings of slices 1 and 2 are estimates from profile shares (P23 about 2.8 s, P25 about 2 s), not measured after
  the change. Step 2 of `## Size` measures them; if they come out far better, slice 3 does not run.
- Whether the loop in `latin1` is fast enough in place: the benchmark ran outside Vitest, with no Effect around it.

## Findings

1. **`ProcessRepository.integration.test.ts` takes 748 s on CI** (the ticket's own number). It is the real-git twin of
   this file and CI's integration job pays for it. Not this ticket.
2. **This box warned "node_modules are out of sync with your lockfile"** on every `pnpm exec` run. Tests passed; a
   cloud box's install may be behind main. Not checked further.

## Calls I made

- Fix the product line rather than work around it in the test: 90% sure. It is the biggest single cost, the fix is one
  helper, and it gives the same string at every site. The doubt: the brief says "repeated work first", and this is a
  product change, though inside `kalfa/git`.
- A plain loop over `TextDecoder("latin1")`: 95% sure. The decoder is windows-1252, not the same string.
- Six files over three: 80% sure. Three files would leave one near 2,100 lines with an exception kept; six puts every
  file under 1,000 lines and reuses the memory files' part names.
- Gate the split at a 25 s local median: 75% sure. 25 s leaves room for CI noise under the 30 s line; a lead could set
  it at 30 s.

## Open questions

None for the owner.
