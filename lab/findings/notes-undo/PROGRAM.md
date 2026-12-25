# Program v1, checking the contract against three programs

Start with [the complete Notes author proposal](./NOTES.md). This page tests its public boundary.

25 December 2026 · **Design candidate** · [Checked script](./v1/desk.fab) · [Working control](./desk.fab) · [Static checks](./CHECKS.md) · [Installed evidence](./INSTALLED.md)

## Catch up here

Keep the shell grammar. Give a program a typed answer to a request, an event when something happens and a
read-only output for what is true now. **When a job needs a current value, keep the reading with the result
that used it.** A lost, unsaved read may run again. A saved review keeps its answer.

Start with a populated notebook. Assume the programs are imported, an authorized source of local commits is
available, and a commit changes `src/cart.ts`. The two versions of the shell file take the same lines.

```text
notes as mine
@mine save --text "src/cart.ts rounds the total wrong"
desk --branch main with { book: @mine } as today
@today scan
```

The goal is a match on the very first scan, even after a restart. The [control](./desk.fab) needs a blank
find after connecting, because it hears only future events. The [proposed file](./v1/desk.fab) removes that
accident. Both files passed static checks with their respective declarations. Only the
[individual connections](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054943500) have been run manually with real commits.

## Where fabsh earns its keep

Here is the change between the two scripts. The caller keeps choosing the branch and the notebook.
The full files also expose refusals, limits and results. They stay running for the next scan.

```diff
 from /packs/first use watch, brief
-use @book

 args   --branch watch.branch
 inputs scan files.scan

 watch --branch $branch as files
 brief as report

-@book: kept        -> @report.heard
-@files: changed    -> @report.changed
+@files: scanned    -> @report.review
```

`book` now comes from the operation Brief requires. The checker carries it through the script. The role
is bound by `with`. It grants no rights. A different notebook can serve the same operation. A missing operation
is diagnosed before starting the job. The shell selects processes, checks contracts, routes events and exposes
`scan` as the script's own input. The matching rule lives in Brief. Watch knows nothing about notes.

**Why a batch?** Two files changed in one commit. The first message arrives, a note is archived, then the second
arrives. Two independent reads can disagree within one scan. Caching by commit would hide that archive on the
next scan of the same commit. One `scanned { change, paths }` gives one review a natural identity. The next
scan is a new occurrence even when every byte of its payload is identical. This is a counterexample to two
simple alternatives. [The independent check](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055000543) also allows a smaller
answer if the per-file protocol already carries enough information.

## What the author writes

[Notes](./NOTES.md) returns handlers and projections together. Watch and Brief below show the proposed command
adapter, using public schemas. These are excerpts, with no published API change.

### Notes owns its transaction

**One actual behavior edit.** Keep `@mine find --text "wrong cart"` fixed. In a handler over active rows,
change only the predicate. This is the reduced form of the [reported edit](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054943500).

```diff
-return rows.filter(n => n.text.toLowerCase().includes(text.toLowerCase()))
+const words = text.toLowerCase().split(/\s+/).filter(Boolean)
+return rows.filter(n => words.every(w => n.text.toLowerCase().includes(w)))
```

Before, no match. After, note 1. Empty text still lists active notes. An archived note stays out, because
filtering preceded search. The [lab replacement](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/programs/Notes.ts#L15-L50)
kept the same caller and saved record. The installed side-by-side move actually uses a new alias.
Changing a package export, rebuilding or rewiring an alias is separate work.

Keep one distinction in v1. A new command may use the current alias. A retry stays with the original
process record. [Reusing an alias after an archive](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/test/replace.test.ts#L314-L331)
let a retried Save bring the note back from the dead. Reopen the old record with compatible code, or
refuse that retry. A fresh notebook filled with active notes is a copy.

### Watch owns the Git question

Keep [the manual command](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/candidates/joined/programs/Watch.ts#L36-L57) and the
[draft's commit comparison](https://github.com/kamp-us/tea-fabrika/blob/dc7fd4a346f2c9e6a421872c3e190621f609bb5a/.kalfa/packs/first/watch.fab.ts#L61-L81). Replace the per-path loop on a successful
nonempty comparison with one event. Keep the other four outcomes explicit.

```ts
const publish = (range: Range, paths: readonly string[]) =>
  Effect.gen(function* () {
    yield* State.set(seen, range);
    yield* Watch.emit("scanned", { change: range.to, paths });
  });
```

Commit the range and the publication together. A saved command result survives retry.
A fresh scan can compare the same range again. Check refusal and size before advancing the cursor.
A refused or oversized comparison must never pretend to be an empty one. The current draft advances
before the size check. Resolving an oversized range is outside this example.

### Brief owns matching

```ts
const BriefLive = Brief.toLayer(
  Effect.gen(function* () {
    const review = yield* Command.make("review", {
      payload: { change: Commit, paths: Schema.Array(Path) },
      success: Schema.Array(Note),
      error: Unavailable,
      run: () => Book.use((book) => book.active),
      onSuccess: (notes, scan) => report(scan, notes),
      onFailure: () => Brief.emit("unavailable", {}),
    });

    return { inputs: { review: (scan: Scan) => Command.request(review, scan) } };
  }),
);
```

Here `Book` supplies a checked client for only the public `active` operation. The runner records the command
and scan together. It performs the read outside a step. A later step commits the reading and report together.
`Command.request` means the work was accepted. No transaction stays open across processes.
The [executable variant](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/programs/Brief.ts#L69-L96)
calls its input `scanned`, takes an array of path and change pairs and receives the role by hand.
This version factors out the common commit and calls the input `review`. The complete adapter is unbuilt.

For each path, select active notes mentioning it. Keep the last change and matching IDs and text for the path.
Emit `matched` or `unmatched` if that visible result changed, otherwise `repeated`. Redelivery of the same
review emits nothing further. An unavailable source leaves the previous report intact.
Serialize reviews in arrival order for this version, so a late result cannot replace a newer one.

## The one decision worth making

**Give one explicit scan one saved Notes reading in Brief.** The Git comparison and the notebook may be from
different instants. The [comparison](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/REPORT.md#the-trace-on-the-two-designs)
measured 8 rows and 989 bytes for one scan when Brief asks, versus 12 rows and 1,494 bytes with an extra
process saving the reading along the way. The choice costs one command in Brief. It removes a subscription,
a stale mirror and a forced search. Confidence is high in the need to distinguish retry from a new scan.
Confidence is moderate in this exact API.

| Same Git change throughout                                                    | What a person should see                                                  |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A saves its reading and report. Archive runs. Reopen before the room sees it. | Deliver the saved match without re-evaluating it.                         |
| Lose an unsaved reading when Brief stops.                                     | Another read is allowed. Publish one result for that path.                |
| Brief is down until after Archive.                                            | Its first reading misses, even if Watch finished earlier.                 |
| B is a fresh scan after Archive.                                              | No match. A fresh scan of an unavailable notebook reports unavailability. |
| Undo Archive locally, then scan C.                                            | Match again. An unrelated path stays unrelated.                           |
| Scan D without further edits.                                                 | Repeated. This is a new request with the same visible result.             |

The guarantee begins at the saved result. A read in flight can overlap Archive. A complete review must
use one reading across every path. The table is a test specification. [What has been measured](./CHECKS.md)
covers parts of it. No claim of a complete run.

Keep one binding per durable state, ordinary Effect libraries inside the step, and Undo in a library.
Defer general migration, a universal persistence combinator and shell syntax changes. The remaining implementation
risk is recovery and authority on the public read. The next language question is whether a shell author can explain
the role and the edge simply by reading [the file](./v1/desk.fab).
