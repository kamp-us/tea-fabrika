# Log of a newcomer

Counts: 0 failed compiles of the real code, 2 failed runs. Two more compile failures were on purpose (see Probes).

## What I read

- The seven files I was given. For a test clock I also read the interface in `effect/src/Clock.ts`.
- One test run printed the keys of an open process, which is how I found `query`. The given files do not show it.

## Failed runs

1. `p was not opened: no state is named "tags", and one is saved`. I made the tags state only when the option was on,
   with a plain `tags ? State.make(...) : undefined`. Turning the option off then stopped the process from opening. The
   message names the state. It does not name `State.retire`, which I knew only from `State.ts`. Fixed with
   `tags ? State.make("tags", Words) : State.retire("tags")`.
2. `clock.currentTimeNanosUnsafe is not a function`, in 5 tests. My own mistake: I spread Effect's clock, which is a
   class instance, and lost its methods. This has nothing to do with the kernel.

## Mistakes I made or nearly made

- The tags state was reversible at first, because that is the default. I then turned the option on, ran an add, turned
  it off and ran undo. Every undo from that point was refused with `unknown:tags`, and the items stayed as they were.
  Tests, types and opening were all fine. I found it only because I printed the exit of an undo after the switch.
  I made the tags `reversible: false`. The cost is that undo of an add no longer takes its words back. One test shows
  the refusal on a small program.
- I annotated the payload in `add`, copying `Notes.ts`. It is not needed: `undo.around` passes the type through when
  the handler is written in place. I removed it. A handler in another file does need it.

## What I guessed

- That `retire` is fine for a name that was never saved. It is: an option that was never on still opens.
- That a retired value comes back when the state is made again. It does, and a test checks it.
- That a handler's `Clock` is the one a test gives in `extra`. It is.
- That a saved private name should look like `<name>/<something>`. Sequence and Every do so; Undo uses another form.
- That a refused add should be an event, not a typed error. Nothing I read says which to prefer.

## Where I fought the form

- An optional state is named twice, once in `make` and once in `retire`, and nothing links the two.
- The same would hold for an optional library. To turn RateLimit off, a program must retire `adds/allowed`, a name
  that is private to `RateLimit.ts`. The library would have to export its own `retire`. I read this from the code and
  did not build it.
- `handlers.ts` needs the handles, so each handler there is a function that takes a state and returns a handler. I
  wrote the type `State.State<ReadonlyArray<Item>>` and the payload type by hand. This was mild.
- `handlers.ts` needs `Todo.emit` and `Item`, and `Todo.ts` needs the handlers, so the two files import each other. It
  works because each uses the other only inside functions. A third file for the declaration would remove the circle.
- No way to start a test from saved values. I sent 500 real adds with the limit raised to 500, which takes most of the
  3 seconds the tests need.
- No way to ask a test for the present value of a private state. `query` works, but it needs the handle, and that
  lives inside the layer. Tags have no input that lists them, so I read the patches in the file with `rows`. The test
  now knows the format of the patches.

## What I wished were there

- One call for a state that is on or off, that makes it or retires it under one name.
- The refusal to open naming `State.retire` and `renamedFrom` as the two ways out.
- Undo that skips, drops or explains a change to a retired state, instead of getting stuck on it.
- A test helper that seeds saved values, and one that reads a state by its name.

## What went well

- RateLimit was right the first time. It is one state and one `State.modify`, and it survived a kill.
- `done` on 1 of 500 items saved one operation, `replace /249/done`, though the handler maps the whole list. The step
  was 546 characters, with its undo entry.
- The ids and the rate limit were left alone by undo with one option, `reversible: false`.

## Probes, removed after use

- A type error in a throwaway file, to see that `tsc` reads this folder. It does.
- A layer without `list`, with a wrong payload type. It did not compile. The message is long, and the useful line,
  `Property 'list' is missing`, comes last. It says nothing yet of the wrong payload.

## What this cannot tell

I tried one process at a time, no change of a saved schema, and no rename.
