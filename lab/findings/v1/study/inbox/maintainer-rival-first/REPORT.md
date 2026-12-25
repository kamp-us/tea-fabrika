# The build inbox change, the rival's version first

**The answer.** Both versions now do what the change asks, and the unchanged client still works on both.

|                                                    | The rival           | Candidate 2                                    |
| -------------------------------------------------- | ------------------- | ---------------------------------------------- |
| The unchanged client works across the change       | yes, 41 of 41       | yes, 41 of 41                                  |
| Change checks passed                               | 65 of 65            | 65 of 65                                       |
| Starting checks passed on the changed version      | 56 of 56            | 56 of 56                                       |
| Tries                                              | 1                   | 2                                              |
| Failed tests in the first run, of 162              | 0                   | 85, all from one cause                         |
| Lines added and removed, without `open.ts`         | 96 and 14           | 94 and 17                                      |
| Files changed for the change itself                | 1                   | 2                                              |
| Touched outside the program (`open`, library, API) | paths only          | paths only                                     |
| First wrong assumption                             | none shown by a run | that a read's answer is cut down to its schema |

The client was switched at every point of its script, from 0 to 40 moves.

- Branch: `claude/study-inbox-maint-rival-first`.
- Commits: `fa2fa7f` is the rival's first attempt, `30d87d8` its finished state. `8e4c5d2` is candidate 2's first attempt. The
  commit that adds this report is its finished state. A file cannot hold its own commit, so that hash is in the
  session's last message.

## The two side by side

The core of the change is the same on both: one new stored field with a default for old records, one new input, and
three new branches in `result`. The new input's last lines show the difference in style.

The rival gives one value that holds everything the step does:

```ts
return {
  model: put(model, { ...found, state: "waiting", outcome: null, until: null, earlier }),
  answer: { build, attempt },
  events: [["asked-again", { build, who, attempt }]],
};
```

Candidate 2 does it in steps:

```ts
yield * put({ ...found, state: "waiting", outcome: null, until: null, earlier });
yield * Inbox.emit("asked-again", { build, who, attempt });
return { build, attempt };
```

The one difference with a cost is the new question. The rival's API has no schema for a question's argument, so the
author's program says it twice: once as a type in `outputs`, once as a schema in a table of its own.

```ts
// rival, in outputs
(model, { build }: { readonly build: string }) => { ... }
// rival, in questions, at the bottom of the file
attempts: Schema.Struct({ build: Schema.String }),

// candidate 2, once, in the contract
Rpc.make("attempts", { payload: { build }, success: ... }),
```

## Which was easier to change

About the same. I found no difference in size, and none of the difference in tries comes from the APIs.

- The counts favor the rival: one try against two. I do not trust that as a result. Both versions have the same trap:
  the answer of a question is not cut down to its schema, so a new stored field leaks into the old question `build`. On
  the rival I had read the API before I wrote, and saw it. On candidate 2 I wrote first and read later, and fell in.
- The rival was a little easier to follow: one file, and a handler is a plain function of the old state.
- Candidate 2 was a little easier to extend: the contract is a list, and a question is declared once.
- One line needed care on candidate 2 only. Its author's `close` looks at who holds the build and not at its state. After
  the change, a held build can also be waiting. I made both versions let anyone close a waiting build. This is a choice
  of the author, not of the API, and the spec can be read both ways.

How sure I am: high on the counts, low on any ranking. It is one change, one maintainer and one order.

## What the first version taught me, a bias of the order

These made the second version easier. They are no merit of candidate 2.

- The whole design: the field `earlier`, the place of `Stale` between `Closed` and `Settled`, and the state that comes
  back from `by`. I moved it over almost word for word.
- That a schema default for a missing key opens old records, and the name of the function that does it.
- The spec, the checks and the test file. I read them once and used them twice.
- The open cases of the spec, already decided.

The order also hurt the second version. I felt sure, so I did not read its API before I edited. That cost the
failed first run.

## The trouble, by kind

- A missing feature of an API: the rival has no schema for a question's argument. One extra line.
- An awkward API: on both, a question states the shape of its answer, and extra fields still go out to the caller.
  The type checker does not say so. This is the one thing in the study that I would fix, on both.
- An author's mistake: none found.
- A wrong check: none found.

## What this cannot tell us

- My first runs were not blind. I read parts of the checks before I wrote code, as the brief allows. A `grep` also
  showed me about 20 lines of the tester's finished model of the change (`core.ts`), which the brief does not name.
  I took no code from it, but it may have helped both versions.
- Whether the rival is easier at the first try. The order and my own haste explain that number as well as the API does.
- How either API does with outside work or libraries. This application uses neither.
- What the owner wants when a stranger closes a held build that waits again. No check looks at it.
- `pnpm lint` and `pnpm lint-prose` were not run as a whole. `oxfmt`, `oxlint` on this folder, `tsc` and the tests were.
