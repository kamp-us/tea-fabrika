# Maintainer's report: the outline, the rival first

**The answer first.** Both versions took the change on the first try. The unchanged client works across the change
on both, at every one of its 41 points. All change checks pass on both.

|                                             | The rival (done first) | Candidate 2 (done second) |
| ------------------------------------------- | ---------------------- | ------------------------- |
| The unchanged client still works            | yes, 41 of 41 points   | yes, 41 of 41 points      |
| Change checks (19, and 37 start checks run) | 56 of 56               | 56 of 56                  |
| Start checks on the changed version alone   | 37 of 37               | 37 of 37                  |
| Tries                                       | 1                      | 1                         |
| Lines added and removed                     | 81 and 16              | 74 and 7                  |
| Of these, only a path (one folder deeper)   | 6 and 6                | 4 and 4                   |
| Files touched                               | 3                      | 3 (one for paths only)    |
| A change outside the program                | 1 word in `open.ts`    | none                      |
| First wrong assumption                      | none proved by a run   | none proved by a run      |

The nearest thing to a wrong assumption:

- The rival: that a new key of the model must be optional, with a default at each use. It works, but the kernel offers
  a neater way (`Schema.withDecodingDefaultKey`), which I met only in an error message, after the work was done.
- Candidate 2: that the author's `below` gives items, as in the first version. It gives ids.

## One check of my own

I played 40 random runs of 60 inputs on both changed versions and on the tester's good control, side by side. Each
run had one `reopen`. After every input I compared the reply, `outline` and `removed`, and at the end the
announcements. All three always agreed. 85 restores worked in these runs, and 6 of the 40 runs had none. This
covers cases the checks leave open, such as an id that is removed more than once. The probe is not in the folder,
since the brief names the files that belong here.

## Side by side

The real difference is where the removed branches are kept, and what that means for an old record.

The rival, one more key in the one model:

```ts
gone: Schema.optionalKey(Schema.Array(Schema.Struct({ at: Schema.Int, items: Items }))),
// and in each handler or question that reads it:
run: ({ gone = [], items }, { id }) => {
```

Candidate 2, one more state:

```ts
const gone = yield * State.make("gone", { schema: Schema.Array(Gone), defaultValue: () => [] });
```

On the rival, a plain required key with a first value in `init` looks right, and passes every start check. But it
refuses every old record: 58 of the 134 tests failed when I tried it. The refusal is clear and loses nothing.
On candidate 2 the plain way is also the right way.

The end of `restore` shows the other side. The rival gives everything in one value:

```ts
return {
  model: { items: tree, gone: gone.filter((each) => each !== branch) },
  answer: { id, under, at },
  events: [["restored", { ids: rising(branch.items) }]],
};
```

Candidate 2 does it in steps:

```ts
yield * State.set(items, now.tree);
yield *
  State.set(
    gone,
    branches.filter((each) => each !== branch),
  );
yield * Outline.emit("restored", { ids: Tree.idsOf(branch) });
return { id, under: now.under, at: now.at };
```

## Which was easier

Candidate 2, by a little. The one reason I trust is the old record: a new state needed no thought there, and a new key
in the rival's model did. The rival was nicer in one way: an input is declared and written in one place, and its next
state is one value.

The two authors chose almost the same design (a flat list, positions counted, pure helpers in `tree.ts`). That design
made the change small on both sides, more than either API did. Both authors also left the same trap, a list of
failures kept by hand for the port, and both wrote it down.

## What the order gave the second version

This is a bias of the order, not a merit of candidate 2:

- I had already read the change, the checks and the client, so I knew every edge case.
- I had already worked out the restore: which cases go last, and that the rest of the branch can go at the end of the
  list. `putBack` is nearly the same code in both.
- I kept the top of a branch apart from the rest the second time. That removed the cast (`as`) the first version
  needed. It is my own second draft, and the rival could have it too. It also explains some of the line counts.
- I knew to look at once for the list of failures and for the state of an old record.

## What this cannot tell

- One maintainer, one small change, and no failed check on either side. The gap between the two is small, and the
  order could explain part of it.
- I read the checks before I wrote either change. The brief allows it. It makes "first try" worth less.
- Nothing was killed in the middle of a write. `reopen` is the port's own.
- The change only added to the saved state. A change to the shape of something already saved could come out very
  differently, and was not tried.
- Speed and size on a large outline were not measured. Removed branches are kept for good on both versions.
- `pnpm lint` for the whole repo was not run. The type check and the formatter were.

## Where it is

- Branch: `claude/study-outline-maint-rival-first`. No pull request.
- Commits: `first attempt, rival` and `first attempt, c2` hold both programs as they still are. The commit that adds
  this report is the tip of the branch.
