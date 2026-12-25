# Outline: a remove can be taken back, candidate 2 changed first

## The answer

|                                            | Candidate 2 (first)       | The rival (second)                      |
| ------------------------------------------ | ------------------------- | --------------------------------------- |
| The unchanged client still works           | yes, 41 of 41 points      | yes, 41 of 41 points                    |
| Checks of the change itself                | 19 of 19                  | 19 of 19                                |
| Start checks on the changed version        | 37 of 37                  | 37 of 37                                |
| Author's own tests                         | 5 of 5                    | 4 of 4                                  |
| Tries                                      | 1                         | 1                                       |
| First wrong assumption                     | none shown wrong by a run | none shown wrong by a run               |
| Lines of the change, import paths left out | 58 added, 3 removed       | 59 added, 14 removed                    |
| Files touched for the change               | 1 (`outline.ts`)          | 2 (`program.ts`, one line in `open.ts`) |

`changeChecks` declares 56 tests: the 19 of the change, and the 37 start checks once more. All 56 pass on both.
A "point" is a move of the client's script before which the program is swapped, every one from first to last.
The nearest thing to a wrong assumption is in each version's `NOTES.md`: both times it was about old saved records.

- Branch: `claude/study-outline-maint-c2-first`. First attempts, before any fix: `70a4a14` (candidate 2) and `7187234`
  (the rival). Nothing in either program changed after its first attempt. The last commit adds notes and this report.
- No check looks wrong to me.

## Side by side

The smallest code that shows the difference is the new part of the saved state. Candidate 2 gets a state of its own:

```ts
const branches =
  yield *
  State.make("removed", {
    schema: Schema.Array(Branch),
    defaultValue: () => [],
  });
```

The rival gets a new key in its one model, and says the starting value twice, once for old records and once for new ones:

```ts
branches: Schema.Array(Branch).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
// and further down
init: () => ({ items: [], next: 1, branches: [] }),
```

Leaving out the first of these two still compiles. Then an old record does not open. The error names the cure.

The writes differ too. Candidate 2 writes in steps, the rival gives back one value:

```ts
// candidate 2
yield * State.set(items, Tree.place([...all, ...below], top, under, at));
yield *
  State.set(
    branches,
    gone.filter((each) => each !== branch),
  );
yield * Outline.emit("restored", { ids });
return { id, under, at };

// the rival (the lists shortened here)
return { model: { items, branches }, answer, events: [["restored", { ids }]] };
```

## Which was easier

Candidate 2, by a little. How sure: fairly sure for this change, not for changes in general.

- The one thing that needed care was the old saved record. On candidate 2 the plain way to add a state is already right
  for it. On the rival I had to read the API's source and know a function of the schema library.
- The rival needed one edit in `open.ts`. Candidate 2 needed the same kind of edit in its `Failure` union, but in the
  program's own file. Both lists are the author's way around the same gap in both APIs, and the compiler guards neither.
- The rival's handlers were a little easier to read: a pure function from the model to the next model.
- The rest was equal. Both authors made nearly the same `tree.ts`, and that did most of the work in both.

## The bias of the order

I did candidate 2 first. That made the second easier, and it is no merit of the rival:

- The whole design was made on the first: keep the named item, its old position and the list below it; find the branch
  that holds an id; fall back to the top level. I carried it over almost line for line.
- I had read the change, the client and the checks. I knew that old records were the risk, so I looked for that at once.
- The test file was the same with one word changed.

So the rival's 1 try is worth less than candidate 2's 1 try. A person who came to the rival first might well have missed
the default for old records, and needed a second try.

## What this cannot tell

- One maintainer, one small change, one order. Both versions passed at once, so the checks do not separate them. The
  difference rests on lines, reading, and two mistakes I made on purpose.
- I read the checks before I wrote the first version, as the brief allows. A maintainer without them might need more tries.
- Neither version limits how many removed branches it keeps. I did not measure the cost on a long record.
