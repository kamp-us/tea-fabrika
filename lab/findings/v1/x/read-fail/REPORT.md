# read-fail: a read that can fail with a declared error

## The answer

A read can fail with its declared, typed error after a change of 10 lines in the wiring and none in the kernel.
One line is the real change: the type of a read's code goes from "fails with nothing" to "fails with its `Rpc`'s
error". The other 9 are a typed helper for the caller and its import. No line of run-time logic changed. The
kernel's `view` already lets a failure through to the caller. Only the types said no.

The other way, a contract that refuses `error:` on a read at compile time, is 4 lines of types (`strict.ts`).
It is smaller and it changes nothing at run time, so it is the safer of the two. It keeps the gap: the program
still answers `null` and each host still makes `NoNote` by hand.

My advice: allow the failure. Why: both ways close the trap the stranger fell in, and only this one removes the
hand-made `NoNote` from three hosts. Cost: 10 lines, plus about 5 more for a run-time check that is not built
(below). How sure: fairly sure for the wiring, less sure it should ship without that check.

## The numbers

| Thing                                                | Count                         |
| ---------------------------------------------------- | ----------------------------- |
| Lines changed in the wiring copy (`kalfa.ts`)        | 1 changed, 9 added, 3 comment |
| Lines changed in the kernel                          | 0                             |
| Lines for the other way (`strict.ts`)                | 4 of types                    |
| Reads adapter for upstream `RpcClient` (`client.ts`) | 41, 2 differ from `w-rpc`     |
| Tests in this folder                                 | 12 pass, 1 `it.fails`         |
| `npx tsc --noEmit -p findings/v1`                    | clean                         |
| Tries                                                | 1 run green, 1 type fix after |

Commands, from `lab/`: `npx vitest run findings/v1/x/read-fail --maxWorkers=2` and
`npx tsc --noEmit -p findings/v1`.

## The smallest code that shows it

The change, in `kalfa.ts`:

```ts
// before: ) => Effect.Effect<Rpc.Success<In<Q, Tag>>, never, Reading>;
) => Effect.Effect<Rpc.Success<In<Q, Tag>>, Rpc.Error<In<Q, Tag>>, Reading>;
```

A page that uses it, from `notebook.ts`:

```ts
Rpc.make("words", { payload: { id: Schema.Int }, success: Words, error: NoNote }),
// ...
words: ({ id }) => Effect.map(find(id), (note) => note.text.toLowerCase().split(" ")),
```

And the caller, from the test. `catchTag` compiles because the failure is typed by the read's `Rpc`:

```ts
read(p.p, reads, "words", { id: 99 }).pipe(
  Effect.catchTag("NoNote", (no) => Effect.succeed([`no note ${no.id}`])),
);
```

The other way, all of it:

```ts
export type NoError<Q extends Rpc.Any> = [Rpc.Error<Q>] extends [never]
  ? unknown
  : { readonly "a read cannot declare an error: answer null, or make it an input": never };
export const strict = <Q extends Rpc.Any>(reads: RpcGroup.RpcGroup<Q> & NoError<Q>) => reads;
```

## What the attacks showed

- **Control.** On candidate 2 as it is, a read that declares `error:` compiles and a read whose code fails does
  not. That is the trap from the study, shown by `@ts-expect-error`.
- **Plain case.** `words {id: 1}` gives the words. `words {id: 99}` fails with `NoNote {id: 99}`, an instance of
  its class. The saved record is the same before and after, byte for byte. The process takes the next input.
- **In a step.** An input `shout` writes, then uses the read's code, then writes again. The compiler makes the
  input declare `NoNote` itself, or the page does not compile. At run time the step fails with `NoNote {id: 7}`,
  the write before the failed read is taken back, and one record of type `failed` is saved with
  `{"_tag":"NoNote","id":7}`. The same message id again gives the same failure and no new record.
- **After a reopen.** The read gives the same answers. The failed step answers the same failure for its id.
- **A record from before the change.** A record written by the old notebook (`null` for no note) opens with the
  new one, and the old `null` is now `NoNote`. The old code then opens the record again after the new code wrote
  to it. A read saves nothing, so there is nothing to migrate.
- **Through upstream `RpcClient`.** `client.words({ id: 4 })` fails in the error channel with the `NoNote`
  class, and `catchTag` compiles. `w-rpc`'s client only knows `send`, so this needed a copy that calls `view`.
  The error also goes to JSON and back by its declared schema and is still its class.
- **An undeclared failure** of a read does not compile.

## The smallest counterexamples

1. **A bad payload is a defect, not the declared error.** `read:words {id: "1"}` dies. A caller that catches
   `NoNote` does not catch it. This was so before the change too.
2. **Nothing checks the failure at run time.** A page that was not compiled fails `count`, which declares no
   error, with the string `"not declared"`, and the caller gets that string as a typed-looking failure. An input
   is guarded by its step, which saves the error by its schema. A read has no such guard. A fix would encode the
   failure with `rpc.errorSchema` in the wiring and die when it does not fit, about 5 lines. Not built.
3. **The kernel's own `view` has a type that says it cannot fail** with the page's error. A caller that skips the
   `read` helper and calls `process.view("read:words", ...)` gets `NoNote` at run time in a channel typed for
   process trouble alone. The change stands on kernel behavior that no kernel type or test states: `view` passes
   a failure through. If the kernel later turned a view's failure into a defect, only this folder's tests would
   say so.

## Each guess that was wrong

- I expected trouble with a read that fails inside a step. There was none. The compiler forces the input to
  declare the error, and the kernel's step takes the writes back.
- I expected upstream `RpcClient` to carry the error with no change. Half wrong. Upstream carries it as its
  class, but the lab's adapter had no path for reads at all, so I wrote one (41 lines, a copy with `view`).
- I guessed under 15 lines of wiring with some run-time code. It was 10 lines and no run-time code, because the
  kernel already lets the failure through. I did not expect that.
- Right: no kernel change, holds after a reopen and on an old record, and the other way is smaller (4 lines).

## Which of the two

|                           | Lines                        | Run time                    | The trap                   | The host's `null` to `NoNote` |
| ------------------------- | ---------------------------- | --------------------------- | -------------------------- | ----------------------------- |
| Refuse `error:` on a read | 4                            | nothing changes             | closed, at the declaration | stays                         |
| Let a read fail           | 10, or about 15 with a check | a new way for a read to end | closed, the code may fail  | goes                          |

Refusing is smaller and safer. Letting it fail is the one a maintainer asked for. They cannot both ship. If the
owner wants the least risk now, take the 4 lines, since they can be dropped later with no saved record to care
for. A read leaves nothing on record, so going from "refuse" to "allow" later breaks no old data.

## How sure

Sure of what ran: 12 tests, one program, one process, made-up data. Fairly sure the change is the smallest, since
it is one type. Less sure of the 5-line figure for the run-time check, which I did not write.

## What this cannot tell us

- Nothing about the rival. Its reads were not touched.
- Nothing about a real wire. The `RpcClient` here has no serialization. The JSON round trip of the error was
  checked by its schema alone, not through an `RpcServer`.
- Nothing about a read that fails while a step of the same process is running, or under two owners. One caller
  at a time was tried.
- Nothing about `outputs` (reads with no argument). They still cannot fail, and I did not try to let them.
- Whether authors would find and use the failing read. No stranger tried it.
- The three study hosts were not rebuilt on it, so "the hand-made `NoNote` goes" is argued, not shown.
