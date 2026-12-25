# Report: one change, two versions, candidate 2 first

## The answer

Both versions took the change on the first try. The unchanged client works across both.

|                                                 | Candidate 2 (done first)                                           | Rival (done second)                                              |
| ----------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| The unchanged client, switched at 0 to 40 moves | works, 41 of 41                                                    | works, 41 of 41                                                  |
| Change checks                                   | 65 of 65                                                           | 65 of 65                                                         |
| Starting checks on my version                   | 56 of 56                                                           | 56 of 56                                                         |
| Tries                                           | 1                                                                  | 1                                                                |
| Lines of the change, without moved paths        | +64 -6                                                             | +96 -12                                                          |
| Files of the change                             | 2                                                                  | 1                                                                |
| `open`, a library or the API touched            | no (paths only)                                                    | no (paths only)                                                  |
| First wrong assumption                          | a new field on `result` would break an old message id. It does not | a new model key starts from `init` on an old record. It does not |

Of the 65 change checks, 9 are about the change and 56 are the starting checks run after a switch.

Branch: `claude/study-inbox-maint-c2-first`. Commits: `e8fbebe` (first attempt, c2) and `62609ef` (first attempt,
rival). The programs did not change after those. Later commits add the notes, this report and one test of mine for each.

## Side by side

**A new saved value.** Both got a second value, `earlier`, for the outcomes before the newest attempt.

Candidate 2. A state that the old record does not have starts from its default:

```ts
const earlier =
  yield *
  State.make("earlier", {
    schema: Schema.Record(Schema.String, Schema.Array(Outcome)),
    defaultValue: () => ({}),
  });
```

Rival. `init` is for a new record only. An old one needs a default in the schema too, or the program stops:

```ts
earlier: Schema.Record(Schema.String, Schema.Array(Outcome)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed({})),
),
// and
init: () => ({ builds: {}, earlier: {} }),
```

I took that default away in a throwaway copy: 49 of 163 tests fail, and the type check says nothing.

**An announcement.** Candidate 2 checks the name and the shape. The rival does not:

```ts
yield* Inbox.emit("asked-again", { build, who, attempt }); // candidate 2: a wrong name does not compile
events: [["asked-again", { build, who, attempt }]], // rival: a wrong name compiles, then fails when it runs
```

**A question.** On candidate 2, one line in the contract holds the argument and the answer. On the rival, the argument is
written twice: as a type in `outputs`, and as a schema in the table `questions`.

**The rules themselves** (`result` and `again`) are almost the same code on both, line for line.

## Which was easier to change

Candidate 2, by a small margin. I am fairly sure about the reasons and not sure about the size.

- Its easy way was the safe way for saved data. On the rival, the easy way compiles and breaks every old folder.
- The type check finds more slips: the names and shapes of announcements, and the arguments of questions.
- It took fewer lines. Part of that is the author's style: short shared names such as `build` and `who` in the contract.

For the rival:

- One file and plain functions. A handler can be read with no knowledge of Effect.
- One file of the API told me everything I needed. For candidate 2, I went two layers down to learn that old data and
  old message ids are safe, because its own files do not say.

One difference belongs to the author, not to the API. The rival's helper `heldByOther` asked for the state `taken`, so
after `again` a stranger could have closed a build that someone holds. No tester's check sees that. I fixed it and added
a test to both versions. Candidate 2's author looked only at `by`, and needed no fix.

## The bias of the order

I did candidate 2 first. These made the second easier, and they are no merit of the rival:

- I had the whole design: a second value `earlier`, the newest number as its length plus 1, `ready` or `taken` from `by`.
  On the rival I mostly wrote the same lines in another form.
- I knew the change, the spec and the checks.
- I knew that the kernel under both compares an old message with today's schema. I did not have to look again.

It may also hurt the rival in one way: I expected its new key to behave like candidate 2's new state.

## What this cannot tell us

- Both passed at once, so tries do not separate the two. The change may be too easy for that, or reading the checks first
  may have made it so.
- One maintainer and one order. The other order is another maintainer's work, and I did not read it.
- Not tested: a change that rewrites saved data, outside work, libraries, and speed with many builds.
- `pnpm lint` was not run. `oxfmt`, `tsc` and the tests were.
